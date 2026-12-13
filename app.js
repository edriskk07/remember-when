/* Remember When: photo guessing game for up to 6 players. */
const $=s=>document.querySelector(s);
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const STYLE='https://tiles.openfreemap.org/styles/liberty';
const COL=['#e11d74','#2b7bff','#e8a300','#0ca678','#7048e8','#15aabf'];
const TRUTH='#111827',MAXP=6;
const roundMs=()=>window.RW_ROUND_MS||((S.room&&S.room.round_secs)||60)*1000;
const fmtSecs=n=>n<60?n+' seconds':(n%60?Math.floor(n/60)+' min '+n%60+' sec':(n/60)+' minute'+(n===60?'':'s'));
const VIEWS={ne:{c:[-75.6,39.9],z:6.2,k:250,label:'Northeast US'},us:{c:[-98.5,39.5],z:3.3,k:800,label:'Whole USA'},world:{c:[0,20],z:1.3,k:2500,label:'Whole world'}};
const S={uid:null,room:null,members:[],pending:[],photos:[],guesses:[],urls:{},filter:'all',draft:null,sig:'',unsub:null,poll:null,clock:null,pend:null,offset:0,revealKey:'',revealAt:0};
const T={iv:null,sent:false,lastClose:0};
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
const ord=n=>{const s=['th','st','nd','rd'],v=n%100;return n+(s[(v-20)%10]||s[v]||s[0])};
const playable=p=>!!(p.taken_on&&p.lat!=null&&p.lng!=null);
const isHost=()=>!!S.room&&S.room.created_by===S.uid;
const memberIdx=uid=>S.members.findIndex(m=>m.user_id===uid);
const colorOf=uid=>COL[memberIdx(uid)]||'#888';
const nameOf=uid=>(S.members.find(m=>m.user_id===uid)||{}).name||'Player';
const hostName=()=>nameOf(S.room.created_by);
const view=()=>VIEWS[S.room&&S.room.start_view]||VIEWS.ne;
const roomLink=()=>location.origin+location.pathname+'#/r/'+S.room.code;
const mine=()=>S.photos.filter(p=>p.owner===S.uid);
const players=()=>(S.room.players||[]).map(id=>S.members.find(m=>m.user_id===id)).filter(Boolean);
const readyPhotos=()=>S.photos.filter(p=>playable(p)&&p.enabled);
const serverNow=()=>Date.now()+S.offset;
const deadline=()=>Date.parse(S.room.round_started_at)+roundMs();

function toast(msg,opts={}){const t=$('#toast');t.hidden=false;t.innerHTML=`<span>${esc(msg)}</span>${opts.keep?'':'<button id="tx">OK</button>'}`;if(!opts.keep){$('#tx').onclick=()=>{t.hidden=true}}
  clearTimeout(toast.t);const ms=opts.keep?0:(opts.ms||9000);if(ms)toast.t=setTimeout(()=>{t.hidden=true},ms)}
const untoast=()=>{$('#toast').hidden=true};

function friendly(e){const m=(e&&e.message)||String(e);
  if(/room_full/.test(m))return'That game is full (6 players is the maximum).';
  if(/room_not_found/.test(m))return'No game found with that code.';
  if(/round_secs|set_settings|schema cache/i.test(m))return'The database needs the v3 update. In Supabase, run supabase/update-v3.sql in the SQL Editor.';
  if(/host_only/.test(m))return'Only the host can do that.';
  if(/not_player/.test(m))return'You joined after this game started. You’ll be in the next one.';
  if(/name_required/.test(m))return'Enter your name first.';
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
  if(r.status==='playing'){
    if(r.round>=r.deck.length)return r.deck.map(id=>S.photos.find(x=>x.id===id)).filter(Boolean).map(p=>p.path+'_t.jpg');
    const out=[];for(const i of[r.deck[r.round],r.deck[r.round+1]]){const p=S.photos.find(x=>x.id===i);if(p)out.push(p.path+'.jpg')}return out}
  return S.photos.map(p=>p.path+'_t.jpg')}

/* ---------- data loading ---------- */
let inflight=null,rerun=false;
async function loadOnce(){
  const d=await API.load(S.room.id);
  S.room=d.room;S.photos=d.photos;S.guesses=d.guesses;
  S.members=d.members.filter(m=>m.status==='approved');S.pending=d.members.filter(m=>m.status==='pending');
  await ensureUrls(neededPaths());paint(false)}
/* If a refresh is already running, ask for one more pass and wait for it, so callers always see fresh data. */
function refresh(){
  if(!S.room)return Promise.resolve();
  if(inflight){rerun=true;return inflight}
  inflight=(async()=>{try{do{rerun=false;try{await loadOnce()}catch(e){console.warn(e)}}while(rerun)}finally{inflight=null}})();
  return inflight}
async function syncClock(){try{const t0=Date.now(),s=await API.serverNow(),t1=Date.now();S.offset=s-(t0+t1)/2}catch(e){}}

function startLive(){
  stopLive();
  S.unsub=API.subscribe(S.room.id,()=>refresh());
  S.poll=setInterval(()=>{if(!document.hidden)refresh()},4000);
  S.clock=setInterval(syncClock,60000)}
function stopLive(){if(S.unsub){S.unsub();S.unsub=null}clearInterval(S.poll);clearInterval(S.clock);clearInterval(S.pend);S.poll=S.clock=S.pend=null}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});
window.addEventListener('online',()=>refresh());
window.addEventListener('pageshow',()=>refresh());

/* ---------- routing ---------- */
function recent(){try{return JSON.parse(lsGet('rw_recent')||'[]')}catch(e){return[]}}
function remember(code){const r=recent().filter(x=>x.code!==code);r.unshift({code,at:Date.now()});lsSet('rw_recent',JSON.stringify(r.slice(0,3)))}
function forget(code){lsSet('rw_recent',JSON.stringify(recent().filter(x=>x.code!==code)))}

async function route(){
  stopLive();clearTimer();closeMaps();S.room=null;S.members=[];S.pending=[];S.photos=[];S.guesses=[];S.sig='';S.draft=null;
  setHeader();renderReqs();
  const m=location.hash.match(/^#\/r\/([a-z0-9]+)/i);
  if(!m){renderHome();return}
  const code=m[1].toLowerCase();
  try{
    const r=await API.roomByCode(code);
    if(r){S.room=r;remember(code);$('#root').innerHTML='<p class="note">Loading…</p>';await syncClock();await refresh();startLive();return}
    const ms=await API.membership(code);
    if(ms.status==='pending')renderPending(code);
    else if(ms.status==='declined')renderDeclined();
    else if(ms.status==='approved'){setTimeout(route,600)}
    else renderJoin(code)
  }catch(e){renderError(e)}}

function renderError(e){$('#root').innerHTML=`<div class="card"><h2>Something went wrong</h2><p class="err">${esc(friendly(e))}</p><button class="pri" id="rt">Try again</button></div>`;$('#rt').onclick=()=>route()}

/* ---------- screens before you are in a game ---------- */
function setHeader(){const h=$('#hdr');
  if(!S.room){h.innerHTML='';return}
  h.innerHTML=`<button class="sm" id="shr">Invite link</button>`;
  $('#shr').onclick=shareLink}

async function shareLink(){
  const url=roomLink();
  try{if(navigator.share){await navigator.share({title:'Remember When',text:'Join my photo guessing game:',url});return}}catch(e){if(e&&e.name==='AbortError')return}
  try{await navigator.clipboard.writeText(url);toast('Link copied. Send it to your friends.',{ms:4000})}catch(e){prompt('Copy this link:',url)}}

function renderHome(){
  const nm=lsGet('rw_name')||'';const rec=recent();
  $('#root').innerHTML=`<div class="card"><h2>Photo guessing for friends</h2>
  <p class="note">Everyone adds photos from their camera roll. Then you all guess when and where each one was taken, on your own phones, at the same time. Up to 6 players, and you approve who joins.</p>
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

function renderJoin(code){
  const nm=lsGet('rw_name')||'';
  $('#root').innerHTML=`<div class="card"><h2>You’re invited</h2><p class="note">Enter your name. The host will get a request and has to approve you before you can see anything.</p>
  <label>Your name<input id="nm" value="${esc(nm)}" placeholder="Your name" maxlength="30" autocomplete="given-name"></label>
  <button class="pri" id="jn" style="width:100%">Ask to join</button><p id="e" class="err note"></p></div>`;
  $('#jn').onclick=async()=>{const n=$('#nm').value.trim();if(!n){$('#e').textContent='Enter your name first.';return}
    lsSet('rw_name',n);$('#jn').disabled=true;
    try{await API.joinRoom(code,n);await route()}catch(e){$('#e').textContent=friendly(e);$('#jn').disabled=false}}}

function renderPending(code){
  $('#root').innerHTML=`<div class="card"><h2>Waiting for the host…</h2><p>Your request was sent. This page will open the game as soon as the host approves you. You can leave it open.</p></div>`;
  clearInterval(S.pend);
  S.pend=setInterval(async()=>{try{const m=await API.membership(code);
    if(m.status==='approved'){clearInterval(S.pend);route()}else if(m.status==='declined'){clearInterval(S.pend);renderDeclined()}}catch(e){}},3000)}

function renderDeclined(){$('#root').innerHTML=`<div class="card"><h2>Request declined</h2><p>The host didn’t accept your request to join this game.</p><a href="#/"><button>Back to start</button></a></div>`}

/* host: join requests (stays visible on every screen) */
function renderReqs(){
  const el=$('#reqs');
  if(!S.room||!isHost()||!S.pending.length){el.hidden=true;el.innerHTML='';el.dataset.sig='';return}
  const full=S.members.length>=MAXP,sig=S.pending.map(p=>p.user_id+p.name).join()+full;
  if(el.dataset.sig===sig)return;el.dataset.sig=sig;el.hidden=false;
  el.innerHTML=`<div class="card"><details open><summary><b>${S.pending.length} join request${S.pending.length>1?'s':''}</b></summary>
  ${full?'<p class="note">The game is full (6 players). Decline a request, or start without them.</p>':''}
  ${S.pending.map(p=>`<div class="row sp"><span>${esc(p.name)}</span><span class="row" style="margin:0"><button class="pri sm" data-acc="${p.user_id}" ${full?'disabled':''}>Accept</button><button class="sm" data-dec="${p.user_id}">Decline</button></span></div>`).join('')}</details></div>`;
  el.querySelectorAll('[data-acc]').forEach(b=>b.onclick=()=>decide(b.dataset.acc,true));
  el.querySelectorAll('[data-dec]').forEach(b=>b.onclick=()=>decide(b.dataset.dec,false))}
async function decide(uid,ok){try{await API.decide(S.room.id,uid,ok);await refresh();renderReqs()}catch(e){toast(friendly(e));refresh()}}

/* Decide what to draw, and only redraw when something that matters changed. */
function guessesFor(round){return S.guesses.filter(g=>g.game_no===S.room.game_no&&g.round===round)}
function signature(){
  const r=S.room,base=[r.status,S.members.map(m=>m.user_id+m.name).join()];
  if(r.status==='lobby')return JSON.stringify([base,r.rounds,r.round_secs,r.start_view,r.used.length,S.filter,S.photos.map(p=>[p.id,p.enabled,p.taken_on,p.lat,p.lng,!!urlFor(p.path+'_t.jpg')])]);
  const done=r.round>=r.deck.length,g=guessesFor(r.round),pl=r.players||[];
  return JSON.stringify([base,r.game_no,r.round,r.round_started_at,done,g.some(x=>x.user_id===S.uid),g.length>=pl.length,done?S.guesses.length:0])}
function paint(force){
  if(!S.room)return;setHeader();renderReqs();
  const sig=signature();if(!force&&sig===S.sig)return;S.sig=sig;
  if(S.room.status==='lobby')renderLobby();else renderGame()}

/* ---------- lobby ---------- */
function renderLobby(){
  closeMaps();clearTimer();const r=S.room,ps=S.photos,ready=readyPhotos(),host=isHost();
  const fix=ps.filter(p=>!playable(p)&&p.owner===S.uid),fresh=ready.filter(p=>!r.used.includes(p.id)),replay=ready.length>0&&fresh.length===0;
  const pool=replay?ready:fresh,n=Math.min(r.rounds,pool.length);
  const list=S.filter==='mine'?ps.filter(p=>p.owner===S.uid):S.filter==='fix'?fix:ps;
  $('#root').innerHTML=`
  <div class="card"><div class="row sp"><h3>Players ${S.members.length} of ${MAXP}</h3></div>
  <div class="row">${S.members.map((m,i)=>`<span class="who"><span class="dot" style="background:${COL[i]}"></span>${esc(m.name)}${m.user_id===S.uid?' (you)':''}${m.user_id===r.created_by?' · host':''}</span>`).join('')}</div>
  ${S.members.length<2?`<p class="note">Tap <b>Invite link</b> and send it to your friends. You’ll approve each person who asks to join.</p>`:''}</div>
  <div class="card"><div class="row sp"><h3>Photos</h3><button class="pri sm" id="add">Add photos</button></div>
  <p class="note"><b>${ready.length}</b> ready to play${fix.length?` · <b>${fix.length}</b> of yours need a date or place`:''}. Tap the circle to include or leave out one of your photos. Tap a photo of yours to fix its date or place.</p>
  <p class="note">On iPhone, to keep locations: tap Add photos, then <b>Options</b> in the picker, and turn on <b>Location</b>.</p>
  <div class="seg"><button data-f="all" class="${S.filter==='all'?'on':''}">All ${ps.length}</button><button data-f="mine" class="${S.filter==='mine'?'on':''}">Mine ${mine().length}</button><button data-f="fix" class="${S.filter==='fix'?'on':''}">Needs fixing ${fix.length}</button></div>
  <div class="row"><button class="sm" id="allm">Include all mine</button><button class="sm" id="nonem">Leave out all mine</button></div>
  <div class="grid">${list.map(tile).join('')||'<p class="note">Nothing here yet.</p>'}</div></div>
  <div class="card"><h3>Game settings</h3>
  ${host?`<label>Rounds<input type="number" id="rd" min="1" max="100" step="1" inputmode="numeric" value="${r.rounds}"></label>
  <label>Time per round<select id="rs">${Array.from({length:11},(_,k)=>30+15*k).map(x=>`<option value="${x}" ${(r.round_secs||60)===x?'selected':''}>${fmtSecs(x)}</option>`).join('')}</select></label>
  <label>Where the map starts<select id="startview">${Object.entries(VIEWS).map(([k,v])=>`<option value="${k}" ${r.start_view===k?'selected':''}>${v.label}</option>`).join('')}</select></label>`
  :`<p class="note">${r.rounds} round${r.rounds===1?'':'s'} · ${fmtSecs(r.round_secs||60)} each · map starts at ${esc(view().label)}. The host can change these.</p>`}
  <p class="note">Each round you get ${fmtSecs(r.round_secs||60)} to guess the date and drop a pin. Anyone who runs out of time scores 0 for that round. Up to 10,000 points per round.</p>
  ${ready.length?`<p class="note">${fresh.length} photo${fresh.length===1?'':'s'} not played yet.${replay?' You’ve played every photo, so the next game starts over with all of them.':''}${!replay&&fresh.length<r.rounds?` Only ${fresh.length} are fresh, so this game will be ${fresh.length} round${fresh.length===1?'':'s'}.`:''}</p>`:''}
  ${host?`<button class="pri" id="go" style="width:100%" ${ready.length?'':'disabled'}>${ready.length?(replay?`Replay all photos (${n} rounds)`:`Start game (${n} round${n===1?'':'s'})`):'Add photos to start'}</button>`
  :`<p class="note"><b>Waiting for ${esc(hostName())} to start the game.</b></p>`}</div>
  ${host?`<p class="note" style="text-align:center"><button class="sm danger" id="del">Delete this game and its photos</button></p>`:''}`;
  $('#add').onclick=()=>$('#picker').click();
  document.querySelectorAll('[data-f]').forEach(b=>b.onclick=()=>{S.filter=b.dataset.f;paint(true)});
  $('#allm').onclick=()=>bulk(true);$('#nonem').onclick=()=>bulk(false);
  if(host){const set=()=>{let n=Math.round(+$('#rd').value);if(!(n>=1))n=1;if(n>100)n=100;$('#rd').value=n;
      return API.setSettings(r.id,n,$('#startview').value,+$('#rs').value).then(refresh).catch(x=>toast(friendly(x)))};
    $('#rd').onchange=set;$('#rs').onchange=set;$('#startview').onchange=set;$('#go').onclick=()=>startGame(replay);$('#del').onclick=deleteGame}
  document.querySelectorAll('.tile.own').forEach(t=>{const id=t.dataset.id;
    t.querySelector('.img').onclick=()=>openEditor(id);t.querySelector('.chk').onclick=()=>toggle(id)})}

function tile(p){
  const ok=playable(p),on=ok&&p.enabled,own=p.owner===S.uid;
  const bad=own&&!ok?(!p.taken_on&&p.lat==null?'Needs date and place':!p.taken_on?'Needs a date':'Needs a place'):'';
  const dot=`<span class="own-dot" style="position:absolute;right:6px;top:6px;width:12px;height:12px;border-radius:50%;border:2px solid #fff;background:${colorOf(p.owner)}"></span>`;
  return`<div class="tile ${own?'own':''} ${on?'':'off'}" data-id="${p.id}">
  ${own?`<button class="img" aria-label="Edit photo"><img src="${esc(urlFor(p.path+'_t.jpg'))}" alt="" loading="lazy"></button>`:`<div class="img"><img src="${esc(urlFor(p.path+'_t.jpg'))}" alt="" loading="lazy"></div>`}
  ${dot}${bad?`<span class="bad">${bad}</span>`:''}
  ${own?`<button class="chk ${on?'on':''}" ${ok?'':'disabled'} aria-label="${on?'Included':'Left out'}">${on?'✓':''}</button>`:`<span class="chk ${on?'on':''}">${on?'✓':''}</span>`}</div>`}

async function toggle(id){const p=S.photos.find(x=>x.id===id);if(!p)return;p.enabled=!p.enabled;paint(true);
  try{await API.updatePhoto(id,{enabled:p.enabled})}catch(e){toast(friendly(e));refresh()}}
async function bulk(v){const t=mine().filter(p=>p.enabled!==v&&(v?playable(p):true));
  if(!t.length)return;t.forEach(p=>p.enabled=v);paint(true);
  try{await Promise.all(t.map(p=>API.updatePhoto(p.id,{enabled:v})))}catch(e){toast(friendly(e));refresh()}}

async function startGame(replay){
  const r=S.room,ready=readyPhotos(),fresh=ready.filter(p=>!r.used.includes(p.id)),reset=replay||fresh.length===0,pool=reset?ready:fresh;
  if(!pool.length)return;
  const deck=shuffle(pool).slice(0,Math.min(r.rounds,pool.length)).map(p=>p.id);
  const b=$('#go')||$('#again');if(b)b.disabled=true;
  try{await API.startGame(r.id,deck,reset);S.draft=null;await refresh();paint(true)}
  catch(e){toast(friendly(e));if(b)b.disabled=false}}

async function deleteGame(){const b=$('#del');if(!b.dataset.s){b.dataset.s=1;b.textContent='Tap again to delete everything';return}
  try{const paths=S.photos.flatMap(p=>[p.path+'.jpg',p.path+'_t.jpg']);await API.removeFiles(paths);const code=S.room.code;await API.deleteRoom(S.room.id);forget(code);location.hash='#/'}
  catch(e){toast(friendly(e))}}

/* ---------- date field: type MM/DD/YYYY or pick from a calendar ---------- */
const isoToUs=s=>{const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s||'');return m?`${m[2]}/${m[3]}/${m[1]}`:''};
function usToIso(s){const m=/^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);if(!m)return'';
  const mo=+m[1],d=+m[2],y=+m[3];if(y<1900||mo<1||mo>12||d<1)return'';
  const dt=new Date(y,mo-1,d);if(dt.getFullYear()!==y||dt.getMonth()!==mo-1||dt.getDate()!==d)return'';
  const iso=`${m[3]}-${m[1]}-${m[2]}`;return iso>todayKey()?'':iso}
function dateField(id,label,iso){
  return`<div class="fld"><span class="fl">${label}</span><div class="df"><input type="text" id="${id}" inputmode="numeric" placeholder="MM/DD/YYYY" maxlength="10" autocomplete="off" aria-label="${label}" value="${esc(isoToUs(iso))}"><span class="calw"><span aria-hidden="true">📅</span><input type="date" id="${id}p" class="calp" aria-label="Pick from a calendar" min="1900-01-01" max="${todayKey()}" value="${esc(iso||'')}"></span></div><p class="note err" id="${id}e" hidden>Enter a real date like 06/14/2025 (not in the future).</p></div>`}
/* onChange gets an ISO date (YYYY-MM-DD) when the date is complete and valid, otherwise '' */
function bindDate(id,onChange){
  const t=$('#'+id),p=$('#'+id+'p'),e=$('#'+id+'e');
  let prev=t.value;
  t.oninput=()=>{let v=t.value.replace(/[^0-9\/]/g,'').slice(0,10);
    if(v.length>prev.length){ // only reshape while adding digits at the end; deleting never rewrites
      const dg=v.replace(/\D/g,'').slice(0,8);
      v=dg.length>4?dg.slice(0,2)+'/'+dg.slice(2,4)+'/'+dg.slice(4):dg.length>2?dg.slice(0,2)+'/'+dg.slice(2):dg;
      if(dg.length===2||dg.length===4)v+='/'}
    t.value=prev=v;const iso=v.length===10?usToIso(v):'',bad=v.length===10&&!iso;
    e.hidden=!bad;t.setAttribute('aria-invalid',String(bad));if(iso)p.value=iso;onChange(iso)};
  p.onchange=()=>{t.value=prev=isoToUs(p.value);e.hidden=true;t.setAttribute('aria-invalid','false');onChange(p.value)};
  p.onclick=()=>{try{if(p.showPicker)p.showPicker()}catch(x){}}}

/* ---------- photo editor (your own photos: date / place / delete) ---------- */
function openEditor(id){
  const p=S.photos.find(x=>x.id===id);if(!p||p.owner!==S.uid)return;
  const m=$('#modal');m.hidden=false;let pt=p.lat!=null?{lat:p.lat,lng:p.lng}:null,dateIso=p.taken_on||'';
  m.innerHTML=`<div class="sheet"><img class="ph" src="${esc(urlFor(p.path+'_t.jpg'))}" alt="">
  ${dateField('ed','Date taken',p.taken_on||'')}
  <p class="note" id="en">${pt?'Tap the map to move the pin.':'No place saved. Tap the map where this was taken.'}</p>
  <div id="emap" class="mapbox" style="height:300px;min-height:0"></div>
  <div class="row"><button class="pri" id="sv">Save</button><button id="cn">Cancel</button><button class="danger" id="dl">Delete photo</button></div></div>`;
  bindDate('ed',v=>{dateIso=v});
  const v=pt?{c:[pt.lng,pt.lat],z:12}:view();
  mmap=newMap('emap',v.c,v.z);let mk=pt?pin(mmap,[pt.lng,pt.lat],COL[0]):null;
  mmap.on('click',e=>{pt={lat:+e.lngLat.lat.toFixed(5),lng:+e.lngLat.lng.toFixed(5)};if(mk)mk.setLngLat(e.lngLat);else mk=pin(mmap,e.lngLat,COL[0]);$('#en').textContent='Place set. Press Save.'});
  const close=()=>{m.hidden=true;m.innerHTML='';if(mmap){mmap.remove();mmap=null}};
  $('#cn').onclick=close;
  $('#sv').onclick=async()=>{if($('#ed').value&&!dateIso){toast('Fix the date first, or clear it.');return}
    const patch={taken_on:dateIso||null,lat:pt?pt.lat:null,lng:pt?pt.lng:null};
    try{await API.updatePhoto(id,patch);close();await refresh();paint(true)}catch(e){toast(friendly(e))}};
  $('#dl').onclick=async()=>{const b=$('#dl');if(!b.dataset.s){b.dataset.s=1;b.textContent='Tap again to delete';return}
    try{await API.deletePhoto(id);await API.removeFiles([p.path+'.jpg',p.path+'_t.jpg']);close();await refresh();paint(true)}catch(e){toast(friendly(e))}}}

/* ---------- adding photos ---------- */
$('#picker').onchange=e=>{const f=[...e.target.files];e.target.value='';addFiles(f)};

async function readMeta(f){
  let taken=null,lat=null,lng=null;
  try{const x=await exifr.parse(f,{tiff:true,exif:true,gps:true});
    if(x){const d=x.DateTimeOriginal||x.CreateDate;if(d instanceof Date&&!isNaN(d))taken=dkey(d);
      if(typeof x.latitude==='number'&&typeof x.longitude==='number'&&(Math.abs(x.latitude)>1e-4||Math.abs(x.longitude)>1e-4)){lat=+x.latitude.toFixed(5);lng=+x.longitude.toFixed(5)}}}catch(e){}
  if(isHeic(f)&&(!taken||lat==null)){try{
    const u=new Uint8Array(await f.arrayBuffer());
    for(let i=0;i<u.length-12;i++){
      if(u[i]===69&&u[i+1]===120&&u[i+2]===105&&u[i+3]===102&&u[i+4]===0&&u[i+5]===0&&((u[i+6]===77&&u[i+7]===77)||(u[i+6]===73&&u[i+7]===73))){
        const x=await exifr.parse(u.subarray(i+6),{tiff:true,exif:true,gps:true});
        if(x){const d=x.DateTimeOriginal||x.CreateDate;if(!taken&&d instanceof Date&&!isNaN(d))taken=dkey(d);
          if(lat==null&&typeof x.latitude==='number'&&typeof x.longitude==='number'&&(Math.abs(x.latitude)>1e-4||Math.abs(x.longitude)>1e-4)){lat=+x.latitude.toFixed(5);lng=+x.longitude.toFixed(5)}}
        break}}
  }catch(e){}}
  if(!taken){const m=f.name.match(/(20\d\d)[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])/);if(m)taken=`${m[1]}-${m[2]}-${m[3]}`}
  if(taken&&taken>todayKey())taken=null;
  return{taken,lat,lng}}

function loadImg(f){return new Promise((res,rej)=>{const u=URL.createObjectURL(f),im=new Image();im.onload=()=>{URL.revokeObjectURL(u);res(im)};im.onerror=()=>{URL.revokeObjectURL(u);rej(new Error('Couldn’t open '+f.name))};im.src=u})}
const toBlob=(c,q)=>new Promise((res,rej)=>c.toBlob(b=>b?res(b):rej(new Error('Couldn’t resize photo')),'image/jpeg',q));
const isHeic=f=>/\.(heic|heif)$/i.test(f.name||'')||/hei[cf]/i.test(f.type||'');
const libs={};
function loadLib(src,test){return libs[src]||(libs[src]=new Promise((res,rej)=>{if(test())return res();const s=document.createElement('script');s.src=src;s.onload=res;s.onerror=()=>{delete libs[src];rej(new Error('Couldn’t load '+src))};document.head.appendChild(s)}))}
/* HEIC -> JPEG, one at a time (they are big). Newer converter first, older one as a backup. */
let heicBusy=Promise.resolve();
async function convertHeic(f){
  const tries=[
    async()=>{await loadLib('vendor/heic-to.js',()=>window.HeicTo);return await window.HeicTo({blob:f,type:'image/jpeg',quality:.85})},
    async()=>{await loadLib('vendor/heic2any.min.js',()=>window.heic2any);const o=await window.heic2any({blob:f,toType:'image/jpeg',quality:.85});return Array.isArray(o)?o[0]:o}];
  let last;for(const t of tries){try{const b=await t();if(b&&b.size>0)return b}catch(e){last=e}}
  throw last||new Error('HEIC conversion failed')}
function heicToJpeg(f){const run=()=>convertHeic(f);const p=heicBusy.then(run,run);heicBusy=p.catch(()=>{});return p}
async function openImg(f){
  if(!isHeic(f))return loadImg(f);
  try{return await loadImg(f)}catch(e){}
  try{return await loadImg(await heicToJpeg(f))}
  catch(e){throw new Error('Couldn’t convert '+f.name+'. It may be a damaged or unusual HEIC. Try exporting it as JPG.')}}
async function makeJpegs(f){
  const im=await openImg(f),W=im.naturalWidth||im.width,H=im.naturalHeight||im.height,s=Math.min(1,1400/Math.max(W,H));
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
function scoreGuess(photo,g){
  const k=view().k,out={date:0,loc:0,off:null,km:null,none:!g||(!g.guess_date&&g.lat==null)};
  if(g&&g.guess_date){out.off=daysOff(g.guess_date,photo.taken_on);out.date=sc(out.off,200)}
  if(g&&g.lat!=null){out.km=km(photo,g);out.loc=sc(out.km,k)}
  out.total=out.date+out.loc;return out}
function totals(upTo){
  const t={};players().forEach(m=>t[m.user_id]=0);
  for(let i=0;i<upTo;i++){const ph=S.photos.find(p=>p.id===S.room.deck[i]);if(!ph)continue;
    guessesFor(i).forEach(g=>{if(t[g.user_id]!=null)t[g.user_id]+=scoreGuess(ph,g).total})}
  return t}
function scoreboard(upTo){const t=totals(upTo);
  return`<div class="score">${players().map(m=>`<div class="${m.user_id===S.uid?'me':''}" style="--c:${colorOf(m.user_id)}">${esc(m.name)}<b>${(t[m.user_id]||0).toLocaleString()}</b></div>`).join('')}</div>`}
const polaroid=url=>`<div class="pol"><img id="pimg" src="${esc(url)}" alt="Photo to guess"></div>`;
function lightbox(){const i=$('#pimg');if(!i)return;i.onclick=()=>{const l=$('#lightbox');l.hidden=false;l.innerHTML=`<img src="${esc(i.src)}" alt="">`;l.onclick=()=>{l.hidden=true;l.innerHTML=''}}}
function preloadNext(){const r=S.room,nx=S.photos.find(p=>p.id===r.deck[r.round+1]);if(nx&&urlFor(nx.path+'.jpg')){const i=new Image();i.src=urlFor(nx.path+'.jpg')}}

/* the round timer; the server decides when a round is really over */
function clearTimer(){clearInterval(T.iv);T.iv=null}
function startTimer(mode){
  clearTimer();T.sent=false;const key=S.room.game_no+':'+S.room.round;
  const tick=()=>{
    if(!S.room||S.room.game_no+':'+S.room.round!==key){clearTimer();return}
    const left=Math.max(0,deadline()-serverNow()),sec=Math.ceil(left/1000),bar=$('#tbar'),txt=$('#ttxt');
    if(bar){bar.style.width=(left/roundMs()*100)+'%';bar.parentElement.classList.toggle('low',sec<=10)}
    if(txt)txt.textContent=left>0?`${Math.floor(sec/60)}:${String(sec%60).padStart(2,'0')}`:'Time’s up…';
    if(left<=0&&!T.sent&&mode==='guess'){T.sent=true;autoSubmit()}
    if(serverNow()>=deadline()+Math.min(5000,roundMs()/4)&&Date.now()-T.lastClose>2500){T.lastClose=Date.now();API.closeRound(S.room.id).then(()=>refresh()).catch(()=>{})}};
  T.iv=setInterval(tick,250);tick()}
async function autoSubmit(){const d=S.draft,r=S.room;
  if(!d||(!d.date&&!d.pt))return; // nothing entered: the server records 0 points
  try{await API.submitGuess(r.id,d.date||null,d.pt?+d.pt.lat.toFixed(6):null,d.pt?+d.pt.lng.toFixed(6):null);await refresh()}catch(e){console.warn(e)}}

function renderGame(){
  closeMaps();clearTimer();untoast();const r=S.room;
  if(r.round>=r.deck.length)return renderFinal();
  const ph=S.photos.find(p=>p.id===r.deck[r.round]),pl=players();
  if(!ph){$('#root').innerHTML=`${scoreboard(r.round)}<div class="card"><p>This photo was removed.</p><button class="pri" id="nx">Skip to next round</button></div>`;$('#nx').onclick=()=>nextRound();return}
  if(!pl.some(m=>m.user_id===S.uid)){$('#root').innerHTML=`<div class="card"><h2>Game in progress</h2><p>You joined after this game started. You’ll play in the next one. Round ${r.round+1} of ${r.deck.length} is on.</p></div>`;return}
  const gs=guessesFor(r.round);
  if(gs.length>=pl.length)return renderReveal(ph,gs,pl);
  preloadNext();
  if(gs.some(g=>g.user_id===S.uid))return renderWaiting(ph,pl,gs);
  renderGuess(ph)}

const timerHtml='<div class="timer"><div id="tbar"></div><span id="ttxt"></span></div>';

function renderGuess(ph){
  const r=S.room,v=view();
  if(!S.draft||S.draft.game!==r.game_no||S.draft.round!==r.round)S.draft={game:r.game_no,round:r.round,date:'',pt:null};
  const d=S.draft;
  $('#root').innerHTML=`${scoreboard(r.round)}${timerHtml}${polaroid(urlFor(ph.path+'.jpg'))}
  <h2>Round ${r.round+1} of ${r.deck.length}</h2>
  ${dateField('dt','When was this taken?',d.date)}
  <p class="note">Where was this? Drag and zoom the map, then tap to drop your pin.</p>
  <div id="gmap" class="mapbox"></div><p id="merr" class="err note" hidden>The map couldn’t load. Check your connection and reload.</p>
  <button class="pri" id="sub" style="width:100%" disabled>Lock in guess</button>`;
  lightbox();startTimer('guess');
  const upd=()=>{$('#sub').disabled=!(d.date&&d.pt)};
  bindDate('dt',v=>{d.date=v;upd()});
  gmap=newMap('gmap',d.pt?[d.pt.lng,d.pt.lat]:v.c,d.pt?Math.max(v.z,8):v.z);let mk=d.pt?pin(gmap,[d.pt.lng,d.pt.lat],colorOf(S.uid)):null;
  gmap.on('error',e=>{if(e&&e.error&&/fetch|network|Failed/i.test(e.error.message||''))$('#merr').hidden=false});
  gmap.on('click',e=>{d.pt={lat:e.lngLat.lat,lng:e.lngLat.lng};if(mk)mk.setLngLat(e.lngLat);else mk=pin(gmap,e.lngLat,colorOf(S.uid));upd()});
  upd();
  $('#sub').onclick=async()=>{$('#sub').disabled=true;
    try{const res=await API.submitGuess(r.id,d.date,+d.pt.lat.toFixed(6),+d.pt.lng.toFixed(6));
      if(res==='late')toast('Too late. Time ran out for this round.');
      S.draft=null;await refresh();paint(true)}
    catch(e){toast(friendly(e));$('#sub').disabled=false}}}

function renderWaiting(ph,pl,gs){
  const r=S.room,waiting=pl.filter(m=>!gs.some(g=>g.user_id===m.user_id));
  $('#root').innerHTML=`${scoreboard(r.round)}${timerHtml}${polaroid(urlFor(ph.path+'.jpg'))}
  <div class="card"><h2>Locked in</h2><p>Waiting for ${esc(waiting.map(m=>m.name).join(', '))}…</p>
  <p class="note">Anyone who runs out of time scores 0 for this round.</p></div>`;lightbox();startTimer('wait')}

function renderReveal(ph,gs,pl){
  const r=S.room,host=isHost(),last=r.round+1>=r.deck.length;
  const rs=pl.map(m=>{const g=gs.find(x=>x.user_id===m.user_id);return{m,g,s:scoreGuess(ph,g)}}).sort((a,b)=>b.s.total-a.s.total);
  const key=r.game_no+':'+r.round;if(S.revealKey!==key){S.revealKey=key;S.revealAt=Date.now()}
  $('#root').innerHTML=`${scoreboard(r.round+1)}${polaroid(urlFor(ph.path+'.jpg'))}
  <p class="ans">${esc(fmtDate(ph.taken_on))}</p><div id="gmap" class="mapbox"></div>
  <p class="note"><span class="who"><span class="dot" style="background:${TRUTH}"></span>Real spot</span>${rs.map(x=>`<span class="who"><span class="dot" style="background:${colorOf(x.m.user_id)}"></span>${esc(x.m.name)}</span>`).join('')}</p>
  <div class="res">${rs.map(x=>`<div class="card" style="border-left-color:${colorOf(x.m.user_id)}"><b>${esc(x.m.name)}: ${x.s.total.toLocaleString()} points</b>${x.s.none?'<br>No guess (ran out of time)':`<br>${x.s.km==null?'No pin':mi(x.s.km)+' miles away'} · ${x.s.loc.toLocaleString()}<br>${x.s.off==null?'No date':'Off by '+human(x.s.off)} · ${x.s.date.toLocaleString()}`}</div>`).join('')}</div>
  <button class="pri" id="nx" style="width:100%" ${host?'':'disabled'}>${last?'See final results':'Next round'}</button><p class="note" id="nxn"></p>`;
  lightbox();
  const t=[ph.lng,ph.lat];gmap=newMap('gmap',t,11);pin(gmap,t,TRUTH);
  const withPin=rs.filter(x=>x.g&&x.g.lat!=null);
  withPin.forEach(x=>pin(gmap,[x.g.lng,x.g.lat],colorOf(x.m.user_id)));
  gmap.on('load',()=>{gmap.addSource('ln',{type:'geojson',data:{type:'FeatureCollection',features:withPin.map(x=>({type:'Feature',properties:{c:colorOf(x.m.user_id)},geometry:{type:'LineString',coordinates:[[x.g.lng,x.g.lat],t]}}))}});
    gmap.addLayer({id:'ln',type:'line',source:'ln',paint:{'line-color':['get','c'],'line-width':3,'line-dasharray':[2,2]}})});
  gmap.fitBounds(withPin.reduce((b,x)=>b.extend([x.g.lng,x.g.lat]),new maplibregl.LngLatBounds(t,t)),{padding:70,maxZoom:15,duration:0});
  $('#nx').onclick=()=>nextRound();
  if(!host){ // if the host wanders off, anyone can continue after 30 seconds
    const upd=()=>{const left=Math.ceil((S.revealAt+30000-Date.now())/1000),b=$('#nx'),n=$('#nxn');if(!b)return;
      if(left>0){b.disabled=true;n.textContent=`Waiting for ${hostName()} to continue…`}else{b.disabled=false;n.textContent=''}};
    clearTimer();T.iv=setInterval(upd,1000);upd()}}

async function nextRound(){const r=S.room,b=$('#nx');if(b)b.disabled=true;
  try{await API.nextRound(r.id,r.round);await refresh();paint(true)}catch(e){toast(friendly(e));if(b)b.disabled=false}}

function renderFinal(){
  closeMaps();const r=S.room,host=isHost(),pl=players(),t=totals(r.deck.length);
  if(!pl.some(m=>m.user_id===S.uid)){$('#root').innerHTML='<div class="card"><h2>Game over</h2><p>That game has finished. The host can start another one.</p></div>';return}
  const arr=pl.map(m=>({m,s:t[m.user_id]||0})).sort((a,b)=>b.s-a.s);
  let rank=0,prev=null;arr.forEach((x,i)=>{if(x.s!==prev){rank=i+1;prev=x.s}x.rank=rank});
  const top=arr.filter(x=>x.rank===1),winner=top.length>1?`${top.map(x=>esc(x.m.name)).join(' and ')} tie for the win`:`${esc(top[0].m.name)} wins`;
  const photos=r.deck.map(id=>S.photos.find(p=>p.id===id));
  const ready=readyPhotos(),fresh=ready.filter(p=>!r.used.includes(p.id)),replay=ready.length>0&&fresh.length===0;
  $('#root').innerHTML=`<div class="card"><h2>${winner}</h2>
  ${arr.map(x=>`<div class="rank ${x.rank===1?'first':''}" style="border-left-color:${colorOf(x.m.user_id)}"><span class="n">${ord(x.rank)}</span><span>${esc(x.m.name)}${x.m.user_id===S.uid?' (you)':''}</span><span class="pts">${x.s.toLocaleString()}</span></div>`).join('')}</div>
  <div class="card"><h3>Round by round</h3><div class="tw"><table><thead><tr><th>Photo</th>${arr.map(x=>`<th style="color:${colorOf(x.m.user_id)}">${esc(x.m.name)}</th>`).join('')}</tr></thead><tbody>
  ${photos.map((ph,i)=>`<tr><td>${ph?`<img src="${esc(urlFor(ph.path+'_t.jpg'))}" alt="Round ${i+1}">`:'removed'}</td>${arr.map(x=>{const g=guessesFor(i).find(y=>y.user_id===x.m.user_id);return`<td>${ph&&g?scoreGuess(ph,g).total.toLocaleString():'–'}</td>`}).join('')}</tr>`).join('')}
  </tbody></table></div></div>
  ${host?`<div class="row"><button class="pri" id="again" ${ready.length?'':'disabled'}>${replay?'Replay all photos':'Play again with new photos'}</button><button id="lobby">Back to photos</button></div>
  <p class="note">${replay?'You’ve played every photo. Replaying starts over with all of them.':`${fresh.length} photo${fresh.length===1?'':'s'} not played yet.`}</p>`
  :`<p class="note">Waiting for ${esc(hostName())} to start another game.</p>`}`;
  if(host){$('#again').onclick=()=>startGame(replay);
    $('#lobby').onclick=async()=>{try{await API.endGame(r.id);await refresh();paint(true)}catch(e){toast(friendly(e))}}}}

/* ---------- start ---------- */
(async function boot(){
  if(!API.configured){$('#root').innerHTML='<div class="card"><h2>Almost there</h2><p>Open <b>config.js</b> and paste in your Supabase URL and key. The deploy guide walks through it.</p></div>';return}
  try{S.uid=await API.init()}catch(e){renderError(e);return}
  window.addEventListener('hashchange',route);route()})();
