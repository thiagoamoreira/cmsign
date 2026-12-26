FROM python:3.12-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends libglib2.0-0 build-essential tesseract-ocr tesseract-ocr-por \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
  && apt-get purge -y build-essential \
  && apt-get autoremove -y

ENV INSIGHTFACE_HOME=/models

# The model is downloaded at build time so the service runs without internet access.
RUN python -c "from insightface.app import FaceAnalysis; FaceAnalysis(name='buffalo_s', root='/models', allowed_modules=['detection','recognition'], providers=['CPUExecutionProvider'])"

COPY app.py .

RUN useradd -m face && chown -R face /models
USER face

EXPOSE 3011

HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:3011/health')" || exit 1

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "3011"]
