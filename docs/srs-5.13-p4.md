# SRS 5.13 (part): pass prediction and "Will I see it?" (P4)

Text for SRS section 5.13, to be reviewed by the team.

## 5.13.1 Pass prediction on the server

1. The server shall predict passes with the shared engine in `src/engine` (SGP4 through
   satellite.js), so the screens and the API give the same times. Routes:
   `POST /api/passes/predict`, `GET /api/passes/:objectId`, `GET /api/plans/:id/windows`.
2. A pass shall be found by a 30 second scan, its rise and set refined by bisection to 1 second
   and its highest point by golden-section search.
3. Visibility shall be judged by the four clauses of Appendix A.5 across the whole pass. When only
   part of a pass is visible, the clauses shall be reported where it is visible and the visible
   segment shown; otherwise at closest approach, naming the failed clause.
4. An object that never rises or sets for the observer (geostationary) shall be listed as always
   above the horizon with its look angles, not left out.
5. A cloud forecast at or above the Admin's "Cloudy from" threshold (default 60 %) shall label the
   pass "Likely clouded out"; the pass is still predicted.
6. Every response shall carry the thresholds used and the source and age of its element sets.
   Predictions are limited to 60 a minute per person.
7. Accuracy is recorded in `validation/passes/record.md`: against Skyfield, rise and set agree
   within 0.5 s and highest elevation within 0.004° at the 95th percentile.

## 5.13.2 "Will I see it?"

1. The system shall estimate, per pass, the probability that the observer sees it, from the
   features computed by `src/engine/pass-features.js`, through a separate model service.
2. The figure shall be labelled "AI estimate" and marked experimental until the model has learned
   from at least 300 real observation logs.
3. When the service cannot answer within 2 seconds, the figure shall be hidden, never guessed.
4. The model card shall state the data, the metrics on a time split and an observer split, and
   the comparison with the existing quality score.
