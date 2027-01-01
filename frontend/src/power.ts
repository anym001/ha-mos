/**
 * Starting and stopping a guest from a card, and the wait that follows.
 *
 * MOS has to do the work and the integration has to hear back, so a pressed
 * button waits until its switch reports something else. The waiting switches
 * are handed to the card through `onChange`, so it can keep them in reactive
 * state of its own; each is mapped to the state it had when the button was
 * pressed.
 */
import type { HomeAssistant } from 'custom-card-helpers';

import { PendingTimers, settledPending } from './rows';

/**
 * How long a power button stays in its waiting state before giving up on it.
 *
 * The switch normally settles well inside this: the integration flips its own
 * state optimistically as soon as the MOS call returns. The timeout is only
 * there so a request that never comes back leaves a usable button behind
 * rather than a permanently spinning one.
 */
export const PENDING_TIMEOUT_MS = 20000;

export type PendingMap = ReadonlyMap<string, string>;

export class PowerControl {
  private pending: PendingMap = new Map();

  private readonly timers = new PendingTimers(PENDING_TIMEOUT_MS);

  public constructor(private readonly onChange: (pending: PendingMap) => void) {}

  /**
   * Start what is stopped, stop what is running.
   *
   * `confirmStop` is asked before a stop only: a start is undone by pressing
   * again, a stop interrupts whatever the guest was doing.
   */
  public toggle(hass: HomeAssistant, entityId: string, confirmStop: () => boolean = () => true): void {
    if (this.pending.has(entityId)) {
      return;
    }

    const current = hass.states[entityId]?.state;
    const stopping = current === 'on';

    if (stopping && !confirmStop()) {
      return;
    }

    this.update(new Map(this.pending).set(entityId, current ?? ''));
    this.arm(entityId);

    hass
      .callService('switch', stopping ? 'turn_off' : 'turn_on', { entity_id: entityId })
      .catch(() => this.clear(entityId));
  }

  /** End every wait the states in `hass` have answered. */
  public settle(hass: HomeAssistant): void {
    for (const entityId of settledPending(this.pending, (id) => hass.states[id]?.state)) {
      this.clear(entityId);
    }
  }

  /**
   * Drop the timeouts of a detached card, but not the waits themselves.
   *
   * A timeout must not fire against a detached element, while the request a
   * wait stands for is still in flight: a card is detached and reattached
   * routinely, by a conditional card or a switch to another view.
   */
  public pause(): void {
    this.timers.stopAll();
  }

  /**
   * Re-arm the timeouts for waits that survived a detach.
   *
   * The clock starts over rather than resuming where it left off, which is the
   * safe direction: a wait always ends.
   */
  public resume(): void {
    for (const entityId of this.pending.keys()) {
      this.arm(entityId);
    }
  }

  private arm(entityId: string): void {
    this.timers.start(entityId, (id) => this.clear(id));
  }

  private clear(entityId: string): void {
    this.timers.stop(entityId);

    if (this.pending.has(entityId)) {
      const next = new Map(this.pending);
      next.delete(entityId);
      this.update(next);
    }
  }

  private update(pending: PendingMap): void {
    this.pending = pending;
    this.onChange(pending);
  }
}
