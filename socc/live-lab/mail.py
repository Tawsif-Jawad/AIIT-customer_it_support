"""Disposable TLS mail witness for fictional local recipients only."""
import base64
import binascii
import hmac
import imaplib
import json
import os
import re
import secrets
import smtplib
import socketserver
import ssl
import subprocess
import sys
import threading
from socc_storage import write_json
import time
from pathlib import Path

ADDRESS = '10.220.22.2'
SMTP, IMAP = 1465, 1993
ROOT = Path(os.environ.get('SOCC_GUEST_STATE','/tmp'))/'office-mail'
MESSAGES = ROOT/'messages'
STARTUP_ID='ee8b28a2-5b3a-4423-aca1-ce71afda0fc4'
SENDER = 'employee-003@office.test'
RECIPIENT = 'employee-005@office.test'


def mailbox_read(account):
    path=MESSAGES/(account+'.json')
    return [base64.b64decode(value,validate=True) for value in json.loads(path.read_text())] if path.exists() else []


def mailbox_append(account, mailbox, message):
    write_json(MESSAGES/(account+'.json'),[base64.b64encode(item).decode('ascii') for item in [*mailbox,message]])


def active_accounts():
    accounts=json.loads((ROOT/'accounts.json').read_text())
    return {name:secret for name,secret in accounts.items() if isinstance(secret,str)}


def receipt(inbox, delivery):
    mark=('Message-ID: <'+delivery+'@office.test>').encode()
    inbox.select('INBOX')
    _, ids=inbox.search(None,'ALL')
    for number in reversed((ids[0] or b'').split()):
        status, rows=inbox.fetch(number,'(RFC822)')
        if status=='OK' and rows and isinstance(rows[0],tuple):
            if mark in rows[0][1].split(b'\r\n\r\n',1)[0].splitlines():
                return True
    return False


class MailServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self, address, handler):
        self.slots = threading.BoundedSemaphore(12)
        super().__init__(address, handler)

    def process_request(self, request, addr):
        if self.slots.acquire(blocking=False):
            try:
                super().process_request(request, addr)
            except BaseException:
                self.slots.release()
                raise
        else:
            self.shutdown_request(request)

    def process_request_thread(self, request, addr):
        try:
            super().process_request_thread(request, addr)
        finally:
            self.slots.release()

    def get_request(self):
        conn, addr = super().get_request()
        conn.settimeout(8)
        try:
            return self.tls.wrap_socket(conn, server_side=True), addr
        except OSError:
            conn.close()
            raise


class Connection(socketserver.StreamRequestHandler):
    def line(self, limit=1024):
        value = self.rfile.readline(limit+1)
        if not value or len(value) > limit or not value.endswith(b'\n'):
            raise EOFError()
        return value.rstrip(b'\r\n')

    def send(self, value):
        self.wfile.write(value.encode('ascii') + b'\r\n')

    def authorized(self, user, secret):
        expected = active_accounts().get(user)
        return expected is not None and hmac.compare_digest(expected, secret)

    def handle(self):
        try:
            self.protocol()
        except (EOFError, OSError, ValueError):
            return


class Submission(Connection):
    def protocol(self):
        self.send('220 office.test ready')
        user = sender = recipient = None
        while True:
            command, _, args = self.line().decode('ascii').partition(' ')
            command = command.upper()
            if command in ('EHLO', 'HELO'):
                self.send('250-office.test')
                self.send('250 AUTH PLAIN')
            elif command == 'AUTH' and args[:6].upper() == 'PLAIN ':
                sender = recipient = None
                try:
                    _, name, secret = base64.b64decode(args[6:], validate=True).decode('ascii').split('\0')
                except (binascii.Error, ValueError):
                    name = secret = ''
                user = name if self.authorized(name, secret) else None
                self.send('235 Authenticated' if user else '535 Authentication failed')
            elif command == 'MAIL':
                sender = bool(user in active_accounts() and args.lower() == f'from:<{user}>')
                recipient = None
                self.send('250 Accepted' if sender else '553 Sender denied')
            elif command == 'RCPT':
                match = re.fullmatch(r'to:<([^<>]+)>', args.lower())
                recipient = match[1] if sender and match and match[1] in active_accounts() else None
                self.send('250 Accepted' if recipient else '550 Local recipients only')
            elif command == 'DATA' and recipient:
                self.send('354 End with a dot')
                message = bytearray()
                while True:
                    row = self.line()
                    if row == b'.':
                        break
                    message.extend((row[1:] if row.startswith(b'..') else row) + b'\r\n')
                    if len(message) > 65536:
                        self.send('552 Message size limit')
                        return
                with self.server.lock:
                    mailbox = mailbox_read(recipient)
                    wire = bytes(message)
                    marker = re.search(rb'^Message-ID: (<[a-f0-9-]{36}@office\.test>)\r$',wire,re.MULTILINE)
                    if user not in active_accounts() or recipient not in active_accounts():
                        self.send('550 Account revoked')
                    elif user == SENDER and marker and any(marker[0] in stored.split(b'\r\n\r\n',1)[0]+b'\r' for stored in mailbox):
                        self.send('250 Stored locally')
                    elif len(mailbox) >= 100:
                        self.send('452 Mailbox full')
                    else:
                        mailbox_append(recipient,mailbox,wire)
                        self.send('250 Stored locally')
                sender = recipient = None
            elif command == 'RSET':
                sender = recipient = None
                self.send('250 Reset')
            elif command == 'QUIT':
                self.send('221 Bye')
                return
            else:
                self.send('503 Command not available')


class Inbox(Connection):
    def protocol(self):
        self.send('* OK office.test IMAP ready')
        user = None
        selected = False
        while True:
            tag, command, *args = self.line().decode('ascii').split(' ')
            if not re.fullmatch(r'[a-zA-Z0-9]+', tag):
                return
            command = command.upper()
            if user and user not in active_accounts():
                self.send('* BYE Account access revoked')
                return
            if command == 'CAPABILITY':
                self.send('* CAPABILITY IMAP4rev1')
            elif command == 'LOGIN' and len(args) == 2:
                name, secret = [field.strip('"') for field in args]
                if user or not self.authorized(name, secret):
                    self.send(tag + ' NO Authentication failed')
                    continue
                user = name
            elif command == 'SELECT' and user and args == ['INBOX']:
                selected = True
                with self.server.lock:
                    self.send(f'* {len(mailbox_read(user))} EXISTS')
                self.send('* FLAGS (\\Seen)')
                self.send('* 0 RECENT')
                self.send('* OK [UIDVALIDITY 1] This guest session')
            elif command == 'SEARCH' and selected and args == ['ALL']:
                with self.server.lock:
                    ids = ' '.join(map(str,range(1,len(mailbox_read(user))+1)))
                self.send('* SEARCH ' + ids)
            elif command == 'FETCH' and selected and len(args) == 2 and args[1] == '(RFC822)':
                number = int(args[0]) if re.fullmatch(r'\d{1,3}',args[0]) else 0
                with self.server.lock:
                    mailbox = mailbox_read(user)
                    message = mailbox[number-1] if 0 < number <= len(mailbox) else None
                if message is None:
                    self.send(tag + ' NO Message unavailable')
                    continue
                self.send(f'* {number} FETCH (RFC822 {{{len(message)}}}')
                self.wfile.write(message)
                self.send(')')
            elif command == 'LOGOUT':
                self.send('* BYE Closing')
                self.send(tag + ' OK LOGOUT completed')
                return
            else:
                self.send(tag + ' BAD Command not available')
                continue
            self.send(tag + ' OK ' + command + ' completed')


def serve():
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.minimum_version = ssl.TLSVersion.TLSv1_2
    tls.load_cert_chain(ROOT / 'cert.pem', ROOT / 'key.pem')
    lock = threading.Lock()
    servers = []
    for port, handler in [(SMTP, Submission), (IMAP, Inbox)]:
        server = MailServer((ADDRESS, port), handler)
        server.tls, server.lock = tls, lock
        servers.append(server)
    os.setgroups([])
    os.setgid(65534)
    os.setuid(65534)
    thread = threading.Thread(target=servers[0].serve_forever, daemon=True)
    thread.start()
    servers[1].serve_forever()


def verify():
    accounts = json.loads((ROOT / 'accounts.json').read_text())
    tls = ssl.create_default_context(cafile=str(ROOT / 'cert.pem'))
    subject = 'Subject: SOCC mailbox witness'
    print('smtp-connect', flush=True)
    with smtplib.SMTP_SSL(ADDRESS, SMTP, local_hostname='probe.office.test',context=tls,timeout=4) as smtp:
        print('smtp-capability', flush=True)
        assert smtp.ehlo()[0] == 250
        assert 'PLAIN' in smtp.esmtp_features.get('auth','').upper().split()
        print('smtp-authenticate', flush=True)
        auth = base64.b64encode(('\0' + SENDER + '\0' + accounts[SENDER]).encode('ascii')).decode('ascii')
        code, _ = smtp.docmd('AUTH','PLAIN ' + auth)
        if code != 235:
            raise smtplib.SMTPResponseException(code,b'Fixture authentication failed')
        print('smtp-sender-authorization', flush=True)
        assert smtp.mail(RECIPIENT)[0] == 553
        assert smtp.mail(SENDER)[0] == 250
        print('smtp-recipient-authorization', flush=True)
        assert smtp.rcpt('external@example.invalid')[0] == 550
        assert smtp.rset()[0] == 250
        print('smtp-submit', flush=True)
        assert not smtp.sendmail(SENDER, RECIPIENT, 'Message-ID: <'+STARTUP_ID+'@office.test>\r\n'+subject+'\r\n\r\nLocal delivery.')
    print('imap-connect', flush=True)
    with imaplib.IMAP4_SSL(ADDRESS, IMAP, ssl_context=tls, timeout=4) as inbox:
        try:
            inbox.login(RECIPIENT,'invalid-password')
        except imaplib.IMAP4.error:
            pass
        else:
            raise RuntimeError('Unauthenticated IMAP login succeeded')
        print('imap-authenticate', flush=True)
        assert inbox.login(RECIPIENT,accounts[RECIPIENT])[0] == 'OK'
        print('imap-select', flush=True)
        assert receipt(inbox,STARTUP_ID)
    print('imap-isolation', flush=True)
    with imaplib.IMAP4_SSL(ADDRESS, IMAP, ssl_context=tls, timeout=4) as own:
        assert own.login(SENDER,accounts[SENDER])[0] == 'OK'
        assert not receipt(own,STARTUP_ID)


def _ensure_cert_san():
    cert_path = ROOT / 'cert.pem'
    key_path = ROOT / 'key.pem'
    needs_regen = not cert_path.is_file() or not key_path.is_file()
    if not needs_regen:
        chk = subprocess.run(
            ['openssl', 'x509', '-in', str(cert_path), '-noout', '-ext', 'subjectAltName'],
            stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=5
        )
        if 'DNS:mail.office.test' not in chk.stdout:
            needs_regen = True
    if needs_regen:
        subprocess.run(
            ['openssl', 'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
             '-nodes', '-keyout', str(key_path), '-out', str(cert_path), '-days', '365',
             '-subj', '/CN=mail.office.test',
             '-addext', f'subjectAltName=DNS:mail.office.test,IP:{ADDRESS}'],
            check=True, stdin=subprocess.DEVNULL, capture_output=True, timeout=15
        )
        os.chown(key_path, 0, 65534)
        os.chmod(key_path, 0o640)
        os.chmod(cert_path, 0o644)


def start(employees, probe_namespace):
    all_employees = list(dict.fromkeys([*employees, 'employee-001', 'employee-002']))
    if not ROOT.exists():
        ROOT.mkdir(mode=0o710)
        os.chown(ROOT,0,65534)
        MESSAGES.mkdir(mode=0o700)
        os.chown(MESSAGES,65534,65534)
        accounts = {employee + '@office.test': secrets.token_urlsafe(24) for employee in all_employees}
        write_json(ROOT/'accounts.json',accounts,0o640,65534)
        _ensure_cert_san()
        (ROOT/'provisioned-v1').touch(mode=0o600,exist_ok=False)
        os.sync()
    if not (ROOT/'provisioned-v1').is_file() or not MESSAGES.is_dir():
        raise RuntimeError('Mailbox provisioning requires IT reconciliation')
    existing_accounts = json.loads((ROOT/'accounts.json').read_text())
    changed = False
    for emp in all_employees:
        acct = emp + '@office.test'
        if acct not in existing_accounts:
            existing_accounts[acct] = secrets.token_urlsafe(24)
            changed = True
    if changed:
        write_json(ROOT/'accounts.json', existing_accounts, 0o640, 65534)
    _ensure_cert_san()
    with Path('/tmp/socc-mail.log').open('a') as log:
        process = subprocess.Popen(['ip','netns','exec','socc-mail','python3','/socc_mail.py','serve'],
                                   stdin=subprocess.DEVNULL,stdout=log,stderr=log)
    allowed_phases = ('smtp-connect','smtp-capability','smtp-authenticate','smtp-sender-authorization','smtp-recipient-authorization',
                      'smtp-submit','imap-connect','imap-authenticate','imap-select','imap-fetch','imap-isolation')
    phase = 'startup'
    for _ in range(4):
        try:
            result = subprocess.run(['ip','netns','exec',probe_namespace,'python3','/socc_mail.py','verify'],
                                    stdin=subprocess.DEVNULL,capture_output=True,timeout=18)
        except subprocess.TimeoutExpired as error:
            phases = (error.stdout or b'').decode('ascii', errors='ignore').splitlines()
            phase = next((step for step in reversed(phases) if step in allowed_phases), phase)
            process.terminate()
            raise RuntimeError('Internal mail witness timed out at ' + phase) from None
        phases = result.stdout.decode('ascii',errors='ignore').splitlines()
        phase = next((step for step in reversed(phases) if step in allowed_phases), phase)
        codes = [value for value in phases if re.fullmatch(r'(smtp-code-\d{3}|smtp-transport-error|socket-timeout)',value)]
        if result.returncode == 0:
            return process, {'smtpTls':True,'imapTls':True,'authenticatedDelivery':True,'externalRecipientDenied':True,'crossMailboxIsolated':True}
        if process.poll() is not None:
            raise RuntimeError('Internal mail daemon exited')
        time.sleep(0.25)
    process.terminate()
    raise RuntimeError('Internal mail witness did not complete at ' + phase + (' (' + codes[-1] + ')' if codes else ''))


def inspect_mail(identity, delivery=None, read_only=False):
    account=identity+'@office.test'
    accounts=json.loads((ROOT/'accounts.json').read_text())
    if isinstance(accounts.get(account),dict):
        accounts[account]=accounts[account]['held']
    tls=ssl.create_default_context(cafile=str(ROOT/'cert.pem'))
    result={'smtp':False,'imap':False,'smtpAuth':None,'imapAuth':None,'received':None}
    try:
        with smtplib.SMTP_SSL(ADDRESS,SMTP,local_hostname='probe.office.test',context=tls,timeout=1.2) as smtp:
            result['smtp']=True
            try:
                principal=SENDER if delivery and not read_only else account
                if principal in accounts:
                    smtp.login(principal,accounts[principal])
                    result['smtpAuth']=True
                else:
                    result['smtpAuth']=False
            except smtplib.SMTPAuthenticationError:
                result['smtpAuth']=False
            if delivery and not read_only and result['smtpAuth']:
                marker='<'+delivery+'@office.test>'
                smtp.sendmail(SENDER,account,'Message-ID: '+marker+'\r\nSubject: AIIT support update\r\n\r\nOpen AIIT to review your support request.')
    except (OSError,smtplib.SMTPException):
        pass
    try:
        with imaplib.IMAP4_SSL(ADDRESS,IMAP,ssl_context=tls,timeout=1.2) as inbox:
            result['imap']=True
            try:
                if account in accounts:
                    inbox.login(account,accounts[account])
                    result['imapAuth']=True
                else:
                    result['imapAuth']=False
            except imaplib.IMAP4.error:
                result['imapAuth']=False
            if delivery and result['imapAuth']:
                result['received']=receipt(inbox,delivery)
    except (OSError,imaplib.IMAP4.error):
        pass
    return result


AUTH_LOCKS = ROOT / 'v3-auth-locks.json'


def _read_auth_locks():
    return json.loads(AUTH_LOCKS.read_text()) if AUTH_LOCKS.is_file() else {}


def client_bootstrap(identity='employee-001'):
    account = identity + '@office.test'
    locks = _read_auth_locks()
    accounts = json.loads((ROOT / 'accounts.json').read_text())
    secret = locks.get(account) or accounts.get(account)
    if isinstance(secret, dict):
        secret = secret.get('held')
    return {
        'mailAccount': account,
        'mailPassword': secret,
        'mailCertPem': (ROOT / 'cert.pem').read_text(),
    }


def lock_mail_auth(identity):
    account = identity + '@office.test'
    locks = _read_auth_locks()
    accounts = json.loads((ROOT / 'accounts.json').read_text())
    if account not in accounts or not isinstance(accounts[account], str):
        raise RuntimeError('Target disposable mail account unavailable')
    if account not in locks:
        locks[account] = accounts[account]
        write_json(AUTH_LOCKS, locks, 0o600, 0)
    accounts[account] = '__DISPOSABLE_AUTH_FAULT__' + secrets.token_urlsafe(24)
    write_json(ROOT / 'accounts.json', accounts, 0o640, 65534)


def unlock_mail_auth(identity):
    account = identity + '@office.test'
    locks = _read_auth_locks()
    if account not in locks:
        return
    accounts = json.loads((ROOT / 'accounts.json').read_text())
    accounts[account] = locks.pop(account)
    write_json(ROOT / 'accounts.json', accounts, 0o640, 65534)
    write_json(AUTH_LOCKS, locks, 0o600, 0)


def unlock_all_mail_auth():
    locks = _read_auth_locks()
    if not locks:
        return
    accounts = json.loads((ROOT / 'accounts.json').read_text())
    for account, secret in locks.items():
        accounts[account] = secret
    write_json(ROOT / 'accounts.json', accounts, 0o640, 65534)
    AUTH_LOCKS.unlink(missing_ok=True)


def server_mailbox_status(identity, message_id=None):
    from email import message_from_bytes
    account = identity + '@office.test'
    messages = mailbox_read(account)
    summaries = []
    matched = False
    needle = f'<{message_id}@office.test>' if message_id and '@' not in message_id else (f'<{message_id.strip("<>")}>' if message_id else None)
    for idx, wire in enumerate(messages, 1):
        parsed = message_from_bytes(wire)
        mid = (parsed.get('Message-ID') or '').strip()
        subj = (parsed.get('Subject') or '').strip()
        frm = (parsed.get('From') or '').strip()
        if needle and mid == needle:
            matched = True
        summaries.append({'seq': idx, 'messageId': mid, 'from': frm, 'subject': subj})
    return {
        'account': account,
        'storedCount': len(messages),
        'messageMatched': matched if needle else None,
        'queriedMessageId': needle,
        'recentMessages': summaries[-10:],
    }


def send_test_message(sender_id, recipient_id, message_id, b64_payload):
    payload = json.loads(base64.b64decode(b64_payload.encode('ascii')).decode('utf-8'))
    sender = sender_id + '@office.test'
    recipient = recipient_id + '@office.test'
    locks = _read_auth_locks()
    accounts = json.loads((ROOT / 'accounts.json').read_text())
    secret = locks.get(sender) or accounts.get(sender)
    if isinstance(secret, dict):
        secret = secret.get('held')
    mid = message_id if '@' in message_id else f'{message_id}@office.test'
    subject = str(payload.get('subject', 'SOCC 3.0 Test Email')).replace('\r', ' ').replace('\n', ' ')[:160]
    body = str(payload.get('body', 'Test message body')).replace('\r\n', '\n')[:2000]
    wire = (
        f'Message-ID: <{mid.strip("<>")}>\r\n'
        f'From: {sender}\r\n'
        f'To: {recipient}\r\n'
        f'Subject: {subject}\r\n'
        f'\r\n'
        + body.replace('\n', '\r\n')
    )
    tls = ssl.create_default_context(cafile=str(ROOT / 'cert.pem'))
    with smtplib.SMTP_SSL(ADDRESS, SMTP, local_hostname='probe.office.test', context=tls, timeout=3.0) as smtp:
        smtp.ehlo()
        auth = base64.b64encode(f'\0{sender}\0{secret}'.encode('ascii')).decode('ascii')
        code, msg = smtp.docmd('AUTH', 'PLAIN ' + auth)
        if code != 235:
            raise smtplib.SMTPAuthenticationError(code, msg)
        smtp.sendmail(sender, [recipient], wire.encode('utf-8'))
    return {'ok': True, 'from': sender, 'to': recipient, 'messageId': f'<{mid.strip("<>")}>', 'subject': subject}


if __name__ == '__main__':
    if sys.argv[1] == 'serve':
        serve()
    elif sys.argv[1] == 'receipt':
        print(json.dumps(inspect_mail(*sys.argv[2:],read_only=True)))
    elif sys.argv[1] == 'inspect':
        print(json.dumps(inspect_mail(*sys.argv[2:])))
    elif sys.argv[1] == 'send-test':
        try:
            print(json.dumps(send_test_message(sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5])))
        except Exception as exc:
            print(json.dumps({'ok': False, 'error': type(exc).__name__, 'detail': str(exc)[:200]}))
    elif sys.argv[1] == 'verify':
        try:
            verify()
        except smtplib.SMTPResponseException as error:
            print('smtp-code-' + str(error.smtp_code), flush=True)
            sys.exit(1)
        except smtplib.SMTPException:
            print('smtp-transport-error', flush=True)
            sys.exit(1)
        except TimeoutError:
            print('socket-timeout', flush=True)
            sys.exit(1)
