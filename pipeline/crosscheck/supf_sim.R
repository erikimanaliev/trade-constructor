# Прямая имитация предельного распределения sup F для строки «p-value» на странице «Сверка»: 3 коэффициента, края 17 из 119 месяцев
library(parallel); lam <- 17/119; n <- 12000; q <- 3; stat <- 6.2755261 * 3
one <- function(seed) { set.seed(seed); R <- 6000; x <- 0; for (b in 1:(R/100)) { s <- 0; for (j in 1:q) { e <- matrix(rnorm(n * 100), n); W <- apply(e, 2, cumsum) / sqrt(n); t <- (1:n) / n; s <- s + (W - outer(t, W[n, ]))^2 }; k <- t >= lam & t <= 1 - lam; m <- apply(s[k, ] / (t[k] * (1 - t[k])), 2, max); x <- x + sum(m > stat) }; c(x, R) }
r <- Reduce(`+`, mclapply(1:8, one, mc.cores = max(1, detectCores() - 1))); cat('имитация p =', r[1] / r[2], '+-', 2 * sqrt(r[1]) / r[2], 'повторов', r[2], '\n')
