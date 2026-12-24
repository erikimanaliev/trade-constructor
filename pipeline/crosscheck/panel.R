# Панельные методы в plm: те же данные, что в panel_fixtures.py. Аргумент: папка с full.csv и part.csv
suppressPackageStartupMessages({library(plm); library(jsonlite)})
dir <- commandArgs(TRUE)[1]
pack <- function(m, V = vcov(m)) list(names = names(coef(m)), beta = unname(coef(m)), se = unname(sqrt(diag(V))), n = nobs(m))
one <- function(name) {
  d <- pdata.frame(read.csv(file.path(dir, paste0(name, ".csv"))), index = c("c", "t"))
  f <- y ~ x1 + x2 + z
  re <- plm(f, d, model = "random", random.method = "swar")
  fe <- plm(y ~ x1 + x2, d, model = "within")
  # Без z: с переменной, постоянной во времени, phtest(method = "aux") в plm 2.6 проверяет не те коэффициенты
  # (номера берутся так, будто таких переменных нет). Случай с z ниже посчитан по формулам
  aux <- phtest(y ~ x1 + x2, d, model = c("within", "random"), method = "aux", vcov = function(x) vcovHC(x, method = "arellano", type = "HC0"))
  # Обе дисперсии на одной оценке σ² из модели со случайными эффектами (в Stata это hausman, sigmamore):
  # с двумя разными σ² матрица разности не всегда положительно определена
  s2 <- function(m) sum(residuals(m)^2) / df.residual(m)
  v <- names(coef(fe))
  b <- coef(fe) - coef(re)[v]
  h <- drop(t(b) %*% solve(vcov(fe) * s2(re) / s2(fe) - vcov(re)[v, v]) %*% b)
  th <- 1 - sqrt(ercomp(re)$sigma2[["idios"]] / (table(d$c) * ercomp(re)$sigma2[["id"]] + ercomp(re)$sigma2[["idios"]]))[as.character(d$c)]
  th <- as.numeric(th)
  g <- function(v) ave(as.numeric(v), d$c)
  q <- function(v) as.numeric(v) - th * g(v)
  W <- cbind(1 - th, q(d$x1), q(d$x2), q(d$z), (1 - th) * g(d$x1), (1 - th) * g(d$x2))
  bread <- solve(crossprod(W))
  cf <- bread %*% crossprod(W, q(d$y))
  S <- rowsum(W * drop(q(d$y) - W %*% cf), as.character(d$c))
  V <- (bread %*% crossprod(S) %*% bread)[5:6, 5:6]
  hand <- drop(t(cf[5:6]) %*% solve(V) %*% cf[5:6])
  list(re = pack(re), be = pack(plm(f, d, model = "between")), fd = pack(plm(y ~ x1 + x2 - 1, d, model = "fd")),
       hausman = list(stat = h, df = length(v), p = pchisq(h, length(v), lower.tail = FALSE)),
       robust = list(stat = unname(aux$statistic), df = unname(aux$parameter), p = unname(aux$p.value)), robustZ = hand,
       version = as.character(packageVersion("plm")))
}
cat(toJSON(list(full = one("full"), part = one("part")), digits = NA, auto_unbox = TRUE))
