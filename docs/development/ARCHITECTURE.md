# Architecture Overview

This document describes the technical architecture of the MOS NAS custom component for Home Assistant.

## Directory Structure

```text
custom_components/mos/
├── __init__.py              # Integration setup and unload
├── bundled_card.py          # Serves the MOS NAS Card and announces it to the frontend
├── config_flow.py           # Config flow entry point
├── const.py                 # Constants and configuration keys
├── coordinator/             # Data update coordinator package
│   ├── __init__.py          # Exports MOSDataUpdateCoordinator
│   ├── base.py              # Main coordinator class
│   ├── compose.py           # Compose stack shaping: group and engine join, icon, web link
│   ├── docker_templates.py  # Per-container template cache and web link resolution
│   └── guest_icons.py       # Server-hosted icon resolution for LXC, Docker, Compose and VM guests
├── data.py                  # Runtime data classes and type definitions
├── diagnostics.py           # Diagnostic data for troubleshooting
├── icon_proxy.py            # Serves guest artwork from Home Assistant's own origin
├── manifest.json            # Integration metadata
├── www/
│   └── mos-card.js          # Built MOS NAS Card bundle, from frontend/ (release zip only)
├── api/                     # External API communication
│   ├── __init__.py          # Exception hierarchy and exports
│   └── client.py            # API client implementation
├── config_flow_handler/     # Config flow implementation
│   ├── __init__.py          # Package exports
│   ├── handler.py           # Shared handler base
│   ├── config_flow.py       # Main config flow (user, reauth, reconfigure)
│   ├── options_flow.py      # Options flow
│   ├── schemas/             # Voluptuous schemas
│   │   ├── config.py        # Config flow schemas
│   │   └── options.py       # Options flow schemas
│   └── validators/          # Input validation
│       └── credentials.py   # Credential validation
├── entity/                  # Base entity package
│   ├── __init__.py          # Exports MOSEntity
│   └── base.py              # Base entity class implementation
├── entity_utils/            # Entity helper utilities
│   ├── device_area.py       # Container devices follow the server device's area
│   ├── dynamic_entities.py  # Add/remove entities as server resources change
│   ├── nut_status.py        # UPS payload access and status-flag decoding
│   └── permissions.py       # API token permission checks
├── utils/                   # Generic helpers
│   ├── string_helpers.py    # Naming and slug helpers
│   └── validators.py        # Value validation
├── brand/                   # Integration icons
├── translations/            # Localization files
│   └── en.json              # English translations
└── <platform>/              # sensor, binary_sensor, switch
    ├── __init__.py          # Platform setup
    └── <resource>.py        # Entities per resource type (disks, pools, lxc, …)
```

The integration ships no `services.yaml`, no `repairs.py` and no service
actions — it is monitoring plus switches, driven entirely by the coordinator.

## Core Components

### Data Update Coordinator

**Directory:** `coordinator/`

The coordinator package manages periodic data fetching from the external API and distributes
updates to all entities. It is organized as a package with separate modules for different concerns:

**Package structure:**

- `base.py` - Main coordinator class (`MOSDataUpdateCoordinator`)
- `compose.py` - Shapes each Docker Compose stack from two sources the stack
  list itself does not carry: the container group MOS auto-creates per stack,
  which holds `update_available`, and the raw Docker Engine list, from which the
  stack's member containers supply the running/total counters, a health verdict
  and the images in use. The engine list is already fetched for the containers,
  so this costs no request. Also resolves the stack's web link, which — unlike a
  container's — needs no template fetch, since the stack list carries it outright.
  A stack carries no version sensor: MOS tracks images per container, so a stack
  of several has no installed/latest pair. Its CPU and memory come with the
  stack list, already summed by MOS; only a server too old to report them falls
  back to summing over the member containers Docker measures one at a time, at
  one request per running service per poll. Its switch acts on the whole stack,
  because MOS exposes no per-service start or stop
- `docker_templates.py` - Caches each Docker container's MOS template, the only
  source for its icon and for the port mapping a stopped container's web link
  needs. Keyed by container id: MOS recreates a container when its template is
  edited, so the id already in the poll's payload invalidates the cache and the
  steady state issues no requests
- `guest_icons.py` - Resolves the icon URL MOS serves off its own web root
  (`/docker_icons`, `/docker_icons/compose`, `/os_icons`, `/lxc_custom`) for
  Docker containers, Compose stacks, LXC
  containers and VMs, confirming each candidate with a HEAD before it reaches
  the frontend. Caches both which file a guest points at and whether that file
  exists, so the steady state issues no requests. What reaches the frontend is
  not this URL but a path served by `icon_proxy.py`

**Core functionality:**

- Configurable update interval (default: 30 seconds, 30–3600 via the options flow)
- Shared data access for all entities
- Automatic retry on transient failures
- Per-resource failure handling: a transient 429 or communication error on an
  optional resource keeps last-known-good data instead of tearing down entities,
  while the rest of the poll is applied normally. A rejected token or a failure
  on an always-fetched resource still fails the whole cycle
- Scope denials are permanent rather than transient: a 403 naming the resource
  is recorded in `forbidden_resources` (`_absorb_scope_denials`), which stops it
  being requested again for the life of the entry and covers every resource
  sharing that scope. The data is kept but reported stale, so the entities go
  unavailable without leaving the registry. This is the only way to learn about
  a permission MOS enforces but omits from the token's own scope list - 0.5.x
  does exactly that with `nut`
- A cap on that retention: once a resource has been failing for both
  `RESOURCE_STALE_GRACE_PERIOD` and `RESOURCE_STALE_MIN_FAILURES`, it is listed
  in `stale_resources` and the entities backed by it report themselves
  unavailable (`MOSEntity.available`). The data is still retained, so nothing is
  removed from the registry and recovery needs no reload. Because the
  coordinator runs with `always_update=False`, a change to that set explicitly
  notifies listeners - a stale resource's data is unchanged by definition, so
  Home Assistant's own change comparison would otherwise suppress the update

**Key class:** `MOSDataUpdateCoordinator` (exported from `coordinator/__init__.py`)

**Design rationale:**

The coordinator is structured as a package rather than a single file to support future extensibility:

- **Separation of concerns**: Core logic, error handling, and data processing are isolated
- **Easy extension**: New features (caching, metrics, webhooks) can be added as new modules
- **Maintainability**: Each module stays focused on a single concern
- **Testability**: Each module can be tested independently

### Icon Proxy

`icon_proxy.py` publishes guest artwork under `/api/mos/icon/<entry id>/<token>`
and fetches it on the browser's behalf. Neither source a dashboard would
otherwise load directly is reachable from outside the local network: the MOS
server answers on a LAN address over plain `http`, which a dashboard served over
`https` blocks as mixed content, and a template's CDN URL needs the viewer to
have internet access.

Entities register the URL their icon lives at when they publish
`entity_picture`; the view serves only registered URLs, so a request cannot
choose where the proxy connects to. Fetched icons are cached in memory per
config entry, the browser is told to cache them for the same hour, and an
`ETag` lets it revalidate with a `304` rather than downloading them again. See
the decision log entry _Guest Artwork Is Served Through Home Assistant, Not
Fetched by the Browser_.

### Bundled Card

`bundled_card.py` serves `www/mos-card.js` at `/mos_static/mos-card.js` and
adds it to every frontend page with `add_extra_js_url`, once per Home Assistant
from `async_setup`. The URL carries a hash of the bundle, so the route can be
cached for good while an updated bundle still reaches the browser. A missing
bundle is logged and skipped; the entities do not depend on it. At every start
it also looks for a dashboard resource that still loads a separately installed
`mos-card.js` and raises the repair issue `separate_card_install` while one does.

The bundle is built from `frontend/` and committed — it is minified, so
codespell skips `www/` (`pyproject.toml`). The `Card` workflow fails when it is
not what the source builds to. The card itself is described in
[`CARD.md`](CARD.md). See the decision log entries _The Card Ships Inside the
Integration_ and _Develop the Card in This Repository_.

### API Client

**Directory:** `api/`

Handles all communication with external APIs or devices. Implements:

- Async HTTP requests using `aiohttp`
- Connection management and timeouts
- Authentication handling
- Request pacing (`_RateLimiter`) to stay under the server's per-token rate
  limit, applied to reads, writes and config-flow validation alike
- Error translation to custom exceptions. The auth split follows the response
  body, not the status code: MOS answers 403 both for a token it does not know
  and for a resource that token may not read, and only ever answers 401 when no
  credentials arrive at all. `_raise_for_forbidden` tells the two apart

**Key class:** `MOSApiClient`

### Config Flow

**Directory:** `config_flow_handler/`

Implements the configuration UI for adding and configuring the integration. The package
is organized modularly to support complex flows without becoming monolithic.

**Structure:**

- `config_flow.py`: Main flow (user setup, reauth, reconfigure)
- `options_flow.py`: Options flow for post-setup configuration
- `schemas/`: Voluptuous schemas for all forms
- `validators/`: Validation logic separated from flow logic

**Supported flows:**

- Initial user setup with validation
- Options flow for post-setup configuration
- Reauthentication flow for a rejected API token
- Reconfigure flow for changing host, port and TLS settings

**Key classes:**

- `MOSConfigFlowHandler` (main flow)
- `MOSOptionsFlow` (options)

### Base Entity

**Package:** `entity/`

Provides common functionality for all entities in the integration:

- Device information
- Unique ID generation
- Coordinator integration
- Availability tracking

**Key class:** `MOSEntity` (in `entity/base.py`)

**Device layout:** one device for the MOS server, plus a device per item that can appear and disappear at runtime —
disks, storage pools, LXC/Docker containers, Compose stacks, VMs and the UPS. Each of those is linked back to the
server device and
created/removed by `async_setup_dynamic_entities` (see `entity_utils/dynamic_entities.py`), so an item that vanishes
from MOS takes its entities and its now-empty device with it. That is distinct from a _failing_ resource, which keeps
its data and only reports its entities unavailable — see the coordinator's staleness handling above.

**Device kinds:** every container device declares what it is in its `model_id`, from `MOSDeviceKind` in `const.py`
(`docker_container`, `compose_stack`, `lxc_container`, `virtual_machine`, `disk`, `storage_pool`, `ups`). Each platform building
entities for a device passes it through `MOSEntity(device_kind=...)`, and all entities on one device must agree. This
is the supported way to select devices of one kind from a dashboard card or a template
(`device_attr(id, 'model_id')`) — device `identifiers` and display names are internal and must not be parsed. The
values are a released contract; see the decision log entry _Container Devices Carry Their Kind in `model_id`_ before
changing one. Kinds that are not real hardware also get a readable `model` from `DEVICE_KIND_MODEL_NAMES`; disks and
the UPS keep that field for their actual hardware model. A disk's device carries its serial in `serial_number`, the
value a pool's `member_disk_serials` and `parity_disk_serials` name it by.

## Platform Organization

Each platform (sensor, binary_sensor, switch, etc.) follows this pattern:

```text
<platform>/
├── __init__.py              # Platform setup: async_setup_entry()
└── <entity_name>.py         # Individual entity implementation
```

Platform entities inherit from both:

1. Home Assistant platform base (e.g., `SensorEntity`)
2. `MOSEntity` for common functionality

## Data Flow

```text
┌─────────────────┐
│  Config Entry   │ ← Created by config flow
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│   Coordinator   │ ← Fetches data from API every scan_interval (default 30 s)
└────────┬────────┘
         │
         ▼
    ┌────┴────┐
    │  Data   │ ← Stored in coordinator.data
    └────┬────┘
         │
    ┌────┴────────────────┐
    │                     │
    ▼                     ▼
┌─────────┐         ┌─────────┐
│ Sensor  │         │ Switch  │ ← Entities read from coordinator
└─────────┘         └─────────┘
```

## AI Agent Instructions

Coding agents read `AGENTS.md` for project-wide rules and the path-specific
`.agents/instructions/*.instructions.md` files for per-file-type patterns; each
of those declares its own scope in an `applyTo` frontmatter glob. Keep
`AGENTS.md` high-level and put detailed patterns in the instruction files.

## Key Design Decisions

See [DECISIONS.md](./DECISIONS.md) for architectural and design decisions made during development.

## Extension Points

To add new functionality:

### Adding a New Platform

1. Create directory: `custom_components/mos/<platform>/`
2. Implement `__init__.py` with `async_setup_entry()`
3. Create entity classes inheriting from platform base + `MOSEntity`
4. Add platform to `PLATFORMS` in `const.py`

### Modifying Data Structure

1. Update the coordinator data type in `coordinator/base.py`
2. Adjust API client response parsing in `api/client.py`
3. Update entity property implementations to match new structure

## Testing Strategy

- **Unit tests:** Test individual functions and classes in isolation
- **Integration tests:** Test coordinator with mocked API
- **Fixtures:** Shared test fixtures in `tests/conftest.py`

Tests mirror the source structure under `tests/`.

## Dependencies

Core dependencies (see `manifest.json`):

- `aiohttp` - Async HTTP client
- `http` - Declared in `manifest.json`, for the view the icon proxy registers and the card's static route
- `frontend` - Declared in `manifest.json`, for announcing the bundled card
- Home Assistant 2026.8.0+ (see `hacs.json`) - Platform requirements

Development dependencies (see `requirements_dev.txt`, `requirements_test.txt`).
