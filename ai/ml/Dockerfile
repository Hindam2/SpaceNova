# The "Will I see it?" service. Build after training, so models/pass-success.joblib exists:
#   docker build -t spacenova-ml ai/ml && docker run -p 8000:8000 spacenova-ml
FROM python:3.13-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app.py .
COPY models/pass-success.joblib models/pass-success.joblib
EXPOSE 8000
USER nobody
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
