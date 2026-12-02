# Rscript --vanilla pressure-audit.R liborius.RData mines-calendar.json pressure-lib.json pressure-mines.json
# Pass the registered Liborius release, slowdown-source.py's Mines calendar, and the two
# pressure-evaluate.mjs results for "liborius" and "timer". Requires base R and Node on PATH
# (or set NODE to its executable). Only Node's JSON reader and checksum are used here.
# All forecasts and losses are calculated independently in R. No participant rows are printed.

args <- commandArgs(trailingOnly = TRUE)
if (length(args) != 4) stop("Expected Liborius RData, Mines calendar, Liborius result, Mines result")

# Transfer only the numeric columns and pace labels required for comparison. Avoid an R
# package dependency and avoid evaluating JSON as code or writing individual rows to disk.
reader <- tempfile(fileext = ".cjs")
writeLines(r"---(
const fs = require('node:fs'), crypto = require('node:crypto');
const [raw, calendar, lib, mines] = process.argv.slice(2);
if (crypto.createHash('sha256').update(fs.readFileSync(raw)).digest('hex') !==
    '5f7449d85ba0cace37f82e4895a4f0138e086b153a27d163085643c65ca2499c') throw Error('Unexpected Liborius release');
const json = path => JSON.parse(fs.readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
const emit = (...fields) => console.log(fields.join('\t'));
const diary = json(calendar), result = json(mines);
if (diary.source !== 'mines-coursework-toggl' || result.source !== diary.source) throw Error('Unexpected timer diary');
diary.days.forEach((value, i) => {
  const term = diary.periods.findIndex(([start, end]) => start <= i && i < end);
  emit('day', i + 1, term === -1 ? 'NA' : term + 1, value ?? 'NA');
});
for (const r of result.timerOrigins) {
  const day = name => r.deadlines === null ? 'NA' : r.deadlines[name] === null ? 15 : r.deadlines[name];
  emit('origin', r.origin, r.state, r.informative, r.weights?.global ?? 'NA', r.weights?.state ?? 'NA',
       day('all'), day('recent'), day('state'), r.actual.join(','));
}
const out = json(lib).strict, p = out.primary, delta = p.contrasts['state-all'], shared = delta.shared;
const values = { participants: out.participants, people: p.people, scored: p.scored,
  informative: p.support.informativeHistory.people, finiteA: p.models.all.p80.finite,
  finiteS: p.models.state.p80.finite, common: shared.people, earlier: shared.earlier,
  equal: shared.equal, later: shared.later, shift: shared.meanDayDifference,
  hitLow: shared.hitDifference[0], hitHigh: shared.hitDifference[1] };
for (const name of ['deltaEarlyDays','deltaLateDays','deltaPinball','deltaRps']) {
  values[name+'Low'] = delta[name][0]; values[name+'High'] = delta[name][1];
}
for (const [k,v] of Object.entries(values)) {
  if (!Number.isFinite(v)) throw Error('Missing numeric result: ' + k);
  emit('metric',k,v);
}
)---", reader)
records <- system2(Sys.getenv("NODE", "node"), shQuote(c(reader, args)), stdout = TRUE)
if (!is.null(attr(records, "status"))) stop("Could not verify input or decode JSON")
columns <- function(kind, names) {
  prefix <- paste0(kind, "\t")
  lines <- substring(records[startsWith(records, prefix)], nchar(prefix) + 1L)
  read.table(text = lines, sep = "\t", col.names = names, stringsAsFactors = FALSE)
}
minutes <- columns("day", c("day", "term", "minutes"))
reference <- columns("metric", c("key", "value"))
expected <- columns("origin", c("origin","state","info","g","s","qA","qB","qS","actual"))

env <- new.env()
load(args[1], envir = env)
diary <- env$data
stopifnot(!anyDuplicated(diary[c("id","day")]))
minutesLib <- with(diary, {
  morning <- !is.na(control_beliefs) | !is.na(value_beliefs)
  evening <- !is.na(procrastination) | !is.na(goal_achiev) | !is.na(goal_achiev1) | !is.na(goal_achiev2)
  fields <- c("control_beliefs","value_beliefs","procrastination","time_use","goal_achiev","goal_achiev1","goal_achiev2")
  known <- rowSums(diary[fields], na.rm = TRUE) != 0 & !(time_use == 0 & morning & !evening)
  ifelse(known & time_use >= 0 & time_use < 15,
         ifelse(time_use > 0, pmax(1, floor(60 * time_use + 0.5)), 0), NA_real_)
})
cohort <- lapply(split(seq_len(nrow(diary)), diary$id), function(ix) {
  days <- rep(NA_real_, 154)
  days[diary$day[ix] + 1L] <- minutesLib[ix]
  days
})

# Enumerate reachable totals below 600 using integer minutes. A missing day admits every
# total from the smallest amount reached so far to 599, plus an immediate arrival.
support <- function(days) {
  sums <- 0L
  arrivals <- integer()
  for (i in seq_along(days)) {
    if (is.na(days[i])) {
      arrivals <- c(arrivals, i)
      sums <- min(sums):599
    } else {
      sums <- sums + days[i]
      if (any(sums >= 600)) arrivals <- c(arrivals, i)
      sums <- sums[sums < 600]
    }
    if (!length(sums)) return(arrivals)
  }
  c(arrivals, 15L)
}

# For k active days, convolve the empirical positive amounts to get Pr(total >= 600).
# Integrate the session count analytically using beta-binomial probabilities for each day.
cdf <- function(history) {
  pos <- history[is.finite(history) & history > 0]
  a <- 1 + length(pos)
  b <- 1 + sum(history == 0, na.rm = TRUE)
  prob <- table(pos) / length(pos)
  amount <- as.integer(names(prob))
  mass <- c(1, rep(0, 599))
  crossed <- 0
  for (k in 1:14) {
    nextMass <- numeric(600)
    for (i in which(amount < 600)) {
      cells <- seq_len(600 - amount[i])
      nextMass[cells + amount[i]] <- nextMass[cells + amount[i]] + mass[cells] * as.numeric(prob[i])
    }
    mass <- nextMass
    crossed <- c(crossed, 1 - sum(mass))
  }
  sapply(1:14, function(day) {
    k <- 0:day
    sum(crossed[k+1] * choose(day,k) * exp(lbeta(a+k,b+day-k) - lbeta(a,b)))
  })
}
q80 <- function(cdf) min(c(which(cdf + 1e-12 >= .8), 15))

pace <- function(term, now, before) {
  n <- length(term)
  if (n < 42) return("short")
  old <- lapply(seq(n-28,14,by=-14), function(i) support(term[(i-13):i]))
  hi <- median(sapply(old, max))
  if (min(now) > hi) return(if (min(before) > hi) "persistent" else "single")
  if (max(now) <= median(sapply(old,min))) "usual" else "uncertain"
}

# Directly minimize the largest excess squared error over the feasible outcomes
# for each case. This uses neither the JS quadratic coefficients nor its minimizer.
learn <- function(cases, state = NULL) {
  if (!length(cases)) return(.5)
  weights <- sapply(cases, function(e) if (identical(e$state, state)) 2 else 1)
  scale <- weighted.mean(sapply(cases, function(e) mean((e$B - e$A)^2)), weights)
  objective <- function(w) {
    excess <- sapply(cases, function(e) {
      mixture <- (1-w) * e$A + w * e$B
      max(colMeans((mixture-e$Y)^2) - colMeans((e$A-e$Y)^2))
    })
    length(cases) * weighted.mean(excess, weights) / scale + 2 * (w - .5)^2
  }
  trial <- c(0, optimize(objective, c(0,1), tol=1e-11)$minimum, 1)
  trial[which.min(sapply(trial, objective))]
}

auditPerson <- function(days, periods, firstOnly) {
  cases <- rows <- list()
  for (term in periods) {
    for (origin in seq(min(term)+27, max(term)-14, 14)) {
      history <- days[seq_len(origin)]
      last28 <- tail(history, 28)
      positive <- last28[is.finite(last28) & last28 > 0]
      if (length(positive) < 6 || quantile(positive,.75) < 2 * quantile(positive,.25)) next
      latest <- tail(history, 14)
      now <- support(latest)
      before <- support(head(last28, 14))
      state <- pace(days[min(term):origin], now, before)
      truths <- support(days[(origin+1):(origin+14)])
      r <- data.frame(origin=origin,state=state,info=length(cases),actual=paste(truths,collapse=","),
                      g=NA_real_,s=NA_real_,qA=NA,qB=NA,qS=NA,hitLow=NA,hitHigh=NA,
                      earlyLow=NA,earlyHigh=NA,lateLow=NA,lateHigh=NA,pinLow=NA,pinHigh=NA,rpsLow=NA,rpsHigh=NA)
      if (!is.na(days[origin])) {
        A <- cdf(history)
        B <- if (any(latest > 0, na.rm=TRUE)) cdf(latest) else A
        r$g <- learn(cases)
        r$s <- learn(cases,state)
        S <- (1-r$s)*A + r$s*B
        r$qA <- q80(A)
        r$qB <- q80(B)
        r$qS <- q80(S)
        early <- pmax(0,truths-r$qS) - pmax(0,truths-r$qA)
        late <- pmax(0,r$qS-truths) - pmax(0,r$qA-truths)
        if (max(r$qA,r$qS) <= 14) r[c("hitLow","hitHigh")] <- range((truths<=r$qS) - (truths<=r$qA))
        Y <- outer(1:14,truths,">=")
        r[c("earlyLow","earlyHigh","lateLow","lateHigh","pinLow","pinHigh","rpsLow","rpsHigh")] <-
          c(range(early),range(late),range((4*early+late)/5),range(colMeans((S-Y)^2)-colMeans((A-Y)^2)))
        # The next scheduled origin is at least 14 days later; this outcome has then matured.
        if (any(A != B)) cases[[length(cases)+1]] <- list(A=A,B=B,Y=Y,state=state)
      }
      if (origin >= 84 && (!firstOnly || min(now) > max(before))) {
        if (firstOnly) return(r)
        rows[[length(rows)+1]] <- r
      }
    }
  }
  if (length(rows)) do.call(rbind,rows)
}

primary <- do.call(rbind, lapply(cohort, auditPerson, periods=list(1:154), firstOnly=TRUE))
k <- subset(primary, !is.na(qS))
j <- subset(k, qS < 15 & qA < 15)
metrics <- c(participants=length(cohort), people=nrow(primary), scored=nrow(k), informative=sum(k$info>0),
             finiteA=sum(k$qA<15), finiteS=sum(k$qS<15), common=nrow(j), earlier=sum(j$qS<j$qA),
             equal=sum(j$qS==j$qA), later=sum(j$qS>j$qA), shift=mean(j$qS-j$qA),
             hitLow=sum(j$hitLow), hitHigh=sum(j$hitHigh), deltaEarlyDaysLow=mean(k$earlyLow),
             deltaEarlyDaysHigh=mean(k$earlyHigh), deltaLateDaysLow=mean(k$lateLow),
             deltaLateDaysHigh=mean(k$lateHigh), deltaPinballLow=mean(k$pinLow),
             deltaPinballHigh=mean(k$pinHigh), deltaRpsLow=mean(k$rpsLow), deltaRpsHigh=mean(k$rpsHigh))

check <- function(label, actual, expected, tolerance=0) {
  ok <- length(actual) == length(expected) && identical(is.na(actual), is.na(expected))
  if (ok) {
    use <- !is.na(expected)
    ok <- if (is.numeric(actual) && is.numeric(expected)) {
      all(abs(actual[use]-expected[use]) <= tolerance)
    } else all(as.character(actual[use]) == as.character(expected[use]))
  }
  if (!ok) stop("Independent audit mismatch: ", label)
}
stopifnot(setequal(names(metrics), reference$key), !anyDuplicated(reference$key))
for (name in names(metrics)) {
  check(paste("Liborius",name), unname(metrics[name]), reference$value[reference$key==name],
        if (startsWith(name,"deltaRps")) 1e-7 else 1e-10)
}
mines <- auditPerson(minutes$minutes, split(minutes$day, minutes$term), FALSE)
for (field in c("origin","state","info","actual","qA","qB","qS","g","s")) {
  check(paste("Mines",field), mines[[field]], expected[[field]], if (field %in% c("g","s")) 1e-7 else 0)
}
cat(sprintf("Passed %d Liborius checks (%d origins, %d scored). Mines matched %d origins, %d issued.\n",
            length(metrics), nrow(primary), nrow(k), nrow(mines), sum(!is.na(mines$qS))))
