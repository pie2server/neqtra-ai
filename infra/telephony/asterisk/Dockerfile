# Multi-arch (linux/arm64 + linux/amd64) Asterisk 20 LTS container for NEQTRA AI Smart Dialer
# Uses Alpine 3.21 which ships Asterisk 20 LTS + SRTP + Opus natively (Debian dropped asterisk from main).
FROM alpine:3.21

RUN apk add --no-cache \
    asterisk \
    asterisk-srtp \
    asterisk-opus \
    asterisk-sounds-en \
    asterisk-curl \
    bash \
    ca-certificates \
    curl \
    gettext-envsubst \
    openssl

# Generate self-signed DTLS/WSS certs for local dev (replace with Let's Encrypt in prod)
RUN mkdir -p /etc/asterisk/keys /var/spool/asterisk/recording /var/log/asterisk /var/run/asterisk \
  && openssl req -x509 -newkey rsa:2048 -nodes \
     -keyout /etc/asterisk/keys/asterisk.key \
     -out /etc/asterisk/keys/asterisk.crt \
     -days 365 \
     -subj "/CN=neqtra.local" \
  && cat /etc/asterisk/keys/asterisk.crt /etc/asterisk/keys/asterisk.key > /etc/asterisk/keys/asterisk.pem \
  && chown -R asterisk:asterisk /etc/asterisk/keys /var/spool/asterisk/recording /var/log/asterisk /var/run/asterisk

COPY config/*.conf.tmpl /etc/asterisk/templates/
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

EXPOSE 5060/udp 5060/tcp 8088/tcp 8089/tcp 10000-10099/udp

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["asterisk", "-f", "-vvv", "-U", "asterisk", "-G", "asterisk"]
