#!/bin/sh
# restore.sh <file> [--replace]   Puts a backup into the database in PGHOST/PGUSER/PGPASSWORD/PGDATABASE.
# <file> is a name in /backups, or in the backup storage when it is not on this server.
set -eu
. /usr/local/bin/lib.sh
DIR=${BACKUP_DIR:-/backups}
name=$(basename "${1:?Name the backup file}")
tables=$(psql -Atc "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")
if [ "$tables" -gt 0 ] && [ "${2:-}" != "--replace" ]; then
  echo "The database $PGDATABASE is not empty. Add --replace to overwrite it." >&2
  exit 1
fi
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
file="$DIR/$name"
if [ ! -f "$file" ]; then
  file="$tmp/$name"
  s3 -o "$file" "$(s3_url "$name")"
fi
case "$name" in
  *.enc)
    openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_PASSPHRASE -in "$file" -out "$tmp/dump"
    file="$tmp/dump"
    ;;
esac
# All or nothing: a failure leaves the database as it was
pg_restore --clean --if-exists --no-owner --no-privileges --single-transaction --exit-on-error --dbname="$PGDATABASE" "$file"
echo "Restored $name into $PGDATABASE"
