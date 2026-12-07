"""SOCC 3.0 Router, Firewall, Service & Multi-Device Fault Engine inside Office Infra VM."""
import datetime
import json
from pathlib import Path
import re
import subprocess
import time

GATEWAY = 'socc-gw'
DNS_IP = '10.220.20.2'
AD_IP = '10.220.21.2'
MAIL_IP = '10.220.22.2'

EMPLOYEE_NET = {
    'employee-001': ('vm-external', '10.220.17.2', '10.220.17.1', 'gw-vm01', 'Business unit 1', 'dept-1-1'),
    'employee-003': ('socc-a', '10.220.11.2', '10.220.11.1', 'gw-a', 'Business unit 2', 'dept-2-1'),
    'employee-005': ('socc-b', '10.220.12.2', '10.220.12.1', 'gw-b', 'Business unit 3', 'dept-3-1'),
    'employee-004': ('socc-c', '10.220.13.2', '10.220.13.1', 'gw-c', 'Business unit 2', 'dept-2-2'),
    'employee-006': ('socc-d', '10.220.14.2', '10.220.14.1', 'gw-d', 'Business unit 3', 'dept-3-2'),
    'employee-007': ('socc-e', '10.220.15.2', '10.220.15.1', 'gw-e', 'Business unit 1', 'dept-1-1'),
    'employee-008': ('socc-f', '10.220.16.2', '10.220.16.1', 'gw-f', 'Business unit 1', 'dept-1-2'),
}

SBU_GROUPS = {
    'sbu-1': ['employee-001', 'employee-007', 'employee-008'],
    'sbu-2': ['employee-003', 'employee-004'],
    'sbu-3': ['employee-005', 'employee-006'],
}


def _run(*args, ns=None, check=True, timeout=8):
    cmd = ['ip', 'netns', 'exec', ns, *args] if ns else list(args)
    return subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=timeout, check=check)


def _table_name(fault_id):
    clean = re.sub(r'[^a-f0-9]', '', fault_id.lower())[:12]
    return f'socc_v3_{clean}'


class V3RouterEngine:
    def __init__(self, lab, peerlink_enabled=False):
        self.lab = lab
        self.peerlink = peerlink_enabled
        self.faults = {}
        self.dhcp_proc = None
        if self.peerlink:
            self.start_dhcp_server()

    def start_dhcp_server(self):
        if self.dhcp_proc and self.dhcp_proc.poll() is None:
            return
        Path('/tmp/socc-dhcp.leases').touch(exist_ok=True)
        cmd = [
            'dnsmasq',
            '--keep-in-foreground',
            '--port=0',
            '--interface=gw-vm01',
            '--bind-dynamic',
            '--no-resolv',
            '--no-hosts',
            '--dhcp-authoritative',
            '--dhcp-range=10.220.17.2,10.220.17.20,255.255.255.0,1h',
            '--dhcp-host=52:54:00:22:17:02,10.220.17.2,workstation-001',
            '--dhcp-option=3,10.220.17.1',
            f'--dhcp-option=6,{DNS_IP}',
            '--user=root',
            '--dhcp-leasefile=/tmp/socc-dhcp.leases',
            '--pid-file=/tmp/socc-dhcp.pid',
        ]
        with open('/tmp/socc-dhcp.log', 'a') as log:
            self.dhcp_proc = subprocess.Popen(
                ['ip', 'netns', 'exec', GATEWAY, *cmd],
                stdin=subprocess.DEVNULL, stdout=log, stderr=log
            )

    def bootstrap_emp01(self):
        from socc_mail import client_bootstrap
        from socc_directory import workstation_ad_bootstrap
        mail_info = client_bootstrap('employee-001')
        ad_info = workstation_ad_bootstrap('employee-001')
        return {
            'ok': True,
            **mail_info,
            **ad_info,
            'department': 'dept-1-1',
            'sbu': 'OFFICE-ALDER',
        }

    def expire_due(self):
        expired = []
        now_mono = time.monotonic()
        for fid, f in list(self.faults.items()):
            if now_mono >= f['deadline']:
                try:
                    self.rollback(fid, reason='expired')
                    expired.append(fid)
                except Exception:
                    f['deadline'] = now_mono + 2.0
        return expired

    def status(self):
        leases = []
        lease_path = Path('/tmp/socc-dhcp.leases')
        if lease_path.is_file():
            for line in lease_path.read_text().splitlines():
                cols = line.split()
                if len(cols) >= 4:
                    leases.append({'mac': cols[1], 'ip': cols[2], 'hostname': cols[3]})
        gw_links = json.loads(_run('ip', '-j', 'link', 'show', ns=GATEWAY, check=False).stdout or '[]')
        nft_tables = _run('nft', 'list', 'tables', ns=GATEWAY, check=False).stdout.strip().splitlines()
        return {
            'ok': True,
            'peerLinkEnabled': self.peerlink,
            'dhcpRunning': bool(self.dhcp_proc and self.dhcp_proc.poll() is None),
            'dhcpLeases': leases,
            'routerInterfaces': [
                {'name': item.get('ifname'), 'up': 'UP' in item.get('flags', [])}
                for item in gw_links if item.get('ifname') != 'lo'
            ],
            'nftablesTables': nft_tables,
            'activeV3Faults': [
                {k: v for k, v in f.items() if k != 'deadline'}
                for f in self.faults.values()
            ],
        }

    def _apply_nft(self, ns, table, ruleset):
        script = f'/tmp/{table}.nft'
        Path(script).write_text(ruleset)
        _run('nft', '-f', script, ns=ns)
        Path(script).unlink(missing_ok=True)

    def inject(self, kind, target, fault_id, ttl_sec, param=None):
        ttl = max(10, min(600, int(ttl_sec)))
        if fault_id in self.faults:
            return {'ok': True, 'idempotent': True, 'fault': {k: v for k, v in self.faults[fault_id].items() if k != 'deadline'}}
        for existing in self.faults.values():
            if existing['kind'] == kind and existing['target'] == target:
                return {'ok': False, 'error': 'Conflicting identical fault already active on target'}
            if existing['target'] == target and ('disconnect' in (existing['kind'], kind)):
                return {'ok': False, 'error': 'Conflicting connectivity fault active on target'}
        table = _table_name(fault_id)
        cleanup = []

        if kind in ('mail-incoming-block', 'mail-outgoing-block'):
            if target not in EMPLOYEE_NET:
                return {'ok': False, 'error': 'Unknown employee target'}
            emp_ip = EMPLOYEE_NET[target][1]
            dport = 1993 if kind == 'mail-incoming-block' else 1465
            rules = (
                f'table inet {table} {{\n'
                f'  chain forward {{\n'
                f'    type filter hook forward priority -10; policy accept;\n'
                f'    ip saddr {emp_ip} ip daddr {MAIL_IP} tcp dport {dport} reject with tcp reset\n'
                f'  }}\n'
                f'}}\n'
            )
            self._apply_nft(GATEWAY, table, rules)
            cleanup.append(('nft', GATEWAY, table))

        elif kind == 'mail-server-down':
            rules = (
                f'table inet {table} {{\n'
                f'  chain input {{\n'
                f'    type filter hook input priority -10; policy accept;\n'
                f'    tcp dport {{ 1465, 1993 }} reject with tcp reset\n'
                f'  }}\n'
                f'}}\n'
            )
            self._apply_nft('socc-mail', table, rules)
            cleanup.append(('nft', 'socc-mail', table))

        elif kind == 'mail-auth-fail':
            if target not in EMPLOYEE_NET:
                return {'ok': False, 'error': 'Unknown employee target'}
            from socc_mail import lock_mail_auth
            lock_mail_auth(target)
            cleanup.append(('mail-auth', target))

        elif kind == 'dns-device-block':
            if target not in EMPLOYEE_NET:
                return {'ok': False, 'error': 'Unknown employee target'}
            emp_ip = EMPLOYEE_NET[target][1]
            rules = (
                f'table inet {table} {{\n'
                f'  chain forward {{\n'
                f'    type filter hook forward priority -10; policy accept;\n'
                f'    ip saddr {emp_ip} ip daddr {DNS_IP} udp dport 53 reject\n'
                f'    ip saddr {emp_ip} ip daddr {DNS_IP} tcp dport 53 reject with tcp reset\n'
                f'  }}\n'
                f'}}\n'
            )
            self._apply_nft(GATEWAY, table, rules)
            cleanup.append(('nft', GATEWAY, table))

        elif kind == 'dns-dept-block':
            members = SBU_GROUPS.get(target)
            if not members:
                members = [emp for emp, meta in EMPLOYEE_NET.items() if meta[5] == target]
            if not members:
                return {'ok': False, 'error': 'Unknown department/SBU target'}
            addrs = ', '.join(EMPLOYEE_NET[m][1] for m in members)
            rules = (
                f'table inet {table} {{\n'
                f'  chain forward {{\n'
                f'    type filter hook forward priority -10; policy accept;\n'
                f'    ip saddr {{ {addrs} }} ip daddr {DNS_IP} udp dport 53 reject\n'
                f'    ip saddr {{ {addrs} }} ip daddr {DNS_IP} tcp dport 53 reject with tcp reset\n'
                f'  }}\n'
                f'}}\n'
            )
            self._apply_nft(GATEWAY, table, rules)
            cleanup.append(('nft', GATEWAY, table))

        elif kind == 'dns-office-down':
            if self.lab.dns and self.lab.dns.poll() is None:
                self.lab.dns.terminate()
                self.lab.dns.wait(timeout=3)
            cleanup.append(('service-dns',))

        elif kind == 'device-disconnect':
            if target not in EMPLOYEE_NET:
                return {'ok': False, 'error': 'Unknown employee target'}
            gw_iface = EMPLOYEE_NET[target][3]
            rules = (
                f'table inet {table} {{\n'
                f'  chain input {{\n'
                f'    type filter hook input priority -10; policy accept;\n'
                f'    iifname "{gw_iface}" drop\n'
                f'  }}\n'
                f'  chain forward {{\n'
                f'    type filter hook forward priority -10; policy accept;\n'
                f'    iifname "{gw_iface}" drop\n'
                f'    oifname "{gw_iface}" drop\n'
                f'  }}\n'
                f'}}\n'
            )
            self._apply_nft(GATEWAY, table, rules)
            cleanup.append(('nft', GATEWAY, table))

        elif kind == 'net-latency':
            targets = SBU_GROUPS[target] if target in SBU_GROUPS else ([target] if target in EMPLOYEE_NET else None)
            if not targets:
                return {'ok': False, 'error': 'Unknown latency target'}
            delay_ms = max(40, min(1200, int(param or 180)))
            for emp in targets:
                gw_iface = EMPLOYEE_NET[emp][3]
                _run('tc', 'qdisc', 'replace', 'dev', gw_iface, 'root', 'netem', 'delay', f'{delay_ms}ms', ns=GATEWAY)
                cleanup.append(('tc', GATEWAY, gw_iface))

        elif kind == 'net-pktloss':
            if target not in EMPLOYEE_NET:
                return {'ok': False, 'error': 'Unknown packet-loss target'}
            loss_pct = max(10, min(100, int(param or 50)))
            gw_iface = EMPLOYEE_NET[target][3]
            _run('tc', 'qdisc', 'replace', 'dev', gw_iface, 'root', 'netem', 'loss', f'{loss_pct}%', ns=GATEWAY)
            cleanup.append(('tc', GATEWAY, gw_iface))

        elif kind == 'service-unreach':
            if target not in EMPLOYEE_NET:
                return {'ok': False, 'error': 'Unknown employee target'}
            emp_ip = EMPLOYEE_NET[target][1]
            rules = (
                f'table inet {table} {{\n'
                f'  chain forward {{\n'
                f'    type filter hook forward priority -10; policy accept;\n'
                f'    ip saddr {emp_ip} ip daddr {DNS_IP} tcp dport 8080 reject with tcp reset\n'
                f'  }}\n'
                f'}}\n'
            )
            self._apply_nft(GATEWAY, table, rules)
            cleanup.append(('nft', GATEWAY, table))

        elif kind == 'firewall-restrict':
            if target not in EMPLOYEE_NET:
                return {'ok': False, 'error': 'Unknown employee target'}
            emp_ip = EMPLOYEE_NET[target][1]
            rules = (
                f'table inet {table} {{\n'
                f'  chain forward {{\n'
                f'    type filter hook forward priority -10; policy accept;\n'
                f'    ip saddr {emp_ip} ip daddr {AD_IP} tcp dport {{ 389, 445 }} reject with tcp reset\n'
                f'  }}\n'
                f'}}\n'
            )
            self._apply_nft(GATEWAY, table, rules)
            cleanup.append(('nft', GATEWAY, table))

        elif kind == 'fileserver-down':
            rules = (
                f'table inet {table} {{\n'
                f'  chain input {{\n'
                f'    type filter hook input priority -10; policy accept;\n'
                f'    tcp dport 445 reject with tcp reset\n'
                f'  }}\n'
                f'}}\n'
            )
            self._apply_nft('socc-ad', table, rules)
            cleanup.append(('nft', 'socc-ad', table))

        elif kind == 'share-perm':
            if target not in EMPLOYEE_NET:
                return {'ok': False, 'error': 'Unknown employee target'}
            from socc_directory import set_membership
            dept = EMPLOYEE_NET[target][5]
            set_membership(target, dept, False)
            cleanup.append(('share-perm', target, dept))

        elif kind == 'web-down':
            if self.lab.http and self.lab.http.poll() is None:
                self.lab.http.terminate()
                self.lab.http.wait(timeout=3)
            cleanup.append(('service-http',))

        elif kind == 'account-lock':
            if target not in EMPLOYEE_NET:
                return {'ok': False, 'error': 'Unknown employee target'}
            from socc_directory import lock_account
            dept = EMPLOYEE_NET[target][5]
            lock_account('socc-a', target, dept)
            cleanup.append(('account-lock', target))

        else:
            return {'ok': False, 'error': f'Unsupported V3 guest fault kind: {kind}'}

        now = datetime.datetime.now(datetime.timezone.utc)
        record = {
            'id': fault_id,
            'kind': kind,
            'target': target,
            'param': param,
            'startedAt': now.isoformat(),
            'expiresAt': (now + datetime.timedelta(seconds=ttl)).isoformat(),
            'deadline': time.monotonic() + ttl,
            'cleanup': cleanup,
        }
        self.faults[fault_id] = record
        return {'ok': True, 'fault': {k: v for k, v in record.items() if k not in ('deadline', 'cleanup')}}

    def rollback(self, fault_id, reason='rollback'):
        record = self.faults.get(fault_id)
        if not record:
            return {'ok': False, 'error': 'Unknown active V3 fault'}
        for step in reversed(record['cleanup']):
            kind = step[0]
            if kind == 'nft':
                _, ns, table = step
                _run('nft', 'delete', 'table', 'inet', table, ns=ns, check=False)
            elif kind == 'tc':
                _, ns, dev = step
                _run('tc', 'qdisc', 'del', 'dev', dev, 'root', ns=ns, check=False)
            elif kind == 'mail-auth':
                from socc_mail import unlock_mail_auth
                unlock_mail_auth(step[1])
            elif kind == 'service-dns':
                if not self.lab.dns or self.lab.dns.poll() is not None:
                    self.lab.service('dns')
            elif kind == 'service-http':
                if not self.lab.http or self.lab.http.poll() is not None:
                    self.lab.service('http')
            elif kind == 'share-perm':
                from socc_directory import set_membership
                set_membership(step[1], step[2], True)
            elif kind == 'account-lock':
                from socc_directory import repair_account
                repair_account(step[1])
        del self.faults[fault_id]
        return {'ok': True, 'faultId': fault_id, 'reason': reason}

    def emergency_restore(self):
        errors = []
        for fid in list(self.faults.keys()):
            try:
                self.rollback(fid, reason='emergency-restore')
            except Exception as exc:
                errors.append(f'{fid}:{type(exc).__name__}')
        from socc_mail import unlock_all_mail_auth
        try:
            unlock_all_mail_auth()
        except Exception:
            pass
        if not self.lab.dns or self.lab.dns.poll() is not None:
            self.lab.service('dns')
        if not self.lab.http or self.lab.http.poll() is not None:
            self.lab.service('http')
        return {'ok': len(errors) == 0, 'errors': errors}

    def probe_namespace_endpoint(self, emp_id, flags=''):
        if emp_id not in EMPLOYEE_NET or emp_id == 'employee-001':
            return {'ok': False, 'error': 'Use workstation VM probe for employee-001'}
        ns, ip_addr, gw_ip, _, segment, dept = EMPLOYEE_NET[emp_id]
        want_files = 'files' in flags
        want_dir = 'dir' in flags
        ping_cnt = '12' if 'pktloss' in flags else '4'
        ping_res = _run('ping', '-c', ping_cnt, '-i', '0.05', '-W', '1', gw_ip, ns=ns, check=False, timeout=12)
        tx_rx = re.search(r'(\d+)\s+packets transmitted,\s+(\d+)\s+(?:packets )?received,\s+(\d+(?:\.\d+)?)%\s+packet loss', ping_res.stdout)
        rtt = re.search(r'min/avg/max(?:/\S+)?\s*=\s*([0-9.]+)/([0-9.]+)/([0-9.]+)', ping_res.stdout)
        dns_res = _run('timeout', '2', 'nslookup', '-type=A', 'mail.office.test', DNS_IP, ns=ns, check=False)
        dns_ok = dns_res.returncode == 0 and MAIL_IP in dns_res.stdout
        http_res = _run('curl', '--silent', '--fail', '--noproxy', '*', '--connect-timeout', '0.8', '--max-time', '1.5',
                        f'http://{DNS_IP}:8080/', '-o', '/dev/null', ns=ns, check=False)
        mail_res = _run('python3', '/socc_mail.py', 'inspect', emp_id, ns=ns, check=False)
        mail_data = json.loads(mail_res.stdout) if mail_res.returncode == 0 and mail_res.stdout.strip() else {}
        from socc_directory import account_probe, file_probe
        ad_data = account_probe(ns, emp_id, dept) if (want_dir and self.lab.directory_process) else None
        smb_data = file_probe(ns, emp_id, dept, 'dept-1-1' if dept != 'dept-1-1' else 'dept-2-1') if (want_files and self.lab.directory_process) else None
        return {
            'ok': True,
            'employeeId': emp_id,
            'address': ip_addr,
            'gateway': gw_ip,
            'segment': segment,
            'departmentId': dept,
            'pingReachable': bool(tx_rx and int(tx_rx.group(2)) > 0),
            'packetLossPercent': float(tx_rx.group(3)) if tx_rx else 100.0,
            'avgRttMs': round(float(rtt.group(2)), 2) if rtt else None,
            'dnsMailResolved': dns_ok,
            'httpReachable': http_res.returncode == 0,
            'mail': mail_data,
            'directory': ad_data,
            'files': smb_data,
        }

    def handle_command(self, parts):
        sub = parts[1] if len(parts) >= 2 else ''
        if sub == 'bootstrap-emp01':
            return self.bootstrap_emp01()
        if sub == 'status':
            return self.status()
        if sub == 'inject' and len(parts) >= 6:
            param = parts[6] if len(parts) >= 7 else None
            return self.inject(parts[2], parts[3], parts[4], parts[5], param)
        if sub == 'rollback' and len(parts) >= 3:
            return self.rollback(parts[2])
        if sub == 'emergency-restore':
            return self.emergency_restore()
        if sub == 'send-mail' and len(parts) >= 6:
            sender, recipient, msg_id, b64_payload = parts[2], parts[3], parts[4], parts[5]
            ns = EMPLOYEE_NET.get(sender, ('socc-a',))[0]
            if ns == 'vm-external':
                ns = 'socc-a'
            res = _run('python3', '/socc_mail.py', 'send-test', sender, recipient, msg_id, b64_payload, ns=ns, check=False)
            return json.loads(res.stdout) if res.stdout.strip() else {'ok': False, 'error': 'Mail send helper failed'}
        if sub == 'server-mailbox' and len(parts) >= 3:
            from socc_mail import server_mailbox_status
            msg_id = parts[3] if len(parts) >= 4 else None
            return {'ok': True, **server_mailbox_status(parts[2], msg_id)}
        if sub == 'probe-endpoint' and len(parts) >= 3:
            flags = parts[3] if len(parts) >= 4 else ''
            return self.probe_namespace_endpoint(parts[2], flags)
        if sub == 'enterprise-probe' and len(parts) == 4 and parts[2] in ('directory', 'mail', 'files') and parts[3] in EMPLOYEE_NET:
            emp = parts[3]
            _, _, _, _, segment, dept = EMPLOYEE_NET[emp]
            ns = 'socc-a' if emp == 'employee-001' else EMPLOYEE_NET[emp][0]
            data = None
            if parts[2] == 'directory' and self.lab.directory_process:
                from socc_directory import account_probe
                data = account_probe(ns, emp, dept)
            elif parts[2] == 'files' and self.lab.directory_process:
                from socc_directory import file_probe
                other = 'dept-2-1' if dept != 'dept-2-1' else 'dept-1-1'
                data = file_probe(ns, emp, dept, other)
            elif parts[2] == 'mail' and self.lab.mail_process:
                chk = _run('python3', '/socc_mail.py', 'inspect', emp, ns=ns)
                data = json.loads(chk.stdout)
                data['dns'] = True
                data['network'] = True
            return {
                'employeeId': emp,
                'segment': segment,
                'departmentId': dept,
                'source': 'guest-enterprise-probe',
                'service': parts[2],
                'data': data,
                'measuredAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
            }
        return {'ok': False, 'error': 'Unknown v3 command'}
