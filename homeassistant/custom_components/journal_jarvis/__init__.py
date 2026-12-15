"""Journal de Jarvis : signale les phrases qu'Assist n'a pas comprises.

Assist (agent « Home Assistant ») n'émet aucun événement quand une phrase n'est pas reconnue : il écrit seulement
une ligne de débogage dans le logger `homeassistant.components.conversation.default_agent`. Cette intégration
écoute ce logger et émet l'événement `jarvis_incompris` :

    {"type": "phrase", "texte": "<phrase>", "intention": "", "inconnu": ""}
        aucune phrase connue ne correspond (« No intent was matched for '…' ») ;
    {"type": "appareil", "texte": "", "intention": "HassTurnOn", "inconnu": "area=garage"}
        l'action est comprise, mais pas l'appareil ou la pièce (« Recognized intent … but had unmatched ») ;
        la ligne de HA ne contient pas la phrase elle-même.

Les phrases maison (déclencheurs `conversation`) et celles rattrapées par HA ne produisent rien ici.
Les autres lignes de débogage de ce logger ne vont pas dans home-assistant.log ; ses avertissements et erreurs
y vont toujours. Activation (YAML) : `journal_jarvis:` dans packages/assistant_vocal.yaml.
"""

from __future__ import annotations

import logging

from homeassistant.core import HomeAssistant
from homeassistant.helpers.typing import ConfigType

DOMAIN = "journal_jarvis"
EVENT = "jarvis_incompris"
LOGGER_AGENT = "homeassistant.components.conversation.default_agent"

_NO_INTENT = "No intent was matched for '%s'"
_UNMATCHED = "Recognized intent '%s' for template '%s' but had unmatched: %s"


def _inconnus(entites) -> str:
    """« area=garage, name=lampe » à partir des entités non reconnues de hassil."""
    morceaux = []
    for e in entites or []:
        valeur = getattr(e, "text", None)
        if valeur is None:
            valeur = getattr(e, "value", "")
        morceaux.append(f"{getattr(e, 'name', '?')}={valeur}")
    return ", ".join(morceaux)


class _Capture(logging.Handler):
    """Transforme les lignes « phrase non comprise » en événements ; renvoie le reste (≥ WARNING) comme avant."""

    def __init__(self, hass: HomeAssistant, parent: logging.Logger) -> None:
        super().__init__(logging.DEBUG)
        self._hass = hass
        self._parent = parent

    def emit(self, record: logging.LogRecord) -> None:
        try:
            if record.levelno >= logging.WARNING:
                self._parent.handle(record)   # vers home-assistant.log, comme sans cette intégration
                return
            data = None
            if record.msg == _NO_INTENT and record.args:
                data = {"type": "phrase", "texte": str(record.args[0]), "intention": "", "inconnu": ""}
            elif record.msg == _UNMATCHED and record.args and len(record.args) >= 3:
                data = {"type": "appareil", "texte": "", "intention": str(record.args[0]),
                        "inconnu": _inconnus(record.args[2])}
            if data:
                self._hass.loop.call_soon_threadsafe(self._hass.bus.async_fire, EVENT, data)
        except Exception:  # noqa: BLE001 - un journal ne doit jamais casser Assist
            self.handleError(record)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    agent = logging.getLogger(LOGGER_AGENT)
    if any(isinstance(h, _Capture) for h in agent.handlers):
        return True
    agent.setLevel(logging.DEBUG)
    agent.propagate = False   # seuls les avertissements et erreurs remontent, via _Capture
    agent.addHandler(_Capture(hass, logging.getLogger("homeassistant.components.conversation")))
    return True
