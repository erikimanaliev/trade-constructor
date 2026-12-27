# Тесты при моделях: Хаусман, F первого шага, Хансен, Дарбин-Ву-Хаусман, годы до события.
# Rscript verify/models-tests.R 1
suppressMessages({library(fixest);library(sandwich);library(jsonlite);library(data.table);library(car)})
WORK <- file.path(dirname(dirname(normalizePath(sub('^--file=', '', grep('^--file=', commandArgs(FALSE), value = TRUE)[1])))), '.verify')
# Итог части: .verify/out/<часть>.json, как у проверок на Python
rows <- list()
note <- function(what, checked, bad, worst = '') rows[[length(rows) + 1]] <<- list(what = what, checked = checked, bad = bad, worst = if (nzchar(worst)) list(list(worst, NULL, NULL)) else list(), note = '')
finish <- function(part) {
  dir.create(file.path(WORK, 'out'), showWarnings = FALSE)
  writeLines(toJSON(rows, auto_unbox = TRUE, null = 'null', digits = NA), file.path(WORK, 'out', paste0(part, '.json')), useBytes = TRUE)
  cat(part, ': расчётов ', length(rows), ', чисел ', sum(sapply(rows, function(r) r$checked)), ', не сошлось в ', sum(sapply(rows, function(r) r$bad > 0)), '\n', sep = '')
}
setFixest_nthreads(1)
part<-commandArgs(TRUE)[1]; D<-file.path(WORK,'site','models','/'); R<-fromJSON(file.path(WORK,'site',paste0('models-',part,'.json')),simplifyDataFrame=FALSE,simplifyMatrix=FALSE);num<-function(x)as.numeric(unlist(x));rel<-function(a,b)max(abs(num(a)/num(b)-1))
dk<-function(S,t,L){if(!is.null(t))S<-rowsum(S,t);n<-nrow(S);M<-crossprod(S);if(L>0)for(l in 1:min(L,n-1)){A<-crossprod(S[(l+1):n,,drop=F],S[1:(n-l),,drop=F]);M<-M+(1-l/(L+1))*(A+t(A))};M}
lagr<-function(c,n) if(!is.null(c$lags)) c$lags else floor(4*(n/100)^(2/9))
for(id in names(R)){r<-R[[id]];c<-r$col;m<-c$method; if(!(m %in% c('re','iv')||length(r$ev)))next
 d<-fread(paste0(D,id,'.csv'),data.table=FALSE,na.strings='');un<-if(r$data=='pairs')'g_ij' else 'g_c';x<-unlist(r$xs);cl<-if(c$se=='cluster')paste0('g_',if(length(c$cluster))unlist(c$cluster) else if(r$data=='pairs')'ij' else 'c');fe<-if(length(c$fe))paste0('g_',unlist(c$fe))
 meat<-function(E,d) switch(c$se,classic=NULL,hc1=crossprod(E),hac=dk(E,NULL,lagr(c,nrow(E))),dk=dk(E,d$year,lagr(c,length(unique(d$year)))),cluster={o<-function(g)crossprod(rowsum(E,g));if(length(cl)==1)o(d[[cl]]) else o(d[[cl[1]]])+o(d[[cl[2]]])-o(paste(d[[cl[1]]],d[[cl[2]]]))})
 cv<-function(X,u,B,d,absb=0,inside=0){n<-nrow(X);k<-ncol(X)+absb; if(c$se=='classic')return(list(V=B*sum(u^2)/(n-k),df=n-k)); V<-B%*%meat(X*u,d)%*%B; if(c$se!='cluster')return(list(V=V*n/(n-k),df=n-k)); G<-min(sapply(cl,function(z)length(unique(d[[z]]))));V<-V*G/(G-1)*(n-1)/(n-k+inside); if(length(cl)>1){e<-eigen(V,symmetric=TRUE);V<-e$vectors%*%(pmax(e$values,1e-16*max(e$values))*t(e$vectors))};list(V=V,df=G-1)}
 out<-c()
 if(m=='re'){ d<-d[order(d[[un]],d$year),];g<-d[[un]];X<-as.matrix(d[,x]);if(length(fe)){q<-model.matrix(~factor(year),d)[,-1];X<-cbind(X,q)};X<-cbind(X,const=1);y<-d$y;av<-function(v)ave(v,g);Tt<-ave(y,g,FUN=length);Xm<-apply(X,2,av)
  w<-lm.fit(X-Xm,y-av(y));n<-length(unique(g));s2e<-sum(w$residuals^2)/(length(y)-n-w$rank);o1<-!duplicated(g);b<-lm.fit(Xm[o1,],av(y)[o1]);s2u<-max(0,sum(b$residuals^2)/(n-b$rank)-s2e*mean(1/Tt[o1]));th<-1-sqrt(s2e/(Tt*s2u+s2e))
  Y<-y-th*av(y);Z<-X-th*Xm;keep<-qr(Z);B<-solve(crossprod(Z));be<-B%*%crossprod(Z,Y);u<-as.vector(Y-Z%*%be);V<-cv(Z,u,B,d);nm<-intersect(unlist(r$names),x);i<-match(nm,unlist(r$names));j<-match(nm,colnames(Z));out<-c(b=rel(num(r$beta)[i],be[j]),se=rel(num(r$se)[i],sqrt(diag(V$V))[j]))
  H<-r$hausman; if(length(H)){ vary<-x[sapply(x,function(v)max(abs(d[[v]]-av(d[[v]])))>1e-9)]
    wf<-lm.fit(cbind(X-Xm)[,w$qr$pivot[1:w$rank]],y-av(y)); M<-Xm; yr<-setdiff(colnames(X),c(x,'const')); A<-cbind(X,Xm[,c(vary,yr)]);colnames(A)[-(1:ncol(X))]<-paste0('mean_',c(vary,yr)); if(length(yr)){qq<-qr(scale(A,center=FALSE));A<-A[,sort(qq$pivot[1:qq$rank])]}
    AA<-A-th*apply(A,2,av);BB<-solve(crossprod(AA));bb<-BB%*%crossprod(AA,Y);uu<-as.vector(Y-AA%*%bb);S<-crossprod(rowsum(AA*uu,g));n0<-nrow(AA);VV<-BB%*%S%*%BB*n/(n-1)*(n0-1)/(n0-ncol(AA));k<-match(paste0('mean_',vary),colnames(AA));Fr<-t(bb[k])%*%solve(VV[k,k])%*%bb[k]/length(k)
    for(h in H){ if(h$id=='hausman-robust')out['Haus.robust']<-rel(h$stat,Fr) else { XX<-(X-Xm)[,c(vary,yr)];Bf<-solve(crossprod(XX));bf<-Bf%*%crossprod(XX,y-av(y));s2<-sum(u^2)/(nrow(Z)-ncol(Z));dV<-(Bf*s2)[vary,vary,drop=F]-(B*s2)[vary,vary,drop=F];dd<-bf[vary,]-be[vary,];out['Haus']<-rel(h$stat,t(dd)%*%solve(dV)%*%dd)}} }
 }
 if(m=='iv'){ en<-unlist(r$hat);ex<-setdiff(x,en);zz<-paste0('z_',unlist(r$zs));absb<-0;ins<-0
  V0<-as.matrix(d[,c('y',en,ex,zz)]); if(length(fe)){V0<-as.matrix(demean(V0,d[,fe,drop=FALSE],tol=1e-12,iter=1e5)); f0<-feols(as.formula(paste('y~1|',paste(fe,collapse='+'))),d,notes=F,fixef.rm='none');absb<-f0$nparams;if(c$se=='cluster'){inn<-sapply(fe,function(f)any(sapply(cl,function(z)all(tapply(d[[z]],d[[f]],function(v)length(unique(v)))==1))));ins<-sum(unlist(lapply(fe[inn],function(f)length(unique(d[[f]]))-1))); if(length(fe)==2&&all(inn))ins<-ins} } else V0<-cbind(V0,const=1)
  exo<-c(ex,if(!length(fe))'const');X<-V0[,c(en,exo)];Z<-V0[,c(zz,exo)];y<-V0[,'y'];ZI<-solve(crossprod(Z));P<-Z%*%ZI%*%crossprod(Z,X);B<-solve(crossprod(P));be<-B%*%crossprod(P,y);e<-as.vector(y-X%*%be)
  out<-c(b=rel(num(r$beta)[match(c(en,ex),unlist(r$names))],be[c(en,ex),]))
  q<-1:length(zz);nz<-length(zz)
  # Условный F Сандерсона и Виндмейера: из переменной убирается то, что объясняют остальные заменяемые
  own<-function(v){x0<-V0[,v];if(length(en)==1)return(x0);o<-setdiff(colnames(X),v);x0-as.vector(X[,o,drop=F]%*%solve(crossprod(P[,o]),crossprod(P[,o],x0)))}
  fs<-sapply(en,function(v){w<-own(v);g<-ZI%*%crossprod(Z,w);V<-cv(Z,as.vector(w-Z%*%g),ZI,d,absb,ins)$V;t(g[q])%*%solve(V[q,q])%*%g[q]/(nz-length(en)+1)});out['F1']<-rel(sapply(r$first,function(z)z$f),fs)
  if(length(en)==1&&c$se!='classic'){g<-ZI%*%crossprod(Z,V0[,en]);V<-cv(Z,as.vector(V0[,en]-Z%*%g),ZI,d,absb,ins)$V;Q<-solve(ZI[q,q]);out['Feff']<-rel(r$first[[1]]$eff,(t(g[q])%*%Q%*%g[q])/sum(diag(V[q,q]%*%Q)))} # Монтьель Олеа и Пфлюгер
  if(c$se!='classic'&&length(r$overid)){S<-meat(Z*e,d);WW<-solve(S);A<-crossprod(X,Z)%*%WW;b2<-solve(A%*%crossprod(Z,X),A%*%crossprod(Z,y));gg<-crossprod(Z,y-X%*%b2);out['J']<-rel(r$overid$stat,t(gg)%*%WW%*%gg)}
  if(length(r$dwh)){A<-cbind(X,(V0[,en,drop=F]-P[,en]));AI<-solve(crossprod(A));g<-AI%*%crossprod(A,y);V<-cv(A,as.vector(y-A%*%g),AI,d,absb,ins)$V;k<-ncol(X)+seq_along(en);out['DWH']<-rel(r$dwh$stat,t(g[k])%*%solve(V[k,k])%*%g[k]/length(k))}
 }
 if(length(r$ev)){ev<-r$ev;own<-any(fe%in%c('g_ij','g_c'));o<-setdiff(x,'event');b0<-ev$base;fm<-as.formula(paste('y~',paste(c(o,if(!own)'treated',paste0('i(year,treated,ref=',b0,')')),collapse='+'),if(length(fe))paste('|',paste(fe,collapse='+'))));vc<-if(c$se=='cluster')as.formula(paste('~',paste(cl,collapse='+'))) else 'hetero'
  f<-if(m=='ppml')fepois(fm,d,vcov=vc,notes=F,glm.tol=1e-11) else feols(fm,d,vcov=vc,notes=F,fixef.tol=1e-11,fixef.rm='singleton');ct<-coeftable(f);yy<-setdiff(num(ev$years),b0);rn<-paste0('year::',yy,':treated');i<-match(paste0('y',yy),unlist(ev$names));out['ev.b']<-rel(num(ev$beta)[i],ct[rn,1]);if(c$se=='cluster')out['ev.se']<-rel(num(ev$se)[i],ct[rn,2]);pre<-rn[yy<b0];if(c$se=='cluster'&&length(pre)){wt<-wald(f,pre,print=FALSE);out['pre.p']<-abs(ev$test$p-if(m=='ppml')pchisq(wt$stat*wt$df1,wt$df1,lower.tail=FALSE) else wt$p);}}
 miss<-out[!(is.finite(out)&out<1e-4)]; note(id,length(out),length(miss),if(length(miss)) paste('отличие от R:',paste(names(miss),signif(miss,2),collapse=', ')) else '')}
finish(paste0('tests-',part))
