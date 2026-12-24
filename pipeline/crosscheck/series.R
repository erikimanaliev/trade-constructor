# Тесты месячных рядов в R на тех же данных: Rscript series.R series.json series-r.json
# urca (ADF, KPSS), strucchange и sandwich (перелом), остальное прямым счётом по формулам на lm: пакета vars здесь нет.
suppressPackageStartupMessages({ library(jsonlite); library(urca); library(strucchange); library(sandwich) })
arg <- commandArgs(TRUE); s <- fromJSON(arg[1], simplifyVector = TRUE)
Y <- do.call(cbind, s$series); out <- list()
put <- function(id, what, ours, theirs, source, digits = 4) out[[length(out) + 1]] <<- list(id = id, what = what, ours = ours, theirs = theirs, source = source, digits = digits)

# --- ADF и KPSS
for (i in seq_len(nrow(s$roots))) {
  r <- s$roots[i, ]; y <- Y[, r$name]
  if (r$test == 'adf') {
    u <- ur.df(y, type = if (r$trend == 'c') 'drift' else 'trend', lags = r$lags)
    put(paste0('adf-', r$trend, '-', r$name), paste('adf', r$trend, r$name), r$stat, u@teststat[1], 'urca')
    put(paste0('adfp-', r$trend, '-', r$name), paste('adf p', r$trend, r$name), r$p, punitroot(u@teststat[1], N = Inf, trend = r$trend, statistic = 't'), 'urca')
  } else put(paste0('kpss-', r$trend, '-', r$name), paste('kpss', r$trend, r$name), r$stat, ur.kpss(y, type = if (r$trend == 'c') 'mu' else 'tau', use.lag = r$lags)@teststat, 'urca')
}

# --- VAR
var_fit <- function(Y, p) {
  n <- nrow(Y); k <- ncol(Y); L <- embed(Y, p + 1); y <- L[, 1:k]; X <- cbind(1, L[, -(1:k)])
  m <- lm(y ~ 0 + X); u <- residuals(m)
  list(B = coef(m), u = u, n = n - p, k = k, p = p, XX = solve(crossprod(X)), S = crossprod(u) / (n - p - ncol(X)), X = X, y = y)
}
w <- var_fit(Y, s$p + 1)
for (i in seq_len(nrow(s$ty))) {
  t <- s$ty[i, ]; at <- 1 + (seq_len(s$p) - 1) * 3 + t$from + 1 # лишний лаг не проверяется
  m <- lm(w$y[, t$to + 1] ~ 0 + w$X); b <- coef(m)[at]; V <- vcov(m)[at, at]
  chi <- drop(b %*% solve(V, b))
  put(paste0('ty-', t$from, t$to), paste('toda-yamamoto', t$from, t$to), t$chi2, chi, 'lm')
  put(paste0('typ-', t$from, t$to), paste('toda-yamamoto p', t$from, t$to), t$p, pchisq(chi, s$p, lower.tail = FALSE), 'lm')
}
v <- var_fit(Y, s$p); u <- scale(v$u, scale = FALSE); C0 <- solve(crossprod(u) / v$n); q <- 0
for (h in seq_len(s$white$lags)) { C <- crossprod(u[(h + 1):v$n, ], u[1:(v$n - h), ]) / v$n; q <- q + v$n^2 / (v$n - h) * sum(diag(t(C) %*% C0 %*% C %*% C0)) }
put('white', 'portmanteau', s$white$stat, q, 'lm'); put('whitep', 'portmanteau p', s$white$p, pchisq(q, 9 * (s$white$lags - s$p), lower.tail = FALSE), 'lm')

# --- Полосы откликов: ошибки дельта-методом с численными производными, а не по формулам Лютеполя, как на сайте
D <- diff(Y); v <- var_fit(D, s$irf$p); k <- 3; H <- s$irf$steps; low <- lower.tri(v$S, diag = TRUE)
resp <- function(th, gen) {
  nb <- k * k * v$p; A <- matrix(th[1:nb], ncol = k); S <- matrix(0, k, k); S[low] <- th[-(1:nb)]; S <- S + t(S) - diag(diag(S))
  P <- if (gen) S %*% diag(1 / sqrt(diag(S))) else t(chol(S))
  psi <- list(diag(k)); r <- list()
  for (h in 0:H) {
    if (h) { M <- matrix(0, k, k); for (l in 1:min(h, v$p)) M <- M + t(A[(l - 1) * k + 1:k, ]) %*% psi[[h - l + 1]]; psi[[h + 1]] <- M }
    r[[h + 1]] <- if (gen) Reduce(`+`, psi) %*% P else psi[[h + 1]] %*% P
  }
  unlist(lapply(r, t))
}
th <- c(v$B[-1, ], v$S[low]); idx <- which(low, arr.ind = TRUE)
VS <- outer(seq_len(nrow(idx)), seq_len(nrow(idx)), Vectorize(function(a, b) (v$S[idx[a, 1], idx[b, 1]] * v$S[idx[a, 2], idx[b, 2]] + v$S[idx[a, 1], idx[b, 2]] * v$S[idx[a, 2], idx[b, 1]]) / v$n))
VB <- kronecker(v$S, v$XX[-1, -1]); V <- rbind(cbind(VB, matrix(0, nrow(VB), ncol(VS))), cbind(matrix(0, nrow(VS), ncol(VB)), VS))
for (g in c(TRUE, FALSE)) {
  J <- sapply(seq_along(th), function(i) { e <- 1e-5 * max(abs(th[i]), 1e-3); a <- b <- th; a[i] <- a[i] + e; b[i] <- b[i] - e; (resp(a, g) - resp(b, g)) / (2 * e) })
  se <- sqrt(rowSums((J %*% V) * J)); y <- resp(th, g); o <- if (g) s$irf$gen else s$irf$orth
  oy <- c(t(o$y)); os <- c(t(o$se)); n <- if (g) 'gen' else 'orth'
  # отклик импорта (ряд 1) на курс (ряд 2) через 12 месяцев и наибольшее расхождение по всем откликам и шагам
  j <- H * 9 + 2
  put(paste0('irf-', n), paste('irf', n), oy[j], y[j], 'lm', 5); put(paste0('irfse-', n), paste('irf se', n), os[j], se[j], 'lm', 5)
  put(paste0('irfmax-', n), paste('irf max', n), 0, max(abs(oy - y) / max(abs(y)), abs(os - se) / max(se)), 'lm', 7)
}

# --- Перелом в неизвестную дату
d <- data.frame(y = D[, 1], a = D[, 2], b = D[, 3]); n <- nrow(d); h <- s$sup$classic$from
f <- Fstats(y ~ a + b, data = d, from = h / n); t <- sctest(f, type = 'supF')
put('sup', 'supF', s$sup$classic$f, max(f$Fstats) / 3, 'strucchange'); put('supp', 'supF p', s$sup$classic$p, t$p.value, 'strucchange')
put('supat', 'supF date', s$sup$classic$at, h - 1 + which.max(f$Fstats), 'strucchange', 0)
hac <- sapply(h:(n - h), function(at) { z <- as.numeric(seq_len(n) > at); m <- lm(y ~ a + b + z + I(z * a) + I(z * b), d); V <- NeweyWest(m, lag = s$sup$hac$lags, prewhite = FALSE, adjust = TRUE)[4:6, 4:6]; drop(coef(m)[4:6] %*% solve(V, coef(m)[4:6])) / 3 })
put('suphac', 'supF HAC', s$sup$hac$f, max(hac), 'sandwich'); put('suphacat', 'supF HAC date', s$sup$hac$at, h - 1 + which.max(hac), 'sandwich', 0)
write_json(list(p = s$p, lags = s$white$lags, versions = lapply(list(urca = 'urca', strucchange = 'strucchange', sandwich = 'sandwich'), function(x) as.character(packageVersion(x))), r = as.character(getRversion()), rows = out), arg[2], auto_unbox = TRUE, digits = 12)
for (x in out) cat(sprintf('%-22s %14.8f %14.8f  %.1e\n', x$id, x$ours, x$theirs, abs(x$ours - x$theirs) / max(abs(x$theirs), 1e-9)))
