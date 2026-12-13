/* Remember When: two-player photo guessing game. */
const $=s=>document.querySelector(s);
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const STYLE='https://tiles.openfreemap.org/styles/liberty';
const COL=['#e11d74','#2b7bff'];
const VIEWS={ne:{c:[-75.6,39.9],z:6.2,k:250,label:'Northeast US'},us:{c:[-98.5,39.5],z:3.3,k:800,label:'Whole USA'},world:{c:[0,20],z:1.3,k:2500,label:'Whole world'}};
const S={uid:null,room:null,members:[],photos:[],guesses:[],urls:{},myName:'',filter:'all',draft:null,sig:'',unsub:null,poll:null};
let gmap=null,mmap=null,uploading=false;

/* ---------- helpers ---------- */
const lsGet=k=>{try{return localStorage.getItem(k)}catch(e){return null}};
const lsSet=(k,v)=>{try{localStorage.setItem(k,v)}catch(e){}};
const dkey=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
const todayKey=()=>dkey(new Date());
const fmtDate=s=>new Date(s+'T12:00:00').toLocaleDateString(undefined,{year:'numeric',month:'long',day:'numeric'});
const daysOff=(a,b)=>Math.round(Math.abs(Date.parse(a+'T00:00:00')-Date.parse(b+'T00:00:00'))/864e5);
const human=n=>n===0?'the exact day':n<45?n+' day'+(n>1?'s':''):n<700?Math.round(n/30.4)+' months':(n/365).toFixed(1)+' years';
const km=(a,b)=>{const r=Math.PI/180,dl=(b.lat-a.lat)*r,dn=(b.lng-a.lng)*r,x=Math.sin(dl/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin(dn/2)**2;return 12742*Math.asin(Math.sqrt(x))};
const mi=k=>{const m=k*.621371;return m<10?m.toFixed(1):Math.round(m).toLocaleString()};
const sc=(d,k)=>Math.round(5000*Math.exp(-d/k));
const shuffle=a=>{a=[...a];for(let i=a.length-1;i>0;i--){const j=Math.random()*(i+1)|0;[a[i],a[j]]=[a[j],a[i]]}return a};
const uuid=()=>crypto.randomUUID?crypto.randomUUID():'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const r=Math.random()*16|0;return(c==='x'?r:(r&3|8)).toString(16)});
const playable=p=>!!(p.taken_on&&p.lat!=null&&p.lng!=null);
const memberIdx=uid=>S.members.findIndex(m=>m.user_id===uid);
const colorOf=uid=>COL[memberIdx(uid)]||'#888';
const nameOf=uid=>(S.members.find(m=>m.user_id===uid)||{}).name||'Player';
const view=()=>VIEWS[S.room&&S.room.start_view]||VIEWS.ne;
const roomLink=()=>location.origin+location.pathname+'#/r/'+S.room.code;
const mine=()=>S.photos.filter(p=>p.owner===S.uid);

function toast(msg,opts={}){const t=$('#toast');t.hidden=false;t.innerHTML=`<span>${esc(msg)}</span>${opts.keep?'':'<button id="tx">OK</button>'}`;if(!opts.keep){$('#tx').onclick=()=>{t.hidden=true}}
  clearTimeout(toast.t);const ms=opts.keep?0:(opts.ms||9000);if(ms)toast.t=setTimeout(()=>{t.hidden=true},ms)}
const untoast=()=>{$('#toast').hidden=true};

function friendly(e){const m=(e&&e.message)||String(e);
  if(/room_full/.test(m))return'That game already has two players.';
  if(/room_not_found/.test(m))return'No game found with that code.';
  if(/anonymous/i.test(m))return'Anonymous sign-ins are switched off in Supabase. Turn on Authentication > Sign In / Providers > Allow anonymous sign-ins.';
  if(/Failed to fetch|NetworkError|Load failed/i.test(m))return'Can’t reach the server. Check your internet connection.';
  return m}

/* ---------- photo URLs (private bucket, signed links) ---------- */
const urlFor=path=>{const u=S.urls[path];return u&&u.url||''};
async function ensureUrls(paths){
  const now=Date.now(),need=[...new Set(paths)].filter(p=>{const u=S.urls[p];return!u||u.exp-now<300000});
  if(!need.length)return;
  const got=await API.signUrls(need);
  for(const p of need)if(got[p])S.urls[p]={url:got[p],exp:now+3600000}}
function neededPaths(){
  const r=S.room;if(!r)return[];
  if(r.status==='playing'){const id=r.deck[r.round],nx=r.deck[r.round+1],out=[];
    for(const i of[id,nx]){const p=S.photos.find(x=>x.id===i);if(p)out.push(p.path+'.jpg')}return out}
  return S.photos.map(p=>p.path+'_t.jpg')}

/* ---------- data loading ---------- */
let inflight=null,rerun=false;
async function loadOnce(){
  const d=await API.load(S.room.id);
  S.room=d.room;S.members=d.members;S.photos=d.photos;S.guesses=d.guesses;
  await ensureUrls(neededPaths());paint(false)}
/* If a refresh is already running, ask for one more pass and wait for it, so callers always see fresh data. */
function refresh(){
  if(!S.room)return Promise.resolve();
  if(inflight){rerun=true;return inflight}
  inflight=(async()=>{try{do{rerun=false;try{await loadOnce()}catch(e){console.warn(e)}}while(rerun)}finally{inflight=null}})();
  return inflight}

function startLive(){
  stopLive();
  S.unsub=API.subscribe(S.room.id,()=>refresh());
  S.poll=setInterval(()=>{if(!document.hidden)refresh()},4000)}
function stopLive(){if(S.unsub){S.unsub();S.unsub=null}clearInterval(S.poll);S.poll=null}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});
window.addEventListener('online',()=>refresh());
window.addEventListener('pageshow',()=>refresh());

/* ---------- routing ---------- */
function recent(){try{return JSON.parse(lsGet('rw_recent')||'[]')}catch(e){return[]}}
function remember(code){const r=recent().filter(x=>x.code!==code);r.unshift({code,at:Date.now()});lsSet('rw_recent',JSON.stringify(r.slice(0,3)))}
function forget(code){lsSet('rw_recent',JSON.stringify(recent().filter(x=>x.code!==code)))}

async function route(){
  stopLive();S.room=null;S.sig='';closeMaps();
  const m=location.hash.match(/^#\/r\/([a-z0-9]+)/i);
  if(!m){renderHome();return}
  const code=m[1].toLowerCase();
  try{
    const r=await API.roomByCode(code);
    if(!r){renderJoin(code);return}
    S.room=r;remember(code);
    $('#root').innerHTML='<p class="note">Loading…</p>';
    await refresh();startLive();
  }catch(e){renderError(e)}}

function renderError(e){$('#root').innerHTML=`<div class="card"><h2>Something went wrong</h2><p class="err">${esc(friendly(e))}</p><button class="pri" id="rt">Try again</button></div>`;$('#rt').onclick=()=>route()}

/* ---------- screens ---------- */
function setHeader(){const h=$('#hdr');
  if(!S.room){h.innerHTML='';return}
  h.innerHTML=`<button class="sm" id="shr">Invite link</button>`;
  $('#shr').onclick=shareLink}

async function shareLink(){
  const url=roomLink();
  try{if(navigator.share){await navigator.share({title:'Remember When',text:'Join my photo guessing game:',url});return}}catch(e){if(e&&e.name==='AbortError')return}
  try{await navigator.clipboard.writeText(url);toast('Link copied. Send it to your partner.',{ms:4000})}catch(e){prompt('Copy this link:',url)}}

function renderHome(){
  setHeader();const nm=lsGet('rw_name')||'';const rec=recent();
  $('#root').innerHTML=`<div class="card"><h2>Photo guessing for two</h2>
  <p class="note">Each of you adds photos from your camera roll. Then you guess when and where each one was taken, on your own phones, at the same time.</p>
  <label>Your name<input id="nm" value="${esc(nm)}" placeholder="Your name" maxlength="30" autocomplete="given-name"></label>
  <button class="pri" id="mk" style="width:100%">Start a new game</button><p id="e1" class="err note"></p></div>
  <div class="card"><h3>Have an invite code?</h3>
  <label>Code or link<input id="cd" placeholder="Paste the code or link" autocapitalize="off" autocorrect="off"></label>
  <button id="jn" style="width:100%">Join</button><p id="e2" class="err note"></p></div>
  ${rec.length?`<div class="card"><h3>Your games</h3>${rec.map(r=>`<div class="row sp"><span class="note">Game ${esc(r.code)}</span><button class="sm" data-code="${esc(r.code)}">Open</button></div>`).join('')}</div>`:''}`;
  $('#mk').onclick=async()=>{const n=$('#nm').value.trim();if(!n){$('#e1').textContent='Enter your name first.';return}
    lsSet('rw_name',n);$('#mk').disabled=true;
    try{const r=await API.createRoom(n);location.hash='#/r/'+r.code}catch(e){$('#e1').textContent=friendly(e);$('#mk').disabled=false}};
  $('#jn').onclick=()=>{const v=$('#cd').value.trim(),m=v.match(/([a-z0-9]{12})\s*$/i);if(!m){$('#e2').textContent='That doesn’t look like a game code.';return}location.hash='#/r/'+m[1].toLowerCase()};
  document.querySelectorAll('[data-code]').forEach(b=>b.onclick=()=>{location.hash='#/r/'+b.dataset.code})}

function renderJoin(code,msg){
  setHeader();const nm=lsGet('rw_name')||'';
  $('#root').innerHTML=`<div class="card"><h2>You’re invited</h2><p class="note">Enter your name to join this game.</p>
  <label>Your name<input id="nm" value="${esc(nm)}" placeholder="Your name" maxlength="30" autocomplete="given-name"></label>
  <button class="pri" id="jn" style="width:100%">Join game</button><p id="e" class="err note">${esc(msg||'')}</p></div>`;
  $('#jn').onclick=async()=>{const n=$('#nm').value.trim();if(!n){$('#e').textContent='Enter your name first.';return}
    lsSet('rw_name',n);$('#jn').disabled=true;
    try{await API.joinRoom(code,n);await route()}catch(e){$('#e').textContent=friendly(e);$('#jn').disabled=false}}}

/* Decide what to draw, and only redraw when something that matters changed. */
function signature(){
  const r=S.room,base=[r.status,S.members.map(m=>m.user_id+m.name).join()];
  if(r.status==='lobby')return JSON.stringify([base,r.rounds,r.start_view,S.filter,S.photos.map(p=>[p.id,p.enabled,p.taken_on,p.lat,p.lng,!!urlFor(p.path+'_t.jpg')])]);
  const done=r.round>=r.deck.length,g=guessesFor(r.round);
  return JSON.stringify([base,r.game_no,r.round,done,g.some(x=>x.user_id===S.uid),g.length>=S.members.length,done?S.guesses.length:0])}
function paint(force){
  if(!S.room)return;setHeader();
  const sig=signature();if(!force&&sig===S.sig)return;S.sig=sig;
  if(S.room.status==='lobby')renderLobby();else renderGame()}

/* ---------- lobby ---------- */
function renderLobby(){
  closeMaps();const r=S.room,ps=S.photos,ready=ps.filter(p=>playable(p)&&p.enabled),fix=ps.filter(p=>!playable(p));
  const list=S.filter==='mine'?ps.filter(p=>p.owner===S.uid):S.filter==='fix'?fix:ps;
  const partner=S.members.length<2;
  $('#root').innerHTML=`
  <div class="card"><div class="row">${S.members.map((m,i)=>`<span class="who"><span class="dot" style="background:${COL[i]}"></span>${esc(m.name)}${m.user_id===S.uid?' (you)':''}</span>`).join('')}</div>
  ${partner?`<p class="note">Waiting for your partner to join. Tap <b>Invite link</b> and send it to them.</p>`:''}</div>
  <div class="card"><div class="row sp"><h3>Photos</h3><button class="pri sm" id="add">Add photos</button></div>
  <p class="note"><b>${ready.length}</b> ready to play${fix.length?` · <b>${fix.length}</b> need a date or place`:''}${ps.length-ready.length-fix.length?` · ${ps.length-ready.length-fix.length} turned off`:''}. Tap the circle to include or leave out a photo. Tap a photo to fix its date or place.</p>
  <p class="note">On iPhone, to keep locations: tap Add photos, then <b>Options</b> in the picker, and turn on <b>Location</b>.</p>
  <div class="seg" role="tablist"><button data-f="all" class="${S.filter==='all'?'on':''}">All ${ps.length}</button><button data-f="mine" class="${S.filter==='mine'?'on':''}">Mine ${mine().length}</button><button data-f="fix" class="${S.filter==='fix'?'on':''}">Needs fixing ${fix.length}</button></div>
  <div class="row"><button class="sm" id="allm">Include all mine</button><button class="sm" id="nonem">Leave out all mine</button></div>
  <div class="grid">${list.map(tile).join('')||'<p class="note">Nothing here yet.</p>'}</div></div>
  <div class="card"><h3>Game settings</h3>
  <label>Rounds<select id="rd">${[5,10,15,20,30].map(n=>`<option value="${n}" ${r.rounds===n?'selected':''}>${n}</option>`).join('')}</select></label>
  <label>Where the map starts<select id="startview">${Object.entries(VIEWS).map(([k,v])=>`<option value="${k}" ${r.start_view===k?'selected':''}>${v.label}</option>`).join('')}</select></label>
  <p class="note">Each round you both guess the date and drop a pin. Closer guesses score more, up to 10,000 per round.</p>
  <button class="pri" id="go" style="width:100%" ${ready.length?'':'disabled'}>${ready.length?`Start game (${Math.min(r.rounds,ready.length)} round${Math.min(r.rounds,ready.length)>1?'s':''})`:'Add photos to start'}</button>
  ${ready.length&&ready.length<r.rounds?`<p class="note">Only ${ready.length} photos are ready, so the game will be ${ready.length} rounds.</p>`:''}</div>`;
  $('#add').onclick=()=>$('#picker').click();
  document.querySelectorAll('[data-f]').forEach(b=>b.onclick=()=>{S.filter=b.dataset.f;paint(true)});
  $('#allm').onclick=()=>bulk(true);$('#nonem').onclick=()=>bulk(false);
  $('#rd').onchange=e=>API.updateRoom(r.id,{rounds:+e.target.value}).then(refresh).catch(x=>toast(friendly(x)));
  $('#startview').onchange=e=>API.updateRoom(r.id,{start_view:e.target.value}).then(refresh).catch(x=>toast(friendly(x)));
  $('#go').onclick=startGame;
  document.querySelectorAll('.tile').forEach(t=>{const id=t.dataset.id;
    t.querySelector('.img').onclick=()=>openEditor(id);
    const c=t.querySelector('.chk');c.onclick=()=>toggle(id)})}

function tile(p){
  const ok=playable(p),on=ok&&p.enabled;
  const bad=!p.taken_on&&p.lat==null?'Needs date and place':!p.taken_on?'Needs a date':p.lat==null?'Needs a place':'';
  return`<div class="tile ${on?'':'off'}" data-id="${p.id}"><button class="img" aria-label="Edit photo"><img src="${esc(urlFor(p.path+'_t.jpg'))}" alt="" loading="lazy"></button>
  <span class="own" style="background:${colorOf(p.owner)}"></span>${bad?`<span class="bad">${bad}</span>`:''}
  <button class="chk ${on?'on':''}" ${ok?'':'disabled'} aria-label="${on?'Included':'Left out'}">${on?'✓':''}</button></div>`}

async function toggle(id){const p=S.photos.find(x=>x.id===id);if(!p)return;p.enabled=!p.enabled;paint(true);
  try{await API.updatePhoto(id,{enabled:p.enabled})}catch(e){toast(friendly(e));refresh()}}
async function bulk(v){const t=mine().filter(p=>p.enabled!==v&&(v?playable(p):true));
  if(!t.length)return;t.forEach(p=>p.enabled=v);paint(true);
  try{await Promise.all(t.map(p=>API.updatePhoto(p.id,{enabled:v})))}catch(e){toast(friendly(e));refresh()}}

async function startGame(){
  const r=S.room,pool=S.photos.filter(p=>playable(p)&&p.enabled);if(!pool.length)return;
  const deck=shuffle(pool).slice(0,Math.min(r.rounds,pool.length)).map(p=>p.id);
  $('#go').disabled=true;
  try{await API.updateRoom(r.id,{status:'playing',game_no:r.game_no+1,round:0,deck});S.draft=null;await refresh()}
  catch(e){toast(friendly(e));$('#go').disabled=false}}

/* ---------- photo editor (date / place / delete) ---------- */
function openEditor(id){
  const p=S.photos.find(x=>x.id===id);if(!p)return;
  const m=$('#modal');m.hidden=false;const own=p.owner===S.uid;let pt=p.lat!=null?{lat:p.lat,lng:p.lng}:null;
  m.innerHTML=`<div class="sheet"><img class="ph" src="${esc(urlFor(p.path+'_t.jpg'))}" alt="">
  <p class="note">Added by ${esc(nameOf(p.owner))}</p>
  <label>Date taken<input type="date" id="ed" value="${esc(p.taken_on||'')}" max="${todayKey()}"></label>
  <p class="note" id="en">${pt?'Tap the map to move the pin.':'No place saved. Tap the map where this was taken.'}</p>
  <div id="emap" class="mapbox" style="height:300px;min-height:0"></div>
  <div class="row"><button class="pri" id="sv">Save</button><button id="cn">Cancel</button>${own?'<button class="danger" id="dl">Delete photo</button>':''}</div></div>`;
  const v=pt?{c:[pt.lng,pt.lat],z:12}:view();
  mmap=newMap('emap',v.c,v.z);let mk=pt?pin(mmap,[pt.lng,pt.lat],'#e11d74'):null;
  mmap.on('click',e=>{pt={lat:+e.lngLat.lat.toFixed(5),lng:+e.lngLat.lng.toFixed(5)};if(mk)mk.setLngLat(e.lngLat);else mk=pin(mmap,e.lngLat,'#e11d74');$('#en').textContent='Place set. Press Save.'});
  const close=()=>{m.hidden=true;m.innerHTML='';if(mmap){mmap.remove();mmap=null}};
  $('#cn').onclick=close;
  $('#sv').onclick=async()=>{const patch={taken_on:$('#ed').value||null,lat:pt?pt.lat:null,lng:pt?pt.lng:null};
    try{await API.updatePhoto(id,patch);close();await refresh();paint(true)}catch(e){toast(friendly(e))}};
  if(own)$('#dl').onclick=async()=>{const b=$('#dl');if(!b.dataset.s){b.dataset.s=1;b.textContent='Tap again to delete';return}
    try{await API.deletePhoto(id);await API.removeFiles([p.path+'.jpg',p.path+'_t.jpg']);close();await refresh();paint(true)}catch(e){toast(friendly(e))}}}

/* ---------- adding photos ---------- */
$('#picker').onchange=e=>{const f=[...e.target.files];e.target.value='';addFiles(f)};

async function readMeta(f){
  let taken=null,lat=null,lng=null;
  try{const x=await exifr.parse(f,{tiff:true,exif:true,gps:true});
    if(x){const d=x.DateTimeOriginal||x.CreateDate;if(d instanceof Date&&!isNaN(d))taken=dkey(d);
      if(typeof x.latitude==='number'&&typeof x.longitude==='number'&&(Math.abs(x.latitude)>1e-4||Math.abs(x.longitude)>1e-4)){lat=+x.latitude.toFixed(5);lng=+x.longitude.toFixed(5)}}}catch(e){}
  if(!taken){const m=f.name.match(/(20\d\d)[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])/);if(m)taken=`${m[1]}-${m[2]}-${m[3]}`}
  if(taken&&taken>todayKey())taken=null;
  return{taken,lat,lng}}

function loadImg(f){return new Promise((res,rej)=>{const u=URL.createObjectURL(f),im=new Image();im.onload=()=>{URL.revokeObjectURL(u);res(im)};im.onerror=()=>{URL.revokeObjectURL(u);rej(new Error('Couldn’t open '+f.name))};im.src=u})}
const toBlob=(c,q)=>new Promise((res,rej)=>c.toBlob(b=>b?res(b):rej(new Error('Couldn’t resize photo')),'image/jpeg',q));
async function makeJpegs(f){
  const im=await loadImg(f),W=im.naturalWidth||im.width,H=im.naturalHeight||im.height,s=Math.min(1,1400/Math.max(W,H));
  const c=document.createElement('canvas');c.width=Math.max(1,Math.round(W*s));c.height=Math.max(1,Math.round(H*s));
  c.getContext('2d').drawImage(im,0,0,c.width,c.height);
  const full=await toBlob(c,.8);
  const ts=Math.min(1,360/Math.max(c.width,c.height)),t=document.createElement('canvas');t.width=Math.max(1,Math.round(c.width*ts));t.height=Math.max(1,Math.round(c.height*ts));
  t.getContext('2d').drawImage(c,0,0,t.width,t.height);
  const thumb=await toBlob(t,.75);c.width=c.height=t.width=t.height=0;return{full,thumb}}

async function addFiles(files){
  if(!files.length||!S.room)return;if(uploading){toast('Still adding the last batch.',{ms:3000});return}
  uploading=true;const q=files.slice();let done=0,ok=0,dup=0,bad=0,noLoc=0,noDate=0,firstErr='';
  const total=files.length;toast(`Adding photos… 0 of ${total}`,{keep:true});
  const worker=async()=>{while(q.length){const f=q.shift();
    try{const sig=f.name+'|'+f.size+'|'+f.lastModified;
      if(S.photos.some(p=>p.sig===sig&&p.owner===S.uid)){dup++}
      else{const meta=await readMeta(f),{full,thumb}=await makeJpegs(f),id=uuid(),base=S.room.id+'/'+id;
        await API.uploadFile(base+'.jpg',full);await API.uploadFile(base+'_t.jpg',thumb);
        try{await API.addPhoto({id,room_id:S.room.id,path:base,taken_on:meta.taken,lat:meta.lat,lng:meta.lng,sig})}
        catch(e){await API.removeFiles([base+'.jpg',base+'_t.jpg']);throw e}
        ok++;if(meta.lat==null)noLoc++;if(!meta.taken)noDate++}
    }catch(e){bad++;if(!firstErr)firstErr=friendly(e)}
    done++;toast(`Adding photos… ${done} of ${total}`,{keep:true})}};
  await Promise.all([worker(),worker()]);uploading=false;
  await refresh();paint(true);
  let msg=`Added ${ok} photo${ok===1?'':'s'}.`;
  if(dup)msg+=` Skipped ${dup} you already added.`;
  if(noLoc&&ok&&noLoc===ok)msg+=' None had a location. On iPhone, tap Add photos, then Options, and turn on Location.';
  else if(noLoc)msg+=` ${noLoc} have no place (tap them in “Needs fixing”).`;
  if(noDate)msg+=` ${noDate} have no date.`;
  if(bad)msg+=` ${bad} failed: ${firstErr}`;
  toast(msg)}

/* ---------- maps ---------- */
function newMap(el,c,z){const m=new maplibregl.Map({container:el,style:STYLE,center:c,zoom:z,maxZoom:19});
  m.addControl(new maplibregl.NavigationControl({showCompass:false}),'top-right');
  m.addControl(new maplibregl.ScaleControl({unit:'imperial'}),'bottom-left');return m}
const pin=(m,ll,color)=>new maplibregl.Marker({color}).setLngLat(ll).addTo(m);
function closeMaps(){if(gmap){gmap.remove();gmap=null}if(mmap){mmap.remove();mmap=null}}

/* ---------- game ---------- */
const guessesFor=round=>S.guesses.filter(g=>g.game_no===S.room.game_no&&g.round===round);
function scoreGuess(photo,g){
  const k=view().k,out={date:0,loc:0,off:null,km:null};
  if(g.guess_date){out.off=daysOff(g.guess_date,photo.taken_on);out.date=sc(out.off,200)}
  if(g.lat!=null){out.km=km(photo,g);out.loc=sc(out.km,k)}
  out.total=out.date+out.loc;return out}
function totals(upTo){ // revealed rounds only
  const t={};S.members.forEach(m=>t[m.user_id]=0);
  for(let i=0;i<upTo;i++){const ph=S.photos.find(p=>p.id===S.room.deck[i]);if(!ph)continue;
    guessesFor(i).forEach(g=>{if(t[g.user_id]!=null)t[g.user_id]+=scoreGuess(ph,g).total})}
  return t}
function scoreboard(upTo){const t=totals(upTo);
  return`<div class="score">${S.members.map((m,i)=>`<div class="${m.user_id===S.uid?'me':''}" style="--c:${COL[i]}">${esc(m.name)}<b>${(t[m.user_id]||0).toLocaleString()}</b></div>`).join('')}</div>`}
const polaroid=url=>`<div class="pol"><img id="pimg" src="${esc(url)}" alt="Photo to guess"></div>`;

function renderGame(){
  closeMaps();untoast();const r=S.room;
  if(r.round>=r.deck.length)return renderFinal();
  const ph=S.photos.find(p=>p.id===r.deck[r.round]);
  if(!ph){$('#root').innerHTML=`${scoreboard(r.round)}<div class="card"><p>This photo was removed.</p><button class="pri" id="nx">Skip to next round</button></div>`;$('#nx').onclick=()=>nextRound();return}
  const gs=guessesFor(r.round),mineG=gs.find(g=>g.user_id===S.uid),all=gs.length>=S.members.length;
  if(all)return renderReveal(ph,gs);
  if(mineG)return renderWaiting(ph);
  renderGuess(ph)}

function lightbox(){const i=$('#pimg');if(!i)return;i.onclick=()=>{const l=$('#lightbox');l.hidden=false;l.innerHTML=`<img src="${esc(i.src)}" alt="">`;l.onclick=()=>{l.hidden=true;l.innerHTML=''}}}

function renderGuess(ph){
  const r=S.room,v=view();
  if(!S.draft||S.draft.game!==r.game_no||S.draft.round!==r.round)S.draft={game:r.game_no,round:r.round,date:'',pt:null};
  const d=S.draft;
  $('#root').innerHTML=`${scoreboard(r.round)}${polaroid(urlFor(ph.path+'.jpg'))}
  <h2>Round ${r.round+1} of ${r.deck.length}</h2>
  <label>When was this taken?<input type="date" id="dt" max="${todayKey()}" value="${esc(d.date)}"></label>
  <p class="note">Where was this? Drag and zoom the map, then tap to drop your pin.</p>
  <div id="gmap" class="mapbox"></div><p id="merr" class="err note" hidden>The map couldn’t load. Check your connection and reload.</p>
  <button class="pri" id="sub" style="width:100%" disabled>Lock in guess</button>`;
  lightbox();
  const upd=()=>{$('#sub').disabled=!(d.date&&d.pt)};
  $('#dt').oninput=e=>{d.date=e.target.value;upd()};
  gmap=newMap('gmap',d.pt?[d.pt.lng,d.pt.lat]:v.c,d.pt?Math.max(v.z,8):v.z);let mk=d.pt?pin(gmap,[d.pt.lng,d.pt.lat],colorOf(S.uid)):null;
  gmap.on('error',e=>{if(e&&e.error&&/fetch|network|Failed/i.test(e.error.message||''))$('#merr').hidden=false});
  gmap.on('click',e=>{d.pt={lat:e.lngLat.lat,lng:e.lngLat.lng};if(mk)mk.setLngLat(e.lngLat);else mk=pin(gmap,e.lngLat,colorOf(S.uid));upd()});
  upd();
  $('#sub').onclick=async()=>{$('#sub').disabled=true;
    try{await API.addGuess({room_id:r.id,game_no:r.game_no,round:r.round,user_id:S.uid,guess_date:d.date,lat:+d.pt.lat.toFixed(6),lng:+d.pt.lng.toFixed(6)});S.draft=null;await refresh();paint(true)}
    catch(e){toast(friendly(e));$('#sub').disabled=false}}}

function renderWaiting(ph){
  const r=S.room,waiting=S.members.filter(m=>!guessesFor(r.round).some(g=>g.user_id===m.user_id));
  $('#root').innerHTML=`${scoreboard(r.round)}${polaroid(urlFor(ph.path+'.jpg'))}
  <div class="card"><h2>Locked in</h2><p>Waiting for ${esc(waiting.map(m=>m.name).join(', ')||'your partner')} to guess…</p>
  ${S.members.length<2?'<p class="note">Your partner hasn’t joined yet. Send them the invite link.</p>':''}</div>`;lightbox()}

function renderReveal(ph,gs){
  const r=S.room,k=view().k;
  const rs=S.members.map(m=>{const g=gs.find(x=>x.user_id===m.user_id);return g?{m,g,s:scoreGuess(ph,g)}:null}).filter(Boolean);
  const last=r.round+1>=r.deck.length;
  $('#root').innerHTML=`${scoreboard(r.round+1)}${polaroid(urlFor(ph.path+'.jpg'))}
  <p class="ans">${esc(fmtDate(ph.taken_on))}</p><div id="gmap" class="mapbox"></div>
  <p class="note"><span class="who"><span class="dot" style="background:#12a15b"></span>Real spot</span>${rs.map(x=>`<span class="who"><span class="dot" style="background:${colorOf(x.m.user_id)}"></span>${esc(x.m.name)}</span>`).join('')}</p>
  <div class="res">${rs.map(x=>`<div class="card" style="border-left-color:${colorOf(x.m.user_id)}"><b>${esc(x.m.name)}: ${x.s.total.toLocaleString()} points</b><br>${mi(x.s.km)} miles away · ${x.s.loc.toLocaleString()}<br>Off by ${human(x.s.off)} · ${x.s.date.toLocaleString()}</div>`).join('')}</div>
  <button class="pri" id="nx" style="width:100%">${last?'See final score':'Next round'}</button>`;
  lightbox();
  const t=[ph.lng,ph.lat];gmap=newMap('gmap',t,11);pin(gmap,t,'#12a15b');
  rs.forEach(x=>pin(gmap,[x.g.lng,x.g.lat],colorOf(x.m.user_id)));
  gmap.on('load',()=>{gmap.addSource('ln',{type:'geojson',data:{type:'FeatureCollection',features:rs.map(x=>({type:'Feature',properties:{c:colorOf(x.m.user_id)},geometry:{type:'LineString',coordinates:[[x.g.lng,x.g.lat],t]}}))}});
    gmap.addLayer({id:'ln',type:'line',source:'ln',paint:{'line-color':['get','c'],'line-width':3,'line-dasharray':[2,2]}})});
  gmap.fitBounds(rs.reduce((b,x)=>b.extend([x.g.lng,x.g.lat]),new maplibregl.LngLatBounds(t,t)),{padding:70,maxZoom:15,duration:0});
  $('#nx').onclick=()=>nextRound()}

async function nextRound(){const r=S.room;$('#nx')&&($('#nx').disabled=true);
  try{await API.updateRoom(r.id,{round:r.round+1},r.round);await refresh();paint(true)}catch(e){toast(friendly(e));$('#nx')&&($('#nx').disabled=false)}}

function renderFinal(){
  const r=S.room,t=totals(r.deck.length),arr=S.members.map((m,i)=>({m,i,s:t[m.user_id]||0})).sort((a,b)=>b.s-a.s);
  const tie=arr.length>1&&arr[0].s===arr[1].s;
  $('#root').innerHTML=`<div class="card"><h2>${tie?'It’s a tie':esc(arr[0].m.name)+' wins'}</h2>
  <div class="res">${arr.map(x=>`<div class="card" style="border-left-color:${COL[x.i]}"><b>${esc(x.m.name)}</b>: ${x.s.toLocaleString()} points</div>`).join('')}</div>
  <div class="row"><button class="pri" id="again">Play again</button><button id="lobby">Back to photos</button></div></div>`;
  $('#again').onclick=async()=>{const pool=S.photos.filter(p=>playable(p)&&p.enabled);const deck=shuffle(pool).slice(0,Math.min(r.rounds,pool.length)).map(p=>p.id);
    try{await API.updateRoom(r.id,{status:'playing',game_no:r.game_no+1,round:0,deck});S.draft=null;await refresh();paint(true)}catch(e){toast(friendly(e))}};
  $('#lobby').onclick=async()=>{try{await API.updateRoom(r.id,{status:'lobby'});await refresh();paint(true)}catch(e){toast(friendly(e))}}}

/* ---------- start ---------- */
(async function boot(){
  if(!API.configured){$('#root').innerHTML='<div class="card"><h2>Almost there</h2><p>Open <b>config.js</b> and paste in your Supabase URL and key. The deploy guide walks through it.</p></div>';return}
  try{S.uid=await API.init()}catch(e){renderError(e);return}
  window.addEventListener('hashchange',route);route()})();
