# Backups and alerts

## Backups

The `backup` service in `docker-compose.coolify.yml` (and the one in `docker-compose.dograh.coolify.yml`) saves the
database when it starts and then every 24 hours. It keeps 14 days on the server (`BACKUP_KEEP_DAYS`).

**A backup on the same server is lost with that server.** To keep a copy elsewhere, use any S3 storage
(Cloudflare R2, Backblaze B2, AWS) at another provider and set:

| Setting | Value |
|---|---|
| `BACKUP_PASSPHRASE` | A long random text. Needed for the copy, because backups are encrypted first |
| `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION`, `BACKUP_S3_BUCKET` | The address, region and bucket of the storage |
| `BACKUP_S3_ACCESS_KEY`, `BACKUP_S3_SECRET_KEY` | A key that may only use this bucket |

- Store `BACKUP_PASSPHRASE` **and** `ENCRYPTION_KEY` in a password manager. Without the first, backups can't be opened.
  Without the second, connected mailboxes and keys inside them can't be read.
- Old copies in the storage are not deleted. Set a lifecycle rule there, for example 30 days.
- Call recordings and uploaded files are not in the database. Turn on versioning in the storage that holds them.

### Restore

Practice this once before launch, and every three months, into an empty database:

```bash
docker exec <postgres container> createdb -U neqtra restore_test
docker exec -e PGDATABASE=restore_test <backup container> restore.sh neqtra_ai_20261225_020000.dump.enc
```

The file is taken from the server, or from the storage if it isn't there. To overwrite the live database, stop the
`api` service, run `restore.sh <file> --replace` without `PGDATABASE`, and start `api` again. If anything fails, the
database stays as it was.

## Alerts

A server that is down can't send a message about it, so the alarm has to be outside. With a service such as
healthchecks.io, create two checks and connect your phone, email or Telegram there:

| Setting | Schedule in the service | Raises the alarm when |
|---|---|---|
| `HEARTBEAT_URL` | every 5 minutes, 10 minutes grace | The API or its background jobs stop, Redis is down, or the voice server is down while a receptionist is on |
| `BACKUP_HEARTBEAT_URL` | every day, 2 hours grace | A backup failed or didn't run. Use a check of its own for the Dograh server |

Also let an uptime service open these addresses every minute:

- `https://<your domain>/` for the website
- `https://<your domain>/api/v1/health` for the API and its database
- `https://<your voice API domain>/api/v1/health` for the voice server
