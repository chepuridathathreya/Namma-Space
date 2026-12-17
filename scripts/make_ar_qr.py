import argparse
import html
import json
from pathlib import Path

import segno

ap = argparse.ArgumentParser()
ap.add_argument("--pois", default="scenes/earlier/hallway-bedroom-4k/site/assets/pois.json")
ap.add_argument("--url", default="https://namma-space.pages.dev/ar/hallway-4k/")
ap.add_argument("--out", default="tests/ar-qr/hallway-4k")
ap.add_argument("--side-mm", type=float, default=70)
a = ap.parse_args()

out = Path(a.out)
out.mkdir(parents=True, exist_ok=True)
places = [p for p in json.loads(Path(a.pois).read_text(encoding="utf-8"))["pois"] if p.get("stand")]
cards = []
for p in places:
    link = f"{a.url}?at={p['id']}"
    qr = segno.make(link, error="m")
    qr.save(out / f"{p['id']}.svg", scale=10, border=2)
    width = a.side_mm * (qr.symbol_size(scale=1, border=0)[0] + 4) / qr.symbol_size(scale=1, border=0)[0]
    name = html.escape(p["name"])
    cards.append(f'<div class="card"><img src="{p["id"]}.svg" alt="QR for {name}" style="width: {width:.2f}mm; height: {width:.2f}mm"><h2>{name}</h2>'
                 f'<p>Stick this on the {name}, at chest height, facing where people stand.</p><p>The black code must measure {a.side_mm / 10:g} cm wide.</p><code>{html.escape(link)}</code></div>')

(out / "print.html").write_text(f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>AR start QR codes</title>
<style>
@page {{ size: A4; margin: 12mm; }}
body {{ font: 14px system-ui, sans-serif; margin: 0; }}
.card {{ height: 128mm; display: flex; flex-direction: column; align-items: center; justify-content: center; border-bottom: 1px dashed #999; break-inside: avoid; }}
h2 {{ margin: 4mm 0 1mm; font-size: 22pt; }}
p {{ margin: 0 0 2mm; }}
code {{ font-size: 8pt; color: #555; }}
.tip {{ text-align: center; font-size: 12pt; }}
@media print {{ .tip {{ display: none; }} }}
</style></head><body>
<p class="tip">Print at <b>Actual size (100%)</b>, not "Fit to page".</p>
{chr(10).join(cards)}
</body></html>
""", encoding="utf-8")
segno.make(a.url, error="h").save(out / "start.svg", scale=10, border=2)
segno.make(a.url, error="h").save(out / "start.png", scale=20, border=2)
(out / "start.html").write_text(f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>NammaSpace AR - scan to start</title>
<style>
@page {{ size: A4; margin: 15mm; }}
body {{ font: 16pt system-ui, sans-serif; margin: 0; height: 265mm; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; }}
h1 {{ font-size: 40pt; margin: 0 0 2mm; }}
img {{ width: 150mm; height: 150mm; margin: 8mm 0; }}
ol {{ text-align: left; margin: 0; line-height: 1.6; }}
code {{ font-size: 10pt; color: #555; margin-top: 8mm; }}
</style></head><body>
<h1>NammaSpace AR</h1>
<p>Scan with an Android phone (Chrome)</p>
<img src="start.svg" alt="QR code that opens the AR page">
<ol><li>Choose where you want to go</li><li>Tap Start AR and allow the camera</li><li>Turn slowly, then follow the blue arrows</li></ol>
<code>{html.escape(a.url)}</code>
</body></html>
""", encoding="utf-8")
print(len(places), "sticker QR codes and the start poster in", out)
