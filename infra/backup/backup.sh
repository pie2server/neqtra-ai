#!/bin/sh
# Backs up the database in PGHOST/PGUSER/PGPASSWORD/PGDATABASE. With --daily it repeats every day.
# Encrypted when BACKUP_PASSPHRASE is set, and copied to BACKUP_S3_* only then.
# shortcut: one upload per file, which S3 limits to 5 GB; use multipart uploads for larger databases.
set -eu
. /usr/local/bin/lib.sh
DIR=${BACKUP_DIR:-/backups}
KEEP_DAYS=${BACKUP_KEEP_DAYS:-14}

ping() {
  [ -z "${BACKUP_HEARTBEAT_URL:-}" ] || curl -fsS --retry 3 --max-time 15 -o /dev/null "${BACKUP_HEARTBEAT_URL}$1" || true
}

run() (
  set -eu
  umask 077
  mkdir -p "$DIR"
  rm -f "$DIR"/*.part
  name="${PGDATABASE}_$(date -u +%Y%m%d_%H%M%S).dump"
  pg_dump --format=custom --no-owner --no-privileges --file="$DIR/$name.part"
  # A dump that can't be read back is not a backup
  pg_restore --list "$DIR/$name.part" >/dev/null
  if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
    openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass env:BACKUP_PASSPHRASE \
      -in "$DIR/$name.part" -out "$DIR/$name.enc.part"
    rm "$DIR/$name.part"
    name="$name.enc"
  fi
  mv "$DIR/$name.part" "$DIR/$name"
  if [ -n "${BACKUP_S3_ENDPOINT:-}" ]; then
    [ -n "${BACKUP_PASSPHRASE:-}" ] || { echo "Not copied: set BACKUP_PASSPHRASE first" >&2; exit 1; }
    s3 -o /dev/null -T "$DIR/$name" "$(s3_url "$name")"
    echo "Copied to storage: $name"
  else
    echo "Only on this server: set BACKUP_S3_ENDPOINT to keep a copy elsewhere" >&2
  fi
  find "$DIR" -name '*.dump*' -mtime "+$KEEP_DAYS" -delete
  echo "Backup done: $name ($(du -h "$DIR/$name" | cut -f1))"
)

if [ "${1:-}" != "--daily" ]; then run; exit; fi
trap 'exit 0' TERM INT
while :; do
  # Not "if run": that would switch off "stop at the first error" inside it
  set +e; run; ok=$?; set -e
  if [ "$ok" -eq 0 ]; then ping ""; wait_for=86400; else echo "Backup FAILED, trying again in an hour" >&2; ping "/fail"; wait_for=3600; fi
  sleep "$wait_for" & wait $!
done
