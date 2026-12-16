# Architectural and Design Decisions

This document records significant architectural and design decisions made during the development of this integration.

## Format

Each decision is documented with:

- **Date:** When the decision was made
- **Context:** Why this decision was necessary
- **Decision:** What was decided
- **Rationale:** Why this approach was chosen
- **Consequences:** Expected impacts and trade-offs

---

## Decision Log

### Use DataUpdateCoordinator for All Data Fetching

**Date:** 2025-11-29 (Template initialization)

**Context:** The integration needs to fetch data from an external API and share it with multiple entities. Home Assistant provides several patterns for this.

**Decision:** Use `DataUpdateCoordinator` from `homeassistant.helpers.update_coordinator` as the central data management component.

**Rationale:**

- Provides built-in support for update intervals and error handling
- Automatic retry with exponential backoff
- Shared data access prevents duplicate API calls
- Standard pattern recommended by Home Assistant
- Entities automatically become unavailable when coordinator fails

**Consequences:**

- All entities must inherit from `CoordinatorEntity`
- Single update interval applies to all entities
- Data is fetched even if no entities are enabled
- Coordinator manages entity lifecycle and availability

---

### Separate API Client from Coordinator

**Date:** 2025-11-29 (Template initialization)

**Context:** The coordinator needs to fetch data, but business logic should be separated from data transport.

**Decision:** Implement API communication in separate `api/client.py` module, coordinator only orchestrates updates.

**Rationale:**

- Separation of concerns: transport vs. orchestration
- Easier to test API client in isolation
- Simpler to swap API implementation if needed
- Clearer error handling boundaries

**Consequences:**

- Additional abstraction layer
- Coordinator depends on API client
- API client raises custom exceptions for error translation

---

### Platform-Specific Directories

**Date:** 2025-11-29 (Template initialization)

**Context:** Integration supports multiple platforms (sensor, binary_sensor, switch, etc.).

**Decision:** Each platform gets its own directory with individual entity files.

**Rationale:**

- Clear organization as integration grows
- Easier to find specific entity implementations
- Supports multiple entities per platform cleanly
- Follows Home Assistant Core pattern

**Consequences:**

- More files/directories than single-file approach
- Platform `__init__.py` must import and register entities
- Slightly more initial setup overhead

---

### EntityDescription for Static Metadata

**Date:** 2025-11-29 (Template initialization)

**Context:** Entities have static metadata (name, icon, device class) that doesn't change.

**Decision:** Use `EntityDescription` dataclasses to define static entity metadata.

**Rationale:**

- Declarative and easy to read
- Type-safe with dataclasses
- Recommended Home Assistant pattern
- Separates static configuration from dynamic behavior

**Consequences:**

- Each entity type needs an EntityDescription
- Dynamic entities need custom handling
- Static and dynamic properties clearly separated

---

### Move to Home Assistant 2026.8, Keeping `via_device` Until 2027.8

**Date:** 2026-08-11

**Context:** Blueprint template sync #64 proposed a newer `pytest-homeassistant-custom-component` pin, a
`script/setup/seed-http-config` script and device registry guidance rewritten for Home Assistant 2026.8 — but not the
version bump itself, because `hacs.json` is listed in `.templatesyncignore` and can never arrive by sync. Merged as
proposed, the script would have aborted `script/develop` with a `ModuleNotFoundError` (it imports
`homeassistant.components.http.config`, which does not exist before 2026.8), and the new guidance would have directed
agents to `async_get_device_by_identifier()`, absent before 2026.8. #64 was closed unmerged and the move made here
instead, in one piece.

**Decision:** Raise `hacs.json` to `2026.8.0` and `pytest-homeassistant-custom-component` to `0.13.354` together;
drop the `http:` block from `config/configuration.yaml` in favour of `script/setup/seed-http-config`; adopt the
entry-scoped registry lookups; and keep `via_device` for now. `requirements_test.txt` stays maintainer-owned in
`.templatesyncignore`; the four instruction files were adopted and no longer are.

**Rationale:**

- `pytest-homeassistant-custom-component` pins one exact Home Assistant version, so it must track `hacs.json`.
  `.github/dependabot.yml` already says so and excludes both from automatic updates.
- Since 2026.8 a device belongs to exactly one config entry, and identifiers are unique only within one.
  `async_get_device_by_identifier(identifier, config_entry_id)` cannot be ambiguous, so the lookups moved over
  unconditionally, as did `DeviceEntry.config_entry_id` in place of the deprecated plural `config_entries`.
- `via_device` did not. Its replacement `via_device_id` wants the server device's _registry id_, which does not exist
  yet when container devices declare their `DeviceInfo` — both are built in the same setup pass. Home Assistant
  resolves the identifier at registration and prefers a match in the same config entry, so the link is unambiguous
  here and logs no deprecation warning. Converting it means restructuring entity construction, which is a change worth
  making on its own rather than inside a version bump.
- Python needed no change: the project already required `>=3.14`, which is what 2026.8 wants.

**Consequences:**

- `via_device` is removed in HA Core 2027.8. Before then, either resolve the server device first and pass
  `via_device_id`, or accept the link breaking. `AGENTS.md` records this as a deliberate deviation from
  `blueprint.entities.instructions.md`, which says never to use it.
- `requirements_test.txt` is bumped by hand from now on, together with `hacs.json`.
- Fresh environments get their dev network settings from `script/setup/seed-http-config` rather than
  `configuration.yaml`. On an instance that has already booted, the script leaves an existing
  `config/.storage/http` alone — change those settings in Settings → System → Network.
- The device registry migrates itself to storage version 3.2 on first 2026.8 boot, splitting pre-migration composite
  devices. Existing installations are migrated by Home Assistant, not by this integration.
- Generated entity IDs now start with the area name: 2026.8 defaults `entity_id_parts` to area + device + entity.
  Only IDs generated from then on are affected — entities already in the registry keep theirs — so it shows up
  precisely where this integration files a new device into the server's area, e.g. a pool added later becomes
  `binary_sensor.office_sirius_pool_later_problem`. Tests must therefore find such devices by identifier rather than
  by a hardcoded entity ID.

---

### Docker Template Metadata Rides on the Container State Sensor

**Date:** 2026-08-14

**Context:** A Docker container's MOS template carries things no other endpoint answers: an icon URL, a web interface
link that survives the container being stopped, and — via the container's labels — the standard OCI image title,
description and source. None of it is a measurement, all of it describes the container, and the point of collecting it
was that a dashboard row (icon, name, state, link) should come from a single entity instead of a template.

**Decision:** Hang it off the per-container **state sensor**: the icon as `entity_picture`, the rest as
`extra_state_attributes` (`web_ui_url`, `repo`, `network_mode`, `image_title`, `image_description`, `image_source`).
The container device additionally gets the web link as its `configuration_url`. The icon URL is handed to the frontend
as-is, so the browser rendering the dashboard fetches it, not Home Assistant.

**Rationale:**

- The device registry has no icon or picture field — only `manufacturer`, `model`, `sw_version`,
  `configuration_url` and friends. Device level is therefore not an option for the icon at all, while `entity_picture`
  is a documented common property of every entity, not an improvisation.
- The state sensor is the recorder-cheap host. Attributes are written alongside state changes, and this sensor moves
  only when the container starts or stops. The same attributes on `cpu_usage` would ride along on every poll.
- One entity per descriptive field (title, description, source, repo, network mode) would add five to six entities per
  container — a few hundred on a well-stocked server — none of which has history worth keeping. The pattern to avoid is
  putting _measurements_ in attributes; static descriptive strings are the case attributes exist for.
- An `image` entity per container would make Home Assistant itself fetch every icon from a public CDN on the server
  side. Letting the browser do it keeps that cost and that third-party contact where the user can see it.
- Mapping `repo` to the device's `model` and the tag to `sw_version` was considered and dropped: device info is read
  when the entity is added, and the installed version already has its own sensor that stays current.
- Putting the picture on the power switch instead was dropped for the reason the state sensor exists at all — the
  switch collapses the state to on/off.

**Consequences:**

- `entity_picture` points at a third-party CDN (GitHub raw, jsDelivr). Every dashboard viewer's browser contacts it,
  and the picture stays blank for a browser without internet access. `resolve_icon` therefore accepts nothing but
  plain `http(s)` URLs.
- The attributes are not individually historized or graphable; anyone wanting that has to template them out.
- Which labels may reach an entity is an allow-list in `const.py` (`DOCKER_LABELS_KEPT`), because coordinator data ends
  up in the diagnostics download. A new label has to be added there deliberately.
- The device's `configuration_url` is read once, when the entity is first added: a container whose web interface moves
  to a different port updates the `web_ui_url` attribute immediately, but the device page's link follows on the next
  reload.

---

### Server-Hosted Guest Icons, Confirmed with a HEAD Probe

**Date:** 2026-08-15

**Context:** MOS ships the artwork it shows for Docker, LXC and VM guests as plain static files under its own web
root (`/docker_icons`, `/os_icons`, `/lxc_custom`), outside `/api/v1` and needing no token. Docker already surfaced an
icon via its MOS template, but that URL points at a public CDN a dashboard without internet access cannot load. LXC
and VMs had no icon at all. Which file a guest points at is a property of the guest (`custom_icon`/`distribution` for
LXC, `customIcon`/`icon` for VMs, camelCase), reported only by `/lxc/containers` and `/vm/machines` - neither field
appears on the `/usage` endpoints the coordinator already polls.

**Decision:** Add `coordinator/guest_icons.py` (`GuestIconCache`), which fetches the two configuration endpoints
separately from the regular poll, resolves each guest's candidate icon path, and confirms it with a HEAD request
before handing a URL to the frontend. Docker's `icon_url` now prefers this server-hosted copy over the template's CDN
URL, which stays as the fallback. The resolved URL rides the state sensor's `entity_picture`, the same place Docker's
existing icon already lived (see "Docker Template Metadata Rides on the Container State Sensor" above).

**Rationale:**

- A guest with no artwork answers 404, and an `entity_picture` that 404s renders as a broken image on every card
  showing that entity - visibly worse than no picture at all. The HEAD probe is what keeps a missing icon invisible
  instead of broken.
- Both halves of the lookup are cached, and for different reasons: which file a guest points at changes only when the
  guest is edited, while whether that file exists changes only when artwork is uploaded. A miss is re-checked after an
  hour so newly uploaded artwork appears without restarting Home Assistant; a hit is never re-checked, since a file
  the server already confirmed cannot stop existing in a way that matters here.
- The configuration endpoints are fetched rarely rather than folded into the regular poll: nothing on them changes
  every 30 seconds, and a guest the endpoint has not listed yet is retried at a floored rate rather than on every
  single poll, so a server that never lists a guest cannot turn into a request storm.
- A failed configuration fetch or a transport error on a probe never raises - it is reported as "no icon" and the
  previous cached configuration is kept. An icon is not worth taking a poll down over.
- _Which_ failure it was still decides what happens next, following the same split the coordinator applies to the
  resources it polls (see the exception hierarchy in `api/__init__.py`): a scope denial is permanent and the endpoint
  is dropped for the life of the entry, a 404 stays in the rotation so a MOS update needs no reload but loses the
  early-refetch trigger, and everything else is transient. Collapsing the three would leave a doomed request
  repeating at the 60-second floor forever - the exact outcome `forbidden_resources` exists to prevent.

**Consequences:**

- `MOSApiClient.root_url` now exists alongside the existing `/api/v1`-scoped base URLs, since the icon directories are
  addressed relative to the server's origin, not to either API base.
- A guest's resolved `icon_url` carries the configured host once it points at the server's own web root - unlike the
  Docker template fallback, which stays a public CDN URL. Diagnostics redacts it the same way as `web_ui_url`.
- LXC and VM sensors gained a `picture_fn` on their `EntityDescription`, mirroring the pattern `value_fn` already
  established, so only the state sensor (the one `picture_fn` is set on) carries a picture.
- These two endpoints sit outside the coordinator's `forbidden_resources`/`unsupported_resources` bookkeeping, which
  drives what gets polled and which entities go unavailable - no entity is backed by them, so joining it would be
  wrong. `guest_icon_sources` reports the same two facts for them in diagnostics instead.

---

### Container Devices Carry Their Kind in `model_id`

**Date:** 2026-08-16

**Context:** A dashboard card — in its own repository, not this one — wants to render "every Docker container on this
server" and to follow the list as containers come and go. The lifecycle half already works:
`async_setup_dynamic_entities` adds and removes entities and their devices as MOS's own lists change. The selection
half did not. Nothing on a container device said what kind of thing it was: `manufacturer` is `"MOS"` for all of them,
`model` was unset, and the only discriminator was the shape of the device `identifiers`
(`{entry_id}_docker_{name}` versus `_lxc_`, `_vm_`, `_disk_`, `_pool_`) or the English prefix in the display name.
Both are internal — one is a format we reserve the right to change, the other is the user's to rename.

**Decision:** Add a `MOSDeviceKind` enum in `const.py` and write its value to each container device's `model_id`:
`docker_container`, `compose_stack`, `lxc_container`, `virtual_machine`, `disk`, `storage_pool`, `ups`. Every platform
that builds entities for a device (sensor, binary_sensor, switch) passes the same kind through the new `device_kind`
argument on `MOSEntity`. The kinds MOS provides itself additionally get a human-readable `model` from
`DEVICE_KIND_MODEL_NAMES` ("Docker Container", "Compose Stack", "LXC Container", "Virtual Machine", "Storage Pool").
The server device is untouched — it is the MOS server and needs nothing to tell it apart.

**Rationale:**

- `model_id` is the one field on a device that is machine-readable by contract. `model` is a display string, the name
  is the user's, and `identifiers` carry a format that is ours alone. Home Assistant serializes `model_id` into the
  device registry's `dict_repr`, so it reaches the frontend in the `config/device_registry/list` call a card makes
  anyway, and `device_attr(id, 'model_id')` reaches it from a template.
- Splitting display name from identifier is the reason both fields exist. A card matching `model_id` is immune to
  `model` being reworded or localized later.
- Labels were the alternative and were rejected. They are not part of `DeviceInfo`, so an integration setting them
  means imperative label-registry writes in the dynamic-add path — the one place that currently performs no registry
  writes at all. Worse, labels are the _user's_ namespace: re-applying one the user deleted fights them on every
  reload, while applying it only once silently skips every container created afterwards, which is exactly the
  auto-sync property this was for. `label_id` also derives from a user-renamable name, making it a weaker anchor
  than `model_id`. Users remain free to label these devices themselves, on top.
- This does not reopen the rejected mapping from _Docker Template Metadata Rides on the Container State Sensor_.
  What was dropped there was putting a container's `repo` and image tag in `model`/`sw_version` — mutable per-container
  data in fields read once at entity construction. A kind is fixed for the life of the device.

**Consequences:**

- The `model_id` values are a public contract from here on. A card or template matching on them breaks if a value
  changes, so they are fixed once released; the `MOSDeviceKind` docstring says so.
- `DEVICE_KIND_MODEL_NAMES` deliberately omits `DISK` and `UPS`. Both are real hardware and `model` belongs to their
  actual model: the UPS fills it from its NUT driver (`MOSDeviceHardware`) and leaves it blank when the driver reports
  nothing, which `test_ups_device_omits_hardware_the_driver_does_not_report` pins down — a blanket `"UPS"` would
  destroy that "not reported" signal. A disk's real model is a sensor today and its device `model` stays empty; moving
  it onto the device would also drop `manufacturer: MOS`, which is wrong for third-party hardware anyway.
- `model` is not translatable — `DeviceInfo` can translate a device's name but not its model, matching how Home
  Assistant treats models everywhere else. The English strings are shown as-is.
- Every entity sharing a device must pass the same kind. They all describe one device, so a disagreement would be
  resolved by whichever entity registered last.

---

### Compose Stack Usage Has Its Own Option and Its Own Sum

**Date:** 2026-08-29

**Context:** A Compose stack is a device like a Docker container, and a dashboard covering both wants the same CPU and
memory fields from each. MOS reports neither for a stack. The figures exist only in the Docker Engine's stats
endpoint, which answers for one container at a time and takes about a second per call, and a stack's members are
generated containers (`compose_<stack>-<service>-1`) that appear only in the raw engine list.

**Decision:** Sum the running members' figures into per-stack `cpu_usage`, `memory_usage` and `memory_percent`
sensors, behind `enable_compose_stats` — a second option, off by default, separate from `enable_docker_stats`. Which
stacks are measured follows from `ComposeStatsContext`, the stack counterpart of `DockerStatsContext`. The percentage
is reported only when every measured member reports the same memory limit.

**Rationale:**

- The two options measure different amounts of work. A Docker container costs one request per device; a stack costs
  one per running service, so a handful of large stacks costs more than a long list of containers. Folding them into
  one toggle would sign a user up for the second bill on accepting the first.
- The engine stats endpoint answers for a generated member name exactly as it does for a MOS-managed container, so
  the collector needs no new client call — only a caller that decides which members are running, which the engine
  list already in the poll supplies.
- Only running members are measured. Docker answers for a stopped container with zeroes, which would read as an idle
  service rather than an absent one.
- CPU and used bytes add up because both are absolute amounts on the same host. A percentage does not: it needs a
  single budget, and members share one only when they are limited alike — the usual case, since Docker reports an
  unconstrained container as limited to the host's entire RAM. Where they differ there is no denominator, and the
  sensor reads unknown rather than authoritative-looking nonsense.

**Consequences:**

- A stack's stats sensors read unknown for one poll after a start or reload: the first refresh runs before any entity
  registers a context.
- Nothing is carried forward. A poll without the engine list, or one where every member's request fails, blanks the
  figures instead of holding the previous ones, which a reader cannot tell from live values.
- `enable_compose_stats` is a released option name from here on; renaming it silently resets the setting.

---

### Container Usage Is Read From MOS, and Reported as CPU and Bytes Only

**Date:** 2026-08-30

**Context:** MOS answers `/docker/mos/containers` and `/docker/mos/compose/stacks` with a `performance` block when
asked with `?performance=true`, carrying CPU and memory for each container and each stack. The alternative source,
the Docker Engine stats endpoint, charges one request per running container and reports on Docker's own scale, where
one fully-busy core is 100% and a four-core host tops out at 400%. MOS reports against the whole machine, so its
figure for the same container is smaller by the core count, and it sends no memory limit at all.

**Decision:** Prefer the `performance` block wherever a payload carries one and take its CPU figure unmodified. Report
memory as bytes only, with no percentage and no limit. The Engine path stays as the fallback for a server whose API
predates the parameter, selected per payload rather than by version.

**Rationale:**

- Docker CPU now reads on the same scale as the LXC and VM sensors beside it on the same device page, which take
  MOS's figure already. The integration reported two different scales before, which is not defensible once both are
  visible in one dashboard.
- Scaling MOS's figure back up by the core count would preserve the old values, but it encodes a guess about a
  formula the integration does not own; a change on the MOS side would silently distort every reading.
- A memory percentage needs a budget to divide by, and MOS reports none for any kind. Host RAM is the only denominator
  available, and against it every container on a NAS with room to spare reads as a fraction of a percent — a flat line
  that says less than the byte figure beside it. Portainer and Proxmox both ship a percentage, but both divide by the
  budget of the guest itself and expose that limit as its own sensor; neither shape is reachable here.
- Home Assistant ships the same reading for Supervisor add-ons, which are Docker containers, and disables it by default
  (`hassio/sensor.py`). A figure whose own source turns it off is a weak reason to keep an entity alive.
- An old server degrades on its own: the parameter is ignored rather than rejected, and the absent block selects the
  fallback per container, so no minimum MOS version has to be declared.

**Consequences:**

- Docker and Compose CPU values drop by the host's core count at the upgrade, and recorded history has a step in it.
- The `memory_percent` sensors are gone from Docker and Compose, along with their history.
  `async_remove_retired_entities` deletes the registry rows, without which Home Assistant would keep publishing them
  as unavailable forever.
- Should MOS ever report a per-guest memory limit, the sensor comes back against that limit rather than against host
  RAM, and all four kinds can carry it.
- Two sources have to be kept working for as long as the fallback exists, and `DOCKER_STATS_FIELDS` is the seam
  between them.
- `enable_docker_stats` and `enable_compose_stats` no longer guard any request cost on a current server. They still
  decide whether the sensors exist, which is now their only job.

---

### Container and Stack Usage Sensors Come With Their Category

**Date:** 2026-08-30

Supersedes _Compose Stack Usage Has Its Own Option and Its Own Sum_ in the part about the option; the summing it
describes is still what the fallback path does.

**Context:** `enable_docker_stats` and `enable_compose_stats` existed because usage cost one request per running
container, which is the only cost in this integration that scales with how much of the resource there is. Signing a
user up for that silently was the thing the options prevented. On a current server the figures arrive with the
container and stack lists and cost nothing; on an older one the request is paced and one-shot, so a hundred containers
add about fifteen seconds to a poll instead of a hundred.

**Decision:** Remove both options. The usage sensors are created whenever their category is, alongside state and the
rest.

**Rationale:**

- An option that guards a cost which no longer exists is a question the user cannot answer usefully, and every
  category would otherwise need one on the same reasoning.
- The per-entity control is the one that still does something: disabling a container's usage sensors drops it from
  the fallback poll through `DockerStatsContext`. That is finer-grained than the option ever was and needs no setting.
- The fallback path is bounded now. It was not when the options were introduced.

**Consequences:**

- Users who had the options off get the sensors, and on an older server the per-container requests that come with
  them.
- Two entities per container and per stack now exist by default, which is a larger recorder footprint on a host with
  many containers.
- The stored option values stay in `entry.options` and are ignored; nothing reads them.

---

### Usage Sensors Do Not Follow the Docker Engine Proxy

**Date:** 2026-08-31

**Context:** The container and stack usage sensors declared `docker_engine_containers` in `extra_resource_keys`, so
`entity/base.py` marked them unavailable whenever the proxy went stale. On the `performance` path that is simply
false — the figures come from `/docker/mos/containers` and `/docker/mos/compose/stacks`, and the proxy contributes
nothing. On the fallback path it was true, and it hid a defect rather than describing one: `DockerStatsCollector`
picks its targets from `container["state"]`, which `_carry_forward_docker_engine_state` keeps serving while the proxy
is down, and Docker answers for a container that has since stopped with zeroes.

**Decision:** Skip the Engine fallback entirely while `docker_engine_containers` is stale, then drop the declaration
from the four usage descriptions. `resource_keys` stays a static per-description declaration.

**Rationale:**

- Keyed on staleness rather than on a single failed poll: one aborted poll already carries the state forward and is
  not worth blanking over, and the 15-minute guard is the same threshold the sensors used before.
- The alternative — stamping each figure with its source and computing availability per poll — moves availability out
  of the entity descriptions and into coordinator data, for a path that only runs on servers predating the
  `performance` parameter.
- The state, health and counter entities keep the declaration. Those read the proxy on both paths.
- Verified end to end against a live server behind a proxy that failed only `GET /api/v1/docker/containers/json`:
  after the guard elapsed the usage sensors kept reporting on the `performance` path, and on the fallback path the
  collector issued no further requests.

**Consequences:**

- During a proxy outage the fallback path reports `unknown` rather than `unavailable` — "not measured" rather than
  "cannot be measured", the same state every other unmeasured container produces.
- A Compose stack blanks as soon as the proxy fails rather than when it goes stale: the raw engine list is never
  carried forward, so `_async_add_compose_stats` has nothing to pick members from. No guard of its own is needed,
  and adding one would be dead code.

---

### Guest Artwork Is Served Through Home Assistant, Not Fetched by the Browser

**Date:** 2026-09-07

**Context:** Both icon sources this integration resolves - the files on the MOS server's own web root (see
"Server-Hosted Guest Icons, Confirmed with a HEAD Probe" above) and the CDN URL in a container's MOS template (see
"Docker Template Metadata Rides on the Container State Sensor") - were published as absolute URLs on
`entity_picture`, which makes the browser rendering the dashboard the thing that has to reach them. That holds on the
local network and nowhere else: the MOS host is addressed by a LAN name or address that resolves to nothing from a
phone on mobile data, and it is addressed over plain `http`, which a browser showing a dashboard served over `https`
(Nabu Casa, any reverse proxy) blocks as mixed content. Reported from the field: Docker icons appear at home and are
blank everywhere else.

**Decision:** Add `icon_proxy.py`. Every entity that publishes a picture registers the URL the icon actually lives at
with a per-config-entry `MOSIconProxy` and publishes `/api/mos/icon/<entry id>/<token>` instead, where `token` is a
truncated SHA-256 of that URL. A `HomeAssistantView` serves that path: it looks the token up in the entry's proxy,
fetches the icon - through the API client for the server's own web root, through a verifying session for a CDN URL -
caches it in memory, and answers with the bytes. Coordinator data keeps the real URL; only what reaches the frontend
changes. `manifest.json` gains `"dependencies": ["http"]`.

**Rationale:**

- It is the only option that works for every way a dashboard is reached, including the two that are not the local
  network. Making the MOS server reachable from outside solves it only by exposing a NAS, and a VPN does not solve
  the mixed-content half at all.
- The proxy fetches **only** URLs an entity registered. A path that named its own target would be an open proxy into
  the network Home Assistant sits on, reachable without authentication - which is what the token being derived from
  the source URL rather than parsed out of the request prevents.
- The route carries no authentication because a browser sends none for an `<img>`: the config entry id in the path is
  what makes it unguessable. Signed paths (`async_sign_path`, what camera and media player artwork use) were the
  alternative and were dropped - they expire, so `entity_picture` would have to be rewritten on a timer, which writes
  a changed attribute into the recorder on every poll and defeats browser caching for a picture that never changes.
- Proxying the CDN icons too, rather than only the ones that are unreachable, means no dashboard viewer's browser
  contacts GitHub or jsDelivr any more, and icons appear on clients with no internet access at all. The cost is one
  request per icon per hour from Home Assistant.
- The fetch enforces two limits, because it happens on behalf of a request nobody authenticated: the body is capped
  at `ICON_PROXY_MAX_BYTES`, and a response that does not call itself an image is dropped - a reverse proxy's login
  page must never be served under a picture URL.
- Registration happens in `entity_picture`, which is a dict write; nothing is fetched until a browser asks.
- The response carries an `ETag` derived from the bytes and answers `304` to `If-None-Match`, so the hour the browser
  is told to cache for costs a header exchange to renew rather than every icon on the dashboard. A longer `max-age`
  was the alternative and is worse: the proxy path is derived from the _source URL_, so replacing the artwork behind
  it cannot change the URL, and a day-long `max-age` would leave every client that saw the old icon showing it for a
  day with no way to correct it. An hour bounds that, and the tag keeps the renewal cheap.

**Consequences:**

- `entity_picture` is now a Home Assistant path rather than the icon's own URL. Anything templating on that attribute
  to reach the source directly sees a different value; the picture itself is unchanged.
- Home Assistant now makes the requests the browsers used to make, so it needs to reach the CDN for a container whose
  only icon is a template URL. It already had to reach the MOS server.
- The view is registered once per Home Assistant, not per config entry, and is never unregistered - Home Assistant
  has no API for that. A request naming an entry that is unloaded, gone, or another integration's answers 404, as
  does one naming a token no entity has published.
- Setting up the `http` component in the test suite trips `NotAppKeyWarning` from Home Assistant's own
  `app["hass"]` line, which `filterwarnings = ["error"]` turns fatal, so `pyproject.toml` ignores that one warning.
- The icons are cached in memory per entry and bounded by `ICON_PROXY_MAX_CACHED`; the source URLs behind the tokens
  are not evicted, since dropping one would blank a picture on a page that is still open.

### Server-Wide Guest Counters Aggregate the Lists the Devices Are Built From

**Date:** 2026-09-10

**Context:** A dashboard asking "how many containers do I have, how many run, how many need an update" could only get
there by templating over every per-guest entity. For Docker, two payloads could answer it: MOS's own
`/docker/mos/containers`, which is what every Docker device here is built from, and the raw Docker Engine list
(`/containers/json?all=true`), which is fetched anyway and covers every container on the host - Compose stack members
and containers created outside MOS included.

**Decision:** Aggregate each guest list the integration already holds into counters on the server device, each group
behind the option that decides its guests get entities at all: `docker_containers_total` /
`docker_containers_running` / `docker_updates_available`, `compose_stacks_total` / `compose_stacks_running` /
`compose_updates_available`, `lxc_containers_total` / `lxc_containers_running`, and `vm_machines_total` /
`vm_machines_running`. The Docker running counter declares `docker_engine_containers` as an extra resource key and
the Compose update counter `docker_groups`; nothing else needs one.

**Rationale:**

- The counted set is exactly the set of devices the user sees. For Docker, a count that included Compose members
  would disagree with the device list without any way to reconcile the two, and a stack already reports its own
  members through `compose_container_count` and `compose_running_containers`.
- `update_available` exists only in MOS's container list. Counting containers from the engine list and updates from
  MOS's would make two counters that cannot be compared with each other.
- The engine list is merged into the container list and dropped every poll, so counting from it would mean deriving
  and storing the figures in the coordinator - state that only these sensors would ever read.
- Only two counters depend on a resource other than the list they aggregate. Letting each go unavailable when that
  resource goes stale keeps a proxy outage from reading as containers having stopped, and a failed group list from
  reading as no stack needing an update, while every counter that does not need them keeps answering.
- LXC and VM get no update counter. MOS tracks no image or template version for either, so there is no flag to
  count - not an omission to fill in later.

**Consequences:**

- A server whose containers are mostly Compose services reports a small Docker container count, with nothing on the
  entity saying so. `sensor/summary.py` states the scope for the next reader of the code.
- No counter answers "every container on the host". Adding one would put a second, larger number named "containers"
  next to the first; the host-wide figure would have to replace this scope rather than sit beside it.
- `update_available` counts only an explicit `True`. A guest MOS could not check is counted as neither pending nor
  current, which is a floor rather than an estimate.
- A stack counts as running on its own single flag, so a stack whose services disagree counts as running here - the
  same reading its per-stack state sensor gives.
- The totals carry no state class and so produce no long-term statistics; the running and update counters carry
  `MEASUREMENT`, on the grounds that how many guests run and how many need an update are worth a history while how
  many exist is a property of the setup.

### The Server Device Is Registered Before the Platforms, and Linked to by Id

**Date:** 2026-09-11

**Context:** Container devices hung off the server device with `via_device`, the identifier-based link. Home Assistant
2026.8 deprecated it and 2026.9 logs a warning for every call that still passes it, naming
`entity_utils/dynamic_entities.py` as the caller. `via_device_id` wants the server device's registry id, which no
entity can know while the server device is itself only a `DeviceInfo` built in the same setup pass.

**Decision:** Register the server device explicitly in `async_setup_entry`, before the platforms are forwarded, and
keep its registry id in `runtime_data.server_device_id`. Container devices pass that id as `via_device_id`. The
description of the server device lives in `entity_utils/server_device.py` and is used both for the registration and
as the `DeviceInfo` the server's own entities publish.

**Rationale:**

- The id exists only after registration, so something has to register the device before entity construction. Setup is
  the one place that runs before every platform.
- One description used twice keeps the device the entities describe and the device the entry registers from drifting
  apart.
- `via_device` resolves an identifier that is unique only within a config entry, which is why it is deprecated. The id
  is unambiguous, so the link no longer depends on Home Assistant preferring the right match.

**Consequences:**

- The server device exists as soon as the entry is set up, even before any entity is added. Area inheritance already
  ran after the first refresh, so it sees the same device it always did.
- `via_device_id` is validated: an unregistered id raises `DeviceInfoError` instead of silently leaving the device
  unlinked. `MOSData.server_device_id` is `None` until setup fills it in, and a container device built without it is
  registered with no via link rather than with a broken one.
- `AGENTS.md` no longer records a deviation from `blueprint.entities.instructions.md`; the rule there applies as
  written.

### The Newest Home Assistant Is Watched in CI, Not Pinned

**Date:** 2026-09-11

**Context:** The `via_device` deprecation reached a user's log before it reached this repository, because both the
test environment and the declared minimum are pinned to one release train. Raising the pin would have caught it, at
the price of cutting off every user still on the older train — for a deprecation that breaks nothing there.

**Decision:** Keep `hacs.json` and `requirements_test.txt` where they are, and add
`.github/workflows/ha-latest-check.yml`: a scheduled job that installs the newest
`pytest-homeassistant-custom-component`, runs the suite against it, and fails when the tests fail **or** when the log
carries a deprecation naming this integration.

**Rationale:**

- A deprecation is logged, not raised, so the suite stays green while it accumulates. Scanning the log for the
  integration's own domain is what turns it into a signal; asserting on the tests alone would not have caught this.
- The job is scheduled and never runs on a pull request, so a new Home Assistant release cannot block a merge. It is
  a report about the outside world, not a gate on the change in hand.
- The minimum version in `hacs.json` is a statement about users, not about this repository's tooling. It moves when
  the integration needs something a newer Home Assistant provides.

**Consequences:**

- A new Home Assistant release that deprecates something here turns the weekly run red, with the offending call sites
  in the job summary. Nobody has to be running a newer Home Assistant to notice.
- The job installs an unpinned dependency on purpose and is therefore not reproducible by design; a red run says what
  changed upstream, not that this repository changed.
- `script/ha-version-sync` still requires `hacs.json`, `requirements_test.txt` and `.devcontainer/.env` to name one
  release train. The job sidesteps that by keeping its environment in a separate venv and naming no version at all.

---

### The Card Ships Inside the Integration

**Date:** 2026-10-20

**Context:** The MOS NAS Card only works with this integration. Its request for a HACS default listing of its own
(hacs/default#10112) was closed: HACS lists a card that is paired with one integration by the same author as part
of that integration. The card is built with Node tooling in its own repository, which this repository's
Python-only tooling and template sync are not set up for.

**Decision:** Keep developing the card in `anym001/ha-mos-card` and commit its released bundle to
`custom_components/mos/www/mos-card.js`. `bundled_card.py` serves it and announces it with `add_extra_js_url`, not
as a Lovelace resource. The card's own HACS listing as a custom repository ends.

**Rationale:**

- One install gives the user the integration and the card in matching versions; there is no resource to add.
- `add_extra_js_url` works for dashboards in YAML mode, writes nothing into the user's resource collection and leaves
  nothing behind when the integration is removed. A Lovelace resource does none of the three.
- Moving the card's source here would mix Node and Python tooling in a repository synced from a Python template.

**Consequences:**

- The card no longer releases to users on its own: a card fix reaches them with the next integration release that
  carries its bundle.
- The bundle is minified, so its diff is unreadable in review; what a bundle change contains is reviewed in the card
  repository.
- The card is loaded on every frontend page, whether a dashboard uses it or not.
- An install that still has the card from HACS loads it twice. The bundled copy keeps the element, but an old copy
  (0.2.4 or earlier) still throws and lists the card twice in the picker, so the user has to remove it; the repair
  issue `separate_card_install` says so.
- The card defines its elements only once Home Assistant's `home-assistant` element exists: loaded this way, the
  bundle can run before the frontend swaps in its scoped custom element registry, and a definition in the native
  registry is never found.

---

### Develop the Card in This Repository

**Date:** 2026-10-24

**Context:** With the card shipping inside the integration (_The Card Ships Inside the Integration_), every card
change took four pull requests: the change and the release in `anym001/ha-mos-card`, then a sync of the released
bundle and the release here. The two bot pull requests open with `github.token`, start no CI and needed an admin
merge each. The `model_id` contract between the two sides lived in two repositories.

**Decision:** Move the card's source into `frontend/` and build the committed bundle from it. The card has no
release or version of its own; `anym001/ha-mos-card` is archived. This supersedes the part of _The Card Ships
Inside the Integration_ that kept the card in its own repository.

**Rationale:**

- A card change is one pull request and reaches users with the next integration release; a change to both sides of
  the `model_id` contract is one atomic pull request.
- One changelog and one version instead of two that only ever shipped together.
- The concern that stopped this before — Node next to Python tooling in a repository synced from a Python template —
  is contained: `frontend/` is an npm project of its own, like the root tooling, and template sync excludes it.
- Keeping the separate repository without its releases would have kept the sync step and its bot pull request.

**Consequences:**

- The minified bundle stays committed, because HACS installs the repository as it is. The `Card` workflow rebuilds
  it and fails when it differs, so source and bundle cannot drift — which relies on the build being deterministic.
- Two npm projects live in the repository, the root tooling and `frontend/`, each with its own lockfile.
- A Dependabot update that changes the bundle fails the `Card` workflow until the bundle is rebuilt on its branch.
- The card's history before the move stays in the archived repository; the import is a single commit, because
  replaying it here would put every old card feature into the next changelog.
- Trying a card change in the development instance takes a build and a restart.

---

### Ship the Card Bundle in a Release Zip Instead of Committing It

**Date:** 2026-12-03

**Context:** _Develop the Card in This Repository_ kept the minified bundle committed because HACS installed the
repository as it was, and the `Card` workflow failed whenever the committed bundle differed from a fresh build. Every
Dependabot update that changed the build output — rollup, tslib, Lit, `custom-card-helpers` — therefore failed CI
until someone rebuilt and committed the bundle on the bot's branch, which in turn stopped Dependabot from maintaining
that pull request.

**Decision:** Stop committing `custom_components/mos/www/mos-card.js`. The `Release Please` workflow builds it from
the release tag and attaches `mos.zip`, the contents of `custom_components/mos/`, to the release; `hacs.json` sets
`zip_release` so HACS installs that zip. This supersedes the part of _Develop the Card in This Repository_ that kept
the bundle committed.

**Rationale:**

- The bundle is derived from source and lockfile, so committing it only created a second copy that could go stale.
- Dependabot pull requests for the card's dependencies pass or fail on their own merits and can be merged unattended.
- A bot that rebuilds and commits the bundle on pull requests was rejected: it needs a write token in a job that
  runs third-party npm install scripts.
- The build runs in a job without write access; a separate job holding `contents: write` only uploads the zip.

**Consequences:**

- HACS installs releases only; installing a branch or commit through HACS, or copying `custom_components/mos` from
  the repository, yields the integration without the card (it logs a warning and the entities keep working).
- A release is created as a draft and published only once the zip is attached; if building or attaching fails, it stays
  a draft until the failed jobs are re-run.
- `script/develop` builds the bundle once when it is missing, and `tests/test_bundled_card.py` serves a stand-in.
- The shipped bundle is no longer visible in any pull request; what it contains is reviewed through the source diff.

---

### Sync From the Blueprint Only on Demand

**Date:** 2026-12-06

**Context:** The `Sync from Blueprint Template` workflow opened a pull request from
`jpawlowski/hacs.integration_blueprint` every week, later every month. Of seven such pull requests one was merged; the
rest were closed or left open. The last one (#165) touched 172 files, ran no CI because the workflow token starts none,
conflicted with `main`, failed three tests once merged and brought around 35 manual follow-up steps. Much of it serves
agents and tools this repository does not use, and this repository has diverged on purpose: the card in `frontend/`,
its own release job, a second npm project.

**Decision:** Drop the schedule from `template-sync.yml` and keep `workflow_dispatch`. Blueprint changes are adopted
selectively, when one is worth having, through a manually started sync or by porting the change by hand. #165 is closed
unmerged.

**Rationale:**

- The structure, tests, release flow and Home Assistant patterns are settled at 0.3.x; what the blueprint still adds
  is mostly tooling churn, and reviewing it each month cost more than it returned.
- A sync that cannot be merged without manual repair is a recurring chore, not a convenience.
- Keeping the workflow runnable by hand costs nothing and keeps the option open; deleting it and `.templatesyncignore`
  would make a later selective sync harder.

**Consequences:**

- Fixes and improvements to the blueprint's tooling no longer arrive on their own; someone has to look for them.
- `script/`, `.agents/` and `.devcontainer/` are now this repository's to maintain, even where they still match the
  blueprint.
- The blueprint's own ZIP release (`script/build` with a `build.post.sh` hook) is not adopted;
  _Ship the Card Bundle in a Release Zip Instead of Committing It_ stays this repository's mechanism.

---

### Update Entities Drive MOS's Own Upgrade Endpoints

**Date:** 2026-12-08

**Context:** The integration already exposed `update_available` as a binary sensor for Docker containers and Compose
stacks, but Home Assistant's Updates page only lists `update` platform entities, and only those can carry an install
button. Users asked for the same "update right from Home Assistant" experience the ha-unraid integration provides.

**Decision:** Add an `update` platform with one entity per Docker container and per Compose stack, following the
existing dynamic-entity pattern. The install button calls MOS's own upgrade endpoints — `POST /docker/mos/upgrade`
for a container, `POST /docker/mos/compose/stacks/{name}/upgrade` for a stack — not the raw Docker Engine proxy the
power switches use, because Docker has no single "upgrade container" operation; MOS pulls the latest image and
recreates the container itself. Both calls go through the coordinator's `_check_write_access("docker")` gate and
optimistically clear the update flag on success.

**Rationale:**

- The endpoints are the same ones the MOS web UI's "update" button drives, so behaviour matches what the server
  itself would do, including its `--remove-orphans` and dangling-image pruning on compose upgrades.
- Home Assistant derives an update entity's state by comparing `installed_version` against `latest_version` — there
  is no `update_available` property to set. MOS's boolean flag is therefore mapped onto the version pair the way
  ha-unraid maps its own: while an update is pending, `latest_version` reads `remote` when it differs from the
  installed version, falling back to the "Update available" marker; when no update is pending it mirrors
  `installed_version` (so the entity reports off); when the flag is absent the entity reports unknown. The real
  `local`/`remote` values stay on the version sensors.
- On a container, both versions are shown the way `docker images` shows them: a tag as is, a `sha256:` digest as its
  12-character short ID. When MOS reports no `local` image, `installed_version` falls back to the tag in `repo`
  (`latest` when it names none) and reads "unknown" only when that is missing too. Because a digest is not ordered,
  `version_is_newer` returns MOS's flag instead of Home Assistant's version comparison, which would read an all-digit
  short digest as a number and could report off while an update is pending.
- `release_url` comes from the image's `org.opencontainers.image.source` label, restricted to http(s) because the
  image author writes it; a GitHub repository links to its releases page.
- A stack has several images and MOS reports no single version pair for it, so its `installed_version` reads
  "unknown" — the state derivation needs a string to compare, and "unknown" is the honest value for a stack.
- Reusing `CONF_ENABLE_DOCKER`/`CONF_ENABLE_COMPOSE` keeps the new entities under the existing category switches
  instead of adding a fourth option.

**Consequences:**

- Update entities appear for every container and stack, whether or not an update is pending; Home Assistant only
  lists them in the Updates page while `update_available` is true.
- The upgrade call can take a while — MOS answers only after the pull and recreate finish, and a multi-service
  stack can take minutes — so it uses its own `CONTAINER_UPGRADE_TIMEOUT` (300 s) instead of the 30 s
  `CONTAINER_ACTION_TIMEOUT` used by start/stop.
- MOS redeploys a stack with `docker compose up -d`, which starts it even when it was stopped before the upgrade;
  the coordinator stops the stack again afterwards when MOS reported it as stopped, so an update never changes
  whether a stack runs. If that second stop fails, the upgrade still counts as done and the stack is left running.
- A constant "Update available" marker has a known limitation: once an update is skipped, Home Assistant's
  `skipped_version` reads "Update available", and a newer image reports the same marker, so the entity can go quiet
  instead of reporting on. It affects every stack, and only those containers whose `local` and `remote` are the same
  floating tag; containers with digests get a distinct `latest_version` per image, so a skipped one is not carried
  over to the next.
- A readonly token blocks the install button with the same `insufficient_write_permission` error as the switches.

## Future Considerations

### State Restoration

**Status:** Not yet implemented

Consider implementing state restoration for switches and configurable settings to maintain state across Home Assistant restarts when the external device is unavailable.

### Multi-Device Support

**Status:** Not yet implemented

Current architecture assumes single device per config entry. If multi-device support is needed, coordinator data structure will need redesign to map device ID → data.

### Polling vs. Push

**Status:** Uses polling

Currently implements polling-based updates. If the API supports webhooks or WebSocket, consider implementing push-based updates for real-time responsiveness.

---

## Decision Review

These decisions should be reviewed periodically (suggested: quarterly or when major features are added) to ensure they still serve the integration's needs.
