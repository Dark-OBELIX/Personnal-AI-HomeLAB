"""Bouton « Bloqueur de pub » (Favoris de la Vue d'ensemble).

Entité « verrou » parce que c'est le seul type dont la tuile de la Vue d'ensemble passe du vert
(verrouillé) à l'orange (déverrouillage) ; ses états sont traduits « Actif » / « Suspendu »
(translations/fr.json), ce qu'une entité template ne permet pas.

    Actif (vert)      : switch.bureau_adguard_home_protection allumé
    Suspendu (orange) : protection coupée (script.adguard_pause_5_min, packages/adguard.yaml)

Déclaré dans packages/adguard.yaml :  lock: - platform: bloqueur_pub
"""

from homeassistant.components.lock import LockEntity, LockState
from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.helpers.event import async_track_state_change_event

PROTECTION = "switch.bureau_adguard_home_protection"
PAUSE = "script.adguard_pause_5_min"


async def async_setup_platform(hass: HomeAssistant, config, async_add_entities, discovery_info=None):
    async_add_entities([BloqueurDePub()])


class BloqueurDePub(LockEntity):
    _attr_name = "Bloqueur de pub"
    _attr_unique_id = "bloqueur_de_pub"
    _attr_translation_key = "bloqueur"
    _attr_should_poll = False

    def _actif(self) -> bool:
        etat = self.hass.states.get(PROTECTION)
        return etat is None or etat.state != "off"

    @property
    def is_locked(self) -> bool:
        return self._actif()

    @property
    def is_unlocking(self) -> bool:   # « Suspendu », en orange
        return not self._actif()

    @property
    def icon(self) -> str:
        return "mdi:shield-check" if self._actif() else "mdi:shield-off-outline"

    async def async_added_to_hass(self) -> None:
        @callback
        def _maj(event: Event) -> None:
            self.async_write_ha_state()

        self.async_on_remove(async_track_state_change_event(self.hass, [PROTECTION], _maj))

    async def async_unlock(self, **kwargs) -> None:   # suspendre 5 min
        await self.hass.services.async_call("script", "turn_on", {"entity_id": PAUSE})

    async def async_lock(self, **kwargs) -> None:     # réactiver tout de suite
        await self.hass.services.async_call("script", "turn_off", {"entity_id": PAUSE}, blocking=True)
        await self.hass.services.async_call("switch", "turn_on", {"entity_id": PROTECTION}, blocking=True)
