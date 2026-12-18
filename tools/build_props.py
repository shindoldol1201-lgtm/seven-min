# 소품 모델 생성 (Blender 5.x, 화면 없이 실행)
#   bl/bin/python tools/build_props.py   → public/models/props.glb
#
# 모서리마다 Bevel(둥근 모따기) + 부드러운 음영, 매트리스·베개·담요는 Subdivision 으로 푹신하게.
# 좌표는 three.js 기준 (x, y=위, z=앞). 각 소품은 원점(바닥 중앙)에 만들고 이름으로 구분한다.
# 재질은 이름만 정하고 실제 색·텍스처는 게임(chars.js)에서 입힌다.
import bpy, bmesh, math, os, random
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'public', 'models')
random.seed(7)

def B(p): return Vector((p[0], -p[2], p[1]))

bpy.ops.wm.read_factory_settings(use_empty=True)

def mat(name):
    return bpy.data.materials.get(name) or bpy.data.materials.new(name)

def active(o):
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o

def apply_mods(o):
    active(o)
    for m in list(o.modifiers): bpy.ops.object.modifier_apply(modifier=m.name)

def setmat(o, name):
    o.data.materials.clear(); o.data.materials.append(mat(name))

def bevel(o, w, seg=3, sub=0):
    if w:
        m = o.modifiers.new('bev', 'BEVEL'); m.width = w; m.segments = seg; m.limit_method = 'ANGLE'; m.angle_limit = math.radians(40)
    if sub:
        s = o.modifiers.new('sub', 'SUBSURF'); s.levels = sub
    apply_mods(o)

def box(size, pos, m, bev=.015, seg=3, sub=0, rot=None):
    bpy.ops.mesh.primitive_cube_add(size=1, location=B(pos))
    o = bpy.context.object; o.scale = (size[0], size[2], size[1])
    if rot: o.rotation_euler = (rot[0], -rot[2], rot[1])
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    setmat(o, m); bevel(o, min(bev, min(size) * .45), seg, sub); return o

def cyl(r, h, pos, m, axis='y', n=32, bev=.004, r2=None):
    bpy.ops.mesh.primitive_cone_add(vertices=n, radius1=r, radius2=r if r2 is None else r2, depth=h, location=B(pos))
    o = bpy.context.object
    if axis == 'x': o.rotation_euler = (0, math.pi / 2, 0)
    if axis == 'z': o.rotation_euler = (math.pi / 2, 0, 0)       # three z = blender -y
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    setmat(o, m); bevel(o, bev, 2); return o

def torus(R, r, pos, m, axis='z', n=48, nm=12):
    bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=r, major_segments=n, minor_segments=nm, location=B(pos))
    o = bpy.context.object
    if axis == 'z': o.rotation_euler = (math.pi / 2, 0, 0)        # 바퀴 면이 앞(z)을 향함
    if axis == 'x': o.rotation_euler = (0, math.pi / 2, 0)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    setmat(o, m); return o

def tube(pts, r, m, res=10):
    cu = bpy.data.curves.new('t', 'CURVE'); cu.dimensions = '3D'; cu.bevel_depth = r; cu.bevel_resolution = 3; cu.use_fill_caps = True; cu.resolution_u = res
    sp = cu.splines.new('POLY' if len(pts) == 2 else 'NURBS'); sp.points.add(len(pts) - 1)
    for i, p in enumerate(pts): v = B(p); sp.points[i].co = (v.x, v.y, v.z, 1)
    if len(pts) > 2: sp.use_endpoint_u = True; sp.order_u = 3
    o = bpy.data.objects.new('t', cu); bpy.context.collection.objects.link(o); active(o)
    bpy.ops.object.convert(target='MESH'); o = bpy.context.object; setmat(o, m); return o

def sphere(r, pos, m, scale=(1, 1, 1), seg=24, rings=14):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=rings, radius=r, location=B(pos))
    o = bpy.context.object; o.scale = (scale[0], scale[2], scale[1]); bpy.ops.object.transform_apply(scale=True); setmat(o, m); return o

def finish(objs, name, uv=1.4):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)   # 원점 = 바닥 중앙
    if len(objs) > 1: bpy.ops.object.join()
    o = bpy.context.object; o.name = name; o.data.name = name
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=1e-5)
    bpy.ops.uv.cube_project(cube_size=uv); bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(34))
    o.location = (0, 0, 0)
    return o

made = []

# ---------------- 사물함 (폭 1.7, 높이 2.2, 깊이 1.3, 앞 +z) ----------------
L = [box((1.7, 2.12, 1.3), (0, 1.1, 0), 'metal', .03),
     box((1.74, .05, 1.34), (0, 2.18, 0), 'metal', .02),               # 윗 테두리
     box((1.66, .08, 1.24), (0, .04, 0), 'dark', .015)]                 # 아래 받침
for sx in (-.425, .425):
    L.append(box((.8, 2.04, .04), (sx, 1.1, .66), 'metal', .012))      # 문
    L.append(box((.68, .9, .012), (sx, .62, .682), 'metal', .005))     # 아래 판
    for i in range(6): L.append(box((.46, .024, .03), (sx, 1.88 - i * .055, .68), 'dark', .01))   # 통풍구
    hx = sx + (-.32 if sx > 0 else .32)
    L.append(box((.035, .2, .03), (hx, 1.1, .7), 'handle', .012))
    L.append(cyl(.012, .05, (hx, 1.1, .685), 'handle', 'z', 12))
    L.append(box((.13, .07, .006), (sx, 1.62, .683), 'plate', .003))
    for hy in (.4, 1.8): L.append(cyl(.012, .08, (sx + (.39 if sx > 0 else -.39), hy, .675), 'handle', 'y', 12))  # 경첩
made.append(finish(L, 'locker'))

# ---------------- 병원 침대 ----------------
F = []
F.append(box((.98, .07, 1.86), (0, .47, 0), 'frame', .02))
for z in (-.95, .95):
    top = 1.15 if z < 0 else .95
    F.append(tube([(-.48, .16, z), (-.48, top - .06, z), (-.42, top, z), (.42, top, z), (.48, top - .06, z), (.48, .16, z)], .019, 'frame'))
    n = 4 if z < 0 else 3
    for i in range(n):
        y = .58 + i * ((top - .64) / n)
        F.append(tube([(-.48, y, z), (.48, y, z)], .011, 'frame'))
for sx in (-.5, .5):                                                     # 난간
    F.append(tube([(sx, .86, -.5), (sx, .86, .35)], .013, 'frame'))
    for z in (-.5, .35): F.append(tube([(sx, .5, z), (sx, .86, z)], .011, 'frame'))
for x, z in ((-.45, -.9), (.45, -.9), (-.45, .9), (.45, .9)):
    F.append(tube([(x, .1, z), (x, .48, z)], .02, 'frame'))
    F.append(torus(.045, .016, (x, .06, z), 'wheel', 'x', 24, 10))
    F.append(box((.05, .05, .1), (x, .1, z), 'frame', .015))
made.append(finish(F, 'bed_frame'))
made.append(finish([box((.94, .18, 1.84), (0, .6, 0), 'sheet', .07, 3, 1)], 'bed_mattress', 1.2))
made.append(finish([box((.6, .1, .34), (0, .74, -.7), 'sheet', .045, 2, 2, rot=(.12, 0, 0))], 'bed_pillow', 1.2))
# 흐트러진 담요: 매트리스 위에 덮여 옆으로 늘어짐
bpy.ops.mesh.primitive_grid_add(x_subdivisions=26, y_subdivisions=22, size=1)
bl = bpy.context.object; setmat(bl, 'blanket')
for v in bl.data.vertices:
    u, w = v.co.x, v.co.y                         # -0.5..0.5
    x, zf = u * 1.18, w * 1.16                    # three x, z(앞뒤)
    y = .735 + math.sin(x * 9 + zf * 3) * .012 + math.cos(zf * 7) * .01
    over = max(0, abs(x) - .46)
    y -= over * 1.5; x = math.copysign(min(abs(x), .5 + over * .2), x)
    v.co = B((x, y, zf + .3))
bevel(bl, 0, sub=1)   # 한 장짜리 (게임에서 양면 재질)
made.append(finish([bl], 'bed_blanket', 1.2))

# ---------------- 간호사실 책상 ----------------
D = [box((2, 1.0, 1.2), (0, .55, 0), 'wood', .02),
     box((1.96, .1, 1.1), (0, .05, -.02), 'dark', .01),                 # 걸레받이 (안쪽으로)
     box((2.1, .05, 1.32), (0, 1.08, 0), 'top', .02, 4)]
for x in (-.66, 0, .66): D.append(box((.6, .82, .012), (x, .56, .603), 'wood', .006))   # 앞 판넬
made.append(finish(D, 'desk'))
Mo = [box((.5, .36, .3), (.3, 1.32, -.02), 'case', .05, 4),
      box((.4, .28, .012), (.3, 1.32, .135), 'screen', .006),
      cyl(.025, .08, (.3, 1.13, -.04), 'case', 'y', 16), box((.22, .02, .16), (.3, 1.11, -.04), 'case', .008)]
made.append(finish(Mo, 'desk_monitor'))

# ---------------- 레버 함 / 제어반 ----------------
C = [box((1.4, 2.0, .6), (0, 1.0, 0), 'paint', .035),
     box((1.2, 1.2, .035), (0, .7, .31), 'paint', .012),
     box((1.1, 1.1, .01), (0, .7, .33), 'paint', .004),
     box((1.44, .06, .64), (0, 2.0, 0), 'paint', .02)]
for x in (-.55, .55): C.append(cyl(.018, .12, (x, 1.2, .335), 'steel', 'y', 14)); C.append(cyl(.018, .12, (x, .2, .335), 'steel', 'y', 14))
for i in range(5): C.append(box((.4, .02, .02), (-.3, 1.26 - i * .04, .34), 'dark', .008))
C.append(cyl(.04, 1.2, (.5, 2.6, -.1), 'steel', 'y', 20))
C.append(cyl(.055, .06, (.5, 2.03, -.1), 'steel', 'y', 20))
C.append(cyl(.08, .1, (0, 1.1, .32), 'dark', 'z', 24))
made.append(finish(C, 'lever_cab'))

# ---------------- 증기 밸브 ----------------
WALL_H = 3
V = [cyl(.09, WALL_H, (0, WALL_H / 2, -.42), 'iron', 'y', 28),
     cyl(.06, .42, (0, 1.25, -.21), 'iron', 'z', 20)]
for y in (.6, 1.25, 2.2): V.append(cyl(.13, .05, (0, y, -.42), 'iron', 'y', 28, .01))
V.append(cyl(.1, .04, (0, 1.25, -.1), 'iron', 'z', 24, .008))
for a in range(6):
    t = a * math.pi / 3; V.append(cyl(.012, .07, (math.cos(t) * .1, 1.25 + math.sin(t) * .1, -.1), 'iron', 'z', 8, .003))
V.append(cyl(.12, .06, (.32, 1.75, -.3), 'iron', 'z', 28, .01))
V.append(cyl(.105, .01, (.32, 1.75, -.265), 'gauge', 'z', 28, .002))
V.append(tube([(.32, 1.68, -.33), (.2, 1.55, -.4), (.09, 1.5, -.42)], .015, 'iron'))
V.append(cyl(.03, .1, (0, 1.25, -.01), 'iron', 'z', 16))
made.append(finish(V, 'valve'))
W = [torus(.3, .035, (0, 0, 0), 'red', 'z', 40, 10), cyl(.05, .07, (0, 0, 0), 'red', 'z', 20, .01)]
for a in (0, math.pi / 2, math.pi, math.pi * 1.5):
    W.append(tube([(0, 0, 0), (math.cos(a) * .15, math.sin(a) * .15, .02), (math.cos(a) * .29, math.sin(a) * .29, 0)], .018, 'red'))
for i in range(12):                                     # 손잡이 굴곡
    a = i * math.pi / 6; W.append(sphere(.04, (math.cos(a) * .3, math.sin(a) * .3, 0), 'red', (1, 1, 1), 12, 8))
made.append(finish(W, 'valve_wheel'))


# ---------------- 비상구 문 (바닥 중앙 원점, 앞 +z) ----------------
Dr = [box((1.62, 2.26, .07), (0, 1.13, 0), 'door', .02),
      box((.1, 2.4, .16), (-.86, 1.2, 0), 'frame', .025), box((.1, 2.4, .16), (.86, 1.2, 0), 'frame', .025),
      box((1.82, .12, .16), (0, 2.42, 0), 'frame', .025),
      box((1.4, .3, .012), (0, .2, .04), 'steel', .004),                 # 발판
      box((.36, .5, .02), (.45, 1.72, .036), 'frame', .008),             # 창틀
      box((.3, .44, .012), (.45, 1.72, .04), 'glass', .002)]
for x in (-.6, .6): Dr.append(box((.05, .08, .08), (x, 1.02, .07), 'steel', .015))
Dr.append(cyl(.025, 1.2, (0, 1.02, .11), 'steel', 'x', 20))             # 비상 손잡이(푸시바)
for y in (.35, 1.2, 2.0): Dr.append(cyl(.018, .12, (-.8, y, .05), 'steel', 'y', 12))
made.append(finish(Dr, 'exit_door'))

# ---------------- 형광등 갓 ----------------
Fx = [box((1.4, .09, .34), (0, .03, 0), 'housing', .03, 3)]
for sz in (-1, 1): Fx.append(box((1.36, .04, .02), (0, -.03, sz * .16), 'lip', .008))
for sx in (-1, 1): Fx.append(box((.04, .06, .3), (sx * .66, -.02, 0), 'lip', .01))
made.append(finish(Fx, 'fixture'))

for o in made:
    print('PROP', o.name, len(o.data.vertices), sum(len(p.vertices) - 2 for p in o.data.polygons))
bpy.ops.object.select_all(action='DESELECT')
for o in made: o.select_set(True)
bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'props.glb'), export_format='GLB', use_selection=True,
    export_animations=False, export_normals=True, export_texcoords=True, export_tangents=False, export_materials='EXPORT')
