"""
Train the "Will I see it?" model (P4, plan task 8) and recommend score weights (task 9).

    node ai/ml/generate-data.mjs
    python3 ai/ml/train.py

Reads data/training.csv. Writes models/pass-success.joblib (what the service loads),
models/metrics.json, models/reliability.png, MODEL_CARD.md and WEIGHTS.md.

Models: a logistic-regression baseline, then gradient-boosted trees, with the probabilities
calibrated by isotonic regression on data the model was not fitted on. Two splits are reported:
by time (the last 15% of passes are the test) and by person (a quarter of the observers are held
out), as the plan asks. Everything is also compared with the existing quality score of A.8.
"""

import json
from datetime import datetime, timezone
from pathlib import Path

import joblib
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from sklearn.calibration import CalibratedClassifierCV, calibration_curve
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.frozen import FrozenEstimator
from sklearn.impute import SimpleImputer
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, log_loss, roc_auc_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

HERE = Path(__file__).parent
MODELS = HERE / "models"
FEATURES = [
    "maxElevation",
    "durationMinutes",
    "magnitude",
    "sunElevation",
    "moonIllumination",
    "moonSeparation",
    "cloudCover",
    "bortleClass",
    "elementSetAgeHours",
]
TERMS = ["term_elevation", "term_duration", "term_illumination", "term_sky", "term_freshness"]
DEFAULT_WEIGHTS = {"elevation": 0.34, "duration": 0.2, "illumination": 0.22, "sky": 0.14, "freshness": 0.1}
EXPERIMENTAL_BELOW = 300  # real logs (plan task 11)
SEED = 7


def load():
    data = pd.read_csv(HERE / "data" / "training.csv")
    data["time"] = pd.to_datetime(data["time"], utc=True)
    return data.sort_values("time").reset_index(drop=True)


def baseline():
    return make_pipeline(SimpleImputer(strategy="median"), StandardScaler(), LogisticRegression(max_iter=1000))


def boosted():
    return HistGradientBoostingClassifier(max_iter=200, learning_rate=0.05, max_leaf_nodes=15, l2_regularization=1.0, random_state=SEED)


def calibrated(model, X_cal, y_cal):
    return CalibratedClassifierCV(FrozenEstimator(model), method="isotonic").fit(X_cal, y_cal)


def scores(y, p):
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return {"brier": brier_score_loss(y, p), "logLoss": log_loss(y, p), "rocAuc": roc_auc_score(y, p), "n": int(len(y))}


def evaluate(train, cal, test):
    """Fit on train, calibrate on cal, measure on test. Returns the metrics and the fitted models."""
    X, y = train[FEATURES], train["success"]
    Xc, yc = cal[FEATURES], cal["success"]
    Xt, yt = test[FEATURES], test["success"]

    lr = baseline().fit(X, y)
    gbt = boosted().fit(X, y)
    gbt_cal = calibrated(gbt, Xc, yc)
    # The existing score is not a probability; isotonic regression on the calibration rows makes
    # it one, so the comparison is fair to it.
    score_map = IsotonicRegression(out_of_bounds="clip").fit(cal["score"], yc)

    results = {
        "logisticBaseline": scores(yt, lr.predict_proba(Xt)[:, 1]),
        "boostedTrees": scores(yt, gbt.predict_proba(Xt)[:, 1]),
        "boostedTreesCalibrated": scores(yt, gbt_cal.predict_proba(Xt)[:, 1]),
        "qualityScoreCalibrated": scores(yt, score_map.predict(test["score"])),
        "qualityScoreRocAuc": roc_auc_score(yt, test["score"]),
    }
    curves = {
        "Logistic baseline": lr.predict_proba(Xt)[:, 1],
        "Boosted trees, calibrated": gbt_cal.predict_proba(Xt)[:, 1],
        "Quality score, calibrated": score_map.predict(test["score"]),
    }
    return results, curves, gbt_cal, yt


def split_by_time(rows):
    n = len(rows)
    return rows.iloc[: int(n * 0.7)], rows.iloc[int(n * 0.7) : int(n * 0.85)], rows.iloc[int(n * 0.85) :]


def split_by_person(rows):
    observers = sorted(rows["observer"].unique())
    rng = np.random.default_rng(SEED)
    held = set(rng.choice(observers, size=max(1, len(observers) // 4), replace=False))
    rest = rows[~rows["observer"].isin(held)]
    cut = int(len(rest) * 0.82)
    return rest.iloc[:cut], rest.iloc[cut:], rows[rows["observer"].isin(held)]


def recommend_weights(train, test):
    """Fit the success on the five score terms; the positive coefficients, normalised, are the proposal."""
    model = LogisticRegression(max_iter=1000).fit(train[TERMS], train["success"])
    raw = dict(zip(DEFAULT_WEIGHTS, model.coef_[0]))
    positive = {k: max(0.0, v) for k, v in raw.items()}
    total = sum(positive.values()) or 1.0
    proposed = {k: round(v / total, 2) for k, v in positive.items()}

    def auc(weights):
        w = np.array([weights[k] for k in DEFAULT_WEIGHTS])
        return roc_auc_score(test["success"], test[TERMS].to_numpy() @ (w / w.sum()))

    return {"coefficients": raw, "proposed": proposed, "aucDefault": auc(DEFAULT_WEIGHTS), "aucProposed": auc(proposed)}


def main():
    data = load()
    labelled = data[data["source"].isin(["synthetic", "real"])]
    seed = data[data["source"] == "seed"]
    real_count = int((data["source"] == "real").sum())

    by_time, curves, _, y_test = evaluate(*split_by_time(labelled))
    by_person, _, _, _ = evaluate(*split_by_person(labelled))

    # The model that is served: fitted on everything but the last 15%, calibrated on those.
    # The seeded rows go into the fit (their outcomes are random, so they only add noise).
    fit_rows = pd.concat([labelled.iloc[: int(len(labelled) * 0.85)], seed])
    cal_rows = labelled.iloc[int(len(labelled) * 0.85) :]
    final = calibrated(boosted().fit(fit_rows[FEATURES], fit_rows["success"]), cal_rows[FEATURES], cal_rows["success"])

    trained_at = datetime.now(timezone.utc)
    version = f"pass-success-{trained_at:%Y%m%d}-{'real' if real_count else 'synthetic'}"
    MODELS.mkdir(exist_ok=True)
    meta = {
        "modelVersion": version,
        "trainedAt": trained_at.isoformat(),
        "features": FEATURES,
        "rows": {"synthetic": int((data["source"] == "synthetic").sum()), "seed": int(len(seed)), "real": real_count},
        "realLogCount": real_count,  # the seeded logs are random, so they do not count as real
        "experimental": real_count < EXPERIMENTAL_BELOW,
        "metrics": {"byTime": by_time, "byPerson": by_person},
    }
    joblib.dump({"model": final, **meta}, MODELS / "pass-success.joblib")
    weights = recommend_weights(*split_by_time(labelled)[0::2])
    meta["weights"] = weights
    (MODELS / "metrics.json").write_text(json.dumps(meta, indent=1, default=float))

    plt.figure(figsize=(5.5, 5))
    plt.plot([0, 1], [0, 1], "k:", label="Perfect calibration")
    for name, p in curves.items():
        true, predicted = calibration_curve(y_test, p, n_bins=10, strategy="quantile")
        plt.plot(predicted, true, marker="o", label=name)
    plt.xlabel("Predicted chance of seeing the pass")
    plt.ylabel("Share of passes really seen")
    plt.title("Reliability, time split (synthetic data)")
    plt.legend(loc="upper left", fontsize=8)
    plt.tight_layout()
    plt.savefig(MODELS / "reliability.png", dpi=120)

    write_card(meta)
    write_weights(weights)
    print(json.dumps({k: meta[k] for k in ("modelVersion", "rows", "experimental")}, indent=1))
    print(json.dumps(meta["metrics"], indent=1, default=lambda v: round(float(v), 4)))
    print(json.dumps(weights, indent=1, default=float))


def table(metrics):
    names = {
        "logisticBaseline": "Logistic regression (baseline)",
        "boostedTrees": "Gradient-boosted trees",
        "boostedTreesCalibrated": "Gradient-boosted trees, isotonic calibration (served)",
        "qualityScoreCalibrated": "Existing quality score (A.8), mapped to a probability",
    }
    lines = ["| Model | Brier (lower is better) | Log loss | ROC AUC | Test rows |", "| --- | --- | --- | --- | --- |"]
    for key, name in names.items():
        m = metrics[key]
        lines.append(f"| {name} | {m['brier']:.3f} | {m['logLoss']:.3f} | {m['rocAuc']:.3f} | {m['n']} |")
    return "\n".join(lines)


def write_card(meta):
    rows = meta["rows"]
    (HERE / "MODEL_CARD.md").write_text(f"""# Model card: "Will I see it?" ({meta['modelVersion']})

**What it does.** Estimates the chance that an observer really sees a predicted pass: observed or
partly observed, against clouded out or missed. The screens show it as "Chance you will see it:
72% · AI estimate", never as a measurement.

**Status: {'EXPERIMENTAL' if meta['experimental'] else 'in use'}.** It has learned from {rows['real']} real observation logs.
The figure stays marked experimental until at least {EXPERIMENTAL_BELOW} real logs exist, and is hidden when the service is down.

## Data

| Source | Rows | What it is |
| --- | --- | --- |
| Synthetic | {rows['synthetic']} | The engine run over the seeded objects and the five seeded sites for 21 days, visible passes only, with a cloud cover drawn per pass and the outcome drawn from the rule in `generate-data.mjs` (`syntheticChance`) plus noise. |
| Seeded logs | {rows['seed']} | The 26 log entries of the fixtures. Their outcomes were generated at random. |
| Real logs | {rows['real']} | P3's anonymised export (no user id, site rounded to whole degrees). |

**Read this before quoting any number below.** With no real logs, the model can only learn the
synthetic rule back. The metrics show that the pipeline works (splitting, fitting, calibration,
serving), not that the model predicts what real observers see. Retrain with `--real` once P3's
export has logs in it, and only then compare the model with the quality score in earnest.

## Features

{', '.join(f'`{f}`' for f in meta['features'])}. All computed by `src/engine/pass-features.js`, the same
code for training and serving. Missing values (no magnitude, no cloud forecast) are allowed; the
trees handle them natively.

## Metrics

Time split (fitted on the first 70% of passes, calibrated on the next 15%, tested on the last 15%):

{table(meta['metrics']['byTime'])}

Person split (a quarter of the observers held out entirely):

{table(meta['metrics']['byPerson'])}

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

Trained {meta['trainedAt']}.
""")


def write_weights(w):
    rows = "\n".join(
        f"| {k} | {DEFAULT_WEIGHTS[k]:.2f} | {w['proposed'][k]:.2f} | {w['coefficients'][k]:+.2f} |" for k in DEFAULT_WEIGHTS
    )
    (HERE / "WEIGHTS.md").write_text(f"""# Proposed quality-score weights (P4, plan task 9)

SRS A.13 says the default weights of the quality score are to be tuned from data. A logistic
regression of the outcome on the five score terms gives the coefficients below; the positive ones,
normalised to add up to one, are the proposal. An Admin can apply them on the Platform settings screen.

| Term | Current weight | Proposed | Coefficient |
| --- | --- | --- | --- |
{rows}

Evidence: on the held-out last 15% of passes, the score ranks seen above unseen passes with a
ROC AUC of {w['aucDefault']:.3f} with the current weights and {w['aucProposed']:.3f} with the proposed ones.

**Do not apply these yet.** They come from synthetic outcomes, so they reflect the rule that
generated them, not real observers. Run `train.py` again on real logs and apply the result then.
""")


if __name__ == "__main__":
    main()
