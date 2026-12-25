# Neqtra and Dograh on two plain servers

Ubuntu with Docker, no Coolify. Caddy gets the HTTPS certificates. Each server has a `.env` next to its compose file
(mode 600, never in git) that starts with:

| Server | Folder | `.env` |
|---|---|---|
| Neqtra | `/opt/neqtra` | `COMPOSE_FILE=docker-compose.coolify.yml:infra/vultr/app.yml`, `APP_DOMAINS`, and the values from `.env.coolify.example` |
| Dograh | `/opt/dograh` | `COMPOSE_FILE=docker-compose.dograh.coolify.yml:infra/vultr/voice.yml`, `VOICE_UI_DOMAIN`, `PUBLIC_HOST`, `TURN_HOST`, `TURN_SECRET`, `SETUP_IP`, and the passwords |

- **Start or update:** copy the code to the folder, then `docker compose up -d --build`.
- **Neqtra, once:** `docker compose exec api npm --workspace=@neqtra/database run seed` adds the plans and roles.
- **Dograh, once:** `docker compose exec -T api python - < infra/vultr/private-storage.py`. Recordings can't be saved before this.
- **First Dograh account:** set `ENABLE_SIGNUP=true` and `SETUP_IP=<your address>`, create it, then set `ENABLE_SIGNUP=false`,
  remove `SETUP_IP`, and run `docker compose up -d`.
- **Other domain:** point it at the server first, then change it in every line of `.env` that has the old one, and run
  `docker compose up -d`. In Neqtra, `DOGRAH_API_URL` and `DOGRAH_UI_URL` change with it.
- **Keep a copy of `ENCRYPTION_KEY`** outside the server. Without it, saved connections can't be read.
