// みんなのお気に入り API（Cloudflare D1）。画面などの静的ファイルは public/ から配信される。
const CODES=new Set(["9002","9008","8086","9010","8091","9003","9007","9015","9018","8093","8096","9009","8073","9019","8087","8097","8092","9020","8072","8095","8084","8089","8085","8109","8213","8214","8081","8094","8112","8111","8211","8071","8070","8088","8205","8105","9013","8076","8074","8083","8100","8101","8077","8075","8207","8202","9011","9004","9016","9012","8203","8204","8208","9017","8216","8215","8210","8212","8080","8078","8108","8082","8079","8113","8201","9006","8200","8206","8209"]);
const ROOF_CODES=new Set(["9110","9111","9112","9113","9114","9115","9116","9117","9118","9119","8113","9200","9201","9203","9204","9205","9206","9207","9208","9209"]); // 屋根専用カラー（色見本の中継だけに使う）
const MAX=300;
const json=(d,s=200)=>new Response(JSON.stringify(d),{status:s,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
const clean=(v,n)=>String(v??"").replace(/[\u0000-\u001f<>]/g,"").trim().slice(0,n);
async function list(env){const r=await env.DB.prepare("SELECT id,main,side,who,memo,created FROM favs ORDER BY created DESC LIMIT ?").bind(MAX).all();return r.results||[]}
/* みんなの写真（家の写真＋塗る範囲）。写真は1枚2MBまで（D1の上限） */
const PMAX=30,BMAX=1900000;
const isJpeg=b=>b.length>3&&b[0]===0xFF&&b[1]===0xD8;
const isPng=b=>b.length>8&&b[0]===0x89&&b[1]===0x50&&b[2]===0x4E&&b[3]===0x47;
async function fileBytes(f){if(!f||typeof f==="string")return null;return new Uint8Array(await f.arrayBuffer())}
async function plist(env){const r=await env.DB.prepare("SELECT id,name,w,h,gain,thumb,who,ver,created FROM photos ORDER BY created ASC").all();return r.results||[]}
function bin(v,type,cache){const u=v instanceof Uint8Array?v:new Uint8Array(v);return new Response(u,{headers:{"content-type":type,"cache-control":cache}})}

/* Claudeが追加した写真の取り込み：public/scenes/ に暗号化して置いた写真を、初回アクセス時にD1へ入れる。
   鍵はD1のkvテーブルにだけあり、リポジトリや配信ファイルからは写真を見られない。取り込み済みはimportsに記録し、削除後に復活させない。 */
let importing=null;
async function importBundled(env,origin){
  if(!importing)importing=(async()=>{
    const mr=await env.ASSETS.fetch(new Request(origin+"/scenes/manifest.json"));if(!mr.ok)return;
    const ids=((await mr.json()).photos||[]).filter(x=>/^p[0-9a-f]{16}$/.test(x));if(!ids.length)return;
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS imports(id TEXT PRIMARY KEY, at INTEGER NOT NULL)").run();
    const done=new Set(((await env.DB.prepare("SELECT id FROM imports").all()).results||[]).map(r=>r.id));
    const todo=ids.filter(x=>!done.has(x));if(!todo.length)return;
    const kr=await env.DB.prepare("SELECT v FROM kv WHERE k='import_key'").first().catch(()=>null);if(!kr)return;
    const key=await crypto.subtle.importKey("raw",Uint8Array.from(atob(kr.v),c=>c.charCodeAt(0)),"AES-GCM",false,["decrypt"]);
    for(const id of todo){
      const c=await env.DB.prepare("SELECT COUNT(*) AS n FROM photos").first();if(c&&c.n>=PMAX)break;
      const r=await env.ASSETS.fetch(new Request(`${origin}/scenes/${id}.bin`));if(!r.ok)continue;
      const b=new Uint8Array(await r.arrayBuffer());
      const plain=new Uint8Array(await crypto.subtle.decrypt({name:"AES-GCM",iv:b.slice(0,12)},key,b.slice(12)));
      const dv=new DataView(plain.buffer);const ml=dv.getUint32(0),meta=JSON.parse(new TextDecoder().decode(plain.slice(4,4+ml)));
      const pl=dv.getUint32(4+ml),photo=plain.slice(8+ml,8+ml+pl),mask=plain.slice(8+ml+pl);
      if(!isJpeg(photo)||!isPng(mask))continue;
      await env.DB.prepare("INSERT OR IGNORE INTO photos(id,name,w,h,gain,thumb,who,photo,mask,ver,created) VALUES(?,?,?,?,?,?,?,?,?,1,?)")
        .bind(id,clean(meta.name,20)||"写真",meta.w|0,meta.h|0,Math.min(1.6,Math.max(0.6,+meta.gain||1)),String(meta.thumb||""),"Claude",photo.buffer,mask.buffer,Date.now()).run();
      await env.DB.prepare("INSERT OR IGNORE INTO imports(id,at) VALUES(?,?)").bind(id,Date.now()).run();
    }
  })().catch(()=>{importing=null});
  return importing;
}
/* 汚れのない「塗りたて」の参考画像（Claudeが写真に位置合わせして暗号化して置いたもの）。あれば塗りたての陰影・質感の元にする */
async function cleanImage(env,origin,id){
  const r=await env.ASSETS.fetch(new Request(`${origin}/scenes/${id}.clean.bin`));if(!r.ok)return null;
  const kr=await env.DB.prepare("SELECT v FROM kv WHERE k='import_key'").first().catch(()=>null);if(!kr)return null;
  const key=await crypto.subtle.importKey("raw",Uint8Array.from(atob(kr.v),c=>c.charCodeAt(0)),"AES-GCM",false,["decrypt"]);
  const b=new Uint8Array(await r.arrayBuffer());
  try{const plain=new Uint8Array(await crypto.subtle.decrypt({name:"AES-GCM",iv:b.slice(0,12)},key,b.slice(12)));return isJpeg(plain)?plain:null}catch(e){return null}
}
async function photosApi(req,env,url){
  const p=url.pathname.split("/").filter(Boolean);// ["api","photos",id?,part?]
  const id=p[2],part=p[3];
  if(!id){
    if(req.method==="GET"){await importBundled(env,url.origin);return json({photos:await plist(env)})}
    if(req.method==="POST"){
      const c=await env.DB.prepare("SELECT COUNT(*) AS n FROM photos").first();if(c&&c.n>=PMAX)return json({error:"full"},409);
      const f=await req.formData();const photo=await fileBytes(f.get("photo")),mask=await fileBytes(f.get("mask"));
      const w=parseInt(f.get("w")),h=parseInt(f.get("h"));const thumb=String(f.get("thumb")||"");
      if(!photo||!isJpeg(photo)||photo.length>BMAX||!mask||!isPng(mask)||mask.length>BMAX)return json({error:"bad file"},400);
      if(!(w>0&&h>0&&w<=2048&&h<=2048)||!thumb.startsWith("data:image/jpeg;base64,")||thumb.length>40000)return json({error:"bad meta"},400);
      const gain=Math.min(1.6,Math.max(0.6,parseFloat(f.get("gain"))||1));
      const nid="p"+crypto.randomUUID().replace(/-/g,"").slice(0,16);
      await env.DB.prepare("INSERT INTO photos(id,name,w,h,gain,thumb,who,photo,mask,ver,created) VALUES(?,?,?,?,?,?,?,?,?,1,?)")
        .bind(nid,clean(f.get("name"),20)||"写真",w,h,gain,thumb,clean(f.get("who"),20),photo.buffer,mask.buffer,Date.now()).run();
      return json({id:nid,photos:await plist(env)});
    }
    return json({error:"method"},405);
  }
  if(!/^p[0-9a-f]{16}$/.test(id))return json({error:"not found"},404);
  if(req.method==="GET"&&part==="clean"){
    const row=await env.DB.prepare("SELECT id FROM photos WHERE id=?").bind(id).first();if(!row)return json({error:"not found"},404);
    const c=await cleanImage(env,url.origin,id);if(!c)return json({error:"none"},404);
    return bin(c,"image/jpeg","private, max-age=86400");
  }
  if(req.method==="GET"&&(part==="photo"||part==="mask")){
    const row=await env.DB.prepare(`SELECT ${part} AS b FROM photos WHERE id=?`).bind(id).first();
    if(!row)return json({error:"not found"},404);
    return bin(row.b,part==="photo"?"image/jpeg":"image/png",part==="photo"?"private, max-age=31536000, immutable":"no-store");
  }
  if(!part&&req.method==="PUT"){
    const f=await req.formData();const sets=[],vals=[];
    const mask=await fileBytes(f.get("mask"));if(mask){if(!isPng(mask)||mask.length>BMAX)return json({error:"bad file"},400);sets.push("mask=?");vals.push(mask.buffer)}
    if(f.get("gain")!==null){sets.push("gain=?");vals.push(Math.min(1.6,Math.max(0.6,parseFloat(f.get("gain"))||1)))}
    if(f.get("name")!==null){const n=clean(f.get("name"),20);if(n){sets.push("name=?");vals.push(n)}}
    if(!sets.length)return json({photos:await plist(env)});
    await env.DB.prepare(`UPDATE photos SET ${sets.join(",")},ver=ver+1 WHERE id=?`).bind(...vals,id).run();
    return json({photos:await plist(env)});
  }
  if(!part&&req.method==="DELETE"){await env.DB.prepare("DELETE FROM photos WHERE id=?").bind(id).run();return json({photos:await plist(env)})}
  return json({error:"not found"},404);
}
export default {
  async fetch(req,env){
    const url=new URL(req.url);
    if(!url.pathname.startsWith("/api/"))return env.ASSETS.fetch(req);
    if(req.method!=="GET"){const o=req.headers.get("origin");if(o&&new URL(o).host!==url.host)return json({error:"forbidden"},403)}
    try{
      if(url.pathname==="/api/favs"&&req.method==="GET")return json({favs:await list(env)});
      if(url.pathname==="/api/favs"&&req.method==="POST"){
        let b;try{b=await req.json()}catch(e){return json({error:"bad json"},400)}
        const main=String(b.main||""),side=String(b.side||"");
        if(!CODES.has(main)||!CODES.has(side))return json({error:"unknown color"},400);
        const c=await env.DB.prepare("SELECT COUNT(*) AS n FROM favs").first();
        if(c&&c.n>=MAX)return json({error:"full",favs:await list(env)},409);
        await env.DB.prepare("INSERT INTO favs(main,side,who,memo,created) VALUES(?,?,?,?,?) ON CONFLICT(main,side) DO NOTHING")
          .bind(main,side,clean(b.who,20),clean(b.memo,60),Date.now()).run();
        return json({favs:await list(env)});
      }
      if(url.pathname.startsWith("/api/photos"))return await photosApi(req,env,url);
      // アステックペイント公式サイトの色見本画像を中継（色の測定用。1週間キャッシュ）
      const chip=url.pathname.match(/^\/api\/chip\/(\d{4})$/);
      if(chip&&req.method==="GET"){if(!CODES.has(chip[1])&&!ROOF_CODES.has(chip[1]))return json({error:"unknown color"},404);
        const r=await fetch(`https://astecpaints.jp/html/template/default/assets/img/color_chip/${chip[1]}.webp`,{cf:{cacheTtl:604800,cacheEverything:true}});
        if(!r.ok)return json({error:"upstream"},502);
        return new Response(r.body,{headers:{"content-type":r.headers.get("content-type")||"image/webp","cache-control":"public, max-age=604800"}})}
      const m=url.pathname.match(/^\/api\/favs\/(\d+)$/);
      if(m&&req.method==="DELETE"){await env.DB.prepare("DELETE FROM favs WHERE id=?").bind(Number(m[1])).run();return json({favs:await list(env)})}
      return json({error:"not found"},404);
    }catch(e){return json({error:"server"},500)}
  }
};
