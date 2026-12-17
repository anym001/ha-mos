"""Update platform for mos."""

from typing import TYPE_CHECKING

from custom_components.mos.const import (
    CONF_ENABLE_COMPOSE,
    CONF_ENABLE_DOCKER,
    CONF_ENABLE_UPDATE_ENTITIES,
    DEFAULT_ENABLE_COMPOSE,
    DEFAULT_ENABLE_DOCKER,
    DEFAULT_ENABLE_UPDATE_ENTITIES,
    LOGGER,
)
from custom_components.mos.entity_utils import async_setup_dynamic_entities
from homeassistant.components.update import DOMAIN as UPDATE_DOMAIN
from homeassistant.core import callback
from homeassistant.helpers import entity_registry as er

from .compose import build_compose_stack_updates
from .docker import build_docker_container_updates

if TYPE_CHECKING:
    from custom_components.mos.data import MOSConfigEntry
    from homeassistant.core import HomeAssistant
    from homeassistant.helpers.entity_platform import AddEntitiesCallback

PARALLEL_UPDATES = 1


async def async_setup_entry(
    hass: HomeAssistant,
    entry: MOSConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up the update platform."""
    if not entry.options.get(CONF_ENABLE_UPDATE_ENTITIES, DEFAULT_ENABLE_UPDATE_ENTITIES):
        _async_remove_update_entities(hass, entry.entry_id)
        return
    if entry.options.get(CONF_ENABLE_DOCKER, DEFAULT_ENABLE_DOCKER):
        async_setup_dynamic_entities(
            hass,
            entry,
            async_add_entities,
            data_key="docker_containers",
            id_fn=lambda container: container["name"],
            entity_factory=build_docker_container_updates,
            device_identifiers_fn=lambda name: (entry.domain, f"{entry.entry_id}_docker_{name}"),
        )
    if entry.options.get(CONF_ENABLE_COMPOSE, DEFAULT_ENABLE_COMPOSE):
        async_setup_dynamic_entities(
            hass,
            entry,
            async_add_entities,
            data_key="compose_stacks",
            id_fn=lambda stack: stack["name"],
            entity_factory=build_compose_stack_updates,
            device_identifiers_fn=lambda name: (entry.domain, f"{entry.entry_id}_compose_{name}"),
        )


@callback
def _async_remove_update_entities(hass: HomeAssistant, entry_id: str) -> None:
    """Delete this entry's update entities, which the registry would otherwise keep as unavailable."""
    registry = er.async_get(hass)
    for entity in er.async_entries_for_config_entry(registry, entry_id):
        if entity.domain == UPDATE_DOMAIN:
            LOGGER.debug("Removing update entity %s, as update entities are switched off", entity.entity_id)
            registry.async_remove(entity.entity_id)
