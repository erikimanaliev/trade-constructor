# Запускает код R из scripts/dump-code.ts и сравнивает с ответом сайта: Rscript run_code.R папка [имя ...]
# Модели, где нужен fixest, пропускаются, если пакета нет.
library(jsonlite); args <- commandArgs(TRUE); D <- paste0(normalizePath(args[1]), '/')
todo <- if (length(args) > 1) args[-1] else basename(dirname(Sys.glob(paste0(D, '*/m.R'))))
bad <- character()  # что не сошлось: по этому списку код возврата не ноль
off <- function(x, y, rel = TRUE) if (is.null(y) || is.na(y)) (if (is.na(x)) 0 else Inf) else if (!is.finite(x)) Inf else abs(x - y) / (if (rel) max(abs(y), 1e-12) else 1)
for (n in todo) {
  setwd(paste0(D, n)); site <- fromJSON('site.json', simplifyVector = FALSE); got <- list(); src <- readLines('m.R')
  # У квантилей с эффектами уровень группы не всегда единственный, на ошибки это влияет до 1 %
  lim <- if (any(grepl('quantile_model', src))) 1.2e-2 else 1e-5
  ex <- tryCatch(parse(text = src), error = function(e) { cat(n, 'НЕ РАЗБИРАЕТСЯ', conditionMessage(e), '\n'); NULL }); if (is.null(ex)) { bad <- c(bad, n); next }
  if (any(grepl('library(fixest)', src, fixed = TRUE)) && !requireNamespace('fixest', quietly = TRUE)) { cat(n, 'нужен fixest, только разбор: ок\n'); ex <- ex[!grepl('library\\(fixest\\)|feols|fepois|print\\(summary', sapply(ex, function(x) paste(deparse(x), collapse = '')))]; part <- TRUE } else part <- FALSE
  env <- new.env(); env$print <- function(x, ...) { if (inherits(x, 'fixest')) { x <- as.data.frame(x$coeftable)[, c(1, 2, 4)]; names(x) <- c('b', 'se', 'p'); rownames(x) <- sub('^fit_', '', rownames(x)) }; got[[length(got) + 1]] <<- x; invisible(x) }
  t <- proc.time()[3]
  r <- tryCatch({ for (e in ex) eval(e, env); 'ok' }, error = function(e) cat(n, 'ОШИБКА', conditionMessage(e), '\n'))
  if (!identical(r, 'ok')) bad <- c(bad, n)
  # какие столбцы посчитаны без fixest
  own <- if (!part) seq_along(site) else { h <- grep('^# .*На сайте наблюдений', src); which(sapply(seq_along(h), function(i) !any(grepl('feols|fepois', src[h[i]:(if (i < length(h)) h[i + 1] else length(src))])))) }
  # Системный GMM код для R честно не повторяет: в plm другие инструменты
  h <- grep('^# .*На сайте наблюдений', src); own <- own[!sapply(own, function(i) any(grepl('^# Системный вариант в пакете plm', src[h[i]:(if (i < length(h)) h[i + 1] else length(src))])))]
  for (i in seq_along(got)) { s <- site[[own[i]]]; g <- got[[i]]; rownames(g)[rownames(g) == '(Intercept)'] <- 'const'; w <- c(0, 0, 0); miss <- c()
    for (k in s$coefs) { if (!(k$name %in% rownames(g))) { miss <- c(miss, k$name); next }; x <- g[k$name, ];
      w <- pmax(w, c(off(x$b, k$beta), off(x$se, k$se), off(x$p, k$p, FALSE))) }
    more <- setdiff(rownames(g), c('const', sapply(s$coefs, function(k) k$name))); more <- more[!grepl('^(m|year_?)[0-9]+$|factor\\(', more)]
    if (identical(miss, 'const') && any(grepl('Константа спрятана', src))) miss <- c()
    fine <- max(w) < lim && !length(miss) && !length(more); if (!fine) bad <- c(bad, sprintf('%s (%d)', n, own[i]))
    cat(sprintf('%s (%d) отн.b %.1e отн.se %.1e p %.1e %s %s %s\n', n, own[i], w[1], w[2], w[3], if (length(miss)) paste('НЕТ', paste(miss, collapse = ',')) else '', if (length(more)) paste('ЛИШНИЕ', paste(more, collapse = ',')) else '', if (fine) '' else '<<<')) }
  if (length(got) != length(own)) { cat(n, 'получено', length(got), 'из', length(own), '\n'); bad <- c(bad, n) }; cat(n, round(proc.time()[3] - t, 1), 'с\n')
}
cat('расхождений', length(bad), bad, '\n')
quit(status = if (length(bad)) 1 else 0)
