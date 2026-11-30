(async () => {
  const result=document.getElementById('result');
  const form=document.getElementById('enrollment');
  const issuance=document.getElementById('issuance');
  if(location.protocol!=='https:') {
    form.hidden=true;
    result.textContent='Open the authenticated HTTPS portal to continue.';
    return;
  }
  const session=await fetch('/api/auth/me',{cache:'no-store'}).catch(()=>null);
  if(!session?.ok){
    form.hidden=true;
    result.textContent='Sign in before using secure enrollment.';
    return;
  }
  const profile=await session.json();
  const staff=profile.user?.roleName==='IT_ADMIN'||profile.roleName==='IT_ADMIN';
  form.hidden=staff;
  issuance.hidden=!staff;
  for(const active of [form,issuance]){
    active.addEventListener('submit',async event=>{
      event.preventDefault();
      const submit=active.querySelector('button');
      if(submit.disabled)return;
      const data=new FormData(active);
      const ticket=data.get('ticket');
      if(!/^ticket-[a-f0-9-]{36}$/.test(ticket)){
        result.textContent='Enter the request ID provided by IT.';
        return;
      }
      const issued=document.getElementById('issued');
      issued.textContent='';
      submit.disabled=true;
      const payload=staff?{operation:'issue',verifiedInPerson:data.has('verified')}:
        {operation:'apply',capability:data.get('capability'),password:data.get('password')};
      active.reset();
      try {
        const response=await fetch('/api/tickets/'+ticket+'/secure-enrollment',{
          method:'POST',cache:'no-store',redirect:'error',
          headers:{'content-type':'application/json','x-csrf-token':profile.csrfToken},body:JSON.stringify(payload),
        });
        if(!response.ok){
          result.textContent='Enrollment is unavailable. Contact IT if the request is still active.';
          return;
        }
        const reply=await response.json();
        if(staff){
          issued.textContent=reply.capability;
          result.textContent='Share this code directly with the verified employee. It expires in five minutes.';
        }else{
          result.textContent=reply.verified?'Password set and verified.':'IT will check the interrupted enrollment.';
        }
      }catch{
        result.textContent='The outcome is unavailable. Ask IT to check the request before trying again.';
      }finally{
        submit.disabled=false;
      }
    });
  }
})();
