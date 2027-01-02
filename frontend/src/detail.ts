/**
 * What the detail card knows about one device: its entities, and the facts its
 * state sensor carries beside the state.
 *
 * Takes registry entries and plain values and returns plain values, so it runs
 * without a DOM. What makes up a device's detail view follows the detail card
 * in AzAel76's ha-mos-card-addons (MIT).
 */
import {
  KIND_INFO,
  SERVER_BOOT_TIME,
  SERVER_FACTS,
  SERVER_METRICS,
  deviceDisplayName,
  entitiesByDevice,
  findActivities,
  findInstallEntity,
  findMetricEntity,
  findPowerEntity,
  findProblemCandidates,
  findServerDevices,
  findServices,
  findStateEntity,
  findUpdateEntity,
  isMosDeviceKind,
  metricsForMode,
  resolveMetrics,
  selectMosDevices,
} from './devices';
import type {
  DeviceRegistryEntry,
  EntityRegistryEntry,
  MetricRef,
  MosDeviceKind,
  RowMetric,
  ServiceRef,
} from './devices';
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

/** What the card tells apart: the device kinds, and the server they hang off, which has no `model_id`. */
export type DetailKind = Exclude<MosDeviceKind, 'ups'> | 'server';

const [DISK_USAGE, DISK_TEMPERATURE] = KIND_INFO.disk.metrics.auto;

/** The measurements of the kinds that do not run; a guest's are the ones its row shows. */
const METRICS: Partial<Record<DetailKind, readonly MetricRef[]>> = {
  disk: [
    DISK_USAGE,
    DISK_TEMPERATURE,
    {
      ...ref('disk_free_space', 'free_space', 'free', 'mdi:database-outline'),
      over: ref('disk_total_space', 'total_space', 'total', 'mdi:database'),
    },
  ],
  storage_pool: [ref('pool_usage', 'usage', 'used', 'mdi:harddisk'), ...KIND_INFO.storage_pool.metrics.auto],
  server: SERVER_METRICS,
};

/** Sensors whose state is a fact about the device; `label` is a key under `detail.`. */
const FACTS: Partial<Record<DetailKind, readonly MetricRef[]>> = {
  disk: [
    ref('disk_model', 'model', 'model', 'mdi:tag'),
    ref('disk_type', 'type', 'type', 'mdi:tag'),
    ref('disk_size', 'size', 'size', 'mdi:tag'),
  ],
  storage_pool: [ref('pool_type', 'type', 'filesystem', 'mdi:tag')],
  server: SERVER_FACTS,
};

/** The ones beside `cpu_temperature`, which is among the measurements. */
const CPU_TEMPERATURES: readonly MetricRef[] = ['cpu_temperature_average', 'cpu_temperature_max'].map((key) =>
  ref(key, key, 'temperature', 'mdi:thermometer'),
);

/** The `translation_key` prefix of the sensors MOS names itself, such as a mainboard's or a PSU's. */
const HARDWARE_PREFIX = 'hardware_';

/** One physical disk, as a line of the pool it backs or of the server it sits in. */
export interface DiskDetail {
  readonly name: string;
  readonly serial?: string;
  readonly state?: EntityRegistryEntry;
  readonly usage?: EntityRegistryEntry;
  readonly temperature?: EntityRegistryEntry;
  readonly model?: EntityRegistryEntry;
  readonly size?: EntityRegistryEntry;
  readonly problems: readonly EntityRegistryEntry[];
}

/** One device, resolved against the registries. An entity the device has none of is absent. */
export interface DeviceDetail {
  readonly device: DeviceRegistryEntry;
  readonly kind: DetailKind;
  /** The name without the server and kind the integration puts in front of it. */
  readonly name: string;
  /** The server's name, only where there is more than one to tell apart. */
  readonly serverName?: string;
  readonly state?: EntityRegistryEntry;
  readonly power?: EntityRegistryEntry;
  /** What has a course first, then the figures that are one out of a total. */
  readonly metrics: readonly RowMetric[];
  /** The memory installed in the server, which a guest's own is a share of. */
  readonly serverMemory?: EntityRegistryEntry;
  readonly installedVersion?: EntityRegistryEntry;
  readonly latestVersion?: EntityRegistryEntry;
  readonly update?: EntityRegistryEntry;
  readonly install?: EntityRegistryEntry;
  readonly autostart?: EntityRegistryEntry;
  /** Binary sensors that may be reporting a fault; the state says which of them do. */
  readonly problems: readonly EntityRegistryEntry[];
  /** Binary sensors that are on while a long job runs, such as a scrub. */
  readonly activities: readonly RowMetric[];
  readonly facts: readonly RowMetric[];
  /** The server's disks, for the server itself and for a pool to pick its own from; empty otherwise. */
  readonly disks: readonly DiskDetail[];
  readonly bootTime?: EntityRegistryEntry;
  readonly services: readonly RowMetric<ServiceRef>[];
  readonly cpuTemperatures: readonly EntityRegistryEntry[];
  /** The sensors MOS names itself, of every sort; their state says which are temperatures. */
  readonly hardware: readonly EntityRegistryEntry[];
  /** Every entity above, for the card's re-render check. */
  readonly entityIds: readonly string[];
}

/** Why there is no device to show. */
export type DetailMiss = 'not_found' | 'unsupported';

export function isGuestKind(value: unknown): value is Exclude<MosDeviceKind, 'ups'> {
  return isMosDeviceKind(value) && GUEST_KINDS.includes(value);
}

/** What kind of thing a device is to the card; undefined for the UPS and for a device that is not from MOS. */
export function detailKind(
  devices: DeviceRegistryEntry[],
  device: DeviceRegistryEntry | undefined,
): DetailKind | undefined {
  const kind = device?.model_id;

  if (isMosDeviceKind(kind)) {
    return kind === 'ups' ? undefined : kind;
  }

  return findServerDevices(devices).some((server) => server.id === device?.id) ? 'server' : undefined;
}

/** Keep only what was found; a lookup that came up empty has nothing to watch. */
const idsOf = (entities: ReadonlyArray<EntityRegistryEntry | undefined>): string[] => [
  ...new Set(entities.flatMap((entity) => (entity ? [entity.entity_id] : []))),
];

const metricEntities = (metrics: readonly RowMetric[]) => metrics.flatMap(({ entity, over }) => [entity, over]);

function metricRefs(kind: DetailKind): readonly MetricRef[] {
  const own = METRICS[kind];

  if (own || kind === 'server') {
    return own ?? [];
  }

  const auto = metricsForMode(kind, 'auto');

  return [...auto.filter((metric) => !metric.over), ...auto.filter((metric) => metric.over)];
}

function resolveDisks(
  devices: DeviceRegistryEntry[],
  index: Map<string, EntityRegistryEntry[]>,
  server: DeviceRegistryEntry,
): DiskDetail[] {
  const [model, , size] = FACTS.disk ?? [];

  return selectMosDevices(devices, ['disk'], server.id)
    .map((disk): DiskDetail => {
      const own = index.get(disk.id) ?? [];

      return {
        name: deviceDisplayName(disk, deviceDisplayName(server)),
        serial: disk.serial_number ?? undefined,
        state: findStateEntity(own, 'disk'),
        usage: findMetricEntity(own, DISK_USAGE),
        temperature: findMetricEntity(own, DISK_TEMPERATURE),
        model: findMetricEntity(own, model),
        size: findMetricEntity(own, size),
        problems: findProblemCandidates(own),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** Resolve one device id into everything the card draws, or into the reason there is nothing to draw. */
export function resolveDevice(
  devices: DeviceRegistryEntry[],
  entities: EntityRegistryEntry[],
  deviceId: string,
): DeviceDetail | DetailMiss {
  const device = devices.find((candidate) => candidate.id === deviceId);

  if (!device) {
    return 'not_found';
  }

  const index = entitiesByDevice(entities);
  const own = index.get(device.id) ?? [];
  // With every guest, disk, pool and UPS switched off in the integration, no device points to the server.
  const isLoneServer = !device.model_id && own.some((entity) => entity.platform === 'mos');
  const kind = detailKind(devices, device) ?? (isLoneServer ? 'server' : undefined);

  if (!kind) {
    return 'unsupported';
  }

  const isServer = kind === 'server';
  const isGuest = isGuestKind(kind);
  const isDocker = kind === 'docker_container';
  const servers = findServerDevices(devices);
  const server = isServer ? device : servers.find((candidate) => candidate.id === device.via_device_id);
  const serverName = server && !isServer ? deviceDisplayName(server) : undefined;

  const found = {
    state: isServer ? undefined : findStateEntity(own, kind),
    power: isGuest ? findPowerEntity(own, kind) : undefined,
    serverMemory: isGuest && server ? findMetricEntity(index.get(server.id) ?? [], SERVER_MEMORY) : undefined,
    installedVersion: isDocker ? findMetricEntity(own, INSTALLED_VERSION) : undefined,
    latestVersion: isDocker ? findMetricEntity(own, LATEST_VERSION) : undefined,
    update: isGuest ? findUpdateEntity(own, kind) : undefined,
    install: isGuest ? findInstallEntity(own, kind) : undefined,
    autostart: isGuest ? findMetricEntity(own, autostartRef(kind), 'binary_sensor') : undefined,
    bootTime: isServer ? findMetricEntity(own, SERVER_BOOT_TIME) : undefined,
  };
  const metrics = resolveMetrics(own, metricRefs(kind));
  const facts = resolveMetrics(own, FACTS[kind] ?? []);
  const problems = findProblemCandidates(own);
  const activities = isServer ? [] : findActivities(own, kind);
  const services = isServer ? findServices(own) : [];
  const disks = server && (isServer || kind === 'storage_pool') ? resolveDisks(devices, index, server) : [];
  const cpuTemperatures = isServer ? CPU_TEMPERATURES.flatMap((metric) => findMetricEntity(own, metric) ?? []) : [];
  const hardware = isServer ? own.filter((entity) => entity.translation_key?.startsWith(HARDWARE_PREFIX)) : [];

  return {
    ...found,
    device,
    kind,
    name: deviceDisplayName(device, serverName),
    serverName: servers.length > 1 ? serverName : undefined,
    metrics,
    facts,
    problems,
    activities,
    services,
    disks,
    cpuTemperatures,
    hardware,
    entityIds: idsOf([
      ...Object.values(found),
      ...metricEntities(metrics),
      ...metricEntities(facts),
      ...metricEntities(activities),
      ...metricEntities(services),
      ...problems,
      ...cpuTemperatures,
      ...hardware,
      ...disks.flatMap((disk) => [disk.state, disk.usage, disk.temperature, disk.model, disk.size, ...disk.problems]),
    ]),
  };
}

function autostartRef(kind: MosDeviceKind): MetricRef {
  const prefix = KIND_INFO[kind].stateTranslationKey.replace(/_state$/, '');

  return ref(`${prefix}_autostart`, 'autostart', 'autostart', 'mdi:power-settings');
}

/** The disks behind a pool, data and parity apart. */
export interface PoolDisks {
  readonly data: readonly DiskDetail[];
  readonly parity: readonly DiskDetail[];
}

/**
 * Pick a pool's disks by the serials its usage sensor lists.
 *
 * A serial without a device, as with the integration's disks switched off,
 * keeps its line under the serial itself rather than going missing.
 */
export function poolDisks(disks: readonly DiskDetail[], attributes: Readonly<Record<string, unknown>> = {}): PoolDisks {
  const pick = (serials: unknown): DiskDetail[] =>
    list(serials).map(
      (serial) => disks.find((disk) => disk.serial === serial) ?? { name: serial, serial, problems: [] },
    );

  return { data: pick(attributes.member_disk_serials), parity: pick(attributes.parity_disk_serials) };
}

/** What a device is made of, as the attributes of its state sensor describe it. */
export interface StateFacts {
  readonly description?: string;
  /** The image a container was created from. */
  readonly image?: string;
  readonly network?: string;
  /** A btrfs pool's RAID level. */
  readonly raid?: string;
  readonly containers: readonly string[];
  readonly images: readonly string[];
  readonly webUiUrl?: string;
}

const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value : undefined);

const list = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : [];

/** Read the facts off a state's attributes, which nothing has checked on the way from the server. */
export function stateFacts(attributes: Readonly<Record<string, unknown>> = {}): StateFacts {
  return {
    description: text(attributes.image_description),
    image: text(attributes.repo),
    network: text(attributes.network_mode),
    raid: text(attributes.raid_level),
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

/** The degrees Celsius of a reading in any unit Home Assistant offers for a temperature. */
export function celsius(reading: Reading): number | undefined {
  const value = reading.state.trim() ? Number(reading.state) : NaN;

  if (!Number.isFinite(value)) {
    return undefined;
  }

  switch (reading.attributes.unit_of_measurement) {
    case '°F':
      return ((value - 32) * 5) / 9;
    case 'K':
      return value - 273.15;
    default:
      return value;
  }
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
