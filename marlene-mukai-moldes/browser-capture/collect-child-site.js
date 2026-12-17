/* Marlene Mukai Infantil Offline collector.
 * Run only on the public source site in the user's ordinary browser session.
 * Never bypass CAPTCHA, Cloudflare challenges, login, or subscription gates.
 */
(async () => {
 if(window.__MMI_RUNNING__) return alert("التجميع يعمل بالفعل");
 window.__MMI_RUNNING__=true;
 const base=location.origin+"/", norm=s=>(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
 const slug=s=>norm(s).replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,90)||"model";
 const cats=[
 ["01 - ملابس الرضع",/bebe|body|fralda|enxoval|babadouro|touca.*bebe|saco de dormir/],
 ["02 - الفساتين",/vestido|salopete/],
 ["03 - البلوزات والقمصان",/blusa|camisa|camiseta|regata|top|tunica/],
 ["04 - السراويل والشورتات",/calca|short|bermuda|legging|cueca/],
 ["05 - التنانير",/saia/],
 ["06 - الجاكيتات والمعاطف",/casaco|jaqueta|blazer|blusao|moletom|poncho|sobretudo|bolero/],
 ["07 - الأطقم",/conjunto|kit de roupa/],
 ["08 - الملابس الداخلية والبحرية",/lingerie|calcinha|biquini|maio|sunga|praia/],
 ["09 - الأزياء التنكرية",/fantasia|halloween|quadrilha|carnaval/],
 ["10 - الإكسسوارات",/chapeu|bone|boina|laco|sapat|pantufa|bolsa|acessorio/],
 ["11 - الشروحات والفهرس",/.*/]
 ];
 const box=document.createElement("div");
 box.style.cssText="position:fixed;z-index:2147483647;right:10px;bottom:10px;width:min(350px,92vw);background:#14202b;color:white;padding:14px;border-radius:12px;font:14px sans-serif;box-shadow:0 4px 30px #0008";
 box.innerHTML='<b>Marlene Mukai – Infantil Offline</b><p id="mmi-msg">بدء الفهرسة…</p><div style="height:7px;background:#456"><div id="mmi-bar" style="height:7px;width:0;background:#5c9"></div></div><button id="mmi-stop" style="margin-top:9px">إيقاف</button>';
 document.body.append(box);
 const msg=box.querySelector("#mmi-msg"),bar=box.querySelector("#mmi-bar");
 let stop=false;box.querySelector("#mmi-stop").onclick=()=>stop=true;
 const files=new Map(),audit=[],models=[],add=(p,v)=>files.set(p,v);
 const get=async u=>{const r=await fetch(u,{credentials:"same-origin"});if(!r.ok)throw Error("HTTP "+r.status+" "+u);return r;};
 const urls=new Set();
 try{
  for(let p=1;p<=100&&!stop;p++){
   const r=await fetch(new URL("wp-json/wp/v2/posts?per_page=100&page="+p+"&_fields=link,title,content",base),{credentials:"same-origin"});
   if(!r.ok)throw Error("REST HTTP "+r.status);
   const rows=await r.json();rows.forEach(x=>urls.add(x.link));msg.textContent="فهرسة الصفحات: "+urls.size;
   if(rows.length<100)break;
  }
 }catch(e){audit.push({stage:"REST",reason:String(e)});}
 if(!urls.size){
  const seenMaps=new Set(),queue=["wp-sitemap.xml","sitemap_index.xml","wp-sitemap-posts-post-1.xml"];
  while(queue.length&&seenMaps.size<80&&!stop){
   const path=queue.shift(),mapUrl=new URL(path,base).href;
   if(seenMaps.has(mapUrl))continue;seenMaps.add(mapUrl);
   try{
    const txt=await(await get(mapUrl)).text(),xml=new DOMParser().parseFromString(txt,"application/xml");
    if(xml.querySelector("parsererror"))throw Error("Invalid sitemap XML");
    xml.querySelectorAll("loc").forEach(n=>{
     const u=n.textContent.trim();if(!/^https?:/.test(u))return;
     if(/\.xml(?:$|\?)/i.test(u)){if(!seenMaps.has(u))queue.push(u);}
     else{try{const x=new URL(u);if(x.origin===location.origin&&!/\/(category|tag|author|page)\//.test(x.pathname))urls.add(x.href);}catch{}}
    });
   }catch(e){audit.push({stage:"sitemap",path,reason:String(e)});}
  }
  if(!urls.size){
   try{const doc=new DOMParser().parseFromString(await(await get(base)).text(),"text/html");
    doc.querySelectorAll("a[href]").forEach(a=>{const u=new URL(a.href);if(u.origin===location.origin&&!/\/(category|tag|author|page)\//.test(u.pathname)&&u.pathname!=="/")urls.add(u.href);});
   }catch(e){audit.push({stage:"homepage-links",reason:String(e)});}
  }
 }
 if(!urls.size)throw Error("تعذر قراءة فهرس الموقع من جلسة المتصفح الحالية. افتح الموقع بصورة طبيعية ثم أعد المحاولة.");
 const pages=[...urls].filter(u=>{try{return new URL(u).origin===location.origin&&!/\/(category|tag|author|page)\//.test(new URL(u).pathname);}catch{return false;}});
 const pattern=/molde|modelagem|esquema de|grade de tamanho|tabela de medidas/i;
 const child=/bebe|crianca|infantil|juvenil|meses|anos|tamanho|medidas/i;
 const paid=/somente para assinantes|exclusivo para assinantes|conteudo exclusivo para assinantes|entrou na assinatura este mes/i;
 const bad=/logo|banner|avatar|facebook|instagram|whatsapp|publicidade|anuncio|gravatar/i;
 const imageUrls=(root,page)=>{const out=[];for(const im of root.querySelectorAll("img")){
  if(bad.test(norm((im.alt||"")+" "+(im.title||"")+" "+im.className)))continue;
  const vals=["data-full-url","data-large-file","data-src","data-lazy-src","src"].map(a=>im.getAttribute(a)).filter(Boolean);
  const ss=im.getAttribute("srcset")||im.getAttribute("data-srcset")||"";if(ss)vals.push(ss.split(",").pop().trim().split(/\s+/)[0]);
  for(const v of vals){const u=new URL(v,page).href;if(new URL(u).origin===location.origin&&!out.includes(u)){out.push(u);break;}}
 }return out;};
 let i=0;
 for(const url of pages){
  if(stop)break;i++;msg.textContent="فحص "+i+" / "+pages.length;
  try{
   const html=await(await get(url)).text(),doc=new DOMParser().parseFromString(html,"text/html");
   const title=doc.querySelector("h1.entry-title,article h1,main h1,h1")?.textContent.trim()||doc.title||url;
   const article=doc.querySelector("article .entry-content,.elementor-widget-theme-post-content,.entry-content,main article,article,main")||doc.body;
   const text=article.textContent||"";
   if(paid.test(norm(text))){audit.push({url,title,status:"excluded",reason:"subscriber-only"});continue;}
   if(!pattern.test(text)||!child.test(text)){audit.push({url,title,status:"excluded",reason:"missing pattern or child-size evidence"});continue;}
   const saved=[];
   for(const iu of imageUrls(article,url).slice(0,80)){
    try{
     const r=await fetch(iu,{credentials:"same-origin"});if(!r.ok||!(r.headers.get("content-type")||"").startsWith("image/"))continue;
     const b=await r.blob();if(b.size<2500||b.size>35*1024*1024)continue;
     const bmp=await createImageBitmap(b);const valid=bmp.width>=240&&bmp.height>=180;bmp.close();if(!valid)continue;
     const ext=(b.type.split("/")[1]||"jpg").replace("jpeg","jpg").replace("svg+xml","svg");
     const path="assets/"+slug(title)+"/"+String(saved.length+1).padStart(2,"0")+"."+ext;add(path,b);saved.push({url:iu,path});
    }catch(e){audit.push({url:iu,status:"image-error",reason:String(e)});}
   }
   if(saved.length<2){audit.push({url,title,status:"excluded",reason:"less than 2 verified images",image_count:saved.length});continue;}
   const cat=cats.slice(0,10).find(x=>x[1].test(norm(title)))?.[0]||cats[10][0];
   const p=cat+"/"+slug(title)+"/index.html";
   const esc=v=>String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
   const gallery=saved.map((x,n)=>'<figure><img src="../../'+x.path+'" alt="'+esc(title)+' - صورة '+(n+1)+'"><figcaption>الصورة '+(n+1)+'</figcaption></figure>').join("");
   add(p,'<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(title)+'</title><style>body{font:16px/1.6 system-ui;max-width:1000px;margin:auto;padding:16px;background:#f7f7f7;color:#17212b}header,figure{background:white;border-radius:10px;padding:12px;margin:12px 0}img{max-width:100%;height:auto;display:block;margin:auto}figcaption{text-align:center;color:#667}</style><header><h1>'+esc(title)+'</h1><p>صور الموديل والباترونات المحفوظة محلياً: '+saved.length+'</p></header>'+gallery+'<p>المصدر الأصلي: <a href="'+esc(url)+'">'+esc(url)+'</a></p></html>');
   models.push({title,url,category:cat,page:p,images:saved.map(x=>x.path),cover_image:saved[0]?.path||null,image_count:saved.length});
   audit.push({url,title,status:"accepted",category:cat,image_count:saved.length});
  }catch(e){audit.push({url,status:"error",reason:String(e)});}
  bar.style.width=Math.round(i/pages.length*100)+"%";
 }
 if(!models.length)throw Error("لم يتم العثور على موديلات مكتملة؛ لن ننشئ ZIP فارغاً.");
 const catalog="<!doctype html><html lang=ar dir=rtl><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>Marlene Mukai Infantil Offline</title><style>body{font:16px system-ui;max-width:900px;margin:auto;padding:18px;background:#f6f7f9}a{display:block;padding:12px;margin:8px;background:white;border-radius:8px}</style><h1>Marlene Mukai – Infantil Offline</h1><p>الموديلات: "+models.length+"</p>"+cats.map(c=>{const xs=models.filter(m=>m.category===c[0]);return xs.length?"<h2>"+c[0]+"</h2>"+xs.map(m=>'<a href="'+m.page+'">'+m.title+" ("+m.image_count+" صور)</a>").join(""):"";}).join("")+"</html>";
 add("index.html",catalog);add("CATALOG/catalog.json",JSON.stringify(models,null,2));add("CATALOG/audit.json",JSON.stringify(audit,null,2));
 add("CATALOG/summary.json",JSON.stringify({pages_discovered:pages.length,pages_checked:i,accepted_models:models.length,verified_images:models.reduce((n,m)=>n+m.image_count,0),excluded:audit.filter(x=>x.status==="excluded").length,errors:audit.filter(x=>x.status==="error").length,stopped:stop},null,2));
 // ZIP store format, CRC-32, no external library required.
 const enc=new TextEncoder(),table=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;table[n]=c>>>0;}
 const crc=b=>{let c=0xffffffff;for(const v of b)c=table[(c^v)&255]^(c>>>8);return(c^0xffffffff)>>>0;};
 const u16=n=>new Uint8Array([n&255,n>>>8&255]),u32=n=>new Uint8Array([n&255,n>>>8&255,n>>>16&255,n>>>24&255]);
 const join=a=>{const o=new Uint8Array(a.reduce((s,x)=>s+x.length,0));let p=0;for(const x of a){o.set(x,p);p+=x.length;}return o;};
 const local=[],central=[];let offset=0;
 for(const [name,value] of files){const nb=enc.encode(name),data=value instanceof Blob?new Uint8Array(await value.arrayBuffer()):enc.encode(value),sum=crc(data);
  const head=join([u32(0x04034b50),u16(20),u16(0x0800),u16(0),u16(0),u16(0),u32(sum),u32(data.length),u32(data.length),u16(nb.length),u16(0),nb]);
  local.push(head,data);central.push(join([u32(0x02014b50),u16(20),u16(20),u16(0x0800),u16(0),u16(0),u16(0),u32(sum),u32(data.length),u32(data.length),u16(nb.length),u16(0),u16(0),u16(0),u16(0),u32(0),u32(offset),nb]));offset+=head.length+data.length;
 }
 const cd=join(central),end=join([u32(0x06054b50),u16(0),u16(0),u16(central.length),u16(central.length),u32(cd.length),u32(offset),u16(0)]);
 const zip=new Blob([...local,cd,end],{type:"application/zip"}),a=document.createElement("a");a.href=URL.createObjectURL(zip);a.download="Marlene-Mukai-Infantil-Offline.zip";a.click();
 msg.textContent="اكتمل: "+models.length+" موديل و"+models.reduce((n,m)=>n+m.image_count,0)+" صورة. بدأ تنزيل ZIP.";
 window.__MMI_RUNNING__=false;
})().catch(e=>{console.error(e);alert("تعذر التجميع: "+e.message);window.__MMI_RUNNING__=false;});