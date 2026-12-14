"""Tests for the dynamic per-stack Compose update entity (MOS ``/docker/mos/compose/stacks/{name}/upgrade``)."""

from __future__ import annotations

from unittest.mock import AsyncMock

import pytest
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.mos.api import MOSApiClientCommunicationError
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er


async def test_compose_update_reflects_flag(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """A stack with no pending update reports off; one without a group reports unknown."""
    hatest = hass.states.get("update.sirius_compose_hatest_update")
    assert hatest.state == "off"
    assert hatest.attributes["installed_version"] == "unknown"
    assert hatest.attributes["latest_version"] == "unknown"

    orphan = hass.states.get("update.sirius_compose_orphan_update")
    assert orphan.state == "unknown"


async def test_compose_update_is_not_diagnostic(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """The update entity is a regular (non-diagnostic) entity, so it shows in the Updates page."""
    registry = er.async_get(hass)
    assert registry.async_get("update.sirius_compose_hatest_update").entity_category is None


async def test_install_updates_the_stack_via_mos_endpoint(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
    mock_client: AsyncMock,
) -> None:
    """Installing the update calls MOS's own compose upgrade endpoint for that stack."""
    # The install service refuses to run when no update is pending, so mark the
    # stack as having one first (the fixture's hatest stack has none).
    coordinator = setup_integration.runtime_data.coordinator
    for stack in coordinator.data["compose_stacks"]:
        if stack["name"] == "hatest":
            stack["update_available"] = True
    coordinator.async_set_updated_data(coordinator.data)

    await hass.services.async_call(
        "update",
        "install",
        {"entity_id": "update.sirius_compose_hatest_update"},
        blocking=True,
    )

    mock_client.async_update_compose_stack.assert_called_once_with("hatest")
    mock_client.async_stop_compose_stack.assert_not_called()


async def test_install_stops_stack_again_when_it_was_stopped(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
    mock_client: AsyncMock,
) -> None:
    """Upgrading a stopped stack stops it again, because MOS redeploys with up -d."""
    coordinator = setup_integration.runtime_data.coordinator
    for stack in coordinator.data["compose_stacks"]:
        if stack["name"] == "orphan":
            stack["update_available"] = True
    coordinator.async_set_updated_data(coordinator.data)

    await hass.services.async_call(
        "update",
        "install",
        {"entity_id": "update.sirius_compose_orphan_update"},
        blocking=True,
    )

    mock_client.async_update_compose_stack.assert_called_once_with("orphan")
    mock_client.async_stop_compose_stack.assert_called_once_with("orphan")


async def test_install_succeeds_when_stopping_again_fails(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
    mock_client: AsyncMock,
) -> None:
    """A failed re-stop after a successful upgrade does not report the update as failed."""
    coordinator = setup_integration.runtime_data.coordinator
    for stack in coordinator.data["compose_stacks"]:
        if stack["name"] == "orphan":
            stack["update_available"] = True
    coordinator.async_set_updated_data(coordinator.data)
    mock_client.async_stop_compose_stack.side_effect = MOSApiClientCommunicationError("timeout")

    await hass.services.async_call(
        "update",
        "install",
        {"entity_id": "update.sirius_compose_orphan_update"},
        blocking=True,
    )

    mock_client.async_update_compose_stack.assert_called_once_with("orphan")
    assert hass.states.get("update.sirius_compose_orphan_update").state == "off"


async def test_install_leaves_stack_with_unknown_state_running(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
    mock_client: AsyncMock,
) -> None:
    """A stack whose running state MOS did not report is not stopped after the upgrade."""
    coordinator = setup_integration.runtime_data.coordinator
    for stack in coordinator.data["compose_stacks"]:
        if stack["name"] == "orphan":
            stack["update_available"] = True
            stack.pop("running", None)
    coordinator.async_set_updated_data(coordinator.data)

    await hass.services.async_call(
        "update",
        "install",
        {"entity_id": "update.sirius_compose_orphan_update"},
        blocking=True,
    )

    mock_client.async_update_compose_stack.assert_called_once_with("orphan")
    mock_client.async_stop_compose_stack.assert_not_called()


async def test_install_failure_raises_home_assistant_error(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
    mock_client: AsyncMock,
) -> None:
    """A failed upgrade call surfaces as a HomeAssistantError, not a silent no-op."""
    mock_client.async_update_compose_stack.side_effect = MOSApiClientCommunicationError("timeout")

    with pytest.raises(HomeAssistantError):
        await hass.services.async_call(
            "update",
            "install",
            {"entity_id": "update.sirius_compose_hatest_update"},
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
            {"entity_id": "update.sirius_compose_hatest_update"},
            blocking=True,
        )

    mock_client.async_update_compose_stack.assert_not_called()
