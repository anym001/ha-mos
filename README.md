# <picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/anym001/ha-mos/HEAD/custom_components/mos/brand/dark_icon.png"><img src="https://raw.githubusercontent.com/anym001/ha-mos/HEAD/custom_components/mos/brand/icon.png" alt="" width="42" height="42" align="top"></picture> MOS NAS

[![Tests](https://img.shields.io/github/actions/workflow/status/anym001/ha-mos/test.yml?label=Tests)](https://github.com/anym001/ha-mos/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/anym001/ha-mos?label=Release)](https://github.com/anym001/ha-mos/releases)
[![HACS](https://img.shields.io/badge/HACS-Default-41BDF5?logo=homeassistantcommunitystore&logoColor=white)](https://github.com/hacs/integration)

**See and control your [MOS](https://mos-official.net/) server in Home Assistant.** The integration monitors the system, its storage, containers and VMs, and lets you start and stop them.

| Server overview                                                                                                                                                                                        | Device list                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| <img src="https://raw.githubusercontent.com/anym001/ha-mos/HEAD/frontend/assets/overview-card-light.png" width="400" alt="Overview card with load, guests, storage, UPS and services of a MOS server"> | <img src="https://raw.githubusercontent.com/anym001/ha-mos/HEAD/frontend/assets/containers-light.png" width="400" alt="Card listing Docker containers and Compose stacks with start and stop buttons"> |

_Both dashboard cards ship with the integration, each with a light and a dark look._

## Features

- **Dashboard cards included:** a server overview, a device list and a detail view, nothing extra to install
- **System:** CPU, memory, temperatures, fans, voltages and service status
- **Storage:** usage and health of every pool, SMART warnings and power state of every disk
- **Docker, Compose stacks, LXC and VMs:** state and resource use, plus a switch to start and stop each one
- **Updates:** pending Docker and Compose updates appear on Home Assistant's Updates page and install from there
- **UPS:** status, load, battery and voltage
- **Easy setup:** configured entirely through the UI, no YAML
- **Only what you want:** every category can be turned off, and your API token's permissions are respected

What each of these covers in detail is listed under [Entities](#entities).

## Requirements

- MOS **0.5.1-beta** or later recommended — older versions work, but from 0.5.1-beta on the integration can see up front what a restricted token is allowed to read
- Create an [API token](https://docs.mos-official.net/docs/API/MOS-API-Overview)

## Installation

**MOS NAS** is in the HACS default store, so no custom repository is needed:

[![Open your Home Assistant instance and open a repository inside the Home Assistant Community Store.][hacs-repo-badge]][hacs-repo-link]

1. Open HACS, search for **MOS NAS** and click **Download** — or use the button above to go straight there
2. **Restart Home Assistant**
3. **Settings** → **Devices & Services** → **+ Add Integration** → search for "MOS NAS", or use this button:

[![Open your Home Assistant instance and start setting up a new integration.][config-flow-badge]][config-flow-link]

To install without HACS, download `mos.zip` from the [latest release](https://github.com/anym001/ha-mos/releases/latest), unzip it into `custom_components/mos/` in your Home Assistant configuration directory and restart.

### What setup asks for

Required: **Name**, **Host** and **API token**. Everything else is optional:

- **Port** — 80 (HTTP) or 443 (TLS), depending on the setting below
- **Use HTTPS** — off by default
- **Verify TLS certificate** — on by default

The name becomes the device name and keeps entity IDs apart if you add several servers. Create the API token in the MOS web UI under **User Settings → Admin API Tokens** — see [Security](#security) for how to scope it.

Home Assistant follows the form with a list of every device it just created, each with an area picker. You can fill in the **first row only** — the server itself — and skip the rest: the other devices take that area from it, and so does anything that appears later. Nothing there is mandatory, so skipping all of it is fine too.

Connection details can be changed later via **⋮** → **Reconfigure**, without removing the integration.

## Configuration

Click **Configure** on the integration to change these anytime — the integration reloads itself:

- **Update interval** — 30–3600 seconds between polls, 30 by default. Use the low end to track container/VM state closely; 5–30 minutes is plenty for slow-moving values like disk temperature or pool usage. Switches apply immediately, without waiting for the next poll.
- **Categories** — disks, pools, services, LXC, Docker, Compose stacks, VMs, hardware sensors, UPS. Each toggles independently and is on by default; a disabled category isn't fetched at all. System info and health (CPU, memory, swap) are always on.
- **Update entities** — on by default. Switch them off to keep pending Docker and Compose updates out of Home Assistant's Updates page; the update-available sensors and the card's update badge still report them, but nothing can be installed from Home Assistant then.

Every container and stack carries a CPU and a memory sensor. They change on every poll, so with many containers consider excluding them from the [`recorder`](https://www.home-assistant.io/integrations/recorder/). On a MOS server old enough that usage does not come with the container list, each running container also costs one request per poll — disabling a container's two usage sensors on its device page stops those requests for it.

## Companion Card

The [MOS NAS Card](https://github.com/anym001/ha-mos/blob/main/frontend/README.md) comes in three cards, all shipped with the integration:

- **MOS NAS Card** (`custom:mos-card`) lists the devices this integration creates — Docker/LXC containers, Compose stacks, VMs, disks, storage pools and the UPS — one row each, with start/stop, links and the server's load above them. It follows the devices as they come and go.
- **MOS NAS Overview** (`custom:mos-overview-card`) shows a server at a glance: load with its last hour, one tile per guest kind, the pools, the disks, the UPS and the services.
- **MOS NAS Detail** (`custom:mos-detail-card`) shows a single device in full: a container, stack or VM with its load, start/stop and a button for a waiting update, a pool with its disks, a disk, or the server with all its temperatures. It also fits a popup opened from the device list.

Once MOS NAS is set up, add any of them to a dashboard; all are in the card picker. There is nothing to download and no resource to add. Their options are documented in the [card's README](https://github.com/anym001/ha-mos/blob/main/frontend/README.md#configuration).

**Installed the card separately before?** Remove **MOS NAS Card** in HACS, or — for a manual install — delete `mos-card.js` from `<config>/www/` and its entry under **Settings → Dashboards → Resources**. Otherwise the browser loads two copies, and Home Assistant shows a repair notice under **Settings → Repairs** until the old copy is gone.

## Entities

- **System monitoring** — version, build, kernel, architecture, CPU, live CPU load/temperature, memory and swap, plus how much RAM Docker, LXC, VMs and the cache each hold
- **Storage** — usage, free/used/total space, health and scrub/balance/parity status per pool; power/temperature status, SMART warnings, model, size, usage and space per disk
- **Services** — Docker, VM, SSH, Samba, NFS, Tailscale and Netbird status
- **LXC, Docker and VMs** — per-item CPU/memory, state, versions, update-available, autostart, plus a switch to start/stop it
  - The server's own icon is the state sensor's picture — served through Home Assistant, so it shows on any dashboard, not only one opened on the local network
  - Docker containers also get a web link, image metadata, a health sensor, and an update entity that installs the pending update from Home Assistant's own Updates page
  - Docker containers also carry the group they are sorted into in MOS, with its icon or picture (`group`, `group_id`, `group_index`, `group_icon`, `group_picture` on the state sensor)
- **Docker Compose stacks** — one device per stack, not per service: running state, how many of its containers are up out of how many, the images they run, the CPU and memory its services use together, update-available, autostart, a web link
  - A health flag trips when any one service fails its healthcheck
  - A switch starts or stops the whole stack, and an update entity installs the pending update from Home Assistant's own Updates page. MOS offers no per-service action, so neither does this.
- **Hardware sensors** — fan speed/percentage, temperature and voltage readings, one entity per reading
- **UPS** — on its own device: status, load, battery and voltage readings, plus one binary sensor per NUT status flag; created once a UPS answers, so a server without one gets none
- **Token permissions respected** — every write action checks your API token's scope first

Entities are spread across four platforms:

- **`sensor`** — system info and health, pool usage and space, disk power/temperature/model/size, LXC/Docker/VM resources and state, Compose stack state and container counts, server-wide counters per guest kind, hardware sensors, UPS readings
- **`binary_sensor`** — service status, pool health and maintenance operations, disk SMART, container/VM state, Docker container and Compose stack health, Compose stack update/autostart, UPS power/battery flags
- **`switch`** — LXC container, Docker container, Compose stack and VM power
- **`update`** — Docker container and Compose stack updates, with an install button that upgrades them on the MOS server from Home Assistant's Updates page

Disks, pools, LXC/Docker containers, Compose stacks, VMs and the UPS each get their **own device**, linked to the server device, so you can enable or disable one of them from its device page instead of hunting through a single long entity list. They follow your server: a container you delete in MOS takes its entities with it, and a new one appears on its own within a poll or two.

**A disk in a btrfs pool spanning several disks shows the whole pool's space**, not its own share — MOS reports every member that way. Don't add those disks up; read the pool's sensors instead. The pool's usage sensor names its btrfs profile in `raid_level` and its disks in `member_disk_serials`, the serial numbers shown on the disks' device pages.

**Entities only appear for what your MOS version can answer.** Each MOS release adds endpoints, and the integration asks for all of them. A server that doesn't have one yet says so, which counts as an answer rather than a failure: those entities are left out, the log names them once, and nothing else is affected. The request goes out on every poll anyway, so after a MOS update the matching entities appear on their own within a poll or two — no version numbers to look up, nothing to reload. Switch the category off in the options if you would rather it stopped asking.

## Security

**Give the token only the access it needs.** MOS tokens come in three modes. **Full** grants far more than this integration touches. **Read-only** blocks writes. **Custom** sets the level per resource and is the best fit:

| Resource | Level             | Needed for                                                                        |
| -------- | ----------------- | --------------------------------------------------------------------------------- |
| `mos`    | `read`            | System info, services, hardware sensors — required                                |
| `system` | `read`            | CPU load, memory and swap — required                                              |
| `disks`  | `read`            | Disk entities, if the category is enabled                                         |
| `pools`  | `read`            | Pool entities, if the category is enabled                                         |
| `lxc`    | `read` or `write` | LXC entities — `write` only for the power switch                                  |
| `docker` | `read` or `write` | Docker container and Compose stack entities — `write` only for the power switches |
| `vm`     | `read` or `write` | VM entities — `write` only for the power switch                                   |
| `nut`    | `read`            | UPS entities, if the category is enabled                                          |

A row can be missing on an older server: a resource only appears in this list once that MOS version has the matching endpoint. There is nothing to grant and nothing to fix then — the missing endpoint is handled as described [above](#entities), and the row shows up in the token dialog once MOS is updated.

Everything else stays at `none` — `auth`, `iscsi`, `users`, `shares`, `cron`, `terminal`. `auth` included: MOS lets a token read its own permission scope whatever its `auth` level says. Entities are only created for what the token can read, so a narrow token costs nothing beyond the categories you left out; `mos` or `system` at `none` leaves nothing to show at all.

**Icons are served by Home Assistant, not fetched by your browser.** The picture on a container, stack, LXC guest or VM points at `/api/mos/icon/<config entry id>/<token>` on your Home Assistant, which fetches the artwork from MOS (or, for a container whose only icon is the one in its MOS template, from a public CDN) and caches it. Two consequences worth knowing:

- The route carries **no authentication** — a browser sends none when it loads an `<img>`. The config entry id in the path is a random 32-character identifier and is what keeps the URL unguessable; anyone who has the full URL can load that one picture without logging in. Nothing else is reachable through it: the proxy only ever fetches URLs the integration itself published, so the path cannot be pointed at anything on your network.
- No dashboard viewer's browser contacts GitHub or jsDelivr for a container icon any more. Home Assistant makes those requests instead — once per icon per hour — which also means the icons appear on a client with no internet access at all.

**Prefer HTTPS.** Plain HTTP is the default, and it sends the API token in clear text with every poll. Turn on **Use HTTPS** during setup or later via **⋮** → **Reconfigure**, and leave **Verify TLS certificate** on unless the server presents a self-signed certificate.

**Diagnostics are redacted, but not anonymous.** Removed: the API token, hostname, API URLs, disk serials/UUIDs, IP/MAC addresses (including a Docker container's published interface), resolved container web links and icon URLs, and the token's own ID/name.

Kept, because connection problems can't be diagnosed without them: container/VM/pool names, disk/CPU models, MOS version, entity IDs, your device names and areas, port/TLS settings, Docker port numbers, and — from a container's labels — only the web link and the standard image title/description/source. Skim it before attaching it to a public issue.

## Troubleshooting

**Entities went unavailable.** Usually the server is unreachable or restarting; the integration retries on its own and recovers without any action.

**Only _some_ entities went unavailable.** One endpoint has been failing on its own while the rest of the server answers fine. A short outage costs nothing — those entities keep their last values and the integration retries every poll. Once an endpoint has been failing for more than fifteen minutes _and_ across at least three polls, its entities switch to unavailable rather than go on showing readings that stopped updating then; the log names the resource. Nothing is deleted, so history, custom names and automations survive, and everything comes back on its own the moment the endpoint answers again. At long update intervals the threshold stretches — at the 3600 second maximum it is three failed polls, so about two hours.

**Reauthentication prompt.** Appears once the server has rejected the token for at least five minutes _and_ on three consecutive polls — enter a new token under **Settings** → **Devices & Services**. Both conditions have to hold, so neither a brief rejection during a server reboot nor a couple of unlucky polls on a long update interval costs you a valid token. This holds while the integration is starting up too: it retries setup rather than asking for a token straight away.

**Some entities are missing.** Most likely the API token is scoped and cannot read that category. The integration skips what the token isn't allowed to read and keeps everything else working, and logs a warning naming the affected categories. Grant the token read access in the MOS web UI under **User Settings → Admin API Tokens**, then reload the integration. A missing permission never causes a reauthentication prompt — a new token with the same scope wouldn't change anything.

**A container or guest has no icon.** Either MOS hosts no artwork for it — normal for a container created outside MOS, and the integration checks before pointing at a file, so a missing icon stays invisible rather than showing as a broken image — or Home Assistant could not fetch it. Since Home Assistant fetches every icon itself, a container whose only icon is the CDN URL in its MOS template needs Home Assistant to reach that CDN; the ones MOS hosts itself keep working regardless. Debug logging names the URL that failed.

**Debug logging.**

```yaml
logger:
  default: info
  logs:
    custom_components.mos: debug
```

**A switch reports missing permissions.** The API token has no write access to that resource. Create one with write access to `lxc`, `docker` or `vm` and enter it via **⋮** → **Reconfigure**.

**Diagnostics.** **Settings** → **Devices & Services** → **MOS NAS** → **⋮** → **Download diagnostics** writes a JSON file with connection settings, coordinator status, the token's permissions and the created devices and entities. Credentials and identifying details are redacted — [Security](#security) says what is and isn't.

## Contributing

Bug reports and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md). Please report security issues privately, as described in [SECURITY.md](SECURITY.md). The repository ships a complete dev environment (Home Assistant, Python 3.14, all tooling):

- **GitHub Codespaces:** **Code** → **Codespaces** → **Create codespace on main** — see [docs/development/CODESPACES.md](docs/development/CODESPACES.md)
- **Locally:** open the repository in VS Code with the Dev Containers extension → **Reopen in Container**
- Then: `script/develop` (Home Assistant on <http://localhost:8123>), `script/check`, `script/test`

Branching model, commit conventions and the release process are in [CONTRIBUTING.md](CONTRIBUTING.md); architecture and design decisions in [docs/development/](docs/development/).

> **Note — Transparency:** This integration was developed with the help of AI coding agents (GitHub Copilot, Claude and others). It follows Home Assistant Core standards, but AI-generated code may not be reviewed and tested to the same extent as hand-written code. If something behaves unexpectedly, please [open an issue](../../issues). What this means for contributions is written down in [AI_POLICY.md](AI_POLICY.md).

## License

[MIT](LICENSE). You may use, change and share the integration.

Copyright (C) 2026 anym001

---

Built with [Claude Code](https://claude.com/claude-code)

[config-flow-badge]: https://my.home-assistant.io/badges/config_flow_start.svg
[config-flow-link]: https://my.home-assistant.io/redirect/config_flow_start/?domain=mos
[hacs-repo-badge]: https://my.home-assistant.io/badges/hacs_repository.svg
[hacs-repo-link]: https://my.home-assistant.io/redirect/hacs_repository/?owner=anym001&repository=ha-mos&category=integration
