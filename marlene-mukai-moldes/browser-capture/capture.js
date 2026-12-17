(async () => {
'use strict';
const ORIGIN=location.origin, MAX_POSTS=500, sleep=ms=>new Promise(r=>setTimeout(r,ms));
const status=m=>{let n=document.getElementById('mm-capture-status');if(!n){n=document.createElement('div');n.id='mm-capture-status';Object.assign(n.style,{position:'fixed',zIndex:2147483647,bottom:'12px',left:'12px',right:'12px',padding:'12px',background:'#18212f',color:'#fff',font:'14px sans-serif',borderRadius:'10px'});document.body.append(n)}n.textContent='Marlene: '+m};
const clean=s=>(s||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-zA-Z0-9_-]+/g,'-').replace(/^-|-$/g,'').slice(0,80)||'arquivo';
const paid=/assinatura|area de membros|membros|conteudo exclusivo|somente para assinantes|somente assinantes|acesso restrito/i;
const zipFiles={},assets=new Map(),pages=[],seen=new Set();
const addAsset=(raw,folder,label)=>{try{const u=new URL(raw,ORIGIN);if(!/^https?:$/.test(u.protocol)||!(/\.(jpe?g|png|webp|gif|pdf)$/i.test(u.pathname)))return;if(u.origin!==ORIGIN)return;assets.set(u.href,folder+'/'+clean(label||'arquivo')+'.'+u.pathname.split('.').pop().toLowerCase())}catch{}};
const folderFor=s=>{s=(s||'').toLowerCase();if(/vestid/.test(s))return'02-Vestidos';if(/saia/.test(s))return'04-Saias';if(/calca|short|bermuda/.test(s))return'03-Calcas-Shorts';if(/macac|jardineira/.test(s))return'05-Macacoes';if(/casaco|blusa de frio|poncho/.test(s))return'06-Casacos';if(/bebe|body|fralda|enxoval/.test(s))return'07-Bebes';if(/pijama|lingerie|cueca|sutia/.test(s))return'08-Pijamas-Lingerie';if(/chapeu|bolsa|ecobag|acessor/.test(s))return'09-Acessorios';if(/blusa|camisa|regata|camiseta|top/.test(s))return'01-Blusas';return'10-Outros'};
const htmlDoc=(title,content)=>'<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>'+title+'</title><body>'+content+'</body></html>';
status('verificando API pública e mapa do site…');
let apiOK=false;
try{
 const root=await fetch(ORIGIN+'/wp-json/wp/v2/',{credentials:'same-origin'});
 if(root.ok){
  const rootJson=await root.json();const postsEndpoint=rootJson.routes&&rootJson.routes['/wp/v2/posts'];
  if(postsEndpoint){
   apiOK=true;let page=1,total=1,count=0;
   while(page<=total&&count<MAX_POSTS){
    const r=await fetch(ORIGIN+'/wp-json/wp/v2/posts?per_page=100&page='+page+'&_embed=1&status=publish',{credentials:'same-origin'});
    if(!r.ok)break;total=Number(r.headers.get('X-WP-TotalPages')||1);const posts=await r.json();if(!Array.isArray(posts)||!posts.length)break;
    for(const p of posts){
     const title=(p.title&&p.title.rendered||'molde').replace(/<[^>]+>/g,'');
     const content=p.content&&p.content.rendered||'',combined=title+' '+(p.excerpt?.rendered||'')+' '+content.replace(/<[^>]+>/g,' ');
     if(paid.test(combined)){pages.push({title,url:p.link,skipped:'subscription marker'});continue}
     const cats=(p._embedded?.['wp:term']||[]).flat().map(x=>x.name||'').join(' ');
     const folder=folderFor(title+' '+cats),base=folder+'/'+clean(title);
     zipFiles[base+'.html']=htmlDoc(title,content);
     const d=new DOMParser().parseFromString(content,'text/html');
     d.querySelectorAll('img').forEach((im,i)=>{const u=im.getAttribute('src')||im.getAttribute('data-src');if(u)addAsset(u,folder,clean(title)+'-imagem-'+(i+1))});
     d.querySelectorAll('a[href]').forEach((a,i)=>{if(/\.pdf(?:$|[?#])/i.test(a.href))addAsset(a.href,folder,clean(title)+'-pdf-'+(i+1))});
     pages.push({title,url:p.link,category:folder,source:'WordPress REST'});count++;
    }
    status('API pública: '+count+' artigos lidos de até '+MAX_POSTS+'…');page++;await sleep(250);
   }
  }
 }
}catch(e){pages.push({source:'WordPress REST',error:String(e)})}
if(!apiOK){
 status('API indisponível; usando navegação de páginas públicas…');
 const queue=[location.href,ORIGIN+'/tag/molde-gratuito/',ORIGIN+'/tag/modelagem-gratuita/',ORIGIN+'/category/modelagem/'];
 while(queue.length&&seen.size<80){
  const url=queue.shift();if(seen.has(url))continue;seen.add(url);
  try{
   const r=url===location.href?null:await fetch(url,{credentials:'same-origin'});if(r&&!r.ok){pages.push({url,status:r.status});continue}
   const doc=url===location.href?document:new DOMParser().parseFromString(await r.text(),'text/html');
   const body=doc.body?.innerText||'';if(paid.test(body)){pages.push({url,skipped:'subscription marker'});continue}
   const title=doc.querySelector('h1')?.textContent||doc.title||'catalogo',folder=folderFor(title),base=folder+'/'+clean(title);
   zipFiles[base+'.html']='<!doctype html>\n'+doc.documentElement.outerHTML;
   doc.querySelectorAll('img').forEach((im,i)=>{for(const u of [im.currentSrc,im.getAttribute('src'),im.getAttribute('data-src'),im.getAttribute('data-lazy-src')])if(u)addAsset(u,folder,clean(title)+'-img-'+i)});
   doc.querySelectorAll('a[href]').forEach(a=>{try{const u=new URL(a.href,url);if(u.origin!==ORIGIN)return;if(/\.pdf$/i.test(u.pathname))addAsset(u.href,folder,clean(title)+'-pdf');else if(/tag\/|category\/|page\/\d+/i.test(u.pathname)||/molde|vestido|calca|blusa|saia|macac|regata/i.test(a.textContent))queue.push(u.href)}catch{}});
   pages.push({url,title,category:folder});
  }catch(e){pages.push({url,error:String(e)})}
  status('páginas examinadas: '+seen.size+'; recursos: '+assets.size);await sleep(350);
 }
}
if(!window.JSZip){await new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';s.onload=resolve;s.onerror=reject;document.head.append(s)})}
const zip=new JSZip();let ok=0,failed=0;
for(const [url,path] of assets){
 try{const r=await fetch(url,{credentials:'same-origin'});if(!r.ok)throw Error('HTTP '+r.status);zip.file(path,await r.blob());ok++}catch(e){failed++}
 status('arquivos baixados: '+ok+'; falhas: '+failed+'; total: '+assets.size);
}
for(const [p,c] of Object.entries(zipFiles))zip.file('PAGINAS/'+p,c);
zip.file('CATALOGO/relatorio.json',JSON.stringify({capturedAt:new Date().toISOString(),source:ORIGIN,method:apiOK?'WordPress REST público':'páginas públicas',pages,assets:[...assets].map(([url,path])=>({url,path})),downloaded:ok,failed},null,2));
if(!ok){status('nenhum arquivo de imagem/PDF foi baixado. Não foi criado ZIP vazio.');return}
const blob=await zip.generateAsync({type:'blob'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='marlene-mukai-captura-browser.zip';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
status('concluído: '+ok+' arquivos; '+pages.length+' páginas catalogadas. ZIP salvo.');
})().catch(e=>{alert('Marlene capture: '+e);});
