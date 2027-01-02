/**
 * Keeps the recent readings of a set of entities for a card's sparklines.
 *
 * One `history/history_during_period` query per entity, the first time a card
 * asks for it, then continued from the states `hass` brings anyway — no
 * polling and no history subscription. The readings are handed to the card
 * through `onChange`, so it can keep them in reactive state of its own.
 */
import type { HomeAssistant } from 'custom-card-helpers';

import { HISTORY_WINDOW_MS, appendSample, parseHistory } from './history';
import type { HistoryResponse, Sample } from './history';

/** A card that heard nothing for this long was off screen or cut off, and missed readings. */
export const GAP_MS = 60 * 1000;

export type HistoryMap = ReadonlyMap<string, readonly Sample[]>;

export class HistoryLoader {
  private samples: HistoryMap = new Map();

  /** Entities whose history has been asked for, so a slow answer is not asked for twice. */
  private readonly requested = new Set<string>();

  private heardAt?: number;

  /** Whether the series have a hole that only the recorder can fill. */
  private gap = false;

  public constructor(
    private readonly onChange: (samples: HistoryMap) => void,
    private windowMs = HISTORY_WINDOW_MS,
  ) {}

  /** Reach further back, or less far. Starts over, so what is drawn has to be requested again. */
  public setWindow(windowMs: number): void {
    if (windowMs === this.windowMs) {
      return;
    }

    this.windowMs = windowMs;
    this.requested.clear();
    this.update(new Map());
  }

  /**
   * Note that the card was handed a new `hass`, whether or not it concerns it.
   *
   * Home Assistant hands one over at every state change anywhere, so a long
   * silence means the card was not on screen or the connection was down.
   */
  public heard(): void {
    const now = Date.now();

    this.gap ||= this.heardAt !== undefined && now - this.heardAt > GAP_MS;
    this.heardAt = now;
  }

  /**
   * Ask the recorder for the window of each entity not yet asked for, and of
   * every one again after a gap.
   *
   * Best effort: without the recorder there is no history, and the card keeps
   * its rings and figures and simply draws no line.
   */
  public request(hass: HomeAssistant | undefined, entityIds: readonly string[]): void {
    const ids = entityIds.filter((id) => this.gap || !this.requested.has(id));

    if (!ids.length || !hass?.callWS) {
      return;
    }

    this.gap = false;

    for (const id of ids) {
      this.requested.add(id);
    }

    // The current reading starts the line at once; the recorder's answer fills
    // in what came before it.
    this.continue(hass);

    const windowMs = this.windowMs;

    hass
      .callWS<HistoryResponse>({
        type: 'history/history_during_period',
        start_time: new Date(Date.now() - windowMs).toISOString(),
        entity_ids: ids,
        minimal_response: true,
        no_attributes: true,
      })
      .then((response) => {
        if (windowMs !== this.windowMs) {
          return;
        }

        const samples = new Map(this.samples);

        for (const id of ids) {
          // Readings that arrived while the query was out are newer than its answer.
          const live = samples.get(id) ?? [];
          const recorded = parseHistory(response, id);
          const last = recorded[recorded.length - 1];

          samples.set(id, [...recorded, ...live.filter(([at]) => !last || at > last[0])]);
        }

        this.update(samples);
      })
      .catch(() => undefined);
  }

  /** Carry each series on with the state `hass` now holds for it. */
  public continue(hass: HomeAssistant | undefined): void {
    if (!this.requested.size || !hass) {
      return;
    }

    let samples: Map<string, readonly Sample[]> | undefined;
    const now = Date.now();

    for (const id of this.requested) {
      const stateObj = hass.states[id];
      const series = this.samples.get(id) ?? [];

      if (!stateObj) {
        continue;
      }

      const next = appendSample(series, Date.parse(stateObj.last_updated) || now, stateObj.state, now, this.windowMs);

      if (next !== series) {
        samples ??= new Map(this.samples);
        samples.set(id, next);
      }
    }

    if (samples) {
      this.update(samples);
    }
  }

  private update(samples: HistoryMap): void {
    this.samples = samples;
    this.onChange(samples);
  }
}
