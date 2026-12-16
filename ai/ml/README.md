# "Will I see it?" (P4, AI 1)

A small model that estimates the chance an observer really sees a predicted pass. The pass
screens show it as "Chance you will see it: 72 % · AI estimate", and hide it when the service is
down. Read `MODEL_CARD.md` before quoting any number: until real observation logs exist the
model has learned from synthetic data only and is marked **experimental**.

| File | What it is |
| --- | --- |
| `generate-data.mjs` | Builds `data/training.csv`: the engine over the seeded objects and sites for 21 days, an outcome per pass from a stated rule plus noise, and the 26 seeded logs. `--real <file>` adds P3's anonymised export. |
| `train.py` | Fits gradient-boosted trees with isotonic calibration and a logistic baseline, splits by time and by observer, and writes `models/` (model, `metrics.json`, `reliability.png`), `MODEL_CARD.md` and `WEIGHTS.md`. |
| `app.py` | The FastAPI service: `POST /v1/pass-success`, `GET /health`. |
| `test_app.py` | Service tests, including 100 passes answered in under 200 ms. |
| `Dockerfile` | The service image. |

## Run it

```
node ai/ml/generate-data.mjs
pip install -r ai/ml/requirements.txt -r ai/ml/requirements-dev.txt
python ai/ml/train.py
uvicorn app:app --app-dir ai/ml --port 8000
python -m pytest ai/ml
```

The API server calls it through `ML_URL` (`http://localhost:8000` in `.env.example`) from
`POST /api/ai/pass-success`, with a 2 second timeout. The features come from
`src/engine/pass-features.js`, so training and serving compute them with the same code.

## Retraining with real logs

Real data is the observation log people keep on the Observation log screen. An Admin downloads it,
anonymised, from `GET /api/admin/observations/export` (P3; the download is recorded in the audit
log). Then:

```
node ai/ml/generate-data.mjs --real observations-anonymised.csv
python ai/ml/train.py
```

`real-log.mjs` maps the export's columns to the training columns. Only what was known before the
pass is used (predicted elevation, estimated magnitude, cloud cover, element-set age); what the
observer reported afterwards would give the answer away. Each rounded site stands in for an
observer, so the observer split keeps a site's entries together.
The figure stays experimental below 300 real logs. `WEIGHTS.md` proposes quality-score weights
fitted from the data; they are marked "do not apply" until they are fitted on real logs.
