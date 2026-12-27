import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

/** Must not import the database package: that reads DATABASE_URL as soon as it is loaded. */
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
export const run = promisify(execFile);

export const settingsFile = (dir: string) => path.join(dir, 'settings.json');

/** False when this server was never set up. A file that can't be read stops the start: it holds the encryption key. */
export function loadSettings(dir: string): boolean {
  if (!fs.existsSync(settingsFile(dir))) return false;
  Object.assign(process.env, JSON.parse(fs.readFileSync(settingsFile(dir), 'utf8')));
  return true;
}

export const migrate = (databaseUrl = process.env.DATABASE_URL) =>
  run('npx', ['--workspace=@neqtra/database', 'prisma', 'migrate', 'deploy'], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    maxBuffer: 10 * 1024 * 1024,
  });
