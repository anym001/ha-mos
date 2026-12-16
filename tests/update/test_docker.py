"""Tests for the dynamic per-container Docker update entity (MOS ``/docker/mos/upgrade``)."""

from typing import Any
from unittest.mock import AsyncMock

import pytest
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.mos.api import MOSApiClientCommunicationError
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er


async def test_docker_update_reflects_versions(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """A container with a pending update reports the real remote tag, not a marker."""
    pushbits = hass.states.get("update.sirius_docker_pushbits_update")
    assert pushbits.state == "on"
    assert pushbits.attributes["installed_version"] == "1.20.2"
    assert pushbits.attributes["latest_version"] == "1.21.0"

    nginx = hass.states.get("update.sirius_docker_nginx_update")
    assert nginx.state == "off"
    assert nginx.attributes["installed_version"] == nginx.attributes["latest_version"]


async def test_docker_update_with_identical_tags_uses_marker(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """A floating tag such as ``latest`` on both sides still reports the pending update."""
    coordinator = setup_integration.runtime_data.coordinator
    for container in coordinator.data["docker_containers"]:
        if container["name"] == "PushBits":
            container["local"] = "latest"
            container["remote"] = "latest"
    coordinator.async_set_updated_data(coordinator.data)
    await hass.async_block_till_done()

    pushbits = hass.states.get("update.sirius_docker_pushbits_update")
    assert pushbits.state == "on"
    assert pushbits.attributes["installed_version"] == "latest"
    assert pushbits.attributes["latest_version"] == "Update available"


def _set_container(setup_integration: MockConfigEntry, name: str, **fields: Any) -> None:
    """Overwrite fields of one container in the coordinator data and push it to the entities."""
    coordinator = setup_integration.runtime_data.coordinator
    for container in coordinator.data["docker_containers"]:
        if container["name"] == name:
            container.update(fields)
    coordinator.async_set_updated_data(coordinator.data)


async def test_docker_update_shows_digests_in_short_form(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """A digest-only image reads as Docker's 12-character short ID, not the full sha256 string."""
    nginx = hass.states.get("update.sirius_docker_nginx_update")
    assert nginx.attributes["installed_version"] == "1c2eac2224f8"
    assert nginx.attributes["latest_version"] == "1c2eac2224f8"

    _set_container(
        setup_integration,
        "nginx",
        remote="sha256:17de8d0ac6a6bcfd5ef9aca43d6c0aa2fd031a07d6ee9b8a3b7c6c646efe35bf",
        update_available=True,
    )

    nginx = hass.states.get("update.sirius_docker_nginx_update")
    assert nginx.state == "on"
    assert nginx.attributes["latest_version"] == "17de8d0ac6a6"


async def test_docker_update_without_local_image_shows_its_tag(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """With no local image reported, the tag the container was created from stands in for "unknown"."""
    _set_container(
        setup_integration,
        "PushBits",
        repo="gtstef/filebrowser:stable",
        local="",
        remote="sha256:17de8d0ac6a6bcfd5ef9aca43d6c0aa2fd031a07d6ee9b8a3b7c6c646efe35bf",
    )

    pushbits = hass.states.get("update.sirius_docker_pushbits_update")
    assert pushbits.state == "on"
    assert pushbits.attributes["installed_version"] == "stable"
    assert pushbits.attributes["latest_version"] == "17de8d0ac6a6"


@pytest.mark.parametrize(
    ("repo", "expected"),
    [
        ("ghcr.io/pushbits/server", "latest"),
        ("registry.local:5000/team/app", "latest"),
        ("registry.local:5000/team/app:2.1", "2.1"),
        ("library/nginx@sha256:1c2eac2224f82d2d8b6a7e8af30f1650ed9f06ddf81fe40bbf841fa794295c15", "unknown"),
        (None, "unknown"),
    ],
)
async def test_docker_installed_version_fallback(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
    repo: str | None,
    expected: str,
) -> None:
    """Without a local image the image reference's tag is used, and "unknown" only when it names none."""
    _set_container(setup_integration, "PushBits", repo=repo, local="")

    pushbits = hass.states.get("update.sirius_docker_pushbits_update")
    assert pushbits.attributes["installed_version"] == expected


async def test_docker_update_with_numeric_short_digest_still_reports_on(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """MOS's flag decides, not a version comparison that reads an all-digit digest as a lower number."""
    _set_container(
        setup_integration,
        "nginx",
        local="sha256:923456789012aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        remote="sha256:123456789012bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        update_available=True,
    )

    nginx = hass.states.get("update.sirius_docker_nginx_update")
    assert nginx.attributes["latest_version"] == "123456789012"
    assert nginx.state == "on"


@pytest.mark.parametrize(
    ("source", "expected"),
    [
        ("https://github.com/pushbits/server", "https://github.com/pushbits/server/releases"),
        ("https://github.com/pushbits/server.git", "https://github.com/pushbits/server/releases"),
        ("https://gitlab.com/group/project", "https://gitlab.com/group/project"),
        ("javascript:alert(1)", None),
        (None, None),
    ],
)
async def test_docker_update_release_url_from_image_source(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
    source: str | None,
    expected: str | None,
) -> None:
    """The image's source label links to its releases, and nothing but http(s) is ever linked."""
    _set_container(setup_integration, "PushBits", labels={"org.opencontainers.image.source": source})

    pushbits = hass.states.get("update.sirius_docker_pushbits_update")
    assert pushbits.attributes["release_url"] == expected


async def test_docker_update_is_not_diagnostic(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """The update entity is a regular (non-diagnostic) entity, so it shows in the Updates page."""
    registry = er.async_get(hass)
    assert registry.async_get("update.sirius_docker_pushbits_update").entity_category is None


async def test_install_updates_the_container_via_mos_endpoint(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
    mock_client: AsyncMock,
) -> None:
    """Installing the update calls MOS's own upgrade endpoint for that container."""
    await hass.services.async_call(
        "update",
        "install",
        {"entity_id": "update.sirius_docker_pushbits_update"},
        blocking=True,
    )

    mock_client.async_update_docker_container.assert_called_once_with("PushBits")


async def test_install_failure_raises_home_assistant_error(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
    mock_client: AsyncMock,
) -> None:
    """A failed upgrade call surfaces as a HomeAssistantError, not a silent no-op."""
    mock_client.async_update_docker_container.side_effect = MOSApiClientCommunicationError("timeout")

    with pytest.raises(HomeAssistantError):
        await hass.services.async_call(
            "update",
            "install",
            {"entity_id": "update.sirius_docker_pushbits_update"},
            blocking=True,
        )


async def test_install_blocked_for_readonly_token(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
    mock_client: AsyncMock,
) -> None:
    """A readonly token blocks the upgrade with a clear error, not a raw API failure."""
    setup_integration.runtime_data.coordinator.token_permissions = {"id": "1", "permissions": {"mode": "readonly"}}

    with pytest.raises(HomeAssistantError):
        await hass.services.async_call(
            "update",
            "install",
            {"entity_id": "update.sirius_docker_pushbits_update"},
            blocking=True,
        )

    mock_client.async_update_docker_container.assert_not_called()
