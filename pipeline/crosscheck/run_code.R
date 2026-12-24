# Запускает код R из scripts/dump-code.ts и сравнивает с ответом сайта: Rscript run_code.R папка [имя ...]
# Модели, где нужен fixest, пропускаются, если пакета нет.
library(jsonlite); args <- commandArgs(TRUE); D <- paste0(normalizePath(args[1]), '/')
todo <- if (length(args) > 1) args[-1] else basename(dirname(Sys.glob(paste0(D, '*/m.R'))))
for (n in todo) {
  setwd(paste0(D, n)); site <- fromJSON('site.json', simplifyVector = FALSE); got <- list(); src <- readLines('m.R')
  # У квантилей с эффектами уровень группы не всегда единственный, на ошибки это влияет в третьем-четвёртом знаке
  lim <- if (any(grepl('quantile_model', src))) 2e-3 else 1e-5
  ex <- tryCatch(parse(text = src), error = function(e) { cat(n, 'НЕ РАЗБИРАЕТСЯ', conditionMessage(e), '\n'); NULL }); if (is.null(ex)) next
  if (any(grepl('library(fixest)', src, fixed = TRUE)) && !requireNamespace('fixest', quietly = TRUE)) { cat(n, 'нужен fixest, только разбор: ок\n'); ex <- ex[!grepl('library\\(fixest\\)|feols|fepois|print\\(summary', sapply(ex, function(x) paste(deparse(x), collapse = '')))]; part <- TRUE } else part <- FALSE
  env <- new.env(); env$print <- function(x, ...) { if (inherits(x, 'fixest')) { x <- as.data.frame(x$coeftable)[, c(1, 2, 4)]; names(x) <- c('b', 'se', 'p'); rownames(x) <- sub('^fit_', '', rownames(x)) }; got[[length(got) + 1]] <<- x; invisible(x) }
  t <- proc.time()[3]
  r <- tryCatch({ for (e in ex) eval(e, env); 'ok' }, error = function(e) cat(n, 'ОШИБКА', conditionMessage(e), '\n'))
  # какие столбцы посчитаны без fixest
  own <- if (!part) seq_along(site) else { h <- grep('^# .*На сайте наблюдений', src); which(sapply(seq_along(h), function(i) !any(grepl('feols|fepois', src[h[i]:(if (i < length(h)) h[i + 1] else length(src))])))) }
  for (i in seq_along(got)) { s <- site[[own[i]]]; g <- got[[i]]; rownames(g)[rownames(g) == '(Intercept)'] <- 'const'; w <- c(0, 0, 0); miss <- c()
    for (k in s$coefs) { if (!(k$name %in% rownames(g))) { miss <- c(miss, k$name); next }; x <- g[k$name, ];
      w <- pmax(w, c(abs(x$b - k$beta) / abs(k$beta), abs(x$se - k$se) / k$se, abs(x$p - k$p))) }
    cat(sprintf('%s (%d) отн.b %.1e отн.se %.1e p %.1e %s %s\n', n, own[i], w[1], w[2], w[3], if (length(miss)) paste('НЕТ', paste(miss, collapse = ',')) else '', if (max(w) < lim && !length(miss)) '' else '<<<')) }
  if (length(got) != length(own)) cat(n, 'получено', length(got), 'из', length(own), '\n'); cat(n, round(proc.time()[3] - t, 1), 'с\n')
}
