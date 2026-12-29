"""Pinned directory and mailbox operations on guest-owned service state."""
import json
import os
from pathlib import Path

from socc_storage import write_json

SLOTS = {'employee-009':'dept-2-1','employee-010':'dept-2-2'}
RESET = {'employee-%03d'%number for number in range(3,9)}
SOFTWARE_ACTIONS = {'software-install','software-remove'}
ACTIONS = SOFTWARE_ACTIONS | {'password-reset','onboard','offboard','enroll'}


class PasswordVerificationError(RuntimeError):
    pass


def scope(action, employee):
    return action in ACTIONS and employee in (RESET | SLOTS.keys() if action=='enroll' else RESET if action=='password-reset' or action in SOFTWARE_ACTIONS else SLOTS)


def journal(attempt):
    return Path(os.environ['SOCC_GUEST_STATE'])/'lifecycle-v1'/f'{attempt}.json'


def status(attempt):
    record=journal(attempt)
    return json.loads(record.read_text()) if record.is_file() else None


def reconciliation_status(attempt):
    # The serial guest loop handles this read only after a mutation has returned
    # or after a new guest has mounted the same journal. Never replay a write.
    record=status(attempt)
    if record and record['state']=='running':
        if record.get('onboardingAccountReserved'):
            quarantine_onboarding(record['employee'], SLOTS[record['employee']])
        record['state']='partial'
        record['reason']='Interrupted before verification'
        write_json(journal(attempt),record)
    return record


def directory():
    from samba.samdb import SamDB
    from samba.auth import system_session
    from samba.param import LoadParm
    from socc_directory import CONFIG, ROOT
    settings=LoadParm()
    settings.load(str(CONFIG))
    return SamDB(url=str(ROOT/'private/sam.ldb'),session_info=system_session(),lp=settings)


def search(employee):
    return '(&(objectClass=user)(sAMAccountName='+employee+'))'


def user_exists(samdb, employee):
    return bool(samdb.search(expression=search(employee),attrs=['sAMAccountName']))


def retain_mail(employee, active):
    from socc_mail import ROOT
    from socc_directory import password
    accounts=ROOT/'accounts.json'
    settings=json.loads(accounts.read_text())
    mailbox=employee+'@office.test'
    if active:
        if mailbox not in settings:
            settings[mailbox]=password()
        elif not isinstance(settings[mailbox],str):
            raise RuntimeError('An explicitly disabled mailbox cannot be reused')
    elif isinstance(settings.get(mailbox),str):
        settings[mailbox]={'held':settings[mailbox]}
    write_json(accounts,settings,0o640,65534)


def quarantine_onboarding(employee, department):
    from socc_directory import set_membership
    samdb=directory()
    users=samdb.search(expression=search(employee),attrs=['memberOf'])
    if users:
        samdb.disable_account(search(employee))
        if any(group.decode().casefold().startswith(f'cn={department},') for group in users[0].get('memberOf', [])):
            set_membership(employee,department,False)
    retain_mail(employee,False)
    os.sync()


def account_state(namespace, employee, department, delivery=None):
    from socc_directory import account_probe, file_probe
    from socc_mail import inspect_mail
    import subprocess
    profile=account_probe(namespace,employee,department)
    folders=file_probe(namespace,employee,department,'dept-1-1' if department!='dept-1-1' else 'dept-2-1')
    reply=subprocess.run(['ip','netns','exec',namespace,'python3','/socc_mail.py','inspect',employee,
                          *([delivery] if delivery else [])],capture_output=True,text=True,timeout=6,check=True)
    mail=json.loads(reply.stdout)
    return {'directory':profile,'shares':folders,'mail':mail}


def password_changed(namespace, employee, department, attempt, samdb, chosen=None):
    from socc_directory import ROOT, password, credentials, remote, account_probe
    measure='initial-directory-read'
    try:
        original=account_probe(namespace,employee,department)
        if not original['available'] or not original['identityVerified'] or original['disabled'] is not False or original['locked'] is not False:
            raise RuntimeError('The account is ineligible for a reset')
        secret=password() if chosen is None else chosen
        if chosen is not None and ('password = '+chosen) in (ROOT/(employee+'.credentials')).read_text().splitlines():
            raise PasswordVerificationError('password-reset-current-credential-not-allowed')
        staged=employee+'.rotation-'+attempt
        credentials(staged,employee,secret)
        measure='local-password-write'
        samdb.setpassword(search(employee),secret,force_change_at_next_login=False,username=employee)
        measure='new-and-old-authentication'
        new=remote(namespace,employee,staged,'sAMAccountName')
        old=remote(namespace,employee,employee+'.credentials','sAMAccountName')
        if new.returncode!=0:
            raise PasswordVerificationError('password-reset-new-credential-rejected')
        if old.returncode==0:
            raise PasswordVerificationError('password-reset-previous-credential-still-accepted')
        measure='force-change-flag'
        if chosen is None:
            samdb.force_password_change_at_next_login(search(employee))
        confirmation=remote(namespace,employee,'reader.credentials','sAMAccountName,pwdLastSet,userAccountControl')
        fields=confirmation.stdout.splitlines()
        if confirmation.returncode!=0 or not any(line.startswith('pwdLastSet: ') for line in fields):
            raise PasswordVerificationError('password-reset-directory-readback-unavailable')
        verified='pwdLastSet: 0' in fields
        (ROOT/staged).replace(ROOT/(employee+'.credentials'))
        os.sync()
        return {'newSecretAuthenticated':True,'previousSecretRejected':True,'mustChangeAtNextSignIn':verified,
                'credentialHandoff':'authorized-it-required' if chosen is None else 'employee-enrolled'}
    except PasswordVerificationError:
        raise
    except Exception as error:
        raise PasswordVerificationError('password-reset-'+measure+'-'+type(error).__name__) from None

def run(action, employee, attempt, namespace, department, chosen=None):
    if not scope(action,employee):
        raise RuntimeError('Unregistered lifecycle scope')
    from socc_directory import ROOT, password, credentials, set_membership, command
    path=journal(attempt)
    path.parent.mkdir(mode=0o700,exist_ok=True)
    existing=status(attempt)
    if existing:
        if (existing['employee'],existing['action'])!=(employee,action):
            raise RuntimeError('Lifecycle attempt scope mismatch')
        return existing
    for other in path.parent.glob('*.json'):
        record=json.loads(other.read_text())
        if record['employee']==employee and record['state'] in ('running','partial'):
            raise RuntimeError('Another lifecycle change needs reconciliation')
    result={'attemptId':attempt,'employee':employee,'action':action,'state':'running','steps':[]}
    write_json(path,result)
    def step(value):
        # The checkpoint may be read after the VM is killed. Flush service
        # writes before durably claiming that the step completed.
        os.sync()
        result['steps'].append(value)
        write_json(path,result)
    checkpoint='directory-connect'
    try:
        if (action=='enroll') != (chosen is not None):
            raise RuntimeError('Unexpected enrollment input')
        if action in SOFTWARE_ACTIONS:
            from socc_software import apply
            checkpoint='software-operation'
            proof=apply(action,employee)
            if action=='software-install' and not proof['functional'] or action=='software-remove' and proof['present']:
                raise RuntimeError('Independent package readback failed')
            result['evidence']=proof
            step('software-verified')
            result['state']='verified'
            write_json(path,result)
            return result
        samdb=directory()
        if action in ('password-reset','enroll'):
            checkpoint='password-rotation'
            result['evidence']=password_changed(namespace,employee,department,attempt,samdb,chosen)
            if result['evidence']['mustChangeAtNextSignIn'] != (action=='password-reset'):
                raise RuntimeError('Password policy readback failed')
            step('directory-password-verified')
        elif action=='onboard':
            checkpoint='directory-create'
            if user_exists(samdb,employee):
                raise RuntimeError('Existing directory account requires IT review')
            if not samdb.search(expression='(&(objectClass=organizationalUnit)(ou=Lifecycle))',attrs=['ou']):
                command('samba-tool','ou','add','OU=Lifecycle','-s',str(ROOT/'etc/smb.conf'))
            # A pending account must be unusable even if the runner stops before
            # its next journal write. Samba's setpassword enables the account.
            result['onboardingAccountReserved']=True
            write_json(path,result)
            secret=password()
            credentials(employee+'.credentials',employee,secret)
            credentials(employee+'.invalid',employee,password())
            samdb.newuser(employee,None,userou='OU=Lifecycle',setpassword=False)
            step('directory-created')
            checkpoint='mail-availability'
            before=account_state(namespace,'employee-005','dept-3-1')
            if not before['mail']['smtpAuth'] or not before['mail']['imapAuth']:
                raise RuntimeError('Mailbox service unavailable')
            retain_mail(employee,True)
            step('mailbox-provisioned')
            checkpoint='group-entitlement'
            set_membership(employee,department,True)
            step('department-entitlement-provisioned')
            checkpoint='directory-enable'
            samdb.setpassword(search(employee),secret,username=employee)
            checkpoint='onboarding-readback'
            evidence=account_state(namespace,employee,department,attempt)
            result['evidence']=evidence
            if not (evidence['directory']['authenticated'] and evidence['directory']['departmentMember'] and
                    evidence['directory']['container']=='Lifecycle' and evidence['shares']['ownAccess']=='readable' and
                    evidence['shares']['otherAccess']=='denied' and evidence['mail']['received']):
                raise RuntimeError('Onboarding readback failed')
            step('directory-mail-and-share-verified')
        else:
            if not user_exists(samdb,employee):
                raise RuntimeError('Offboarding target is unavailable')
            command('samba-tool','user','disable',employee,'-s',str(ROOT/'etc/smb.conf'))
            step('directory-disabled')
            retain_mail(employee,False)
            step('mailbox-access-disabled')
            set_membership(employee,department,False)
            step('department-entitlement-revoked')
            evidence=account_state(namespace,employee,department)
            result['evidence']=evidence
            if not (evidence['directory']['disabled'] and evidence['directory']['authenticated'] is False and
                    not evidence['directory']['departmentMember'] and evidence['shares']['ownAccess']=='denied' and
                    evidence['mail']['imap'] and evidence['mail']['imapAuth'] is False and evidence['mail']['smtpAuth'] is False):
                raise RuntimeError('Offboarding readback failed')
            step('revocation-verified')
        result['state']='verified'
    except Exception as error:
        # Store only bounded diagnostics. Subprocess exceptions may contain process arguments.
        if result.get('onboardingAccountReserved'):
            # If cleanup fails, retain the running journal so reconciliation can
            # retry containment before reporting the final partial result.
            quarantine_onboarding(employee,department)
        result['state']='partial'
        result['reason']=str(error) if isinstance(error,PasswordVerificationError) else checkpoint+' ['+type(error).__name__+']'
    write_json(path,result)
    return result
