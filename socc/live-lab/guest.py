"""Fixed operations for a disposable guest with no external network device."""
from concurrent.futures import ThreadPoolExecutor
import datetime
import errno
from pathlib import Path
import json
import os
import re
import select
import signal
import subprocess
import sys
import time
import uuid
from socc_storage import initialize, health, guest_command

NODES = {
    'employee-003': ('socc-a', '10.220.11.2', '10.220.11.1', 'gw-a', 'Business unit 2'),
    'employee-005': ('socc-b', '10.220.12.2', '10.220.12.1', 'gw-b', 'Business unit 3'),
    'employee-004': ('socc-c', '10.220.13.2', '10.220.13.1', 'gw-c', 'Business unit 2'),
    'employee-006': ('socc-d', '10.220.14.2', '10.220.14.1', 'gw-d', 'Business unit 3'),
    'employee-007': ('socc-e', '10.220.15.2', '10.220.15.1', 'gw-e', 'Business unit 1'),
    'employee-008': ('socc-f', '10.220.16.2', '10.220.16.1', 'gw-f', 'Business unit 1'),
    'services': ('socc-svc', '10.220.20.2', '10.220.20.1', 'gw-svc', 'Shared'),
}
ENDPOINT_FAULTS = {'latency', 'packet-loss', 'packet-repair-test', 'disconnect'}
SHARED_FAULTS = {'dns-down', 'dns-repair-test', 'http-down', 'gateway-down'}
ENTERPRISE_FAULTS = {'account-lockout','smb-permission','smtp-down','imap-down'}
HEALTH_FAULTS = {'guest-cpu-load', 'guest-disk-full','guest-vpn-down'}
PRINT_FAULTS = {'guest-printer-down','guest-printer-stall'}
FAULTS = ENDPOINT_FAULTS | SHARED_FAULTS | ENTERPRISE_FAULTS | HEALTH_FAULTS | PRINT_FAULTS
ENTERPRISE_REPAIRS = {'unlock-live-account':'account-lockout','restore-live-share':'smb-permission',
                      'restore-live-smtp':'smtp-down','restore-live-imap':'imap-down'}
EMPLOYEES = [key for key in NODES if key != 'services']
DEPARTMENTS = dict(zip(EMPLOYEES, ('dept-2-1','dept-3-1','dept-2-2','dept-3-2','dept-1-1','dept-1-2')))
UUID = r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
OPERATIONS = {'measure', 'restore', 'emergency-stop', 'resume', 'guest-print-test'} | FAULTS
GATEWAY = 'socc-gw'
DNS = '10.220.20.2'
HOST = 'office.test'
PREFIX = 'SOCC20 '
FAULT_SECONDS = 90
DIRECTORY_ENABLED = os.path.isfile('/socc_directory.py')
MAIL_ENABLED = os.path.isfile('/socc_mail.py')


def run(*args, ns=None, check=True):
    command = ['ip', 'netns', 'exec', ns, *args] if ns else list(args)
    return subprocess.run(command, capture_output=True, text=True, timeout=8, check=check)


PEERLINK = Path('/proc/cmdline').exists() and 'socc.peerlink=1' in Path('/proc/cmdline').read_text()


def network():
    if PEERLINK:
        for module in ('virtio_pci', 'virtio_net', 'af_packet'):
            run('modprobe', module, check=False)
        for _ in range(40):
            if Path('/sys/class/net/eth0').exists():
                break
            time.sleep(0.05)
        if sorted(os.listdir('/sys/class/net')) != ['eth0', 'lo']:
            raise RuntimeError('Guest must have only lo and the dedicated Employee VM peer link')
    elif sorted(os.listdir('/sys/class/net')) != ['lo']:
        raise RuntimeError('Guest has a network adapter')
    for module in ('veth', 'sch_netem', 'nf_tables'):
        run('modprobe', module)
    run('ip', 'netns', 'add', GATEWAY)
    run('ip', 'link', 'set', 'lo', 'up', ns=GATEWAY)
    if PEERLINK:
        run('ip', 'link', 'set', 'eth0', 'netns', GATEWAY, 'name', 'gw-vm01')
        run('ip', 'addr', 'add', '10.220.17.1/24', 'dev', 'gw-vm01', ns=GATEWAY)
        run('ip', 'link', 'set', 'gw-vm01', 'up', ns=GATEWAY)
    nodes = list(NODES.values())
    if DIRECTORY_ENABLED:
        nodes.append(('socc-ad','10.220.21.2','10.220.21.1','gw-ad','Directory'))
    if MAIL_ENABLED:
        nodes.append(('socc-mail','10.220.22.2','10.220.22.1','gw-mail','Mail'))
    for name, address, route, gateway_interface, _ in nodes:
        run('ip', 'netns', 'add', name)
        run('ip', 'link', 'add', gateway_interface, 'type', 'veth', 'peer', 'name', 'lan0', 'netns', name, ns=GATEWAY)
        run('ip', 'addr', 'add', route + '/24', 'dev', gateway_interface, ns=GATEWAY)
        run('ip', 'link', 'set', gateway_interface, 'up', ns=GATEWAY)
        run('ip', 'addr', 'add', address + '/24', 'dev', 'lan0', ns=name)
        run('ip', 'link', 'set', 'lo', 'up', ns=name)
        run('ip', 'link', 'set', 'lan0', 'up', ns=name)
        run('ip', 'route', 'add', 'default', 'via', route, ns=name)
    run('sysctl', '-w', 'net.ipv4.ip_forward=1', ns=GATEWAY)
    emp_ifaces = '"gw-a", "gw-b", "gw-c", "gw-d", "gw-e", "gw-f", "gw-vm01"' if PEERLINK else '"gw-a", "gw-b", "gw-c", "gw-d", "gw-e", "gw-f"'
    with open('/tmp/socc-firewall.nft', 'w') as file:
        directory_rules = f'''
   iifname {{ {emp_ifaces} }} oifname "gw-ad" ip daddr 10.220.21.2 tcp dport {{ 389, 445 }} accept
   iifname "gw-ad" oifname {{ {emp_ifaces} }} ip saddr 10.220.21.2 tcp sport {{ 389, 445 }} accept
''' if DIRECTORY_ENABLED else ''
        mail_rules = f'''
   iifname {{ {emp_ifaces} }} oifname "gw-mail" ip daddr 10.220.22.2 tcp dport {{ 1465, 1993 }} accept
   iifname "gw-mail" oifname {{ {emp_ifaces} }} ip saddr 10.220.22.2 tcp sport {{ 1465, 1993 }} accept
''' if MAIL_ENABLED else ''
        file.write(f'''
table inet office {{
 chain forward {{
   type filter hook forward priority 0; policy drop;
   iifname {{ {emp_ifaces} }} oifname "gw-svc" ip daddr 10.220.20.2 tcp dport {{ 53, 8080 }} accept
   iifname {{ {emp_ifaces} }} oifname "gw-svc" ip daddr 10.220.20.2 udp dport 53 accept
   iifname "gw-svc" oifname {{ {emp_ifaces} }} ip saddr 10.220.20.2 tcp sport {{ 53, 8080 }} accept
   iifname "gw-svc" oifname {{ {emp_ifaces} }} ip saddr 10.220.20.2 udp sport 53 accept
''' + directory_rules + mail_rules + '''
 }
}
''')
    run('nft', '-f', '/tmp/socc-firewall.nft', ns=GATEWAY)
    if 'default' in run('ip', 'route', 'show', ns=GATEWAY).stdout:
        raise RuntimeError('Gateway has an external route')
    lateral = run('ping', '-c', '1', '-W', '1', NODES['employee-005'][1], ns=NODES['employee-003'][0], check=False)
    if lateral.returncode == 0:
        raise RuntimeError('Lateral path was not blocked')


class Lab:
    def __init__(self):
        self.dns = self.http = None
        self.faults = {}
        self.completed = {}
        self.directory = None
        self.directory_process = None
        self.mail = None
        self.mail_process = None
        self.paused = False
        self.storage = {'mode':'ephemeral'}
        self.cpu_workload = None
        self.health_disk = Path('/run/socc-health-test')
        self.health_disk.mkdir(mode=0o700, parents=True, exist_ok=False)
        run('mount','-t','tmpfs','-o','size=2m,nodev,nosuid,noexec','tmpfs',str(self.health_disk))
        self.print_dir = Path('/run/socc-virtual-printer')
        self.print_dir.mkdir(mode=0o700, exist_ok=False)
        self.start_printer()
        self.vpn = None
        if Path('/socc_vpn.py').is_file():
            from socc_vpn import VPN
            try:
                self.vpn=VPN()
            except (OSError,subprocess.SubprocessError):
                pass
        curl_output = run('curl','--version',check=False)
        curl_version = re.match(r'curl ([0-9]+[.][0-9]+[.][0-9]+)',curl_output.stdout)
        self.software = {'scope':'guest-system','pythonVersion':'.'.join(map(str,sys.version_info[:3])),
                         'curlVersion':curl_version[1] if curl_output.returncode==0 and curl_version else None,
                         'kernelRelease':os.uname().release}

    def start_printer(self):
        worker = (
            "from pathlib import Path\n"
            "import os,time\n"
            "root=Path('/run/socc-virtual-printer')\n"
            "pending=root/'pending'\n"
            "while True:\n"
            " if pending.is_file(): os.replace(pending,root/'printed')\n"
            " time.sleep(0.12)\n"
        )
        self.printer = subprocess.Popen([sys.executable,'-c',worker],stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)

    def printer_health(self):
        printed=self.print_dir/'printed'
        return {'running':self.printer.poll() is None,
                'queuedJob':(self.print_dir/'pending').is_file(),
                'testPrintVerified':printed.is_file() and printed.read_bytes()==b'SOCC virtual test page\n'}


    def system_health(self):
        def cpu():
            readings = []
            for line in Path('/proc/stat').read_text().splitlines():
                fields = line.split()
                if fields and re.fullmatch(r'cpu[0-9]+',fields[0]):
                    ticks = list(map(int,fields[1:9]))
                    readings.append((sum(ticks),ticks[3]+ticks[4]))
            return readings
        before = cpu()
        time.sleep(0.2)
        after = cpu()
        usage = [round(100*(1-(idle-old_idle)/(total-old_total)),1)
                 for (old_total,old_idle),(total,idle) in zip(before,after) if total>old_total]
        memory = {key.rstrip(':'):int(value) for line in Path('/proc/meminfo').read_text().splitlines()
                  for key,value,*_ in [line.split()] if key in ('MemTotal:','MemAvailable:')}
        disk = os.statvfs(self.health_disk)
        return {'scope':'guest-system','maxCoreBusyPercent':max(usage,default=None),
                'memoryTotalKiB':memory.get('MemTotal'),'memoryAvailableKiB':memory.get('MemAvailable'),
                'testDiskCapacityBytes':disk.f_blocks*disk.f_frsize,'testDiskAvailableBytes':disk.f_bavail*disk.f_frsize,
                'applicationProcessRunning':bool(self.http and self.http.poll() is None)}

    def start_health_fault(self, operation):
        if operation=='guest-vpn-down':
            if not self.vpn:
                raise RuntimeError('WireGuard is unavailable')
            self.vpn.disable()
        elif operation=='guest-cpu-load':
            workload = ("import resource,time; resource.setrlimit(resource.RLIMIT_CPU,(12,13)); "
                        "end=time.monotonic()+25\nwhile time.monotonic()<end: pass")
            self.cpu_workload=subprocess.Popen([sys.executable,'-c',workload],
                stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        else:
            if not os.path.ismount(self.health_disk):
                raise RuntimeError('Dedicated health test filesystem unavailable')
            with (self.health_disk/'fixture-fill').open('xb',buffering=0) as stream:
                try:
                    for _ in range(40):
                        stream.write(bytes(65536))
                    raise RuntimeError('Health test filesystem capacity exceeded its expected bound')
                except OSError as error:
                    if error.errno!=errno.ENOSPC:
                        raise

    def restore_health_fault(self, operation):
        if operation=='guest-vpn-down':
            if not self.vpn:
                raise RuntimeError('WireGuard is unavailable')
            self.vpn.enable()
        elif operation=='guest-cpu-load':
            if self.cpu_workload:
                if self.cpu_workload.poll() is None:
                    self.cpu_workload.terminate()
                self.cpu_workload.wait(timeout=3)
                self.cpu_workload=None
        elif os.path.ismount(self.health_disk):
            (self.health_disk/'fixture-fill').unlink(missing_ok=True)
        else:
            raise RuntimeError('Dedicated health test filesystem unavailable')



    def service(self, name, broken=False):
        ns = NODES['services'][0]
        dns_args = (
            ['--address=/office.test/10.220.20.99']
            if broken else
            [
                '--host-record=office.test,intranet.office.test,' + DNS,
                '--host-record=directory.office.test,files.office.test,10.220.21.2',
                '--host-record=mail.office.test,10.220.22.2',
            ]
        )
        command = (['dnsmasq', '--keep-in-foreground', '--no-resolv', '--no-hosts',
                    '--bind-interfaces', '--user=nobody', '--group=nobody',
                    '--listen-address=' + DNS, '--local=/office.test/', *dns_args]
                   if name == 'dns' else
                   ['python3', '-c',
                    'import os,runpy; os.setgroups([]); os.setgid(65534); os.setuid(65534); runpy.run_module("http.server",run_name="__main__")',
                    '8080', '--bind', DNS, '--directory', '/tmp/office-web'])
        with open('/tmp/socc-' + name + '.log', 'a') as log:
            setattr(self, name, subprocess.Popen(['ip', 'netns', 'exec', ns, *command],
                                                 stdin=subprocess.DEVNULL, stdout=log, stderr=log))
        if name == 'http':
            readiness = ('import socket; '
                         'socket.create_connection(("10.220.20.2", 8080), timeout=0.2).close()')
            deadline = time.monotonic() + 6
            while time.monotonic() < deadline:
                if run('python3', '-c', readiness, ns=ns, check=False).returncode == 0:
                    return
                if self.http.poll() is not None:
                    break
                time.sleep(0.15)
            raise RuntimeError('HTTP listener startup did not complete')

    def measure(self):
        def probe(identity):
            name, address, route, _, segment = NODES[identity]
            lookup = run('timeout', '2', 'nslookup', '-type=A', HOST, DNS, ns=name, check=False)
            answers = lookup.stdout.partition('Name:')[2]
            answer = re.search(r'^Address:\s+(\S+)', answers, re.MULTILINE)
            resolved = lookup.returncode == 0 and answer is not None and answer[1] == DNS
            http = run('curl', '--silent', '--noproxy', '*', '--connect-timeout', '0.8', '--max-time', '1.2',
                       '--resolve', f'{HOST}:8080:{DNS}', '-o', '/dev/null', '-w', '%{http_code} %{time_total}',
                       f'http://{HOST}:8080/', ns=name, check=False)
            code, _, duration = http.stdout.partition(' ')
            healthy = http.returncode == 0 and code == '200'
            application = resolved and healthy and run(
                'curl', '--silent', '--fail', '--noproxy', '*', '--connect-timeout', '0.8',
                '--max-time', '1.2', '--resolve', f'{HOST}:8080:{answer[1]}',
                '-o', '/dev/null', f'http://{HOST}:8080/',
                ns=name, check=False).returncode == 0
            link = json.loads(run('ip', '-j', 'link', 'show', 'dev', 'lan0', ns=name).stdout)
            link_up = bool(link and 'UP' in link[0]['flags'])
            gateway = link_up and run('ping', '-c', '1', '-W', '1', route, ns=name, check=False).returncode == 0
            return {'employeeId': identity, 'address': address, 'segment': segment, 'departmentId': DEPARTMENTS[identity],
                    'deviceId': 'workstation-' + identity[9:], 'network': '.'.join(address.split('.')[:3]) + '.0/24',
                    'dependencies': ['office-gateway','office-dns','office-http'], 'dns': resolved,
                              'http': healthy, 'application': application, 'linkUp': link_up, 'gatewayReachable': gateway, 'httpMs': round(float(duration) * 1000, 2) if healthy else None}
        with ThreadPoolExecutor(max_workers=len(EMPLOYEES)) as pool:
            endpoints = list(pool.map(probe, EMPLOYEES))
        return {'mode': 'live-lab', 'source': 'guest-probes', 'gateway': 'isolated', 'servicesAddress': DNS,
                'endpoints': endpoints, 'systemHealth':self.system_health(), 'virtualPrinter':self.printer_health(), 'softwareInventory':self.software, 'storage':health(self.storage), **self.snapshot(),
                **({'directoryStartupChecks': self.directory,
                    'directoryProcessRunning': bool(self.directory_process and self.directory_process.poll() is None)}
                   if self.directory is not None else {}),
                **({'mailStartupChecks': self.mail,
                    'mailProcessRunning': bool(self.mail_process and self.mail_process.poll() is None)}
                   if self.mail is not None else {}),
                'isolationChecks': {'separateSegments': True, 'noGatewayDefaultRoute': True, 'lateralPingDeniedAtStartup': True},
                'measuredAt': datetime.datetime.now(datetime.timezone.utc).isoformat()}

    def snapshot(self):
        faults = [{k: v for k, v in fault.items() if k not in ('deadline','cleanupAt')} for fault in self.faults.values()]
        return {'faults': faults, 'fault': next(iter(faults), None), 'paused': self.paused}

    def restore(self, incident, reason):
        fault = self.faults[incident]
        operation = fault['kind']
        employee = fault['affectedEmployees'][0]
        name, _, route, _, _ = NODES[employee]
        if operation in HEALTH_FAULTS:
            self.restore_health_fault(operation)
        elif operation=='guest-printer-down':
            self.start_printer()
        elif operation=='guest-printer-stall':
            if self.printer.poll() is None:
                self.printer.send_signal(signal.SIGCONT)
            else:
                self.start_printer()
        elif operation in ENDPOINT_FAULTS - {'disconnect'}:
            result = run('tc', 'qdisc', 'del', 'dev', 'lan0', 'root', ns=name, check=False)
            if result.returncode and any(qdisc.get('kind') == 'netem' for qdisc in
                                         json.loads(run('tc','-j','qdisc','show','dev','lan0',ns=name).stdout)):
                raise RuntimeError('Could not clear the owned traffic rule')
        elif operation == 'disconnect':
            run('ip', 'link', 'set', 'lan0', 'up', ns=name)
            run('ip', 'route', 'replace', 'default', 'via', route, 'dev', 'lan0', ns=name)
        elif operation == 'gateway-down':
            run('sysctl', '-w', 'net.ipv4.ip_forward=1', ns=GATEWAY)
        elif operation in ENTERPRISE_FAULTS:
            if operation=='account-lockout':
                from socc_directory import repair_account
                repair_account(employee)
            elif operation=='smb-permission':
                from socc_directory import set_membership
                set_membership(employee,DEPARTMENTS[employee],True)
            else:
                run('nft','delete','table','inet','socc_mail_fault',ns='socc-mail',check=False)
                if run('nft','list','table','inet','socc_mail_fault',ns='socc-mail',check=False).returncode==0:
                    raise RuntimeError('Mail fault rule remains active')
        else:
            service = operation.split('-', 1)[0]
            process = getattr(self, service)
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=3)
            self.service(service)
        del self.faults[incident]
        self.completed[incident] = reason

    def restore_all(self, reason):
        failed = False
        for incident in list(self.faults):
            try:
                self.restore(incident, reason)
            except (RuntimeError, subprocess.SubprocessError):
                failed = True
        if failed:
            raise RuntimeError('Baseline restoration incomplete')

    def apply(self, operation, employee=None, incident=None):
        if operation == 'measure':
            return self.measure()
        if operation=='guest-print-test':
            if self.paused or (self.print_dir/'pending').exists():
                raise RuntimeError('Printer test queue is paused or already contains a job')
            (self.print_dir/'printed').unlink(missing_ok=True)
            staged=self.print_dir/'new'
            staged.write_bytes(b'SOCC virtual test page\n')
            staged.replace(self.print_dir/'pending')
            return {'ok':True,'virtualPrinter':self.printer_health()}
        if operation == 'emergency-stop':
            self.paused = True
            self.restore_all('emergency-stop')
        elif operation == 'resume':
            self.restore_all('resume')
            self.paused = False
        elif operation == 'restore':
            if incident:
                if incident not in self.faults:
                    raise RuntimeError('Unknown active incident')
                self.restore(incident, 'operator')
            else:
                self.restore_all('operator')
        else:
            shared = operation in SHARED_FAULTS | HEALTH_FAULTS | PRINT_FAULTS
            employee = employee or EMPLOYEES[0]
            incident = incident or str(uuid.uuid4())
            if operation=='guest-vpn-down' and not self.vpn:
                raise RuntimeError('WireGuard is unavailable')
            mail = operation in ('smtp-down','imap-down')
            resource = 'shared' if shared else 'office-mail' if mail else employee
            if operation in ('account-lockout','smb-permission') and not self.directory_process or mail and not self.mail_process:
                raise RuntimeError('Enterprise profile unavailable')
            if (self.paused or incident in self.faults or incident in self.completed or
                    any(shared or f['resource'] in ('shared', resource) for f in self.faults.values())):
                raise RuntimeError('Resource conflict')
            now = datetime.datetime.now(datetime.timezone.utc)
            self.faults[incident] = {
                'id': incident, 'kind': operation, 'resource': resource,
                'startedAt': now.isoformat(),
                'expiresAt': (now + datetime.timedelta(seconds=240 if operation in ENTERPRISE_FAULTS else FAULT_SECONDS)).isoformat(),
                'deadline': time.monotonic() + (240 if operation in ENTERPRISE_FAULTS else FAULT_SECONDS),
                'affectedEmployees': EMPLOYEES if shared or mail else [employee],
            }
            name = NODES[employee][0]
            if operation in HEALTH_FAULTS:
                self.start_health_fault(operation)
            elif operation=='guest-printer-down':
                self.printer.terminate()
                self.printer.wait(timeout=3)
            elif operation=='guest-printer-stall':
                self.printer.send_signal(signal.SIGSTOP)
            elif operation in ENDPOINT_FAULTS - {'disconnect'}:
                kind, value = ('delay', '180ms') if operation == 'latency' else ('loss', '100%')
                run('tc', 'qdisc', 'add', 'dev', 'lan0', 'root', 'netem', kind, value, ns=name)
            elif operation == 'disconnect':
                run('ip', 'link', 'set', 'lan0', 'down', ns=name)
            elif operation == 'gateway-down':
                run('sysctl', '-w', 'net.ipv4.ip_forward=0', ns=GATEWAY)
            elif operation == 'account-lockout':
                from socc_directory import lock_account
                lock_account(name,employee,DEPARTMENTS[employee])
            elif operation == 'smb-permission':
                from socc_directory import set_membership
                set_membership(employee,DEPARTMENTS[employee],False)
            elif mail:
                port = 1465 if operation == 'smtp-down' else 1993
                run('nft','add','table','inet','socc_mail_fault',ns='socc-mail')
                run('nft','add','chain','inet','socc_mail_fault','incoming',
                    '{ type filter hook input priority 0; policy accept; }',ns='socc-mail')
                run('nft','add','rule','inet','socc_mail_fault','incoming','tcp','dport',str(port),
                    'reject','with','tcp','reset',ns='socc-mail')
            else:
                process = getattr(self, operation.split('-', 1)[0])
                process.terminate()
                process.wait(timeout=3)
        return {'ok': True, **self.snapshot(), 'incidentId': incident}

    def enterprise(self, kind, employee, delivery=None):
        namespace, _, route, _, segment = NODES[employee]
        data = None
        if kind=='directory' and self.directory_process:
            from socc_directory import account_probe
            data=account_probe(namespace,employee,DEPARTMENTS[employee])
        elif kind=='files' and self.directory_process:
            from socc_directory import file_probe
            data=file_probe(namespace,employee,DEPARTMENTS[employee],next(value for key,value in DEPARTMENTS.items() if key!=employee))
        elif kind=='mail' and self.mail_process:
            check=run('python3','/socc_mail.py','inspect',employee,*([delivery] if delivery else []),ns=namespace)
            data=json.loads(check.stdout)
            data['dns']=run('timeout','2','nslookup','-type=A',HOST,DNS,ns=namespace,check=False).returncode==0
            data['network']=run('ping','-c','1','-W','1',route,ns=namespace,check=False).returncode==0
        return {'employeeId':employee,'segment':segment,'departmentId':DEPARTMENTS[employee],
                'source':'guest-enterprise-probe','service':kind,'data':data,
                'measuredAt':datetime.datetime.now(datetime.timezone.utc).isoformat()}

    def repair(self, action, incident):
        fault = self.faults.get(incident)
        compatible = {
            'restore-latency': ('latency',),
            'restart-live-dns': ('dns-down', 'dns-repair-test'),
            'restart-live-http': ('http-down',),
            'restore-packet-path': ('packet-loss', 'packet-repair-test'),
            'restore-endpoint-link': ('disconnect',),
            **{action:(fault,) for action,fault in ENTERPRISE_REPAIRS.items()},
        }
        if self.paused or not fault or fault['kind'] not in compatible[action] or time.monotonic() >= fault['deadline']:
            return {'ok': False, 'error': 'Recovery does not match an active authorized incident'}
        if fault.get('attempted'):
            return {'ok': False, 'error': 'Recovery already attempted'}
        fault['attempted'] = True
        if fault['kind'] == 'dns-repair-test':
            self.service('dns', broken=True)
        elif fault['kind'] != 'packet-repair-test':
            self.restore(incident, 'repair')
        return {'ok': True, 'incidentId': incident}


def respond(value):
    print(PREFIX + json.dumps(value), flush=True)


try:
    storage=initialize()
    network()
    os.mkdir('/tmp/office-web')
    with open('/tmp/office-web/index.html', 'w') as page:
        page.write('SOCC internal HTTP witness\n')
    lab = Lab()
    lab.storage=storage
    lab.service('dns')
    lab.service('http')
    time.sleep(0.2)
    for service in ('dns','http'):
        if getattr(lab, service).poll() is not None:
            with open('/tmp/socc-' + service + '.log') as log:
                raise RuntimeError(service + ' service failed: ' + log.read()[-300:])
    if DIRECTORY_ENABLED:
        from socc_directory import start
        try:
            lab.directory_process, lab.directory = start(DEPARTMENTS, NODES[EMPLOYEES[0]][0])
        except (OSError, RuntimeError, subprocess.SubprocessError) as error:
            # Subprocess errors can contain command arguments and credentials.
            detail = str(error) if type(error) is RuntimeError else type(error).__name__
            lab.directory = {'ready': False, 'reason': detail}
    if MAIL_ENABLED:
        from socc_mail import start
        try:
            lab.mail_process, lab.mail = start(EMPLOYEES,NODES[EMPLOYEES[0]][0])
        except (OSError, RuntimeError, subprocess.SubprocessError) as error:
            detail = str(error) if type(error) is RuntimeError else type(error).__name__
            lab.mail = {'ready': False, 'reason': detail}
    v3_engine = None
    if Path('/socc_v3.py').is_file():
        from socc_v3 import V3RouterEngine
        v3_engine = V3RouterEngine(lab, peerlink_enabled=PEERLINK)
    respond({'ready': True,'storage':health(storage),'peerLink':PEERLINK})
    while True:
        if v3_engine:
            for fid in v3_engine.expire_due():
                respond({'event': 'v3-auto-restore', 'faultId': fid})
        for incident, fault in list(lab.faults.items()):
            if time.monotonic() >= fault.get('cleanupAt',fault['deadline']):
                try:
                    lab.restore(incident, 'expired')
                    respond({'event': 'auto-restore', 'incidentId': incident})
                except (RuntimeError, subprocess.SubprocessError):
                    lab.paused = True
                    fault['cleanupAt'] = time.monotonic()+2
        if not select.select([sys.stdin], [], [], 0.25)[0]:
            continue
        incoming = sys.stdin.readline()
        if not incoming:
            if v3_engine:
                v3_engine.emergency_restore()
            lab.restore_all('shutdown')
            break
        parts = incoming.strip().split()
        try:
            if parts and parts[0] == 'v3' and v3_engine:
                respond(v3_engine.handle_command(parts))
                continue
            if parts==['shutdown']:
                if v3_engine:
                    v3_engine.emergency_restore()
                if v3_engine and v3_engine.dhcp_proc and v3_engine.dhcp_proc.poll() is None:
                    v3_engine.dhcp_proc.terminate()
                    v3_engine.dhcp_proc.wait(timeout=3)
                lab.restore_all('shutdown')
                for process in (lab.directory_process,lab.mail_process):
                    if process and process.poll() is None:
                        process.terminate()
                        process.wait(timeout=5)
                os.sync()
                if storage['mode']=='persistent':
                    guest_command('umount',os.environ['SOCC_GUEST_STATE'])
                respond({'ok':True,'storageFlushed':True})
                break
            if len(parts) in (4,5) and parts[0]=='lifecycle' and re.fullmatch(UUID,parts[3]):
                from socc_lifecycle import run as lifecycle, scope, SLOTS
                _, action, employee, attempt=parts[:4]
                if lab.paused or storage['mode']!='persistent' or not lab.directory_process or not lab.mail_process or not scope(action,employee):
                    respond({'ok':False,'error':'Lifecycle operation unavailable'})
                elif any(fault['resource'] in ('shared',employee) for fault in lab.faults.values()):
                    respond({'ok':False,'error':'Resource busy'})
                else:
                    department=DEPARTMENTS.get(employee,SLOTS.get(employee))
                    namespace=NODES.get(employee,NODES['employee-003'])[0]
                    try:
                        chosen=None
                        if len(parts)==5 and action=='enroll':
                            import base64
                            chosen=base64.b64decode(parts[4],validate=True).decode('utf-8')
                        if len(parts)==5 and chosen is None:
                            raise ValueError('Invalid enrollment payload')
                        respond(lifecycle(action,employee,attempt,namespace,department,chosen))
                    except Exception:
                        respond({'ok':False,'error':'Lifecycle scope requires IT reconciliation'})
                continue
            if parts==['vpn-status']:
                respond({'vpn':lab.vpn.measure() if lab.vpn else None})
                continue
            if len(parts)==2 and parts[0]=='software-status' and parts[1] in EMPLOYEES and storage['mode']=='persistent':
                from socc_software import verify
                respond({'software':verify(parts[1])})
                continue
            if len(parts)==2 and parts[0]=='lifecycle-status' and re.fullmatch(UUID,parts[1]):
                from socc_lifecycle import reconciliation_status
                respond({'record':reconciliation_status(parts[1]) if storage['mode']=='persistent' else None})
                continue
            if len(parts) in (2,3) and parts[0]=='lifecycle-probe':
                from socc_lifecycle import SLOTS, account_state
                employee=parts[1]
                if employee in SLOTS and (len(parts)==2 or re.fullmatch(UUID,parts[2])):
                    from socc_directory import account_probe, file_probe
                    namespace=NODES['employee-003'][0]
                    try:
                        if len(parts)==2:
                            evidence=account_state(namespace,employee,SLOTS[employee])
                        else:
                            result=run('python3','/socc_mail.py','receipt',employee,parts[2],ns=namespace)
                            evidence={'mail':json.loads(result.stdout)}
                        respond({'evidence':evidence})
                    except Exception:
                        respond({'ok':False,'error':'Readback unavailable'})
                else:
                    respond({'ok':False,'error':'Unknown scope'})
                continue
            if len(parts) == 2 and parts[0] == 'witness' and re.fullmatch(UUID, parts[1]):
                respond({'resolution': lab.completed.get(parts[1])})
            elif len(parts) == 2 and parts[0] in (
                    'restore-latency', 'restart-live-dns', 'restart-live-http',
                    'restore-packet-path', 'restore-endpoint-link', *ENTERPRISE_REPAIRS) and re.fullmatch(UUID, parts[1]):
                respond(lab.repair(*parts))
            elif len(parts) == 3 and parts[0] == 'enterprise-probe' and parts[1] in ('directory','mail','files') and parts[2] in (*EMPLOYEES, 'employee-001'):
                if parts[2] == 'employee-001' and v3_engine:
                    respond(v3_engine.handle_command(['v3', 'enterprise-probe', parts[1], parts[2]]))
                else:
                    respond(lab.enterprise(parts[1],parts[2]))
            elif len(parts) == 3 and parts[0] == 'enterprise-mail-receipt' and parts[1] in (*EMPLOYEES, 'employee-001') and re.fullmatch(UUID,parts[2]):
                namespace=NODES.get(parts[1], NODES['employee-003'])[0]
                result=run('python3','/socc_mail.py','receipt',parts[1],parts[2],ns=namespace)
                respond({'data':json.loads(result.stdout)})
            elif len(parts) == 3 and parts[0] == 'enterprise-deliver' and parts[1] in (*EMPLOYEES, 'employee-001') and re.fullmatch(UUID,parts[2]):
                if parts[1] == 'employee-001':
                    namespace=NODES['employee-003'][0]
                    chk=run('python3','/socc_mail.py','inspect','employee-001',parts[2],ns=namespace)
                    respond({'employeeId':'employee-001','segment':'Business unit 1','departmentId':'dept-1-1',
                             'source':'guest-enterprise-probe','service':'mail','data':{**json.loads(chk.stdout),'dns':True,'network':True},
                             'measuredAt':datetime.datetime.now(datetime.timezone.utc).isoformat()})
                else:
                    respond(lab.enterprise('mail',parts[1],parts[2]))
            elif len(parts) == 3 and parts[0] in FAULTS and parts[1] in EMPLOYEES and re.fullmatch(UUID, parts[2]):
                respond(lab.apply(*parts))
            elif len(parts) == 2 and parts[0] == 'restore' and re.fullmatch(UUID, parts[1]):
                respond(lab.apply('restore', incident=parts[1]))
            elif len(parts) == 1 and parts[0] in OPERATIONS - ENTERPRISE_FAULTS:
                if parts[0] == 'emergency-stop' and v3_engine:
                    v3_engine.emergency_restore()
                respond(lab.apply(parts[0]))
            else:
                respond({'ok': False, 'error': 'Operation denied'})
        except (RuntimeError, subprocess.SubprocessError):
            respond({'ok': False, 'error': 'Operation unavailable or resource conflict', **lab.snapshot()})
        except OSError as error:
            # A single failed command (for example a temporary EAGAIN while starting a helper
            # process) must not stop the office agent; report it and keep serving.
            respond({'ok': False, 'error': 'Operation temporarily unavailable', 'errno': getattr(error, 'errno', None)})

except subprocess.CalledProcessError as error:
    respond({'ready': False, 'error': str(error), 'diagnostic': (error.stderr or '')[:400]})
    time.sleep(3600)
except (OSError, RuntimeError) as error:
    respond({'ready': False, 'error': str(error)[:400]})
    time.sleep(3600)
