# -*- coding: utf-8 -*-
"""gen_world.py — 生成「牧场物语」的场景几何（ranch_v2.glb）。

与归档里那份 gen_ranch.py 的差别：
  1. 牧场内部不再是平整台面，改成缓起伏地形 + 20 块局部平整垫（16 块田 + 4 座建筑）
  2. 场内新增两条纵向小溪
  3. 新增牛棚 / 马棚 / 羊棚 / 仓库 / 大门
  4. 新增路灯 ×6、稻草人 ×3
  5. 围栏升级：尖顶立柱 + 三根横杆 + 南侧大门缺口
  6. 新增猫 ×2、狗 ×1（走和牛羊同一套实例管线）

额外输出 assets/terrain.json（61×61 高度网格），供 JS 端做地形贴合。

坐标：sculta 用 (x, y, z=高度)；本项目 JS 用 three 的 (x, y=高度, z)。
导出时 sculta_x = X, sculta_y = Z, sculta_z = Y。
"""
import json
import math
import os
import random

OUT_GLB_SRC = os.path.join(os.path.dirname(__file__), "..", "world.sculta")
OUT_TERRAIN = os.path.join(os.path.dirname(__file__), "..", "assets", "terrain.json")

SEED = 20261214

# ---------------------------------------------------------------- 尺度
SIZE = 300.0
GRID = 120                   # 5m 网格会把平整台地/溪槽糊掉（实测田块角点误差 0.83m），故加密到 2.5m
STEP = SIZE / GRID
HALF = SIZE / 2.0

FX, FY = 40.0, 28.0          # 牧场围栏半宽 / 半深（three: x ∈ ±40, z ∈ ±28）
PAST_BASE = 1.2              # 牧场基准高度
BLEND = 10.0                 # 牧场与外坡的过渡宽度

WZ_OUT = 0.0                 # 场外河/池塘水面
RIVER_Y0, RIVER_AMP = 36.0, 6.0
POND = (-46.0, 54.0)
POND_R = 9.0

# 场内小溪：各自沿 x 方向的一条纵向带
STREAM_A = {"x0": 21.0, "amp": 1.6, "freq": 0.09, "water": 0.62, "half": 2.6}
STREAM_B = {"x0": -37.0, "amp": 1.1, "freq": 0.07, "water": 0.72, "half": 2.3}
STREAM_CARVE = 3.3           # 刻槽半宽


def river_y(x):
    return RIVER_Y0 + RIVER_AMP * math.sin(x * 0.021)


def smoothstep(e0, e1, x):
    t = min(max((x - e0) / (e1 - e0), 0.0), 1.0)
    return t * t * (3.0 - 2.0 * t)


def natural_h(x, y):
    h = 1.3
    h += 3.2 * math.sin(x * 0.026) * math.cos(y * 0.030)
    h += 2.0 * math.sin((x * 0.9 + y * 1.3) * 0.017)
    h += 1.1 * math.cos(x * 0.011 - y * 0.009)
    return h


def pasture_h(x, y):
    """牧场内部的缓起伏（three 坐标：x, z=y）"""
    h = PAST_BASE
    h += 1.45 * math.sin(x * 0.055 + 0.7) * math.cos(y * 0.062)
    h += 0.85 * math.sin((x * 0.6 - y * 0.8) * 0.048)
    h += 0.35 * math.cos(x * 0.13 - y * 0.11)
    return h


def stream_x(s, y):
    return s["x0"] + s["amp"] * math.sin(y * s["freq"])


# ---------------------------------------------------------------- 平整垫
PADS = []
# 整片稻田台地：16 块田共用一个基准高度，避免相邻田块落差 2.7m 变成悬崖
FIELD = {"cx": -20.75, "cz": -8.75, "hw": 14.0, "hd": 14.0, "blend": 3.2, "tag": "field"}
PADS.append(FIELD)
# 16 块田：x -32..-9.5（步长 7.5），z -20..2.5
for r in range(4):
    for c in range(4):
        PADS.append({"cx": -32.0 + c * 7.5, "cz": -20.0 + r * 7.5,
                     "hw": 2.6, "hd": 2.6, "blend": 1.0, "tag": "plot"})
# 建筑
PADS += [
    {"cx": -30.0, "cz": 18.0, "hw": 5.6, "hd": 3.9, "blend": 3.2, "tag": "warehouse"},
    {"cx": -10.0, "cz": 20.0, "hw": 4.6, "hd": 3.4, "blend": 3.0, "tag": "cowshed"},
    {"cx": 12.0, "cz": 20.0, "hw": 4.6, "hd": 3.4, "blend": 3.0, "tag": "horseshed"},
    {"cx": 30.0, "cz": 18.0, "hw": 4.6, "hd": 3.4, "blend": 3.0, "tag": "sheepshed"},
    {"cx": 0.0, "cz": 28.0, "hw": 5.2, "hd": 1.6, "blend": 2.5, "tag": "gate"},
    {"cx": -20.0, "cz": 12.0, "hw": 7.0, "hd": 3.5, "blend": 2.5, "tag": "yard"},
]


def base_h(x, y):
    """最终高度场（three 坐标 x, z=y）"""
    h = natural_h(x, y)

    # 牧场内：换成缓起伏
    dx = max(0.0, abs(x) - FX)
    dy = max(0.0, abs(y) - FY)
    w = 1.0 - smoothstep(0.0, BLEND, math.hypot(dx, dy))
    h = h * (1.0 - w) + pasture_h(x, y) * w

    # 场内小溪刻槽
    # 用余弦钟形而不是 1-(d/C)^2：后者在 d=C 处有折痕，地面用 t=5m 的法线偏移挤出，
    # 折痕会让内偏移面自交（sculta 报 "self-intersecting surface"）。余弦两端导数都为 0。
    if abs(x) < FX + 2 and abs(y) < FY + 2:
        for s in (STREAM_A, STREAM_B):
            d = abs(x - stream_x(s, y))
            if d < STREAM_CARVE:
                t = 0.5 * (1.0 + math.cos(math.pi * d / STREAM_CARVE))
                h = min(h, s["water"] + 0.32 - 1.95 * t)

    # 场外河与池塘（沿用旧逻辑，但只在牧场外生效）
    outside = 1.0 - w
    if outside > 0.2:
        d = abs(y - river_y(x))
        if d < 5.0:
            t = 1.0 - (d / 5.0) ** 2
            riv = WZ_OUT + 0.7 - 2.9 * t
            h = h * (1.0 - outside) + min(h, riv) * outside
        dp = math.hypot(x - POND[0], y - POND[1])
        if dp < 13.0:
            t = 1.0 - (dp / 13.0) ** 2
            pnd = WZ_OUT + 0.7 - 3.8 * t
            h = h * (1.0 - outside) + min(h, pnd) * outside

    # 台面边缘抬升
    r = max(abs(x), abs(y)) / HALF
    if r > 0.70:
        h += 10.0 * ((r - 0.70) / 0.30) ** 1.9

    # 局部平整垫（田地与建筑）—— 放在最后、优先级最高：
    # 否则小溪刻槽 / 场外河 / 台面抬升会把田块切斜（实测田内 ±0.5m 高差 → 田块穿插地面）
    for p in PADS:
        pdx = max(0.0, abs(x - p["cx"]) - p["hw"])
        pdz = max(0.0, abs(y - p["cz"]) - p["hd"])
        d = math.hypot(pdx, pdz)
        ww = 1.0 - smoothstep(0.0, p["blend"], d)
        if ww > 0.001:
            h = h * (1.0 - ww) + p["base"] * ww

    return h


# 先给每个 pad 定高度（用不含 pad 的自然/牧场高度）
def _pad_base(p):
    x, y = p["cx"], p["cz"]
    h = natural_h(x, y)
    dx = max(0.0, abs(x) - FX)
    dy = max(0.0, abs(y) - FY)
    w = 1.0 - smoothstep(0.0, BLEND, math.hypot(dx, dy))
    return h * (1.0 - w) + pasture_h(x, y) * w


for _p in PADS:
    _p["base"] = _pad_base(_p)

# 所有田块统一到台地基准、再压低 0.12m（田面下沉，土块顶面才不会被地形 z-fighting）
_FIELD_BASE = FIELD["base"]
for _p in PADS:
    if _p["tag"] == "plot":
        _p["base"] = _FIELD_BASE - 0.12

ZS = [[base_h(-HALF + i * STEP, -HALF + j * STEP) for i in range(GRID + 1)]
      for j in range(GRID + 1)]


def terrain_z(x, y):
    gx = (x + HALF) / STEP
    gy = (y + HALF) / STEP
    gx = min(max(gx, 0.0), GRID - 1e-9)
    gy = min(max(gy, 0.0), GRID - 1e-9)
    i, j = int(gx), int(gy)
    fx, fy = gx - i, gy - j
    z00, z10 = ZS[j][i], ZS[j][i + 1]
    z01, z11 = ZS[j + 1][i], ZS[j + 1][i + 1]
    return (z00 * (1 - fx) * (1 - fy) + z10 * fx * (1 - fy)
            + z01 * (1 - fx) * fy + z11 * fx * fy)


def prop_z(x, y):
    """围栏 / 路灯 / 树木 / 道具的落点高度。

    小溪刻槽会在地上挖出 1.5m 深的槽，如果道具直接贴地形就会掉进溪里
    （围栏整段下坠、路灯插在河床里）。所以落在溪槽范围内时抬回牧场地面高度，
    让围栏像正常那样跨过小溪。
    """
    h = terrain_z(x, y)
    if abs(x) < FX + 2 and abs(y) < FY + 2:
        for s in (STREAM_A, STREAM_B):
            if abs(x - stream_x(s, y)) < STREAM_CARVE:
                return max(h, s["water"] + 0.20)
    return h


# ---------------------------------------------------------------- 输出工具
def f(v):
    s = "%.3f" % v
    s = s.rstrip("0").rstrip(".")
    return "0" if s in ("", "-0") else s


def P(p):
    """three 点 (x, z, y) -> sculta (x, y, z)"""
    X, Z, Y = p
    return "(%s,%s,%s)" % (f(X), f(Z), f(Y))


def part(prim, ops=()):
    s = prim
    for o in ops:
        s += "\n  | " + o
    return s


C = {
    "grass":      ((0.20, 0.35, 0.12), 0.95),
    "water":      ((0.06, 0.40, 0.62), 0.05),
    "stream":     ((0.07, 0.30, 0.40), 0.08),
    "bark":       ((0.32, 0.21, 0.13), 0.85),
    "conifer":    ((0.11, 0.28, 0.14), 0.80),
    "broadleaf":  ((0.18, 0.40, 0.15), 0.80),
    "bush":       ((0.15, 0.36, 0.16), 0.85),
    "rock":       ((0.52, 0.52, 0.50), 0.90),
    "wood":       ((0.50, 0.36, 0.20), 0.75),
    "wood_dk":    ((0.36, 0.25, 0.14), 0.80),
    "barn":       ((0.56, 0.17, 0.11), 0.70),
    "roof":       ((0.24, 0.22, 0.20), 0.75),
    "roof_wood":  ((0.42, 0.31, 0.20), 0.88),
    "roof_red":   ((0.46, 0.15, 0.12), 0.72),
    "hay":        ((0.82, 0.68, 0.28), 0.90),
    "metal":      ((0.55, 0.57, 0.60), 0.35),
    "lamp_post":  ((0.20, 0.22, 0.24), 0.55),
    "lamp_glass": ((0.95, 0.86, 0.55), 0.35),
    "cow_white":  ((0.94, 0.93, 0.89), 0.62),
    "cow_black":  ((0.10, 0.10, 0.11), 0.62),
    "cow_pink":   ((0.85, 0.60, 0.55), 0.65),
    "horse":      ((0.42, 0.24, 0.13), 0.60),
    "horse_dk":   ((0.15, 0.10, 0.06), 0.60),
    "sheep":      ((0.94, 0.92, 0.85), 0.90),
    "sheep_fc":   ((0.22, 0.20, 0.18), 0.70),
    "cat":        ((0.86, 0.56, 0.24), 0.75),
    "cat_white":  ((0.95, 0.94, 0.90), 0.75),
    "dog":        ((0.55, 0.36, 0.20), 0.75),
    "dog_dk":     ((0.26, 0.18, 0.11), 0.75),
    # ---- v3：人物 / 车辆 / 家禽 ----
    "skin":       ((0.86, 0.66, 0.50), 0.70),
    "shirt_blue": ((0.16, 0.38, 0.66), 0.78),
    "vest":       ((0.85, 0.42, 0.10), 0.72),
    "pants":      ((0.24, 0.22, 0.20), 0.85),
    "straw_hat":  ((0.83, 0.68, 0.34), 0.90),
    "tire":       ((0.07, 0.07, 0.08), 0.85),
    "hub":        ((0.62, 0.60, 0.55), 0.45),
    "tractor_red":((0.62, 0.13, 0.10), 0.55),
    "truck_blue": ((0.20, 0.36, 0.56), 0.55),
    "beak":       ((0.95, 0.62, 0.16), 0.60),
    "comb":       ((0.80, 0.10, 0.10), 0.60),
    "duck_brown": ((0.62, 0.50, 0.34), 0.85),
    "straw":      ((0.78, 0.64, 0.30), 0.90),
    "mtn_near":   ((0.24, 0.40, 0.26), 0.95),
    "mtn_far":    ((0.30, 0.44, 0.44), 0.95),
}


def rgbp(c):
    return "(%s,%s,%s)" % (f(c[0]), f(c[1]), f(c[2]))


def M(name, extra=""):
    rgb, rough = C[name]
    return 'mat("%s", color=%s, roughness=%s%s)' % (name, rgbp(rgb), f(rough), extra)


def inst(proto, items, name, group, sink=0.06):
    """items: (three_x, three_z, yaw_deg, scale)"""
    at = ",".join("(%s,%s,%s)" % (f(x), f(-z0), f(prop_z(x, z0) - sink))
                  for x, z0, _, _ in items)
    rot = ",".join("(0,0,%s)" % f(a) for _, _, a, _ in items)
    sc = ",".join("(%s,%s,%s)" % (f(s), f(s), f(s)) for _, _, _, s in items)
    return 'inst(%s, at=[%s], rot=[%s], scale=[%s], group="%s", name="%s")' % (
        proto, at, rot, sc, group, name)


# ---------------------------------------------------------------- 布局
rng = random.Random(SEED)


def cluster(cx, cz, n, rad, smin, smax):
    out = []
    for _ in range(n):
        a = rng.uniform(0, 2 * math.pi)
        r = rad * math.sqrt(rng.random())
        out.append((cx + r * math.cos(a), cz + r * math.sin(a),
                    rng.uniform(0, 360), rng.uniform(smin, smax)))
    return out


# 环山
MOUNTAINS = []
_tries = 0
while len(MOUNTAINS) < 16 and _tries < 8000:
    _tries += 1
    a = rng.uniform(0, 2 * math.pi)
    r = rng.uniform(72.0, 90.0)
    x, y = r * math.cos(a), r * math.sin(a)
    mh = rng.uniform(14.0, 26.0)
    mr = rng.uniform(14.0, 20.0)
    sx = rng.uniform(1.00, 1.45)
    sy = rng.uniform(0.80, 1.05)
    if abs(x) < 100 and abs(y - river_y(x)) < mr * max(sx, sy) / 1.15 + 6.0:
        continue
    if math.hypot(x - POND[0], y - POND[1]) < mr * 1.15 + 13.0:
        continue
    MOUNTAINS.append((x, y, mh, mr, rng.uniform(0, 360), sx, sy))

_tries = 0
_ridge = 0
while _ridge < 9 and _tries < 8000:
    _tries += 1
    a = rng.uniform(0.30, 2.84)
    r = rng.uniform(100.0, 118.0)
    x, y = r * math.cos(a), r * math.sin(a)
    if y < 22.0:
        continue
    mh = rng.uniform(20.0, 32.0)
    mr = rng.uniform(12.0, 16.0)
    if abs(x) < 100 and abs(y - river_y(x)) < mr * 1.4 + 8.0:
        continue
    MOUNTAINS.append((x, y, mh, mr, rng.uniform(0, 360), rng.uniform(1.0, 1.35),
                      rng.uniform(0.80, 1.05)))
    _ridge += 1


def far_from_mountain(x, y, pad=2.0):
    for m in MOUNTAINS:
        if math.hypot(m[0] - x, m[1] - y) < m[3] * 1.05 + pad:
            return False
    return True


def in_pad(x, y, margin=1.2):
    for p in PADS:
        if abs(x - p["cx"]) < p["hw"] + p["blend"] + margin and abs(y - p["cz"]) < p["hd"] + p["blend"] + margin:
            return True
    return False


def near_stream(x, y, margin=3.4):
    for s in (STREAM_A, STREAM_B):
        if abs(x - stream_x(s, y)) < STREAM_CARVE + margin:
            return True
    return False


def scatter(n, rmin, rmax, avoid_river=7.0, avoid_pond=12.0, gap=3.4, tries=14000):
    out = []
    t = 0
    while len(out) < n and t < tries:
        t += 1
        a = rng.uniform(0, 2 * math.pi)
        r = math.sqrt(rng.uniform(rmin * rmin, rmax * rmax))
        x, y = r * math.cos(a), r * math.sin(a)
        if abs(x) < FX + 2.5 and abs(y) < FY + 2.5:
            continue
        if abs(y - river_y(x)) < avoid_river:
            continue
        if math.hypot(x - POND[0], y - POND[1]) < avoid_pond:
            continue
        if math.hypot(x + 56, y - 2) < 15:
            continue
        if not far_from_mountain(x, y):
            continue
        if any(math.hypot(p[0] - x, p[1] - y) < gap for p in out):
            continue
        out.append((x, y, rng.uniform(0, 360), 0.0))
    return out


def vary(items, smin, smax, r2):
    return [(x, y, a, r2.uniform(smin, smax)) for x, y, a, _ in items]


animals = {
    "cow": cluster(0, -5, 5, 7.5, 0.90, 1.10) + cluster(4, 12, 3, 6.0, 0.90, 1.10),
    "horse": cluster(20, 4, 5, 7.0, 0.95, 1.08),
    "sheep": cluster(6, 8, 12, 8.0, 0.90, 1.12),
    "cat": [(24.5, 12.0, 35.0, 1.0), (-24.0, 14.5, 200.0, 1.0)],
    "dog": [(6.0, 23.0, 180.0, 1.0)],
    "chicken": cluster(-2, -14, 5, 4.0, 0.85, 1.00),
    "duck": cluster(8, -16, 4, 3.5, 0.85, 1.00),
    "goose": cluster(14, -12, 3, 3.5, 0.90, 1.05),
    "sheepdog": [(2.0, 14.0, 200.0, 1.05), (10.0, 15.0, 160.0, 1.00)],
}

conifers = vary(scatter(105, 44, 70), 0.75, 1.25, random.Random(SEED + 1))
broadleaf = vary(scatter(62, 44, 68), 0.80, 1.20, random.Random(SEED + 2))
bushes = vary(scatter(70, 30, 92, avoid_river=5, avoid_pond=10, gap=2.6),
              0.7, 1.5, random.Random(SEED + 3))
rocks = vary(scatter(45, 26, 100, avoid_river=5, avoid_pond=9, gap=2.4),
             0.6, 1.8, random.Random(SEED + 4))

L = []
A = L.append
A('units("m")')
A('# 牧场物语 — 由 tools/gen_world.py 生成，勿手改')
A('')

# ---------------------------------------------------------------- 地形
A('ground = sheet([')
for j in range(GRID + 1):
    y = -HALF + j * STEP
    cells = ",".join("(%s,%s,%s)" % (f(-HALF + i * STEP), f(-y), f(ZS[j][i] - 0.75))
                     for i in range(GRID + 1))
    A("  [" + cells + "],")
A('], t=1.5) | %s | flat()' % M("grass"))
A('')

# ---------------------------------------------------------------- 水系
A('# 场外河 + 池塘')
A('river = sheet([')
for row in (-4.2, 0.0, 4.2):
    pts = []
    for i in range(46):
        x = -90.0 + i * 4.0
        pts.append("(%s,%s,%s)" % (f(x), f(-(river_y(x) + row)), f(WZ_OUT - 0.2)))
    A("  [" + ",".join(pts) + "],")
A('], t=0.4) | %s' % M("water", ", alpha=0.80, transmission=0.45"))
A('pond = cyl(%s, 0.35, segs=36)' % f(POND_R))
A('  | move(%s,%s,%s)' % (f(POND[0]), f(-POND[1]), f(WZ_OUT - 0.175)))
A('  | %s' % M("water", ", alpha=0.80, transmission=0.45"))
A('')

A('# 场内两条小溪（沿 z 纵向）')
for idx, s in enumerate((STREAM_A, STREAM_B)):
    A('stream_%d = sheet([' % idx)
    for side in (-s["half"], 0.0, s["half"]):
        pts = []
        for i in range(28):
            z = -27.0 + i * 2.0
            pts.append("(%s,%s,%s)" % (f(stream_x(s, z) + side), f(-z), f(s["water"])))
        A("  [" + ",".join(pts) + "],")
    A('], t=0.3) | %s' % M("stream", ", alpha=0.88, transmission=0.25"))
A('')

# ---------------------------------------------------------------- 环山
for idx, m in enumerate(MOUNTAINS):
    mx, my, mh, mr, yaw, sx, sy = m
    mz = terrain_z(mx, my) - 1.5 + mh * 0.5
    tone = "mtn_near" if math.hypot(mx, my) < 70 else "mtn_far"
    A('mtn_%02d = ' % idx + part('cone(%s,%s,%s,segs=9)' % (f(mr), f(mr * 0.10), f(mh)),
                                 ['scale(%s,%s,1)' % (f(sx), f(sy)),
                                  'rot(0,0,%s)' % f(yaw),
                                  'move(%s,%s,%s)' % (f(mx), f(-my), f(mz)),
                                  M(tone), 'flat()']))
A('')

# ---------------------------------------------------------------- 植被
A('_cf_trunk = ' + part('cyl(0.20,4.6,segs=9)', ['move(0,0,2.3)', M("bark")]))
for k, (cz, cr, ch) in enumerate(((4.4, 1.80, 3.3), (6.0, 1.40, 2.9), (7.5, 0.95, 2.5))):
    A('_cf_c%d = ' % k + part('cone(%s,%s,%s,segs=9)' % (f(cr), f(cr * 0.10), f(ch)),
                              ['move(0,0,%s)' % f(cz), M("conifer"), 'flat()']))
for nm, proto in (("t_conifer_trunk", "_cf_trunk"), ("t_conifer_c0", "_cf_c0"),
                  ("t_conifer_c1", "_cf_c1"), ("t_conifer_c2", "_cf_c2")):
    A(inst(proto, conifers, nm, "trees"))

A('_bl_trunk = ' + part('cyl(0.26,3.8,segs=9)', ['move(0,0,1.9)', M("bark")]))
A('_bl_crown = ' + part('icosphere(2.05,subdiv=1)', ['move(0,0,5.1)', M("broadleaf"), 'flat()']))
A(inst("_bl_trunk", broadleaf, "t_broad_trunk", "trees"))
A(inst("_bl_crown", broadleaf, "t_broad_crown", "trees"))

A('_bush = ' + part('icosphere(0.85,subdiv=0)', ['move(0,0,0.55)', M("bush"), 'flat()']))
A(inst("_bush", bushes, "bush", "props"))
A('_rock = ' + part('icosphere(0.65,subdiv=0)', ['move(0,0,0.28)', M("rock"), 'flat()']))
A(inst("_rock", rocks, "rock", "props"))
A('')

# ---------------------------------------------------------------- 围栏（升级）
A('# 围栏：尖顶立柱 + 三根横杆 + 南侧大门缺口')
posts = []
for x in range(-40, 41, 4):
    if x in (-4, 0, 4):
        continue                      # 南侧大门缺口（z=+28 一侧）
    posts += [(float(x), -FY, 0.0, 1.0), (float(x), FY, 0.0, 1.0)]
for z in range(-24, 25, 4):
    posts += [(-FX, float(z), 0.0, 1.0), (FX, float(z), 0.0, 1.0)]

A('_fpost = ' + part('box(0.17,0.17,1.55)', ['bevel("all",0.02)', 'move(0,0,0.77)', M("wood")]))
A(inst("_fpost", posts, "fence_post", "fence", sink=0.05))
A('_fcap = ' + part('cone(0.145,0.012,0.22,segs=4)', ['rot(0,0,45)', 'move(0,0,1.66)', M("wood_dk")]))
A(inst("_fcap", posts, "fence_cap", "fence", sink=0.05))

hz_lv = (0.42, 0.86, 1.28)
rails_h, rails_v = [], []
for z in (-FY, FY):
    xs = list(range(-40, 41, 4))
    for i in range(len(xs) - 1):
        mid = (xs[i] + xs[i + 1]) / 2.0
        if z == FY and abs(mid) < 4.5:
            continue                  # 大门开口
        for hz in hz_lv:
            rails_h.append((mid, z, hz))
for x in (-FX, FX):
    zs = list(range(-24, 25, 4))
    for i in range(len(zs) - 1):
        for hz in hz_lv:
            rails_v.append((x, (zs[i] + zs[i + 1]) / 2.0, hz))
def rail_line(items, yaw, name, hump=0.02):
    at = ",".join("(%s,%s,%s)" % (f(x), f(-z), f(prop_z(x, z) + hz))
                  for x, z, hz in items)
    rot = ",".join("(0,0,%s)" % f(yaw) for _ in items)
    return ('inst(_rail, at=[%s], rot=[%s], group="fence", name="%s")'
            % (at, rot, name))


A('_rail = ' + part('box(4.05,0.09,0.15)', ['bevel("all",0.015)', M("wood")]))
A(rail_line(rails_h, 0, "fence_rail_x"))
A(rail_line(rails_v, 90, "fence_rail_y"))
A('')

# ---------------------------------------------------------------- 建筑生成器
def building(prefix, cx, cz, hw, hd, wall_h, roof_style, wall_mat, roof_mat, open_front=True):
    z0 = terrain_z(cx, cz)
    out = []
    # 地台
    out.append('%s_floor = ' % prefix + part('box(%s,%s,0.16)' % (f(hw * 2 + 0.5), f(hd * 2 + 0.5)),
                                             ['bevel("all",0.05)', 'move(0,0,0.08)', M("wood_dk")]))
    out.append('  | move(%s,%s,%s)' % (f(cx), f(-cz), f(z0)))
    # 立柱
    out.append('_%s_post = ' % prefix + part('box(0.22,0.22,%s)' % f(wall_h),
                                             ['bevel("all",0.03)', 'move(0,0,%s)' % f(wall_h / 2), M("wood")]))
    for sx in (-1, 1):
        for sz in (-1, 1):
            out.append(inst('_%s_post' % prefix,
                            [(cx + sx * (hw - 0.15), cz + sz * (hd - 0.15), 0.0, 1.0)],
                            '%s_post%s%s' % (prefix, 'l' if sx < 0 else 'r', 'b' if sz > 0 else 'f'),
                            'buildings', sink=0.02))
    # 后墙 + 侧墙
    out.append('_%s_back = ' % prefix + part('box(%s,0.18,%s)' % (f(hw * 2), f(wall_h)),
                                             ['bevel("all",0.02)', 'move(0,0,%s)' % f(wall_h / 2), M(wall_mat)]))
    out.append(inst('_%s_back' % prefix, [(cx, cz - hd + 0.12, 0.0, 1.0)],
                    '%s_back' % prefix, 'buildings', sink=0.02))
    out.append('_%s_side = ' % prefix + part('box(0.18,%s,%s)' % (f(hd * 2 - 0.3), f(wall_h)),
                                             ['bevel("all",0.02)', 'move(0,0,%s)' % f(wall_h / 2), M(wall_mat)]))
    for sx, nm in ((-1, 'l'), (1, 'r')):
        out.append(inst('_%s_side' % prefix, [(cx + sx * (hw - 0.1), cz, 0.0, 1.0)],
                        '%s_side%s' % (prefix, nm), 'buildings', sink=0.02))
    # 屋顶
    if roof_style == 'shed':
        out.append('_%s_roof = ' % prefix + part(
            'box(%s,%s,0.22)' % (f(hw * 2 + 1.1), f(hd * 2 + 1.0)),
            ['rot(-9,0,0)', 'move(0,0,%s)' % f(wall_h + 0.32), M(roof_mat)]))
        out.append(inst('_%s_roof' % prefix, [(cx, cz, 0.0, 1.0)], '%s_roof' % prefix,
                        'buildings', sink=0.02))
        # 前檐横梁：让棚子看起来有骨架，而不是一块浮空的板
        out.append('%s_header = ' % prefix + part(
            'box(%s,0.24,0.26)' % f(hw * 2 - 0.2),
            ['move(%s,%s,%s)' % (f(cx), f(-(cz - hd + 0.15)), f(z0 + wall_h - 0.13)), M("wood_dk")]))
        # 檐口压条（贴屋顶前沿）
        out.append('%s_eave = ' % prefix + part(
            'box(%s,0.16,0.30)' % f(hw * 2 + 1.2),
            ['rot(-9,0,0)', 'move(%s,%s,%s)' % (
                f(cx), f(-(cz - hd - 0.42)), f(z0 + wall_h + 0.32 - 0.55)), M("wood_dk")]))
    else:
        for sgn, nm in ((1, 'a'), (-1, 'b')):
            out.append('%s_roof%s = ' % (prefix, nm) + part(
                'box(%s,3.4,0.20)' % f(hw * 2 + 1.2),
                ['rot(%s,0,0)' % f(24 * sgn),
                 'move(%s,%s,%s)' % (f(cx), f(-(cz + sgn * 1.5)), f(z0 + wall_h + 0.85)),
                 M(roof_mat)]))
    return out


for line in building("warehouse", -30.0, 18.0, 5.0, 3.4, 3.6, 'gable', "barn", "roof_red"):
    A(line)
for line in building("cowshed", -10.0, 20.0, 4.2, 3.0, 2.4, 'shed', "wood", "roof_wood"):
    A(line)
for line in building("horseshed", 12.0, 20.0, 4.2, 3.0, 2.4, 'shed', "wood", "roof_wood"):
    A(line)
for line in building("sheepshed", 30.0, 18.0, 4.2, 3.0, 2.4, 'shed', "wood", "roof_wood"):
    A(line)
A('')

# ---------------------------------------------------------------- 大门
A('# 大门（牌匾文字在 JS 端用 Canvas 贴图，sculta 只出木结构）')
gz = terrain_z(0.0, 28.0)
A('_gate_post = ' + part('box(0.42,0.42,3.3)', ['bevel("all",0.05)', 'move(0,0,1.65)', M("wood")]))
for sx, nm in ((-1, 'l'), (1, 'r')):
    A(inst('_gate_post', [(sx * 4.2, 28.0, 0.0, 1.0)], 'gate_post%s' % nm, 'gate', sink=0.03))
A('gate_beam = ' + part('box(9.6,0.5,0.52)', ['bevel("all",0.05)', 'move(0,0,3.28)', M("wood")]))
A('  | move(0,-28,%s)' % f(gz))
for sx, nm in ((-1, 'l'), (1, 'r')):
    A('gate_brace%s = ' % nm + part('box(0.16,0.16,2.6)', ['bevel("all",0.03)', M("wood_dk")]))
    A('  | rot(0,%s,0)' % f(38 * sx))
    A('  | move(%s,-28,%s)' % (f(sx * 4.2), f(gz + 1.62)))
A('')

# ---------------------------------------------------------------- 路灯
A('# 路灯：柱 + 灯罩（灯罩材质 emissive 由 JS 夜间点亮）')
LAMPS = [(-30.0, 24.5), (-20.0, 24.0), (0.0, 24.5), (20.0, 24.0), (36.0, 22.0), (2.0, 8.0)]
A('_lamp_post = ' + part('cyl(0.10,2.9,segs=8)', ['move(0,0,1.45)', M("lamp_post")]))
A(inst("_lamp_post", [(x, z, 0.0, 1.0) for x, z in LAMPS], "lamp_post", "lamps", sink=0.05))
A('_lamp_head = ' + part('box(0.34,0.34,0.32)',
                         ['bevel("all",0.05)', 'move(0,0,3.0)', M("lamp_glass")]))
A(inst("_lamp_head", [(x, z, 0.0, 1.0) for x, z in LAMPS], "lamp_head", "lamps", sink=0.05))
A('_lamp_cap = ' + part('cone(0.26,0.03,0.18,segs=6)', ['move(0,0,3.24)', M("lamp_post")]))
A(inst("_lamp_cap", [(x, z, 0.0, 1.0) for x, z in LAMPS], "lamp_cap", "lamps", sink=0.05))
A('')

# ---------------------------------------------------------------- 稻草人
A('# 稻草人 ×3')
SCARE = [(-30.0, -15.0, 20.0), (-17.0, -6.5, 200.0), (-25.0, 1.0, 300.0)]
A('_sc_post = ' + part('cyl(0.07,1.9,segs=6)', ['move(0,0,0.95)', M("wood_dk")]))
A('_sc_arm = ' + part('box(1.5,0.09,0.09)', ['move(0,0,1.42)', M("wood_dk")]))
A('_sc_body = ' + part('box(0.56,0.34,0.62)', ['bevel("all",0.06)', 'move(0,0,1.12)', M("straw")]))
A('_sc_head = ' + part('sphere(0.19,segs=10,rings=7)', ['move(0,0,1.72)', M("straw")]))
A('_sc_hat = ' + part('cone(0.30,0.03,0.22,segs=8)', ['move(0,0,1.92)', M("wood")]))
for nm, proto in (("scare_post", "_sc_post"), ("scare_arm", "_sc_arm"),
                  ("scare_body", "_sc_body"), ("scare_head", "_sc_head"),
                  ("scare_hat", "_sc_hat")):
    A(inst(proto, [(x, z, 0.0, 1.0) for x, z, _ in
                   [(s[0], s[1], s[2]) for s in SCARE]], nm, "props"))
A('')

# ---------------------------------------------------------------- 动物
def emit_animal(species, parts, items):
    """parts: list of (protoName, dsl, matName)"""
    for nm, dsl, mat in parts:
        A('_%s_%s = ' % (species, nm) + dsl)
    for nm, dsl, mat in parts:
        A(inst('_%s_%s' % (species, nm), items, '%s_%s' % (species, nm), 'animals'))
    A('')


A('# 牛')
cow_parts = [
    ("body", part('box(1.95,0.88,0.92)', ['bevel("all",0.30)', 'smooth(35)', 'move(0,0,1.06)', M("cow_white")]), "cow_white"),
    ("head", part('box(0.64,0.52,0.50)', ['bevel("all",0.18)', 'smooth(35)', 'move(1.22,0,1.20)', M("cow_white")]), "cow_white"),
    ("muzzle", part('box(0.34,0.36,0.26)', ['bevel("all",0.10)', 'smooth(35)', 'move(1.50,0,1.02)', M("cow_pink")]), "cow_pink"),
    ("nose", part('box(0.10,0.26,0.18)', ['bevel("all",0.045)', 'smooth(35)', 'move(1.68,0,1.06)', M("cow_black")]), "cow_black"),
    ("ear_l", part('box(0.2,0.1,0.09)', ['bevel("all",0.02)', 'smooth(35)', 'move(1.06,-0.30,1.44)', M("cow_white")]), "cow_white"),
    ("ear_r", part('box(0.2,0.1,0.09)', ['bevel("all",0.02)', 'smooth(35)', 'move(1.06,0.30,1.44)', M("cow_white")]), "cow_white"),
    ("horn_l", part('cone(0.05,0.022,0.2,segs=8)', ['move(1.12,-0.17,1.56)', M("sheep_fc")]), "sheep_fc"),
    ("horn_r", part('cone(0.05,0.022,0.2,segs=8)', ['move(1.12,0.17,1.56)', M("sheep_fc")]), "sheep_fc"),
    ("leg_fl", part('cyl(0.105,0.60,segs=10)', ['move(0.66,-0.31,0.30)', M("cow_white")]), "cow_white"),
    ("leg_fr", part('cyl(0.105,0.60,segs=10)', ['move(0.66,0.31,0.30)', M("cow_white")]), "cow_white"),
    ("leg_bl", part('cyl(0.105,0.60,segs=10)', ['move(-0.66,-0.31,0.30)', M("cow_white")]), "cow_white"),
    ("leg_br", part('cyl(0.105,0.60,segs=10)', ['move(-0.66,0.31,0.30)', M("cow_white")]), "cow_white"),
    ("tail", part('box(0.09,0.09,0.6)', ['move(-1.02,0,0.95)', M("cow_white")]), "cow_white"),
    ("patch0", part('box(0.62,0.03,0.42)', ['bevel("all",0.012)', 'move(0.30,0.445,1.20)', M("cow_black")]), "cow_black"),
    ("patch1", part('box(0.55,0.03,0.50)', ['bevel("all",0.012)', 'move(-0.45,-0.445,1.02)', M("cow_black")]), "cow_black"),
    ("patch2", part('box(0.70,0.50,0.03)', ['bevel("all",0.012)', 'move(0.10,0,1.52)', M("cow_black")]), "cow_black"),
    ("patch3", part('box(0.62,0.55,0.03)', ['bevel("all",0.012)', 'move(-0.20,0,0.60)', M("cow_black")]), "cow_black"),
]
emit_animal("cow", cow_parts, animals["cow"])

A('# 马')
horse_parts = [
    ("body", part('box(2.05,0.72,0.85)', ['bevel("all",0.12)', 'smooth(35)', 'move(0,0,1.36)', M("horse")]), "horse"),
    ("neck", part('box(0.42,0.5,1.0)', ['bevel("all",0.1)', 'smooth(35)', 'rot(0,-32,0)', 'move(0.78,0,1.82)', M("horse")]), "horse"),
    ("head", part('box(0.64,0.4,0.38)', ['bevel("all",0.09)', 'smooth(35)', 'rot(0,-18,0)', 'move(1.24,0,2.16)', M("horse")]), "horse"),
    ("muzzle", part('box(0.3,0.3,0.26)', ['bevel("all",0.06)', 'smooth(35)', 'rot(0,-18,0)', 'move(1.55,0,2.02)', M("horse_dk")]), "horse_dk"),
    ("mane", part('box(0.1,0.14,1.05)', ['rot(0,-32,0)', 'move(0.62,0,1.98)', M("horse_dk")]), "horse_dk"),
    ("tail", part('box(0.12,0.16,0.9)', ['rot(0,20,0)', 'move(-1.06,0,1.15)', M("horse_dk")]), "horse_dk"),
    ("leg_fl", part('cyl(0.08,1.02,segs=10)', ['move(0.74,-0.26,0.51)', M("horse")]), "horse"),
    ("leg_fr", part('cyl(0.08,1.02,segs=10)', ['move(0.74,0.26,0.51)', M("horse")]), "horse"),
    ("leg_bl", part('cyl(0.08,1.02,segs=10)', ['move(-0.74,-0.26,0.51)', M("horse")]), "horse"),
    ("leg_br", part('cyl(0.08,1.02,segs=10)', ['move(-0.74,0.26,0.51)', M("horse")]), "horse"),
]
emit_animal("horse", horse_parts, animals["horse"])

A('# 羊')
sheep_parts = [
    ("body", part('sphere(0.52,segs=12,rings=8)', ['scale(1.42,1.05,1.02)', 'move(0,0,0.74)', M("sheep"), 'flat()']), "sheep"),
    ("head", part('sphere(0.21,segs=10,rings=7)', ['move(0.66,0,0.86)', M("sheep_fc"), 'flat()']), "sheep_fc"),
    ("ear_l", part('box(0.14,0.09,0.06)', ['move(0.60,-0.20,0.94)', M("sheep_fc")]), "sheep_fc"),
    ("ear_r", part('box(0.14,0.09,0.06)', ['move(0.60,0.20,0.94)', M("sheep_fc")]), "sheep_fc"),
    ("leg_fl", part('cyl(0.055,0.38,segs=8)', ['move(0.38,-0.23,0.19)', M("sheep_fc")]), "sheep_fc"),
    ("leg_fr", part('cyl(0.055,0.38,segs=8)', ['move(0.38,0.23,0.19)', M("sheep_fc")]), "sheep_fc"),
    ("leg_bl", part('cyl(0.055,0.38,segs=8)', ['move(-0.38,-0.23,0.19)', M("sheep_fc")]), "sheep_fc"),
    ("leg_br", part('cyl(0.055,0.38,segs=8)', ['move(-0.38,0.23,0.19)', M("sheep_fc")]), "sheep_fc"),
]
emit_animal("sheep", sheep_parts, animals["sheep"])

A('# 猫')
cat_parts = [
    ("body", part('box(0.52,0.28,0.28)', ['bevel("all",0.10)', 'smooth(35)', 'move(0,0,0.30)', M("cat")]), "cat"),
    ("head", part('sphere(0.17,segs=10,rings=8)', ['smooth(35)', 'move(0.32,0,0.40)', M("cat")]), "cat"),
    ("muzzle", part('box(0.10,0.12,0.09)', ['bevel("all",0.02)', 'smooth(35)', 'move(0.44,0,0.36)', M("cat_white")]), "cat_white"),
    ("ear_l", part('cone(0.07,0.005,0.12,segs=4)', ['move(0.30,-0.10,0.55)', M("cat")]), "cat"),
    ("ear_r", part('cone(0.07,0.005,0.12,segs=4)', ['move(0.30,0.10,0.55)', M("cat")]), "cat"),
    ("tail", part('box(0.10,0.06,0.42)', ['rot(0,28,0)', 'move(-0.32,0,0.40)', M("cat")]), "cat"),
    ("leg_fl", part('cyl(0.035,0.22,segs=6)', ['move(0.18,-0.09,0.11)', M("cat_white")]), "cat_white"),
    ("leg_fr", part('cyl(0.035,0.22,segs=6)', ['move(0.18,0.09,0.11)', M("cat_white")]), "cat_white"),
    ("leg_bl", part('cyl(0.035,0.22,segs=6)', ['move(-0.18,-0.09,0.11)', M("cat_white")]), "cat_white"),
    ("leg_br", part('cyl(0.035,0.22,segs=6)', ['move(-0.18,0.09,0.11)', M("cat_white")]), "cat_white"),
]
emit_animal("cat", cat_parts, animals["cat"])

A('# 狗')
dog_parts = [
    ("body", part('box(0.78,0.34,0.34)', ['bevel("all",0.10)', 'smooth(35)', 'move(0,0,0.44)', M("dog")]), "dog"),
    ("head", part('box(0.32,0.28,0.28)', ['bevel("all",0.08)', 'smooth(35)', 'move(0.50,0,0.60)', M("dog")]), "dog"),
    ("muzzle", part('box(0.18,0.18,0.16)', ['bevel("all",0.04)', 'smooth(35)', 'move(0.68,0,0.52)', M("dog_dk")]), "dog_dk"),
    ("ear_l", part('box(0.10,0.07,0.14)', ['move(0.48,-0.14,0.76)', M("dog_dk")]), "dog_dk"),
    ("ear_r", part('box(0.10,0.07,0.14)', ['move(0.48,0.14,0.76)', M("dog_dk")]), "dog_dk"),
    ("tail", part('box(0.12,0.08,0.36)', ['rot(0,-40,0)', 'move(-0.46,0,0.62)', M("dog")]), "dog"),
    ("leg_fl", part('cyl(0.05,0.30,segs=6)', ['move(0.26,-0.12,0.15)', M("dog_dk")]), "dog_dk"),
    ("leg_fr", part('cyl(0.05,0.30,segs=6)', ['move(0.26,0.12,0.15)', M("dog_dk")]), "dog_dk"),
    ("leg_bl", part('cyl(0.05,0.30,segs=6)', ['move(-0.26,-0.12,0.15)', M("dog_dk")]), "dog_dk"),
    ("leg_br", part('cyl(0.05,0.30,segs=6)', ['move(-0.26,0.12,0.15)', M("dog_dk")]), "dog_dk"),
]
emit_animal("dog", dog_parts, animals["dog"])

A('# 鸡')
chicken_parts = [
    ("body", part('sphere(0.20,segs=10,rings=7)', ['scale(1.25,1.0,1.0)', 'move(0,0,0.28)', M("sheep"), 'flat()']), "sheep"),
    ("head", part('sphere(0.10,segs=8,rings=6)', ['move(0.22,0,0.42)', M("sheep")]), "sheep"),
    ("beak", part('box(0.10,0.05,0.05)', ['move(0.33,0,0.42)', M("beak")]), "beak"),
    ("comb", part('box(0.07,0.04,0.09)', ['move(0.20,0,0.52)', M("comb")]), "comb"),
    ("tail", part('box(0.08,0.14,0.14)', ['move(-0.20,0,0.38)', M("sheep")]), "sheep"),
    ("leg_l", part('cyl(0.02,0.12,segs=6)', ['move(0.06,-0.05,0.06)', M("beak")]), "beak"),
    ("leg_r", part('cyl(0.02,0.12,segs=6)', ['move(0.06,0.05,0.06)', M("beak")]), "beak"),
]
emit_animal("chicken", chicken_parts, animals["chicken"])

A('# 鸭')
duck_parts = [
    ("body", part('sphere(0.22,segs=10,rings=7)', ['scale(1.4,1.05,0.85)', 'move(0,0,0.26)', M("duck_brown"), 'flat()']), "duck_brown"),
    ("neck", part('box(0.10,0.10,0.20)', ['bevel("all",0.03)', 'move(0.18,0,0.36)', M("duck_brown")]), "duck_brown"),
    ("head", part('sphere(0.10,segs=8,rings=6)', ['move(0.26,0,0.46)', M("duck_brown")]), "duck_brown"),
    ("bill", part('box(0.13,0.07,0.045)', ['move(0.37,0,0.44)', M("beak")]), "beak"),
    ("tail", part('box(0.10,0.12,0.10)', ['move(-0.26,0,0.32)', M("duck_brown")]), "duck_brown"),
    ("leg_l", part('cyl(0.025,0.10,segs=6)', ['move(0.07,-0.06,0.05)', M("beak")]), "beak"),
    ("leg_r", part('cyl(0.025,0.10,segs=6)', ['move(0.07,0.06,0.05)', M("beak")]), "beak"),
]
emit_animal("duck", duck_parts, animals["duck"])

A('# 鹅')
goose_parts = [
    ("body", part('sphere(0.30,segs=12,rings=8)', ['scale(1.5,1.05,1.0)', 'move(0,0,0.34)', M("sheep"), 'flat()']), "sheep"),
    ("neck", part('box(0.13,0.13,0.52)', ['bevel("all",0.04)', 'move(0.26,0,0.66)', M("sheep")]), "sheep"),
    ("head", part('sphere(0.11,segs=8,rings=6)', ['move(0.30,0,0.92)', M("sheep")]), "sheep"),
    ("beak", part('box(0.15,0.08,0.05)', ['move(0.42,0,0.90)', M("beak")]), "beak"),
    ("wing_l", part('box(0.42,0.06,0.26)', ['move(-0.05,-0.28,0.40)', M("sheep")]), "sheep"),
    ("wing_r", part('box(0.42,0.06,0.26)', ['move(-0.05,0.28,0.40)', M("sheep")]), "sheep"),
    ("leg_l", part('cyl(0.03,0.16,segs=6)', ['move(0.09,-0.09,0.08)', M("beak")]), "beak"),
    ("leg_r", part('cyl(0.03,0.16,segs=6)', ['move(0.09,0.09,0.08)', M("beak")]), "beak"),
]
emit_animal("goose", goose_parts, animals["goose"])

A('# 牧羊犬')
sheepdog_parts = [
    ("body", part('box(0.82,0.36,0.36)', ['bevel("all",0.10)', 'smooth(35)', 'move(0,0,0.46)', M("cow_black")]), "cow_black"),
    ("chest", part('box(0.30,0.34,0.30)', ['bevel("all",0.06)', 'smooth(35)', 'move(0.30,0,0.48)', M("sheep")]), "sheep"),
    ("head", part('box(0.34,0.30,0.30)', ['bevel("all",0.08)', 'smooth(35)', 'move(0.52,0,0.62)', M("cow_black")]), "cow_black"),
    ("muzzle", part('box(0.18,0.18,0.16)', ['bevel("all",0.04)', 'smooth(35)', 'move(0.70,0,0.54)', M("sheep")]), "sheep"),
    ("ear_l", part('box(0.10,0.07,0.14)', ['move(0.50,-0.15,0.78)', M("cow_black")]), "cow_black"),
    ("ear_r", part('box(0.10,0.07,0.14)', ['move(0.50,0.15,0.78)', M("cow_black")]), "cow_black"),
    ("tail", part('box(0.12,0.08,0.40)', ['rot(0,-40,0)', 'move(-0.48,0,0.66)', M("cow_black")]), "cow_black"),
    ("leg_fl", part('cyl(0.05,0.32,segs=6)', ['move(0.28,-0.13,0.16)', M("cow_black")]), "cow_black"),
    ("leg_fr", part('cyl(0.05,0.32,segs=6)', ['move(0.28,0.13,0.16)', M("cow_black")]), "cow_black"),
    ("leg_bl", part('cyl(0.05,0.32,segs=6)', ['move(-0.28,-0.13,0.16)', M("cow_black")]), "cow_black"),
    ("leg_br", part('cyl(0.05,0.32,segs=6)', ['move(-0.28,0.13,0.16)', M("cow_black")]), "cow_black"),
]
emit_animal("sheepdog", sheepdog_parts, animals["sheepdog"])

# ---------------------------------------------------------------- 草垛 / 水槽
A('# 草垛与水槽')
hays = []
for i in range(8):
    hays.append((-18.0 + (i % 4) * 2.0, 16.0 - (i // 4) * 2.2, 0.0, 1.0))
A('_hay = ' + part('cyl(0.85,1.1,segs=12,axis=x)', ['move(0,0,0.55)', M("hay"), 'flat()']))
A(inst("_hay", hays, "haybale", "props"))
A('_trough = ' + part('box(2.6,0.9,0.55)', ['bevel("all",0.06)', 'move(0,0,0.27)', M("metal")]))
A(inst("_trough", [(-10.0, 14.4, 0.0, 1.0), (12.0, 14.4, 0.0, 1.0), (30.0, 12.4, 0.0, 1.0)],
       "water_trough", "props"))
A('')

# ---------------------------------------------------------------- 人物与车辆（v3）
A('# 农夫 / 剪草工 / 拖拉机 / 运输车')

def emit_static(prefix, parts, items):
    """与 emit_animal 同构，但归 props 组、节点名不进动物正则（纯静态摆件）。
    parts: [(protoName, dsl), ...]，dsl 里已含材质。"""
    for nm, dsl in parts:
        A('_%s_%s = ' % (prefix, nm) + dsl)
    for nm, dsl in parts:
        A(inst('_%s_%s' % (prefix, nm), items, '%s_%s' % (prefix, nm), "props"))
    A('')

def human_parts(shirt, with_mower=False):
    P = [
        ("leg_l", part('box(0.18,0.20,0.70)', ['move(0,-0.13,0.35)', M("pants")])),
        ("leg_r", part('box(0.18,0.20,0.70)', ['move(0,0.13,0.35)', M("pants")])),
        ("body", part('box(0.44,0.28,0.62)', ['bevel("all",0.06)', 'smooth(35)', 'move(0,0,0.98)', M(shirt)])),
        ("arm_l", part('box(0.13,0.15,0.58)', ['bevel("all",0.04)', 'smooth(35)', 'move(0,-0.24,0.98)', M(shirt)])),
        ("arm_r", part('box(0.13,0.15,0.58)', ['bevel("all",0.04)', 'smooth(35)', 'move(0,0.24,0.98)', M(shirt)])),
        ("head", part('sphere(0.16,segs=10,rings=8)', ['smooth(35)', 'move(0.03,0,1.40)', M("skin")])),
        ("hat_brim", part('cyl(0.30,0.04,segs=12)', ['move(0.03,0,1.53)', M("straw_hat")])),
        ("hat_top", part('cone(0.19,0.02,0.20,segs=10)', ['move(0.03,0,1.64)', M("straw_hat")])),
    ]
    if with_mower:
        P += [
            ("deck", part('box(0.60,0.42,0.14)', ['bevel("all",0.04)', 'move(0.62,0,0.14)', M("tractor_red")])),
            ("wfl", part('cyl(0.09,0.06,segs=8,axis=y)', ['move(0.42,-0.24,0.09)', M("tire")])),
            ("wfr", part('cyl(0.09,0.06,segs=8,axis=y)', ['move(0.42,0.24,0.09)', M("tire")])),
            ("wbl", part('cyl(0.09,0.06,segs=8,axis=y)', ['move(0.82,-0.24,0.09)', M("tire")])),
            ("wbr", part('cyl(0.09,0.06,segs=8,axis=y)', ['move(0.82,0.24,0.09)', M("tire")])),
            ("handle", part('box(0.05,0.05,0.70)', ['move(0.30,0,0.52)', M("metal")])),
        ]
    return P

def tractor_parts():
    return [
        ("wfl", part('cyl(0.30,0.22,segs=10,axis=y)', ['move(0.62,-0.58,0.30)', M("tire")])),
        ("wfr", part('cyl(0.30,0.22,segs=10,axis=y)', ['move(0.62,0.58,0.30)', M("tire")])),
        ("wbl", part('cyl(0.42,0.28,segs=10,axis=y)', ['move(-0.62,-0.60,0.42)', M("tire")])),
        ("wbr", part('cyl(0.42,0.28,segs=10,axis=y)', ['move(-0.62,0.60,0.42)', M("tire")])),
        ("chassis", part('box(1.7,0.80,0.45)', ['bevel("all",0.08)', 'move(0,0,0.62)', M("tractor_red")])),
        ("hood", part('box(0.75,0.72,0.50)', ['bevel("all",0.08)', 'move(0.55,0,0.95)', M("tractor_red")])),
        ("seat", part('box(0.50,0.60,0.45)', ['bevel("all",0.06)', 'move(-0.45,0,1.00)', M("tractor_red")])),
        ("exhaust", part('cyl(0.05,0.50,segs=8)', ['move(0.50,0,1.35)', M("metal")])),
    ]

def truck_parts():
    return [
        ("wfl", part('cyl(0.34,0.24,segs=10,axis=y)', ['move(0.95,-0.62,0.34)', M("tire")])),
        ("wfr", part('cyl(0.34,0.24,segs=10,axis=y)', ['move(0.95,0.62,0.34)', M("tire")])),
        ("wbl", part('cyl(0.34,0.24,segs=10,axis=y)', ['move(-0.95,-0.62,0.34)', M("tire")])),
        ("wbr", part('cyl(0.34,0.24,segs=10,axis=y)', ['move(-0.95,0.62,0.34)', M("tire")])),
        ("chassis", part('box(2.7,1.15,0.35)', ['bevel("all",0.06)', 'move(0,0,0.55)', M("truck_blue")])),
        ("bed", part('box(1.7,1.20,0.55)', ['bevel("all",0.06)', 'move(-0.40,0,0.95)', M("wood")])),
        ("cab", part('box(0.80,1.10,0.90)', ['bevel("all",0.08)', 'move(0.95,0,1.00)', M("truck_blue")])),
        ("crate", part('box(0.60,0.60,0.50)', ['bevel("all",0.04)', 'move(-0.55,0,1.45)', M("hay")])),
    ]

FARMERS  = [(-28.25, -16.25, 0.0, 1.0)]
MOWERS   = [(10.0, -8.0, -25.0, 1.0)]
TRACTORS = [(-23.0, 12.5, 0.0, 1.0)]
TRUCKS   = [(-16.0, 11.5, 0.0, 1.0)]
emit_static("farmer", human_parts("shirt_blue"), FARMERS)
emit_static("mower", human_parts("vest", with_mower=True), MOWERS)
emit_static("tractor", tractor_parts(), TRACTORS)
emit_static("truck", truck_parts(), TRUCKS)


# ---------------------------------------------------------------- 写出
with open(OUT_GLB_SRC, "w", encoding="utf-8", newline="\n") as fh:
    fh.write("\n".join(L) + "\n")

os.makedirs(os.path.dirname(OUT_TERRAIN), exist_ok=True)
with open(OUT_TERRAIN, "w", encoding="utf-8", newline="\n") as fh:
    json.dump({
        "size": SIZE, "grid": GRID, "half": HALF, "step": STEP,
        "heights": [[round(v, 3) for v in row] for row in ZS],
        "pasture": {"fx": FX, "fy": FY},
        "lamps": [[x, z] for x, z in LAMPS],
        "sheds": {
            "cowshed": [-10.0, 20.0], "horseshed": [12.0, 20.0],
            "sheepshed": [30.0, 18.0], "warehouse": [-30.0, 18.0],
        },
        "gate": [0.0, 28.0],
        "field": {"cx": FIELD["cx"], "cz": FIELD["cz"], "hw": FIELD["hw"], "hd": FIELD["hd"]},
        "streams": [
            {"x0": STREAM_A["x0"], "amp": STREAM_A["amp"], "freq": STREAM_A["freq"],
             "water": STREAM_A["water"]},
            {"x0": STREAM_B["x0"], "amp": STREAM_B["amp"], "freq": STREAM_B["freq"],
             "water": STREAM_B["water"]},
        ],
        "plots": [{"id": i, "x": p["cx"], "z": p["cz"], "h": round(p["base"], 3)}
                  for i, p in enumerate([q for q in PADS if q["tag"] == "plot"])],
    }, fh, ensure_ascii=False)

print("wrote %s  lines=%d" % (OUT_GLB_SRC, len(L)))
print("wrote %s" % OUT_TERRAIN)
print("animals:", {k: len(v) for k, v in animals.items()})
print("mountains:", len(MOUNTAINS), "pads:", len(PADS), "lamps:", len(LAMPS))
