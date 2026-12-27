import { loadSettings, migrate } from './setup/settings.js';

/** What the container runs. SETUP_DIR is only set by docker-compose.install.yml: other servers have their settings already. */
const dir = process.env.SETUP_DIR;
if (dir && !loadSettings(dir)) {
  await (await import('./setup/setup.js')).runSetup(dir);
  // Docker starts it again, now with the settings
  process.exit(0);
}
const { stdout } = await migrate();
console.log(stdout.trim());
await import('./index.js');
