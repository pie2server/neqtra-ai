#!/usr/bin/env bash
set -euo pipefail

# Only substitute explicit deployment variables so Asterisk runtime variables like ${EXTEN} are preserved.
ALLOWED_VARS='${ASTERISK_ARI_USER} ${ASTERISK_ARI_PASSWORD} ${ASTERISK_EXTERNAL_IP} ${SIP_TEST_1001_PASSWORD} ${SIP_TEST_1002_PASSWORD} ${VOBIZ_TRUNK_HOST} ${VOBIZ_TRUNK_USER} ${VOBIZ_TRUNK_PASSWORD} ${VOBIZ_CALLER_ID}'

for tmpl in /etc/asterisk/templates/*.conf.tmpl; do
  name="$(basename "$tmpl" .tmpl)"
  envsubst "$ALLOWED_VARS" < "$tmpl" > "/etc/asterisk/$name"
  chown asterisk:asterisk "/etc/asterisk/$name"
done

exec "$@"
