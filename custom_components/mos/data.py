"""
Custom types for mos.

This module defines the runtime data structure attached to each config entry.
Access pattern: entry.runtime_data.client / entry.runtime_data.coordinator

The MOSConfigEntry type alias is used throughout the integration
for type-safe access to the config entry's runtime data.
"""

from dataclasses import dataclass
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from homeassistant.config_entries import ConfigEntry
    from homeassistant.loader import Integration

    from .api import MOSApiClient
    from .coordinator import MOSDataUpdateCoordinator
    from .icon_proxy import MOSIconProxy


type MOSConfigEntry = ConfigEntry[MOSData]


@dataclass
class MOSData:
    """Runtime data for mos config entries.

    Stored as entry.runtime_data after successful setup.
    Provides typed access to the API client and coordinator instances.

    The icon proxy is reached from two directions: entities register the
    artwork they publish with it, and the HTTP view serving that artwork looks
    it up here by entry id (see ``icon_proxy.py``).

    ``server_device_id`` is the registry id every container device links back to
    as its via device. It is filled in during setup, once the server device is
    registered and before any platform is forwarded.
    """

    client: MOSApiClient
    coordinator: MOSDataUpdateCoordinator
    integration: Integration
    icon_proxy: MOSIconProxy
    server_device_id: str | None = None


@dataclass(frozen=True, kw_only=True)
class MOSDeviceHardware:
    """The maker, model and serial of a container device that is a piece of hardware.

    Container devices are MOS's own by default - a pool, an LXC container, a
    VM exist because MOS provides them, so "MOS" is the honest manufacturer.
    A UPS is not one of those: it is third-party hardware MOS merely talks to
    over NUT, and labelling it MOS would put the wrong name on the device page
    while its real maker sat in a sensor row underneath.

    A disk keeps "MOS" as its manufacturer, because MOS reports none for it, and
    adds its serial: that is what a pool's ``member_disk_serials`` names its
    disks by, so the device registry has to carry it for the two to be matched.

    Fields left empty are simply omitted rather than guessed at: not every NUT
    driver reports all three.

    Lives here rather than next to MOSEntity because both the entity base and
    the UPS helper that fills it in need it, and entity_utils is imported by
    the coordinator - importing the entity package from there would close a
    cycle.
    """

    manufacturer: str | None = None
    model: str | None = None
    serial_number: str | None = None
