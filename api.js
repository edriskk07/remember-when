/* Talks to Supabase. Everything the game needs from the server is in this one object. */
(function(){
const cfg=window.RW_CONFIG||{};
const ok=!!(cfg.SUPABASE_URL&&cfg.SUPABASE_ANON_KEY);
const sb=ok?supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY,{auth:{persistSession:true,autoRefreshToken:true}}):null;
const BUCKET='photos';
const must=r=>{if(r.error){const e=new Error(r.error.message||'Request failed');e.code=r.error.code;throw e}return r.data};
const rpc=async(fn,args)=>must(await sb.rpc(fn,args));
window.API={
  configured:ok,
  uid:null,
  async init(){
    let {data:{session}}=await sb.auth.getSession();
    if(!session){const r=await sb.auth.signInAnonymously();if(r.error)throw r.error;session=r.data.session}
    this.uid=session.user.id;return this.uid},
  createRoom:name=>rpc('create_room',{p_name:name}),
  joinRoom:(code,name)=>rpc('join_room',{p_code:code,p_name:name}),
  membership:code=>rpc('my_membership',{p_code:code}),
  decide:(room,user,accept)=>rpc('decide_member',{p_room:room,p_user:user,p_accept:accept}),
  setSettings:(room,rounds,view,secs)=>rpc('set_settings',{p_room:room,p_rounds:rounds,p_view:view,p_secs:secs||60}),
  startGame:(room,deck,reset)=>rpc('start_game',{p_room:room,p_deck:deck,p_reset:!!reset}),
  nextRound:(room,round)=>rpc('next_round',{p_room:room,p_round:round}),
  endGame:room=>rpc('end_game',{p_room:room}),
  submitGuess:(room,date,lat,lng)=>rpc('submit_guess',{p_room:room,p_date:date,p_lat:lat,p_lng:lng}),
  closeRound:room=>rpc('close_round',{p_room:room}),
  deleteRoom:room=>rpc('delete_room',{p_room:room}),
  async serverNow(){return Number(await rpc('server_now',{}))},
  async roomByCode(code){return must(await sb.from('rooms').select('*').eq('code',code.toLowerCase()).maybeSingle())},
  async load(id){
    const [r,m,p,g]=await Promise.all([
      sb.from('rooms').select('*').eq('id',id).single(),
      sb.from('members').select('*').eq('room_id',id).order('approved_at',{ascending:true,nullsFirst:false}).order('joined_at'),
      sb.from('photos').select('*').eq('room_id',id).order('created_at'),
      sb.from('guesses').select('*').eq('room_id',id)]);
    return{room:must(r),members:must(m),photos:must(p),guesses:must(g)}},
  subscribe(id,cb){
    const ch=sb.channel('room-'+id);
    for(const [t,f] of [['rooms','id=eq.'+id],['members','room_id=eq.'+id],['photos','room_id=eq.'+id],['guesses','room_id=eq.'+id]])
      ch.on('postgres_changes',{event:'*',schema:'public',table:t,filter:f},cb);
    ch.subscribe();return()=>{try{sb.removeChannel(ch)}catch(e){}}},
  async signUrls(paths){
    const out={};
    for(let i=0;i<paths.length;i+=100){
      const part=paths.slice(i,i+100),d=must(await sb.storage.from(BUCKET).createSignedUrls(part,3600));
      d.forEach(x=>{if(x.signedUrl)out[x.path]=x.signedUrl})}
    return out},
  async uploadFile(path,blob){must(await sb.storage.from(BUCKET).upload(path,blob,{contentType:'image/jpeg',upsert:false}))},
  async removeFiles(paths){for(let i=0;i<paths.length;i+=100)await sb.storage.from(BUCKET).remove(paths.slice(i,i+100))},
  async addPhoto(row){must(await sb.from('photos').insert(row))},
  async updatePhoto(id,patch){must(await sb.from('photos').update(patch).eq('id',id))},
  async deletePhoto(id){must(await sb.from('photos').delete().eq('id',id))}
};
})();
