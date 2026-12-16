const menu=document.querySelector('.menu'),nav=document.querySelector('nav');
menu?.addEventListener('click',()=>{const open=nav.classList.toggle('open');menu.setAttribute('aria-expanded',String(open));menu.textContent=open?'×':'☰'});
nav?.querySelectorAll('a').forEach(a=>a.addEventListener('click',()=>{nav.classList.remove('open');menu?.setAttribute('aria-expanded','false');if(menu)menu.textContent='☰'}));

const form=document.querySelector('#contact-form');
form?.addEventListener('submit',async e=>{
  e.preventDefault();
  const status=document.querySelector('#form-status');
  const button=form.querySelector('button[type=submit]');
  const showStatus=(message,state)=>{
    status.textContent=message;
    status.dataset.state=state;
  };
  const revealStatus=()=>{
    status.focus({preventScroll:true});
    status.scrollIntoView({behavior:'smooth',block:'center'});
  };

  showStatus('送信しています。少々お待ちください。','pending');
  form.setAttribute('aria-busy','true');
  button.disabled=true;

  try{
    const response=await fetch('/api/contact',{method:'POST',body:new FormData(form),headers:{Accept:'application/json'}});
    const data=await response.json();
    if(!response.ok) throw new Error(data.error||'送信できませんでした。時間をおいて再度お試しください。');
    form.reset();
    if(window.turnstile) turnstile.reset();
    form.dataset.state='success';
    showStatus('送信しました。お問い合わせありがとうございます。自動返信メールをご確認ください。','success');
    revealStatus();
  }catch(error){
    showStatus(error.message,'error');
    if(window.turnstile) turnstile.reset();
    revealStatus();
  }finally{
    form.removeAttribute('aria-busy');
    button.disabled=false;
  }
});
