/**
 * The card's configuration: its defaults, its validation, and the two
 * conversions the editor needs.
 *
 * Kept out of the component on purpose. Defaults and validation are the one
 * part of the config that both the card and its editor have to agree on — the
 * editor showing a switch as off while the card behaves as on is a bug class of
 * its own — and a single exported object is a stronger guarantee of that than
 * two lists that have to be kept in step. It is also all pure, so it can be
 * tested without a DOM.
 */
import { MOS_DEVICE_KINDS, ROW_SORTS, SECONDARY_INFO_MODES, isMosDeviceKind } from './devices';
import type { MosDeviceKind, NameFilter } from './devices';
import type { DetailKind } from './detail';
import { GUEST_KINDS } from './overview';
import type { MosCardConfig, MosDetailCardConfig, MosOverviewCardConfig } from './types';
import { localize } from './localize/localize';

/**
 * The largest `columns` the layout has styles for.
 *
 * Two, because Home Assistant gives a card about 500 px and no dashboard on a
 * default install makes it wider — `--ha-view-sections-column-max-width`
 * defaults to `500px` and masonry caps at the same figure. Three columns were
 * offered once and could not be reached: they rendered as two, which is the
 * responsive fallback working and an option that lies about what it does.
 */
export const MAX_COLUMNS = 2;

/**
 * What the card does when the config says nothing.
 *
 * Read by both `setConfig` and the editor's form data, so there is one answer
 * to "what is this option when untouched" rather than two.
 */
export const CARD_DEFAULTS = {
  group_by_kind: true,
  group_docker_containers: false,
  collapse_groups: false,
  sort: 'name',
  secondary_info: 'none',
  show_server_summary: false,
  show_history: false,
  show_services: false,
  show_icon: true,
  show_state: true,
  show_link: true,
  show_power: true,
  confirm_stop: false,
  show_problem: true,
  columns: 1,
  compact: false,
  show_update: true,
  hide_unavailable: false,
} as const satisfies Partial<MosCardConfig>;

/**
 * The boolean options, in the order the editor offers them.
 *
 * Lives beside the defaults rather than in the editor so the two cannot drift:
 * a boolean added to `CARD_DEFAULTS` and forgotten here would be a card option
 * with no switch, which the tests catch by comparing the two lists.
 */
export const TOGGLES = [
  'group_by_kind',
  'group_docker_containers',
  'collapse_groups',
  'compact',
  'show_server_summary',
  'show_history',
  'show_services',
  'show_icon',
  'show_state',
  'show_link',
  'show_power',
  'confirm_stop',
  'show_problem',
  'show_update',
  'hide_unavailable',
] as const satisfies readonly (keyof typeof CARD_DEFAULTS)[];

/** The editor fields that stay in view above the folding sections. */
export const EDITOR_HEADER_FIELDS = ['title', 'server', 'kinds'] as const;

/**
 * The editor's folding sections, in order, with the fields each one holds.
 *
 * A field belongs to exactly one section — the tests check that against
 * `TOGGLES` and the header, so an option cannot fall out of the editor.
 */
export const EDITOR_SECTIONS = [
  {
    name: 'selection',
    icon: 'mdi:filter-variant',
    fields: ['filter_include', 'filter_exclude', 'hide_unavailable'],
  },
  {
    name: 'layout',
    icon: 'mdi:format-list-group',
    fields: ['group_by_kind', 'group_docker_containers', 'collapse_groups', 'sort', 'max_rows', 'columns', 'compact'],
  },
  {
    name: 'summary',
    icon: 'mdi:server',
    fields: ['show_server_summary', 'show_history', 'show_services'],
  },
  {
    name: 'rows',
    icon: 'mdi:eye',
    fields: ['show_icon', 'show_state', 'secondary_info', 'show_link', 'show_power', 'show_problem', 'show_update'],
  },
  {
    name: 'actions',
    icon: 'mdi:gesture-tap',
    fields: ['confirm_stop', 'tap_action', 'hold_action', 'double_tap_action'],
  },
] as const;

/** A switch the card only reads while another one is on. */
const EDITOR_REQUIRES: Readonly<Record<string, (typeof TOGGLES)[number]>> = {
  collapse_groups: 'group_docker_containers',
  show_history: 'show_server_summary',
};

/**
 * The fields of a section worth offering for the given form data.
 *
 * A switch that would change nothing is hidden rather than shown disabled; its
 * value stays in the config, so it applies again once its parent is back on.
 */
export function visibleEditorFields(fields: readonly string[], data: Readonly<Record<string, unknown>>): string[] {
  return fields.filter((field) => {
    const parent = EDITOR_REQUIRES[field];

    return !parent || (data[parent] ?? CARD_DEFAULTS[parent]) === true;
  });
}

/**
 * Check a config and fill in what it leaves out.
 *
 * Throws on anything the card cannot render, with a message naming the value —
 * Lovelace shows it in place of the card, so it is the only chance to explain
 * what went wrong.
 */
export function normalizeConfig(config: MosCardConfig): MosCardConfig {
  if (!config) {
    throw new Error(localize('common.invalid_configuration'));
  }

  if (config.kinds !== undefined) {
    if (!Array.isArray(config.kinds)) {
      throw new Error(localize('errors.kinds_not_a_list'));
    }

    const unknown = config.kinds.filter((kind) => !isMosDeviceKind(kind));

    if (unknown.length) {
      throw new Error(`${localize('errors.unknown_kind')}: ${unknown.join(', ')}`);
    }

    if (!config.kinds.length) {
      throw new Error(localize('errors.no_kinds'));
    }
  }

  if (config.sort !== undefined && !ROW_SORTS.includes(config.sort)) {
    throw new Error(`${localize('errors.unknown_sort')}: ${config.sort}`);
  }

  if (config.secondary_info !== undefined && !SECONDARY_INFO_MODES.includes(config.secondary_info)) {
    throw new Error(`${localize('errors.unknown_secondary_info')}: ${config.secondary_info}`);
  }

  if (config.max_rows !== undefined && (!Number.isInteger(config.max_rows) || config.max_rows < 1)) {
    throw new Error(`${localize('errors.bad_max_rows')}: ${config.max_rows}`);
  }

  if (
    config.columns !== undefined &&
    (!Number.isInteger(config.columns) || config.columns < 1 || config.columns > MAX_COLUMNS)
  ) {
    throw new Error(`${localize('errors.bad_columns')}: ${config.columns}`);
  }

  return {
    kinds: [...MOS_DEVICE_KINDS],
    ...CARD_DEFAULTS,
    tap_action: { action: 'more-info' },
    ...config,
  };
}

/** The filter's list form as one editable line. */
export function patternsToText(value: string | readonly string[] | undefined): string {
  if (value === undefined) {
    return '';
  }

  return (typeof value === 'string' ? [value] : value).join(', ');
}

/** One editable line back to a list, dropping blanks and stray whitespace. */
export function textToPatterns(value: unknown): string[] {
  return String(value ?? '')
    .split(',')
    .map((pattern) => pattern.trim())
    .filter(Boolean);
}

/**
 * The editor's two filter lines folded back into one config key.
 *
 * Returns nothing when both are empty, so an untouched card keeps no `filter`
 * at all rather than an empty object Lovelace would write into the YAML.
 */
export function foldFilter(includeText: unknown, excludeText: unknown): NameFilter | undefined {
  const include = textToPatterns(includeText);
  const exclude = textToPatterns(excludeText);

  if (!include.length && !exclude.length) {
    return undefined;
  }

  return {
    ...(include.length ? { include } : {}),
    ...(exclude.length ? { exclude } : {}),
  };
}

/** The longest course a card draws, in hours. */
export const MAX_HISTORY_HOURS = 24;

function checkHistoryHours(hours: unknown): void {
  if (hours !== undefined && (typeof hours !== 'number' || !(hours >= 1 && hours <= MAX_HISTORY_HOURS))) {
    throw new Error(`${localize('errors.bad_history_hours')}: ${hours}`);
  }
}

/** What the overview card does when the config says nothing. */
export const OVERVIEW_DEFAULTS = {
  show_server_info: false,
  show_history: true,
  history_hours: 1,
  show_guests: true,
  show_storage: true,
  show_ups: true,
  show_services: true,
} as const satisfies Partial<MosOverviewCardConfig>;

/** The overview card's switches, in the order its editor offers them. */
export const OVERVIEW_TOGGLES = [
  'show_server_info',
  'show_history',
  'show_guests',
  'show_storage',
  'show_ups',
  'show_services',
] as const satisfies readonly (keyof typeof OVERVIEW_DEFAULTS)[];

/** Check an overview config and fill in what it leaves out. */
export function normalizeOverviewConfig(config: MosOverviewCardConfig): MosOverviewCardConfig {
  if (!config) {
    throw new Error(localize('common.invalid_configuration'));
  }

  for (const option of OVERVIEW_TOGGLES) {
    if (config[option] !== undefined && typeof config[option] !== 'boolean') {
      throw new Error(`${localize('errors.not_a_boolean')}: ${option}`);
    }
  }

  if (config.navigation_path !== undefined && typeof config.navigation_path !== 'string') {
    throw new Error(`${localize('errors.not_a_string')}: navigation_path`);
  }

  checkHistoryHours(config.history_hours);

  return {
    ...OVERVIEW_DEFAULTS,
    pool_tap_action: { action: 'more-info' },
    server_tap_action: { action: 'none' },
    ...config,
  };
}

/** What the detail card does when the config says nothing. */
export const DETAIL_DEFAULTS = {
  show_identity: true,
  show_stats: true,
  show_history: true,
  history_hours: 3,
  show_status: true,
  show_containers: true,
  show_pool_disks: true,
  show_hardware_sensors: true,
  show_power_toggle: true,
  confirm_stop: true,
  show_update_button: true,
} as const satisfies Partial<MosDetailCardConfig>;

/** The detail card's switches, in the order its editor offers them. */
export const DETAIL_TOGGLES = [
  'show_identity',
  'show_stats',
  'show_history',
  'show_status',
  'show_containers',
  'show_pool_disks',
  'show_hardware_sensors',
  'show_update_button',
  'show_power_toggle',
  'confirm_stop',
] as const satisfies readonly (keyof typeof DETAIL_DEFAULTS)[];

/** The detail card's options in the order its editor lists them, below the device. */
export const DETAIL_EDITOR_FIELDS = [
  'title',
  'show_identity',
  'show_stats',
  'show_history',
  'history_hours',
  'show_status',
  'show_containers',
  'show_pool_disks',
  'show_hardware_sensors',
  'show_update_button',
  'show_power_toggle',
  'confirm_stop',
  'tap_action',
  'hold_action',
  'double_tap_action',
] as const;

/** An option the detail card only reads while all of these switches are on. */
const DETAIL_REQUIRES: Readonly<Record<string, readonly (typeof DETAIL_TOGGLES)[number][]>> = {
  show_history: ['show_stats'],
  history_hours: ['show_stats', 'show_history'],
  show_hardware_sensors: ['show_stats'],
  confirm_stop: ['show_power_toggle'],
  tap_action: ['show_identity'],
  hold_action: ['show_identity'],
  double_tap_action: ['show_identity'],
};

/** An option only some kinds have something to show for. */
const DETAIL_KINDS: Readonly<Record<string, readonly (DetailKind | MosDeviceKind)[]>> = {
  show_containers: ['compose_stack'],
  show_pool_disks: ['storage_pool'],
  show_hardware_sensors: ['server'],
  show_power_toggle: GUEST_KINDS,
  confirm_stop: GUEST_KINDS,
  show_update_button: ['docker_container', 'compose_stack'],
};

/**
 * The detail card's options worth offering for a kind and the given form data.
 *
 * Without a kind — no device picked yet — nothing is left out on its account.
 */
export function visibleDetailFields(kind: DetailKind | undefined, data: Readonly<Record<string, unknown>>): string[] {
  return DETAIL_EDITOR_FIELDS.filter((field) => {
    const kinds = DETAIL_KINDS[field];
    const parents = DETAIL_REQUIRES[field] ?? [];

    return (
      (!kind || !kinds || kinds.includes(kind)) &&
      parents.every((parent) => (data[parent] ?? DETAIL_DEFAULTS[parent]) === true)
    );
  });
}

/** Check a detail config and fill in what it leaves out. */
export function normalizeDetailConfig(config: MosDetailCardConfig): MosDetailCardConfig {
  if (!config) {
    throw new Error(localize('common.invalid_configuration'));
  }

  for (const option of DETAIL_TOGGLES) {
    if (config[option] !== undefined && typeof config[option] !== 'boolean') {
      throw new Error(`${localize('errors.not_a_boolean')}: ${option}`);
    }
  }

  if (config.device_id && typeof config.device_id !== 'string') {
    throw new Error(`${localize('errors.not_a_string')}: device_id`);
  }

  checkHistoryHours(config.history_hours);

  return { ...DETAIL_DEFAULTS, tap_action: { action: 'more-info' }, ...config };
}
