#!/usr/bin/env bash
# Compile / téléverse / surveille le sketch de la télécommande Yeelight, avec arduino-cli dans Docker.
#   ./arduino.sh compile             compile seulement (vérifie le code)
#   ./arduino.sh upload  [PORT]      compile et téléverse sur l'Uno (port détecté si absent)
#   ./arduino.sh monitor [PORT]      moniteur série 115200 bauds (Ctrl+C pour quitter)
#   ./arduino.sh image               (re)construit l'image Docker
# Fonctionne sur le laptop comme sur le serveur (Docker requis, utilisateur dans le groupe docker).
set -euo pipefail

ICI="$(cd "$(dirname "$0")" && pwd)"
IMAGE="arduino-cli-avr:1.6.0-1.8.8"
FQBN="arduino:avr:uno"
SKETCH="/sketch/yeelight_remote"          # le dossier doit porter le nom du .ino

image() { docker build -t "$IMAGE" "$ICI/docker"; }
docker image inspect "$IMAGE" >/dev/null 2>&1 || image

trouver_port() {
  local p="${1:-}"
  [[ -n $p ]] || p=$(ls /dev/serial/by-id/*rduino* 2>/dev/null | head -1)
  [[ -n $p ]] || p=$(ls /dev/ttyACM* /dev/ttyUSB* 2>/dev/null | head -1)
  [[ -n $p ]] || { echo "!! Aucun Arduino détecté (câble USB branché ?)" >&2; exit 1; }
  readlink -f "$p"
}

case "${1:-compile}" in
  image)
    image ;;
  compile)
    docker run --rm -v "$ICI":"$SKETCH":ro "$IMAGE" compile --fqbn "$FQBN" --build-path /tmp/build "$SKETCH" ;;
  upload)
    P=$(trouver_port "${2:-}"); echo ">> Téléversement sur $P"
    docker run --rm --device "$P" -v "$ICI":"$SKETCH":ro --entrypoint sh "$IMAGE" -c \
      "arduino-cli compile --fqbn $FQBN --build-path /tmp/build $SKETCH && arduino-cli upload -p $P --fqbn $FQBN --input-dir /tmp/build $SKETCH"
    echo ">> Fait. Test : $0 monitor" ;;
  monitor)
    P=$(trouver_port "${2:-}"); echo ">> Moniteur sur $P (Ctrl+C pour quitter ; commandes : p, +3, -3, t+3, h)"
    docker run --rm -it --device "$P" "$IMAGE" monitor -p "$P" -c baudrate=115200 ;;
  *)
    sed -n '2,8p' "$0"; exit 1 ;;
esac
