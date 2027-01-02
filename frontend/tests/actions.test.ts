import { describe, expect, it, vi } from 'vitest';
import type { ActionConfig, HomeAssistant } from 'custom-card-helpers';

import { gestureOptions, resolveAction, runAction } from '../src/actions';

const TARGET = { entity: 'sensor.immich_state', power: 'switch.immich' };
const action = (config: Record<string, unknown>) => config as unknown as ActionConfig;

describe('resolveAction', () => {
  it('picks the action of the gesture and points it at the entity', () => {
    const actions = {
      tap_action: action({ action: 'more-info' }),
      hold_action: action({ action: 'url', url_path: '/x' }),
    };

    expect(resolveAction(actions, 'tap', TARGET)).toEqual({ action: { action: 'more-info' }, entity: TARGET.entity });
    expect(resolveAction(actions, 'hold', TARGET)?.action).toEqual({ action: 'url', url_path: '/x' });
  });

  it('has nothing to run for a gesture without an action', () => {
    expect(resolveAction({}, 'double_tap', TARGET)).toBeUndefined();
    expect(resolveAction({ tap_action: action({ action: 'none' }) }, 'tap', TARGET)).toBeUndefined();
  });

  it('toggles the switch, never the state entity', () => {
    const actions = { tap_action: action({ action: 'toggle' }) };

    expect(resolveAction(actions, 'tap', TARGET)?.entity).toBe(TARGET.power);
    expect(resolveAction(actions, 'tap', { entity: TARGET.entity })).toBeUndefined();
  });

  it('fills placeholders at any depth, and lets more-info name its own entity', () => {
    const popup = { action: 'fire-dom-event', popup_card: { content: { device_id: '[[device_id]]' } } };
    const values = { device_id: 'abc', power: TARGET.power };

    expect(resolveAction({ tap_action: action(popup) }, 'tap', TARGET, values)?.action).toEqual({
      action: 'fire-dom-event',
      popup_card: { content: { device_id: 'abc' } },
    });
    expect(
      resolveAction({ tap_action: action({ action: 'more-info', entity: '[[power]]' }) }, 'tap', TARGET, values)
        ?.entity,
    ).toBe(TARGET.power);
  });
});

describe('runAction', () => {
  const run = (config: Record<string, unknown>) => {
    const node = new EventTarget();
    const events: Event[] = [];

    for (const type of ['hass-action', 'hass-more-info', 'll-custom']) {
      node.addEventListener(type, (event) => events.push(event));
    }

    const callService = vi.fn();
    runAction(node as HTMLElement, { callService } as unknown as HomeAssistant, {
      action: action(config),
      entity: TARGET.entity,
    });

    return { events: events as Array<Event & { detail: unknown }>, callService };
  };

  it('hands Home Assistant the actions custom-card-helpers does not know', () => {
    const performed = { action: 'perform-action', perform_action: 'light.turn_on' };
    const [event] = run(performed).events;

    expect(event.type).toBe('hass-action');
    expect(event.detail).toEqual({ config: { entity: TARGET.entity, tap_action: performed }, action: 'tap' });
  });

  it('leaves a toggle to the power button, unless it asks a question of its own', () => {
    const press = vi.fn();
    const callService = vi.fn();
    const hass = { callService, states: { [TARGET.power]: { state: 'on' } } } as unknown as HomeAssistant;
    const toggle = (extra = {}) =>
      runAction(
        new EventTarget() as HTMLElement,
        hass,
        { action: action({ action: 'toggle', ...extra }), entity: TARGET.power },
        press,
      );

    toggle();
    expect(press).toHaveBeenCalledExactlyOnceWith(TARGET.power);
    expect(callService).not.toHaveBeenCalled();

    vi.stubGlobal('confirm', () => false);
    vi.stubGlobal('window', new EventTarget());
    toggle({ confirmation: true });
    vi.unstubAllGlobals();
    expect(press).toHaveBeenCalledTimes(1);
  });

  it('runs the others from the card itself', () => {
    expect(run({ action: 'more-info' }).events.map((event) => event.type)).toEqual(['hass-more-info']);
    expect(run({ action: 'fire-dom-event' }).events.map((event) => event.type)).toEqual(['ll-custom']);
  });
});

describe('gestureOptions', () => {
  it('waits for a hold or a double tap only where one does something', () => {
    expect(gestureOptions({ hold_action: action({ action: 'more-info' }) })).toEqual({
      hasHold: true,
      hasDoubleClick: false,
    });
    expect(gestureOptions({ hold_action: action({ action: 'none' }) }).hasHold).toBe(false);
  });
});
