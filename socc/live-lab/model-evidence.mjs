const operations={
  'network-probe':{
    booleans:['dns','http','application','linkUp','gatewayReachable'],
    numbers:{httpMs:60000,packetLossPercent:100},
  },
  'directory-probe':{
    booleans:['available','identityVerified','locked','disabled','authenticated','departmentMember'],
  },
  'mail-probe':{
    booleans:['smtp','imap','smtpTls','imapTls','smtpAuth','imapAuth','received'],
  },
  'share-probe':{
    choices:{ownAccess:['readable','denied','unavailable'],otherAccess:['readable','denied','unavailable']},
  },
};

export function modelEvidence(operation, reading, now=Date.now()) {
  if(!Object.hasOwn(operations,operation))throw new TypeError('Unregistered diagnostic operation');
  const measured=Date.parse(reading?.measuredAt);
  const ageMs=now-measured;
  // Native guests may lead the loopback host clock by up to two seconds.
  if(!Number.isFinite(ageMs)||ageMs < -2000 || ageMs > 30000)return {operation,status:'unavailable',measurements:{}};
  const definition=operations[operation];
  const data=reading.data;
  const measurements={};
  for(const key of definition.booleans??[]) {
    if(typeof data?.[key]==='boolean')measurements[key]=data[key];
  }
  for(const [key,limit] of Object.entries(definition.numbers??{})) {
    if(Number.isFinite(data?.[key])&&data[key]>=0&&data[key]<=limit)measurements[key]=data[key];
  }
  for(const [key,choices] of Object.entries(definition.choices??{})) {
    if(choices.includes(data?.[key]))measurements[key]=data[key];
  }
  return {operation,status:Object.keys(measurements).length?'measured':'unavailable',measurements};
}
