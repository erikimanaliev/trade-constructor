# Рисует такелаж для главной тем же светом, что и контейнер из cargo.py (Blender, пакеты bpy, numpy и pillow):
#   python scripts/rig.py <папка для рендеров> [сэмплы]
# Итог: src/assets/rig.webp, все детали на одном листе. Раскладка листа повторена в SHEET из src/pages/ropes.ts.
# Единица длины: точка картинки контейнера. На листе две точки растра на единицу.
#
# Трос и концы строп сняты под разными углами на экране: свет стоит на месте, а деталь поворачивается,
# поэтому блик на качающейся стропе лежит с правильной стороны.
import math, os, sys
import bpy
import numpy as np
from mathutils import Matrix, Vector
from PIL import Image

OUT = sys.argv[1]
S = int(sys.argv[2]) if len(sys.argv) > 2 else 48
os.makedirs(OUT, exist_ok=True)
PX = 2
U = 6.06 / 900
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene


def mat(name, color, rough, metal, bump=0):
    x = bpy.data.materials.new(name)
    x.use_nodes = True
    nt = x.node_tree
    b = nt.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if bump:
        co = nt.nodes.new('ShaderNodeTexCoord')
        t = nt.nodes.new('ShaderNodeTexNoise')
        t.inputs['Scale'].default_value = 0.16
        t.inputs['Detail'].default_value = 5
        nt.links.new(co.outputs['Object'], t.inputs['Vector'])
        r = nt.nodes.new('ShaderNodeMapRange')
        r.inputs[3].default_value = rough - bump
        r.inputs[4].default_value = rough + bump
        nt.links.new(t.outputs[0], r.inputs[0])
        nt.links.new(r.outputs[0], b.inputs['Roughness'])
        m = nt.nodes.new('ShaderNodeMapRange')
        m.inputs[1].default_value, m.inputs[2].default_value = 0.3, 0.7
        m.inputs[3].default_value, m.inputs[4].default_value = 0.72, 1.12
        nt.links.new(t.outputs[0], m.inputs[0])
        mul = nt.nodes.new('ShaderNodeVectorMath')
        mul.operation = 'SCALE'
        mul.inputs[0].default_value = color
        nt.links.new(m.outputs[0], mul.inputs['Scale'])
        nt.links.new(mul.outputs[0], b.inputs['Base Color'])
    return x


WIRE = mat('wire', (0.60, 0.60, 0.60), 0.34, 0.95)
CORE = mat('core', (0.05, 0.05, 0.055), 0.8, 0.2)
ZINC = mat('zinc', (0.52, 0.53, 0.54), 0.42, 0.9, 0.12)
FORGED = mat('forged', (0.30, 0.31, 0.33), 0.42, 0.9, 0.12)
PAINT = mat('paint', (0.045, 0.055, 0.075), 0.42, 0.1, 0.1)
root = bpy.data.objects.new('root', None)
sc.collection.objects.link(root)


def mesh(v, f, m, bevel=0):
    me = bpy.data.meshes.new('m')
    me.from_pydata([tuple(p) for p in v], [], f)
    me.update()
    o = bpy.data.objects.new('m', me)
    sc.collection.objects.link(o)
    me.materials.append(m)
    o.parent = root
    for p in me.polygons:
        p.use_smooth = True
    if bevel:
        d = o.modifiers.new('b', 'BEVEL')
        d.width, d.segments, d.limit_method = bevel, 3, 'ANGLE'
        o.modifiers.new('w', 'WEIGHTED_NORMAL')
    return o


def frames(path):
    """Точки пути и нормали без закручивания."""
    p = np.asarray(path, float)
    t = np.gradient(p, axis=0)
    t /= np.linalg.norm(t, axis=1)[:, None]
    n = np.zeros_like(p)
    a = np.array([0, 0, 1.0]) if abs(t[0][2]) < 0.9 else np.array([1.0, 0, 0])
    n[0] = a - t[0] * a.dot(t[0])
    for i in range(1, len(p)):
        n[i] = n[i - 1] - t[i] * n[i - 1].dot(t[i])
    n /= np.linalg.norm(n, axis=1)[:, None]
    return p, n, np.cross(t, n)


def tube(path, r, m, k=10, caps=True):
    p, n, b = frames(path)
    r = np.broadcast_to(r, len(p))
    a = np.linspace(0, 2 * math.pi, k, endpoint=False)
    v = (p[:, None] + r[:, None, None] * (np.cos(a)[None, :, None] * n[:, None] + np.sin(a)[None, :, None] * b[:, None])).reshape(-1, 3)
    f = [(i * k + j, i * k + (j + 1) % k, (i + 1) * k + (j + 1) % k, (i + 1) * k + j) for i in range(len(p) - 1) for j in range(k)]
    if caps:
        f += [tuple(range(k))[::-1], tuple((len(p) - 1) * k + j for j in range(k))]
    return mesh(v, f, m)


def resample(path, step):
    p = np.asarray(path, float)
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    q = np.linspace(0, s[-1], max(2, round(s[-1] / step) + 1))
    return np.stack([np.interp(q, s, p[:, i]) for i in range(3)], 1), q


def spline(pts, per=24):
    """Катмулл-Ром через точки (x, y, z) или (x, y, z, радиус)."""
    p = [np.asarray(q, float) for q in pts]
    p = [2 * p[0] - p[1], *p, 2 * p[-1] - p[-2]]
    out = []
    for i in range(1, len(p) - 2):
        a, b, c, d = p[i - 1 : i + 3]
        for u in np.linspace(0, 1, per, endpoint=False):
            out.append(0.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u**3))
    return np.array([*out, p[-2]])


R = 5.0
LAY = 66.0


def rope(path, r=R):
    """Канат 6 прядей по 9 наружных проволок. Проволоки в пряди вьются навстречу прядям."""
    p, s = resample(path, 0.8)
    p, n, b = frames(p)
    tube(p, r * 0.52, CORE, 12)
    lay = LAY * r / R
    rs, rc = r * 0.335, r * 0.665
    for i in range(6):
        a = s / lay * 2 * math.pi + i * math.pi / 3
        c = p + rc * (np.cos(a)[:, None] * n + np.sin(a)[:, None] * b)
        _, cn, cb = frames(c)
        # Нормаль пряди берём от оси каната, тогда рисунок точно повторяется через один шаг свивки
        rad = (c - p) / rc
        t = np.gradient(c, axis=0)
        t /= np.linalg.norm(t, axis=1)[:, None]
        cn = rad - t * (rad * t).sum(1)[:, None]
        cn /= np.linalg.norm(cn, axis=1)[:, None]
        cb = np.cross(t, cn)
        tube(c, rs * 0.72, CORE, 10)
        for j in range(9):
            w = -s / lay * 4 * 2 * math.pi + j * 2 * math.pi / 9
            q = c + rs * 0.76 * (np.cos(w)[:, None] * cn + np.sin(w)[:, None] * cb)
            tube(q, rs * 0.262, WIRE, 8, False)


def plate(outline, z0, z1, m, bevel=1.2):
    k = len(outline)
    v = [(x, y, z0) for x, y in outline] + [(x, y, z1) for x, y in outline]
    return mesh(v, [tuple(range(k))[::-1], tuple(range(k, 2 * k))] + [(i, (i + 1) % k, (i + 1) % k + k, i + k) for i in range(k)], m, bevel)


def disc(x, y, r, z0, z1, m, k=48, bevel=0.8):
    return plate([(x + r * math.cos(a), y + r * math.sin(a)) for a in np.linspace(0, 2 * math.pi, k, endpoint=False)], z0, z1, m, bevel)


def turn(o, axis, deg, at=(0, 0, 0)):
    o.matrix_basis = Matrix.Translation(at) @ Matrix.Rotation(math.radians(deg), 4, axis) @ Matrix.Translation(-Vector(at)) @ o.matrix_basis


def eye():
    """Петля на коуше и обжимная втулка. Петля держит то, что в точке (0, 0), трос уходит вверх."""
    loop = [(1.5, 62, 0), (4.5, 50, 0), (10.5, 34, 0), (12.5, 20, 0), (9.5, 8, 0), (0, 2.5, 0), (-9.5, 8, 0), (-12.5, 20, 0), (-10.5, 34, 0), (-4.5, 50, 0), (-1.5, 62, 0)]
    made = set(sc.objects)
    path = spline(loop, 16)
    rope(path, 4.3)
    c = np.array([0, 22, 0])
    inner = c + (path - c) * np.array([0.66, 0.76, 1])
    tube(resample(inner[14:-14], 1)[0], 2.2, ZINC, 10)
    for o in set(sc.objects) - made:
        turn(o, 'Y', 28)
    y = np.array([54, 55, 57, 80, 85, 87])
    tube([(0, q, 0) for q in y], np.array([6.6, 7.6, 8.1, 8.1, 7.2, 6.0]), ZINC, 40)


def shackle():
    """Скоба: палец в углу контейнера, дуга продета в петлю."""
    bow = spline([(-10, -1, 0, 4.2), (-10, 8, 0, 4.2), (-13.5, 20, 0, 4.4), (-12, 32, 0, 4.7), (0, 40, 0, 5), (12, 32, 0, 4.7), (13.5, 20, 0, 4.4), (10, 8, 0, 4.2), (10, -1, 0, 4.2)], 14)
    tube(bow[:, :3], bow[:, 3], ZINC, 20)
    for x in (-10, 10):
        tube([(x - 4.4, 0, 0), (x + 4.4, 0, 0)], 8, ZINC, 32).modifiers.new('b', 'BEVEL').width = 1
    tube([(-19, 0, 0), (18, 0, 0)], 4.2, FORGED, 24)
    tube([(16, 0, 0), (21, 0, 0)], 7, FORGED, 6)


def hook():
    """Крюковая подвеска. Начало координат на нижней дуге кольца, к которому цепляются стропы."""
    made = set(sc.objects)
    a = np.linspace(0, 2 * math.pi, 72)
    q = np.stack([13 * np.sign(np.cos(a)) * np.abs(np.cos(a)) ** 0.8, 24 + 24 * np.sin(a), 0 * a], 1)
    tube(q, 4.4, ZINC, 20, False)
    for o in set(sc.objects) - made:
        turn(o, 'Y', 48)
    h = spline([(0, 112, 0, 8), (0, 96, 0, 8), (3, 86, 0, 8.4), (16, 76, 0, 9.4), (23, 60, 0, 10.6), (17, 43, 0, 11.2), (1, 35, 0, 11), (-15, 41, 0, 9.4), (-23, 54, 0, 7), (-26, 66, 0, 4.4), (-27, 71, 0, 2.6)], 14)
    tube(h[:, :3], h[:, 3], FORGED, 28)
    # Замок зева
    tube([(-24, 63, 0), (-2, 84, 0)], 2, ZINC, 12)
    tube([(0, 99, 0), (0, 101, 0), (0, 110, 0), (0, 112, 0)], np.array([12, 14, 14, 12]), FORGED, 40)
    # Траверса, щёки и шкив
    plate([(-24, 110), (24, 110), (24, 124), (-24, 124)], -15, 15, PAINT, 1.5)
    cheek = [(-20, 112), (20, 112), (31, 126)] + [(33 * math.cos(t), 156 + 33 * math.sin(t)) for t in np.linspace(-0.15, math.pi + 0.15, 40)] + [(-31, 126)]
    for z in (-15, 12):
        plate(cheek, z, z + 3.4, PAINT, 1)
    disc(0, 156, 30, -9, 9, FORGED, 80, 1)
    disc(0, 156, 13, 15, 17.5, FORGED, 64, 0.8)
    disc(0, 156, 7.5, 17, 22, ZINC, 6, 0.7)
    for x, y in ((-16, 120), (16, 120), (-19, 175), (19, 175)):
        disc(x, y, 3.6, 15, 18, ZINC, 6, 0.5)


# Свет из cargo.py
wd = bpy.data.worlds.new('w')
sc.world = wd
wd.use_nodes = True
nt = wd.node_tree
bg = nt.nodes['Background']
bg.inputs[1].default_value = 0.55
# Металлу нужно что отражать: светлое небо и тёмная земля
co, sep, ramp = nt.nodes.new('ShaderNodeTexCoord'), nt.nodes.new('ShaderNodeSeparateXYZ'), nt.nodes.new('ShaderNodeValToRGB')
nt.links.new(co.outputs['Generated'], sep.inputs[0])
mr = nt.nodes.new('ShaderNodeMapRange')
mr.inputs[1].default_value = -1
nt.links.new(sep.outputs['Z'], mr.inputs[0])
nt.links.new(mr.outputs[0], ramp.inputs[0])
e = ramp.color_ramp.elements
e[0].position, e[0].color = 0.38, (0.10, 0.10, 0.12, 1)
e[1].position, e[1].color = 0.75, (1, 0.98, 0.95, 1)
nt.links.new(ramp.outputs[0], bg.inputs[0])
C = Vector((3.03, 1.22, 1.1))


def area(loc, size, energy, color=(1, 1, 1)):
    l = bpy.data.lights.new('a', 'AREA')
    l.size, l.energy, l.color = size, energy, color
    o = bpy.data.objects.new('a', l)
    sc.collection.objects.link(o)
    o.location = loc
    o.rotation_euler = (C - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()


area((8.5, -6, 9), 4.5, 700, (1, 0.97, 0.93))
area((-7.5, -2.5, 3.2), 3, 170)
area((2, 2, 10), 5, 330, (1, 0.99, 0.97))

view = Vector((-0.62, -1, 0.27)).normalized().to_track_quat('Z', 'Y').to_matrix().to_4x4()
cam = bpy.data.cameras.new('c')
cam.type = 'ORTHO'
co = bpy.data.objects.new('c', cam)
sc.collection.objects.link(co)
sc.camera = co
sc.render.engine = 'CYCLES'
sc.cycles.samples = S
sc.cycles.use_denoising = False
sc.render.film_transparent = True
sc.view_settings.view_transform = 'Standard'
sc.render.image_settings.file_format = 'PNG'
sc.render.image_settings.color_mode = 'RGBA'


def clear():
    for o in list(sc.objects):
        if o.type == 'MESH':
            bpy.data.objects.remove(o)


def shoot(name, x0, y0, x1, y1, deg=0):
    """Снимок окна в единицах детали. deg: на сколько деталь повёрнута на экране по часовой стрелке."""
    w, h = x1 - x0, y1 - y0
    k = 2 * PX
    sc.render.resolution_x, sc.render.resolution_y = round(w * k), round(h * k)
    base = Matrix.Translation(C) @ view @ Matrix.Rotation(math.radians(-deg), 4, 'Z') @ Matrix.Scale(U, 4)
    root.matrix_world = base
    cam.ortho_scale = max(w, h) * U
    spot = base @ Vector(((x0 + x1) / 2, (y0 + y1) / 2, 0))
    m = (view @ Matrix.Rotation(math.radians(-deg), 4, 'Z')).to_3x3()
    co.matrix_world = Matrix.Translation(spot + m @ Vector((0, 0, 5))) @ m.to_4x4()
    sc.render.filepath = os.path.join(OUT, name + '.png')
    bpy.ops.render.render(write_still=True)
    im = Image.open(sc.render.filepath).convert('RGBA')
    # Уменьшаем с умноженной прозрачностью, чтобы на краях не было тёмной каймы
    return im.convert('RGBa').resize((round(w * PX), round(h * PX)), Image.LANCZOS).convert('RGBA')


# Лист: крюк слева вверху, рядом строки троса, ниже концы строп
ANG, TURN = 18, 12
sheet = Image.new('RGBA', (1152, 504 + 2 * 204))
hook()
sheet.paste(shoot('hook', -40, -10, 40, 200), (0, 0))
clear()
# Трос: строка на каждые 10°, в ней два шага свивки, чтобы любой кусок брался без склейки
rope([(-LAY, 0, 0), (2 * LAY, 0, 0)])
for i in range(ANG):
    im = shoot(f'rope{i}', 0, -7, LAY, 7, i * 10)
    for n in range(2):
        sheet.paste(im, (160 + n * im.width, i * im.height))
clear()
# Концы строп, поворот на каждые 30°: сначала петля для крюка, потом она же со скобой для угла контейнера
for k, parts in enumerate((eye, shackle)):
    parts()
    for i in range(TURN):
        sheet.paste(shoot(f'end{k}-{i}', -24, -12, 24, 90, i * 30), (i * 96, 504 + k * 204))
sheet.save(os.path.join(OUT, 'sheet.png'))
sheet.save('src/assets/rig.webp', quality=78, method=6, alpha_quality=80)
