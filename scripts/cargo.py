# Рисует синий контейнер для главной (Blender, пакет bpy): python scripts/cargo.py <ширина> <сэмплы> <файл> --cam=three [--shadow]. Дальше cargo_out.py.
import bpy, math, sys
from mathutils import Vector
W=int(sys.argv[1]); S=int(sys.argv[2]); OUT=sys.argv[3]
bpy.ops.wm.read_factory_settings(use_empty=True)
sc=bpy.context.scene
L,B,H=6.06,2.44,2.59
def mat(n,c,r,m=0,bump=0):
    x=bpy.data.materials.new(n); x.use_nodes=True; nt=x.node_tree; b=nt.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value=(*c,1); b.inputs['Roughness'].default_value=r; b.inputs['Metallic'].default_value=m
    if bump:
        t=nt.nodes.new('ShaderNodeTexNoise'); t.inputs['Scale'].default_value=2.2; t.inputs['Detail'].default_value=6
        co=nt.nodes.new('ShaderNodeTexCoord'); nt.links.new(co.outputs['Object'],t.inputs['Vector'])
        bp=nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=bump; bp.inputs['Distance'].default_value=.02
        nt.links.new(t.outputs[0],bp.inputs['Height']); nt.links.new(bp.outputs[0],b.inputs['Normal'])
        mr=nt.nodes.new('ShaderNodeMapRange'); mr.inputs[3].default_value=r-.07; mr.inputs[4].default_value=r+.12
        nt.links.new(t.outputs[0],mr.inputs[0]); nt.links.new(mr.outputs[0],b.inputs['Roughness'])
        b.inputs['Coat Weight'].default_value=.25; b.inputs['Coat Roughness'].default_value=.25
    return x
RED=mat('red',(.05,.10,.27),.42,0,.12); FR=mat('frame',(.042,.085,.235),.4,0,.08)
STEEL=mat('steel',(.62,.6,.58),.32,.9); DARK=mat('dark',(.02,.02,.022),.7)
def mesh(n,v,f,m,bev=0):
    me=bpy.data.meshes.new(n); me.from_pydata(v,[],f); me.update(); o=bpy.data.objects.new(n,me); sc.collection.objects.link(o); me.materials.append(m)
    if bev:
        d=o.modifiers.new('b','BEVEL'); d.width=bev; d.segments=3; d.limit_method='ANGLE'
        for p in me.polygons: p.use_smooth=True
        w=o.modifiers.new('w','WEIGHTED_NORMAL')
    return o
def box(a,b,m,bev=.012,n='x'):
    x0,y0,z0=a;x1,y1,z1=b
    v=[(x0,y0,z0),(x1,y0,z0),(x1,y1,z0),(x0,y1,z0),(x0,y0,z1),(x1,y0,z1),(x1,y1,z1),(x0,y1,z1)]
    return mesh(n,v,[(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)],m,bev)
def cyl(p,q,r,m):
    p,q=Vector(p),Vector(q); d=q-p
    bpy.ops.mesh.primitive_cylinder_add(radius=r,depth=d.length,location=(p+q)/2,vertices=24); o=bpy.context.object
    o.rotation_euler=d.to_track_quat('Z','Y').to_euler(); o.data.materials.append(m)
    for f in o.data.polygons: f.use_smooth=True
def profile(a,b,pitch,flat,slope,depth):
    pts=[];x=a;
    n=round((b-a)/pitch);p=(b-a)/n;k=p/pitch
    for i in range(n):
        x=a+i*p
        pts+=[(x,0),(x+flat*k,0),(x+(flat+slope)*k,depth),(x+(2*flat+slope)*k,depth)]
    return pts+[(b,0)]
# long walls, corrugation runs vertical
P=profile(.115,L-.115,.278,.07,.069,.036)
for y,s in((0.03,1),(B-.03,-1)):
    v=[];f=[]
    for x,d in P: v+=[(x,y+s*d,.15),(x,y+s*d,H-.07)]
    for i in range(len(P)-1): f.append((2*i,2*i+2,2*i+3,2*i+1))
    mesh('side',v,f,RED,.006)
# roof
v=[];f=[]
R=profile(.1,L-.1,.209,.07,.034,.02)
for x,d in R: v+=[(x,.06,H-.025-d),(x,B-.06,H-.025-d)]
for i in range(len(R)-1): f.append((2*i,2*i+2,2*i+3,2*i+1))
mesh('roof',v,f,RED)
mesh('core',[(.1,.09,.16),(L-.1,.09,.16),(L-.1,B-.09,.16),(.1,B-.09,.16),(.1,.09,H-.09),(L-.1,.09,H-.09),(L-.1,B-.09,H-.09),(.1,B-.09,H-.09)],[(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)],DARK)
# rails and posts
for y0,y1 in((0,.06),(B-.06,B)):
    box((.1,y0,H-.075),(L-.1,y1,H-.012),FR); box((.1,y0,0.012),(L-.1,y1,.16),FR)
for x0,x1 in((0,.13),(L-.13,L)):
    for y0,y1 in((0,.13),(B-.13,B)): box((x0,y0,.1),(x1,y1,H-.1),FR,.02)
    box((x0+.01,.1,H-.11),(x1-.01,B-.1,H-.012),FR); box((x0+.01,.1,.012),(x1-.01,B-.1,.15),FR)
# corner castings
for x0,x1 in((-.006,.172),(L-.172,L+.006)):
    for y0,y1 in((-.006,.156),(B-.156,B+.006)):
        for z0,z1 in((0,.118),(H-.118,H)):
            box((x0,y0,z0),(x1,y1,z1),FR,.016)
            cx=(x0+x1)/2; zz=(z0+z1)/2
            for yy,sg in((y0,-1),(y1,1)):
                if (sg<0)==(y0<1): 
                    box((cx-.04,yy-.002 if sg<0 else yy-.004,zz-.026),(cx+.04,yy+.004 if sg<0 else yy+.002,zz+.026),DARK,.0)
            xx=x0 if x0<1 else x1; cy=(y0+y1)/2
            box((xx-.002,cy-.038,zz-.026),(xx+.002,cy+.038,zz+.026),DARK,0)
# fork pockets on the side
for c in(L/2-1.02,L/2+1.02):
    for y in(-.002,B-.002): box((c-.18,y,.035),(c+.18,y+.004,.13),DARK,0)
# doors at x=0
X=.035
for k,(y0,y1) in enumerate(((.135,B/2-.006),(B/2+.006,B-.135))):
    box((X-.012,y0,.16),(X+.03,y1,H-.12),FR,.012)
    n=5;h=(H-.12-.16-.16)/n
    for i in range(n):
        z=.16+.08+i*h
        # recessed horizontal pans
        a,b=z+.03,z+h-.03
        yy0,yy1=y0+.07,y1-.07;e=.035;d=.022
        v=[(X-.0125,yy0,a),(X-.0125,yy1,a),(X-.0125,yy1,b),(X-.0125,yy0,b),(X-.0125-d,yy0+e,a+e),(X-.0125-d,yy1-e,a+e),(X-.0125-d,yy1-e,b-e),(X-.0125-d,yy0+e,b-e)]
        mesh('pan',v,[(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)],RED,.006)
    for fr in(.27,.76):
        y=y0+(y1-y0)*fr
        cyl((X-.075,y,.10),(X-.075,y,H-.07),.017,STEEL)
        for z in(.13,.5,1.25,2.0,H-.1): box((X-.098,y-.045,z-.028),(X-.03,y+.045,z+.028),STEEL if z in(.13,H-.1) else FR,.008)
        cyl((X-.1,y,1.02),(X-.1,y+(.34 if fr<.5 else -.34),.99),.013,STEEL)
        box((X-.115,y-.03,.985),(X-.07,y+.03,1.055),STEEL,.006)
    ye=y0-.004 if k==0 else y1+.004
    for z in(.35,.95,1.6,2.25): cyl((X-.02,ye,z-.06),(X-.02,ye,z+.06),.022,FR)
# ground
bpy.ops.mesh.primitive_plane_add(size=80,location=(0,0,0)); g=bpy.context.object; g.is_shadow_catcher=True
# light
wd=bpy.data.worlds.new('w'); sc.world=wd; wd.use_nodes=True; wd.node_tree.nodes['Background'].inputs[0].default_value=(1,.97,.92,1); wd.node_tree.nodes['Background'].inputs[1].default_value=.38
def area(loc,to,size,e,c=(1,1,1)):
    l=bpy.data.lights.new('a','AREA'); l.size=size; l.energy=e; l.color=c; o=bpy.data.objects.new('a',l); sc.collection.objects.link(o); o.location=loc
    o.rotation_euler=(Vector(to)-Vector(loc)).to_track_quat('-Z','Y').to_euler()
C=(L/2,B/2,1.1)
K='--cam=door' in sys.argv
area((10.5,-5,7.5) if '--cam=side' in sys.argv else (8.5,-6,9),C,3 if '--cam=side' in sys.argv else 4.5,(900 if '--cam=side' in sys.argv else 700)*(.15 if K else 1)*(.25 if '--shadow' in sys.argv else 1),(1,.97,.93)); K='--cam=door' in sys.argv
if K: area((-8,-5.5,6.5),(0,B/2,1.2),2.6,620,(1,.98,.95)); area((-9,6,3),(0,B/2,1.2),5,160)
if not K: area((-7.5,-2.5,3.2),C,3,170*(.05 if '--shadow' in sys.argv else 1)); area((2,2,10),C,5,330,(1,.99,.97))
cam=bpy.data.cameras.new('c'); co=bpy.data.objects.new('c',cam); sc.collection.objects.link(co); sc.camera=co
cam.lens=85
V=next((x[6:] for x in sys.argv if x.startswith('--cam=')),'three')
if V=='three': dv,aim,lens=(-.62,-1,.27),(2.75,1.0,1.18),82
if V=='side': dv,aim,lens=(0,-1,.13),(L/2,0,1.2),256
if V=='door': dv,aim,lens=(-1,0,.12),(0,B/2,1.5),112
d=Vector(dv).normalized(); co.location=Vector(aim)+d*(70 if V=='side' else 23)
co.rotation_euler=(-d).to_track_quat('-Z','Y').to_euler()
cam.lens=lens; cam.clip_end=400
if V=='three': co.location=Vector(C)+d*23; co.rotation_euler=(Vector(aim)-co.location).to_track_quat('-Z','Y').to_euler()
if V=='side':
    for o in list(sc.objects):
        if o.type=='MESH' and max((o.matrix_world@Vector(c)).x for c in o.bound_box)<.012 and o is not g: o.hide_render=True
sc.render.engine='CYCLES'; sc.cycles.device='CPU'; sc.cycles.samples=S; sc.cycles.use_denoising=True
sc.render.film_transparent=True; sc.render.resolution_x=W; sc.render.resolution_y=int(W*.62)
sc.view_settings.view_transform='AgX' if '--agx' in sys.argv else 'Standard'
sc.render.image_settings.file_format='PNG'; sc.render.image_settings.color_mode='RGBA'

if '--shadow' in sys.argv:
    for o in sc.objects:
        if o.type=='MESH' and o is not g: o.visible_camera=False
else: g.visible_camera=False
if '--shift' in sys.argv: pass
sc.render.filepath=OUT; bpy.context.view_layer.update(); bpy.ops.render.render(write_still=True)
