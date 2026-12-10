"""Update platform for mos."""

from __future__ import annotations

from typing import TYPE_CHECKING

from custom_components.mos.const import (
    CONF_ENABLE_COMPOSE,
    CONF_ENABLE_DOCKER,
    DEFAULT_ENABLE_COMPOSE,
    DEFAULT_ENABLE_DOCKER,
    PARALLEL_UPDATES as PARALLEL_UPDATES,
)
from custom_components.mos.entity_utils import async_setup_dynamic_entities

from .compose import build_compose_stack_updates
from .docker import build_docker_container_updates

if TYPE_CHECKING:
    from custom_components.mos.data import MOSConfigEntry
    from homeassistant.core import HomeAssistant
    from homeassistant.helpers.entity_platform import AddEntitiesCallback


async def async_setup_entry(
    hass: HomeAssistant,
    entry: MOSConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up the update platform."""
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
