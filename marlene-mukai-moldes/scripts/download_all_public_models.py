#!/usr/bin/env python3
"""Bulk-download publicly accessible free pattern images from marlenemukai.com.br."""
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
HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; PublicPatternArchive/1.0)", "Accept-Language": "pt-BR,pt;q=0.9"}
EXCLUDED = ("somente para assinantes", "conteudo exclusivo para assinantes", "conteúdo exclusivo para assinantes",
            "moldes em tamanho real disponivel na assinatura", "moldes em tamanho real disponível na assinatura")
MODEL_HINTS = ("esquema de modelagem", "molde gratuito", "molde grátis", "modelagem do tamanho",
               "do tamanho", "plus size", "tamanho pp", "tamanho 34", "moldes gratuitos")
CATEGORIES = [
 ("01-Blusas", ("blusa","camisa","camiseta","regata","top")),
 ("02-Vestidos", ("vestido",)),
 ("03-Calcas-Shorts", ("calça","calca","short","bermuda","legging")),
 ("04-Saias", ("saia",)),
 ("05-Macacoes", ("macacão","macacao","macaquinho","jardineira")),
 ("06-Casacos", ("casaco","jaqueta","blazer","cardigan","parka","sobretudo")),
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
  r=session.get(url,timeout=35); r.raise_for_status(); return r
 except requests.RequestException as e:
  print(f"[WARN] {url}: {e}",flush=True); return None
def sitemap_urls(session):
 todo=[urljoin(SITE,"wp-sitemap.xml"),urljoin(SITE,"sitemap_index.xml"),urljoin(SITE,"post-sitemap.xml")]
 seen=set(); posts=[]
 while todo:
  u=todo.pop(0)
  if u in seen: continue
  seen.add(u); r=get(session,u)
  if not r or not r.text.lstrip().startswith("<?xml") and "<urlset" not in r.text and "<sitemapindex" not in r.text: continue
  try:
   root=ET.fromstring(r.content)
  except ET.ParseError as e:
   print(f"[WARN] Invalid sitemap XML {u}: {e}",flush=True); continue
  tag=root.tag.rsplit("}",1)[-1].lower()
  if tag == "sitemapindex":
   for node in root.iter():
    if node.tag.rsplit("}",1)[-1].lower()=="loc" and node.text:
     v=node.text.strip()
     if "post" in v.lower() or "sitemap" in v.lower(): todo.append(v)
  elif tag == "urlset":
   for node in root.iter():
    if node.tag.rsplit("}",1)[-1].lower()=="loc" and node.text:
     v=node.text.strip()
     p=urlparse(v)
     if p.netloc.endswith("marlenemukai.com.br") and p.path not in ("/","/feed/") and not any(x in p.path for x in ("/category/","/tag/","/author/","/page/")):
      if v not in posts: posts.append(v)
  else:
   print(f"[WARN] Unknown sitemap root {tag}: {u}",flush=True)
  time.sleep(.2)
 return posts
def category(title):
 t=norm(title)
 found=[name for name,words in CATEGORIES if any(norm(w) in t for w in words)]
 return found or ["10-Outros"]
def image_candidates(body,page_url):
 out=[]
 for im in body.select("img"):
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
   u=urljoin(page_url,val.strip())
   if urlparse(u).scheme in ("http","https") and urlparse(u).netloc.endswith("marlenemukai.com.br") and u not in out:
    out.append(u); break
 return out
def download(session,url,dest):
 r=get(session,url)
 if not r or not r.headers.get("content-type","").lower().startswith("image/") or len(r.content)<3000: return None
 dest.parent.mkdir(parents=True,exist_ok=True)
 ext={"image/jpeg":".jpg","image/png":".png","image/webp":".webp","image/gif":".gif"}.get(r.headers["content-type"].split(";")[0].lower(),Path(urlparse(url).path).suffix or ".img")
 p=dest.with_suffix(ext); p.write_bytes(r.content)
 try:
  with Image.open(p) as im:
   if im.width<180 or im.height<120: raise ValueError("small image")
   im.verify()
 except Exception:
  p.unlink(missing_ok=True); return None
 return p
def make_pdf(paths,target):
 if not paths:return 0
 target.parent.mkdir(parents=True,exist_ok=True); c=canvas.Canvas(str(target),pageCompression=1); n=0
 for p in paths:
  try:
   with Image.open(p) as im:
    im=im.convert("RGB"); w,h=im.size
    scale=min(595.28/w,841.89/h,1)
    pw,ph=w*scale,h*scale
    c.setPageSize((pw,ph)); c.drawImage(ImageReader(im),0,0,width=pw,height=ph); c.showPage(); n+=1
  except Exception as e: print(f"[WARN] PDF image {p}: {e}")
 if n:c.save()
 else:c.save(); target.unlink(missing_ok=True)
 return n
def main():
 ap=argparse.ArgumentParser()
 ap.add_argument("--output",default="output/BULK-DOWNLOAD")
 ap.add_argument("--max-posts",type=int,default=0)
 ap.add_argument("--delay",type=float,default=.6)
 a=ap.parse_args(); root=Path(a.output); root.mkdir(parents=True,exist_ok=True)
 s=requests.Session(); s.headers.update(HEADERS)
 urls=sitemap_urls(s); print(f"[DISCOVERY] sitemap post URLs: {len(urls)}",flush=True)
 if not urls:
  page=urljoin(SITE,"category/modelagem/")
  seen=set()
  while page and page not in seen:
   seen.add(page); rr=get(s,page)
   if not rr: break
   sp=BeautifulSoup(rr.text,"html.parser")
   for link in sp.select("article h2 a[href], article h3 a[href], .entry-title a[href]"):
    v=urljoin(page,link.get("href",""))
    if urlparse(v).netloc.endswith("marlenemukai.com.br") and v not in urls: urls.append(v)
   nxt=sp.select_one("a.next, a.next.page-numbers, a[rel=next]")
   page=urljoin(page,nxt["href"]) if nxt and nxt.get("href") else None
   time.sleep(.3)
  print(f"[DISCOVERY] category fallback URLs: {len(urls)}",flush=True)
 if a.max_posts: urls=urls[:a.max_posts]
 records=[]
 for idx,url in enumerate(urls,1):
  r=get(s,url)
  if not r or "text/html" not in r.headers.get("content-type","text/html"): continue
  soup=BeautifulSoup(r.text,"html.parser")
  title_node=soup.select_one("h1.entry-title, article h1, main h1, h1")
  title=title_node.get_text(" ",strip=True) if title_node else ""
  article=soup.select_one("article .entry-content, article .elementor-widget-theme-post-content, .entry-content, main article, article")
  if not title or not article: continue
  text=article.get_text(" ",strip=True); nt=norm(text)
  if any(norm(x) in nt for x in EXCLUDED): 
   print(f"[LOCKED-SKIP] {title}"); continue
  if not any(norm(x) in nt for x in MODEL_HINTS) and not any(norm(x) in norm(title) for x in ("molde","vestido","blusa","calca","saia","camisa","macacao","casaco","pijama","regata","colete")):
   continue
  urls_img=image_candidates(article,url)
  if len(urls_img)<2: continue
  cats=category(title); folder=root/cats[0]/slug(title); folder.mkdir(parents=True,exist_ok=True)
  saved=[]
  for j,iu in enumerate(urls_img,1):
   p=download(s,iu,folder/f"{slug(title)}-{j:03d}")
   if p:saved.append(p)
   time.sleep(a.delay)
  if len(saved)<2:
   print(f"[INCOMPLETE-SKIP] {title}: only {len(saved)} valid images"); continue
  pdf=root/"PDF"/cats[0]/f"{slug(title)}.pdf"
  pages=make_pdf(saved,pdf)
  records.append({"title":title,"url":url,"category":cats[0],"image_count":len(saved),
                  "images":[str(p.relative_to(root)) for p in saved],
                  "pdf":str(pdf.relative_to(root)) if pages else None,"pdf_pages":pages})
  print(f"[{idx}/{len(urls)}] {title}: {len(saved)} originals -> {pages} PDF pages",flush=True)
  time.sleep(a.delay)
 if not records: raise SystemExit("No eligible public model pages with at least two verified original images were found.")
 (root/"CATALOG").mkdir(exist_ok=True)
 (root/"CATALOG/catalog.json").write_text(json.dumps(records,ensure_ascii=False,indent=2),encoding="utf-8")
 with (root/"CATALOG/catalog.csv").open("w",newline="",encoding="utf-8-sig") as f:
  w=csv.DictWriter(f,fieldnames=["title","url","category","image_count","pdf_pages","pdf"]);w.writeheader()
  for x in records:w.writerow({k:x.get(k) for k in w.fieldnames})
 zip_path=root.parent/"marlene-mukai-all-public-models.zip"
 with zipfile.ZipFile(zip_path,"w",zipfile.ZIP_DEFLATED) as z:
  for p in root.rglob("*"):
   if p.is_file():z.write(p,p.relative_to(root))
 with zipfile.ZipFile(zip_path) as z:
  bad=z.testzip()
  if bad: raise RuntimeError(f"ZIP integrity error: {bad}")
 print(f"[DONE] models={len(records)} images={sum(x['image_count'] for x in records)} pdfs={sum(bool(x['pdf']) for x in records)} zip={zip_path.stat().st_size} bytes",flush=True)
if __name__=="__main__":main()

# Workflow trigger: bulk original-image download pipeline.
