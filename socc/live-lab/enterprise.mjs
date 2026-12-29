export const enterpriseProfiles = {
  'live-account':{service:'directory', action:'unlock-live-account', target:'employee-directory', evidence:'native-enterprise'},
  'live-share':{service:'files', action:'restore-live-share', target:'employee-share', evidence:'native-enterprise'},
  'live-smtp':{service:'mail', action:'restore-live-smtp', target:'office-mail', evidence:'native-enterprise', shared:true},
  'live-imap':{service:'mail', action:'restore-live-imap', target:'office-mail', evidence:'native-enterprise', shared:true},
  'live-emp-smtp':{service:'mail', action:'restore-emp-smtp', target:'employee-mail', evidence:'native-enterprise'},
  'live-emp-imap':{service:'mail', action:'restore-emp-imap', target:'employee-mail', evidence:'native-enterprise'},
};

export const enterpriseFaults = {
  'account-lockout':'live-account', 'smb-permission':'live-share', 'smtp-down':'live-smtp', 'imap-down':'live-imap',
};

export function enterpriseEvidence(row) {
  if (row?.source !== 'guest-enterprise-probe' || !row.data) return null;
  const {source, service, employeeId, segment, departmentId, measuredAt, data} = row;
  const fields = {
    directory:['available','identityVerified','locked','disabled','authenticated','departmentMember','container'],
    files:['ownAccess','otherAccess'],
    mail:['dns','network','smtp','imap','smtpAuth','imapAuth','received'],
  }[service];
  if (!fields || !Number.isFinite(Date.parse(measuredAt))) return null;
  if (fields.some(key => {
    const value=data[key];
    if (key==='container') return ![null,'Users'].includes(value);
    if (key.endsWith('Access')) return !['readable','denied','unavailable'].includes(value);
    return typeof value!=='boolean' && value!==null;
  })) return null;
  return {source,service,employeeId,segment,departmentId,measuredAt,
    data:Object.fromEntries(fields.map(key=>[key,data[key]]))};
}

export function diagnoseEnterprise(row, preferredKind) {
  const data=row?.data;
  if (!data) return null;
  if (row.service==='directory' && data.available && data.identityVerified && data.locked===true &&
      data.disabled===false && data.authenticated===false) return 'live-account';
  if (row.service==='files' && data.ownAccess==='denied' && data.otherAccess==='denied') return 'live-share';
  if (row.service==='mail' && data.dns && data.network) {
    if (!data.smtp && data.imap && data.imapAuth) return preferredKind==='live-emp-smtp'?'live-emp-smtp':'live-smtp';
    if (!data.imap && data.smtp && data.smtpAuth) return preferredKind==='live-emp-imap'?'live-emp-imap':'live-imap';
  }
  return null;
}

export function healthyEnterprise(row, requireReceipt = false) {
  const data=row?.data;
  if (!data) return false;
  if (row.service==='directory') return data.available && data.identityVerified && data.locked===false &&
    data.disabled===false && data.authenticated===true;
  if (row.service==='files') return data.ownAccess==='readable' && data.otherAccess==='denied';
  return row.service==='mail' && data.dns && data.network && data.smtp && data.imap &&
    data.smtpAuth && data.imapAuth && (!requireReceipt || data.received===true);
}
