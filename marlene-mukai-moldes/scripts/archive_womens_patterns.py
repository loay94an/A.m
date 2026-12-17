#!/usr/bin/env python3
"""Collect public women's garment patterns with auditable diagnostics."""
from __future__ import annotations
import concurrent.futures, hashlib, json, re, time, unicodedata
from pathlib import Path
from urllib.parse import urljoin, urlparse
import requests
from bs4 import BeautifulSoup
from PIL import Image
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader
from pypdf import PdfReader

SITE = "https://marlenemukai.com.br/"
ROOT = Path("women-pattern-archive")
IMG = ROOT / "IMAGENS"
PDF = ROOT / "PDF"
HEADERS = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131 Safari/537.36", "Accept-Language": "pt-BR,pt;q=0.9"}
GARMENT = re.compile(r"blusa|camisa|camiseta|regata|top|cropped|vestido|cal[cç]a|short|bermuda|legging|saia|macac[aã]o|macaquinho|jardineira|casaco|jaqueta|blazer|cardigan|colete|pijama|lingerie|calcinha|suti[aã]|kimono|robe|body|conjunto", re.I)
EXCLUDE = re.compile(r"masculin|masculino|homem|infantil|beb[eê]|juvenil|crian[cç]|unissex|curso|aula|tutorial|assinatura|exclusivo|moldes? prontos para venda", re.I)
BAD = re.compile(r"logo|banner|avatar|autor|author|whatsapp|facebook|instagram|publicidade|an[uú]ncio|icone|ícone", re.I)
PATTERN = re.compile(r"molde|modelagem|esquema|corte|tabela de medidas|grade de tamanhos|frente|costas|manga", re.I)
PAID = re.compile(r"somente para assinantes|conte[uú]do exclusivo para assinantes|dispon[ií]vel apenas para assinantes|moldes? em tamanho real.{0,80}assinatura", re.I)

def norm(s):
    s = unicodedata.normalize("NFKD", s or "")
    return "".join(c for c in s if not unicodedata.combining(c)).lower()

def slug(s):
    s = norm(s)
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")[:75] or "modelo"

def get(url, timeout=22):
    try:
        r = requests.get(url, headers=HEADERS, timeout=timeout)
        if r.status_code != 200:
            return None, f"http_{r.status_code}"
        return r, None
    except requests.RequestException as e:
        return None, type(e).__name__ + ": " + str(e)[:120]

def discover():
    urls = []
    for sm in (urljoin(SITE, "wp-sitemap.xml"), urljoin(SITE, "sitemap_index.xml"), urljoin(SITE, "post-sitemap.xml")):
        r, err = get(sm)
        if not r or "<" not in r.text[:100]:
            continue
        soup = BeautifulSoup(r.content, "xml")
        locs = [x.get_text(strip=True) for x in soup.find_all("loc")]
        if soup.find("sitemapindex"):
            # Only fetch WordPress post/article sitemaps. The previous broad
            # "sitemap" match also included pages, attachments and media URLs,
            # producing thousands of non-article URLs and zero pattern models.
            post_maps = [
                loc for loc in locs
                if re.search(r"(?:wp-sitemap-posts-post-\\d+|post-sitemap(?:-\\d+)?)\\.xml(?:$|\\?)", urlparse(loc).path, re.I)
            ]
            for loc in post_maps:
                child, _ = get(loc)
                if child:
                    cs = BeautifulSoup(child.content, "xml")
                    urls.extend(x.get_text(strip=True) for x in cs.find_all("loc"))
        else:
            # A direct post sitemap is safe; reject other sitemap types.
            if re.search(r"(?:wp-sitemap-posts-post-\\d+|post-sitemap(?:-\\d+)?)\\.xml(?:$|\\?)", urlparse(sm).path, re.I):
                urls.extend(locs)
        if urls:
            break
    urls = list(dict.fromkeys(u for u in urls if urlparse(u).netloc.endswith("marlenemukai.com.br") and not any(x in urlparse(u).path for x in ("/category/","/tag/","/author/","/page/"))))
    if urls:
        return urls, "sitemap"
    # Fallback: collect article links from the site's public category archives.
    found = set()
    archives = [f"{SITE}category/molde/page/{i}/" for i in range(1, 65)] + [f"{SITE}category/modelagem/page/{i}/" for i in range(1, 72)]
    def archive(url):
        r, err = get(url)
        if not r: return []
        soup = BeautifulSoup(r.text, "html.parser")
        return [urljoin(url, a.get("href","").split("#")[0]) for a in soup.select("article a[href], .type-post a[href], .post a[href]")]
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        for links in pool.map(archive, archives):
            for u in links:
                p = urlparse(u)
                if p.netloc.endswith("marlenemukai.com.br") and not any(x in p.path for x in ("/category/","/tag/","/author/","/page/")):
                    found.add(u)
    return sorted(found), "category-fallback"

def parse_images(article, page_url):
    out, seen = [], set()
    for im in article.find_all("img"):
        meta = " ".join([im.get("alt",""), im.get("title",""), " ".join(im.get("class",[]))])
        parent = im.find_parent(["figure"])
        if parent:
            meta += " " + parent.get_text(" ", strip=True)
        if BAD.search(meta):
            continue
        candidates = []
        for key in ("data-full-url","data-large-file","data-src","data-lazy-src","src"):
            if im.get(key): candidates.append(im.get(key))
        srcset = im.get("srcset") or im.get("data-srcset") or ""
        for part in srcset.split(","):
            bits = part.strip().split()
            if bits: candidates.append(bits[0])
        # Prefer the largest explicitly listed source, then the normal image URL.
        for raw in candidates:
            u = urljoin(page_url, raw.strip())
            p = urlparse(u)
            if p.scheme in ("http","https") and p.netloc.endswith("marlenemukai.com.br") and u not in seen:
                seen.add(u); out.append((u, meta)); break
    return out

def handle(url):
    r, err = get(url, timeout=30)
    if not r:
        return {"url":url,"status":"error","reason":err}
    if "html" not in r.headers.get("content-type","text/html").lower():
        return {"url":url,"status":"skip","reason":"not_html"}
    soup = BeautifulSoup(r.text, "html.parser")
    title_node = soup.select_one("h1.entry-title, article h1, main h1, h1")
    title = title_node.get_text(" ",strip=True) if title_node else ""
    article = soup.select_one("article .entry-content, .entry-content, .elementor-widget-theme-post-content, main article, article")
    if not title or not article:
        return {"url":url,"title":title,"status":"skip","reason":"missing_title_or_article"}
    if EXCLUDE.search(title):
        return {"url":url,"title":title,"status":"skip","reason":"excluded_non_womens_or_paid_title"}
    if not GARMENT.search(title):
        return {"url":url,"title":title,"status":"skip","reason":"title_not_garment"}
    text = article.get_text(" ",strip=True)
    if PAID.search(text):
        return {"url":url,"title":title,"status":"skip","reason":"subscriber_only"}
    if not PATTERN.search(text):
        return {"url":url,"title":title,"status":"skip","reason":"no_pattern_evidence"}
    candidates = parse_images(article,url)
    if len(candidates) < 2:
        return {"url":url,"title":title,"status":"skip","reason":f"only_{len(candidates)}_image_candidates"}
    ident = hashlib.sha1(url.encode()).hexdigest()[:8]
    stem = slug(title) + "-" + ident
    folder = IMG / stem
    folder.mkdir(parents=True,exist_ok=True)
    saved, image_errors = [], []
    def fetch_and_validate(item):
        n, (image_url, meta) = item
        try:
            ir, ie = get(image_url, timeout=18)
            if not ir:
                return None, ie
            mime = ir.headers.get("content-type","").split(";")[0].lower()
            if not mime.startswith("image/") or len(ir.content) < 2500:
                return None, None
            ext = { "image/jpeg":".jpg", "image/png":".png", "image/webp":".webp", "image/gif":".gif" }.get(mime, Path(urlparse(image_url).path).suffix or ".img")
            dest = folder / f"{n:03d}{ext}"
            dest.write_bytes(ir.content)
            with Image.open(dest) as check:
                if check.width < 220 or check.height < 160:
                    dest.unlink(missing_ok=True)
                    return None, None
                check.verify()
            return dest, None
        except Exception as e:
            return None, type(e).__name__
    # Fetch images concurrently; preserve article order through numbered filenames.
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as image_pool:
        for dest, error in image_pool.map(fetch_and_validate, enumerate(candidates, 1)):
            if dest:
                saved.append(dest)
            elif error:
                image_errors.append(error)
    if len(saved) < 2:
        for f in saved: f.unlink(missing_ok=True)
        return {"url":url,"title":title,"status":"skip","reason":f"only_{len(saved)}_verified_images","image_errors":image_errors[:5]}
    target = PDF / f"{stem}.pdf"
    target.parent.mkdir(parents=True,exist_ok=True)
    c = canvas.Canvas(str(target),pageCompression=1)
    pages = 0
    for f in saved:
        with Image.open(f) as im:
            im = im.convert("RGB")
            w,h = im.size
            scale = min(595.28/w,841.89/h,1)
            c.setPageSize((w*scale,h*scale))
            c.drawImage(ImageReader(im),0,0,width=w*scale,height=h*scale)
            c.showPage(); pages += 1
    c.save()
    if pages < 2 or len(PdfReader(str(target),strict=False).pages) != pages:
        target.unlink(missing_ok=True)
        return {"url":url,"title":title,"status":"error","reason":"pdf_validation_failed"}
    return {"url":url,"title":title,"status":"accepted","images":len(saved),"pages":pages,"pdf":str(target),"image_errors":image_errors[:5]}

def main():
    IMG.mkdir(parents=True,exist_ok=True); PDF.mkdir(parents=True,exist_ok=True)
    urls, source = discover()
    print(f"[DISCOVERY] source={source} unique_urls={len(urls)}",flush=True)
    results = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        futures = {pool.submit(handle,u):u for u in urls}
        total = len(futures)
        for i,f in enumerate(concurrent.futures.as_completed(futures),1):
            try: results.append(f.result())
            except Exception as e: results.append({"url":futures[f],"status":"error","reason":type(e).__name__+": "+str(e)[:180]})
            if i % 20 == 0 or i == total:
                accepted = sum(x.get("status")=="accepted" for x in results)
                errors = sum(x.get("status")=="error" for x in results)
                print(f"[PROGRESS] {i}/{total} accepted={accepted} errors={errors}",flush=True)
    results.sort(key=lambda x:(x.get("title","").casefold(),x.get("url","")))
    (ROOT/"catalog.json").write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding="utf-8")
    summary = {"discovery_source":source,"urls_discovered":len(urls),"models_accepted":sum(x.get("status")=="accepted" for x in results),"skipped":sum(x.get("status")=="skip" for x in results),"errors":sum(x.get("status")=="error" for x in results),"images":sum(x.get("images",0) for x in results),"pages":sum(x.get("pages",0) for x in results)}
    (ROOT/"summary.json").write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding="utf-8")
    reason_counts = {}
    for item in results:
        if item.get("status") in ("skip", "error"):
            reason = item.get("reason", "unknown")
            reason_counts[reason] = reason_counts.get(reason, 0) + 1
    summary["reason_counts"] = dict(sorted(reason_counts.items(), key=lambda kv: (-kv[1], kv[0]))[:20])
    print("[SUMMARY] "+json.dumps(summary,ensure_ascii=False),flush=True)
    if summary["models_accepted"] == 0:
        raise SystemExit("No verified public women's pattern models captured; see catalog.json for per-URL reasons.")

if __name__ == "__main__":
    main()
