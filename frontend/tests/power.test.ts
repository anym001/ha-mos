/** Starting and stopping from a card: what is called, when it asks, and how a wait ends. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeAssistant } from 'custom-card-helpers';

import { PENDING_TIMEOUT_MS, PowerControl } from '../src/power';
import type { PendingMap } from '../src/power';

const ID = 'switch.pushbits';

const hassWith = (state: string, callService = vi.fn(() => Promise.resolve())) =>
  ({ states: { [ID]: { state } }, callService }) as unknown as HomeAssistant;

describe('PowerControl', () => {
  let pending: PendingMap;
  let control: PowerControl;

  beforeEach(() => {
    vi.useFakeTimers();
    pending = new Map();
    control = new PowerControl((next) => {
      pending = next;
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('stops what runs and starts what does not', () => {
    const running = hassWith('on');
    const stopped = hassWith('off');

    control.toggle(running, ID);
    expect(running.callService).toHaveBeenCalledWith('switch', 'turn_off', { entity_id: ID });

    control.settle(stopped);
    control.toggle(stopped, ID);
    expect(stopped.callService).toHaveBeenCalledWith('switch', 'turn_on', { entity_id: ID });
  });

  it('does nothing when the stop is not confirmed', () => {
    const hass = hassWith('on');

    control.toggle(hass, ID, () => false);

    expect(hass.callService).not.toHaveBeenCalled();
    expect(pending.size).toBe(0);
  });

  it('never asks before a start', () => {
    const hass = hassWith('off');
    const confirmStop = vi.fn(() => false);

    control.toggle(hass, ID, confirmStop);

    expect(confirmStop).not.toHaveBeenCalled();
    expect(hass.callService).toHaveBeenCalledOnce();
  });

  it('ignores a second press while the first one waits', () => {
    const hass = hassWith('on');

    control.toggle(hass, ID);
    control.toggle(hass, ID);

    expect(hass.callService).toHaveBeenCalledOnce();
  });

  it('waits until the switch reports something else', () => {
    control.toggle(hassWith('on'), ID);

    control.settle(hassWith('on'));
    expect([...pending.keys()]).toEqual([ID]);

    control.settle(hassWith('off'));
    expect(pending.size).toBe(0);
  });

  it('gives up on a wait nobody answers', () => {
    control.toggle(hassWith('on'), ID);

    vi.advanceTimersByTime(PENDING_TIMEOUT_MS);

    expect(pending.size).toBe(0);
  });

  it('ends the wait when the call fails', async () => {
    control.toggle(
      hassWith(
        'on',
        vi.fn(() => Promise.reject(new Error('nope'))),
      ),
      ID,
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(pending.size).toBe(0);
  });

  it('keeps a wait over a detach and starts its clock again on the way back', () => {
    control.toggle(hassWith('on'), ID);
    control.pause();

    vi.advanceTimersByTime(PENDING_TIMEOUT_MS * 2);
    expect(pending.size).toBe(1);

    control.resume();
    vi.advanceTimersByTime(PENDING_TIMEOUT_MS);
    expect(pending.size).toBe(0);
  });
});
