"""Optional Samba AD fixture. All identities and credentials are created inside the guest."""
import os
import secrets
import subprocess
import time
from pathlib import Path

ADDRESS = '10.220.21.2'
NAMESPACE = 'socc-ad'
ROOT = Path(os.environ.get('SOCC_GUEST_STATE','/tmp'))/'office-directory'
SHARES = Path(os.environ.get('SOCC_GUEST_STATE','/tmp'))/'office-shares'
CONFIG = ROOT / 'etc/smb.conf'


def password():
    return 'Office1!' + secrets.token_urlsafe(24)


def command(*args):
    return subprocess.run(['ip', 'netns', 'exec', NAMESPACE, *args], text=True,
                          stdin=subprocess.DEVNULL, capture_output=True, timeout=65, check=True)


def credentials(filename, username, secret):
    path = ROOT / filename
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w') as file:
        file.write(f'username = {username}\npassword = {secret}\ndomain = SOCC\n')
    return str(path)


def provision(departments):
    ROOT.mkdir(mode=0o700)
    command('samba-tool', 'domain', 'provision', '--server-role=dc', '--realm=DIRECTORY.OFFICE.TEST',
            '--domain=SOCC', '--host-name=directory', '--host-ip=' + ADDRESS, '--dns-backend=SAMBA_INTERNAL',
            '--targetdir=' + str(ROOT), '--option=posix:eadb=' + str(ROOT / 'acl.tdb'))
    # Disable DNS forwarding and bind the directory to its private namespace interface.
    config = CONFIG.read_text()
    config = '\n'.join(line for line in config.splitlines() if 'dns forwarder =' not in line)
    config = config.replace('[global]', '[global]\n\tinterfaces = lo lan0\n\tbind interfaces only = yes\n'
                            '\told password allowed period = 0\n\tposix:eadb = ' + str(ROOT / 'acl.tdb'))
    shares = SHARES
    shares.mkdir(mode=0o755, exist_ok=True)
    for department in dict.fromkeys(departments.values()):
        folder = shares / department
        folder.mkdir(mode=0o755, exist_ok=True)
        (folder / 'readme.txt').write_text('Fictional departmental workspace for ' + department + '\n')
        config += f'\n[{department}]\n path = {folder}\n valid users = @"SOCC\\{department}"\n'
        config += ' read only = yes\n guest ok = no\n smb encrypt = required\n'
    CONFIG.write_text(config + '\n')
    command('samba-tool','ou','add','OU=Lifecycle','-s',str(CONFIG))
    employees = list(departments)
    command('samba-tool','domain','passwordsettings','set','--account-lockout-threshold=3',
            '--account-lockout-duration=5','--reset-account-lockout-after=5','-s',str(CONFIG))
    share_readers = {}
    created_groups = set()
    for identity, department in departments.items():
        secret = password()
        command('samba-tool','user','create',identity,secret,'-s',str(CONFIG))
        share_readers[identity] = credentials(identity+'.credentials',identity,secret)
        credentials(identity+'.invalid',identity,password())
        if department not in created_groups:
            command('samba-tool', 'group', 'add', department, '-s', str(CONFIG))
            created_groups.add(department)
        command('samba-tool', 'group', 'addmembers', department, identity, '-s', str(CONFIG))
    witness = 'office-reader'
    witness_password = password()
    command('samba-tool', 'user', 'create', witness, witness_password, '-s', str(CONFIG))
    credentials('reader.credentials', witness, witness_password)
    credentials('invalid.credentials', witness, password())
    (ROOT/'provisioned-v1').touch(mode=0o600,exist_ok=False)
    os.sync()


def ensure_extra_identities(extra_departments):
    for identity, department in extra_departments.items():
        cred_file = ROOT / (identity + '.credentials')
        if cred_file.is_file():
            continue
        folder = SHARES / department
        if not folder.exists():
            folder.mkdir(mode=0o755, parents=True)
            (folder / 'readme.txt').write_text('Fictional departmental workspace for ' + department + '\n')
        secret = password()
        subprocess.run(['ip', 'netns', 'exec', NAMESPACE, 'samba-tool', 'group', 'add', department, '-s', str(CONFIG)],
                       stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=30, check=False)
        command('samba-tool', 'user', 'create', identity, secret, '-s', str(CONFIG))
        credentials(identity + '.credentials', identity, secret)
        credentials(identity + '.invalid', identity, password())
        command('samba-tool', 'group', 'addmembers', department, identity, '-s', str(CONFIG))
    os.sync()


def workstation_ad_bootstrap(identity='employee-001'):
    cred_file = ROOT / (identity + '.credentials')
    if not cred_file.is_file():
        return {'adUsername': identity, 'adPassword': ''}
    lines = dict(line.split(' = ', 1) for line in cred_file.read_text().splitlines() if ' = ' in line)
    return {'adUsername': lines.get('username', identity), 'adPassword': lines.get('password', '')}


SAMPLE_FILES = {
    'team-notes.txt': lambda d: (f'Team notes - {d} (synthetic practice office)\n\n'
                                 '- Weekly meeting: Monday 10:00\n- Share files in this folder only\n'
                                 '- Ask IT Support through Ask AIIT if something does not work\n'),
    'office-contacts.csv': lambda d: ('name,role,extension\nEmployee 01,Team member,1001\nEmployee 03,Team member,1003\n'
                                      'IT Support,Help desk,1999\n'),
    'monthly-budget.csv': lambda d: ('item,amount\nStationery,1200\nPrinter paper,800\nTea and coffee,950\n'),
}


def ensure_sample_files(departments):
    """Synthetic, clearly fictional documents in each department share (idempotent)."""
    for department in dict.fromkeys(departments.values()):
        folder = SHARES / department
        if not folder.is_dir():
            continue
        for name, body in SAMPLE_FILES.items():
            target = folder / name
            if not target.exists():
                target.write_text(body(department))
                target.chmod(0o644)


def start(departments, probe_namespace):
    all_departments = {**departments, 'employee-001': 'dept-1-1', 'employee-002': 'dept-2-1'}
    if not ROOT.exists():
        provision(all_departments)
    if not (ROOT/'provisioned-v1').is_file() or not CONFIG.is_file():
        raise RuntimeError('Directory provisioning requires IT reconciliation')
    ensure_extra_identities({'employee-001': 'dept-1-1', 'employee-002': 'dept-2-1'})
    try:
        ensure_sample_files(all_departments)
    except OSError:
        pass
    shares = SHARES
    employees = list(departments)
    share_readers = {identity:str(ROOT/(identity+'.credentials')) for identity in employees}
    reader = str(ROOT/'reader.credentials')
    bad_reader = str(ROOT/'invalid.credentials')
    with Path('/tmp/socc-samba.log').open('a') as log:
        process = subprocess.Popen(['ip', 'netns', 'exec', NAMESPACE, 'samba', '-i', '-M', 'single', '-s', str(CONFIG),
                                    '--option=old password allowed period=0'],
                                   stdin=subprocess.DEVNULL, stdout=log, stderr=log)
    def query(credential, operation=('show',employees[0])):
        return subprocess.run(['ip','netns','exec',probe_namespace,'samba-tool','user',*operation,
                               '-H','ldap://'+ADDRESS,'-A',credential,'--use-kerberos=off','--option=client ldap sasl wrapping=seal'],
                              stdin=subprocess.DEVNULL,capture_output=True,text=True,timeout=8)
    for _ in range(20):
        result = query(reader)
        if result.returncode == 0 and f'sAMAccountName: {employees[0]}' in result.stdout:
            break
        if process.poll() is not None:
            raise RuntimeError('Directory daemon exited before authenticated LDAP readiness')
        time.sleep(0.35)
    else:
        if 'no such option' in result.stderr.lower() or 'unknown option' in result.stderr.lower():
            raise RuntimeError('LDAP client did not recognize an option')
        if 'logon_failure' in result.stderr.lower() or 'invalid credentials' in result.stderr.lower():
            raise RuntimeError('LDAP readiness could not authenticate the fixture reader')
        if 'refused' in result.stderr.lower():
            raise RuntimeError('LDAP endpoint refused a routed connection')
        if result.returncode == 0:
            raise RuntimeError('LDAP response did not include the provisioned employee identity')
        raise RuntimeError('Authenticated LDAP readiness did not complete')
    denied = query(bad_reader).returncode != 0
    readonly = query(reader, ('setexpiry',employees[0],'--noexpiry')).returncode != 0
    if not denied or not readonly:
        raise RuntimeError('Directory authentication or write restriction failed')
    share = '//' + ADDRESS + '/' + departments[employees[0]]
    def share_probe(identity, action):
        return subprocess.run(['ip','netns','exec',probe_namespace,'smbclient',share,
                               '-A',share_readers[identity],'--use-kerberos=off','-c',action],
                              stdin=subprocess.DEVNULL,capture_output=True,text=True,timeout=8)
    read = share_probe(employees[0], 'get readme.txt -')
    other = share_probe(employees[1], 'ls')
    write = share_probe(employees[0], 'mkdir denied')
    return process, {'service':'samba-ad','authenticatedQuery':True,'invalidCredentialDenied':denied,
                     'unprivilegedWriteDenied':readonly,'syntheticUsers':len(employees),
                     'fileSharing': {
                         'ownDepartmentRead': read.returncode == 0 and 'Fictional departmental workspace' in read.stdout,
                         'crossDepartmentDenied': other.returncode != 0 and 'ACCESS_DENIED' in other.stdout + other.stderr,
                         'writeDenied': any(status in write.stdout + write.stderr for status in
                                            ('NT_STATUS_ACCESS_DENIED','NT_STATUS_MEDIA_WRITE_PROTECTED'))
                                        and not (shares / departments[employees[0]] / 'denied').exists(),
                     }}


def remote(namespace, identity, credential, attributes):
    return subprocess.run(
        ['ip','netns','exec',namespace,'samba-tool','user','show',identity,'--attributes='+attributes,
         '-H','ldap://'+ADDRESS,'-A',str(ROOT / credential),'--use-kerberos=off',
         '--option=client ldap sasl wrapping=seal'],
        stdin=subprocess.DEVNULL,capture_output=True,text=True,timeout=4)


def account_probe(namespace, identity, department):
    try:
        read = remote(namespace,identity,'reader.credentials','sAMAccountName,userAccountControl,msDS-User-Account-Control-Computed,memberOf')
    except subprocess.TimeoutExpired:
        return {'available':False,'identityVerified':False,'locked':None,'disabled':None,
                'authenticated':None,'departmentMember':None,'container':None}
    if read.returncode:
        return {'available':False,'identityVerified':False,'locked':None,'disabled':None,
                'authenticated':None,'departmentMember':None,'container':None}
    fields = read.stdout.splitlines()
    def flag(field, bit):
        value = next((line[len(field)+2:] for line in fields if line.startswith(field+': ')),None)
        return bool(int(value)&bit) if value is not None and value.isdigit() else None
    verified = 'sAMAccountName: '+identity in fields
    try:
        auth = remote(namespace,identity,identity+'.credentials','sAMAccountName')
    except subprocess.TimeoutExpired:
        auth = type('R', (), {'returncode': 1})()
    return {'available':True,'identityVerified':verified,'locked':flag('msDS-User-Account-Control-Computed',16),
            'disabled':flag('userAccountControl',2),'authenticated':auth.returncode==0,
            'departmentMember':any(line.startswith('memberOf: CN='+department+',') for line in fields),
            'container':next((name for kind,name in [('CN','Users'),('OU','Lifecycle')]
                              if any(line.startswith('dn: CN=') and ','+kind+'='+name+',' in line for line in fields)),None)}


def lock_account(namespace, identity, department):
    for _ in range(3):
        result=remote(namespace,identity,identity+'.invalid','sAMAccountName')
        if result.returncode == 0:
            raise RuntimeError('Invalid directory authentication succeeded')
    status=account_probe(namespace,identity,department)
    if status['locked'] is not True or status['authenticated'] is not False:
        raise RuntimeError('Native AD lockout was not established')


def repair_account(identity):
    command('samba-tool','user','unlock',identity,'-s',str(CONFIG))


def set_membership(identity, department, enabled):
    command('samba-tool','group','addmembers' if enabled else 'removemembers',department,identity,'-s',str(CONFIG))


def file_probe(namespace, identity, department, other):
    def read(target):
        try:
            result=subprocess.run(
                ['ip','netns','exec',namespace,'smbclient','//'+ADDRESS+'/'+target,'-p','445','-A',
                 str(ROOT / (identity+'.credentials')),'--use-kerberos=off','-c','get readme.txt -'],
                stdin=subprocess.DEVNULL,capture_output=True,text=True,timeout=3)
        except subprocess.TimeoutExpired:
            return 'unavailable'
        if result.returncode==0 and 'Fictional departmental workspace for '+target in result.stdout:
            return 'readable'
        if any(reason in result.stdout+result.stderr for reason in ('NT_STATUS_ACCESS_DENIED','NT_STATUS_ACCOUNT_DISABLED')):
            return 'denied'
        return 'unavailable'
    return {'ownAccess':read(department),'otherAccess':read(other)}
