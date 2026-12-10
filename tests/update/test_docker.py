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
    """A container with a pending update reports it, with the image tag pair."""
    pushbits = hass.states.get("update.sirius_docker_pushbits_update")
    assert pushbits.state == "on"
    assert pushbits.attributes["installed_version"] == "1.20.2"
    assert pushbits.attributes["latest_version"] == "Update available"

    nginx = hass.states.get("update.sirius_docker_nginx_update")
    assert nginx.state == "off"
    assert nginx.attributes["installed_version"] == nginx.attributes["latest_version"]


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
