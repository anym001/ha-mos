/** The detail card's logic: resolving one guest, reading its facts, and the shares and scales it draws. */
import { describe, expect, it } from 'vitest';

import { guestFacts, resolveGuest, scaleTop, shareOf, versionStep } from '../src/detail';
import type { GuestDetail } from '../src/detail';
import type { EntityRegistryEntry } from '../src/devices';
import {
  COMPOSE,
  COMPOSE_ENTITIES,
  COMPOSE_ENTITIES_NO_STATS,
  DISK,
  DOCKER,
  DOCKER_ENTITIES,
  LXC,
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

const resolve = (id: string, entities: EntityRegistryEntry[], devices = DEVICES): GuestDetail => {
  const guest = resolveGuest(devices, entities, id);

  if (typeof guest === 'string') {
    throw new Error(guest);
  }

  return guest;
};

describe('resolveGuest', () => {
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
    const labels = (guest: GuestDetail) => guest.metrics.map((metric) => metric.ref.label);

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
    expect(resolveGuest(DEVICES, [], 'gone')).toBe('not_found');
    expect(resolveGuest(DEVICES, [], DISK.id)).toBe('unsupported');
    expect(resolveGuest(DEVICES, [], SERVER.id)).toBe('unsupported');
  });
});

describe('guestFacts', () => {
  it('reads a container', () => {
    expect(
      guestFacts({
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
    const facts = guestFacts({ containers: ['a-1', 'b-1'], images: ['busybox:latest'] });

    expect(facts.containers).toEqual(['a-1', 'b-1']);
    expect(facts.images).toEqual(['busybox:latest']);
  });

  it('drops what is not in the expected shape', () => {
    expect(guestFacts({ repo: 5, network_mode: ' ', containers: 'a-1', images: [null, 'x'] })).toMatchObject({
      image: undefined,
      network: undefined,
      containers: [],
      images: ['x'],
    });
    expect(guestFacts(undefined).containers).toEqual([]);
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
