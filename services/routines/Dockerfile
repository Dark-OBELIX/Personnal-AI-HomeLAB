# Service Routines : suivi mensuel des routines par utilisateur (SQLite)
FROM python:3.13-slim

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY routines.py .

RUN useradd --system --uid 1000 app && mkdir -p /data && chown app /data
USER app

ENV PYTHONUNBUFFERED=1
EXPOSE 8098
CMD ["python", "routines.py"]
