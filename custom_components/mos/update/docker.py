"""Docker container update entities for mos, sourced from ``/docker/mos/containers``.

Containers are a dynamic list, so entities are added and removed via
``async_setup_dynamic_entities`` (see sensor/docker.py for the matching version
sensors, on the same per-container device). The install button drives MOS's
``POST /docker/mos/upgrade`` endpoint.

Home Assistant derives an update entity's state by comparing
``installed_version`` against ``latest_version`` - there is no
``update_available`` property to set. How MOS's flag is mapped onto that pair
is documented in docs/development/DECISIONS.md (search for "update entities").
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

# Home Assistant surfaces an update entity when ``latest_version`` differs
# from ``installed_version``; the marker string guarantees that difference
# while an update is pending (see the DECISIONS entry for the full mapping).
_VERSION_UPDATE_AVAILABLE: Final = "Update available"

# Fallback when MOS reports no ``local`` tag: the state derivation needs a
# string to compare, and "unknown" is the honest value (same as for stacks).
_INSTALLED_VERSION_UNKNOWN: Final = "unknown"


def _is_real_tag(tag: str | None) -> bool:
    """Return whether a tag is a real image tag rather than a digest or empty.

    MOS reports ``sha256:`` digests for most images; a digest is not a version
    a user can read, so it never goes on the Updates page.
    """
    return bool(tag) and not tag.startswith("sha256:")


def _find_container(coordinator: MOSDataUpdateCoordinator, name: str) -> dict[str, Any] | None:
    """Look up the current payload for a Docker container by name."""
    containers: list[dict[str, Any]] = coordinator.data.get("docker_containers") or []
    return next((container for container in containers if container.get("name") == name), None)


ENTITY_DESCRIPTION = UpdateEntityDescription(
    key="update",
    translation_key="docker_update",
    # The update domain defaults to CONFIG, but this integration keeps every
    # non-diagnostic entity uncategorized (see tests/test_entity_categories.py).
    # The Updates page lists update entities regardless of category.
    entity_category=None,
)


class MOSDockerContainerUpdateEntity(UpdateEntity, MOSEntity):
    """Update entity for a single Docker container on the MOS server."""

    entity_description: UpdateEntityDescription

    _attr_supported_features = UpdateEntityFeature.INSTALL

    def __init__(
        self,
        coordinator: MOSDataUpdateCoordinator,
        name: str,
        entry_id: str,
    ) -> None:
        """Initialize the Docker container update entity."""
        self._container_name = name
        super().__init__(
            coordinator,
            ENTITY_DESCRIPTION,
            unique_id=f"{entry_id}_docker_{name}_{ENTITY_DESCRIPTION.key}",
            container_device=(f"docker_{name}", f"Docker {name}"),
            device_kind=MOSDeviceKind.DOCKER,
        )
        # The Updates page shows the title, not the entity name - the bare
        # container name reads like the app entries around it (see ha-unraid,
        # which does the same).
        self._attr_title = name

    @property
    def installed_version(self) -> str | None:
        """Return the currently installed image tag."""
        if not self.coordinator.last_update_success:
            return None
        container = _find_container(self.coordinator, self._container_name)
        if container is None:
            return None
        return container.get("local") or _INSTALLED_VERSION_UNKNOWN

    @property
    def latest_version(self) -> str | None:
        """Return the pending version: the remote tag when it is real and differs from the local one, else the marker."""
        if not self.coordinator.last_update_success:
            return None
        container = _find_container(self.coordinator, self._container_name)
        if container is None:
            return None
        update_available = container.get("update_available")
        if update_available is True:
            remote = container.get("remote")
            if _is_real_tag(remote) and remote != container.get("local"):
                return remote
            return _VERSION_UPDATE_AVAILABLE
        if update_available is False:
            return self.installed_version
        return None

    @property
    def entity_picture(self) -> str | None:
        """Return the container's icon URL, so the Updates page shows it."""
        if not self.coordinator.last_update_success:
            return None
        container = _find_container(self.coordinator, self._container_name)
        if container is None:
            return None
        return self._proxied_picture(container.get("icon_url"))

    async def async_install(self, version: str | None, backup: bool, **kwargs: Any) -> None:
        """Upgrade the container to its latest image on the MOS server."""
        try:
            await self.coordinator.async_update_docker_container(self._container_name)
        except MOSApiClientError as exception:
            LOGGER.warning("Failed to update Docker container %s: %s", self._container_name, exception)
            raise HomeAssistantError(
                translation_domain="mos",
                translation_key="docker_update_failed",
                translation_placeholders={"name": self._container_name},
            ) from exception


def build_docker_container_updates(
    coordinator: MOSDataUpdateCoordinator,
    name: str,
) -> list[MOSDockerContainerUpdateEntity]:
    """Build the update entity for a single Docker container (entity_factory for the dynamic helper)."""
    entry_id = coordinator.config_entry.entry_id
    return [MOSDockerContainerUpdateEntity(coordinator, name, entry_id)]
