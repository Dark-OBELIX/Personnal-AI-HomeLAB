# Service Jarvis : dialogue avec Claude (Opus, Haiku) et apprentissage des phrases d'Assist
FROM python:3.13-slim

RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY jarvis.py .

RUN useradd --system --uid 1000 --create-home app && mkdir -p /data /atelier && chown app /data /atelier
USER app
# /depot appartient à root sur l'hôte : Git refuse sinon de le lire (« dubious ownership »)
RUN git config --global safe.directory '*' && git config --global user.name Jarvis \
    && git config --global user.email jarvis@serveurhome

ENV PYTHONUNBUFFERED=1
EXPOSE 8100
CMD ["python", "jarvis.py"]
