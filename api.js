/* Talks to Supabase. Everything the game needs from the server is in this one object. */
(function(){
const cfg=window.RW_CONFIG||{};
const ok=!!(cfg.SUPABASE_URL&&cfg.SUPABASE_ANON_KEY);
const sb=ok?supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY,{auth:{persistSession:true,autoRefreshToken:true}}):null;
const BUCKET='photos';
const must=r=>{if(r.error){const e=new Error(r.error.message||'Request failed');e.code=r.error.code;throw e}return r.data};
window.API={
  configured:ok,
  uid:null,
  async init(){
    let {data:{session}}=await sb.auth.getSession();
    if(!session){const r=await sb.auth.signInAnonymously();if(r.error)throw r.error;session=r.data.session}
    this.uid=session.user.id;return this.uid},
  async createRoom(name){return must(await sb.rpc('create_room',{p_name:name}))},
  async joinRoom(code,name){return must(await sb.rpc('join_room',{p_code:code,p_name:name}))},
  async roomByCode(code){return must(await sb.from('rooms').select('*').eq('code',code.toLowerCase()).maybeSingle())},
  async load(id){
    const [r,m,p,g]=await Promise.all([
      sb.from('rooms').select('*').eq('id',id).single(),
      sb.from('members').select('*').eq('room_id',id).order('joined_at'),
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
  async removeFiles(paths){await sb.storage.from(BUCKET).remove(paths)},
  async addPhoto(row){must(await sb.from('photos').insert(row))},
  async updatePhoto(id,patch){must(await sb.from('photos').update(patch).eq('id',id))},
  async deletePhoto(id){must(await sb.from('photos').delete().eq('id',id))},
  async updateRoom(id,patch,onlyIfRound){let q=sb.from('rooms').update(patch).eq('id',id);if(onlyIfRound!=null)q=q.eq('round',onlyIfRound);must(await q)},
  async addGuess(row){const r=await sb.from('guesses').insert(row);if(r.error){if(r.error.code==='23505')return'dup';throw new Error(r.error.message)}return'ok'}
};
})();
