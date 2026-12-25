ARG PG_VERSION=16
FROM postgres:${PG_VERSION}-alpine
RUN apk add --no-cache curl openssl
COPY backup.sh restore.sh lib.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/backup.sh /usr/local/bin/restore.sh
ENTRYPOINT []
CMD ["backup.sh", "--daily"]
