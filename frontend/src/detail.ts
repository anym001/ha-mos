/**
 * What the detail card knows about one guest: its entities, and the facts its
 * state sensor carries beside the state.
 *
 * Takes registry entries and plain values and returns plain values, so it runs
 * without a DOM. Which facts make up a guest's detail view follows the detail
 * card in AzAel76's ha-mos-card-addons (MIT).
 */
import {
  KIND_INFO,
  deviceDisplayName,
  entitiesByDevice,
  findInstallEntity,
  findMetricEntity,
  findPowerEntity,
  findProblemCandidates,
  findServerDevices,
  findStateEntity,
  findUpdateEntity,
  isMosDeviceKind,
  metricsForMode,
  resolveMetrics,
} from './devices';
import type { DeviceRegistryEntry, EntityRegistryEntry, MetricRef, MosDeviceKind, RowMetric } from './devices';
import { GUEST_KINDS } from './overview';

const ref = (translationKey: string, keySuffix: string, label: string, icon: string): MetricRef => ({
  translationKey,
  keySuffix,
  label,
  icon,
});

const INSTALLED_VERSION = ref('docker_installed_version', 'installed_version', 'version', 'mdi:tag');
const LATEST_VERSION = ref('docker_latest_version', 'latest_version', 'version', 'mdi:tag');
const SERVER_MEMORY = ref('memory_installed', 'memory_installed', 'memory', 'mdi:memory');

/** One guest, resolved against the registries. An entity the guest has none of is absent. */
export interface GuestDetail {
  readonly device: DeviceRegistryEntry;
  readonly kind: MosDeviceKind;
  /** The name without the server and kind the integration puts in front of it. */
  readonly name: string;
  /** The server's name, only where there is more than one to tell apart. */
  readonly serverName?: string;
  readonly state?: EntityRegistryEntry;
  readonly power?: EntityRegistryEntry;
  /** CPU and memory first, then a stack's running containers out of all. */
  readonly metrics: readonly RowMetric[];
  /** The memory installed in the server, which the guest's own is a share of. */
  readonly serverMemory?: EntityRegistryEntry;
  readonly installedVersion?: EntityRegistryEntry;
  readonly latestVersion?: EntityRegistryEntry;
  readonly update?: EntityRegistryEntry;
  readonly install?: EntityRegistryEntry;
  readonly autostart?: EntityRegistryEntry;
  readonly problems: readonly EntityRegistryEntry[];
  /** Every entity named above, for the card's re-render check. */
  readonly entityIds: readonly string[];
}

/** Why there is no guest to show. */
export type DetailMiss = 'not_found' | 'unsupported';

export function isGuestKind(value: unknown): value is MosDeviceKind {
  return isMosDeviceKind(value) && GUEST_KINDS.includes(value);
}

/** Resolve one device id into the guest behind it, or into the reason there is none. */
export function resolveGuest(
  devices: DeviceRegistryEntry[],
  entities: EntityRegistryEntry[],
  deviceId: string,
): GuestDetail | DetailMiss {
  const device = devices.find((candidate) => candidate.id === deviceId);

  if (!device) {
    return 'not_found';
  }

  const kind = device.model_id;

  if (!isGuestKind(kind)) {
    return 'unsupported';
  }

  const index = entitiesByDevice(entities);
  const own = index.get(device.id) ?? [];
  const servers = findServerDevices(devices);
  const server = servers.find((candidate) => candidate.id === device.via_device_id);
  const serverName = server && deviceDisplayName(server);
  const prefix = KIND_INFO[kind].stateTranslationKey.replace(/_state$/, '');
  const autostart = ref(`${prefix}_autostart`, 'autostart', 'autostart', 'mdi:power-settings');
  const auto = metricsForMode(kind, 'auto');
  const order = [...auto.filter((metric) => !metric.over), ...auto.filter((metric) => metric.over)];
  const isDocker = kind === 'docker_container';

  const found = {
    state: findStateEntity(own, kind),
    power: findPowerEntity(own, kind),
    serverMemory: server && findMetricEntity(index.get(server.id) ?? [], SERVER_MEMORY),
    installedVersion: isDocker ? findMetricEntity(own, INSTALLED_VERSION) : undefined,
    latestVersion: isDocker ? findMetricEntity(own, LATEST_VERSION) : undefined,
    update: findUpdateEntity(own, kind),
    install: findInstallEntity(own, kind),
    autostart: findMetricEntity(own, autostart, 'binary_sensor'),
  };
  const metrics = resolveMetrics(own, order);
  const problems = findProblemCandidates(own);
  const named = [...Object.values(found), ...metrics.flatMap(({ entity, over }) => [entity, over]), ...problems];

  return {
    ...found,
    device,
    kind,
    name: deviceDisplayName(device, serverName),
    serverName: servers.length > 1 ? serverName : undefined,
    metrics,
    problems,
    entityIds: [...new Set(named.flatMap((entity) => (entity ? [entity.entity_id] : [])))],
  };
}

/** What a guest is made of, as its state sensor describes it. */
export interface GuestFacts {
  readonly description?: string;
  /** The image a container was created from. */
  readonly image?: string;
  readonly network?: string;
  readonly containers: readonly string[];
  readonly images: readonly string[];
  readonly webUiUrl?: string;
}

const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value : undefined);

const list = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : [];

/** Read the facts off a state's attributes, which nothing has checked on the way from the server. */
export function guestFacts(attributes: Readonly<Record<string, unknown>> = {}): GuestFacts {
  return {
    description: text(attributes.image_description),
    image: text(attributes.repo),
    network: text(attributes.network_mode),
    containers: list(attributes.containers),
    images: list(attributes.images),
    webUiUrl: text(attributes.web_ui_url),
  };
}

/** The data size units Home Assistant offers for a sensor, in bytes. */
const UNIT_BYTES: Readonly<Record<string, number>> = {
  B: 1,
  kB: 1e3,
  MB: 1e6,
  GB: 1e9,
  TB: 1e12,
  KiB: 2 ** 10,
  MiB: 2 ** 20,
  GiB: 2 ** 30,
  TiB: 2 ** 40,
};

/** A reading as Home Assistant hands it over. */
export interface Reading {
  readonly state: string;
  readonly attributes: Readonly<Record<string, unknown>>;
}

const toBytes = (reading: Reading | undefined): number | undefined => {
  const factor = UNIT_BYTES[String(reading?.attributes.unit_of_measurement)];
  const value = reading?.state.trim() ? Number(reading.state) : NaN;

  return factor !== undefined && Number.isFinite(value) ? value * factor : undefined;
};

/**
 * How much of a total a size is, in percent.
 *
 * Compared in bytes, because Home Assistant lets the user pick a unit per
 * sensor: a container reports MiB where its server reports GiB.
 */
export function shareOf(part: Reading | undefined, total: Reading | undefined): number | undefined {
  const size = toBytes(part);
  const whole = toBytes(total);

  return size !== undefined && whole ? Math.min(100, (size / whole) * 100) : undefined;
}

/** The two versions of a waiting update, or undefined where they do not tell it apart. */
export function versionStep(installed: string | undefined, latest: string | undefined): string | undefined {
  return installed && latest && installed !== latest ? `${installed} → ${latest}` : undefined;
}

/** The least a percentage's scale covers. */
const MIN_PERCENT_TOP = 5;

/**
 * The top of a sparkline's scale: the peak of what it shows, because a guest
 * at 2 % would be a flat line on a scale to 100. A percentage's scale never
 * ends below 5, so an idle guest's noise does not fill the whole height.
 */
export function scaleTop(peak: number, percentage: boolean): number {
  return percentage ? Math.max(peak, MIN_PERCENT_TOP) : peak || 1;
}
