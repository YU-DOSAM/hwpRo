# 설치 화면(Inno Setup) 왼쪽 큰 그림을 만든다 — hwpRo 아이콘과 이름(bujaRo icons\make-setup-images.py 와 같은 방식). 로고를 바꿨을 때만 다시 돌린다: python install/icon/make-setup-images.py
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).parent
SRC = Image.open(HERE / '../../web/public/app/icon-512.png').convert('RGBA')
TOP = SRC.getpixel((256, 40))[:3]
BOTTOM = SRC.getpixel((256, 470))[:3]
OUT = HERE / 'setup'
OUT.mkdir(exist_ok=True)

font = 'C:/Windows/Fonts/segoeuib.ttf'
for w, h in ((164, 314), (205, 393), (246, 471), (328, 628)):
    k = w / 164
    im = Image.new('RGBA', (w, h))
    d = ImageDraw.Draw(im)
    # 로고처럼 파랑 → 남색, 아래로 갈수록 살짝 어둡게
    for y in range(h):
        t = y / h
        c = tuple(int((a + (b - a) * t) * (1 - 0.18 * t)) for a, b in zip(TOP, BOTTOM))
        d.line([(0, y), (w, y)], fill=c + (255,))
    ic = SRC.resize((int(96 * k), int(96 * k)), Image.LANCZOS)
    im.alpha_composite(ic, ((w - ic.width) // 2, int(92 * k)))
    f = ImageFont.truetype(font, int(22 * k))
    tw = d.textlength('hwpRo', font=f)
    d.text(((w - tw) / 2, int(204 * k)), 'hwpRo', font=f, fill='white')
    im.convert('RGB').save(OUT / f'large-{w}.png')
print('ok', TOP, BOTTOM)
