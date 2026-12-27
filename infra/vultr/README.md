# Neqtra and Dograh on two plain servers

## A new Neqtra server, with the setup page

You need Ubuntu with Docker, and a domain that points at the server. Copy the code to `/opt/neqtra`, then in that folder:

```bash
printf 'COMPOSE_FILE=docker-compose.install.yml\nAPP_DOMAIN=app.example.com\n' > .env
docker compose up -d --build
docker compose logs api
```

The log shows an address with a one-time code. Open it, choose the database, and create your admin account.
All other keys (email, payments, voice server) are set in the admin console, under **Service Keys**.

- The page works once. Afterwards nobody can open it again, and it refuses a database that already holds data.
- Restarting before you are done gives a new code.
- **Keep the recovery key** that is shown at the end. The keys are in the volume `neqtra_config`: never delete that volume.
- **To move to a new server**, copy the backup file there. Set the server up with the recovery key of the old one, then:

  ```bash
  docker compose stop api
  docker compose cp neqtra_ai_20261225_020000.dump backup:/backups/
  docker compose exec backup restore.sh neqtra_ai_20261225_020000.dump --replace
  docker compose start api
  ```

  From then on, you sign in with the accounts of the old server.
- Backups run every day, also for a database on another server, if that runs PostgreSQL 16 or older.

The rest of this page is for the servers that were set up by hand.


Ubuntu with Docker, no Coolify. Caddy gets the HTTPS certificates. Each server has a `.env` next to its compose file
(mode 600, never in git) that starts with:

| Server | Folder | `.env` |
|---|---|---|
| Neqtra | `/opt/neqtra` | `COMPOSE_FILE=docker-compose.coolify.yml:infra/vultr/app.yml`, `APP_DOMAINS`, and the values from `.env.coolify.example` |
| Dograh | `/opt/dograh` | `COMPOSE_FILE=docker-compose.dograh.coolify.yml:infra/vultr/voice.yml`, `VOICE_UI_DOMAIN`, `PUBLIC_HOST`, `TURN_HOST`, `TURN_SECRET`, `SETUP_IP`, and the passwords |

- **Start or update:** copy the code to the folder, then `docker compose up -d --build`.
- **Neqtra, once:** `docker compose exec api npm --workspace=@neqtra/database run seed` adds the plans and roles.
- **Dograh, once:** `docker compose exec -T api python - < infra/vultr/private-storage.py`. Recordings can't be saved before this.
- **Calls the AI can't take:** set `NEQTRA_HOOK_URL=https://<Neqtra address>/api/v1/receptionist-hooks` and `NEQTRA_HOOK_TOKEN`
  in Dograh's `.env`. The token is `hookToken('no-answer')` in Neqtra, so it changes with `ENCRYPTION_KEY`. Then, once and after
  every change: `docker compose exec -T api python - < infra/vultr/set-fallback.py`. It tells Vobiz where to go when Dograh is down.
- **First Dograh account:** set `ENABLE_SIGNUP=true` and `SETUP_IP=<your address>`, create it, then set `ENABLE_SIGNUP=false`,
  remove `SETUP_IP`, and run `docker compose up -d`.
- **Other domain:** point it at the server first, then change it in every line of `.env` that has the old one, and run
  `docker compose up -d`. In Neqtra, `DOGRAH_API_URL` and `DOGRAH_UI_URL` change with it.
- **Keep a copy of `ENCRYPTION_KEY`** outside the server. Without it, saved connections can't be read.
