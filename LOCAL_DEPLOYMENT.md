# NEQTRA AI — Local Telephony Deployment Guide (Docker Desktop)

## Architecture Compatibility
- **macOS Apple Silicon (`arm64`)**: Both `neqtra-asterisk` (built from `debian:bookworm-slim`) and `coturn/coturn:4.6.2` run natively on `linux/arm64` without Rosetta emulation.
- **No Port Conflicts**: Uses ports `5060` (SIP), `8088` (localhost ARI), `8089` (WSS), `3478` (STUN/TURN), and `10000-10099` (RTP), avoiding conflicts with PostgreSQL (`5432`), Redis (`6379`), NEQTRA API (`4000`), and NEQTRA Web (`5173`).

## Commands
```bash
# 1. Create local telephony env
cp .env.telephony.example .env.telephony

# 2. Validate compose configuration
docker compose -f docker-compose.telephony.yml --env-file .env.telephony config

# 3. Start telephony services
docker compose -f docker-compose.telephony.yml --env-file .env.telephony up -d --build

# 4. Check container health
docker compose -f docker-compose.telephony.yml ps

# 5. Stop telephony services (preserves volumes)
docker compose -f docker-compose.telephony.yml down
```
