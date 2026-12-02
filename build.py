"""Assemble the static site into ./public (what Vercel serves)."""
import pathlib, shutil, hashlib
root = pathlib.Path(__file__).parent
src, out = root / "src", root / "public"
if out.exists(): shutil.rmtree(out)
(out / "assets").mkdir(parents=True)
css, js = (src / "app.css").read_text(), (src / "app.js").read_text()
version = hashlib.sha1((css + js).encode()).hexdigest()[:10]
html = (src / "index.template.html").read_text()
html = html.replace("%%WORDMARK%%", (src / "wordmark.svg").read_text().strip()).replace("%%VERSION%%", version)
(out / "index.html").write_text(html)
(out / "assets" / "app.css").write_text(css)
(out / "assets" / "app.js").write_text(js)
shutil.copy(src / "favicon.svg", out / "favicon.svg")
print("built", version)
