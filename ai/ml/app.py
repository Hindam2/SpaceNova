"""
The "Will I see it?" service (P4, plan task 10).

    pip install -r ai/ml/requirements.txt
    cd ai/ml && uvicorn app:app --port 8000

POST /v1/pass-success   { "features": [...names], "rows": [[...], ...] }
                    ->  { "modelVersion", "probabilities": [...], "experimental", "realLogCount" }
GET  /v1/health

Only the SpaceNova server calls it (POST /api/ai/pass-success). It keeps no data.
"""

from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

MODEL_FILE = Path(__file__).parent / "models" / "pass-success.joblib"
bundle = joblib.load(MODEL_FILE)
FEATURES = bundle["features"]

app = FastAPI(title="SpaceNova pass-success model", version=bundle["modelVersion"])


class Batch(BaseModel):
    features: list[str]
    rows: list[list[float | None]] = Field(max_length=500)


@app.get("/v1/health")
def health():
    return {"status": "ok", "modelVersion": bundle["modelVersion"], "features": FEATURES}


@app.post("/v1/pass-success")
def pass_success(batch: Batch):
    if batch.features != FEATURES:
        raise HTTPException(422, f"Expected the features {FEATURES} in this order.")
    if any(len(row) != len(FEATURES) for row in batch.rows):
        raise HTTPException(422, "Every row needs one value per feature.")
    if not batch.rows:
        return {"modelVersion": bundle["modelVersion"], "probabilities": [], "experimental": bundle["experimental"], "realLogCount": bundle["realLogCount"]}

    X = np.array([[np.nan if v is None else v for v in row] for row in batch.rows], dtype=float)
    # scikit-learn wants the column names it was fitted with.
    probabilities = bundle["model"].predict_proba(pd.DataFrame(X, columns=FEATURES))[:, 1]
    return {
        "modelVersion": bundle["modelVersion"],
        "probabilities": [round(float(p), 4) for p in probabilities],
        "experimental": bundle["experimental"],
        "realLogCount": bundle["realLogCount"],
    }
