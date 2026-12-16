"""Tests for the dynamic per-container Docker sensors (sourced from /docker/mos/containers)."""

from collections.abc import Callable
from typing import Any
from unittest.mock import AsyncMock

from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.mos.api import MOSApiClientCommunicationError
from custom_components.mos.const import DOMAIN, RESOURCE_STALE_GRACE_PERIOD, RESOURCE_STALE_MIN_FAILURES
from homeassistant.const import STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr, entity_registry as er


def _measured(mock_client: AsyncMock) -> set[str]:
    """Return the container names the Engine stats endpoint was asked about."""
    return {call.args[0] for call in mock_client.async_get_docker_container_stats.await_args_list}


async def test_docker_container_sensor_values(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """Each Docker container gets its own installed_version/latest_version sensors, on its own device."""
    installed = hass.states.get("sensor.sirius_docker_pushbits_installed_version")
    assert installed is not None
    assert installed.state == "1.20.2"

    latest = hass.states.get("sensor.sirius_docker_pushbits_latest_version")
    assert latest is not None
    assert latest.state == "1.21.0"


async def test_docker_version_sensors_show_digests_in_short_form(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """A digest-only image reads as Docker's 12-character short ID, matching the update entity."""
    assert hass.states.get("sensor.sirius_docker_nginx_installed_version").state == "1c2eac2224f8"
    assert hass.states.get("sensor.sirius_docker_nginx_latest_version").state == "1c2eac2224f8"


async def test_docker_version_sensor_without_a_value_reads_unknown(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """MOS reports an empty ``local`` for an image it has no record of; that is unknown, not an empty state."""
    coordinator = setup_integration.runtime_data.coordinator
    for container in coordinator.data["docker_containers"]:
        if container["name"] == "PushBits":
            container["local"] = ""
    coordinator.async_set_updated_data(coordinator.data)

    assert hass.states.get("sensor.sirius_docker_pushbits_installed_version").state == "unknown"


async def test_docker_state_sensor_carries_the_running_state(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """The state sensor exposes the running state as a value, which the power switch cannot."""
    running = hass.states.get("sensor.sirius_docker_pushbits_state")
    assert running is not None
    assert running.state == "running"

    stopped = hass.states.get("sensor.sirius_docker_nginx_state")
    assert stopped is not None
    assert stopped.state == "exited"


async def test_docker_state_sensor_carries_the_card_attributes(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
    icon_proxy_url: Callable[[str], str],
) -> None:
    """One entity carries everything a dashboard row needs, so a card needs no templating."""
    state = hass.states.get("sensor.sirius_docker_pushbits_state")
    assert state is not None

    # 8080 is the container port named in the mos.webui label; 8081 is where it
    # is actually published, which is what a click has to go to.
    assert state.attributes["web_ui_url"] == "http://10.0.1.30:8081/"
    assert state.attributes["repo"] == "ghcr.io/pushbits/server"
    assert state.attributes["network_mode"] == "bridge"
    assert state.attributes["image_title"] == "server"
    assert state.attributes["image_source"] == "https://github.com/pushbits/server"
    assert state.attributes["entity_picture"] == icon_proxy_url(
        "https://raw.githubusercontent.com/pushbits/logo/main/logo.png"
    )


async def test_docker_state_sensor_carries_the_containers_group(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """A dashboard can section containers by the group they were sorted into in MOS."""
    grouped = hass.states.get("sensor.sirius_docker_pushbits_state")
    assert grouped is not None
    assert grouped.attributes["group"] == "orphan"
    assert grouped.attributes["group_index"] == 2
    assert grouped.attributes["group_id"] == "1787846094450"

    ungrouped = hass.states.get("sensor.sirius_docker_nginx_state")
    assert ungrouped is not None
    assert "group" not in ungrouped.attributes
    assert "group_index" not in ungrouped.attributes
    assert "group_id" not in ungrouped.attributes


async def test_stopped_container_still_gets_its_link_from_the_template(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """Docker publishes no ports for a stopped container, so the link has to come from the cached template."""
    state = hass.states.get("sensor.sirius_docker_nginx_state")
    assert state is not None
    assert state.attributes["web_ui_url"] == "http://10.0.1.30:8080/"


async def test_container_device_links_to_the_container_web_interface(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
) -> None:
    """The device page points at the container's own web interface, not at the MOS server."""
    device_registry = dr.async_get(hass)
    device = device_registry.async_get_device_by_identifier(
        (DOMAIN, f"{setup_integration.entry_id}_docker_PushBits"), setup_integration.entry_id
    )

    assert device is not None
    assert device.configuration_url == "http://10.0.1.30:8081/"


async def test_docker_container_removed_from_api_removes_its_sensors(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
    mock_client: AsyncMock,
    mock_docker_containers: list[dict],
) -> None:
    """When a container disappears from a later refresh, its entities are removed."""
    assert hass.states.get("sensor.sirius_docker_nginx_installed_version") is not None

    mock_client.async_get_docker_containers.return_value = [mock_docker_containers[0]]
    await setup_integration.runtime_data.coordinator.async_refresh()
    await hass.async_block_till_done()

    assert hass.states.get("sensor.sirius_docker_nginx_installed_version") is None
    assert hass.states.get("sensor.sirius_docker_pushbits_installed_version") is not None

    registry = er.async_get(hass)
    assert registry.async_get("sensor.sirius_docker_nginx_installed_version") is None


async def test_stats_sensors_come_with_the_container(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
    mock_client: AsyncMock,
) -> None:
    """Every container carries its usage sensors; there is no separate option for them.

    They read unknown until a poll has measured the container, which the first
    one cannot do - it runs before any entity exists to ask for it.
    """
    assert hass.states.get("sensor.sirius_docker_pushbits_cpu_usage").state == STATE_UNKNOWN
    assert hass.states.get("sensor.sirius_docker_pushbits_memory_usage").state == STATE_UNKNOWN
    mock_client.async_get_docker_container_stats.assert_not_awaited()


async def test_stats_sensors_report_the_containers_usage(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
    mock_client: AsyncMock,
) -> None:
    """With the option on, a running container reports memory, then CPU a poll later.

    The refreshes are explicit because the very first poll runs before any entity
    exists: with no context registered yet, nothing is measured. The poll after
    that measures the container and establishes its CPU baseline, and the one
    after that is the first to derive a percentage - see
    ``_async_add_docker_stats`` and ``DockerStatsCollector``.
    """
    assert hass.states.get("sensor.sirius_docker_pushbits_cpu_usage").state == STATE_UNKNOWN

    await setup_integration.runtime_data.coordinator.async_refresh()
    await hass.async_block_till_done()

    # Reported in bytes, displayed in mebibytes: 67108864 B is 64 MiB.
    assert hass.states.get("sensor.sirius_docker_pushbits_memory_usage").state == "64.0"
    assert hass.states.get("sensor.sirius_docker_pushbits_cpu_usage").state == STATE_UNKNOWN

    await setup_integration.runtime_data.coordinator.async_refresh()
    await hass.async_block_till_done()

    assert hass.states.get("sensor.sirius_docker_pushbits_cpu_usage").state == "25.0"


async def test_stopped_container_reports_no_usage(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
    mock_client: AsyncMock,
) -> None:
    """A stopped container is never measured, so its sensors stay blank rather than reading zero."""
    await setup_integration.runtime_data.coordinator.async_refresh()
    await hass.async_block_till_done()

    assert hass.states.get("sensor.sirius_docker_nginx_cpu_usage").state == STATE_UNKNOWN
    assert _measured(mock_client) & {"PushBits", "nginx"} == {"PushBits"}


async def test_disabling_a_containers_stats_sensors_stops_measuring_it(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
    mock_client: AsyncMock,
) -> None:
    """Disabling every stats sensor of a container drops it from the poll.

    This is the whole point of the coordinator context: a request per container
    is only worth paying while something is displaying the result.
    """
    registry = er.async_get(hass)
    for key in ("cpu_usage", "memory_usage"):
        registry.async_update_entity(
            f"sensor.sirius_docker_pushbits_{key}",
            disabled_by=er.RegistryEntryDisabler.USER,
        )
    await hass.async_block_till_done()

    mock_client.async_get_docker_container_stats.reset_mock()
    await setup_integration.runtime_data.coordinator.async_refresh()
    await hass.async_block_till_done()

    assert "PushBits" not in _measured(mock_client)


async def test_the_server_hosted_docker_icon_wins_over_the_template_cdn(
    hass: HomeAssistant,
    mock_client: AsyncMock,
    setup_integration: MockConfigEntry,
    icon_proxy_url: Callable[[str], str],
) -> None:
    """Same picture either way, but the local copy also loads on a browser with no internet access."""
    mock_client.async_static_asset_exists.return_value = True
    await hass.config_entries.async_reload(setup_integration.entry_id)
    await hass.async_block_till_done()

    state = hass.states.get("sensor.sirius_docker_pushbits_state")
    assert state is not None
    assert state.attributes["entity_picture"] == icon_proxy_url("http://10.0.1.30:80/docker_icons/PushBits.png")


async def test_a_group_icon_name_becomes_an_mdi_icon(
    hass: HomeAssistant,
    mock_client: AsyncMock,
    setup_integration: MockConfigEntry,
    mock_docker_groups: list[dict],
) -> None:
    """MOS stores the bare MDI name; a card wants the prefixed one Home Assistant uses."""
    mock_client.async_get_docker_groups.return_value = [{**group, "icon": "database"} for group in mock_docker_groups]
    await hass.config_entries.async_reload(setup_integration.entry_id)
    await hass.async_block_till_done()

    state = hass.states.get("sensor.sirius_docker_pushbits_state")
    assert state is not None
    assert state.attributes["group_icon"] == "mdi:database"
    assert "group_picture" not in state.attributes


async def test_a_group_picture_is_served_through_home_assistant(
    hass: HomeAssistant,
    mock_client: AsyncMock,
    setup_integration: MockConfigEntry,
    mock_docker_groups: list[dict],
    icon_proxy_url: Callable[[str], str],
) -> None:
    """The copy MOS keeps of a group's picture is published through the proxy, like a container's own icon."""
    mock_client.async_get_docker_groups.return_value = [
        {**group, "icon": "https://example.com/media.png"} for group in mock_docker_groups
    ]
    mock_client.async_static_asset_exists.return_value = True
    await hass.config_entries.async_reload(setup_integration.entry_id)
    await hass.async_block_till_done()

    state = hass.states.get("sensor.sirius_docker_pushbits_state")
    assert state is not None
    assert state.attributes["group_picture"] == icon_proxy_url("http://10.0.1.30:80/docker_icons/groups/orphan.png")
    assert "group_icon" not in state.attributes


async def test_a_group_picture_url_is_never_proxied_itself(
    hass: HomeAssistant,
    mock_client: AsyncMock,
    setup_integration: MockConfigEntry,
    mock_docker_groups: list[dict],
) -> None:
    """Without MOS's own copy there is no picture: the URL could point the proxy anywhere on the network."""
    mock_client.async_get_docker_groups.return_value = [
        {**group, "icon": "http://192.168.1.1/admin/status.png"} for group in mock_docker_groups
    ]
    await hass.config_entries.async_reload(setup_integration.entry_id)
    await hass.async_block_till_done()

    state = hass.states.get("sensor.sirius_docker_pushbits_state")
    assert state is not None
    assert "group_picture" not in state.attributes
    assert "group_icon" not in state.attributes


async def test_stats_come_from_the_container_list_when_mos_reports_them(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
    mock_client: AsyncMock,
    mock_docker_containers: list[dict[str, Any]],
) -> None:
    """A container carrying ``performance`` is never asked about separately.

    The figures are there on the first measuring poll, with no baseline cycle,
    because MOS reports a percentage rather than counters to difference.
    """
    mock_client.async_get_docker_containers.return_value = [
        {**container, "performance": {"cpu": {"usage": 2.13, "unit": "%"}, "memory": {"bytes": 104_857_600}}}
        if container["name"] == "PushBits"
        else container
        for container in mock_docker_containers
    ]
    await setup_integration.runtime_data.coordinator.async_refresh()
    await hass.async_block_till_done()

    assert hass.states.get("sensor.sirius_docker_pushbits_cpu_usage").state == "2.13"
    # Reported in bytes, displayed in mebibytes: 104857600 B is 100 MiB.
    assert hass.states.get("sensor.sirius_docker_pushbits_memory_usage").state == "100.0"
    assert "PushBits" not in _measured(mock_client)


async def test_a_container_without_performance_still_falls_back_to_the_engine(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
    mock_client: AsyncMock,
    mock_docker_containers: list[dict[str, Any]],
) -> None:
    """A server that answers for some containers and not others measures only the rest."""
    mock_client.async_get_docker_containers.return_value = [
        {**container, "performance": None} if container["name"] == "PushBits" else container
        for container in mock_docker_containers
    ]
    await setup_integration.runtime_data.coordinator.async_refresh()
    await hass.async_block_till_done()

    assert "PushBits" in _measured(mock_client)


async def test_a_stale_engine_list_stops_the_fallback_measuring(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
    mock_client: AsyncMock,
    advance_clock: Callable[[float], None],
) -> None:
    """A running state too old to trust ends the fallback instead of being measured against.

    Docker answers for a stopped container with zeroes, so a container that
    stopped while the proxy was down would be reported as idle rather than as
    absent.
    """
    coordinator = setup_integration.runtime_data.coordinator
    await coordinator.async_refresh()
    await hass.async_block_till_done()
    assert "PushBits" in _measured(mock_client)

    mock_client.async_get_docker_engine_containers.side_effect = MOSApiClientCommunicationError("timeout")
    for _ in range(RESOURCE_STALE_MIN_FAILURES):
        advance_clock(RESOURCE_STALE_GRACE_PERIOD.total_seconds())
        await coordinator.async_refresh()
    await hass.async_block_till_done()
    assert coordinator.stale_resources == frozenset({"docker_engine_containers"})

    mock_client.async_get_docker_container_stats.reset_mock()
    await coordinator.async_refresh()
    await hass.async_block_till_done()

    assert _measured(mock_client) == set()


async def test_usage_from_the_container_list_survives_a_dead_engine_proxy(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
    mock_client: AsyncMock,
    mock_docker_containers: list[dict[str, Any]],
    advance_clock: Callable[[float], None],
) -> None:
    """Figures MOS reported itself are not hidden by a proxy that never supplied them."""
    mock_client.async_get_docker_containers.return_value = [
        {**container, "performance": {"cpu": {"usage": 2.13, "unit": "%"}, "memory": {"bytes": 104_857_600}}}
        if container["name"] == "PushBits"
        else container
        for container in mock_docker_containers
    ]
    mock_client.async_get_docker_engine_containers.side_effect = MOSApiClientCommunicationError("timeout")

    coordinator = setup_integration.runtime_data.coordinator
    for _ in range(RESOURCE_STALE_MIN_FAILURES):
        advance_clock(RESOURCE_STALE_GRACE_PERIOD.total_seconds())
        await coordinator.async_refresh()
    await hass.async_block_till_done()

    assert coordinator.stale_resources == frozenset({"docker_engine_containers"})
    assert hass.states.get("sensor.sirius_docker_pushbits_cpu_usage").state == "2.13"


async def test_a_stopped_container_reads_unknown_even_with_figures(
    hass: HomeAssistant,
    setup_integration: MockConfigEntry,
    mock_client: AsyncMock,
    mock_docker_containers: list[dict[str, Any]],
) -> None:
    """Figures a stopped container still carries are not a measurement (#137)."""
    mock_client.async_get_docker_containers.return_value = [
        {**container, "performance": {"cpu": {"usage": 1.5, "unit": "%"}, "memory": {"bytes": 103_116_472}}}
        for container in mock_docker_containers
    ]
    await setup_integration.runtime_data.coordinator.async_refresh()
    await hass.async_block_till_done()

    assert hass.states.get("sensor.sirius_docker_nginx_cpu_usage").state == STATE_UNKNOWN
    assert hass.states.get("sensor.sirius_docker_nginx_memory_usage").state == STATE_UNKNOWN
    assert hass.states.get("sensor.sirius_docker_pushbits_cpu_usage").state == "1.5"
