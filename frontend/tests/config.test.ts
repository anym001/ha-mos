/**
 * Config validation, defaults, and the editor's two filter lines.
 *
 * The parity test at the end is the one that matters most: the editor showing a
 * switch as off while the card behaves as on is invisible until someone opens
 * the editor, saves, and finds their card has quietly changed.
 */
import { describe, expect, it } from 'vitest';

import {
  CARD_DEFAULTS,
  DETAIL_DEFAULTS,
  DETAIL_EDITOR_FIELDS,
  DETAIL_TOGGLES,
  EDITOR_HEADER_FIELDS,
  EDITOR_SECTIONS,
  MAX_COLUMNS,
  OVERVIEW_DEFAULTS,
  OVERVIEW_TOGGLES,
  TOGGLES,
  foldFilter,
  normalizeConfig,
  normalizeDetailConfig,
  normalizeOverviewConfig,
  patternsToText,
  textToPatterns,
  visibleDetailFields,
  visibleEditorFields,
} from '../src/config';
import { MOS_DEVICE_KINDS, ROW_SORTS, SECONDARY_INFO_MODES } from '../src/devices';
import type { MosCardConfig } from '../src/types';

const base = { type: 'custom:mos-card' } as MosCardConfig;

describe('normalizeConfig validation', () => {
  it('rejects nothing at all', () => {
    expect(() => normalizeConfig(undefined as unknown as MosCardConfig)).toThrow(/configuration/i);
  });

  it('rejects kinds that are not a list', () => {
    expect(() => normalizeConfig({ ...base, kinds: 'docker_container' } as unknown as MosCardConfig)).toThrow(/list/i);
  });

  it('rejects an empty kinds list rather than rendering an empty card', () => {
    expect(() => normalizeConfig({ ...base, kinds: [] })).toThrow(/empty/i);
  });

  it('names the unknown kind it found', () => {
    expect(() =>
      normalizeConfig({ ...base, kinds: ['docker_container', 'toaster'] } as unknown as MosCardConfig),
    ).toThrow(/toaster/);
  });

  it.each([...ROW_SORTS])('accepts the sort %s', (sort) => {
    expect(() => normalizeConfig({ ...base, sort })).not.toThrow();
  });

  it.each([...SECONDARY_INFO_MODES])('accepts the secondary info %s', (secondary_info) => {
    expect(() => normalizeConfig({ ...base, secondary_info })).not.toThrow();
  });

  it.each(['newest', '', 'NAME'])('rejects the sort %o', (sort) => {
    expect(() => normalizeConfig({ ...base, sort } as unknown as MosCardConfig)).toThrow(/sort/i);
  });

  it.each([0, -1, 1.5, '3'])('rejects max_rows %o', (max_rows) => {
    expect(() => normalizeConfig({ ...base, max_rows } as unknown as MosCardConfig)).toThrow();
  });

  it.each([0, MAX_COLUMNS + 1, 2.5])('rejects columns %o', (columns) => {
    expect(() => normalizeConfig({ ...base, columns } as unknown as MosCardConfig)).toThrow();
  });

  it('accepts every column the styles cover', () => {
    for (let columns = 1; columns <= MAX_COLUMNS; columns += 1) {
      expect(() => normalizeConfig({ ...base, columns })).not.toThrow();
    }
  });

  it('stops at two columns, the widest a card ever gets being about 500 px', () => {
    // Three was offered once and rendered as two, which is an option lying
    // about what it does. Pinned so it does not come back by way of a bigger
    // MAX_COLUMNS without the styles and the measurement behind it.
    expect(MAX_COLUMNS).toBe(2);
    expect(() => normalizeConfig({ ...base, columns: 3 })).toThrow(/columns/i);
  });
});

describe('normalizeConfig defaults', () => {
  it('shows all six kinds when none are named', () => {
    expect(normalizeConfig(base).kinds).toEqual([...MOS_DEVICE_KINDS]);
  });

  it('opens the more-info dialog on tap', () => {
    expect(normalizeConfig(base).tap_action).toEqual({ action: 'more-info' });
  });

  it('leaves the config alone where it speaks', () => {
    const config = normalizeConfig({ ...base, show_icon: false, sort: 'state', kinds: ['disk'] });

    expect(config.show_icon).toBe(false);
    expect(config.sort).toBe('state');
    expect(config.kinds).toEqual(['disk']);
  });

  it('keeps a false the caller set, rather than treating it as absent', () => {
    expect(normalizeConfig({ ...base, show_problem: false }).show_problem).toBe(false);
    expect(normalizeConfig({ ...base, show_update: false }).show_update).toBe(false);
  });

  it('adds no key the config did not ask for and the defaults do not name', () => {
    const config = normalizeConfig(base);

    expect(config.filter).toBeUndefined();
    expect(config.max_rows).toBeUndefined();
    expect(config.title).toBeUndefined();
    expect(config.server).toBeUndefined();
  });

  it('shows a fault unasked and hides nothing unasked', () => {
    const config = normalizeConfig(base);

    expect(config.show_problem).toBe(true);
    expect(config.hide_unavailable).toBe(false);
    expect(config.confirm_stop).toBe(false);
  });

  it('does not share the kinds array between two cards', () => {
    // The expected length is captured first on purpose. Reading
    // `MOS_DEVICE_KINDS.length` after the pop compares the mutated array with
    // itself, which passes even when every card shares one array.
    const expected = MOS_DEVICE_KINDS.length;
    const first = normalizeConfig(base);
    const second = normalizeConfig(base);

    first.kinds?.pop();

    expect(second.kinds).toHaveLength(expected);
    expect(second.kinds).not.toBe(first.kinds);
    expect(MOS_DEVICE_KINDS).toHaveLength(expected);
  });
});

describe('patternsToText and textToPatterns', () => {
  it('shows a list as one line and reads it back', () => {
    expect(patternsToText(['*arr', 'plex'])).toBe('*arr, plex');
    expect(textToPatterns('*arr, plex')).toEqual(['*arr', 'plex']);
  });

  it('shows a bare string, which the config also allows', () => {
    expect(patternsToText('arr')).toBe('arr');
  });

  it('shows nothing for nothing', () => {
    expect(patternsToText(undefined)).toBe('');
    expect(textToPatterns(undefined)).toEqual([]);
    expect(textToPatterns('')).toEqual([]);
  });

  it('drops blanks and stray whitespace rather than storing them', () => {
    expect(textToPatterns('  a ,, b  ,')).toEqual(['a', 'b']);
    expect(textToPatterns('   ')).toEqual([]);
  });

  it('round-trips a list unchanged', () => {
    const patterns = ['*arr', 'plex', 'home?age'];

    expect(textToPatterns(patternsToText(patterns))).toEqual(patterns);
  });
});

describe('foldFilter', () => {
  it('keeps no filter at all when both lines are empty', () => {
    expect(foldFilter('', '')).toBeUndefined();
    expect(foldFilter(undefined, undefined)).toBeUndefined();
    expect(foldFilter('  ', ' , ')).toBeUndefined();
  });

  it('keeps only the half that was filled in', () => {
    expect(foldFilter('*arr', '')).toEqual({ include: ['*arr'] });
    expect(foldFilter('', 'test')).toEqual({ exclude: ['test'] });
  });

  it('keeps both when both are filled in', () => {
    expect(foldFilter('*arr, plex', 'test')).toEqual({ include: ['*arr', 'plex'], exclude: ['test'] });
  });
});

describe('editor and card defaults', () => {
  const booleanDefaults = Object.entries(CARD_DEFAULTS)
    .filter(([, value]) => typeof value === 'boolean')
    .map(([name]) => name);

  it('offers a switch for every boolean the card has', () => {
    expect([...TOGGLES].sort()).toEqual([...booleanDefaults].sort());
  });

  it('offers no switch for an option the card does not have', () => {
    for (const option of TOGGLES) {
      expect(CARD_DEFAULTS).toHaveProperty(option);
    }
  });

  it('gives the editor the same answer the card acts on', () => {
    const config = normalizeConfig(base) as Record<string, unknown>;

    for (const [option, value] of Object.entries(CARD_DEFAULTS)) {
      expect(config[option]).toBe(value);
    }
  });

  it('starts every switch where the card behaves, not where it looks tidy', () => {
    // The three that are off are off for a reason, and flipping one silently
    // would change what an existing dashboard renders.
    expect(CARD_DEFAULTS.confirm_stop).toBe(false);
    expect(CARD_DEFAULTS.hide_unavailable).toBe(false);
    expect(CARD_DEFAULTS.show_server_summary).toBe(false);
    expect(CARD_DEFAULTS.compact).toBe(false);
    expect(CARD_DEFAULTS.show_problem).toBe(true);
    expect(CARD_DEFAULTS.show_update).toBe(true);
  });
});

describe('editor sections', () => {
  const placed = [...EDITOR_HEADER_FIELDS, ...EDITOR_SECTIONS.flatMap((section) => section.fields)];
  const options = [
    ...TOGGLES,
    'title',
    'server',
    'kinds',
    'filter_include',
    'filter_exclude',
    'max_rows',
    'columns',
    'sort',
    'secondary_info',
    'tap_action',
    'hold_action',
    'double_tap_action',
  ];

  it('places every option in the editor exactly once', () => {
    expect([...placed].sort()).toEqual([...options].sort());
  });

  it('gives no section the name of an option', () => {
    for (const section of EDITOR_SECTIONS) {
      expect(options).not.toContain(section.name);
    }
  });

  it('hides a switch whose parent is off', () => {
    const fields = ['group_docker_containers', 'collapse_groups', 'show_server_summary', 'show_history'];

    expect(visibleEditorFields(fields, { group_docker_containers: false, show_server_summary: false })).toEqual([
      'group_docker_containers',
      'show_server_summary',
    ]);
  });

  it('shows a switch once its parent is on', () => {
    const fields = ['collapse_groups', 'show_history'];

    expect(visibleEditorFields(fields, { group_docker_containers: true, show_server_summary: true })).toEqual(fields);
  });

  it('reads an absent parent as its default', () => {
    expect(visibleEditorFields(['collapse_groups', 'show_history', 'sort'], {})).toEqual(['sort']);
  });
});

describe('normalizeOverviewConfig', () => {
  it('turns every section on by default', () => {
    expect(normalizeOverviewConfig({ type: 'custom:mos-overview-card' })).toMatchObject(OVERVIEW_DEFAULTS);
  });

  it('keeps what the config sets', () => {
    expect(normalizeOverviewConfig({ type: 'x', show_ups: false }).show_ups).toBe(false);
  });

  it('rejects a switch that is not a boolean', () => {
    expect(() => normalizeOverviewConfig({ type: 'x', show_ups: 'no' as unknown as boolean })).toThrow('show_ups');
  });

  it('takes a history of 1 to 24 hours', () => {
    expect(normalizeOverviewConfig({ type: 'x', history_hours: 24 }).history_hours).toBe(24);
    expect(() => normalizeOverviewConfig({ type: 'x', history_hours: 0 })).toThrow('0');
    expect(() => normalizeOverviewConfig({ type: 'x', history_hours: 25 })).toThrow('25');
  });

  it('opens the dialog of a pool and leaves the server alone unless told otherwise', () => {
    expect(normalizeOverviewConfig({ type: 'x' })).toMatchObject({
      pool_tap_action: { action: 'more-info' },
      server_tap_action: { action: 'none' },
    });
    expect(normalizeOverviewConfig({ type: 'x', pool_tap_action: { action: 'none' } }).pool_tap_action).toEqual({
      action: 'none',
    });
  });

  it('has a switch in the editor for every default', () => {
    const switches = Object.entries(OVERVIEW_DEFAULTS).filter(([, value]) => typeof value === 'boolean');

    expect([...OVERVIEW_TOGGLES].sort()).toEqual(switches.map(([option]) => option).sort());
  });
});

describe('normalizeDetailConfig', () => {
  const base = { type: 'custom:mos-detail-card', device_id: 'abc' };

  it('fills in every default and opens the dialog on a tap', () => {
    expect(normalizeDetailConfig(base)).toEqual({
      ...DETAIL_DEFAULTS,
      ...base,
      tap_action: { action: 'more-info' },
    });
  });

  it('asks before stopping unless told otherwise', () => {
    expect(normalizeDetailConfig(base).confirm_stop).toBe(true);
    expect(normalizeDetailConfig({ ...base, confirm_stop: false }).confirm_stop).toBe(false);
  });

  it('takes a config without a device, which the card answers with a hint', () => {
    expect(() => normalizeDetailConfig({ type: 'x' })).not.toThrow();
  });

  it('takes the options of the card it replaces that it does not know', () => {
    expect(() =>
      normalizeDetailConfig({
        ...base,
        containers_list_style: 'chips',
        cpu_temp_detail_style: 'bar',
        pool_disk_detail: 'basic',
      }),
    ).not.toThrow();
  });

  it.each([0, 25, NaN, '3'])('rejects %s hours of history', (hours) => {
    expect(() => normalizeDetailConfig({ ...base, history_hours: hours as number })).toThrow('history_hours');
  });

  it('rejects a switch that is not a boolean', () => {
    expect(() => normalizeDetailConfig({ ...base, show_stats: 'no' as unknown as boolean })).toThrow('show_stats');
  });
});

describe('the detail editor', () => {
  it('has a switch for every boolean default', () => {
    const booleans = Object.entries(DETAIL_DEFAULTS).filter(([, value]) => typeof value === 'boolean');

    expect([...DETAIL_TOGGLES].sort()).toEqual(booleans.map(([option]) => option).sort());
  });

  it('offers every option', () => {
    expect(DETAIL_EDITOR_FIELDS).toEqual(expect.arrayContaining(Object.keys(DETAIL_DEFAULTS)));
    expect(visibleDetailFields(undefined, {})).toEqual([...DETAIL_EDITOR_FIELDS]);
  });

  it('leaves out what a kind has nothing to show for', () => {
    const elsewhere = ['show_pool_disks', 'show_hardware_sensors'];

    expect(visibleDetailFields('compose_stack', {})).toEqual(
      DETAIL_EDITOR_FIELDS.filter((field) => !elsewhere.includes(field)),
    );
    expect(visibleDetailFields('storage_pool', {})).toContain('show_pool_disks');
    expect(visibleDetailFields('server', {})).toContain('show_hardware_sensors');
    expect(visibleDetailFields('disk', {})).not.toContain('confirm_stop');
    expect(visibleDetailFields('docker_container', {})).not.toContain('show_containers');
    expect(visibleDetailFields('docker_container', {})).toContain('show_update_button');
    expect(visibleDetailFields('virtual_machine', {})).not.toContain('show_update_button');
  });

  it('leaves out what a switched-off parent makes pointless', () => {
    expect(visibleDetailFields(undefined, { show_history: false })).not.toContain('history_hours');
    expect(visibleDetailFields(undefined, { show_stats: false })).not.toContain('history_hours');
    expect(visibleDetailFields(undefined, { show_power_toggle: false })).not.toContain('confirm_stop');
  });
});
