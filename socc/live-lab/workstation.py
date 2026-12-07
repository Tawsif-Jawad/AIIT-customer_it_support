"""Dedicated Linux Employee Virtual Machine agent (workstation-001 / employee-001).

Runs inside a separate Apple Virtualization.framework Linux guest connected via
an L2 Virtio-Net Ethernet link (eth0 -> socc-gw gw-vm01 10.220.17.1/24).
All office DNS, HTTP, SMTP, IMAP, LDAP, and SMB traffic traverses the isolated
virtual router and firewall. Control traffic uses virtio-console (/dev/hvc0).
"""
import base64
import datetime
from email import message_from_bytes
import errno
import imaplib
import json
import os
from pathlib import Path
import re
import select
import smtplib
import socket
import ssl
import subprocess
import sys
import time

PREFIX = 'SOCC30_EMP '
CONFIG_DIR = Path('/etc/socc-workstation')
MAIL_CONFIG = CONFIG_DIR / 'mail-client.json'
MAIL_CONFIG_BACKUP = CONFIG_DIR / 'mail-client.backup.json'
MAIL_CERT = CONFIG_DIR / 'mail-ca.pem'
CREDENTIALS_FILE = CONFIG_DIR / 'credentials.json'
SMB_CREDS = CONFIG_DIR / 'smb.credentials'
DISK_TEST = Path('/run/workstation-disk-test')

EMPLOYEE_ID = 'employee-001'
DEVICE_ID = 'workstation-001'
SBU_NAME = 'Business unit 1'
SBU_CODE = 'OFFICE-ALDER'
DEPARTMENT = 'dept-1-1'
EXPECTED_IP = '10.220.17.2'
GATEWAY_IP = '10.220.17.1'
DNS_IP = '10.220.20.2'
MAIL_HOST = 'mail.office.test'
MAIL_IP = '10.220.22.2'
AD_IP = '10.220.21.2'
INTRANET_HOST = 'intranet.office.test'


def run(*args, timeout=6, check=True):
    return subprocess.run(list(args), stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=timeout, check=check)


def respond(payload):
    print(PREFIX + json.dumps(payload), flush=True)


def write_udhcpc_script():
    script = Path('/tmp/udhcpc.sh')
    script.write_text(
        '#!/bin/sh\n'
        'case "$1" in\n'
        '  deconfig)\n'
        '    ip addr flush dev "$interface" || true\n'
        '    ;;\n'
        '  bound|renew)\n'
        '    ip addr replace "$ip/${mask:-24}" dev "$interface"\n'
        '    if [ -n "${router:-}" ]; then\n'
        '      for r in $router; do ip route replace default via "$r" dev "$interface"; break; done\n'
        '    fi\n'
        '    if [ -n "${dns:-}" ]; then\n'
        '      : > /etc/resolv.conf\n'
        '      echo "search office.test" >> /etc/resolv.conf\n'
        '      for d in $dns; do echo "nameserver $d" >> /etc/resolv.conf; done\n'
        '    fi\n'
        '    echo "$ip" > /run/dhcp-lease-ip\n'
        '    ;;\n'
        'esac\n'
    )
    script.chmod(0o755)
    return str(script)


class EmployeeWorkstation:
    def __init__(self):
        self.dhcp_assigned = False
        self.faults = {}
        self.cpu_proc = None
        self.mem_pin = None
        self.app_proc = None
        CONFIG_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
        DISK_TEST.mkdir(mode=0o700, parents=True, exist_ok=True)
        run('mount', '-t', 'tmpfs', '-o', 'size=2m,nodev,nosuid,noexec', 'tmpfs', str(DISK_TEST))
        run('hostname', DEVICE_ID)
        for mod in ('virtio_pci', 'virtio_net', 'af_packet', 'sch_netem'):
            run('modprobe', mod, check=False)
        run('ip', 'link', 'set', 'lo', 'up')
        for _ in range(40):
            if Path('/sys/class/net/eth0').exists():
                break
            time.sleep(0.05)
        if not Path('/sys/class/net/eth0').exists():
            raise RuntimeError('Employee VM missing eth0 Virtio-Net adapter')
        run('ip', 'link', 'set', 'eth0', 'up')
        self.acquire_network(prefer_dhcp=True)
        self.start_companion_app()
        if not MAIL_CONFIG.exists():
            self.write_default_mail_config()

    def write_default_mail_config(self):
        cfg = {
            'account': f'{EMPLOYEE_ID}@office.test',
            'imapHost': MAIL_HOST,
            'imapPort': 1993,
            'smtpHost': MAIL_HOST,
            'smtpPort': 1465,
            'useTls': True,
            'clientName': 'SOCC Linux Mail Client (IMAP4rev1/SMTPS)',
        }
        MAIL_CONFIG.write_text(json.dumps(cfg, indent=2) + '\n')
        os.chmod(MAIL_CONFIG, 0o600)

    def acquire_network(self, prefer_dhcp=True):
        script = write_udhcpc_script()
        Path('/run/dhcp-lease-ip').unlink(missing_ok=True)
        if prefer_dhcp:
            res = run('udhcpc', '-i', 'eth0', '-n', '-q', '-t', '4', '-T', '1', '-s', script, timeout=8, check=False)
            if res.returncode == 0 and Path('/run/dhcp-lease-ip').is_file():
                self.dhcp_assigned = True
                return True
        run('ip', 'addr', 'replace', f'{EXPECTED_IP}/24', 'dev', 'eth0')
        run('ip', 'route', 'replace', 'default', 'via', GATEWAY_IP, 'dev', 'eth0')
        Path('/etc/resolv.conf').write_text(f'search office.test\nnameserver {DNS_IP}\n')
        self.dhcp_assigned = False
        return False

    def start_companion_app(self):
        if self.app_proc and self.app_proc.poll() is None:
            return
        code = (
            'import http.server, socketserver\n'
            'class H(http.server.BaseHTTPRequestHandler):\n'
            '  def do_GET(self):\n'
            '    self.send_response(200); self.send_header("Content-Type","application/json"); self.end_headers()\n'
            '    self.wfile.write(b\'{"app":"workstation-companion","status":"healthy"}\')\n'
            '  def log_message(self, *a): pass\n'
            'socketserver.TCPServer.allow_reuse_address = True\n'
            'with socketserver.TCPServer(("127.0.0.1", 9090), H) as s: s.serve_forever()\n'
        )
        self.app_proc = subprocess.Popen(
            [sys.executable, '-c', code],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
        )
        for _ in range(20):
            try:
                with socket.create_connection(('127.0.0.1', 9090), timeout=0.15):
                    return
            except OSError:
                time.sleep(0.05)

    def companion_healthy(self):
        if not self.app_proc or self.app_proc.poll() is not None:
            return False
        try:
            with socket.create_connection(('127.0.0.1', 9090), timeout=0.25):
                return True
        except OSError:
            return False

    def provision_credentials(self, b64_payload):
        data = json.loads(base64.b64decode(b64_payload.encode('ascii')).decode('utf-8'))
        if 'mailCertPem' in data and data['mailCertPem']:
            MAIL_CERT.write_text(data['mailCertPem'])
            os.chmod(MAIL_CERT, 0o644)
        creds = {
            'mailAccount': data.get('mailAccount', f'{EMPLOYEE_ID}@office.test'),
            'mailPassword': data['mailPassword'],
            'adUsername': data.get('adUsername', EMPLOYEE_ID),
            'adPassword': data.get('adPassword', ''),
            'department': data.get('department', DEPARTMENT),
        }
        fd = os.open(CREDENTIALS_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, 'w') as stream:
            json.dump(creds, stream)
        if creds['adPassword']:
            sfd = os.open(SMB_CREDS, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(sfd, 'w') as stream:
                stream.write(f"username = {creds['adUsername']}\npassword = {creds['adPassword']}\ndomain = SOCC\n")
        if not self.dhcp_assigned:
            self.acquire_network(prefer_dhcp=True)
        return {'ok': True, 'dhcpAssigned': self.dhcp_assigned, 'deviceId': DEVICE_ID, 'employeeId': EMPLOYEE_ID}

    def system_metrics(self):
        def read_cpu():
            out = []
            for line in Path('/proc/stat').read_text().splitlines():
                parts = line.split()
                if parts and re.fullmatch(r'cpu[0-9]+', parts[0]):
                    nums = list(map(int, parts[1:9]))
                    out.append((sum(nums), nums[3] + nums[4]))
            return out
        c1 = read_cpu()
        time.sleep(0.15)
        c2 = read_cpu()
        cores = [round(100.0 * (1.0 - (i2 - i1) / (t2 - t1)), 1)
                 for (t1, i1), (t2, i2) in zip(c1, c2) if t2 > t1]
        mem = {}
        for line in Path('/proc/meminfo').read_text().splitlines():
            parts = line.split()
            if parts and parts[0] in ('MemTotal:', 'MemAvailable:'):
                mem[parts[0].rstrip(':')] = int(parts[1])
        vfs = os.statvfs(DISK_TEST)
        return {
            'cpuBusyPercent': max(cores, default=0.0),
            'memoryTotalKiB': mem.get('MemTotal', 0),
            'memoryAvailableKiB': mem.get('MemAvailable', 0),
            'memoryPinnedBytes': len(self.mem_pin) if self.mem_pin is not None else 0,
            'testDiskTotalBytes': vfs.f_blocks * vfs.f_frsize,
            'testDiskFreeBytes': vfs.f_bavail * vfs.f_frsize,
            'companionAppRunning': self.companion_healthy(),
        }

    def ping_stats(self, target=GATEWAY_IP, count=5):
        res = run('ping', '-c', str(count), '-i', '0.05', '-W', '1', target, timeout=max(4, count), check=False)
        tx_rx = re.search(r'(\d+)\s+packets transmitted,\s+(\d+)\s+(?:packets )?received,\s+(\d+(?:\.\d+)?)%\s+packet loss', res.stdout)
        rtt = re.search(r'min/avg/max(?:/\S+)?\s*=\s*([0-9.]+)/([0-9.]+)/([0-9.]+)', res.stdout)
        if not tx_rx:
            return {'reachable': False, 'transmitted': count, 'received': 0, 'packetLossPercent': 100.0, 'avgRttMs': None}
        rx = int(tx_rx.group(2))
        return {
            'reachable': rx > 0,
            'transmitted': int(tx_rx.group(1)),
            'received': rx,
            'packetLossPercent': float(tx_rx.group(3)),
            'avgRttMs': round(float(rtt.group(2)), 2) if rtt else None,
        }

    def dns_lookup(self, hostname=MAIL_HOST):
        res = run('timeout', '2', 'nslookup', '-type=A', hostname, DNS_IP, timeout=3, check=False)
        answers = res.stdout.partition('Name:')[2]
        match = re.search(r'^Address:\s+(\S+)', answers, re.MULTILINE)
        return {
            'resolved': res.returncode == 0 and match is not None,
            'address': match.group(1) if match else None,
        }

    def status(self):
        addr_info = json.loads(run('ip', '-j', 'addr', 'show', 'dev', 'eth0', check=False).stdout or '[]')
        link_info = json.loads(run('ip', '-j', 'link', 'show', 'dev', 'eth0', check=False).stdout or '[]')
        routes = run('ip', 'route', 'show', check=False).stdout.strip().splitlines()
        ipv4 = next((a['local'] for item in addr_info for a in item.get('addr_info', []) if a.get('family') == 'inet'), None)
        mac = link_info[0].get('address') if link_info else None
        link_up = bool(link_info and 'UP' in link_info[0].get('flags', []))
        gw_ping = self.ping_stats(GATEWAY_IP, count=3) if link_up else {'reachable': False, 'packetLossPercent': 100.0, 'avgRttMs': None}
        dns_mail = self.dns_lookup(MAIL_HOST) if gw_ping['reachable'] else {'resolved': False, 'address': None}
        dns_web = self.dns_lookup(INTRANET_HOST) if gw_ping['reachable'] else {'resolved': False, 'address': None}
        http_ok = False
        http_ms = None
        if dns_web['resolved']:
            t0 = time.monotonic()
            h = run('curl', '--silent', '--fail', '--noproxy', '*', '--connect-timeout', '1.0', '--max-time', '2.0',
                    '--resolve', f"{INTRANET_HOST}:8080:{dns_web['address']}", '-o', '/dev/null',
                    f'http://{INTRANET_HOST}:8080/', timeout=3, check=False)
            if h.returncode == 0:
                http_ok = True
                http_ms = round((time.monotonic() - t0) * 1000.0, 2)
        mail_cfg = json.loads(MAIL_CONFIG.read_text()) if MAIL_CONFIG.exists() else {}
        return {
            'ok': True,
            'vmRole': 'employee-linux-vm',
            'employeeId': EMPLOYEE_ID,
            'aiitUserId': 'FIC-001',
            'aiitEmail': 'employee1@example.test',
            'deviceId': DEVICE_ID,
            'hostname': socket.gethostname(),
            'os': f'Alpine Linux ({os.uname().sysname} {os.uname().release} {os.uname().machine})',
            'sbu': SBU_NAME,
            'sbuCode': SBU_CODE,
            'departmentId': DEPARTMENT,
            'network': {
                'interface': 'eth0',
                'macAddress': mac,
                'ipAddress': ipv4,
                'subnet': '10.220.17.0/24',
                'gateway': GATEWAY_IP,
                'dnsServer': DNS_IP,
                'dhcpAssigned': self.dhcp_assigned,
                'linkUp': link_up,
                'gatewayReachable': gw_ping['reachable'],
                'avgRttMs': gw_ping['avgRttMs'],
                'packetLossPercent': gw_ping['packetLossPercent'],
                'routes': routes,
                'noBypassRoute': all(GATEWAY_IP in r or '10.220.17.0/24' in r for r in routes if r.strip()),
                'dnsResolvedMail': dns_mail['resolved'],
                'dnsResolvedWeb': dns_web['resolved'],
                'intranetHttpReachable': http_ok,
                'intranetHttpMs': http_ms,
            },
            'mailClientConfig': mail_cfg,
            'credentialsProvisioned': CREDENTIALS_FILE.is_file() and MAIL_CERT.is_file(),
            'metrics': self.system_metrics(),
            'activeEndpointFaults': [
                {'id': fid, 'kind': f['kind'], 'startedAt': f['startedAt'], 'expiresAt': f['expiresAt']}
                for fid, f in self.faults.items()
            ],
            'measuredAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
        }

    def tls_context(self, verify_tls=True):
        if verify_tls and MAIL_CERT.is_file():
            ctx = ssl.create_default_context(cafile=str(MAIL_CERT))
            ctx.minimum_version = ssl.TLSVersion.TLSv1_2
            return ctx
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        return ctx

    def resolve_via_office_dns(self, host):
        if re.fullmatch(r'\d+\.\d+\.\d+\.\d+', host):
            return host
        lookup = self.dns_lookup(host)
        if not lookup['resolved'] or not lookup['address']:
            raise socket.gaierror(socket.EAI_AGAIN, f'DNS lookup failed for {host} via {DNS_IP}')
        return lookup['address']

    def mail_sync(self):
        t0 = time.monotonic()
        if not CREDENTIALS_FILE.is_file():
            return {'ok': False, 'errorCode': 'NOT_PROVISIONED', 'errorDetail': 'Mailbox credentials not provisioned yet', 'elapsedMs': 0}
        cfg = json.loads(MAIL_CONFIG.read_text())
        creds = json.loads(CREDENTIALS_FILE.read_text())
        host = cfg.get('imapHost', MAIL_HOST)
        port = int(cfg.get('imapPort', 1993))
        account = cfg.get('account', creds['mailAccount'])
        try:
            target_ip = self.resolve_via_office_dns(host)
            ctx = self.tls_context(bool(cfg.get('useTls', True)))
            with imaplib.IMAP4_SSL(target_ip, port, ssl_context=ctx, timeout=2.5) as inbox:
                status, _ = inbox.login(account, creds['mailPassword'])
                if status != 'OK':
                    raise imaplib.IMAP4.error('Authentication rejected')
                inbox.select('INBOX')
                _, data = inbox.search(None, 'ALL')
                nums = (data[0] or b'').split()
                messages = []
                for num in reversed(nums[-25:]):
                    st, rows = inbox.fetch(num, '(RFC822)')
                    if st == 'OK' and rows and isinstance(rows[0], tuple):
                        parsed = message_from_bytes(rows[0][1])
                        body_text = ''
                        if parsed.is_multipart():
                            for part in parsed.walk():
                                if part.get_content_type() == 'text/plain':
                                    payload = part.get_payload(decode=True) or b''
                                    body_text = payload.decode('utf-8', errors='replace')
                                    break
                        else:
                            payload = parsed.get_payload(decode=True)
                            body_text = payload.decode('utf-8', errors='replace') if isinstance(payload, bytes) else str(parsed.get_payload())
                        messages.append({
                            'seq': int(num.decode('ascii')),
                            'messageId': (parsed.get('Message-ID') or '').strip(),
                            'from': (parsed.get('From') or '').strip(),
                            'to': (parsed.get('To') or '').strip(),
                            'subject': (parsed.get('Subject') or '(No subject)').strip(),
                            'date': (parsed.get('Date') or '').strip(),
                            'snippet': body_text.strip()[:240],
                        })
                return {
                    'ok': True,
                    'account': account,
                    'server': f'{host}:{port}',
                    'resolvedIp': target_ip,
                    'count': len(nums),
                    'messages': messages,
                    'elapsedMs': round((time.monotonic() - t0) * 1000.0, 2),
                }
        except socket.gaierror as err:
            return {'ok': False, 'errorCode': 'DNS_RESOLUTION_FAILED', 'errorDetail': str(err), 'server': f'{host}:{port}', 'elapsedMs': round((time.monotonic() - t0) * 1000.0, 2)}
        except imaplib.IMAP4.error as err:
            return {'ok': False, 'errorCode': 'IMAP_AUTH_OR_PROTOCOL_ERROR', 'errorDetail': str(err), 'server': f'{host}:{port}', 'elapsedMs': round((time.monotonic() - t0) * 1000.0, 2)}
        except ssl.SSLError as err:
            return {'ok': False, 'errorCode': 'TLS_HANDSHAKE_FAILED', 'errorDetail': str(err), 'server': f'{host}:{port}', 'elapsedMs': round((time.monotonic() - t0) * 1000.0, 2)}
        except (TimeoutError, ConnectionRefusedError, OSError) as err:
            code = 'CONNECTION_REFUSED' if isinstance(err, ConnectionRefusedError) else 'NETWORK_TIMEOUT_OR_UNREACHABLE'
            return {'ok': False, 'errorCode': code, 'errorDetail': str(err), 'server': f'{host}:{port}', 'elapsedMs': round((time.monotonic() - t0) * 1000.0, 2)}

    def mail_send(self, b64_payload):
        t0 = time.monotonic()
        if not CREDENTIALS_FILE.is_file():
            return {'ok': False, 'errorCode': 'NOT_PROVISIONED', 'errorDetail': 'Mailbox credentials not provisioned yet'}
        req = json.loads(base64.b64decode(b64_payload.encode('ascii')).decode('utf-8'))
        cfg = json.loads(MAIL_CONFIG.read_text())
        creds = json.loads(CREDENTIALS_FILE.read_text())
        host = cfg.get('smtpHost', MAIL_HOST)
        port = int(cfg.get('smtpPort', 1465))
        sender = creds['mailAccount']
        recipient = str(req['to']).strip().lower()
        subject = str(req.get('subject', 'Test message')).replace('\r', ' ').replace('\n', ' ')[:160]
        body = str(req.get('body', '')).replace('\r\n', '\n')[:4000]
        msg_id = str(req.get('messageId') or f'emp01-{int(time.time()*1000)}').strip('<>')
        if '@' not in msg_id:
            msg_id = f'{msg_id}@office.test'
        wire = (
            f'Message-ID: <{msg_id}>\r\n'
            f'From: {sender}\r\n'
            f'To: {recipient}\r\n'
            f'Date: {datetime.datetime.now(datetime.timezone.utc).strftime("%a, %d %b %Y %H:%M:%S +0000")}\r\n'
            f'Subject: {subject}\r\n'
            f'\r\n'
            + body.replace('\n', '\r\n')
        )
        try:
            target_ip = self.resolve_via_office_dns(host)
            ctx = self.tls_context(bool(cfg.get('useTls', True)))
            with smtplib.SMTP_SSL(target_ip, port, local_hostname='workstation-001.office.test', context=ctx, timeout=2.5) as smtp:
                smtp.ehlo()
                auth_b64 = base64.b64encode(f'\0{sender}\0{creds["mailPassword"]}'.encode('ascii')).decode('ascii')
                acode, amsg = smtp.docmd('AUTH', 'PLAIN ' + auth_b64)
                if acode != 235:
                    raise smtplib.SMTPAuthenticationError(acode, amsg)
                smtp.sendmail(sender, [recipient], wire.encode('utf-8'))
                return {
                    'ok': True,
                    'from': sender,
                    'to': recipient,
                    'messageId': f'<{msg_id}>',
                    'server': f'{host}:{port}',
                    'elapsedMs': round((time.monotonic() - t0) * 1000.0, 2),
                }
        except socket.gaierror as err:
            return {'ok': False, 'errorCode': 'DNS_RESOLUTION_FAILED', 'errorDetail': str(err), 'server': f'{host}:{port}', 'elapsedMs': round((time.monotonic() - t0) * 1000.0, 2)}
        except smtplib.SMTPAuthenticationError as err:
            return {'ok': False, 'errorCode': 'SMTP_AUTH_FAILED', 'errorDetail': f'{err.smtp_code} {err.smtp_error.decode("ascii","replace")}', 'server': f'{host}:{port}', 'elapsedMs': round((time.monotonic() - t0) * 1000.0, 2)}
        except smtplib.SMTPException as err:
            return {'ok': False, 'errorCode': 'SMTP_PROTOCOL_ERROR', 'errorDetail': str(err), 'server': f'{host}:{port}', 'elapsedMs': round((time.monotonic() - t0) * 1000.0, 2)}
        except (TimeoutError, ConnectionRefusedError, OSError) as err:
            code = 'CONNECTION_REFUSED' if isinstance(err, ConnectionRefusedError) else 'NETWORK_TIMEOUT_OR_UNREACHABLE'
            return {'ok': False, 'errorCode': code, 'errorDetail': str(err), 'server': f'{host}:{port}', 'elapsedMs': round((time.monotonic() - t0) * 1000.0, 2)}

    def enterprise_mail_probe(self, delivery=None):
        dns_ok = self.dns_lookup(MAIL_HOST)['resolved']
        net_ok = run('ping', '-c', '1', '-W', '1', GATEWAY_IP, timeout=2, check=False).returncode == 0
        res = {'dns': dns_ok, 'network': net_ok, 'smtp': False, 'imap': False, 'smtpAuth': None, 'imapAuth': None, 'received': None}
        if not CREDENTIALS_FILE.is_file() or not net_ok:
            return res
        creds = json.loads(CREDENTIALS_FILE.read_text())
        cfg = json.loads(MAIL_CONFIG.read_text()) if MAIL_CONFIG.exists() else {}
        ctx = self.tls_context(True)
        smtp_port = int(cfg.get('smtpPort', 1465))
        imap_port = int(cfg.get('imapPort', 1993))
        target_ip = MAIL_IP if not dns_ok else (self.dns_lookup(cfg.get('smtpHost', MAIL_HOST))['address'] or MAIL_IP)
        try:
            with smtplib.SMTP_SSL(target_ip, smtp_port, local_hostname='probe.office.test', context=ctx, timeout=1.5) as smtp:
                res['smtp'] = True
                smtp.ehlo()
                auth = base64.b64encode(f'\0{creds["mailAccount"]}\0{creds["mailPassword"]}'.encode('ascii')).decode('ascii')
                code, _ = smtp.docmd('AUTH', 'PLAIN ' + auth)
                res['smtpAuth'] = (code == 235)
        except Exception:
            pass
        try:
            with imaplib.IMAP4_SSL(target_ip, imap_port, ssl_context=ctx, timeout=1.5) as inbox:
                res['imap'] = True
                try:
                    st, _ = inbox.login(creds['mailAccount'], creds['mailPassword'])
                    res['imapAuth'] = (st == 'OK')
                except imaplib.IMAP4.error:
                    res['imapAuth'] = False
                if delivery and res['imapAuth']:
                    mark = f'Message-ID: <{delivery}@office.test>'.encode('ascii')
                    inbox.select('INBOX')
                    _, ids = inbox.search(None, 'ALL')
                    found = False
                    for num in reversed((ids[0] or b'').split()):
                        st, rows = inbox.fetch(num, '(RFC822)')
                        if st == 'OK' and rows and isinstance(rows[0], tuple):
                            if mark in rows[0][1].split(b'\r\n\r\n', 1)[0].splitlines():
                                found = True
                                break
                    res['received'] = found
        except Exception:
            pass
        return res

    def web_browse(self):
        t0 = time.monotonic()
        lookup = self.dns_lookup(INTRANET_HOST)
        if not lookup['resolved']:
            return {'ok': False, 'errorCode': 'DNS_RESOLUTION_FAILED', 'url': f'http://{INTRANET_HOST}:8080/', 'elapsedMs': round((time.monotonic() - t0) * 1000.0, 2)}
        res = run('curl', '--silent', '--show-error', '--fail', '--noproxy', '*', '--connect-timeout', '1.5', '--max-time', '3.0',
                  '--resolve', f"{INTRANET_HOST}:8080:{lookup['address']}", f'http://{INTRANET_HOST}:8080/', timeout=4, check=False)
        elapsed = round((time.monotonic() - t0) * 1000.0, 2)
        if res.returncode != 0:
            return {'ok': False, 'errorCode': 'HTTP_UNREACHABLE', 'errorDetail': res.stderr.strip()[:200], 'url': f'http://{INTRANET_HOST}:8080/', 'elapsedMs': elapsed}
        return {'ok': True, 'url': f'http://{INTRANET_HOST}:8080/', 'resolvedIp': lookup['address'], 'body': res.stdout.strip()[:240], 'elapsedMs': elapsed}

    def smb_check(self):
        if not SMB_CREDS.is_file():
            return {'ownAccess': 'unavailable', 'otherAccess': 'unavailable'}
        def check_share(share_name):
            try:
                res = run('smbclient', f'//{AD_IP}/{share_name}', '-p', '445', '-A', str(SMB_CREDS), '--use-kerberos=off', '-c', 'get readme.txt -', timeout=3, check=False)
            except subprocess.TimeoutExpired:
                return 'unavailable'
            if res.returncode == 0 and f'Fictional departmental workspace for {share_name}' in res.stdout:
                return 'readable'
            if any(tok in res.stdout + res.stderr for tok in ('NT_STATUS_ACCESS_DENIED', 'NT_STATUS_ACCOUNT_DISABLED', 'NT_STATUS_ACCOUNT_LOCKED_OUT', 'NT_STATUS_LOGON_FAILURE')):
                return 'denied'
            return 'unavailable'
        return {'ownAccess': check_share(DEPARTMENT), 'otherAccess': check_share('dept-2-1')}

    # --- My Files: real Samba access as this employee (read-only shares) ---------
    FILE_SHARES = {'dept-1-1': 'My team folder', 'dept-2-1': "Another team's folder"}
    FILE_NAME = re.compile(r'^[a-z0-9][a-z0-9._-]{0,63}\.(txt|csv)$')

    def _smb(self, share, action, timeout=4):
        return run('smbclient', f'//{AD_IP}/{share}', '-p', '445', '-A', str(SMB_CREDS), '--use-kerberos=off',
                   '-c', action, timeout=timeout, check=False)

    @staticmethod
    def _smb_state(res):
        text = (res.stdout or '') + (res.stderr or '')
        if any(tok in text for tok in ('NT_STATUS_ACCESS_DENIED', 'NT_STATUS_ACCOUNT_DISABLED',
                                       'NT_STATUS_ACCOUNT_LOCKED_OUT', 'NT_STATUS_LOGON_FAILURE', 'NT_STATUS_BAD_NETWORK_NAME')):
            return 'denied'
        return 'unavailable'

    def files_list(self):
        if not SMB_CREDS.is_file():
            return {'ok': False, 'errorCode': 'NOT_PROVISIONED'}
        folders = []
        for share in self.FILE_SHARES:
            try:
                res = self._smb(share, 'ls')
            except subprocess.TimeoutExpired:
                folders.append({'share': share, 'access': 'unavailable', 'errorCode': 'TIMEOUT', 'files': []})
                continue
            if res.returncode != 0:
                folders.append({'share': share, 'access': self._smb_state(res), 'errorCode': (res.stderr or res.stdout or '').strip()[-160:], 'files': []})
                continue
            files = []
            for line in res.stdout.splitlines():
                m = re.match(r'^\s{2}(\S.*?)\s+([A-Z]*)\s+(\d+)\s+(\w{3} \w{3}\s+\d+ \d\d:\d\d:\d\d \d{4})$', line)
                if not m or 'D' in m.group(2) or not self.FILE_NAME.match(m.group(1)):
                    continue
                files.append({'name': m.group(1), 'size': int(m.group(3)), 'modified': m.group(4)})
            folders.append({'share': share, 'access': 'readable', 'files': sorted(files, key=lambda f: f['name'])})
        return {'ok': True, 'folders': folders}

    def files_read(self, share, name):
        if share not in self.FILE_SHARES or not self.FILE_NAME.match(name or ''):
            return {'ok': False, 'errorCode': 'NOT_ALLOWED'}
        if not SMB_CREDS.is_file():
            return {'ok': False, 'errorCode': 'NOT_PROVISIONED'}
        try:
            res = self._smb(share, f'get {name} -')
        except subprocess.TimeoutExpired:
            return {'ok': False, 'access': 'unavailable', 'errorCode': 'TIMEOUT'}
        if res.returncode != 0:
            return {'ok': False, 'access': self._smb_state(res), 'errorCode': (res.stderr or '').strip()[-160:]}
        content = res.stdout
        # smbclient appends a transfer summary line to stdout after the file body
        content = re.sub(r'\n?getting file .*$', '', content, flags=re.S)
        return {'ok': True, 'share': share, 'name': name, 'content': content[:65536], 'truncated': len(content) > 65536}

    def apply_fault(self, kind, fault_id, ttl_sec):
        ttl = max(10, min(600, int(ttl_sec)))
        if fault_id in self.faults or any(f['kind'] == kind for f in self.faults.values()):
            return {'ok': False, 'error': 'Conflicting endpoint fault already active'}
        now = datetime.datetime.now(datetime.timezone.utc)
        if kind == 'mail-client-misconfig':
            MAIL_CONFIG_BACKUP.write_text(MAIL_CONFIG.read_text())
            os.chmod(MAIL_CONFIG_BACKUP, 0o600)
            cfg = json.loads(MAIL_CONFIG.read_text())
            cfg['imapPort'] = 2993
            MAIL_CONFIG.write_text(json.dumps(cfg, indent=2) + '\n')
        elif kind == 'high-cpu':
            workload = (
                'import resource, time\n'
                f'resource.setrlimit(resource.RLIMIT_CPU, ({ttl + 2}, {ttl + 5}))\n'
                f'end = time.monotonic() + {ttl}\n'
                'while time.monotonic() < end: pass\n'
            )
            self.cpu_proc = subprocess.Popen([sys.executable, '-c', workload],
                                             stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        elif kind == 'high-memory':
            # Bounded 32 MiB allocation inside 256 MiB guest; touches pages so /proc/meminfo reflects real pressure safely.
            buf = bytearray(32 * 1024 * 1024)
            for idx in range(0, len(buf), 4096):
                buf[idx] = 0x5A
            self.mem_pin = buf
        elif kind == 'app-down':
            if self.app_proc and self.app_proc.poll() is None:
                self.app_proc.terminate()
                self.app_proc.wait(timeout=3)
            self.app_proc = None
        elif kind == 'disk-full':
            fill = DISK_TEST / 'disposable-fill.bin'
            with fill.open('wb', buffering=0) as stream:
                try:
                    for _ in range(48):
                        stream.write(bytes(65536))
                except OSError as err:
                    if err.errno != errno.ENOSPC:
                        raise
        else:
            return {'ok': False, 'error': f'Unsupported endpoint fault: {kind}'}
        self.faults[fault_id] = {
            'id': fault_id,
            'kind': kind,
            'startedAt': now.isoformat(),
            'expiresAt': (now + datetime.timedelta(seconds=ttl)).isoformat(),
            'deadline': time.monotonic() + ttl,
        }
        return {'ok': True, 'faultId': fault_id, 'kind': kind}

    def restore_fault(self, fault_id):
        fault = self.faults.get(fault_id)
        if not fault:
            return {'ok': False, 'error': 'Unknown endpoint fault'}
        kind = fault['kind']
        if kind == 'mail-client-misconfig':
            if MAIL_CONFIG_BACKUP.is_file():
                MAIL_CONFIG.write_text(MAIL_CONFIG_BACKUP.read_text())
                MAIL_CONFIG_BACKUP.unlink(missing_ok=True)
            else:
                self.write_default_mail_config()
        elif kind == 'high-cpu':
            if self.cpu_proc and self.cpu_proc.poll() is None:
                self.cpu_proc.terminate()
                self.cpu_proc.wait(timeout=3)
            self.cpu_proc = None
        elif kind == 'high-memory':
            self.mem_pin = None
        elif kind == 'app-down':
            self.start_companion_app()
        elif kind == 'disk-full':
            (DISK_TEST / 'disposable-fill.bin').unlink(missing_ok=True)
        del self.faults[fault_id]
        return {'ok': True, 'faultId': fault_id, 'restored': kind}

    def restore_all(self):
        for fid in list(self.faults.keys()):
            self.restore_fault(fid)
        return {'ok': True, 'activeEndpointFaults': []}


def main():
    try:
        ws = EmployeeWorkstation()
        respond({'ready': True, 'deviceId': DEVICE_ID, 'employeeId': EMPLOYEE_ID, 'dhcpAssigned': ws.dhcp_assigned})
        while True:
            for fid, f in list(ws.faults.items()):
                if time.monotonic() >= f['deadline']:
                    ws.restore_fault(fid)
                    respond({'event': 'auto-restore', 'faultId': fid})
            if not select.select([sys.stdin], [], [], 0.25)[0]:
                continue
            line = sys.stdin.readline()
            if not line:
                ws.restore_all()
                break
            parts = line.strip().split(' ', 4)
            cmd = parts[0] if parts else ''
            try:
                if cmd == 'shutdown':
                    ws.restore_all()
                    os.sync()
                    respond({'ok': True, 'shutdown': True})
                    break
                elif cmd == 'status':
                    respond(ws.status())
                elif cmd == 'renew-dhcp':
                    ok = ws.acquire_network(prefer_dhcp=True)
                    respond({'ok': True, 'dhcpAssigned': ok})
                elif cmd == 'provision-credentials' and len(parts) >= 2:
                    respond(ws.provision_credentials(parts[1]))
                elif cmd == 'mail-sync':
                    respond(ws.mail_sync())
                elif cmd == 'mail-send' and len(parts) >= 2:
                    respond(ws.mail_send(parts[1]))
                elif cmd == 'mail-probe':
                    delivery = parts[1] if len(parts) >= 2 else None
                    respond({
                        'employeeId': EMPLOYEE_ID,
                        'segment': SBU_NAME,
                        'departmentId': DEPARTMENT,
                        'source': 'guest-enterprise-probe',
                        'service': 'mail',
                        'data': ws.enterprise_mail_probe(delivery),
                        'measuredAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
                    })
                elif cmd == 'files-probe':
                    respond({
                        'employeeId': EMPLOYEE_ID,
                        'segment': SBU_NAME,
                        'departmentId': DEPARTMENT,
                        'source': 'guest-enterprise-probe',
                        'service': 'files',
                        'data': ws.smb_check(),
                        'measuredAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
                    })
                elif cmd == 'web-browse':
                    respond(ws.web_browse())
                elif cmd == 'files-list':
                    respond(ws.files_list())
                elif cmd == 'files-read' and len(parts) == 3:
                    respond(ws.files_read(parts[1], parts[2]))
                elif cmd == 'ping':
                    cnt = int(parts[1]) if len(parts) >= 2 and parts[1].isdigit() else 8
                    target = parts[2] if len(parts) >= 3 and re.fullmatch(r'10\.220\.\d+\.\d+', parts[2]) else DNS_IP
                    respond(ws.ping_stats(target=target, count=min(20, max(1, cnt))))
                elif cmd == 'fault-apply' and len(parts) >= 4:
                    respond(ws.apply_fault(parts[1], parts[2], parts[3]))
                elif cmd == 'fault-restore' and len(parts) >= 2:
                    respond(ws.restore_fault(parts[1]))
                elif cmd == 'emergency-restore':
                    respond(ws.restore_all())
                else:
                    respond({'ok': False, 'error': 'Unknown workstation operation'})
            except Exception as exc:
                respond({'ok': False, 'error': type(exc).__name__})
    except Exception as fatal:
        respond({'ready': False, 'error': str(fatal)[:300]})
        time.sleep(3600)


if __name__ == '__main__':
    main()
