# Service Météo : pluie dans l heure, AROME, radar → page Météo de Home Assistant
FROM python:3.13-slim

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY meteo.py .

RUN useradd --system --uid 1000 app
USER app

ENV PYTHONUNBUFFERED=1
CMD ["python", "meteo.py"]
