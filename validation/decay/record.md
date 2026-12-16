# Validation record: decay estimate backtest (SRS A.10, P5 plan task 3)

**Pending.** The backtest needs Space-Track decay records and element-set history, and the team has no Space-Track account yet (plan section 06). Fill `reentries.json` in the shape described in `backtest.mjs` and run it again.

| Days before re-entry | Objects | Real date inside the window | Median error, days | Median bias, days (+ late) | Median window width, days |
| --- | --- | --- | --- | --- | --- |
| 30 | 0 | n/a | n/a | n/a | n/a |
| 10 | 0 | n/a | n/a | n/a | n/a |
| 3 | 0 | n/a | n/a | n/a | n/a |

Tuning: if the coverage is well under about 70%, widen the window (the 35% spread in decay.js); if it is
near 100% with wide windows, narrow it. A steady bias points at the 2.2 factor on the current loss rate.
