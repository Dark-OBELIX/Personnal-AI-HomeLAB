# Service Pépito : enregistrements audio → MP3
FROM python:3.13-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY pepito.py .

RUN useradd --system --uid 1000 app && mkdir -p /data/enregistrements && chown -R app /data
USER app

ENV PYTHONUNBUFFERED=1
EXPOSE 8096
CMD ["python", "pepito.py"]
