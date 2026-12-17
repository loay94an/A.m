#!/usr/bin/env python3
"""Collect free, public women's garment patterns from marlenemukai.com.br.
Uses normal Chromium navigation; does not bypass challenges, subscriptions or CAPTCHA."""
import asyncio, json, re, zipfile, hashlib
from pathlib import Path
from urllib.parse import urlparse, urljoin
from playwright.async_api import async_playwright
from PIL import Image
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader

SITE = "https://marlenemukai.com.br"
OUT = Path("women-pattern-archive")
IMGDIR = OUT / "IMAGENS"
PDFDIR = OUT / "PDF"
EXCLUDE = re.compile(r"masculin|masculino|homem|infantil|bebe|beb[eê]|juvenil|crianc|criança|unissex|curso|aula|tutorial|ajuste|como fazer|assinatura|exclusivo", re.I)
GARMENT = re.compile(r"blusa|camisa|camiseta|regata|top|cropped|vestido|cal[cç]a|short|bermuda|legging|saia|macac[aã]o|macaquinho|casaco|jaqueta|blazer|cardigan|colete|pijama|lingerie|calcinha|suti[aã]|kimono|robe|body|conjunto", re.I)
BAD = re.compile(r"logo|banner|avatar|autor|author|whatsapp|facebook|instagram|an[uú]ncio|publicidade|icone|ícone", re.I)
def slug(s):
    import unicodedata
    s=unicodedata.normalize("NFKD",s).encode("ascii","ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+","-",s).strip("-")[:85] or "modelo"
async def main():
    OUT.mkdir(exist_ok=True); IMGDIR.mkdir(exist_ok=True); PDFDIR.mkdir(exist_ok=True)
    records=[]; seen=set(); errors=[]
    async with async_playwright() as p:
        browser=await p.chromium.launch(headless=True)
        context=await browser.new_context(locale="pt-BR", viewport={"width":1440,"height":1000},
            user_agent="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131 Safari/537.36")
        # Crawl archive pages concurrently with isolated browser pages.
        archive_urls=[f"{SITE}/category/molde/page/{n}/" for n in range(1,65)]
        archive_urls += [f"{SITE}/category/modelagem/page/{n}/" for n in range(1,72)]
        sem=asyncio.Semaphore(6)
        async def crawl_archive(url):
            async with sem:
                tab=await context.new_page()
                tab.set_default_timeout(18000)
                try:
                    response=await tab.goto(url,wait_until="domcontentloaded",timeout=35000)
                    if not response or response.status!=200:
                        return url, [], {"url":url,"status":response.status if response else None}
                    body=(await tab.locator("body").inner_text())[:4000]
                    if re.search(r"captcha|verify you are human|checking your browser",body,re.I):
                        return url, [], {"url":url,"error":"challenge detected; stopped without bypass"}
                    links=await tab.locator("article a[href], .type-post a[href], .post a[href]").evaluate_all(
                        "els => els.map(a=>({href:a.href,title:(a.innerText||a.getAttribute('title')||'').trim()}))")
                    return url, links, None
                except Exception as e:
                    return url, [], {"url":url,"error":str(e)[:180]}
                finally:
                    await tab.close()
        results=await asyncio.gather(*(crawl_archive(u) for u in archive_urls))
        for n,(archive_url,links,error) in enumerate(results,1):
            if error: errors.append(error)
            for item in links:
                u=item["href"].split("#")[0]
                if urlparse(u).netloc.endswith("marlenemukai.com.br") and u not in seen and not re.search(r"/(category|tag|author|page)/",urlparse(u).path):
                    seen.add(u)
            if n%15==0: print(f"[ARCHIVES] {n}/{len(archive_urls)} pages; unique links={len(seen)}",flush=True)
        page=await context.new_page()
        page.set_default_timeout(18000)
        urls=sorted(seen)
        print(f"[DISCOVERY] unique article URLs={len(urls)}",flush=True)
        for i,u in enumerate(urls,1):
            try:
                resp=await page.goto(u,wait_until="domcontentloaded",timeout=35000)
                if not resp or resp.status!=200: continue
                title=(await page.locator("h1").first.inner_text(timeout=5000)).strip()
                if not GARMENT.search(title) or EXCLUDE.search(title): continue
                article=page.locator("article .entry-content, .entry-content, article").first
                txt=(await article.inner_text(timeout=5000))[:18000]
                if re.search(r"somente para assinantes|conte[uú]do exclusivo para assinantes|molde em tamanho real na assinatura|entrou na assinatura",txt,re.I): continue
                if not re.search(r"esquema de modelagem|molde|modelagem|tamanho|medidas",txt,re.I): continue
                folder=IMGDIR/slug(title); folder.mkdir(parents=True,exist_ok=True)
                imgs=await article.locator("img").evaluate_all("""els=>els.map(i=>({src:i.currentSrc||i.src||i.dataset.src||i.dataset.lazySrc||'',alt:i.alt||'',w:i.naturalWidth||0,h:i.naturalHeight||0}))""")
                candidates=[]; used=set()
                for im in imgs:
                    src=im["src"]
                    if not src.startswith("http") or src in used or im["w"]<220 or im["h"]<160 or BAD.search(im["alt"]): continue
                    used.add(src); candidates.append(im)
                saved=[]
                for k,im in enumerate(candidates,1):
                    try:
                        r=await context.request.get(im["src"],timeout=25000)
                        ct=r.headers.get("content-type","").lower(); data=await r.body()
                        if not r.ok or not ct.startswith("image/") or len(data)<2500: continue
                        ext=".jpg" if "jpeg" in ct else ".png" if "png" in ct else ".webp" if "webp" in ct else ".gif" if "gif" in ct else ".img"
                        dest=folder/f"{k:03d}{ext}"; dest.write_bytes(data)
                        with Image.open(dest) as imcheck:
                            if imcheck.width<220 or imcheck.height<160: dest.unlink(); continue
                            imcheck.verify()
                        saved.append(dest)
                    except Exception: pass
                if len(saved)<2:
                    for f in saved: f.unlink(missing_ok=True)
                    continue
                # Presentation/model image first; remaining original diagrams follow.
                pdf=PDFDIR/(slug(title)+".pdf")
                c=canvas.Canvas(str(pdf),pageCompression=1); pages=0
                for f in saved:
                    try:
                        with Image.open(f) as im:
                            im=im.convert("RGB"); w,h=im.size; scale=min(595.28/w,841.89/h,1)
                            c.setPageSize((w*scale,h*scale)); c.drawImage(ImageReader(im),0,0,w*scale,h*scale); c.showPage(); pages+=1
                    except Exception: pass
                c.save()
                records.append({"title":title,"url":u,"images":len(saved),"pdf_pages":pages,"files":[str(x) for x in saved]})
                print(f"[MODEL {len(records)}] {title}: images={len(saved)} pages={pages}",flush=True)
            except Exception as e: errors.append({"url":u,"error":str(e)[:180]})
        await browser.close()
    (OUT/"catalog.json").write_text(json.dumps(records,ensure_ascii=False,indent=2),encoding="utf-8")
    (OUT/"errors.json").write_text(json.dumps(errors,ensure_ascii=False,indent=2),encoding="utf-8")
    with zipfile.ZipFile("marlene-mukai-women-patterns.zip","w",zipfile.ZIP_DEFLATED) as z:
        for f in OUT.rglob("*"):
            if f.is_file(): z.write(f,f.relative_to(OUT))
        for f in PDFDIR.rglob("*.pdf"): z.write(f,f.relative_to(OUT))
    with zipfile.ZipFile("marlene-mukai-women-patterns.zip") as z:
        assert z.testzip() is None
    print(f"[SUMMARY] women_models={len(records)} images={sum(x['images'] for x in records)} pdf_pages={sum(x['pdf_pages'] for x in records)} errors={len(errors)}",flush=True)
    if not records: raise SystemExit("No complete public women's models captured; no success claimed.")
if __name__=="__main__": asyncio.run(main())
