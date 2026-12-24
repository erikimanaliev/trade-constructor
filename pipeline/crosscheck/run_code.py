"""Запускает код Python из scripts/dump-code.ts и сравнивает с ответом сайта: python run_code.py папка [имя ...]"""
import json,sys,os,warnings,time; warnings.filterwarnings('ignore')
import pandas as pd
D=os.path.abspath(sys.argv[1])+'/'
for n in sys.argv[2:] or sorted(x for x in os.listdir(D) if os.path.exists(D+x+'/m.py')):
    # У квантилей с эффектами уровень группы не всегда единственный: где доля строк целая, годится целый отрезок. На ошибки это влияет в третьем-четвёртом знаке
    lim=2e-3 if 'quantile_model' in open(D+n+'/m.py').read() else 1e-5
    os.chdir(D+n); site=json.load(open('site.json')); got=[]
    def cap(*a,**k): got.append(a)
    t=time.time()
    try: exec(compile(open('m.py').read(),n,'exec'),{'print':cap,'__name__':'x'})
    except Exception as e: print(n,'ОШИБКА',type(e).__name__,str(e)[:300]); 
    for i,(s,g) in enumerate(zip(site,got)):
        df=g[0]; N=int(g[1]) if len(g)>1 else None
        df.columns=['b','se','p']; idx={str(k).replace('Intercept','const'):v for k,v in df.iterrows()}
        w=[0,0,0]; miss=[]
        for c in s['coefs']:
            r=idx.get(c['name'])
            if r is None: miss.append(c['name']); continue
            for j,(x,y) in enumerate(((r.b,c['beta']),(r.se,c['se']))): w[j]=max(w[j],abs(x-y)/max(abs(y),1e-12))
            w[2]=max(w[2],abs(r.p-c['p']))
        print(f"{n} ({i+1}) N {N}/{s['n']} отн.b {w[0]:.1e} отн.se {w[1]:.1e} p {w[2]:.1e}", 'НЕТ '+','.join(miss) if miss else '', '' if N in (None,s['n']) and max(w[:2])<lim and w[2]<1e-5 and not miss else '<<<')
    if len(got)<len(site): print(n,'получено',len(got),'из',len(site))
    print(n,round(time.time()-t,1),'с')
