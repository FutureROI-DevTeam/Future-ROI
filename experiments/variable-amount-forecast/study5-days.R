# Bellhäuser/Theobald Study 5. The caller verifies the OSF file SHA-256 before
# load(). Adapt the distributed calendar rather than the paper's filtered sample.
args <- commandArgs(trailingOnly = TRUE)
if (length(args) != 1L) stop("Usage: Rscript study5-days.R data_project5.RData")

input <- new.env(parent = emptyenv())
objects <- load(args[[1L]], envir = input)
if (!"data" %in% objects || !is.data.frame(input$data)) {
  stop("Expected the Study 5 data frame")
}
diary <- input$data
required <- c("id", "day", "studyday", "time_use", "goal_achiev", "procrastination")
if (!all(required %in% names(diary)) ||
    !all(vapply(diary[required], is.numeric, logical(1)))) {
  stop("Expected numeric participant, day, study flag, duration and evening responses")
}
if (!nrow(diary) || any(!is.finite(diary$id)) || any(diary$id != trunc(diary$id)) ||
    !all(diary$day %in% 0:35) || anyDuplicated(diary[c("id", "day")]) ||
    any(table(diary$id) != 36L)) {
  stop("Expected one row per participant on each of the 36 scheduled days")
}
if (!all(is.na(diary$studyday) | diary$studyday %in% 0:1)) {
  stop("Unrecognized study-day flag")
}

# The evening questionnaire records actual class time and self-study as hours
# and minutes. The released sum is in whole minutes. The same upper bound is
# used for the other diaries. The file also puts flag 0 on fully unanswered
# days. For the primary series also require an observed evening response on
# explicit zero days. The sensitivity series accepts all recorded flag/zero pairs.
amount <- diary$time_use
if (any(is.finite(amount) & amount != trunc(amount))) stop("Expected whole minutes")
recorded <- is.finite(amount) & !is.na(diary$studyday)
zero <- recorded & diary$studyday == 0 & amount == 0
positive <- recorded & diary$studyday == 1 & amount > 0 & amount < 900
reportedZeroMinutes <- rep(NA_integer_, nrow(diary))
reportedZeroMinutes[positive] <- as.integer(amount[positive])
reportedZeroMinutes[zero] <- 0L
minutes <- reportedZeroMinutes
minutes[zero & is.na(diary$goal_achiev) & is.na(diary$procrastination)] <- NA_integer_
days <- data.frame(id = diary$id, day = as.integer(diary$day) + 1L,
                   minutes = minutes, reportedZeroMinutes = reportedZeroMinutes)
days <- days[order(days$id, days$day), ]
write.csv(days, file = stdout(), na = "", quote = FALSE, row.names = FALSE)
