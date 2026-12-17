#!/usr/bin/env python3
"""Archive only public Marlene Mukai pages that demonstrably contain a garment pattern."""
from __future__ import annotations
import argparse, csv, json, re, time, unicodedata, zipfile, xml.etree.ElementTree as ET
from pathlib import Path
from urllib.parse import urljoin, urlparse
import requests
from bs4 import BeautifulSoup
from PIL import Image
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

SITE = "https://marlenemukai.com.br/"
HEADERS = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131 Safari/537.36",
           "Accept-Language": "pt-BR,pt;q=0.9"}
EXCLUDED = ("somente para assinantes", "conteudo exclusivo para assinantes",
            "conteúdo exclusivo para assinantes", "moldes em tamanho real disponivel na assinatura",
            "moldes em tamanho real disponível na assinatura")
# Require BOTH explicit pattern language and construction/size evidence.
PATTERN_TERMS = ("esquema de modelagem", "molde gratuito", "molde gratis", "molde", "modelagem")
DETAIL_TERMS = ("tabela de medidas", "medidas", "tamanhos", "tamanho", "frente", "costas",
                "manga", "corte", "grade")
GARMENT_TERMS = ("blusa","camisa","camiseta","regata","top","vestido","calca","calça","short",
                 "bermuda","legging","saia","macacao","macacão","macaquinho","jardineira",
                 "casaco","jaqueta","blazer","cardigan","pijama","lingerie","colete","conjunto",
                 "body","cropped","kimono","robe")
BAD_IMAGE_TERMS = ("logo","banner","avatar","autor","author","whatsapp","facebook","instagram",
                   "publicidade","anuncio","anúncio","comentario","comentário","icone","ícone")
CATEGORIES = [
 ("01-Blusas", ("blusa","camisa","camiseta","regata","top","cropped")),
 ("02-Vestidos", ("vestido",)),
 ("03-Calcas-Shorts", ("calça","calca","short","bermuda","legging")),
 ("04-Saias", ("saia",)),
 ("05-Macacoes", ("macacão","macacao","macaquinho","jardineira")),
 ("06-Casacos", ("casaco","jaqueta","blazer","cardigan","parka","sobretudo","colete")),
 ("07-Infantil-Bebes", ("infantil","bebê","bebe","juvenil","criança")),
 ("08-Pijamas-Lingerie", ("pijama","lingerie","cueca","calcinha","sutiã","sutia")),
 ("09-Acessorios", ("bolsa","chapéu","chapeu","acessório","acessorio","fantasia")),
]
def norm(s):
    s=unicodedata.normalize("NFKD",s or "")
    return "".join(c for c in s if not unicodedata.combining(c)).lower()
def slug(s):
    return re.sub(r"[^a-z0-9]+","-",norm(s)).strip("-")[:90] or "modelo"
def get(session,url):
    try:
        r=session.get(url,timeout=35)
        if r.status_code != 200:
            print(f"[HTTP-SKIP] status={r.status_code} url={url}",flush=True)
            return None
        return r
    except requests.RequestException as e:
        print(f"[REQUEST-ERROR] {url}: {e}",flush=True)
        return None
def sitemap_urls(session):
    todo=[urljoin(SITE,"wp-sitemap.xml"),urljoin(SITE,"sitemap_index.xml"),urljoin(SITE,"post-sitemap.xml")]
    seen=set(); posts=[]
    while todo:
        u=todo.pop(0)
        if u in seen: continue
        seen.add(u); r=get(session,u)
        if not r or ("xml" not in r.headers.get("content-type","").lower() and "<urlset" not in r.text and "<sitemapindex" not in r.text): continue
        try: root=ET.fromstring(r.content)
        except ET.ParseError as e:
            print(f"[SITEMAP-ERROR] {u}: {e}",flush=True); continue
        tag=root.tag.rsplit("}",1)[-1].lower()
        locs=[n.text.strip() for n in root.iter() if n.tag.rsplit("}",1)[-1].lower()=="loc" and n.text]
        if tag=="sitemapindex":
            todo.extend(v for v in locs if "post" in v.lower() or "sitemap" in v.lower())
        elif tag=="urlset":
            for v in locs:
                p=urlparse(v)
                if p.netloc.endswith("marlenemukai.com.br") and p.path not in ("/","/feed/") and not any(x in p.path for x in ("/category/","/tag/","/author/","/page/")):
                    if v not in posts: posts.append(v)
        else: print(f"[SITEMAP-SKIP] unknown root={tag} url={u}",flush=True)
        time.sleep(.15)
    return posts
def category(title):
    t=norm(title)
    for name,words in CATEGORIES:
        if any(norm(w) in t for w in words): return name
    return "10-Outros"
def image_candidates(body,page_url):
    out=[]
    for im in body.select("img"):
        meta=" ".join([im.get("alt",""),im.get("title",""),im.get("class","") if isinstance(im.get("class"),str) else " ".join(im.get("class",[]))])
        parent=im.find_parent(["figure","a"])
        if parent:
            meta += " " + parent.get_text(" ",strip=True)
        if any(norm(x) in norm(meta) for x in BAD_IMAGE_TERMS): continue
        vals=[]
        for attr in ("data-full-url","data-large-file","data-src","data-lazy-src","src"):
            if im.get(attr): vals.append(im[attr])
        srcset=im.get("srcset") or im.get("data-srcset")
        if srcset:
            parsed=[]
            for part in srcset.split(","):
                bits=part.strip().split()
                if bits:
                    m=re.search(r"(\d+)(w|x)$",bits[1]) if len(bits)>1 else None
                    parsed.append((int(m.group(1)) if m else 0,bits[0]))
            vals.extend([u for _,u in sorted(parsed,reverse=True)])
        for val in vals:
            u=urljoin(page_url,val.strip()); p=urlparse(u)
            if p.scheme in ("http","https") and p.netloc.endswith("marlenemukai.com.br") and u not in [x[0] for x in out]:
                out.append((u,meta)); break
    return out
def download(session,url,dest):
    r=get(session,url)
    if not r or not r.headers.get("content-type","").lower().startswith("image/") or len(r.content)<3000: return None
    dest.parent.mkdir(parents=True,exist_ok=True)
    ext={"image/jpeg":".jpg","image/png":".png","image/webp":".webp","image/gif":".gif"}.get(r.headers["content-type"].split(";")[0].lower(),Path(urlparse(url).path).suffix or ".img")
    p=dest.with_suffix(ext); p.write_bytes(r.content)
    try:
        with Image.open(p) as im:
            if im.width<220 or im.height<160: raise ValueError("too small")
            im.verify()
    except Exception:
        p.unlink(missing_ok=True); return None
    return p
def make_pdf(paths,target):
    target.parent.mkdir(parents=True,exist_ok=True)
    c=canvas.Canvas(str(target),pageCompression=1); n=0
    for p in paths:
        try:
            with Image.open(p) as im:
                im=im.convert("RGB"); w,h=im.size; scale=min(595.28/w,841.89/h,1)
                c.setPageSize((w*scale,h*scale)); c.drawImage(ImageReader(im),0,0,width=w*scale,height=h*scale); c.showPage(); n+=1
        except Exception as e: print(f"[PDF-IMAGE-SKIP] {p}: {e}",flush=True)
    if n: c.save()
    else: c.save(); target.unlink(missing_ok=True)
    return n
def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--output",default="output/BULK-DOWNLOAD")
    ap.add_argument("--max-posts",type=int,default=0)
    ap.add_argument("--delay",type=float,default=.4)
    a=ap.parse_args(); root=Path(a.output); root.mkdir(parents=True,exist_ok=True)
    s=requests.Session(); s.headers.update(HEADERS)
    urls=sitemap_urls(s); print(f"[DISCOVERY] sitemap URLs={len(urls)}",flush=True)
    if a.max_posts: urls=urls[:a.max_posts]
    records=[]; audit=[]
    for idx,url in enumerate(urls,1):
        print(f"[CHECK {idx}/{len(urls)}] {url}",flush=True)
        r=get(s,url)
        if not r or "text/html" not in r.headers.get("content-type","text/html").lower():
            audit.append({"url":url,"status":"skipped","reason":"page unavailable or not HTML"}); continue
        soup=BeautifulSoup(r.text,"html.parser")
        title_node=soup.select_one("h1.entry-title, article h1, main h1, h1")
        title=title_node.get_text(" ",strip=True) if title_node else ""
        article=soup.select_one("article .entry-content, article .elementor-widget-theme-post-content, .entry-content, main article, article")
        if not title or not article:
            audit.append({"url":url,"title":title,"status":"skipped","reason":"no article title/content"}); continue
        text=norm(article.get_text(" ",strip=True))
        if any(norm(x) in text for x in EXCLUDED):
            audit.append({"url":url,"title":title,"status":"skipped","reason":"paid/subscriber-only content"}); continue
        if not any(norm(x) in norm(title) for x in GARMENT_TERMS):
            audit.append({"url":url,"title":title,"status":"skipped","reason":"title is not a garment/model title"}); continue
        if not any(norm(x) in text for x in PATTERN_TERMS):
            audit.append({"url":url,"title":title,"status":"skipped","reason":"no explicit pattern/modeling terms"}); continue
        if not any(norm(x) in text for x in DETAIL_TERMS):
            audit.append({"url":url,"title":title,"status":"skipped","reason":"no sizes/measurements/construction details"}); continue
        imgs=image_candidates(article,url)
        if len(imgs)<2:
            audit.append({"url":url,"title":title,"status":"skipped","reason":f"only {len(imgs)} candidate images"}); continue
        folder=root/category(title)/slug(title); folder.mkdir(parents=True,exist_ok=True)
        saved=[]
        for j,(iu,meta) in enumerate(imgs,1):
            p=download(s,iu,folder/f"{slug(title)}-{j:03d}")
            if p: saved.append(p)
            time.sleep(a.delay)
        if len(saved)<2:
            audit.append({"url":url,"title":title,"status":"skipped","reason":f"only {len(saved)} verified original images"}); continue
        pdf=root/"PDF"/category(title)/f"{slug(title)}.pdf"
        pages=make_pdf(saved,pdf)
        if pages<2:
            pdf.unlink(missing_ok=True)
            audit.append({"url":url,"title":title,"status":"skipped","reason":"PDF did not contain at least two valid pages"}); continue
        records.append({"title":title,"url":url,"category":category(title),"image_count":len(saved),
                        "images":[str(p.relative_to(root)) for p in saved],
                        "pdf":str(pdf.relative_to(root)),"pdf_pages":pages})
        audit.append({"url":url,"title":title,"status":"accepted","reason":"garment title + explicit pattern terms + construction/size details + verified images"})
        print(f"[ACCEPTED] {title}: images={len(saved)} pdf_pages={pages}",flush=True)
        time.sleep(a.delay)
    (root/"CATALOG").mkdir(exist_ok=True)
    (root/"CATALOG/catalog.json").write_text(json.dumps(records,ensure_ascii=False,indent=2),encoding="utf-8")
    with (root/"CATALOG/catalog.csv").open("w",newline="",encoding="utf-8-sig") as f:
        w=csv.DictWriter(f,fieldnames=["title","url","category","image_count","pdf_pages","pdf"]); w.writeheader()
        for x in records: w.writerow({k:x.get(k) for k in w.fieldnames})
    (root/"CATALOG/audit.json").write_text(json.dumps(audit,ensure_ascii=False,indent=2),encoding="utf-8")
    summary={"pages_checked":len(audit),"accepted_models":len(records),"skipped_pages":sum(x["status"]=="skipped" for x in audit),
             "verified_images":sum(x["image_count"] for x in records),"pdf_files":sum(bool(x["pdf"]) for x in records)}
    (root/"CATALOG/summary.json").write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding="utf-8")
    zip_path=root.parent/"marlene-mukai-all-public-models.zip"
    with zipfile.ZipFile(zip_path,"w",zipfile.ZIP_DEFLATED) as z:
        for p in root.rglob("*"):
            if p.is_file(): z.write(p,p.relative_to(root))
    with zipfile.ZipFile(zip_path) as z:
        bad=z.testzip()
        if bad: raise RuntimeError(f"ZIP integrity error: {bad}")
    print(f"[DONE] {json.dumps(summary,ensure_ascii=False)} ZIP={zip_path.stat().st_size} bytes",flush=True)
if __name__=="__main__": main()
