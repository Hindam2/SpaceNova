# Model card: "Will I see it?" (pass-success-20261215-synthetic)

**What it does.** Estimates the chance that an observer really sees a predicted pass: observed or
partly observed, against clouded out or missed. The screens show it as "Chance you will see it:
72% · AI estimate", never as a measurement.

**Status: EXPERIMENTAL.** It has learned from 0 real observation logs.
The figure stays marked experimental until at least 300 real logs exist, and is hidden when the service is down.

## Data

| Source | Rows | What it is |
| --- | --- | --- |
| Synthetic | 2498 | The engine run over the seeded objects and the five seeded sites for 21 days, visible passes only, with a cloud cover drawn per pass and the outcome drawn from the rule in `generate-data.mjs` (`syntheticChance`) plus noise. |
| Seeded logs | 26 | The 26 log entries of the fixtures. Their outcomes were generated at random. |
| Real logs | 0 | P3's anonymised export (no user id, site rounded to whole degrees). |

**Read this before quoting any number below.** With no real logs, the model can only learn the
synthetic rule back. The metrics show that the pipeline works (splitting, fitting, calibration,
serving), not that the model predicts what real observers see. Retrain with `--real` once P3's
export has logs in it, and only then compare the model with the quality score in earnest.

## Features

`maxElevation`, `durationMinutes`, `magnitude`, `sunElevation`, `moonIllumination`, `moonSeparation`, `cloudCover`, `bortleClass`, `elementSetAgeHours`. All computed by `src/engine/pass-features.js`, the same
code for training and serving. Missing values (no magnitude, no cloud forecast) are allowed; the
trees handle them natively.

## Metrics

Time split (fitted on the first 70% of passes, calibrated on the next 15%, tested on the last 15%):

| Model | Brier (lower is better) | Log loss | ROC AUC | Test rows |
| --- | --- | --- | --- | --- |
| Logistic regression (baseline) | 0.140 | 0.444 | 0.878 | 375 |
| Gradient-boosted trees | 0.145 | 0.460 | 0.871 | 375 |
| Gradient-boosted trees, isotonic calibration (served) | 0.142 | 0.498 | 0.872 | 375 |
| Existing quality score (A.8), mapped to a probability | 0.220 | 0.836 | 0.700 | 375 |

Person split (a quarter of the observers held out entirely):

| Model | Brier (lower is better) | Log loss | ROC AUC | Test rows |
| --- | --- | --- | --- | --- |
| Logistic regression (baseline) | 0.135 | 0.421 | 0.888 | 634 |
| Gradient-boosted trees | 0.154 | 0.482 | 0.860 | 634 |
| Gradient-boosted trees, isotonic calibration (served) | 0.159 | 0.495 | 0.859 | 634 |
| Existing quality score (A.8), mapped to a probability | 0.207 | 0.618 | 0.729 | 634 |

Reliability chart: `models/reliability.png`.

On these synthetic rows the logistic baseline does as well as the trees or better. That is
expected: the rule that drew the outcomes is itself a logistic formula, which the baseline can
represent exactly. The plan's choice (calibrated trees) is served; decide again on real logs, where
the effects are unlikely to be that simple.

## Limits

- No real-world outcomes yet (see above).
- The weather is a forecast: the model's cloud input is the forecast at closest approach, not the sky the observer saw.
- One location per row; no knowledge of the observer's experience or equipment.
- Not for operational, navigational or collision-avoidance use (SRS disclaimer).

Trained 2026-12-15T20:08:50.739539+00:00.
