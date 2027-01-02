/** The detail card's logic: resolving one guest, reading its facts, and the shares and scales it draws. */
import { describe, expect, it } from 'vitest';

import {
  celsius,
  detailKind,
  poolDisks,
  resolveDevice,
  scaleTop,
  shareOf,
  stateFacts,
  versionStep,
} from '../src/detail';
import type { DeviceDetail } from '../src/detail';
import type { EntityRegistryEntry } from '../src/devices';
import {
  COMPOSE,
  COMPOSE_ENTITIES,
  COMPOSE_ENTITIES_NO_STATS,
  DISK,
  DOCKER,
  DOCKER_ENTITIES,
  LXC,
  POOL,
  SERVER,
  SERVER_TWO,
  device,
  entity,
} from './fixtures';

const DEVICES = [SERVER, DOCKER, COMPOSE, LXC, DISK];

const SERVER_MEMORY = entity({
  entity_id: 'sensor.pluto_memory_installed',
  device_id: SERVER.id,
  translation_key: 'memory_installed',
});

const VERSIONS = [
  entity({
    entity_id: 'sensor.pushbits_installed',
    device_id: DOCKER.id,
    translation_key: 'docker_installed_version',
  }),
  entity({ entity_id: 'sensor.pushbits_latest', device_id: DOCKER.id, translation_key: 'docker_latest_version' }),
  entity({
    entity_id: 'binary_sensor.pushbits_autostart',
    device_id: DOCKER.id,
    translation_key: 'docker_autostart',
  }),
];

const resolve = (id: string, entities: EntityRegistryEntry[], devices = DEVICES): DeviceDetail => {
  const guest = resolveDevice(devices, entities, id);

  if (typeof guest === 'string') {
    throw new Error(guest);
  }

  return guest;
};

describe('resolveDevice', () => {
  const docker = resolve(DOCKER.id, [SERVER_MEMORY, ...DOCKER_ENTITIES, ...VERSIONS, ...COMPOSE_ENTITIES]);

  it('finds every entity of a container', () => {
    expect(docker).toMatchObject({
      kind: 'docker_container',
      name: 'pushbits',
      state: { entity_id: 'sensor.pluto_docker_pushbits_state' },
      power: { entity_id: 'switch.pluto_docker_pushbits_power' },
      update: { entity_id: 'binary_sensor.pluto_docker_pushbits_update_available' },
      install: { entity_id: 'update.pluto_docker_pushbits_update' },
      installedVersion: { entity_id: 'sensor.pushbits_installed' },
      latestVersion: { entity_id: 'sensor.pushbits_latest' },
      autostart: { entity_id: 'binary_sensor.pushbits_autostart' },
      serverMemory: { entity_id: 'sensor.pluto_memory_installed' },
    });
  });

  it('watches every entity it found, once, and no other device', () => {
    const own = [SERVER_MEMORY, ...DOCKER_ENTITIES, ...VERSIONS].map((candidate) => candidate.entity_id);

    expect([...docker.entityIds].sort()).toEqual(own.sort());
  });

  it('lists CPU and memory first and a stack’s containers last', () => {
    const labels = (guest: DeviceDetail) => guest.metrics.map((metric) => metric.ref.label);

    expect(labels(resolve(COMPOSE.id, COMPOSE_ENTITIES))).toEqual(['cpu', 'memory', 'containers']);
    expect(labels(resolve(COMPOSE.id, COMPOSE_ENTITIES_NO_STATS))).toEqual(['containers']);
  });

  it('finds the autostart of a stack by its own key', () => {
    expect(resolve(COMPOSE.id, COMPOSE_ENTITIES).autostart?.entity_id).toBe(
      'binary_sensor.pluto_compose_media_autostart',
    );
  });

  it('copes with a guest that has no entities at all', () => {
    expect(resolve(LXC.id, [])).toMatchObject({ name: 'testlxc', metrics: [], problems: [], entityIds: [] });
  });

  it('names the server only where there is more than one', () => {
    const second = device({ id: 'x', model_id: 'disk', via_device_id: SERVER_TWO.id });

    expect(docker.serverName).toBeUndefined();
    expect(resolve(DOCKER.id, [], [...DEVICES, SERVER_TWO, second]).serverName).toBe('Pluto');
  });

  it('says why there is nothing to show', () => {
    const ups = device({ id: 'ups', model_id: 'ups', via_device_id: SERVER.id });
    const foreign = device({ id: 'lamp' });

    expect(resolveDevice(DEVICES, [], 'gone')).toBe('not_found');
    expect(resolveDevice([...DEVICES, ups], [], ups.id)).toBe('unsupported');
    expect(resolveDevice([...DEVICES, foreign], [], foreign.id)).toBe('unsupported');
  });
});

/** The sensors of a device as the integration names them, `<kind>_<key>` unless the key stands alone. */
const sensors = (deviceId: string, keys: string[], domain = 'sensor') =>
  keys.map((key) => entity({ entity_id: `${domain}.${deviceId}_${key}`, device_id: deviceId, translation_key: key }));

const disk = (id: string, serial: string | null) =>
  device({ id, name: `Pluto Disk ${id}`, model_id: 'disk', via_device_id: SERVER.id, serial_number: serial });

const SDA = disk('sda', 'S1');
const SDB = disk('sdb', 'S2');
const SDB_SENSORS = sensors('sdb', [
  'disk_power_status',
  'disk_usage',
  'disk_temperature',
  'disk_model',
  'disk_size',
  'disk_free_space',
  'disk_total_space',
]);
const STORAGE = [SERVER, SDB, SDA, POOL];

describe('detailKind', () => {
  it('recognizes the server by the devices that hang off it, as it has no model_id', () => {
    expect(detailKind(STORAGE, SERVER)).toBe('server');
    expect(detailKind([SERVER], SERVER)).toBeUndefined();
    expect(detailKind(STORAGE, undefined)).toBeUndefined();
  });
});

describe('resolveDevice on a disk', () => {
  const found = resolve('sdb', SDB_SENSORS, STORAGE);

  it('shows usage and temperature before the space left', () => {
    expect(found.metrics.map((metric) => metric.entity.entity_id)).toEqual([
      'sensor.sdb_disk_usage',
      'sensor.sdb_disk_temperature',
      'sensor.sdb_disk_free_space',
    ]);
    expect(found.metrics[2].over?.entity_id).toBe('sensor.sdb_disk_total_space');
  });

  it('lists what the disk is, and no disks of its own', () => {
    expect(found.facts.map((fact) => fact.ref.label)).toEqual(['model', 'size']);
    expect(found.disks).toEqual([]);
    expect(found.power).toBeUndefined();
  });
});

describe('resolveDevice on a pool', () => {
  const scrub = sensors(POOL.id, ['pool_scrub_running'], 'binary_sensor');
  const found = resolve(
    POOL.id,
    [...sensors(POOL.id, ['pool_usage', 'pool_free_space', 'pool_total_space', 'pool_type']), ...scrub, ...SDB_SENSORS],
    STORAGE,
  );

  it('finds its figures, its file system and the jobs it can run', () => {
    expect(found.metrics.map((metric) => metric.ref.label)).toEqual(['used', 'free']);
    expect(found.facts.map((fact) => fact.ref.label)).toEqual(['filesystem']);
    expect(found.activities.map((activity) => activity.ref.label)).toEqual(['scrub']);
  });

  it('watches the disks it may be made of', () => {
    expect(found.disks.map((one) => one.name)).toEqual(['sda', 'sdb']);
    expect(found.entityIds).toContain('sensor.sdb_disk_temperature');
  });

  it('tells data from parity disks by serial', () => {
    const { data, parity } = poolDisks(found.disks, { member_disk_serials: ['S2'], parity_disk_serials: ['S1'] });

    expect(data.map((one) => one.name)).toEqual(['sdb']);
    expect(data[0].temperature?.entity_id).toBe('sensor.sdb_disk_temperature');
    expect(parity.map((one) => one.name)).toEqual(['sda']);
  });

  it('keeps a line for a disk without a device', () => {
    expect(poolDisks(found.disks, { member_disk_serials: ['S9'] })).toEqual({
      data: [{ name: 'S9', serial: 'S9', problems: [] }],
      parity: [],
    });
  });

  it('matches no disk without a serial, and has none without attributes', () => {
    const [nameless] = resolve(POOL.id, [], [SERVER, POOL, disk('sdc', null)]).disks;

    expect(poolDisks([nameless], { member_disk_serials: ['S1'] }).data[0].name).toBe('S1');
    expect(poolDisks(found.disks, undefined)).toEqual({ data: [], parity: [] });
  });
});

describe('resolveDevice on the server', () => {
  const found = resolve(
    SERVER.id,
    [
      ...sensors(SERVER.id, [
        'cpu_temperature_max',
        'cpu_temperature',
        'memory_usage',
        'cpu_load',
        'boot_time',
        'mos_version',
        'hardware_temperature',
        'hardware_psu',
      ]),
      ...sensors(SERVER.id, ['ssh_enabled'], 'binary_sensor'),
      ...SDB_SENSORS,
    ],
    STORAGE,
  );

  it('shows its load and every temperature there is', () => {
    expect(found.kind).toBe('server');
    expect(found.metrics.map((metric) => metric.ref.label)).toEqual(['cpu', 'memory', 'temperature']);
    expect(found.cpuTemperatures.map((one) => one.translation_key)).toEqual(['cpu_temperature_max']);
    expect(found.hardware.map((one) => one.translation_key)).toEqual(['hardware_temperature', 'hardware_psu']);
    expect(found.disks.map((one) => one.name)).toEqual(['sda', 'sdb']);
  });

  it('knows its uptime, version and services, but no guest memory to compare with', () => {
    expect(found.bootTime?.translation_key).toBe('boot_time');
    expect(found.facts.map((fact) => fact.ref.label)).toEqual(['version']);
    expect(found.services.map((service) => service.ref.name)).toEqual(['SSH']);
    expect(found.serverMemory).toBeUndefined();
  });

  it('is never named a second time as its own server', () => {
    const second = device({ id: 'x', model_id: 'disk', via_device_id: SERVER_TWO.id });

    expect(resolve(SERVER.id, [], [...STORAGE, SERVER_TWO, second]).serverName).toBeUndefined();
  });
});

describe('resolveDevice on a server without any other device', () => {
  const sensor = entity({
    entity_id: 'sensor.cpu',
    device_id: SERVER.id,
    translation_key: 'cpu_load',
    platform: 'mos',
  });

  it('recognizes it by its entities', () => {
    expect(resolve(SERVER.id, [sensor], [SERVER]).kind).toBe('server');
  });

  it('still turns away a device of another integration', () => {
    expect(resolveDevice([SERVER], [{ ...sensor, platform: 'other' }], SERVER.id)).toBe('unsupported');
  });
});

describe('celsius', () => {
  const at = (state: string, unit: string) => celsius({ state, attributes: { unit_of_measurement: unit } });

  it('reads every unit Home Assistant offers', () => {
    expect(at('41', '°C')).toBe(41);
    expect(at('212', '°F')).toBe(100);
    expect(at('273.15', 'K')).toBe(0);
  });

  it('has nothing for a state that is no number', () => {
    expect(at('unavailable', '°C')).toBeUndefined();
    expect(at('', '°C')).toBeUndefined();
  });
});

describe('stateFacts', () => {
  it('reads a container', () => {
    expect(
      stateFacts({
        repo: 'ghcr.io/pushbits/server',
        network_mode: 'bridge',
        image_description: 'Push notifications',
        web_ui_url: 'http://10.0.1.30:8081/',
      }),
    ).toEqual({
      description: 'Push notifications',
      image: 'ghcr.io/pushbits/server',
      network: 'bridge',
      containers: [],
      images: [],
      webUiUrl: 'http://10.0.1.30:8081/',
    });
  });

  it('reads the members of a stack', () => {
    const facts = stateFacts({ containers: ['a-1', 'b-1'], images: ['busybox:latest'] });

    expect(facts.containers).toEqual(['a-1', 'b-1']);
    expect(facts.images).toEqual(['busybox:latest']);
  });

  it('reads the RAID level of a pool', () => {
    expect(stateFacts({ raid_level: 'raid1' }).raid).toBe('raid1');
  });

  it('drops what is not in the expected shape', () => {
    expect(stateFacts({ repo: 5, network_mode: ' ', containers: 'a-1', images: [null, 'x'] })).toMatchObject({
      image: undefined,
      network: undefined,
      containers: [],
      images: ['x'],
    });
    expect(stateFacts(undefined).containers).toEqual([]);
  });
});

describe('shareOf', () => {
  const size = (state: string, unit: string) => ({ state, attributes: { unit_of_measurement: unit } });

  it('compares across units', () => {
    expect(shareOf(size('512', 'MiB'), size('8', 'GiB'))).toBe(6.25);
    expect(shareOf(size('500', 'MB'), size('1', 'GB'))).toBe(50);
  });

  it('has no share without two sizes', () => {
    expect(shareOf(size('unavailable', 'MiB'), size('8', 'GiB'))).toBeUndefined();
    expect(shareOf(size('', 'MiB'), size('8', 'GiB'))).toBeUndefined();
    expect(shareOf(size('512', 'MiB'), undefined)).toBeUndefined();
    expect(shareOf(size('512', 'MiB'), size('0', 'GiB'))).toBeUndefined();
    expect(shareOf(size('512', 'bananas'), size('8', 'GiB'))).toBeUndefined();
  });

  it('never exceeds the whole', () => {
    expect(shareOf(size('9', 'GiB'), size('8', 'GiB'))).toBe(100);
  });
});

describe('versionStep', () => {
  it('names both versions where they differ', () => {
    expect(versionStep('1.20.2', '1.21.0')).toBe('1.20.2 → 1.21.0');
  });

  it('says nothing where they do not tell the update apart', () => {
    expect(versionStep('latest', 'latest')).toBeUndefined();
    expect(versionStep(undefined, '1.21.0')).toBeUndefined();
    expect(versionStep('1.20.2', undefined)).toBeUndefined();
  });
});

describe('scaleTop', () => {
  it('ends at the peak', () => {
    expect(scaleTop(42, true)).toBe(42);
    expect(scaleTop(310, false)).toBe(310);
  });

  it('does not blow an idle guest’s noise up to the full height', () => {
    expect(scaleTop(0.03, true)).toBe(5);
  });

  it('never ends at zero, which would divide by it', () => {
    expect(scaleTop(0, false)).toBe(1);
  });
});
