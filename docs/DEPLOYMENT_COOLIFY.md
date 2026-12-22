# Deploying NEQTRA AI to Hostinger VPS with Coolify

This guide deploys the complete NEQTRA AI stack (`web` + `api` + `postgres` + `redis` + `asterisk` + `coturn`) onto a Hostinger VPS running Coolify, with automatic HTTPS, WebRTC WSS (`wss://app.yourdomain.com/ws`), Prisma migrations, and database migration from your local Mac.

---

## 1. Prerequisites on Hostinger VPS

1. **DNS A Records** (in your domain DNS panel, point to your Hostinger VPS IPv4):
   - `app.yourdomain.com` → `<VPS_PUBLIC_IP>` (Neqtra AI Web + API + WSS)
   - *(Optional for Dograh AI Voice on same VPS)* `voice.yourdomain.com` & `voice-api.yourdomain.com` → `<VPS_PUBLIC_IP>`
2. **Hostinger Firewall / UFW Ports** (open in Hostinger hPanel → VPS → Security → Firewall):
   - `80/tcp`, `443/tcp` (Coolify Traefik HTTPS + WSS)
   - `5060/udp`, `5060/tcp`, `5062/udp` (Asterisk SIP & Vobiz SIP Trunk)
   - `10000-10099/udp` (Asterisk RTP voice media)
   - `3478/udp`, `3478/tcp`, `49152-49200/udp` (coturn STUN/TURN WebRTC relay)

---

## 2. Create the Resource in Coolify

1. Open your Coolify dashboard → **Projects** → **+ Add New Resource**.
2. Choose **Git Repository** (Public or Private GitHub App) and select `mchaitanya1118/neqtraai` (`master` branch).
3. Set **Build Pack** to **`Docker Compose`**.
4. Set **Docker Compose Location** to:
   ```text
   /docker-compose.coolify.yml
   ```
5. Click **Continue** — Coolify will detect all 6 services (`web`, `api`, `postgres`, `redis`, `asterisk`, `coturn`).
6. On the **`web`** service settings, set **Domains** to:
   ```text
   https://app.yourdomain.com
   ```
   *(Leave `api`, `postgres`, `redis` without public domains — Nginx inside `web` securely proxies `/api/` and `/ws` over the same HTTPS domain with zero CORS issues.)*

---

## 3. Configure Environment Variables in Coolify

1. Go to **Environment Variables** → click **Developer View**.
2. Copy the template from `.env.coolify.example`, fill in your real values from your local `.env` and `.env.telephony`, and save.
3. **Critical if migrating your local database:** keep the **exact same `ENCRYPTION_KEY`** from your local `.env` so any encrypted mailbox/OAuth tokens stored in Postgres decrypt cleanly on the VPS!
4. Click **Deploy** — Coolify builds `api`, `web`, and `asterisk`, starts `postgres` & `redis`, automatically runs `prisma migrate deploy`, and provisions Let's Encrypt SSL.

---

## 4. Migrate Your Local Database to Hostinger VPS (Zero Errors)

### Step A — Export your local Mac database
Run this on your Mac:
```bash
docker exec neqtra-ai-2-postgres pg_dump -U neqtra -d neqtra_ai --clean --if-exists --no-owner --no-privileges > neqtra_backup.sql
```

### Step B — Upload the backup to your Hostinger VPS
```bash
scp neqtra_backup.sql root@<VPS_PUBLIC_IP>:/root/neqtra_backup.sql
```

### Step C — Restore into Coolify's Postgres container
SSH into your Hostinger VPS (`ssh root@<VPS_PUBLIC_IP>`) and run:
```bash
# Find the Coolify postgres container name
PG_CONTAINER=$(docker ps --format '{{.Names}}' | grep -E 'postgres-' | head -n 1)
echo "Restoring into: $PG_CONTAINER"

# Restore cleanly
cat /root/neqtra_backup.sql | docker exec -i "$PG_CONTAINER" psql -U neqtra -d neqtra_ai

# Clean up the backup file on the server
rm -f /root/neqtra_backup.sql
```
Then restart the `api` service in Coolify so it reconnects cleanly.

---

## 5. Deploying Dograh OSS on the Same VPS (No More Cloudflare Tunnel!)

Once Neqtra is live, deploy Dograh OSS as a second Docker Compose resource in Coolify (or via `docker compose` on the VPS) with:
- `PUBLIC_BASE_URL=https://voice-api.yourdomain.com`
- `BACKEND_API_ENDPOINT=https://voice-api.yourdomain.com`
- `ENABLE_COTURN=true`, `TURN_HOST=<VPS_PUBLIC_IP>`, `TURN_SECRET=<same TURN_STATIC_SECRET>`

Then update `DOGRAH_API_URL=https://voice-api.yourdomain.com` and `DOGRAH_UI_URL=https://voice.yourdomain.com` in Neqtra's Coolify environment variables and redeploy `api`.

---

## 6. Post-Deploy Verification Checklist

- [ ] `https://app.yourdomain.com/api/v1/health` returns `{"status":"healthy"}`
- [ ] Login works with your migrated account and workspaces
- [ ] **Smart Dialer → Softphone** connects cleanly over `wss://app.yourdomain.com/ws` (works on desktop **and** mobile!)
- [ ] Dial `*43` verifies two-way audio + echo
- [ ] Dial `+91...` routes through `vobiz-trunk` with ringback tone and two-way audio
- [ ] **Smart Dialer → Settings** shows green **Dograh** badge and **Test in Browser** works
