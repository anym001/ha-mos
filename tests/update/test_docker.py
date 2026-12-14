"""Tests for the dynamic per-container Docker update entity (MOS ``/docker/mos/upgrade``)."""

from __future__ import annotations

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


async def test_docker_update_uses_marker_when_remote_is_a_digest(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """A pending update whose remote is a sha256 digest falls back to the marker."""
    coordinator = setup_integration.runtime_data.coordinator
    for container in coordinator.data["docker_containers"]:
        if container["name"] == "PushBits":
            container["remote"] = "sha256:1c2eac2224f82d2d8b6a7e8af30f1650ed9f06ddf81fe40bbf841fa794295c15"
    coordinator.async_set_updated_data(coordinator.data)

    pushbits = hass.states.get("update.sirius_docker_pushbits_update")
    assert pushbits.state == "on"
    assert pushbits.attributes["latest_version"] == "Update available"


async def test_docker_installed_version_falls_back_to_unknown(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """A container with no local tag reports "unknown", never a made-up tag."""
    coordinator = setup_integration.runtime_data.coordinator
    for container in coordinator.data["docker_containers"]:
        if container["name"] == "PushBits":
            container["local"] = ""
    coordinator.async_set_updated_data(coordinator.data)

    pushbits = hass.states.get("update.sirius_docker_pushbits_update")
    assert pushbits.attributes["installed_version"] == "unknown"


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
