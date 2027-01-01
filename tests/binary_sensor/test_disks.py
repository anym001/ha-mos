"""Tests for the dynamic per-disk binary sensors (sourced from /disks)."""

from unittest.mock import AsyncMock, patch

from pytest_homeassistant_custom_component.common import MockConfigEntry

from homeassistant.const import EntityCategory, Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr, entity_registry as er


async def test_disk_smart_warning_values(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """SMART warning reflects each disk's smartWarning flag."""
    assert hass.states.get("binary_sensor.sirius_disk_vda_smart_warning").state == "off"
    assert hass.states.get("binary_sensor.sirius_disk_vdb_smart_warning").state == "on"


async def test_disk_smart_warning_is_diagnostic(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """SMART warning is one of the two entities that IS diagnostic."""
    registry = er.async_get(hass)
    entry = registry.async_get("binary_sensor.sirius_disk_vda_smart_warning")
    assert entry.entity_category is EntityCategory.DIAGNOSTIC


async def test_disk_preclear_running_values(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """Preclear running reflects each disk's preclearRunning flag."""
    assert hass.states.get("binary_sensor.sirius_disk_vda_preclear_running").state == "off"
    assert hass.states.get("binary_sensor.sirius_disk_vdb_preclear_running").state == "on"


async def test_disk_preclear_running_is_not_diagnostic(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """Preclear running is a main entity, unlike SMART warning."""
    registry = er.async_get(hass)
    entry = registry.async_get("binary_sensor.sirius_disk_vda_preclear_running")
    assert entry.entity_category is None


async def test_disk_device_carries_its_serial_without_the_sensors(
    hass: HomeAssistant,
    mock_config_entry: MockConfigEntry,
    mock_client: AsyncMock,
) -> None:
    """Sensors and binary sensors share the device, so this platform has to describe it the same on its own."""
    mock_config_entry.add_to_hass(hass)

    with (
        patch("custom_components.mos.MOSApiClient", return_value=mock_client),
        patch("custom_components.mos.PLATFORMS", [Platform.BINARY_SENSOR]),
    ):
        await hass.config_entries.async_setup(mock_config_entry.entry_id)
        await hass.async_block_till_done()

    smart_warning = er.async_get(hass).async_get("binary_sensor.sirius_disk_vda_smart_warning")
    disk_device = dr.async_get(hass).async_get(smart_warning.device_id)
    assert disk_device.serial_number == "S1"
    assert disk_device.manufacturer == "MOS"
