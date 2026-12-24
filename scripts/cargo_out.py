# Готовит картинки контейнера для сайта из того, что отрендерил cargo.py.
# Запуск из корня репозитория, где лежат рендеры side.png, side-s.png, door.png, door-s.png:
#   python scripts/cargo.py <ширина> <сэмплы> side.png --cam=side          (и то же для door)
#   python scripts/cargo.py <ширина> <сэмплы> side-s.png --cam=side --shadow
#   python scripts/cargo_out.py <папка с рендерами>
# Обрезает края, сжимает в webp и записывает границы контейнера (--x0, --x1, --y1) в poster.css.
import sys
from PIL import Image
import numpy as np, os, re
R=sys.argv[1]+'/'; d='src/assets/'
css='src/styles/poster.css'; s=open(css).read()
for v,k,w,st in (('side','S',1900,.34),('door','D',1200,.6)):
    b=Image.open(R+v+'.png'); a=np.array(b)[...,3]; h,wd=a.shape
    rows=np.where((a>200).sum(1)>wd*.05)[0]; y1=rows.max()+1
    base=np.where(a[y1-int(h*.02)]>200)[0]; x0,x1=base.min(),base.max()+1
    ar=np.array(b); xs=np.where((a>200).sum(0)>h*.05)[0]; m=6
    ar[:, :max(0,xs.min()-m),3]=0; ar[:, xs.max()+m:,3]=0; b=Image.fromarray(ar,'RGBA')
    b.resize((w,int(w*.62)),Image.LANCZOS).save(d+f'cargo-{v}.webp',quality=80,method=6)
    S=Image.open(R+v+'-s.png'); A=np.array(S.getchannel('A')).astype(float); H,W=A.shape; y,x=np.mgrid[0:H,0:W]
    t=np.clip(np.minimum.reduce([x/(W*.16),(W-1-x)/(W*.16),y/(H*.2),(H-1-y)/(H*.14)]),0,1); t=t*t*(3-2*t)
    if v=='side': # ниже дна тени нет: там буквы, а не пол
        t=t*np.clip((y1/h*H+2-y)/26,0,1)**1.5
    z=np.zeros((H,W,4),np.uint8); z[...,:3]=(30,32,46); z[...,3]=A*t*st
    Image.fromarray(z,'RGBA').save(d+f'cargo-{v}-shadow.webp',quality=60,method=6)
    for n,val in (('X0',x0/wd),('X1',x1/wd),('Y1',y1/h)): s=re.sub(r"(data-view='%s'\] \{[^}]*?--%s: )[\d.]+"%(v,n.lower()),r'\g<1>%.4f'%val,s,count=1); print(k+n,round(val,4))
open(css,'w').write(s)
print({f:os.path.getsize(d+f)//1024 for f in os.listdir(d)})
