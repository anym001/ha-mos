/**
 * Running the actions a card is configured with.
 *
 * The cards bind tap, hold and double tap to things that are no single entity —
 * a row, a pool, a server — so each hands in what the action applies to.
 */
import { fireEvent, handleAction, hasAction } from 'custom-card-helpers';
import type { ActionConfig, HomeAssistant } from 'custom-card-helpers';

import { fillPlaceholders, moreInfoEntity } from './rows';
import type { PlaceholderValues } from './rows';

declare global {
  interface HASSDomEvents {
    'hass-action': { config: GestureActions & { entity?: string }; action: string };
  }
}

export type GestureActions = Partial<Record<'tap_action' | 'hold_action' | 'double_tap_action', ActionConfig>>;

/** What an action applies to. */
export interface ActionTarget {
  /** Opened by `more-info`. */
  readonly entity?: string;
  /** The switch `toggle` flips. `entity` only reports a state and cannot be toggled. */
  readonly power?: string;
}

/** An action ready to run, and the entity it runs on. */
export interface ResolvedAction {
  readonly action: ActionConfig;
  readonly entity?: string;
}

/** Newer than `custom-card-helpers`, whose `handleAction` drops them in silence. */
const LEFT_TO_HOME_ASSISTANT: readonly string[] = ['perform-action', 'assist'];

/**
 * The action a gesture stands for, with the placeholders filled in.
 *
 * Undefined when there is nothing to run, which includes `toggle` on something
 * without a switch.
 */
export function resolveAction(
  actions: GestureActions,
  gesture: string,
  target: ActionTarget,
  values: PlaceholderValues = {},
): ResolvedAction | undefined {
  const configured = actions[`${gesture}_action` as keyof GestureActions];

  if (!configured || configured.action === 'none') {
    return undefined;
  }

  const action = fillPlaceholders(configured, values);

  if (configured.action === 'toggle') {
    return target.power ? { action, entity: target.power } : undefined;
  }

  return { action, entity: moreInfoEntity(configured, values) ?? target.entity };
}

/**
 * Run what `resolveAction` found.
 *
 * `press` stands in for the card's own power button, so that a `toggle` asks
 * before a stop as the button does. One with a `confirmation` asks its own.
 */
export function runAction(
  node: HTMLElement,
  hass: HomeAssistant,
  resolved: ResolvedAction | undefined,
  press?: (entityId: string) => void,
): void {
  if (!resolved) {
    return;
  }

  if (press && resolved.entity && resolved.action.action === 'toggle' && !resolved.action.confirmation) {
    press(resolved.entity);
    return;
  }

  const config = { entity: resolved.entity, tap_action: resolved.action };

  if (LEFT_TO_HOME_ASSISTANT.includes(resolved.action.action)) {
    fireEvent(node, 'hass-action', { config, action: 'tap' });
    return;
  }

  handleAction(node, hass, config, 'tap');
}

/** Which gestures besides a tap the action handler has to wait for. */
export function gestureOptions(actions: GestureActions): { hasHold: boolean; hasDoubleClick: boolean } {
  return { hasHold: hasAction(actions.hold_action), hasDoubleClick: hasAction(actions.double_tap_action) };
}
