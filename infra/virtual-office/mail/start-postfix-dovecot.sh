#!/bin/sh
# Isolated Postfix + Dovecot Functional Test Mail Stack Entrypoint (Synthetic .test Domain Only)
set -eu

apk add --no-cache postfix dovecot openssl >/dev/null 2>&1 || true

mkdir -p /etc/socc-mail/tls /var/mail/vhosts/office.test /run/dovecot
if [ ! -f /etc/socc-mail/tls/mail.crt ]; then
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
    -keyout /etc/socc-mail/tls/mail.key -out /etc/socc-mail/tls/mail.crt \
    -days 365 -subj "/CN=mail.office.test" -addext "subjectAltName=DNS:mail.office.test,IP:10.220.22.2"
fi

postconf -e "myhostname = mail.office.test"
postconf -e "mydomain = office.test"
postconf -e "myorigin = \$mydomain"
postconf -e "inet_interfaces = all"
postconf -e "inet_protocols = ipv4"
postconf -e "mydestination = localhost"
postconf -e "virtual_mailbox_domains = office.test"
postconf -e "virtual_mailbox_base = /var/mail/vhosts"
postconf -e "virtual_transport = lmtp:unix:private/dovecot-lmtp"
postconf -e "mynetworks = 127.0.0.0/8"
postconf -e "default_transport = error:External mail relay disabled in isolated SOCC lab"
postconf -e "relay_transport = error:External mail relay disabled in isolated SOCC lab"
postconf -e "smtpd_tls_cert_file = /etc/socc-mail/tls/mail.crt"
postconf -e "smtpd_tls_key_file = /etc/socc-mail/tls/mail.key"
postconf -e "smtpd_tls_security_level = encrypt"
postconf -e "smtpd_sasl_type = dovecot"
postconf -e "smtpd_sasl_path = private/auth"
postconf -e "smtpd_sasl_auth_enable = yes"

postfix start
exec dovecot -F
