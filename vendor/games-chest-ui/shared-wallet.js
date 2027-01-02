import {mountAutomatic} from './wallet-auto.js';
// Optional account-free linking. Unlinked games keep the existing local transaction path.
import {mountPairing} from './wallet-pairing.js';
const random=n=>Array.from(crypto.getRandomValues(new Uint8Array(n)),v=>v.toString(16).padStart(2,'0')).join('');
const sum=queue=>queue.reduce((n,x)=>n+(x.gc||0),0);
const endpoint='https://gc-wallet.games-chest.workers.dev';
const ownError=key=>Object.assign(Error(key),{key});
const hosts = {
  "sudoku": "sudoku",
  "domino": "domino",
  "eight-aces": "eightaces",
  "garibaldka": "garibaldka",
  "piec-w-rzedzie": "gomoku",
  "kierki": "barbu",
  "pan": "pan",
  "tysiac": "thousand",
  "dice-poker": "dice-poker",
  "358": "358",
  "farkle": "farkle",
  "peg-solitaire": "solitaire",
  "bisley": "bisley",
  "demon": "demon",
  "grand-solitaire": "grand",
  "fifteen-puzzle": "fifteen",
  "monte-carlo": "monte-carlo",
  "flower-garden": "flower-garden",
  "klondike": "klondike",
  "sir-tommy": "sir-tommy",
  "ninety-one": "ninety-one",
  "trojaczki": "trojaczki",
  "king-albert": "king-albert",
  "wieczny-tulacz": "wieczny-tulacz",
  "trojlistki": "trojlistki",
  "metternich": "metternich",
  "joker-solitaire": "joker-solitaire",
  "fundament": "fundament",
  "poker": "holdem",
  "morris": "morris"
};
const paths = new Set(["grand-solitaire", "klondike", "monte-carlo", "flower-garden", "sir-tommy", "ninety-one", "trojaczki", "king-albert", "wieczny-tulacz", "trojlistki", "metternich", "joker-solitaire", "fundament"]);
function address(game){
  if(!Object.hasOwn(hosts,game))return null;
  if(location.origin==='https://'+hosts[game]+'.games-chest.com')return endpoint;
  if(location.origin==='https://games-chest.com' && paths.has(game) && location.pathname.startsWith('/'+game+'/'))
    return endpoint+'/games/'+game;
  if(game==='sudoku' && location.origin==='https://rsudoku.pl')return endpoint;
  if(game==='farkle' && location.origin==='https://walczynskir.github.io' && location.pathname.startsWith('/farkle-pages/'))return endpoint;
  if(['domino','poker'].includes(game) && location.origin==='http://127.0.0.1:'+(game==='domino'?8801:8802))return 'http://127.0.0.1:8800';
  return null;
}

// Switch the database version only on enrollment. A tab still running the old
// v1-only wallet cannot keep debiting a local copy once the switch has begun.
async function edit(game,change,enroll=false){
  const name='games-chest.coins.'+game;
  const db=await new Promise((ok,no)=>{
    const req=enroll?indexedDB.open(name,2):indexedDB.open(name);
    req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('wallet'))req.result.createObjectStore('wallet')};
    req.onblocked=()=>no(ownError('retry'));
    req.onerror=()=>no(req.error);
    req.onsuccess=()=>ok(req.result);
  });
  try{
    return await new Promise((ok,no)=>{
      const tx=db.transaction('wallet','readwrite'),store=tx.objectStore('wallet'),get=store.get('account');
      let account,failure;
      tx.oncomplete=()=>ok(account);
      tx.onabort=()=>no(failure||tx.error);
      get.onsuccess=()=>{
        try{
          account=get.result??{balance:0,revision:0,owned:[],frame:'plain',recent:[]};
          const modified=change(account);
          if(modified!==false)account.revision++;
          store.put(account,'account');
        }catch(e){failure=e;tx.abort()}
      };
    });
  }finally{db.close()}
}

async function request(api,cloud,action,data={}){
  if(!api||!navigator.onLine)throw ownError('retry');
  const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),10000);
  try{
    const response=await fetch(api+'/'+action,{method:'POST',credentials:'omit',cache:'no-store',
      redirect:'error',referrerPolicy:'no-referrer',signal:ctrl.signal,
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+cloud.token},body:JSON.stringify(data)});
    const result=await response.json();
    if(!response.ok)throw ownError(result.error==='code'?'invalid':result.error==='limited'?'limited':'retry');
    if(result.wallet && cloud.id && result.wallet!==cloud.id &&
       (!cloud.link || result.linkOp!==cloud.link.op))throw ownError('retry');
    return result;
  }finally{clearTimeout(timer)}
}

export function mountSharedWallet({game,progress,card,localCommit,language,refresh}){
  const api=address(game);
  if(!api)return null;
  const lock=job=>navigator.locks.request('gc-shared-wallet-'+game,job);
  let live=false,latest;
  function present(a){
    latest=a;
    if(a.cloud){
      a.paused=!live||!navigator.onLine||!!a.cloud.queue.length||!!a.cloud.pending||!!a.cloud.link;
      a.waiting=sum(a.cloud.queue);
    }
    return a;
  }
  async function accept(response,count=0){
    const value=await edit(game,a=>{
      const c=a.cloud,r=response.account;
      const changed=c.id!==response.wallet || c.revision!==r.revision || c.installations!==r.installations ||
        c.expiry!==r.inviteExpiry || !!c.pending || !!c.link || count>0;
      if(c.id&&c.id!==response.wallet){
        if(!c.link||c.link.op!==response.linkOp)throw ownError('retry');
        c.recovery=c.link.restore;
      }
      c.id=response.wallet;
      c.revision=r.revision;
      c.installations=r.installations;
      c.spent=!!r.spent;
      c.expiry=r.inviteExpiry;
      delete c.link;delete c.pending;delete c.opening;
      c.queue.splice(0,count);
      a.balance=r.balance;
      a.issued=c.previousIssued+r.issued;
      a.owned=r.owned;
      a.recent=r.recent.length?r.recent:a.recent;
      c.synced=Date.now();
      return changed;
    });
    live=true;
    return present(value);
  }
  async function sync(a){
    if(!a.cloud.id){
      const {opening,recovery}=a.cloud;
      a=await accept(await request(api,a.cloud,'create',{opening,recovery}));
      if(!a.cloud.queue.length)return a;
    }
    do{
      const queued=a.cloud.queue.slice(0,32);
      // Local receipts can contain entire layouts. Only transmit their digest and reward category.
      const events=!['domino','poker'].includes(game)?await Promise.all(queued.map(async({id,event,base,won})=>{
        const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(id));
        return {event,base,won,id:Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')};
      })):queued;
      a=await accept(await request(api,a.cloud,'sync',{events}),events.length);
    }while(a.cloud.queue.length);
    return a;
  }
  function enroll(a){
    if(a.cloud)return;
    const queue=Object.keys(a.poker?.earned||{}).map(id=>({event:'milestone',id:'poker-v2/'+id,carried:true}));
    a.cloud={token:random(32),recovery:random(24),previousIssued:a.issued||0,
      opening:{balance:a.balance,owned:a.owned,transfer:a.transfer},queue};
  }
  async function command(action,code){
    return lock(async()=>{
      if(!api||!navigator.onLine)throw ownError('retry');
      let a=await edit(game,enroll,true);
      try{
        a=await sync(a);
        if(action==='invite')return await request(api,a.cloud,'invite');
        if(action==='join'){
          if(a.cloud.spent||a.cloud.installations>1)throw ownError('protected');
          const op=random(16);
          a=await edit(game,x=>{x.cloud.link={op,restore:code.length===48?code:null}});
          a=await accept(await request(api,a.cloud,'join',{code,op,source:a.cloud.id,revision:a.cloud.revision}));
        }
      }catch(e){
        if(e.key==='invalid'||e.key==='limited'){
          if(a.cloud.link)a=await edit(game,x=>{delete x.cloud.link});
        }else live=false;
        throw e;
      }finally{refresh(present(a))}
    });
  }
  async function commit(change={}){
    return lock(async()=>{
      const spending=!!(change.buy||change.exchange);
      const result=await localCommit(spending?{}:change);
      let a=result.account;
      if(!a.cloud)return spending?localCommit(change):result;
      if(spending)result.outcome='stale';
      try{
        if(!navigator.onLine)live=false;
        else if(spending && live && !a.cloud.pending && !a.cloud.link && !a.cloud.queue.length &&
            change.expected===a.balance && (!change.exchange||(change.revision===a.revision&&change.canExchange?.())) &&
            !(change.buy==='sky'&&change.freeSky?.())){
          const op=random(16);
          a=await edit(game,x=>{x.cloud.pending=op});
          const response=await request(api,a.cloud,'spend',{op,item:change.buy||'chips',
            gc:change.exchange?.gc,revision:a.cloud.revision});
          a=await accept(response);
          if(response.outcome==='ok')result.outcome=change.buy?'purchased':'exchanged';
        }else if(!change.frame && (!change.hands?.length||a.cloud.queue.length||!live||Date.now()-a.cloud.synced>30000)){
          a=await sync(a);
        }
      }catch{live=false}
      result.account=present(a);
      return result;
    });
  }
  const panel=mountPairing({progress,card,language,command:async(action,code)=>{
    const result=await command(action,code);
    if(action==='join')automatic?.check();
    return result;
  }});
  // Old standalone sites use different cookie partitions. Offer manual pairing there.
  const automatic=api.startsWith(endpoint) && !['rsudoku.pl','walczynskir.github.io'].includes(location.hostname) && document.querySelector('meta[name="gc-shared-wallet"][content="auto"]')
    ? mountAutomatic({api,game,card,language,lock,localCommit,edit,enroll,sync,accept,refresh,present,random})
    : null;
  return {commit,render:a=>{latest=a;panel.render(a);automatic?.render(a)},scope:()=>panel.scope(latest)};
}
