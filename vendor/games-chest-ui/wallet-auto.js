import {words} from './wallet-words.js';

// Discovery has no access to the installation token. Only enrollment and linking
// need both an authenticated installation and the wallet host's browser cookie.
export function mountAutomatic({api,game,card,language,lock,localCommit,edit,enroll,sync,accept,refresh,present,random}){
  const root=card.querySelector('.gc-wallet-link');
  const box=document.createElement('div');
  box.className='gc-wallet-box';
  box.innerHTML='<small role="status"></small><div class="gc-wallet-actions"></div>';
  root.querySelector('.gc-wallet-body').prepend(box);
  const info=box.firstElementChild,actions=box.lastElementChild;
  const preference='games-chest.coins.'+game+'.separate';
  let current,mode='checking',offer,busy=false,started=false,rerun=false;
  const buttons={};
  for(const name of ['enable','combine','separate','disable','retryAuto']){
    const b=document.createElement('button');
    b.type='button'; b.dataset.auto=name;
    b.className='gc-dialog-button'+(['enable','combine'].includes(name)?' primary':'');
    b.onclick=()=>run(name);
    actions.append(b);
    buttons[name]=b;
  }
  function render(a){
    current=a;
    if(!a){box.hidden=true;return}
    box.hidden=false;
    const t=words(language()),show={
      ready:['disable'],disabled:['enable'],different:['disable'],blocked:['retryAuto'],
      existing:['enable','separate'],merge:['combine','separate'],checking:[],unavailable:['retryAuto']
    }[mode];
    const gc=n=>new Intl.NumberFormat(language()).format(n)+' GC';
    box.dataset.autoState=mode;
    info.textContent=t.auto+' · '+t[mode]+(mode==='merge'?
      ' '+gc(a.balance)+' + '+gc(offer.balance)+' ('+offer.id.slice(0,8)+')':'');
    for(const [name,b] of Object.entries(buttons)){
      b.hidden=!show.includes(name); b.disabled=busy; b.textContent=t[name];
    }
    const summary=root.querySelector('summary');
    summary.textContent=t.title+(['merge','existing'].includes(mode)?' · '+t.review:a.cloud?.installations>1?' ✓':'');
    if(mode==='ready')root.querySelector('[data-info]').textContent=t.privacy;
    if(!started){started=true;queueMicrotask(()=>run('check'))}
  }
  async function call(path,cloud,data={}){
    const headers={'Content-Type':'application/json'};
    if(cloud)headers.Authorization='Bearer '+cloud.token;
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),6000);
    try{
      const response=await fetch(api+'/auto/'+path,{method:'POST',credentials:'include',cache:'no-store',
        referrerPolicy:'no-referrer',redirect:'error',headers,body:JSON.stringify(data),signal:controller.signal});
      if(!response.ok)throw Object.assign(Error('pairing'),{status:response.status});
      return await response.json();
    }finally{clearTimeout(timeout)}
  }
  async function run(action){
    if(busy){if(action==='check')rerun=true;return}
    busy=true;
    const reviewed=offer;
    render(current);
    try{
      if(action==='separate'){
        localStorage.setItem(preference,'yes');mode='disabled';return;
      }
      const enable=action==='enable';
      if(enable)localStorage.removeItem(preference);
      if(localStorage.getItem(preference)==='yes'){mode='disabled';return}
      if(!navigator.onLine)throw Error('offline');
      if(action==='disable'){
        await call('forget');mode='disabled';return;
      }
      let found=await call('find');
      if(found.probe)found=await call('find');
      if(found.probe){mode='blocked';return}
      if(found.disabled&&!enable){mode='disabled';return}
      const {session}=found;
      await lock(async()=>{
        let {account:a}=await localCommit();
        const matches=()=>!!session&&a.cloud?.id===session.id;
        const protectedWallet=()=>a.cloud?.spent||a.cloud?.installations>1||a.cloud?.pending||a.cloud?.link;
        const review=()=>{
          offer={...session,local:a.revision};
          mode=session?'merge':'existing';
          root.open=true;
        };
        if(matches()){mode='ready';return}
        if(session&&protectedWallet()){mode='different';return}
        const confirmed=action==='combine'&&session&&reviewed?.id===session.id&&
          reviewed.revision===session.revision&&reviewed.local===a.revision;
        const hasValue=a.balance||a.owned.length||a.issued||a.recent.length||a.cloud?.queue.length||
          Object.keys(a.poker?.earned||{}).length;
        if(session && (hasValue||a.cloud?.revision) && !confirmed)return review();
        if(!session && !a.cloud && hasValue && !enable)return review();
        const before=a;
        if(!a.cloud)a=await edit(game,x=>{
          if(x.cloud||x.revision!==before.revision)throw Error('changed');
          enroll(x);
        },true);
        try{
          if(!a.cloud.id||a.cloud.queue.length||session||a.cloud.link||a.cloud.pending)a=await sync(a);
          if(!session){
            await call('remember',a.cloud,{enable});
            mode=(await call('find')).session?.id===a.cloud.id?'ready':'blocked';
            return;
          }
          if(matches()){mode='ready';return}
          if(protectedWallet()){mode='different';return}
          if(a.balance!==before.balance || a.owned.join()!==before.owned.join() ||
             before.cloud?.queue.length || (!confirmed && a.cloud.revision))return review();
          const op=random(16);
          a=await edit(game,x=>{x.cloud.link={op,restore:null}});
          a=await accept(await call('attach',a.cloud,{source:a.cloud.id,target:session.id,op,
            revision:a.cloud.revision,confirmed:confirmed?session.revision:-1}));
          mode='ready';
        }catch(error){
          // A lost response can mean a successful move. Resolve by operation ID.
          if(a.cloud.link){
            a=await sync(a);
            if(matches()){mode='ready';return}
          }
          if(error.status===409 && action!=='check')rerun=true;
          throw error;
        }finally{refresh(present(a))}
      });
    }catch{mode='unavailable'}
    finally{
      busy=false;
      render(current);
      if(rerun){rerun=false;queueMicrotask(()=>run('check'))}
    }
  }
  const check=()=>{if(started&&!document.hidden)run('check')};
  window.addEventListener('online',check);
  window.addEventListener('focus',check);
  document.addEventListener('visibilitychange',check);
  return {render,check};
}
