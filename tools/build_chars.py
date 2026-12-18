# 캐릭터 모델 생성 (Blender 5.x, 화면 없이 실행)
#   python -m venv bl && bl/bin/pip install bpy
#   bl/bin/python tools/build_chars.py
# 결과: public/models/human.glb, public/models/monster.glb, public/models/chars.json
#
# 뼈대 선(꼭짓점 + 반지름) → Skin 모디파이어로 한 덩어리 몸 → Subdivision Surface 2단계로 매끈하게
# → 아머처(뼈) 자동 가중치 → glTF(스킨 포함)로 내보낸다.
# 좌표는 three.js 기준 (x, y=위, z=앞)으로 적고 블렌더 (x, -z, y)로 바꾼다.
import bpy, bmesh, json, math, os, sys
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'public', 'models')
os.makedirs(OUT, exist_ok=True)

def B(p): return Vector((p[0], -p[2], p[1]))           # three → blender
def T(v): return [round(v.x, 4), round(v.z, 4), round(-v.y, 4)]  # blender → three

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def skin_body(name, nodes, edges, root, subsurf=2):
    """nodes: {key: ((x,y,z), rx, ry)} three 좌표, edges: [(a,b)]"""
    keys = list(nodes)
    me = bpy.data.meshes.new(name)
    me.from_pydata([B(nodes[k][0]) for k in keys], [(keys.index(a), keys.index(b)) for a, b in edges], [])
    ob = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob; ob.select_set(True)
    sk = ob.modifiers.new('skin', 'SKIN'); sk.use_smooth_shade = True; sk.branch_smoothing = .6
    sv = me.skin_vertices[0].data
    for i, k in enumerate(keys):
        _, rx, ry = nodes[k]; sv[i].radius = (rx, ry); sv[i].use_root = (k == root)
    ss = ob.modifiers.new('sub', 'SUBSURF'); ss.levels = subsurf; ss.render_levels = subsurf
    bpy.ops.object.modifier_apply(modifier='skin')
    bpy.ops.object.modifier_apply(modifier='sub')
    for p in me.polygons: p.use_smooth = True
    return ob

def refine(ob, ymin, cuts=2):
    """머리 등 일부만 더 잘게 (얼굴 굴곡용)"""
    bm = bmesh.new(); bm.from_mesh(ob.data)
    es = [e for e in bm.edges if all(T(v.co)[1] > ymin for v in e.verts)]
    bmesh.ops.subdivide_edges(bm, edges=es, cuts=cuts, use_grid_fill=True, smooth=1.0)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    bm.normal_update(); bm.to_mesh(ob.data); bm.free()
    for p in ob.data.polygons: p.use_smooth = True

def displace(ob, fn):
    """fn(three_pos, three_normal) → 바깥쪽으로 밀 거리(m)"""
    me = ob.data; me.calc_normals_split() if hasattr(me, 'calc_normals_split') else None
    for v in me.vertices:
        p = T(v.co); n = T(v.normal)
        d = fn(p, n)
        if d: v.co += v.normal * d

def head_profile(ob, y0, y1, step=.01):
    vs = [T(v.co) for v in ob.data.vertices]
    out = []
    y = y0
    while y <= y1 + 1e-6:
        sl = [v for v in vs if abs(v[1] - y) < step * .6]
        if sl: out.append([round(y, 3), round(max(v[2] for v in sl if abs(v[0]) < .02) if any(abs(v[0]) < .02 for v in sl) else 0, 4), round(max(abs(v[0]) for v in sl), 4), round(min(v[2] for v in sl), 4)])
        y += step
    return out

def assign_materials(ob, names, pick):
    me = ob.data
    for n in names:
        m = bpy.data.materials.get(n) or bpy.data.materials.new(n)
        me.materials.append(m)
    for p in me.polygons:
        p.material_index = names.index(pick(T(p.center)))

def armature(name, bones):
    """bones: [(name, head, tail, parent)] three 좌표"""
    arm = bpy.data.armatures.new(name + '_rig'); ob = bpy.data.objects.new(name + '_rig', arm)
    bpy.context.collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob; bpy.ops.object.mode_set(mode='EDIT')
    eb = {}
    for n, h, t, par in bones:
        b = arm.edit_bones.new(n); b.head = B(h); b.tail = B(t); b.roll = 0
        if par: b.parent = eb[par]; b.use_connect = False
        eb[n] = b
    bpy.ops.object.mode_set(mode='OBJECT')
    return ob

def bind(mesh, rig):
    bpy.ops.object.select_all(action='DESELECT')
    mesh.select_set(True); rig.select_set(True); bpy.context.view_layer.objects.active = rig
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    # 가중치가 하나도 안 붙은 점이 있으면 가장 가까운 뼈로
    groups = {g.index: g.name for g in mesh.vertex_groups}
    loose = [v for v in mesh.data.vertices if not any(g.weight > 1e-4 for g in v.groups)]
    if loose:
        bones = [(b.name, b.head_local, b.tail_local) for b in rig.data.bones]
        for v in loose:
            best = min(bones, key=lambda b: seg_dist(v.co, b[1], b[2]))
            mesh.vertex_groups[best[0]].add([v.index], 1.0, 'REPLACE')
    return len(loose)

def seg_dist(p, a, b):
    ab = b - a; t = max(0, min(1, (p - a).dot(ab) / max(ab.length_squared, 1e-9)))
    return (a + ab * t - p).length

def export(path, objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_skins=True,
        export_animations=False, export_morph=False, export_apply=False, export_yup=True, export_materials='PLACEHOLDER' if False else 'EXPORT',
        export_normals=True, export_texcoords=False, export_tangents=False)

meta = {}

# =====================================================================================
# 사람
# =====================================================================================
reset()
H = {
    'pelvis': ((0, .90, 0), .15, .11), 'waist': ((0, 1.06, .005), .14, .1), 'chest': ((0, 1.28, .015), .175, .115),
    'sh_c': ((0, 1.44, 0), .13, .09), 'neck': ((0, 1.53, .01), .05, .05),
    'h_lo': ((0, 1.59, .015), .085, .09), 'h_mid': ((0, 1.67, .01), .108, .118), 'h_top': ((0, 1.76, 0), .075, .08),
}
for s, sx in (('L', -1), ('R', 1)):
    H |= {
        f'sh{s}': ((sx * .2, 1.42, 0), .066, .066), f'el{s}': ((sx * .25, 1.15, .005), .048, .048),
        f'wr{s}': ((sx * .285, .9, .01), .033, .033), f'hd{s}': ((sx * .295, .81, .015), .042, .022), f'ft{s}': ((sx * .3, .73, .02), .03, .016),
        f'hip{s}': ((sx * .095, .88, 0), .085, .085), f'kn{s}': ((sx * .097, .49, .012), .058, .058),
        f'an{s}': ((sx * .097, .1, 0), .045, .045), f'ball{s}': ((sx * .1, .045, .1), .05, .035), f'toe{s}': ((sx * .1, .04, .18), .042, .03),
    }
HE = [('pelvis', 'waist'), ('waist', 'chest'), ('chest', 'sh_c'), ('sh_c', 'neck'), ('neck', 'h_lo'), ('h_lo', 'h_mid'), ('h_mid', 'h_top')]
for s in 'LR':
    HE += [('sh_c', f'sh{s}'), (f'sh{s}', f'el{s}'), (f'el{s}', f'wr{s}'), (f'wr{s}', f'hd{s}'), (f'hd{s}', f'ft{s}'),
           ('pelvis', f'hip{s}'), (f'hip{s}', f'kn{s}'), (f'kn{s}', f'an{s}'), (f'an{s}', f'ball{s}'), (f'ball{s}', f'toe{s}')]
body = skin_body('human', H, HE, 'pelvis')
def hpick(c):
    x, y, z = c
    if y > 1.5: return 'skin'
    if abs(x) > .2 and y < .93: return 'skin'          # 손
    if y < .14: return 'shoe'
    if y < .95: return 'pants'
    return 'jacket'
assign_materials(body, ['jacket', 'pants', 'skin', 'shoe'], hpick)
HB = [('hips', (0, .9, 0), (0, 1.06, 0), None), ('spine', (0, 1.06, 0), (0, 1.28, 0), 'hips'), ('chest', (0, 1.28, 0), (0, 1.45, 0), 'spine'),
      ('neck', (0, 1.45, 0), (0, 1.58, .01), 'chest'), ('head', (0, 1.58, .01), (0, 1.8, .01), 'neck')]
for s, sx in (('L', -1), ('R', 1)):
    HB += [(f'upperarm.{s}', (sx * .2, 1.42, 0), (sx * .25, 1.15, .005), 'chest'), (f'forearm.{s}', (sx * .25, 1.15, .005), (sx * .285, .9, .01), f'upperarm.{s}'),
           (f'hand.{s}', (sx * .285, .9, .01), (sx * .3, .72, .02), f'forearm.{s}'),
           (f'thigh.{s}', (sx * .095, .9, 0), (sx * .097, .49, .012), 'hips'), (f'shin.{s}', (sx * .097, .49, .012), (sx * .097, .1, 0), f'thigh.{s}'),
           (f'foot.{s}', (sx * .097, .1, 0), (sx * .1, .04, .18), f'shin.{s}')]
rig = armature('human', HB)
loose = bind(body, rig)
# 얼굴 위치 측정: 눈높이(1.686)에서 머리 앞면 z
front = max((T(v.co)[2] for v in body.data.vertices if abs(T(v.co)[1] - 1.686) < .012 and abs(T(v.co)[0]) < .02), default=.1)
top = max(T(v.co)[1] for v in body.data.vertices)
meta['human'] = {'faceZ': round(front, 4), 'top': round(top, 4), 'verts': len(body.data.vertices), 'tris': sum(len(p.vertices) - 2 for p in body.data.polygons), 'loose': loose, 'head': head_profile(body, 1.5, 1.76)}
export(os.path.join(OUT, 'human.glb'), [body, rig])

# =====================================================================================
# 괴물 (서 있는 자세로 만들고, 숙인 자세는 게임에서 뼈를 돌려 만든다)
#   골반 1.36 · 몸통 위로 .78 · 목 .19 · 머리
# =====================================================================================
reset()
Y0 = 1.36
Mn = {
    # 굽은 등 · 깊은 갈비뼈 통 · 잘록한 허리 (앞뒤 두께를 충분히 줘서 납작하지 않게)
    'pelvis': ((0, Y0, -.01), .125, .1), 'belly': ((0, Y0 + .16, .0), .085, .075), 'ribs': ((0, Y0 + .38, -.01), .155, .14),
    'chest': ((0, Y0 + .56, -.035), .165, .14), 'sh_c': ((0, Y0 + .68, -.05), .13, .1),
    'neck_lo': ((0, Y0 + .76, -.02), .06, .058), 'neck_hi': ((0, Y0 + .92, .015), .042, .044),
    # 길쭉한 두개골: 뒤로 늘어진 뒤통수 + 앞으로 튀어나온 턱
    'h_lo': ((0, Y0 + .99, .035), .072, .08), 'jaw': ((0, Y0 + .985, .075), .056, .045), 'h_mid': ((0, Y0 + 1.07, .025), .092, .1),
    'h_top': ((0, Y0 + 1.15, -.005), .075, .085), 'h_back': ((0, Y0 + 1.16, -.07), .06, .065),
    'h_cap': ((0, Y0 + 1.205, -.02), .04, .045), 'h_bk2': ((0, Y0 + 1.17, -.115), .03, .032), 'jaw2': ((0, Y0 + .975, .1), .03, .025),
    'pel_lo': ((0, Y0 - .07, -.005), .07, .06),
}
for s, sx in (('L', -1), ('R', 1)):
    Mn |= {
        f'sh{s}': ((sx * .2, Y0 + .66, -.03), .06, .056), f'bi{s}': ((sx * .215, Y0 + .34, -.005), .046, .044), f'el{s}': ((sx * .23, Y0 - .02, .02), .036, .036),
        f'fa{s}': ((sx * .24, Y0 - .3, .025), .04, .036), f'wr{s}': ((sx * .25, Y0 - .64, .02), .024, .022), f'pal{s}': ((sx * .255, Y0 - .74, .025), .042, .02),
        f'hip{s}': ((sx * .12, Y0 - .02, 0), .08, .08), f'th{s}': ((sx * .125, Y0 - .3, .015), .075, .075), f'kn{s}': ((sx * .125, Y0 - .66, .025), .052, .05),
        f'ca{s}': ((sx * .125, Y0 - .9, -.025), .055, .058), f'an{s}': ((sx * .125, Y0 - 1.3, 0), .03, .03),
        f'ball{s}': ((sx * .13, Y0 - 1.33, .11), .035, .024), f'toe{s}': ((sx * .135, Y0 - 1.345, .22), .02, .013),
    }
    for f in range(4):   # 긴 손가락 4개 + 갈고리 손톱
        fx = sx * (.233 + f * .015)
        Mn |= {f'f{s}{f}a': ((fx, Y0 - .88, .03 + (f - 1.5) * .012), .014, .014), f'f{s}{f}b': ((fx + sx * .004, Y0 - 1.04 + abs(f - 1.5) * .025, .065), .009, .009),
               f'f{s}{f}c': ((fx + sx * .005, Y0 - 1.1 + abs(f - 1.5) * .025, .1), .003, .003)}
# 키 2.5m 에 비해 너무 가늘었다 → 부위별로 두께를 키운다
def _fat(k):
    if k.startswith(('h_', 'jaw')): return 1.12
    if k.startswith(('f', 'toe', 'ball', 'pal', 'wr', 'an')): return 1.1
    if k in ('pelvis', 'belly', 'ribs', 'chest', 'sh_c', 'neck_lo', 'neck_hi'): return 1.4
    return 1.35
Mn = {k: (p, rx * _fat(k), ry * _fat(k)) for k, (p, rx, ry) in Mn.items()}
ME = [('pelvis', 'belly'), ('belly', 'ribs'), ('ribs', 'chest'), ('chest', 'sh_c'), ('sh_c', 'neck_lo'), ('neck_lo', 'neck_hi'), ('neck_hi', 'h_lo'),
      ('h_lo', 'jaw'), ('h_lo', 'h_mid'), ('h_mid', 'h_top'), ('h_mid', 'h_back'), ('h_top', 'h_cap'), ('h_back', 'h_bk2'), ('jaw', 'jaw2'), ('pelvis', 'pel_lo')]
for s in 'LR':
    ME += [('sh_c', f'sh{s}'), (f'sh{s}', f'bi{s}'), (f'bi{s}', f'el{s}'), (f'el{s}', f'fa{s}'), (f'fa{s}', f'wr{s}'), (f'wr{s}', f'pal{s}'),
           ('pelvis', f'hip{s}'), (f'hip{s}', f'th{s}'), (f'th{s}', f'kn{s}'), (f'kn{s}', f'ca{s}'), (f'ca{s}', f'an{s}'), (f'an{s}', f'ball{s}'), (f'ball{s}', f'toe{s}')]
    for f in range(4): ME += [(f'pal{s}', f'f{s}{f}a'), (f'f{s}{f}a', f'f{s}{f}b'), (f'f{s}{f}b', f'f{s}{f}c')]
mbody = skin_body('monster', Mn, ME, 'pelvis')
# 앙상한 갈비뼈(앞), 척추 마디(뒤), 툭 튀어나온 무릎·팔꿈치
def mbump(p, n):
    x, y, z = p; t = y - Y0; d = 0
    if .22 < t < .62 and abs(x) < .2:
        ring = max(0, math.sin((t - .22) * 38)) ** 4 * math.sin((t - .22) / .4 * math.pi)
        if n[2] > 0: d += .034 * ring * min(1, n[2] * 1.6) * (1 - abs(x) / .2) ** 1.2
        if abs(n[0]) > .4: d += .02 * ring * abs(n[0])                                   # 옆구리까지 드러난 갈비뼈
        if n[2] < -.3 and abs(x) < .045: d += .034 * max(0, math.sin(t * 60)) ** 6 * (1 - abs(x) / .045)   # 척추 마디
    for (jx, jy) in ((.125, Y0 - .66), (.23, Y0 - .02)):
        dd = math.hypot(abs(x) - jx, y - jy)
        if dd < .06 and n[2] > .2: d += .02 * (1 - dd / .06)
    if .0 < t < .2 and n[2] > .3 and abs(x) < .1: d -= .035 * math.sin(t / .2 * math.pi) * (1 - abs(x) / .1)   # 푹 꺼진 배
    if .66 < t < .74 and n[2] > .2 and .04 < abs(x) < .2: d += .018 * math.sin((t - .66) / .08 * math.pi)  # 쇄골
    if n[2] < -.2: d += .045 * math.exp(-((t - .6) / .12) ** 2 - (x / .13) ** 2) * -n[2]   # 굽은 등 혹
    if y > Y0 + .9 and n[2] > .1:                                  # 얼굴: 깊은 눈구멍, 벌어진 입, 광대
        g = lambda dx, dy, sx, sy: math.exp(-(dx * dx / (sx * sx) + dy * dy / (sy * sy)))
        d -= .03 * g(abs(x) - .032, y - 2.448, .02, .024) * n[2]
        d -= .035 * g(x, y - 2.358, .016, .038) * n[2]
        d -= .022 * g(x, y - 2.362 - x * x * 6, .055, .007) * n[2]      # 양 볼까지 찢어진 입
        d -= .012 * g(abs(x) - .055, y - 2.39, .02, .03)               # 더 홀쭉한 뺨
        d += .008 * g(abs(x) - .05, y - 2.41, .014, .012)
        d += .012 * g(abs(x) - .03, y - 2.478, .03, .01)            # 툭 튀어나온 눈썹뼈
        d -= .008 * g(abs(x) - .05, y - 2.37, .016, .02)            # 홀쭉한 뺨
    return d
refine(mbody, Y0 + .88)
displace(mbody, mbump)
assign_materials(mbody, ['flesh'], lambda c: 'flesh')
MB = [('hips', (0, Y0, 0), (0, Y0 + .2, 0), None), ('spine', (0, Y0, 0), (0, Y0 + .45, 0), 'hips'), ('chest', (0, Y0 + .45, 0), (0, Y0 + .74, 0), 'spine'),
      ('neck', (0, Y0 + .74, .02), (0, Y0 + .95, .03), 'chest'), ('head', (0, Y0 + .95, .03), (0, Y0 + 1.22, .02), 'neck')]
for s, sx in (('L', -1), ('R', 1)):
    MB += [(f'upperarm.{s}', (sx * .19, Y0 + .64, 0), (sx * .23, Y0 - .02, .02), 'chest'), (f'forearm.{s}', (sx * .23, Y0 - .02, .02), (sx * .25, Y0 - .64, .02), f'upperarm.{s}'),
           (f'hand.{s}', (sx * .25, Y0 - .64, .02), (sx * .26, Y0 - 1.04, .05), f'forearm.{s}'),
           (f'thigh.{s}', (sx * .12, Y0, 0), (sx * .125, Y0 - .66, .02), 'hips'), (f'shin.{s}', (sx * .125, Y0 - .66, .02), (sx * .125, Y0 - 1.3, 0), f'thigh.{s}'),
           (f'foot.{s}', (sx * .125, Y0 - 1.3, 0), (sx * .135, Y0 - 1.34, .21), f'shin.{s}')]
# 'hips'와 'spine'이 같은 점에서 시작: 다리는 hips, 몸통은 spine(괴물 숙임은 spine에)
mrig = armature('monster', MB)
mloose = bind(mbody, mrig)
mfront = max((T(v.co)[2] for v in mbody.data.vertices if abs(T(v.co)[1] - (Y0 + 1.08)) < .012 and abs(T(v.co)[0]) < .02), default=.1)
fz = lambda yy: max((T(v.co)[2] for v in mbody.data.vertices if abs(T(v.co)[1] - yy) < .008 and abs(T(v.co)[0]) < .012), default=0)
eyez = max((T(v.co)[2] for v in mbody.data.vertices if abs(T(v.co)[1] - 2.448) < .008 and abs(abs(T(v.co)[0]) - .032) < .008), default=0)
meta['monster'] = {'eyeZ': round(eyez, 4), 'mouthZ': round(fz(2.358), 4), 'teethZ': round(fz(2.384), 4), 'lowZ': round(fz(2.33), 4), 'faceZ': round(mfront, 4), 'headY': Y0 + 1.07, 'verts': len(mbody.data.vertices), 'tris': sum(len(p.vertices) - 2 for p in mbody.data.polygons), 'loose': mloose, 'head': head_profile(mbody, Y0 + .9, Y0 + 1.22)}
export(os.path.join(OUT, 'monster.glb'), [mbody, mrig])

with open(os.path.join(OUT, 'chars.json'), 'w') as f: json.dump(meta, f, indent=1)
print('META', json.dumps(meta))
