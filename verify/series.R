# Месячные ряды в R: ADF, KPSS, причинность по Грейнджеру и Тода-Ямамото, отклики и их ошибки, переломы.
# Rscript verify/series.R
suppressMessages({library(jsonlite);library(urca);library(vars);library(sandwich);library(strucchange)}); 
WORK <- file.path(dirname(dirname(normalizePath(sub('^--file=', '', grep('^--file=', commandArgs(FALSE), value = TRUE)[1])))), '.verify')
# Итог части: .verify/out/<часть>.json, как у проверок на Python
rows <- list()
note <- function(what, checked, bad, worst = '') rows[[length(rows) + 1]] <<- list(what = what, checked = checked, bad = bad, worst = if (nzchar(worst)) list(list(worst, NULL, NULL)) else list(), note = '')
finish <- function(part) {
  dir.create(file.path(WORK, 'out'), showWarnings = FALSE)
  writeLines(toJSON(rows, auto_unbox = TRUE, null = 'null', digits = NA), file.path(WORK, 'out', paste0(part, '.json')), useBytes = TRUE)
  cat(part, ': расчётов ', length(rows), ', чисел ', sum(sapply(rows, function(r) r$checked)), ', не сошлось в ', sum(sapply(rows, function(r) r$bad > 0)), '\n', sep = '')
}
J<-fromJSON(file.path(WORK,'site','series.json'),simplifyDataFrame=FALSE); rel<-function(a,b)max(abs(a-b)/pmax(abs(b),1e-10))
# ADF: лаг по AIC на общей выборке, дальше urca
say<-function(what,e,lim) {b<-e[!(is.finite(e)&e<=lim[names(e)])];note(what,length(e),length(b),if(length(b)) paste('отличие от R:',paste(names(b),signif(b,2),collapse=', ')) else '')}
for(r in J$roots){y<-as.numeric(unlist(r$v));n<-length(y)
 if(r$test=='adf'){tr<-r$trend;k0<-c(n=0,c=1,ct=2)[[tr]];M<-min(floor(n/2)-k0-1,ceiling(12*(n/100)^.25));dy<-diff(y);N<-length(dy)
  E<-embed(dy,M+1);lv<-y[(M+1):(n-1)];tt<-seq_along(lv);aic<-sapply(0:M,function(p){X<-cbind(lv,if(p)E[,2:(p+1)],if(k0>0)1,if(k0>1)tt);f<-lm.fit(X,E[,1]);nn<-length(tt);s<-sum(f$residuals^2);nn*log(s/nn)+2*ncol(X)});p<-which.min(aic)-1
  u<-ur.df(y,type=c(n='none',c='drift',ct='trend')[[tr]],lags=p);e1<-c(лаг=abs(p-r$lags),статистика=rel(r$stat,u@teststat[1]))
  pp<-punitroot(u@teststat[1],N=Inf,trend=c(n='nc',c='c',ct='ct')[[tr]],statistic='t');say(paste('ADF',r$s,r$w,tr),c(e1,p=abs(pp-r$p),вывод=as.numeric((pp<.05)!=(r$p<.05))),c(лаг=0,статистика=1e-6,p=.01,вывод=0)) # p-value: здесь Маккиннон 1996 года, на сайте 1994 года
 } else {e<-residuals(if(r$trend=='c')lm(y~1) else lm(y~seq_along(y)));m<-floor(n^(2/9));g<-sapply(0:m,function(i)sum(e[(1+i):n]*e[1:(n-i)])/n);s0<-g[1]+2*sum(g[-1]);s1<-2*sum((1:m)*g[-1]);L<-min(n-1,floor(1.1447*((s1/s0)^2)^(1/3)*n^(1/3)));
  u<-ur.kpss(y,type=if(r$trend=='c')'mu' else 'tau',use.lag=L);cv<-u@cval;p<-approx(as.numeric(cv),c(.1,.05,.025,.01),u@teststat,rule=2)$y;say(paste('KPSS',r$s,r$w,r$trend),c(окно=abs(L-r$lags),статистика=rel(r$stat,u@teststat),p=abs(p-r$p)),c(окно=0,статистика=1e-6,p=1e-6))}}
num<-function(m) if(is.matrix(m)) t(m) else do.call(cbind,lapply(m,function(z)as.numeric(unlist(z))))
for(v in J$vars){Y<-num(v$s);k<-ncol(Y);colnames(Y)<-paste0('y',1:k);X<-if(length(v$exog)){z<-num(v$exog);colnames(z)<-paste0('s',1:ncol(z));z};ty<-if(v$trend=='c')'const' else 'both'
 sel<-VARselect(Y,lag.max=v$max,type=ty,exogen=X)$selection;m<-VAR(Y,p=v$p,type=ty,exogen=X);w<-VAR(Y,p=v$p+1,type=ty,exogen=X)
 g<-sapply(v$gr,function(q){f<-w$varresult[[q$to+1]];i<-paste0('y',q$from+1,'.l',1:v$p);b<-coef(f)[i];V<-vcov(f)[i,i];chi<-drop(b%*%solve(V,b));f2<-m$varresult[[q$to+1]];b2<-coef(f2)[i];F2<-drop(b2%*%solve(vcov(f2)[i,i],b2))/v$p;c(rel(q$w$chi2,chi),abs(q$w$pChi2-pchisq(chi,v$p,lower.tail=F)),rel(q$o$f,F2),abs(q$o$p-pf(F2,v$p,k*df.residual(f2),lower.tail=F)),abs(q$o$p-pf(F2,v$p,df.residual(f2),lower.tail=F)))})
 u<-residuals(m);n<-nrow(u);s<-serial.test(m,lags.pt=v$L,type='PT.adjusted')$serial
 # обобщённые и ортогональные отклики
 A<-Acoef(m);S<-crossprod(u)/(n-ncol(m$datamat)+k); psi<-Psi(m,nstep=12); orth<-max(sapply(1:13,function(h)max(abs(matrix(num(v$orth$y)[,h],k,byrow=TRUE)-psi[,,h]))))/max(abs(psi)); ph<-Phi(m,nstep=12);gen<-max(sapply(1:13,function(h)max(abs(matrix(num(v$gen$y)[,h],k,byrow=TRUE)-ph[,,h]%*%summary(m)$covres%*%diag(1/sqrt(diag(summary(m)$covres)))))))
 # ошибки откликов: численный дельта-метод
 low<-lower.tri(S,diag=TRUE);D<-m$datamat[,-(1:k)];XX<-solve(crossprod(as.matrix(D)));j<-1:(k*v$p);S<-summary(m)$covres;B<-t(do.call(cbind,A));H<-12
 resp<-function(th,gg,cum){nb<-k*k*v$p;a<-matrix(th[1:nb],ncol=k);Z<-matrix(0,k,k);Z[low]<-th[-(1:nb)];Z<-Z+t(Z)-diag(diag(Z));P<-if(gg)Z%*%diag(1/sqrt(diag(Z))) else t(chol(Z));ps<-list(diag(k));o<-list();for(h in 0:H){if(h){M<-matrix(0,k,k);for(l in 1:min(h,v$p))M<-M+t(a[(l-1)*k+1:k,])%*%ps[[h-l+1]];ps[[h+1]]<-M};o[[h+1]]<-t((if(cum)Reduce(`+`,ps) else ps[[h+1]])%*%P)};unlist(o)}
 th<-c(B,S[low]);ix<-which(low,arr.ind=TRUE);VS<-outer(1:nrow(ix),1:nrow(ix),Vectorize(function(a,b)(S[ix[a,1],ix[b,1]]*S[ix[a,2],ix[b,2]]+S[ix[a,1],ix[b,2]]*S[ix[a,2],ix[b,1]])/n));VB<-kronecker(S,XX[j,j]);V<-rbind(cbind(VB,matrix(0,nrow(VB),ncol(VS))),cbind(matrix(0,nrow(VS),ncol(VB)),VS))
 se<-function(gg,cum){Jm<-sapply(seq_along(th),function(i){e<-1e-5*max(abs(th[i]),1e-3);a<-b<-th;a[i]<-a[i]+e;b[i]<-b[i]-e;(resp(a,gg,cum)-resp(b,gg,cum))/(2*e)});sqrt(rowSums((Jm%*%V)*Jm))}
 ck<-function(o,gg,cum){q<-se(gg,cum);z<-as.numeric(num(o$se));max(abs(q-z)/max(q),abs(q-z)[q>1e-6*max(q)]/q[q>1e-6*max(q)])}
 e<-c(Тода=max(g[1,]),Тода.p=max(g[2,]),Грейнджер=max(g[3,]),Грейнджер.p=max(g[4,]),портманто=rel(v$white$stat,as.numeric(s$statistic)),портманто.p=abs(v$white$p-as.numeric(s$p.value)),корень=abs(v$roots[[1]]-max(roots(m))),отклики=orth,отклики.общие=gen,ошибки=ck(v$gen,TRUE,FALSE),ошибки.сумма=ck(v$genc,TRUE,TRUE),ошибки.орт=ck(v$orth,FALSE,FALSE),лаги=abs(v$best$aic-sel[[1]]))
 say(paste('VAR',paste(unlist(v$names),collapse=' '),v$w),e,setNames(ifelse(grepl('ошибки',names(e)),1e-4,1e-6),names(e)))}
for(q in J$sup){y<-as.numeric(unlist(q$Y));n<-length(y);X<-if(length(q$X))num(q$X);Z<-if(length(q$fixed))num(q$fixed);h<-q$from;K<-1+NCOL(X)*(!is.null(X))
 f<-sapply(h:(n-h),function(a){d<-as.numeric(seq_len(n)>a);I<-cbind(rep(1,n),X);DD<-I*d;m<-if(is.null(Z))lm(y~0+DD+I) else lm(y~0+DD+I+Z);V<-if(is.null(q$hac))vcov(m) else NeweyWest(m,lag=q$hac,prewhite=FALSE,adjust=TRUE);b<-coef(m)[1:K];drop(b%*%solve(V[1:K,1:K],b))/K})
 han<-strucchange:::pvalue.Fstats(max(f)*K,'supF',K,((n-h)^2)/(h^2));p<-c(путь=rel(as.numeric(unlist(q$path)),f),дата=abs(q$at-(h-1+which.max(f))),p=abs(q$p-han),вывод=as.numeric((han<.05)!=(q$p<.05)))
 say(paste('Перелом',q$y,paste(unlist(q$x),collapse=' '),'окно',if(is.null(q$hac))'-' else q$hac),p,c(путь=1e-6,дата=0,p=.035,вывод=0))} # p-value: здесь приближение Хансена, на сайте Эстреллы
finish('series')
