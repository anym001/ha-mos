"""Tests for the update platform's option that switches update entities off."""

from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.mos.const import CONF_ENABLE_UPDATE_ENTITIES
from homeassistant.components.update import DOMAIN as UPDATE_DOMAIN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er


def _update_entity_ids(hass: HomeAssistant, entry: MockConfigEntry) -> list[str]:
    """Return the entity ids of this entry's registered update entities."""
    registry = er.async_get(hass)
    return [
        entity.entity_id
        for entity in er.async_entries_for_config_entry(registry, entry.entry_id)
        if entity.domain == UPDATE_DOMAIN
    ]


async def test_switching_update_entities_off_removes_them(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """Turning the option off drops every update entity, not just its state, and keeps the update sensors."""
    assert "update.sirius_docker_pushbits_update" in _update_entity_ids(hass, setup_integration)
    assert "update.sirius_compose_hatest_update" in _update_entity_ids(hass, setup_integration)

    hass.config_entries.async_update_entry(setup_integration, options={CONF_ENABLE_UPDATE_ENTITIES: False})
    await hass.async_block_till_done()

    assert _update_entity_ids(hass, setup_integration) == []
    assert hass.states.get("update.sirius_docker_pushbits_update") is None
    assert hass.states.get("binary_sensor.sirius_docker_pushbits_update_available").state == "on"


async def test_switching_update_entities_back_on_restores_them(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """Turning the option on again creates the update entities anew."""
    hass.config_entries.async_update_entry(setup_integration, options={CONF_ENABLE_UPDATE_ENTITIES: False})
    await hass.async_block_till_done()
    hass.config_entries.async_update_entry(setup_integration, options={CONF_ENABLE_UPDATE_ENTITIES: True})
    await hass.async_block_till_done()

    assert hass.states.get("update.sirius_docker_pushbits_update").state == "on"
