# Barre lumineuse du bureau : Arduino (USB, télécommande Yeelight) → MQTT → Home Assistant
FROM python:3.13-slim

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY barre_bureau.py .

# groupe dialout (gid 20, comme sur l'hôte Debian) : accès au port série de l'Arduino
RUN useradd --system --uid 1000 --groups dialout app && mkdir /data && chown app /data
USER app

ENV PYTHONUNBUFFERED=1
CMD ["python", "barre_bureau.py"]
