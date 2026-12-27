"""Запускает код Python из scripts/dump-code.ts и сравнивает с ответом сайта: python run_code.py папка [имя ...]"""
import json,math,re,sys,os,warnings,time; warnings.filterwarnings('ignore')
import pandas as pd
D=os.path.abspath(sys.argv[1])+'/'
bad=[]  # что не сошлось: по этому списку код возврата не ноль
def off(x,y,rel=True):
    # Пропуск с одной стороны это расхождение
    if not (math.isfinite(x) and math.isfinite(y or 0) and y is not None): return 0. if y is None and x!=x else math.inf
    return abs(x-y)/(max(abs(y),1e-12) if rel else 1)
for n in sys.argv[2:] or sorted(x for x in os.listdir(D) if os.path.exists(D+x+'/m.py')):
    # У квантилей с эффектами уровень группы не всегда единственный: где доля строк целая, годится целый отрезок. На ошибки это влияет до 1 %
    src=open(D+n+'/m.py').read(); lim=1.2e-2 if 'quantile_model' in src else 1e-5
    os.chdir(D+n); site=json.load(open('site.json')); got=[]
    def cap(*a,**k): got.append(a)
    t=time.time()
    try: exec(compile(src,n,'exec'),{'print':cap,'__name__':'x'})
    except Exception as e: print(n,'ОШИБКА',type(e).__name__,str(e)[:300]); bad.append(n)
    for i,(s,g) in enumerate(zip(site,got)):
        df=g[0]; N=int(g[1]) if len(g)>1 else None
        df.columns=['b','se','p']; idx={str(k).replace('Intercept','const'):v for k,v in df.iterrows()}
        w=[0,0,0]; miss=[]
        for c in s['coefs']:
            r=idx.get(c['name'])
            if r is None: miss.append(c['name']); continue
            for j,(x,y) in enumerate(((r.b,c['beta']),(r.se,c['se']))): w[j]=max(w[j],off(x,y))
            w[2]=max(w[2],off(r.p,c['p'],False))
        # Строки месяцев и лет сайт показывает одним эффектом, константу с эффектами не показывает вовсе. А у PPML код сам пишет, что она спрятана
        more=sorted(k for k in set(idx)-{c['name'] for c in s['coefs']} if k!='const' and not re.fullmatch(r'm\d+|year_\d+',k))
        if miss==['const'] and 'Константа спрятана' in src: miss=[]
        # Без числа наблюдений не видно, на той ли выборке посчитано: молчание кода это тоже расхождение.
        # Кроме системного GMM: pydynpd считает там уравнения в разностях, а сайт в уровнях, поэтому код числа не печатает
        own=re.split(r'\n(?=# \(\d+\))',src)[1:] or [src]; own=own[i] if len(own)==len(got) else ''
        system='regression.abond(' in own and 'nolevel' not in own
        fine=(N==s['n'] or N is None and system) and max(w[:2])<lim and w[2]<lim and not miss and not more
        if not fine: bad.append(f'{n} ({i+1})')
        print(f"{n} ({i+1}) N {N}/{s['n']} отн.b {w[0]:.1e} отн.se {w[1]:.1e} p {w[2]:.1e}", 'НЕТ '+','.join(miss) if miss else '', 'ЛИШНИЕ '+','.join(more) if more else '', '' if fine else '<<<')
    if len(got)!=len(site): print(n,'получено',len(got),'из',len(site)); bad.append(n)
    print(n,round(time.time()-t,1),'с')
print('расхождений',len(bad),*bad)
sys.exit(1 if bad else 0)
