"""
Custom integration to integrate mos with Home Assistant.

This integration demonstrates best practices for:
- Config flow setup (user, reconfigure, reauth)
- DataUpdateCoordinator pattern for efficient data fetching
- Multiple platform types (sensor, binary_sensor, switch, select, number)
- Service registration and handling
- Device and entity management
- Proper error handling and recovery

For more details about this integration, please refer to:
https://github.com/anym001/ha-mos

For integration development guidelines:
https://developers.home-assistant.io/docs/creating_integration_manifest
"""

from __future__ import annotations

from datetime import timedelta
from typing import TYPE_CHECKING

from homeassistant.const import CONF_HOST, CONF_PORT, CONF_SCAN_INTERVAL, CONF_SSL, CONF_VERIFY_SSL, Platform
from homeassistant.helpers.aiohttp_client import async_get_clientsession
import homeassistant.helpers.config_validation as cv
from homeassistant.loader import async_get_loaded_integration

from .api import MOSApiClient
from .bundled_card import async_register_card
from .const import (
    AUTH_FAILURE_STORE,
    CONF_API_TOKEN,
    DEFAULT_SCAN_INTERVAL,
    DEFAULT_SSL,
    DEFAULT_VERIFY_SSL,
    DOMAIN,
    LOGGER,
    MAX_SCAN_INTERVAL,
    MIN_SCAN_INTERVAL,
)
from .coordinator import MOSDataUpdateCoordinator
from .data import MOSData
from .entity_utils import async_register_server_device, async_remove_retired_entities, async_setup_area_inheritance
from .icon_proxy import MOSIconProxy, async_register_icon_proxy_view

if TYPE_CHECKING:
    from homeassistant.core import HomeAssistant
    from homeassistant.helpers.typing import ConfigType

    from .data import MOSConfigEntry

PLATFORMS: list[Platform] = [
    Platform.SENSOR,
    Platform.BINARY_SENSOR,
    Platform.SWITCH,
    Platform.UPDATE,
]

# This integration is configured via config entries only
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Make the bundled MOS NAS Card available, once per Home Assistant."""
    await async_register_card(hass)
    return True


async def async_setup_entry(
    hass: HomeAssistant,
    entry: MOSConfigEntry,
) -> bool:
    """
    Set up this integration using UI.

    This is called when a config entry is loaded. It:
    1. Creates the API client from the connection details in the config entry
    2. Initializes the DataUpdateCoordinator for data fetching
    3. Performs the first data refresh
    4. Sets up the sensor platform
    5. Sets up a reload listener for option changes

    Data flow in this integration:
    1. User enters host + API token (+ SSL/port) in config flow (config_flow.py)
    2. Details stored in entry.data[CONF_HOST/CONF_API_TOKEN/...]
    3. API Client initialized with those details (api/client.py)
    4. Coordinator fetches /osinfo using the authenticated client (coordinator/base.py)
    5. Entities access data via self.coordinator.data (sensor/)

    Args:
        hass: The Home Assistant instance.
        entry: The config entry being set up.

    Returns:
        True if setup was successful.

    For more information:
    https://developers.home-assistant.io/docs/config_entries_index/#setting-up-an-entry
    """
    LOGGER.debug("Setting up MOS config entry %s for host %s", entry.entry_id, entry.data[CONF_HOST])

    # Initialize client first
    client = MOSApiClient(
        host=entry.data[CONF_HOST],
        token=entry.data[CONF_API_TOKEN],
        session=async_get_clientsession(
            hass,
            verify_ssl=entry.data.get(CONF_VERIFY_SSL, DEFAULT_VERIFY_SSL),
        ),
        use_ssl=entry.data.get(CONF_SSL, DEFAULT_SSL),
        port=entry.data.get(CONF_PORT),
    )

    # Initialize coordinator with config_entry. The options form enforces the
    # MIN/MAX bounds, but an entry saved before MIN_SCAN_INTERVAL was raised can
    # still carry a value below the current minimum, so clamp it here rather than
    # polling faster than we now allow.
    scan_interval = max(
        MIN_SCAN_INTERVAL,
        min(entry.options.get(CONF_SCAN_INTERVAL, DEFAULT_SCAN_INTERVAL), MAX_SCAN_INTERVAL),
    )
    coordinator = MOSDataUpdateCoordinator(
        hass=hass,
        logger=LOGGER,
        name=DOMAIN,
        config_entry=entry,
        update_interval=timedelta(seconds=scan_interval),
        always_update=False,  # Only update entities when data actually changes
    )

    # Store runtime data
    entry.runtime_data = MOSData(
        client=client,
        integration=async_get_loaded_integration(hass, entry.domain),
        coordinator=coordinator,
        icon_proxy=MOSIconProxy(hass, entry.entry_id, client),
    )

    # Before the first refresh, so the pictures the entities publish on their
    # first state write already have a route to be served from.
    async_register_icon_proxy_view(hass)

    # https://developers.home-assistant.io/docs/integration_fetching_data#coordinated-single-api-poll-for-data-for-all-entities
    await coordinator.async_config_entry_first_refresh()

    # Before the platforms, which link every container device back to this one by
    # its registry id.
    entry.runtime_data.server_device_id = async_register_server_device(hass, entry)

    # Before the platforms, so a device created during their setup is already
    # covered by it rather than being the one that slipped through.
    async_setup_area_inheritance(hass, entry)
    # Also before the platforms: a retired entity that is still registered would
    # otherwise be republished as unavailable the moment its device is created.
    async_remove_retired_entities(hass, entry.entry_id)

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    entry.async_on_unload(entry.add_update_listener(async_reload_entry))

    return True


async def async_unload_entry(
    hass: HomeAssistant,
    entry: MOSConfigEntry,
) -> bool:
    """
    Unload a config entry.

    This is called when the integration is being removed or reloaded.
    It ensures proper cleanup of:
    - All platform entities
    - Registered services
    - Update listeners

    Args:
        hass: The Home Assistant instance.
        entry: The config entry being unloaded.

    Returns:
        True if unload was successful.

    For more information:
    https://developers.home-assistant.io/docs/config_entries_index/#unloading-entries
    """
    # Drop this entry's auth-failure streak: it outlives the coordinator on
    # purpose (see AUTH_FAILURE_STORE), so it has to be cleaned up explicitly or
    # a removed entry would leave its timestamp behind.
    hass.data.get(AUTH_FAILURE_STORE, {}).pop(entry.entry_id, None)

    LOGGER.debug("Unloading MOS config entry %s", entry.entry_id)
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)


async def async_reload_entry(
    hass: HomeAssistant,
    entry: MOSConfigEntry,
) -> None:
    """
    Reload config entry.

    This is called when the integration configuration or options have changed.
    It unloads and then reloads the integration with the new configuration.

    Args:
        hass: The Home Assistant instance.
        entry: The config entry being reloaded.

    For more information:
    https://developers.home-assistant.io/docs/config_entries_index/#reloading-entries
    """
    LOGGER.debug("Reloading MOS config entry %s", entry.entry_id)
    await hass.config_entries.async_reload(entry.entry_id)
