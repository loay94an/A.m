#!/usr/bin/env python3
"""Multi-route public image retrieval test for one free Marlene Mukai children's pattern."""
import io, json, re, time, zipfile, html
from pathlib import Path
from urllib.parse import urljoin, urlparse, quote, unquote
import requests
from bs4 import BeautifulSoup
from PIL import Image
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import ImageReader
from pypdf import PdfReader

BASE = "https://marlenemukaimoldeinfantil.com.br/"
PAGE = urljoin(BASE, "blusa-moletom-com-capuz/")
OUT = Path("child-pattern-test")
IMGDIR = OUT / "images"
IMGDIR.mkdir(parents=True, exist_ok=True)
SIZES = [1,2,4,6,8,10,12,14]
HEADERS = {"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36","Accept-Language":"pt-BR,pt;q=0.9,en;q=0.8"}
session = requests.Session()
session.headers.update(HEADERS)
attempts = []

def request(url, timeout=25, headers=None):
    try:
        r=session.get(url, timeout=timeout, headers=headers or {})
        attempts.append({"url":url,"status":r.status_code,"bytes":len(r.content),"content_type":r.headers.get("Content-Type","")})
        r.raise_for_status()
        return r
    except Exception as e:
        attempts.append({"url":url,"error":f"{type(e).__name__}: {e}"})
        return None

def parse_bing_images(query):
    url="https://www.bing.com/images/search?q="+quote(query)
    r=request(url, timeout=35)
    found=[]
    if not r: return found
    soup=BeautifulSoup(r.text,"html.parser")
    for node in soup.select("a.iusc"):
        raw=node.get("m")
        if not raw: continue
        try:
            meta=json.loads(html.unescape(raw))
        except Exception:
            continue
        src=meta.get("murl")
        thumb=meta.get("turl")
        title=meta.get("t") or node.get("aria-label") or ""
        if src: found.append({"url":src,"title":title,"via":"bing_original"})
        if thumb: found.append({"url":thumb,"title":title,"via":"bing_thumbnail"})
    return found

def parse_ddg_images(query):
    url="https://html.duckduckgo.com/html/?q="+quote(query)
    r=request(url, timeout=35)
    found=[]
    if not r: return found
    soup=BeautifulSoup(r.text,"html.parser")
    for node in soup.select("a.result__a, a.result__url"):
        href=node.get("href","")
        m=re.search(r"uddg=([^&]+)",href)
        if m:
            target=unquote(m.group(1))
            if re.search(r"\.(?:jpe?g|png|webp)(?:[?#]|$)",target,re.I):
                found.append({"url":target,"title":node.get_text(" ",strip=True),"via":"ddg_result"})
    # DDG may expose image URLs in redirect parameters or page metadata.
    for value in re.findall(r'https?[^"\s<>]+\\.(?:jpg|jpeg|png|webp)(?:\?[^"\s<>]*)?',r.text,re.I):
        found.append({"url":html.unescape(value.replace("\\u0026","&")),"title":"","via":"ddg_embedded"})
    return found

def parse_google_images(query):
    url="https://www.google.com/search?tbm=isch&q="+quote(query)
    r=request(url, timeout=35)
    found=[]
    if not r: return found
    for raw in re.findall(r'https?[^"\s<>]+\\.(?:jpg|jpeg|png|webp)(?:\?[^"\s<>]*)?',r.text,re.I):
        found.append({"url":html.unescape(raw.replace("\\u0026","&")),"title":"","via":"google_images"})
    return found

def is_relevant_host(url):
    host=(urlparse(url).hostname or "").lower()
    return (host.endswith("marlenemukaimoldeinfantil.com.br") or host.endswith("wp.com") or
            host.endswith("wordpress.com") or "gravatar" not in host)

def discover(query):
    all_found=[]
    for parser in (parse_bing_images, parse_ddg_images, parse_google_images):
        try:
            all_found.extend(parser(query))
        except Exception as e:
            attempts.append({"route":parser.__name__,"error":str(e)})
    seen=set(); out=[]
    for x in all_found:
        u=x["url"]
        if u not in seen and u.startswith("http") and is_relevant_host(u):
            seen.add(u); out.append(x)
    return out

def valid_image(url):
    r=request(url, timeout=40, headers={"Referer":PAGE,"Accept":"image/avif,image/webp,image/apng,image/*,*/*;q=0.8"})
    if not r: return None
    if not r.headers.get("Content-Type","").lower().startswith("image/"): return None
    try:
        im=Image.open(io.BytesIO(r.content)); im.verify()
        im=Image.open(io.BytesIO(r.content))
        if im.width < 180 or im.height < 120: return None
        return r.content, im.format, im.size
    except Exception:
        return None

def download_best(candidates, label):
    # Prefer original source URLs; thumbnails are a last resort and are marked as such.
    candidates=sorted(candidates,key=lambda x: (x["via"]=="bing_thumbnail", "wp.com" not in (urlparse(x["url"]).hostname or "")))
    errors=[]
    for item in candidates[:30]:
        routes=[(item["url"],item["via"])]
        parsed=urlparse(item["url"])
        if parsed.scheme in ("http","https"):
            encoded=quote(parsed.netloc+parsed.path+(("?"+parsed.query) if parsed.query else ""),safe="")
            routes.extend([
                ("https://images.weserv.nl/?url="+encoded,"weserv_proxy"),
                ("https://wsrv.nl/?url="+encoded,"wsrv_proxy")
            ])
        for url,via in routes:
            result=valid_image(url)
            if result:
                data,fmt,size=result
                return {"data":data,"format":fmt,"size":size,"url":item["url"],"via":via,"candidate_title":item.get("title","")}
            errors.append(url)
    raise RuntimeError(f"No valid image found for {label}; candidates={len(candidates)}; attempted={len(errors)}; recent_network_attempts={json.dumps(attempts[-30:],ensure_ascii=False)}")

# Route 1: direct HTML / WordPress API / public reader. The site is known to return 403
# from some hosted runners, so route 2 searches public image indexes for the same public assets.
page_html=None
for url in (PAGE, "https://www.marlenemukaimoldeinfantil.com.br/blusa-moletom-com-capuz/"):
    r=request(url)
    if r and "<html" in r.text.lower():
        page_html=r.text; break
if page_html is None:
    for url in (
        "https://marlenemukaimoldeinfantil-com-br.translate.goog/blusa-moletom-com-capuz/?_x_tr_sl=pt&_x_tr_tl=en&_x_tr_hl=en",
        "https://public-api.wordpress.com/rest/v1.1/sites/marlenemukaimoldeinfantil.com.br/posts/slug:blusa-moletom-com-capuz",
        "https://r.jina.ai/http://marlenemukaimoldeinfantil.com.br/blusa-moletom-com-capuz/",
        "https://r.jina.ai/https://marlenemukaimoldeinfantil.com.br/blusa-moletom-com-capuz/"
    ):
        r=request(url,timeout=45)
        if r and len(r.text)>1000:
            if "json" in r.headers.get("Content-Type","").lower():
                try: page_html=r.json().get("content","")
                except Exception: pass
            else: page_html=r.text
            if page_html: break

article_imgs=[]
if page_html:
    soup=BeautifulSoup(page_html,"html.parser")
    article=soup.find("article") or soup.find("main") or soup
    for img in article.find_all("img"):
        alt=" ".join(img.get("alt","").split())
        src=img.get("data-full-url") or img.get("data-large-file") or img.get("data-orig-file") or img.get("data-src") or img.get("src")
        if src and not src.startswith("data:"):
            article_imgs.append({"url":urljoin(PAGE,src),"title":alt,"via":"direct_html","alt":alt})

# Image-search routes for presentation image and each explicit age-size pattern.
cover_candidates=[x for x in article_imgs if not re.search(r"\b(?:tabela|size|tamanho)\b",x.get("alt",""),re.I)]
cover_candidates += discover('site:marlenemukaimoldeinfantil.com.br "Blusa moletom com capuz bolso canguru"')
if not cover_candidates:
    cover_candidates += discover('"Blusa moletom com capuz bolso canguru" Marlene Mukai infantil')
cover=download_best(cover_candidates,"presentation image")
records=[("cover",None,cover)]

for size in SIZES:
    matches=[]
    for x in article_imgs:
        if re.search(rf"blusa\s+capuz\s+moletom\s*{size}\b",x.get("alt",""),re.I):
            matches.append(x)
    query=f'site:marlenemukaimoldeinfantil.com.br "blusa capuz moletom {size}"'
    matches += discover(query)
    if not matches:
        matches += discover(f'"blusa capuz moletom {size}" Marlene Mukai')
    # Prefer candidates whose indexed title contains the exact size and original wp uploads.
    matches.sort(key=lambda x:(str(size) not in x.get("title","").lower(), "bing_thumbnail" in x.get("via","")))
    result=download_best(matches,f"pattern size {size}")
    records.append(("pattern",size,result))

# Include the measurement table only when found as a clearly labeled public image.
table_candidates=[x for x in article_imgs if re.search(r"tabela.*(modelagem|confec|medida)",x.get("alt",""),re.I)]
if not table_candidates:
    table_candidates=discover('site:marlenemukaimoldeinfantil.com.br "Tabela usada na modelagem deste post" blusa')
table_result=None
if table_candidates:
    try: table_result=download_best(table_candidates,"size table")
    except Exception: table_result=None
if table_result: records.append(("size_table",None,table_result))

downloaded=[]
for i,(kind,size,item) in enumerate(records,1):
    ext={"JPEG":"jpg"}.get(item["format"],item["format"].lower())
    name=f"{i:02d}_{kind}"+(f"_size-{size}" if size else "")+f".{ext}"
    (IMGDIR/name).write_bytes(item["data"])
    downloaded.append({"kind":kind,"size":size,"file":str(Path("images")/name),"bytes":len(item["data"]),
        "width":item["size"][0],"height":item["size"][1],"format":item["format"],"source_url":item["url"],"download_route":item["via"]})

pdf_path=OUT/"blusa-moletom-com-capuz-infantil.pdf"
pw,ph=A4
pdf=canvas.Canvas(str(pdf_path),pagesize=A4)
for item in downloaded:
    im=Image.open(OUT/item["file"]).convert("RGB"); iw,ih=im.size
    scale=min((pw-36)/iw,(ph-36)/ih); w,h=iw*scale,ih*scale
    pdf.drawImage(ImageReader(im),(pw-w)/2,(ph-h)/2,width=w,height=h,preserveAspectRatio=True,anchor="c")
    pdf.showPage()
pdf.save()
reader=PdfReader(str(pdf_path))
assert len(reader.pages)==len(downloaded)
assert [x["size"] for x in downloaded if x["kind"]=="pattern"]==SIZES

report={"status":"success","title":"Blusa moletom com capuz bolso canguru","source_page":PAGE,
"expected_pattern_sizes_years":SIZES,"downloaded_pattern_sizes_years":[x["size"] for x in downloaded if x["kind"]=="pattern"],
"presentation_images":sum(x["kind"]=="cover" for x in downloaded),"pattern_images":sum(x["kind"]=="pattern" for x in downloaded),
"size_table_images":sum(x["kind"]=="size_table" for x in downloaded),"total_images":len(downloaded),
"pdf_pages":len(reader.pages),"pdf_bytes":pdf_path.stat().st_size,"images":downloaded,"attempts":attempts}
(OUT/"report.json").write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding="utf-8")
zip_path=Path("marlene-mukai-child-model-test.zip")
with zipfile.ZipFile(zip_path,"w",zipfile.ZIP_DEFLATED) as z:
    z.write(pdf_path,pdf_path.name); z.write(OUT/"report.json","report.json")
    for x in downloaded: z.write(OUT/x["file"],x["file"])
with zipfile.ZipFile(zip_path) as z:
    assert z.testzip() is None
    assert len(z.namelist())==len(downloaded)+2
print(json.dumps({k:v for k,v in report.items() if k not in ("images","attempts")},ensure_ascii=False,indent=2))
print("ROUTES:",json.dumps(attempts,ensure_ascii=False))
