"""ユーザーから受け取った写真を、Claudeがアプリへ追加するための道具。
使い方: python3 tools/add_photo.py spec.json [--pack]
  spec.json: {"photo":"写真のパス","name":"表示名","gain":1,"clean":"汚れのない参考画像（任意・写真に位置合わせ済み）",
              "main":[操作...],"side":[操作...],"roof":[操作...]}   座標は写真に対する割合(0..1)
  操作: {"auto":true} 壁を自動で探す（本体のみ）
        {"wand":[x,y],"tol":14} その点と同じ色のつながった面を足す（他の場所に割り当て済みの所は取らない）
        {"poly":[[x,y],...]} 多角形をそのまま足す（色で除外しない）
        {"lasso":[[x,y],...]} 多角形の中で、なぞった線の色に近い所だけ足す（窓・ドアを除く）
        {"erase":[x,y]} その点の色のかたまりを外す
        {"cut":[[x,y],...]} 多角形の中を外す
        {"clip":[[x,y],...]} 多角形の外を外す（はみ出し防止）
        {"nosky":true} 明るい所・青空の色を外す（屋根の縁が空にはみ出すのを防ぐ。数値で明るさの境目を指定可）
  開発サーバー(node /tmp/dev.mjs 相当)を http://localhost:8765 で動かしておくこと。
  出力: /tmp/addphoto/<id>_preview.png（確認用）。--pack で public/scenes/<id>.bin を暗号化して書き、manifest.json に追記。
  鍵: ~/.wallsim_import_key（無ければD1の kv テーブル k='import_key' の値を入れておく）"""
import json,sys,os,base64,struct,secrets
from playwright.sync_api import sync_playwright
spec=json.load(open(sys.argv[1],encoding="utf-8"));pack="--pack" in sys.argv
root=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.makedirs("/tmp/addphoto",exist_ok=True)
JS=r"""async(spec)=>{
  const S=ed.S,W=S.W,H=S.H,N=W*H;while(!ed.lab)await new Promise(r=>setTimeout(r,100));
  const P=([x,y])=>({x:x*(W-1),y:y*(H-1)});
  const polyMask=pts=>{const c=document.createElement("canvas");c.width=W;c.height=H;const x=c.getContext("2d");x.fillStyle="#fff";x.beginPath();pts.forEach((p,k)=>{const q=P(p);k?x.lineTo(q.x,q.y):x.moveTo(q.x,q.y)});x.closePath();x.fill();const d=x.getImageData(0,0,W,H).data;const m=new Uint8Array(N);for(let i=0;i<N;i++)m[i]=d[i*4+3]>127;return m};
  S.mMain.fill(0);S.mSide.fill(0);S.mRoof.fill(0);const log=[];
  for(const layer of ["main","side","roof"]){ed.layer=layer;const [a,b,b2]=layers();
    for(const op of spec[layer]||[]){
      if(op.auto){if(layer==="main")autoFind(true)}
      else if(op.wand){const q=P(op.wand);const r=colorRegion(Math.round(q.x),Math.round(q.y),op.tol||ed.tol);for(let i=0;i<N;i++)if(r[i]&&b[i]<=128&&b2[i]<=128)a[i]=255}
      else if(op.poly){const m=polyMask(op.poly);for(let i=0;i<N;i++)if(m[i]){a[i]=255;b[i]=0;b2[i]=0}}
      else if(op.lasso){pushUndo();lassoFill(op.lasso.map(P))}
      else if(op.erase){const q=P(op.erase);const allow=new Uint8Array(N);for(let i=0;i<N;i++)allow[i]=a[i]>128;const r=colorRegion(Math.round(q.x),Math.round(q.y),op.tol||ed.tol,allow);for(let i=0;i<N;i++)if(r[i])a[i]=0}
      else if(op.cut){const m=polyMask(op.cut);for(let i=0;i<N;i++)if(m[i])a[i]=0}
      else if(op.nosky){const B=S.base,t=op.nosky===true?150:op.nosky;for(let i=0;i<N;i++){const r=B[i*4],g=B[i*4+1],bb=B[i*4+2],l=0.2126*r+0.7152*g+0.0722*bb;if(l>t||(bb>r+35&&bb>g+12))a[i]=0}}
      else if(op.clip){const m=polyMask(op.clip);for(let i=0;i<N;i++)if(!m[i])a[i]=0}
      let n=0;for(let i=0;i<N;i++)if(a[i]>128)n++;log.push(layer+" "+JSON.stringify(op).slice(0,40)+" → "+(n/N*100).toFixed(1)+"%")}}
  const b64=bl=>new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result.split(",")[1]);f.readAsDataURL(bl)});
  const pc=document.createElement("canvas");pc.width=W;pc.height=H;const px=pc.getContext("2d");const d=px.createImageData(W,H);d.data.set(S.base);px.putImageData(d,0,0);
  const photo=await b64(await canvasBlob(pc,"image/jpeg",0.88)),mask=await b64(await canvasBlob(maskCanvas(S.mMain,S.mSide,W,H,S.mRoof),"image/png"));
  // 確認用：本体＝青、アクセント＝オレンジ
  for(let i=0;i<N;i++){const m=S.mMain[i]>128,s=S.mSide[i]>128,rr=S.mRoof[i]>128;if(m||s||rr){const c=m?[40,110,255]:s?[255,140,0]:[170,60,200];for(let k=0;k<3;k++)d.data[i*4+k]=d.data[i*4+k]*0.45+c[k]*0.55}}
  px.putImageData(d,0,0);const prev=await b64(await canvasBlob(pc,"image/png"));
  return {W,H,thumb:makeThumb(S.base,W,H),photo,mask,prev,log}}"""
with sync_playwright() as p:
    b=p.chromium.launch(executable_path="/usr/bin/google-chrome",args=["--no-sandbox"])
    pg=b.new_page(viewport={"width":420,"height":900})
    pg.goto("http://localhost:8765/");pg.wait_for_function("typeof ready!=='undefined'&&ready",timeout=60000)
    pg.set_input_files("#fileIn",spec["photo"]);pg.wait_for_function("ed.S&&ed.lab",timeout=60000)
    r=pg.evaluate(JS,spec);b.close()
pid=spec.get("id") or "p"+secrets.token_hex(8)
open(f"/tmp/addphoto/{pid}_preview.png","wb").write(base64.b64decode(r["prev"]))
print("\n".join(r["log"]));print("id",pid,"size",r["W"],r["H"],"preview",f"/tmp/addphoto/{pid}_preview.png")
if pack:
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    key=base64.b64decode(open(os.path.expanduser("~/.wallsim_import_key")).read().strip())
    meta=json.dumps({"name":spec.get("name","写真"),"w":r["W"],"h":r["H"],"gain":spec.get("gain",1),"thumb":r["thumb"]},ensure_ascii=False).encode()
    photo,mask=base64.b64decode(r["photo"]),base64.b64decode(r["mask"])
    plain=struct.pack(">I",len(meta))+meta+struct.pack(">I",len(photo))+photo+mask
    iv=secrets.token_bytes(12);open(f"{root}/public/scenes/{pid}.bin","wb").write(iv+AESGCM(key).encrypt(iv,plain,None))
    if spec.get("clean"): # 汚れのない参考画像（写真に位置合わせ済み・同じ大きさのJPEG）
        cb=open(spec["clean"],"rb").read();iv=secrets.token_bytes(12)
        open(f"{root}/public/scenes/{pid}.clean.bin","wb").write(iv+AESGCM(key).encrypt(iv,cb,None));print("clean packed")
    mf=f"{root}/public/scenes/manifest.json";m=json.load(open(mf)) if os.path.exists(mf) else {"photos":[]}
    if pid not in m["photos"]:m["photos"].append(pid)
    json.dump(m,open(mf,"w"),indent=1);print("packed",pid,len(photo)+len(mask),"bytes")
