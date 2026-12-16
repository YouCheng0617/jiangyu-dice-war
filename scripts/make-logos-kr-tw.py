"""產生韓國（光化門）與台灣（台北 101）的水墨國徽：public/ink/logo/KR.webp、TW.webp。
畫風比照其他國家：400×400、宣紙或夜色底、模糊的日／月、乾筆刷紋理的建築、墨點、右下角紅色印章。
只用 Pillow；固定亂數種子，重跑會得到同樣的圖。
用法：python scripts/make-logos-kr-tw.py"""
import math, os, random
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.join(os.path.dirname(__file__), '..')
OUT = os.path.join(ROOT, 'public', 'ink', 'logo')
S = 800  # 先畫 2 倍大，最後縮成 400
FONT = 'C:/Windows/Fonts/kaiu.ttf'
PAPER = (238, 236, 229)
NIGHT = (20, 20, 20)
INK = (24, 24, 24)
CHALK = (233, 230, 220)
RED = (200, 67, 47)


def L(size, v=0):
    return Image.new('L', size, v)


def streaks(seed, vertical=True, density=3, sharp=2.4):
    """乾筆刷的筆絲：細長的條紋，0 = 沒有筆絲、255 = 筆絲最深。"""
    r = random.Random(seed)
    n = S // density
    small = Image.effect_noise((n, 6) if vertical else (6, n), 70)
    small = small.point(lambda v: v + r.randint(-3, 3))
    big = small.resize((S, S), Image.BICUBIC)
    if not vertical:
        big = big.transpose(Image.Transpose.TRANSPOSE).transpose(Image.Transpose.TRANSPOSE)
    # 只留下最亮的部分當筆絲，形成細線
    return big.point(lambda v: max(0, min(255, int((v - 150) * sharp))))


def rough(mask, seed, amount=0.35, blur=2.2):
    """讓形狀邊緣像毛筆一樣不整齊。"""
    m = mask.filter(ImageFilter.GaussianBlur(blur))
    nz = Image.effect_noise((S // 4, S // 4), 60).resize((S, S), Image.BICUBIC)
    rr = random.Random(seed)
    off = rr.randint(0, 3)
    nz = ImageChops.offset(nz, off, off)
    mixed = Image.blend(m, nz, amount)
    lo = int(128 * (1 - amount) + 128 * amount) - 6
    return mixed.point(lambda v: 255 if v > lo else 0).filter(ImageFilter.GaussianBlur(0.8))


def paint(base, mask, color, seed, vertical=True, streak_color=None, streak_k=0.75, gaps=0.25):
    """在 mask 範圍內上色，並加上乾筆刷的條紋與飛白。"""
    st = streaks(seed, vertical)
    layer = Image.new('RGB', (S, S), color)
    if streak_color is not None:
        sc = Image.new('RGB', (S, S), streak_color)
        layer = Image.composite(sc, layer, st.point(lambda v: int(v * streak_k)))
    # 飛白：另一層條紋把部分墨色挖淡
    holes = streaks(seed + 97, vertical, density=5, sharp=3.2).point(lambda v: int(v * gaps))
    a = ImageChops.subtract(mask, holes)
    base.paste(layer, (0, 0), a)


def poly_mask(*polys):
    m = L((S, S))
    d = ImageDraw.Draw(m)
    for p in polys:
        d.polygon(p, fill=255)
    return m


def disk(base, cx, cy, r, color, seed, blur=0.12, halo=True):
    rr = random.Random(seed)
    pts = [(cx + math.cos(i / 60 * 6.2832) * r * (1 + (rr.random() - .5) * .08),
            cy + math.sin(i / 60 * 6.2832) * r * (1 + (rr.random() - .5) * .08)) for i in range(60)]
    if halo:
        h = L((S, S)); ImageDraw.Draw(h).ellipse((cx - r * 1.9, cy - r * 1.9, cx + r * 1.9, cy + r * 1.9), fill=40)
        base.paste(Image.new('RGB', (S, S), color), (0, 0), h.filter(ImageFilter.GaussianBlur(r * .6)))
    m = poly_mask(pts).filter(ImageFilter.GaussianBlur(r * blur))
    base.paste(Image.new('RGB', (S, S), color), (0, 0), m)


def wash(base, box, color, alpha, blur, seed):
    m = L((S, S))
    ImageDraw.Draw(m).rectangle(box, fill=alpha)
    nz = Image.effect_noise((S // 8, S // 8), 40).resize((S, S), Image.BICUBIC)
    m = ImageChops.multiply(m, nz.point(lambda v: min(255, v + 90)))
    base.paste(Image.new('RGB', (S, S), color), (0, 0), m.filter(ImageFilter.GaussianBlur(blur)))


def spatter(base, color, n, seed, box=(0, 0, S, S), rmax=5):
    r = random.Random(seed)
    m = L((S, S)); d = ImageDraw.Draw(m)
    for _ in range(n):
        x, y = r.uniform(box[0], box[2]), r.uniform(box[1], box[3])
        rad = r.uniform(1.2, rmax) if r.random() < .8 else r.uniform(rmax, rmax * 2)
        d.ellipse((x - rad, y - rad, x + rad, y + rad), fill=int(r.uniform(120, 255)))
    base.paste(Image.new('RGB', (S, S), color), (0, 0), m.filter(ImageFilter.GaussianBlur(0.8)))


def brush_line(base, pts, w, color, seed, alpha=235):
    """一筆粗細略有變化的毛筆橫畫。"""
    r = random.Random(seed)
    m = L((S, S)); d = ImageDraw.Draw(m)
    for i in range(len(pts) - 1):
        (x0, y0), (x1, y1) = pts[i], pts[i + 1]
        steps = int(math.hypot(x1 - x0, y1 - y0) / 2) + 1
        for k in range(steps):
            t = k / steps
            x, y = x0 + (x1 - x0) * t, y0 + (y1 - y0) * t
            ww = w * (0.75 + 0.5 * r.random())
            d.ellipse((x - ww / 2, y - ww / 2, x + ww / 2, y + ww / 2), fill=alpha)
    holes = streaks(seed + 5, vertical=False, density=4, sharp=3).point(lambda v: int(v * .55))
    base.paste(Image.new('RGB', (S, S), color), (0, 0), ImageChops.subtract(m.filter(ImageFilter.GaussianBlur(1)), holes))


def seal(base, ch, seed):
    r = random.Random(seed)
    x0, y0, w = 634, 648, 104
    pts = [(x0 + r.uniform(-3, 3), y0 + r.uniform(-3, 3)), (x0 + w + r.uniform(-3, 3), y0 + r.uniform(-3, 3)),
           (x0 + w + r.uniform(-3, 3), y0 + w + r.uniform(-3, 3)), (x0 + r.uniform(-3, 3), y0 + w + r.uniform(-3, 3))]
    m = rough(poly_mask(pts), seed, amount=.18, blur=1.4)
    base.paste(Image.new('RGB', (S, S), (196, 58, 40)), (0, 0), m)
    t = L((S, S))
    f = ImageFont.truetype(FONT, 76)
    ImageDraw.Draw(t).text((x0 + w / 2, y0 + w / 2 + 2), ch, font=f, fill=255, anchor='mm', stroke_width=2, stroke_fill=255)
    holes = Image.effect_noise((S // 3, S // 3), 80).resize((S, S)).point(lambda v: 255 if v > 205 else 0)
    t = ImageChops.subtract(t, holes.filter(ImageFilter.GaussianBlur(.6)))
    base.paste(Image.new('RGB', (S, S), (246, 240, 230)), (0, 0), t)


def paper_bg(color, seed, grain=10):
    im = Image.new('RGB', (S, S), color)
    nz = Image.effect_noise((S, S), grain).point(lambda v: max(0, v - 128 + 14))
    im.paste(Image.new('RGB', (S, S), (0, 0, 0)), (0, 0), nz.point(lambda v: v // 2))
    return im


def save(im, name):
    im = im.resize((400, 400), Image.LANCZOS)
    im.save(os.path.join(OUT, name), 'WEBP', quality=82, method=6)
    print(name, os.path.getsize(os.path.join(OUT, name)) // 1024, 'KB')


# ── 台灣：夜色中的台北 101 ──
def taipei101():
    im = Image.new('RGB', (S, S), NIGHT)
    disk(im, 210, 200, 92, (190, 190, 186), 3, blur=.1)
    spatter(im, (200, 200, 195), 30, 8, (0, 0, S, 520), rmax=2.6)
    # 遠方城市的燈影
    wash(im, (0, 600, S, 690), (90, 90, 88), 150, 18, 4)
    cx, ground = 430, 690
    polys = []
    polys.append([(cx - 92, ground), (cx + 92, ground), (cx + 70, 600), (cx - 70, 600)])  # 裙樓
    polys.append([(cx - 58, 600), (cx + 58, 600), (cx + 52, 540), (cx - 52, 540)])  # 基座
    y = 540
    segs = []
    for i in range(8):  # 八節「竹節」：每節上寬下窄
        top = y - 44
        polys.append([(cx - 46, y), (cx + 46, y), (cx + 62, top), (cx - 62, top)])
        segs.append(top)
        y = top - 3
    polys.append([(cx - 40, y), (cx + 40, y), (cx + 34, y - 34), (cx - 34, y - 34)])  # 頂部塔樓
    y -= 34
    polys.append([(cx - 24, y), (cx + 24, y), (cx + 18, y - 26), (cx - 18, y - 26)])
    y -= 26
    polys.append([(cx - 5, y), (cx + 5, y), (cx + 2, y - 78), (cx - 2, y - 78)])  # 塔尖
    spire_top = y - 78
    m = rough(poly_mask(*polys), 11, amount=.38, blur=2.4)
    paint(im, m, CHALK, 21, vertical=True, streak_color=(70, 70, 68), streak_k=1.0, gaps=.5)
    # 節與節之間的陰影線
    for i, top in enumerate(segs):
        brush_line(im, [(cx - 60, top + 2), (cx + 60, top + 2)], 5, (40, 40, 40), 30 + i, alpha=200)
    brush_line(im, [(cx - 66, 600), (cx + 66, 600)], 6, (40, 40, 40), 50, alpha=200)
    # 基座上的如意圓飾
    o = L((S, S)); ImageDraw.Draw(o).ellipse((cx - 16, 556, cx + 16, 588), outline=230, width=5)
    im.paste(Image.new('RGB', (S, S), (40, 40, 40)), (0, 0), o.filter(ImageFilter.GaussianBlur(.8)))
    # 塔尖的紅燈
    disk(im, cx, spire_top - 6, 12, RED, 7, blur=.25, halo=False)
    g = L((S, S)); ImageDraw.Draw(g).ellipse((cx - 30, spire_top - 36, cx + 30, spire_top + 24), fill=70)
    im.paste(Image.new('RGB', (S, S), RED), (0, 0), g.filter(ImageFilter.GaussianBlur(12)))
    # 地面的筆觸
    brush_line(im, [(60, 712), (300, 706), (560, 714), (760, 708)], 10, (205, 203, 196), 61, alpha=170)
    seal(im, '台', 71)
    save(im, 'TW.webp')


# ── 韓國：宣紙上的光化門 ──
def roof(eave_y, ridge_y, L_, R_, rl, rr, up):
    pts = [(L_, eave_y - up)]
    for k in range(1, 7):  # 左側起翹
        t = k / 6
        pts.append((L_ + 70 * t, eave_y - up * (1 - t) ** 2))
    pts += [(R_ - 70, eave_y)]
    for k in range(1, 7):
        t = k / 6
        pts.append((R_ - 70 + 70 * t, eave_y - up * t ** 2))
    pts += [(rr, ridge_y), (rl, ridge_y)]
    return pts


def gwanghwamun():
    im = paper_bg(PAPER, 1)
    # 背後的北岳山
    mtn = [(0, 470), (120, 360), (230, 300), (330, 330), (420, 270), (540, 320), (650, 290), (800, 380), (800, 520), (0, 520)]
    mm = poly_mask(mtn).filter(ImageFilter.GaussianBlur(26)).point(lambda v: int(v * .42))
    im.paste(Image.new('RGB', (S, S), (90, 90, 88)), (0, 0), mm)
    disk(im, 610, 170, 74, RED, 5, blur=.14)
    spatter(im, INK, 26, 9, (0, 0, S, 300), rmax=3)
    # 石造基座
    base = rough(poly_mask([(150, 660), (650, 660), (642, 470), (158, 470)]), 13, amount=.22, blur=1.6)
    paint(im, base, (150, 150, 146), 31, vertical=False, streak_color=(55, 55, 53), streak_k=1.0, gaps=.5)
    # 三座拱門（中間大、兩側小）
    for cx, w, h in ((400, 92, 118), (262, 70, 92), (538, 70, 92)):
        a = L((S, S)); d = ImageDraw.Draw(a)
        d.rectangle((cx - w / 2, 660 - h + w / 2, cx + w / 2, 660), fill=255)
        d.ellipse((cx - w / 2, 660 - h, cx + w / 2, 660 - h + w), fill=255)
        im.paste(Image.new('RGB', (S, S), INK), (0, 0), rough(a, cx, amount=.18, blur=1.2))
    # 下層紅柱與橫樑
    pil = L((S, S)); d = ImageDraw.Draw(pil)
    for x in (214, 290, 366, 434, 510, 586):
        d.rectangle((x - 8, 398, x + 8, 472), fill=255)
    paint(im, rough(pil, 17, amount=.32, blur=1.8), RED, 41, vertical=True, streak_color=(110, 28, 20), streak_k=.8, gaps=.5)
    brush_line(im, [(196, 410), (604, 410)], 10, INK, 43)
    # 下層屋頂
    r1 = rough(poly_mask(roof(402, 338, 104, 696, 226, 574, 34)), 19, amount=.36, blur=2.4)
    paint(im, r1, INK, 51, vertical=False, streak_color=(140, 140, 136), streak_k=.75, gaps=.5)
    # 上層紅柱
    pil = L((S, S)); d = ImageDraw.Draw(pil)
    for x in (262, 331, 400, 469, 538):
        d.rectangle((x - 7, 296, x + 7, 342), fill=255)
    paint(im, rough(pil, 23, amount=.32, blur=1.8), RED, 61, vertical=True, streak_color=(110, 28, 20), streak_k=.8, gaps=.5)
    brush_line(im, [(250, 306), (550, 306)], 8, INK, 63)
    # 上層屋頂與屋脊
    r2 = rough(poly_mask(roof(300, 222, 176, 624, 300, 500, 36)), 29, amount=.36, blur=2.4)
    paint(im, r2, INK, 71, vertical=False, streak_color=(140, 140, 136), streak_k=.75, gaps=.5)
    brush_line(im, [(292, 222), (508, 222)], 14, INK, 73)
    brush_line(im, [(288, 214), (292, 200)], 9, INK, 75)
    brush_line(im, [(512, 214), (508, 200)], 9, INK, 77)
    # 地面
    brush_line(im, [(70, 676), (300, 670), (520, 678), (740, 671)], 12, INK, 81, alpha=220)
    wash(im, (40, 684, 760, 740), (150, 150, 146), 110, 16, 83)
    spatter(im, INK, 12, 85, (40, 680, 600, 780), rmax=4)
    seal(im, '韓', 87)
    save(im, 'KR.webp')


if __name__ == '__main__':
    taipei101()
    gwanghwamun()
