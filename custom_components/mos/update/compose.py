"""Compose stack update entities for mos, sourced from ``/docker/mos/compose/stacks``.

Stacks are a dynamic list, so entities are added and removed via
``async_setup_dynamic_entities`` (see sensor/compose.py for the matching state
and counter sensors, on the same per-stack device).

MOS reports no installed/latest version pair for a stack - it tracks images per
container and a stack has several - so the update entity follows the same
convention as ha-unraid's: while an update is pending, ``latest_version`` reads
"Update available" and ``installed_version`` reads "unknown" (Home Assistant
derives an update entity's state by comparing the two, so ``installed_version``
must be a string for the entity to ever report on). The install button drives
MOS's ``POST /docker/mos/compose/stacks/{name}/upgrade`` endpoint.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, Final

from custom_components.mos.api import MOSApiClientError
from custom_components.mos.const import LOGGER, MOSDeviceKind
from custom_components.mos.entity import MOSEntity
from homeassistant.components.update import UpdateEntity, UpdateEntityDescription, UpdateEntityFeature
from homeassistant.exceptions import HomeAssistantError

if TYPE_CHECKING:
    from custom_components.mos.coordinator import MOSDataUpdateCoordinator

# MOS reports only a boolean for a stack, never a version pair (see the module
# docstring). Home Assistant surfaces an update entity when ``update_available``
# is True; the marker string gives the Updates page something to show as the
# "latest" version, mirroring ha-unraid's convention.
_VERSION_UPDATE_AVAILABLE: Final = "Update available"

# Home Assistant derives an update entity's state by comparing the two version
# strings, so ``installed_version`` must be a string for the entity to ever
# report on. A stack has no single version - "unknown" is the honest value.
_INSTALLED_VERSION_UNKNOWN: Final = "unknown"


def _find_stack(coordinator: MOSDataUpdateCoordinator, name: str) -> dict[str, Any] | None:
    """Look up the current payload for a Compose stack by name."""
    stacks: list[dict[str, Any]] = coordinator.data.get("compose_stacks") or []
    return next((stack for stack in stacks if stack.get("name") == name), None)


ENTITY_DESCRIPTION = UpdateEntityDescription(
    key="update",
    translation_key="compose_update",
    # The update domain defaults to CONFIG, but this integration keeps every
    # non-diagnostic entity uncategorized (see tests/test_entity_categories.py).
    # The Updates page lists update entities regardless of category.
    entity_category=None,
)


class MOSComposeStackUpdateEntity(UpdateEntity, MOSEntity):
    """Update entity for a whole Compose stack on the MOS server."""

    entity_description: UpdateEntityDescription

    _attr_supported_features = UpdateEntityFeature.INSTALL

    def __init__(
        self,
        coordinator: MOSDataUpdateCoordinator,
        name: str,
        entry_id: str,
    ) -> None:
        """Initialize the Compose stack update entity."""
        self._stack_name = name
        super().__init__(
            coordinator,
            ENTITY_DESCRIPTION,
            unique_id=f"{entry_id}_compose_{name}_{ENTITY_DESCRIPTION.key}",
            container_device=(f"compose_{name}", f"Compose {name}"),
            device_kind=MOSDeviceKind.COMPOSE,
        )
        # The Updates page shows the title, not the entity name - the bare
        # stack name reads like the app entries around it (see ha-unraid,
        # which does the same).
        self._attr_title = name

    @property
    def installed_version(self) -> str | None:
        """Return "unknown": MOS reports no single installed version for a stack."""
        if not self.coordinator.last_update_success:
            return None
        stack = _find_stack(self.coordinator, self._stack_name)
        if stack is None:
            return None
        return _INSTALLED_VERSION_UNKNOWN

    @property
    def latest_version(self) -> str | None:
        """Return the update marker while an update is pending, else the installed marker."""
        if not self.coordinator.last_update_success:
            return None
        stack = _find_stack(self.coordinator, self._stack_name)
        if stack is None:
            return None
        update_available = stack.get("update_available")
        if update_available is True:
            return _VERSION_UPDATE_AVAILABLE
        if update_available is False:
            return self.installed_version
        return None

    @property
    def entity_picture(self) -> str | None:
        """Return the stack's icon URL, so the Updates page shows it."""
        if not self.coordinator.last_update_success:
            return None
        stack = _find_stack(self.coordinator, self._stack_name)
        if stack is None:
            return None
        return self._proxied_picture(stack.get("icon_url"))

    async def async_install(self, version: str | None, backup: bool, **kwargs: Any) -> None:
        """Upgrade the stack to its latest images on the MOS server."""
        try:
            await self.coordinator.async_update_compose_stack(self._stack_name)
        except MOSApiClientError as exception:
            LOGGER.warning("Failed to update Compose stack %s: %s", self._stack_name, exception)
            raise HomeAssistantError(
                translation_domain="mos",
                translation_key="compose_update_failed",
                translation_placeholders={"name": self._stack_name},
            ) from exception


def build_compose_stack_updates(
    coordinator: MOSDataUpdateCoordinator,
    name: str,
) -> list[MOSComposeStackUpdateEntity]:
    """Build the update entity for a single Compose stack (entity_factory for the dynamic helper)."""
    entry_id = coordinator.config_entry.entry_id
    return [MOSComposeStackUpdateEntity(coordinator, name, entry_id)]
