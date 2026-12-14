# Outils Arduino (arduino-cli + cœur AVR) dans un conteneur : rien à installer sur le laptop.
# Versions figées = celles qui ont compilé le sketch la première fois (~/Data_transfer/yeelight_remote).
FROM debian:13-slim

ARG ARDUINO_CLI_VERSION=1.6.0
ARG AVR_CORE_VERSION=1.8.8

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && curl -fsSL "https://github.com/arduino/arduino-cli/releases/download/v${ARDUINO_CLI_VERSION}/arduino-cli_${ARDUINO_CLI_VERSION}_Linux_64bit.tar.gz" \
    | tar -xz -C /usr/local/bin arduino-cli \
 && arduino-cli core update-index \
 && arduino-cli core install "arduino:avr@${AVR_CORE_VERSION}" \
 && apt-get purge -y curl && apt-get autoremove -y && rm -rf /var/lib/apt/lists/*

WORKDIR /sketch
ENTRYPOINT ["arduino-cli"]
CMD ["version"]
