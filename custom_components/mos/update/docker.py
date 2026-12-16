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

from typing import TYPE_CHECKING, Any, Final
from urllib.parse import urlsplit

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

# Fallback when MOS reports neither a ``local`` image nor a ``repo``: the state
# derivation needs a string to compare, and "unknown" is the honest value.
_INSTALLED_VERSION_UNKNOWN: Final = "unknown"

_DIGEST_PREFIX: Final = "sha256:"
# Docker's own short-ID length, as ``docker images`` prints it.
_SHORT_DIGEST_LENGTH: Final = 12
_DEFAULT_IMAGE_TAG: Final = "latest"
_IMAGE_SOURCE_LABEL: Final = "org.opencontainers.image.source"


def _display_version(value: str | None) -> str | None:
    """Return an image tag as is, and a ``sha256:`` digest in Docker's 12-character short form."""
    if not value:
        return None
    if value.startswith(_DIGEST_PREFIX):
        return value.removeprefix(_DIGEST_PREFIX)[:_SHORT_DIGEST_LENGTH]
    return value


def _image_tag(repo: str | None) -> str | None:
    """Return the tag an image reference such as ``gtstef/filebrowser:stable`` names.

    A reference without a tag means ``latest`` to Docker; one pinned by digest
    (``name@sha256:...``) names no tag at all.
    """
    if not repo or "@" in repo:
        return None
    _, _, last_segment = repo.rpartition("/")
    _, separator, tag = last_segment.partition(":")
    return tag if separator and tag else _DEFAULT_IMAGE_TAG


def _release_url(container: dict[str, Any]) -> str | None:
    """Return a link to the image's source, from its OCI ``image.source`` label.

    The label is written by whoever built the image, so only http(s) URLs are
    passed on: anything else would still become a clickable link in the
    frontend. A GitHub repository links straight to its releases page.
    """
    source = ((container.get("labels") or {}).get(_IMAGE_SOURCE_LABEL) or "").strip()
    parts = urlsplit(source)
    if parts.scheme not in {"http", "https"} or not parts.netloc:
        return None
    path = parts.path.strip("/").removesuffix(".git")
    if parts.netloc == "github.com" and path.count("/") == 1:
        return f"https://github.com/{path}/releases"
    return source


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
        # The Updates page lists the title, not the entity name.
        self._attr_title = name

    def _container(self) -> dict[str, Any] | None:
        """Return this container's payload, or None while there is no current one."""
        if not self.coordinator.last_update_success:
            return None
        return _find_container(self.coordinator, self._container_name)

    @property
    def installed_version(self) -> str | None:
        """Return the installed image: its tag or short digest, else the tag the container was created from."""
        container = self._container()
        if container is None:
            return None
        return (
            _display_version(container.get("local")) or _image_tag(container.get("repo")) or _INSTALLED_VERSION_UNKNOWN
        )

    @property
    def latest_version(self) -> str | None:
        """Return the pending version: the remote tag or short digest when it differs, else the marker."""
        container = self._container()
        if container is None:
            return None
        update_available = container.get("update_available")
        if update_available is True:
            remote = _display_version(container.get("remote"))
            if remote and remote != self.installed_version:
                return remote
            return _VERSION_UPDATE_AVAILABLE
        if update_available is False:
            return self.installed_version
        return None

    @property
    def release_url(self) -> str | None:
        """Return a link to the image's source or releases page, when the image declares one."""
        container = self._container()
        return _release_url(container) if container is not None else None

    def version_is_newer(self, latest_version: str, installed_version: str) -> bool:
        """Return whether MOS reports an update, since tags and digests have no order to compare.

        Home Assistant's default compares the two as version numbers, which
        reads an all-digit short digest as a number and can hide a real update.
        """
        container = self._container()
        return container is not None and container.get("update_available") is True

    @property
    def entity_picture(self) -> str | None:
        """Return the container's icon URL, so the Updates page shows it."""
        container = self._container()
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
