import {words} from './wallet-words.js';

export function mountPairing({progress,card,language,command}){
  const root=document.createElement('details');
  root.className='gc-wallet-link';
  root.innerHTML=`
    <summary></summary>
    <div class="gc-wallet-body">
      <small data-info></small>
      <div class="gc-wallet-actions">
        <button data-link="invite" class="primary"></button>
        <button data-link="enter"></button>
      </div>
      <div class="gc-wallet-box" data-input hidden>
        <label><span></span><input dir="ltr" autocomplete="off" maxlength="96" spellcheck="false"></label>
        <small data-replace></small>
        <div class="gc-wallet-actions">
          <button data-link="scan"></button><input type="file" accept="image/*" capture="environment" hidden>
          <button data-link="connect" class="primary"></button>
        </div>
      </div>
      <div class="gc-wallet-box" data-output hidden>
        <label><span></span><input dir="ltr" readonly autocomplete="off"></label>
        <div data-qr></div>
        <button data-link="copy"></button>
      </div>
      <div role="status"></div>
      <div class="gc-wallet-actions">
        <button data-link="key"></button><button data-link="recover"></button><button data-link="sync"></button>
      </div>
    </div>`;
  card.querySelector('.gc-coins-title').after(root);
  const find=s=>root.querySelector(s);
  const buttons=Object.fromEntries([...root.querySelectorAll('button')].map(b=>{
    b.type='button'; b.classList.add('gc-dialog-button');return [b.dataset.link,b];
  }));
  const input=find('[data-input]'),output=find('[data-output]'),key=input.querySelector('input'),
    code=output.querySelector('input'),photo=find('[type=file]'),qr=find('[data-qr]'),message=find('[role=status]');
  let current,restore=false,until,expiry,timer,busy=false,error='';
  const t=()=>words(language());
  function say(name){error=name;message.textContent=t()[name]||''}
  function clear(){
    clearTimeout(timer);until=expiry=null;
    key.value=code.value=photo.value='';qr.replaceChildren();
    output.hidden=input.hidden=true;say('');
  }
  function scope(a){
    if(!a?.cloud)return '';
    const c=a.cloud;
    return [t().shared,c.id?.slice(0,8),a.waiting?t().pending+' '+a.waiting+' GC':'',a.paused?t().paused:''].filter(Boolean).join(' · ');
  }
  function render(a){
    const labels=t(),c=a?.cloud,locked=c?.spent||c?.installations>1;
    if(expiry && c?.expiry!==expiry && !busy){
      const linked=c?.installations>current?.cloud?.installations;
      clear();if(linked)say('linked');
    }
    current=a;
    find('summary').textContent=labels.title+(c?.installations>1?' ✓':'');
    find('[data-info]').textContent=locked?labels.protected:labels.explain;
    for(const [id,b] of Object.entries(buttons)){
      b.textContent=labels[id];b.disabled=busy||!a;
    }
    buttons.enter.hidden=buttons.recover.hidden=!!locked;
    buttons.key.hidden=!c?.id||!c.recovery;
    buttons.sync.hidden=!c;
    if(locked){input.hidden=true;key.value=''}
    input.querySelector('span').textContent=restore?labels.key:labels.digits;
    find('[data-replace]').textContent=c?.id?labels.leave:'';
    buttons.scan.hidden=restore;
    if(!output.hidden)output.querySelector('span').textContent=expiry?labels.once:labels.private;
    say(error);
  }
  function enter(recovery){
    clear();restore=recovery;input.hidden=false;
    key.type=restore?'password':'text';key.inputMode=restore?'text':'numeric';
    key.placeholder=restore?'':'000 000';
    render(current);key.focus();
  }
  function show(value,isInvite){
    clear();output.hidden=false;
    if(isInvite){
      expiry=value.expires;
      until=Date.now()+value.ttl;
      code.value=value.code.slice(0,3)+' '+value.code.slice(3);
      import('./wallet-qr.js').then(({default:qrCode})=>{
        if(expiry!==value.expires)return;
        const image=qrCode(0,'M');
        image.addData('GC1:'+value.code,'Byte');image.make();
        qr.innerHTML=image.createSvgTag({cellSize:5,margin:20,scalable:true});
      }).catch(()=>{});
    }else code.value=value.match(/.{1,4}/g).join('-');
    code.classList.toggle('gc-wallet-digits',isInvite);
    timer=setTimeout(clear,isInvite?value.ttl:60000);
    output.querySelector('span').textContent=isInvite?t().once:t().private;
    code.focus();
  }
  async function run(action){
    if(busy)return;
    const value=key.value.toLowerCase().replace(/[\s-]/g,'').replace(/[٠-٩۰-۹०-९]/g,n=>
      n.charCodeAt(0)-(n>='०'?2406:n>='۰'?1776:1632));
    if(action==='join' && !(restore?/^[a-f0-9]{48}$/:/^\d{6}$/).test(value))return say('invalid');
    if(action==='invite')clear();
    busy=true;say('');render(current);
    try{
      const data=await command(action,value);
      if(!root.open||!progress.open)return;
      if(action==='invite'){
        // Store the returned deadline for this display until the next server snapshot.
        current.cloud.expiry=data.expires;
        show(data,true);
      }else if(action==='join'){clear();say('linked');find('summary').focus()}
      else say('');
    }catch(e){say(e.key||'retry')}
    finally{busy=false;render(current)}
  }
  buttons.invite.onclick=()=>run('invite');
  buttons.enter.onclick=()=>enter(false);
  buttons.recover.onclick=()=>enter(true);
  buttons.key.onclick=()=>show(current.cloud.recovery,false);
  buttons.connect.onclick=()=>run('join');
  buttons.sync.onclick=()=>run('sync');
  key.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();run('join')}};
  buttons.copy.onclick=async()=>{
    try{await navigator.clipboard.writeText(code.value);say('copied')}
    catch{code.focus();code.select()}
  };
  buttons.scan.onclick=()=>photo.click();
  photo.onchange=async()=>{
    if(!photo.files[0])return;
    const url=URL.createObjectURL(photo.files[0]);
    try{
      const img=new Image();img.src=url;
      const [, {default:decode}]=await Promise.all([img.decode(),import('./wallet-read.js')]);
      const scale=Math.min(1,1400/Math.max(img.width,img.height));
      const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
      canvas.width=img.width*scale;canvas.height=img.height*scale;
      ctx.drawImage(img,0,0,canvas.width,canvas.height);
      const data=ctx.getImageData(0,0,canvas.width,canvas.height);
      const digits=decode(data.data,data.width,data.height)?.data.match(/^GC1:([0-9]{6})$/)?.[1];
      if(!digits)throw Error();
      if(!input.hidden&&!restore){key.value=digits;say('');buttons.connect.focus()}
    }catch{say('invalid')}
    finally{photo.value='';URL.revokeObjectURL(url)}
  };
  root.ontoggle=()=>{if(!root.open)clear()};
  progress.addEventListener('close',()=>{root.open=false;clear()});
  document.addEventListener('visibilitychange',()=>{
    if(!output.hidden&&(!until||until<=Date.now()))clear();
  });
  return {render,scope};
}
