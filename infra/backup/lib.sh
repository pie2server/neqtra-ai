# Shared by backup.sh and restore.sh. The key goes through stdin, so it never shows up in the process list.
s3() {
  curl -fsS --retry 3 --max-time 3600 --aws-sigv4 "aws:amz:${BACKUP_S3_REGION:-us-east-1}:s3" -K - "$@" <<CONFIG
user = "${BACKUP_S3_ACCESS_KEY}:${BACKUP_S3_SECRET_KEY}"
CONFIG
}
s3_url() { echo "${BACKUP_S3_ENDPOINT%/}/${BACKUP_S3_BUCKET}/$1"; }

# A server that was set up in the browser keeps the address of its database here
if [ -z "${PGHOST:-}" ] && [ -f /config/database.sh ]; then
  into=${PGDATABASE:-}
  . /config/database.sh
  export PGDATABASE="${into:-$PGDATABASE}"
fi
