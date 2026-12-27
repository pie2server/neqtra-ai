import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { z } from 'zod';
import { PrismaClient } from '@neqtra/database';
import { AppError, ForbiddenError, hashPassword } from '@neqtra/shared';
import { passwordProblem } from '../lib/password-policy.js';
import { migrate, ROOT, run, settingsFile } from './settings.js';

/**
 * First start on a new server: a page asks for the database and the first admin, instead of a settings file.
 * Nothing here may import config/env.js. It ends the process when settings are missing, and they are made here.
 */
const databaseSchema = z.object({
  // Empty: the database that came with the installation
  server: z
    .object({
      host: z.string().trim().regex(/^[A-Za-z0-9.-]{1,253}$/, 'Enter only the address, such as db.example.com.'),
      port: z.coerce.number().int().min(1).max(65535).default(5432),
      user: z.string().trim().min(1, 'Enter the user name.').max(63),
      password: z.string().min(1, 'Enter the password.').max(200),
      encrypted: z.boolean().default(true),
    })
    .nullable(),
  name: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]{0,62}$/, 'Use small letters, numbers and _ only, and start with a letter.')
    .refine((n) => n !== 'postgres' && !n.startsWith('template'), 'PostgreSQL uses this name itself.'),
});
type DatabaseInput = z.infer<typeof databaseSchema>;

const adminSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Enter your name.').max(100),
    email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
    password: z.string().max(128, 'Password is too long'),
  })
  .superRefine((v, ctx) => {
    const problem = passwordProblem(v.password, v.email);
    if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['password'], message: problem });
  });

/** From the server that a backup comes from. Without it that backup's saved keys can't be read. */
const recoveryKeySchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[0-9a-f]{64}$/, 'The recovery key has 64 letters and numbers. Leave it empty if you don’t have one.')
  .nullable()
  .default(null);

export interface SetupOptions {
  dir: string;
  code: string;
  /** The PostgreSQL that runs next to this app, if there is one */
  builtIn: { host: string; port: number; user: string; password: string } | null;
}

function connectionOf(input: DatabaseInput, builtIn: SetupOptions['builtIn']) {
  const server = input.server ?? (builtIn && { ...builtIn, encrypted: false });
  if (!server) throw new AppError(422, 'NO_DATABASE', 'Enter the address of your PostgreSQL server.');
  const url = new URL(`postgresql://${server.host}:${server.port}/${input.name}`);
  url.username = encodeURIComponent(server.user);
  url.password = encodeURIComponent(server.password);
  url.searchParams.set('schema', 'public');
  // shortcut: encrypted, but the certificate is not checked, add sslaccept=strict when a database is reached over the internet
  if (server.encrypted) url.searchParams.set('sslmode', 'require');
  return { ...server, name: input.name, url: url.toString() };
}

/** What a person can do about it. The original text can hold the address and user, never the password. */
function databaseProblem(err: unknown): AppError {
  const text = `${(err as { errorCode?: string }).errorCode ?? ''} ${(err as { stderr?: string }).stderr ?? ''} ${(err as Error).message}`;
  const known: Array<[RegExp, string]> = [
    [/P1000|28P01|Authentication failed/i, 'The database refused the user name or password.'],
    [/P1001|P1002|Can't reach/i, 'The database server can’t be reached. Check the address, the port and its firewall.'],
    [/P1011|TLS|SSL/i, 'The encrypted connection failed. Check whether the database server supports it.'],
    [/permission denied|P1010|denied access|42501/i, 'This user may not create a database. Create it at your provider first, or use another user.'],
    [/P3005|P3009|P3018/i, 'This database holds other tables or a broken installation. Choose another name.'],
  ];
  const message = known.find(([pattern]) => pattern.test(text))?.[1] ?? 'The database could not be prepared. The log of the server says why.';
  console.error('Setup: database problem:', text.slice(0, 2000));
  return new AppError(422, 'DATABASE_PROBLEM', message);
}

/** "new": will be created. "empty": exists. Anything with data in it is refused, so that setup never touches it. */
async function inspect(url: string): Promise<'new' | 'empty'> {
  const db = new PrismaClient({ datasourceUrl: url, log: [] });
  let used: boolean;
  try {
    const [{ tables, ours }] = await db.$queryRaw<Array<{ tables: number; ours: boolean }>>`
      SELECT count(*)::int AS tables, to_regclass('public."User"') IS NOT NULL AS ours
      FROM information_schema.tables WHERE table_schema = 'public'`;
    // Ours without a user: an earlier try that did not finish
    used = ours ? (await db.user.count()) > 0 : tables > 0;
  } catch (err) {
    if (/P1003|does not exist/i.test(`${(err as { errorCode?: string }).errorCode} ${(err as Error).message}`)) return 'new';
    throw databaseProblem(err);
  } finally {
    await db.$disconnect();
  }
  if (used) throw new AppError(409, 'DATABASE_IN_USE', 'This database already holds data. Choose another name, so that nothing is lost.');
  return 'empty';
}

/** Written in one step, so that a crash never leaves half a file. Only the owner can read it. */
function writePrivate(file: string, content: string): void {
  fs.writeFileSync(`${file}.part`, content, { mode: 0o600 });
  fs.renameSync(`${file}.part`, file);
}

const quoted = (value: string | number) => `'${String(value).replace(/'/g, `'\\''`)}'`;

export function createSetupApp({ dir, code, builtIn }: SetupOptions, onDone: () => void) {
  const app = express();
  app.use(helmet());
  app.use(express.json({ limit: '20kb' }));

  let busy = false;
  const mustKnowCode = (req: Request, _res: Response, next: NextFunction) => {
    const hash = (v: unknown) => crypto.createHash('sha256').update(String(v)).digest();
    const right = crypto.timingSafeEqual(hash(req.body?.code), hash(code));
    next(right ? undefined : new ForbiddenError('The setup code is wrong. It is in the log of the server.'));
  };

  // The website container waits for this address before it starts
  app.get('/api/v1/health', (_req, res) => {
    res.json({ success: true, data: { status: 'setup' } });
  });
  app.get('/api/v1/setup', (_req, res) => {
    res.json({ success: true, data: { builtIn: Boolean(builtIn) } });
  });
  app.post('/api/v1/setup/check', mustKnowCode, async (req, res, next) => {
    try {
      const { url } = connectionOf(databaseSchema.parse(req.body.database), builtIn);
      res.json({ success: true, data: { database: await inspect(url) } });
    } catch (err) {
      next(err);
    }
  });
  app.post('/api/v1/setup', mustKnowCode, async (req, res, next) => {
    if (busy) return next(new AppError(409, 'SETUP_RUNNING', 'The setup is already running. Wait a moment.'));
    busy = true;
    try {
      const { database, admin, recoveryKey } = z
        .object({ database: databaseSchema, admin: adminSchema, recoveryKey: recoveryKeySchema })
        .parse(req.body);
      const connection = connectionOf(database, builtIn);
      await inspect(connection.url);
      // Creates the database too, if it does not exist
      await migrate(connection.url).catch((err) => {
        throw databaseProblem(err);
      });
      await run('npm', ['--workspace=@neqtra/database', 'run', 'seed'], {
        cwd: ROOT,
        env: { ...process.env, DATABASE_URL: connection.url },
      });

      const secret = () => crypto.randomBytes(32).toString('hex');
      const settings = {
        DATABASE_URL: connection.url,
        JWT_SECRET: secret(),
        JWT_REFRESH_SECRET: secret(),
        ENCRYPTION_KEY: recoveryKey ?? secret(),
      };
      // For the daily backup, which is a shell script
      const { host, port, user, password, name, encrypted } = connection;
      const forBackup = { PGHOST: host, PGPORT: port, PGUSER: user, PGPASSWORD: password, PGDATABASE: name, PGSSLMODE: encrypted ? 'require' : 'prefer' };
      writePrivate(path.join(dir, 'database.sh'), Object.entries(forBackup).map(([k, v]) => `export ${k}=${quoted(v)}\n`).join(''));

      const db = new PrismaClient({ datasourceUrl: connection.url, log: [] });
      try {
        const passwordHash = await hashPassword(admin.password);
        await db.$transaction(async (tx) => {
          const created = await tx.user.create({
            data: { email: admin.email, fullName: admin.fullName, passwordHash, isPlatformAdmin: true, adminPermissions: ['*'], emailVerified: true },
          });
          await tx.auditLog.create({
            data: { userId: created.id, action: 'SERVER_SET_UP', resource: 'User', resourceId: created.id, ipAddress: req.ip },
          });
          // Last, and undone together with the account: one without the other would lock everybody out
          writePrivate(settingsFile(dir), JSON.stringify(settings));
        });
      } catch (err) {
        fs.rmSync(settingsFile(dir), { force: true });
        throw err;
      } finally {
        await db.$disconnect();
      }
      res.once('finish', onDone);
      res.json({ success: true, data: { recoveryKey: settings.ENCRYPTION_KEY } });
    } catch (err) {
      busy = false;
      next(err);
    }
  });

  app.use((_req, res) => {
    res.status(503).json({ success: false, error: { code: 'SETUP_REQUIRED', message: 'This server is not set up yet.' } });
  });
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof z.ZodError) {
      res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: err.issues[0].message } });
    } else if (err instanceof AppError) {
      res.status(err.statusCode).json({ success: false, error: { code: err.code, message: err.message } });
    } else if ((err as { type?: string }).type?.startsWith('entity.')) {
      res.status(400).json({ success: false, error: { code: 'INVALID_JSON', message: 'The request is not valid.' } });
    } else {
      console.error('Setup failed:', err);
      res.status(500).json({ success: false, error: { code: 'SETUP_FAILED', message: 'The setup did not finish. The log of the server says why. You can try again.' } });
    }
  });
  return app;
}

/** Waits until somebody has filled in the page. */
export async function runSetup(dir: string): Promise<void> {
  const passwordFile = path.join(dir, 'postgres-password');
  const builtIn =
    process.env.SETUP_DB_HOST && fs.existsSync(passwordFile)
      ? { host: process.env.SETUP_DB_HOST, port: 5432, user: 'neqtra', password: fs.readFileSync(passwordFile, 'utf8').trim() }
      : null;
  // A stranger may find the page first. Only who can read this log can use it.
  const code = crypto.randomBytes(16).toString('hex');
  await new Promise<void>((resolve) => {
    const server = createSetupApp({ dir, code, builtIn }, () => {
      server.close(() => resolve());
      server.closeAllConnections();
    }).listen(Number(process.env.PORT) || 4000, () => {
      // After the "#": it is never sent along when the page is opened, so no log on the way has it
      console.log(`\nNeqtra is ready to be set up. Open this address:\n\n  ${process.env.APP_URL ?? ''}/setup#${code}\n`);
    });
  });
}
