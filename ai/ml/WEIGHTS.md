# Proposed quality-score weights (P4, plan task 9)

SRS A.13 says the default weights of the quality score are to be tuned from data. A logistic
regression of the outcome on the five score terms gives the coefficients below; the positive ones,
normalised to add up to one, are the proposal. An Admin can apply them on the Platform settings screen.

| Term | Current weight | Proposed | Coefficient |
| --- | --- | --- | --- |
| elevation | 0.34 | 0.38 | +2.88 |
| duration | 0.20 | 0.02 | +0.18 |
| illumination | 0.22 | 0.00 | -0.69 |
| sky | 0.14 | 0.41 | +3.05 |
| freshness | 0.10 | 0.19 | +1.40 |

Evidence: on the held-out last 15% of passes, the score ranks seen above unseen passes with a
ROC AUC of 0.704 with the current weights and 0.758 with the proposed ones.

**Do not apply these yet.** They come from synthetic outcomes, so they reflect the rule that
generated them, not real observers. Run `train.py` again on real logs and apply the result then.
