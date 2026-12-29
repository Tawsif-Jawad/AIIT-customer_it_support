(() => {
  const choose = document.getElementById('lab-mode');
  const box = document.getElementById('live-lab-content');
  const status = document.getElementById('live-lab-status');
  const readings = document.getElementById('live-lab-readings');
  const actions = document.getElementById('live-lab-actions');
  const scope = document.createElement('select');
  scope.setAttribute('aria-label','Virtual endpoint');
  const enterprise = document.createElement('pre');
  enterprise.setAttribute('aria-live','polite');
  readings.after(enterprise);
  const lifecycle = document.createElement('pre');
  enterprise.after(lifecycle);
  async function checkEnterprise() {
    if (busy || !scope.value || choose.value!=='live') return;
    busy=true;
    enterprise.textContent='Checking directory, email and departmental access…';
    const key=sessionStorage.getItem('socc-operator');
    const employee=scope.value;
    const reports=[];
    try {
      for(const [service,label,describe] of [
        ['directory','Active Directory',d=>d.available?(d.disabled?'account disabled':d.locked?'account locked':d.authenticated?'sign-in verified':'sign-in unsuccessful'):'directory unavailable'],
        ['mail','Office email',d=>'SMTP '+(d.smtp?'available':'unavailable')+' · IMAP '+(d.imap?'available':'unavailable')],
        ['files','Department folder',d=>'Own folder '+d.ownAccess+' · Other department '+d.otherAccess],
      ]) {
        const response=await fetch('/api/live-lab/enterprise/'+service+'/'+employee,{
          headers:{'X-SOCC-Operator-Token':key},signal:AbortSignal.timeout(14000),
        }).catch(()=>null);
        const value=response?.ok?await response.json():null;
        reports.push(label+' · '+(value?.source==='guest-enterprise-probe' ?
          describe(value.data)+' · '+new Date(value.measuredAt).toLocaleTimeString() : 'Measurement unavailable'));
      }
      enterprise.textContent=choose.value==='live' && scope.value===employee ?
        'Measured for '+employee+'\n'+reports.join('\n') : '';
    } finally {busy=false;}
  }
  const restores = document.createElement('div');
  let busy = false;
  let activeFaults = [];
  function syncScope(endpoints) {
    if (scope.options.length) return;
    for (const endpoint of endpoints) {
      const option = document.createElement('option');
      option.value = endpoint.employeeId;
      option.textContent = endpoint.employeeId+' · '+endpoint.address;
      scope.append(option);
    }
  }
  function writeStatus(text) { if(choose.value==='live') status.textContent=text; }
  function hideSimulation(show) {
    for (const node of [document.getElementById('metrics'),document.getElementById('services')?.closest('.panel'),document.getElementById('recent')?.closest('.panel')]) {
      if(node) node.hidden=show;
    }
  }
  async function request(operation, parameters = {}) {
    if(busy||choose.value!=='live')return;
    busy=true;
    try {
      const key=sessionStorage.getItem('socc-operator');
      if(!key){writeStatus('Sign in as a SOCC operator to view Live Lab.');return;}
      const headers={'X-SOCC-Operator-Token':key};
      if(operation)Object.assign(headers,{'X-SOCC-Operator':'1','Content-Type':'application/json'});
      const response=await fetch('/api/live-lab',{
        method:operation?'POST':'GET',headers,body:operation?JSON.stringify({operation,...parameters}):undefined,
        signal:AbortSignal.timeout(15_000),
      });
      const data=await response.json();
      if(choose.value!=='live')return;
      if(!response.ok) {
        writeStatus(response.status===409?'Live Lab busy, paused, or task not available.':'Live Lab unavailable. No measurements are displayed.');
        readings.textContent='';
        lifecycle.textContent='';
        restores.replaceChildren();
        return;
      }
      if(operation){enterprise.textContent='Enterprise readings need a fresh check.';writeStatus('Operation acknowledged. Waiting for a fresh measurement.');readings.textContent='';lifecycle.textContent='';}
      else if(data.source==='guest-probes' && Array.isArray(data.endpoints)){
        writeStatus('Measured in the isolated Linux guest · '+new Date(data.measuredAt).toLocaleTimeString());
        const storage=data.storage?.mounted?'Persistent guest storage mounted':'Temporary guest storage';
        const rows=(data.lifecycleRuns||[]).map(run=>{
          const action={'password-reset':'Password reset',onboard:'New employee',offboard:'Employee departure'}[run.action];
          const state={running:'In progress',verified:'Verified',partial:'IT follow-up required',unknown:'Awaiting IT reconciliation'}[run.state];
          return [run.employee,action,state].join(' · ');
        });
        lifecycle.textContent=[storage,...(data.lifecycleEnabled?
          ['Use AIIT to request or approve account recovery, onboarding and offboarding.',...rows]:[])].join('\n');
        syncScope(data.endpoints);
        activeFaults = data.faults || [];
        restores.replaceChildren();
        for (const fault of activeFaults) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'secondary';
          const target = fault.resource === 'shared' ? 'Shared infrastructure' : fault.affectedEmployees[0];
          button.textContent = 'Restore '+target+' · '+fault.kind;
          button.onclick = () => request('restore',{incidentId:fault.id});
          restores.append(button);
        }
        const recovery=(data.recovery||[]).map(item=>item.employees.join(', ')+' · '+item.incidentId.slice(0,8)+' · '+({
          succeeded:'Recovery verified','referred-to-it':'IT Support follow-up',running:'Running a scoped repair',
          'verification-pending':'Checking recovery','outcome-unknown':'Checking an interrupted repair',
          'awaiting-diagnosis':'Waiting for diagnostic evidence',authorized:'Repair authorized',
          requested:'Waiting for the runner',rejected:'Resource unavailable',ended:'Incident no longer active',
          expired:'Fault expired and was cleared',interrupted:'The isolated guest restarted',
        })[item.status]);
        const faults = activeFaults.map(fault => (fault.resource === 'shared' ? 'Shared infrastructure' : fault.affectedEmployees[0])+
          ' · '+fault.kind+' · '+Math.max(0,Math.floor((Date.now()-Date.parse(fault.startedAt))/1000))+' s active');
        readings.textContent=data.endpoints.map(e=>e.employeeId+' · '+e.segment+' · '+(e.departmentId||'')+' · '+(e.deviceId||'')+' · '+e.address+
          '\nDNS '+(e.dns?'responding':'unreachable')+' · Direct HTTP '+(e.http?e.httpMs+' ms':'unreachable')+' · Application '+(e.application?'reachable':'unreachable')+(typeof e.gatewayReachable==='boolean'?' · Gateway '+(e.gatewayReachable?'reachable':'unreachable'):'')).join('\n\n')+
          (data.systemHealth?'\n\nGuest system · busiest core '+(data.systemHealth.maxCoreBusyPercent??'unavailable')+
            '% · available memory '+data.systemHealth.memoryAvailableKiB+' KiB · test disk free '+data.systemHealth.testDiskAvailableBytes+' bytes':'')+
          (data.virtualPrinter?'\nVirtual printer '+(data.virtualPrinter.running?'running':'unavailable')+
            ' · queue '+(data.virtualPrinter.queuedJob?'has one test job':'empty')+
            (data.virtualPrinter.testPrintVerified?' · test output verified':''):'')+
          (data.softwareInventory?'\nGuest software · Python '+data.softwareInventory.pythonVersion+
            ' · curl '+(data.softwareInventory.curlVersion??'unavailable')+
            ' · kernel '+data.softwareInventory.kernelRelease:'')+
          '\n\n'+(data.paused?'Emergency stop active · ':'')+activeFaults.length+' active incidents'+
          (faults.length?'\n'+faults.join('\n'):'')+(recovery.length?'\n\n'+recovery.join('\n'):'');
      }
    } catch {
      writeStatus('Live Lab unavailable. No measurements are displayed.');
      readings.textContent='';
      lifecycle.textContent='';
    } finally {busy=false;}
  }
  actions.append(scope);
  scope.onchange=()=>{enterprise.textContent='Select Check enterprise services to measure this endpoint.';};
  const probe=document.createElement('button');
  probe.type='button';probe.className='secondary';probe.textContent='Check enterprise services';probe.onclick=checkEnterprise;
  actions.append(probe);
  for(const [operation,label] of [
    ['latency','Add latency'],['packet-loss','Drop packets'],['disconnect','Disconnect endpoint'],
    ['packet-repair-test','Test failed path repair'],['dns-down','Stop DNS'],['dns-repair-test','Test failed DNS recovery'],['http-down','Stop HTTP'],['gateway-down','Interrupt gateway forwarding'],['restore','Restore baseline'],
    ['account-lockout','Lock synthetic account'],['smb-permission','Interrupt department access'],
    ['smtp-down','Interrupt SMTP'],['imap-down','Interrupt IMAP'],
    ['guest-cpu-load','Load one guest CPU core'],['guest-disk-full','Fill the isolated test disk'],
    ['guest-print-test','Queue a virtual test print'],['guest-printer-down','Stop the virtual printer'],
    ['guest-printer-stall','Stall the virtual print queue'],['emergency-stop','Emergency stop'],['resume','Resume Live Lab'],
  ]){
    const button=document.createElement('button');button.type='button';button.className='secondary';
    button.textContent=label;
    button.onclick=()=>request(operation,['latency','packet-loss','disconnect','packet-repair-test','account-lockout','smb-permission'].includes(operation) && scope.value
      ? {employeeId:scope.value} : {});
    actions.append(button);
  }
  actions.append(restores);
  choose.onchange=()=>{
    const selected=choose.value==='live';
    hideSimulation(selected);box.hidden=!selected;
    status.textContent=selected?'Checking Live Lab…':'Simulation mode';
    if(selected) request();
  };
  setInterval(()=>request(),5000);
})();
