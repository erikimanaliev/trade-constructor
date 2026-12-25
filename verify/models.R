# Модели сайта заново в R: МНК, PPML, 2МНК, случайные эффекты, первые разности, «между»; все виды ошибок.
# Rscript verify/models.R 1
suppressMessages({library(fixest);library(sandwich);library(jsonlite);library(AER);library(data.table);library(plm)})
WORK <- file.path(dirname(dirname(normalizePath(sub('^--file=', '', grep('^--file=', commandArgs(FALSE), value = TRUE)[1])))), '.verify')
# Итог части: .verify/out/<часть>.json, как у проверок на Python
rows <- list()
note <- function(what, checked, bad, worst = '') rows[[length(rows) + 1]] <<- list(what = what, checked = checked, bad = bad, worst = if (nzchar(worst)) list(list(worst, NULL, NULL)) else list(), note = '')
finish <- function(part) {
  dir.create(file.path(WORK, 'out'), showWarnings = FALSE)
  writeLines(toJSON(rows, auto_unbox = TRUE, null = 'null', digits = NA), file.path(WORK, 'out', paste0(part, '.json')), useBytes = TRUE)
  cat(part, ': расчётов ', length(rows), ', чисел ', sum(sapply(rows, function(r) r$checked)), ', не сошлось в ', sum(sapply(rows, function(r) r$bad > 0)), '\n', sep = '')
}
setFixest_nthreads(1); part<-commandArgs(TRUE)[1]; D<-file.path(WORK,'site','models','/'); R<-fromJSON(file.path(WORK,'site',paste0('models-',part,'.json')),simplifyVector=TRUE,simplifyDataFrame=FALSE,simplifyMatrix=FALSE)
num<-function(x) as.numeric(unlist(x)); 
rel<-function(a,b) {a<-num(a);b<-num(b); if(length(a)!=length(b)) return(Inf); max(abs(a-b)/pmax(abs(b),1e-12))}
dk<-function(S,t,L){S<-rowsum(S,t);n<-nrow(S);M<-crossprod(S);if(L>0)for(l in 1:min(L,n-1)){A<-crossprod(S[(l+1):n,,drop=F],S[1:(n-l),,drop=F]);M<-M+(1-l/(L+1))*(A+t(A))};M}
for(id in names(R)){ r<-R[[id]]; c<-r$col; if(c$method=='re') next # случайные эффекты в models-tests.R: на неполной панели plm берёт другую формулу
 d<-fread(paste0(D,id,'.csv'),data.table=FALSE,na.strings='')
 set<-tryCatch({
 fe<-if(length(c$fe)) paste0('g_',c$fe) else character(); cl<-NULL; if(c$se=='cluster') cl<-paste0('g_',if(length(c$cluster)) c$cluster else if(r$data=='pairs') 'ij' else 'c')
 x<-setdiff(r$xs,character()); nm<-setdiff(unlist(r$names),'const'); out<-list(); T<-if(r$data=='series') nrow(d) else if(c$se=='dk') NA else nrow(d)
 un<-if(r$data=='pairs') 'g_ij' else 'g_c'; m<-c$method
 vc<-switch(c$se,classic='iid',hc1='hetero',cluster=as.formula(paste('~',paste(cl,collapse='+'))),'iid')
 lagr<-function(n) if(!is.null(c$lags)) c$lags else floor(4*(n/100)^(2/9))
 q<-function(v) paste0('`',v,'`'); rhs<-if(length(x)) paste(q(x),collapse='+') else '1'
 if(m=='re'){ yd<-if(length(c$fe)) paste('+factor(',if(r$data=='pairs')'year' else 'year',')') else ''
   p<-pdata.frame(d,index=c(un,'year')); g<-plm(as.formula(paste('y ~',rhs,yd)),p,model='random',random.method='swar'); 
   f<-lm(y~0+.,data=data.frame(y=as.numeric(pmodel.response(g)),model.matrix(g),check.names=FALSE)); names(f$coefficients)<-gsub('`','',names(f$coefficients)); d2<-d[order(d[[un]],d$year),]
   b<-coef(f); df<-df.residual(f); est<-sandwich::estfun(f); BR<-summary(f)$cov.unscaled; n<-nobs(f);k<-length(b)
   V<-switch(c$se,classic=vcov(f),hc1=vcovHC(f,'HC1'),hc3=vcovHC(f,'HC3'),dk={BR%*%dk(est,d2$year,lagr(length(unique(d2$year))))%*%BR*n/(n-k)},cluster=NULL)
   if(c$se=='cluster'){one<-function(g) BR%*%crossprod(rowsum(est,g))%*%BR; gs<-lapply(cl,function(z)d2[[z]]); V<-if(length(gs)==1) one(gs[[1]]) else one(gs[[1]])+one(gs[[2]])-one(paste(gs[[1]],gs[[2]])); G<-min(sapply(gs,function(z)length(unique(z)))); V<-V*G/(G-1)*(n-1)/(n-k); df<-G-1}
   colnames(V)<-rownames(V)<-names(b); list(b=b[nm],se=sqrt(diag(V))[nm],df=df,n=n)
 } else { if(m=='fd'){ d<-d[order(d[[un]],d$year),]; k<-nrow(d); near<-c(FALSE,d[[un]][-1]==d[[un]][-k]&diff(d$year)==1); v<-c('y',x); e<-d; e[-1,v]<-d[-1,v]-d[-k,v]; d<-e[near,]} 
  if(m=='be'){ d<-aggregate(d[,c('y',x)],list(u=d[[un]]),mean) }
  z<-0; if(m=='fd') z<-'0+' else z<-''
  if(m=='iv'){ en<-unlist(r$hat); ex<-setdiff(x,en); zz<-paste0('z_',unlist(r$zs)); 
    F<-as.formula(paste('y ~',if(length(ex))paste(q(ex),collapse='+') else '1',if(length(fe))paste('|',paste(fe,collapse='+')) else '','|',paste(q(en),collapse='+'),'~',paste(q(zz),collapse='+')))
    f<-feols(F,d,vcov=vc,fixef.rm='singleton',notes=FALSE,warn=FALSE,fixef.tol=1e-10); fd<-if(length(fe)) paste('+',paste0('factor(',fe,')',collapse='+')) else ''
  } else if(m=='ppml') f<-fepois(as.formula(paste('y ~',rhs,if(length(fe))paste('|',paste(fe,collapse='+')) else '')),d,vcov=vc,fixef.rm='perfect',notes=FALSE,glm.tol=1e-11,fixef.tol=1e-9)
  else f<-feols(as.formula(paste('y ~',z,rhs,if(length(fe))paste('|',paste(fe,collapse='+')) else '')),d,vcov=vc,fixef.rm='singleton',notes=FALSE,fixef.tol=1e-10)
  ct<-coeftable(f); rn<-gsub('`|^fit_','',rownames(ct)); b<-setNames(ct[,1],rn); se<-setNames(ct[,2],rn); p<-setNames(ct[,4],rn)
  o<-list(b=b[nm],se=se[nm],p=p[nm],n=nobs(f))
  if(c$se %in% c('hac','hc3','dk')){ fd<-if(length(fe)) paste('+',paste0('factor(',fe,')',collapse='+')) else ''
    if(m=='iv'){ g<-ivreg(as.formula(paste('y ~',paste(c(q(en),if(length(ex))q(ex)),collapse='+'),fd,'|',paste(c(q(zz),if(length(ex))q(ex)),collapse='+'),fd)),data=d) } else g<-lm(as.formula(paste('y ~',z,rhs,fd)),d)
    n<-nobs(g); k<-length(coef(g)); BR<-if(m=='iv') g$cov.unscaled else summary(g)$cov.unscaled
    V<-if(c$se=='hc3') vcovHC(g,'HC3') else if(c$se=='hac') NeweyWest(g,lag=lagr(n),prewhite=FALSE,adjust=TRUE) else BR%*%dk(estfun(g),d$year,lagr(length(unique(d$year))))%*%BR*n/(n-k)
    s<-sqrt(diag(V)); names(s)<-gsub('`','',names(coef(g))); o$se<-s[nm]; o$b2<-setNames(coef(g),gsub('`','',names(coef(g))))[nm]; o$p<-2*pt(-abs(o$b2/o$se),n-k); o$b<-o$b2 }
  o$r2<-if(m=='ppml') NULL else as.numeric(r2(f,'r2')); if(m=='ppml') o$pr2<-as.numeric(r2(f,'pr2')); if(length(fe)&&m!='ppml'&&m!='iv') o$wr2<-as.numeric(r2(f,'wr2'))
  if(m=='iv'&&c$se %in% c('classic')){ g<-ivreg(as.formula(paste('y ~',paste(c(q(en),if(length(ex))q(ex)),collapse='+'),fd,'|',paste(c(q(zz),if(length(ex))q(ex)),collapse='+'),fd)),data=d); D_<-summary(g,diagnostics=TRUE)$diagnostics; o$diag<-D_ }
  # Таблица «Факт против модели»: предсказание за последний год выборки в долларах
  if(length(r$gaps)){ u<-obs(f); v<-if(m=='iv') d$y[u]-resid(f) else predict(f); if(m!='ppml') v<-exp(v); at<-u[d$year[u]==max(d$year[u])]; k<-match(paste(unlist(r$gaps$from),unlist(r$gaps$to)),paste(d$exporter,d$importer)[at]); w<-match(at,u)[k]
    g<-matrix(num(r$gaps$y),nrow=4); fact<-if(m=='ppml') d$y[u] else exp(d$y[u]); o$gap<-if(anyNA(w)) Inf else max(rel(g[1,],fact[w]),rel(g[2,],v[w]),rel(g[4,],fact[w]/v[w]),max(abs(g[3,]-(fact[w]-v[w])))/max(abs(fact[w]))) }
  o } }, error=function(e) {note(id,0,1,paste('R не посчитал:',conditionMessage(e)));NULL})
 if(is.null(set)) next
 ord<-match(nm,unlist(r$names)); sb<-num(r$beta)[ord]; ss<-num(r$se)[ord]; sp<-num(r$p)[ord]
 e<-c(b=rel(sb,set$b),se=rel(ss,set$se),p=if(!is.null(set$p)) max(abs(sp-set$p)) else 0,n=abs(r$n-set$n)); if(!is.null(set$r2)&&length(r$r2)&&m!='iv'&&m!='fd') e['r2']<-abs(num(r$r2)-set$r2); if(!is.null(set$wr2)&&length(r$r2within)) e['wr2']<-abs(num(r$r2within)-set$wr2); if(!is.null(set$pr2)) e['pr2']<-abs(num(r$r2pseudo)-set$pr2)
 if(!is.null(set$gap)) e['gap']<-set$gap
 lim<-c(gap=1e-5,b=1e-5,se=1e-4,p=1e-4,n=0,r2=1e-6,wr2=1e-6,pr2=1e-6); miss<-e[!(is.finite(e)&e<=lim[names(e)])]
 note(id,3*length(nm)+length(e)-3,length(miss),if(length(miss)) paste('отличие от R:',paste(names(miss),signif(miss,2),collapse=', ')) else '')
}
finish(paste0('models-',part))
