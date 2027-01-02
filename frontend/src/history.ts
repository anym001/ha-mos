/**
 * The recent course of a measurement, for the sparklines.
 *
 * Loaded once from the recorder when the card appears and continued from the
 * states the card is handed anyway, so it costs one query per card and nothing
 * per update. After the approach in AzAel76's ha-mos-card-addons (MIT).
 */

export const HOUR_MS = 60 * 60 * 1000;

/** How far back a sparkline reaches unless a card asks for more. */
export const HISTORY_WINDOW_MS = HOUR_MS;

/** One reading: when, in epoch milliseconds, and the value. */
export type Sample = readonly [time: number, value: number];

/** One state as `history/history_during_period` sends it with `minimal_response`. */
interface CompressedState {
  s: string;
  /** Last updated, in epoch seconds. */
  lu: number;
}

export type HistoryResponse = Record<string, readonly CompressedState[] | undefined>;

/** The numeric readings of one entity, oldest first; a reading that is not a number is dropped. */
export function parseHistory(response: HistoryResponse, entityId: string): Sample[] {
  const samples: Sample[] = [];

  for (const state of response[entityId] ?? []) {
    const value = Number(state.s);

    if (state.s !== '' && Number.isFinite(value)) {
      samples.push([state.lu * 1000, value]);
    }
  }

  return samples.sort((a, b) => a[0] - b[0]);
}

/**
 * The series with a new reading added and what the window has no more use for dropped.
 *
 * Returns the same array when the reading adds nothing — not a number, or not
 * newer than the last one — so a caller can compare by identity.
 */
export function appendSample(
  samples: readonly Sample[],
  time: number,
  state: string,
  now: number,
  windowMs = HISTORY_WINDOW_MS,
): readonly Sample[] {
  const value = Number(state);
  const last = samples[samples.length - 1];

  if (state === '' || !Number.isFinite(value) || (last && last[0] >= time)) {
    return samples;
  }

  // What was read last before the window is the value that held when it opened.
  const held = samples.filter(([at]) => at < now - windowMs).slice(-1);

  return [...held, ...samples.filter(([at]) => at >= now - windowMs), [time, value]];
}

/**
 * The readings inside the window, with the value that held when it opened and
 * the last one carried on to `now`.
 *
 * A value holds until it changes, so a flat stretch at either end is the same
 * reading still standing, not a gap.
 */
function windowPoints(samples: readonly Sample[], now: number, windowMs: number): Sample[] {
  const start = now - windowMs;
  const visible = samples.filter(([at]) => at >= start);
  const before = samples.filter(([at]) => at < start).pop();
  const points: Sample[] = before ? [[start, before[1]], ...visible] : [...visible];
  const last = points[points.length - 1];

  if (last && last[0] < now) {
    points.push([now, last[1]]);
  }

  return points;
}

/** The highest reading inside the window; undefined while there is none. */
export function peakOf(samples: readonly Sample[], now: number, windowMs = HISTORY_WINDOW_MS): number | undefined {
  const points = windowPoints(samples, now, windowMs);

  return points.length ? points.reduce((peak, [, value]) => Math.max(peak, value), -Infinity) : undefined;
}

/**
 * An SVG path through the readings, scaled to the window and from 0 to `top`.
 * In steps, since a value holds until the next one.
 *
 * Undefined with fewer than two points to draw a line between.
 */
export function sparklinePath(
  samples: readonly Sample[],
  now: number,
  width: number,
  height: number,
  { windowMs = HISTORY_WINDOW_MS, top = 100 }: { windowMs?: number; top?: number } = {},
): string | undefined {
  const start = now - windowMs;
  const points = windowPoints(samples, now, windowMs);

  if (points.length < 2) {
    return undefined;
  }

  const x = (time: number): number => ((time - start) / windowMs) * width;
  const y = (value: number): number => height - (Math.min(top, Math.max(0, value)) / top) * height;

  const [[firstTime, firstValue], ...rest] = points;
  const steps = rest.map(([time, value]) => `H${x(time).toFixed(1)}V${y(value).toFixed(1)}`);

  return `M${x(firstTime).toFixed(1)},${y(firstValue).toFixed(1)}${steps.join('')}`;
}
