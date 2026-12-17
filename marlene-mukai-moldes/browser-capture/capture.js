(async () => {
  'use strict';
  const ORIGIN = location.origin;
  const MAX_PAGES = 60;
  const WAIT_MS = 700;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const say = m => { let n=document.getElementById('mm-capture-status'); if(!n){n=document.createElement('div');n.id='mm-capture-status';Object.assign(n.style,{position:'fixed',zIndex:2147483647,bottom:'12px',left:'12px',right:'12px',padding:'12px',background:'#18212f',color:'#fff',font:'14px sans-serif',borderRadius:'10px',boxShadow:'0 3px 16px #0008'});document.body.append(n)} n.textContent='Marlene capture: '+m; };
  const clean = s => (s||'').normalize('NFKD').replace(/[\\u0300-\\u036f]/g,'').replace(/[^a-zA-Z0-9_-]+/g,'-').replace(/^-|-$/g,'').slice(0,90)||'arquivo';
  const freeText = /assinatura|area de membros|membros|conteudo exclusivo|somente para assinantes|somente assinantes|acesso restrito/i;
  const pageQueue=[location.href], seenPages=new Set(), assets=new Map(), pages=[];
  const addAsset=(url,path)=>{try{const u=new URL(url,ORIGIN);if(u.origin!==ORIGIN||!(/\\.(jpe?g|png|webp|gif|pdf)(?:$|[?#])/i.test(u.pathname+u.search)))return;assets.set(u.href,path)}catch{}};
  const imageCandidates = img => {
    const out=[img.currentSrc,img.src,img.dataset.src,img.dataset.lazySrc,img.dataset.original,img.dataset.full];
    (img.getAttribute('srcset')||img.getAttribute('data-srcset')||'').split(',').forEach(x=>out.push(x.trim().split(/\\s+/)[0]));
    return out.filter(Boolean);
  };
  say('فحص صفحات الباترونات العامة…');
  while(pageQueue.length && seenPages.size<MAX_PAGES){
    const url=pageQueue.shift(); if(seenPages.has(url))continue; seenPages.add(url);
    let doc;
    try{
      if(url===location.href) doc=document;
      else {const r=await fetch(url,{credentials:'same-origin'});if(!r.ok){pages.push({url,status:r.status});continue}doc=new DOMParser().parseFromString(await r.text(),'text/html')}
      const body=(doc.body?.innerText||'').slice(0,30000);
      if(freeText.test(body)){pages.push({url,skipped:'subscription marker'});continue}
      const title=doc.querySelector('h1')?.textContent||doc.title||'molde';
      pages.push({url,title});
      const folder='paginas/'+clean(title);
      const html='<!doctype html>\n'+doc.documentElement.outerHTML;
      window.__mmZipFiles ||= {};
      window.__mmZipFiles[folder+'/pagina.html']=html;
      doc.querySelectorAll('img').forEach(img=>imageCandidates(img).forEach((u,i)=>addAsset(u,folder+'/imagem-'+clean(img.alt||'figura')+'-'+i)));
      doc.querySelectorAll('a[href]').forEach(a=>{
        const href=new URL(a.href,url);
        if(href.origin!==ORIGIN)return;
        if(/\\.pdf(?:$|[?#])/i.test(href.pathname))addAsset(href.href,folder+'/arquivo-original.pdf');
        else if(href.pathname!==new URL(url).pathname && /\\/(\\d{4}\\/\\d{2}\\/)?[^/]+\\/$/.test(href.pathname) && /mold|molde|vestido|calca|blusa|saia|macacao|macacao|camiseta/i.test(a.textContent+' '+href.pathname)) pageQueue.push(href.href);
      });
      doc.querySelectorAll('link[rel="next"],a.next.page-numbers').forEach(a=>{if(a.href&&new URL(a.href).origin===ORIGIN)pageQueue.push(a.href)});
    }catch(e){pages.push({url,error:String(e)})}
    say('صفحات مفحوصة: '+seenPages.size+' — ملفات مرشحة: '+assets.size);
    await sleep(WAIT_MS);
  }
  if(!window.JSZip){await new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';s.onload=resolve;s.onerror=reject;document.head.append(s)})}
  const zip=new JSZip();let ok=0,failed=0;
  for(const [path,url] of assets){
    try{const r=await fetch(url,{credentials:'same-origin'});if(!r.ok)throw Error('HTTP '+r.status);const blob=await r.blob();const ext=new URL(url).pathname.split('.').pop().toLowerCase();zip.file(path+'.'+ext,blob);ok++}
    catch(e){failed++}
    say('تنزيل الملفات: '+ok+' ناجح، '+failed+' تعذر — '+assets.size+' إجمالاً');
  }
  Object.entries(window.__mmZipFiles||{}).forEach(([p,c])=>zip.file(p,c));
  zip.file('CATALOGO/relatorio.json',JSON.stringify({capturedAt:new Date().toISOString(),source:location.origin,pages,assets:[...assets].map(([url,path])=>({url,path})),downloaded:ok,failed},null,2));
  if(!ok){say('لم يتم تنزيل ملفات. افتح صفحة عامة تعمل في المتصفح ثم أعد المحاولة.');return}
  const blob=await zip.generateAsync({type:'blob'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='marlene-mukai-captura-browser.zip';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  say('اكتمل: '+ok+' ملفاً. راجع ZIP وارفعه للمستودع أو أرسله هنا.');
})().catch(e=>alert('Marlene capture: '+e));
