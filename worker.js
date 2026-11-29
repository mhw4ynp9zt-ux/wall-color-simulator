// みんなのお気に入り API（Cloudflare D1）。画面などの静的ファイルは public/ から配信される。
const CODES=new Set(["9002","9008","8086","9010","8091","9003","9007","9015","9018","8093","8096","9009","8073","9019","8087","8097","8092","9020","8072","8095","8084","8089","8085","8109","8213","8214","8081","8094","8112","8111","8211","8071","8070","8088","8205","8105","9013","8076","8074","8083","8100","8101","8077","8075","8207","8202","9011","9004","9016","9012","8203","8204","8208","9017","8216","8215","8210","8212","8080","8078","8108","8082","8079","8113","8201","9006","8200","8206","8209"]);
const MAX=300;
const json=(d,s=200)=>new Response(JSON.stringify(d),{status:s,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
const clean=(v,n)=>String(v??"").replace(/[\u0000-\u001f<>]/g,"").trim().slice(0,n);
async function list(env){const r=await env.DB.prepare("SELECT id,main,side,who,memo,created FROM favs ORDER BY created DESC LIMIT ?").bind(MAX).all();return r.results||[]}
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
      const m=url.pathname.match(/^\/api\/favs\/(\d+)$/);
      if(m&&req.method==="DELETE"){await env.DB.prepare("DELETE FROM favs WHERE id=?").bind(Number(m[1])).run();return json({favs:await list(env)})}
      return json({error:"not found"},404);
    }catch(e){return json({error:"server"},500)}
  }
};
