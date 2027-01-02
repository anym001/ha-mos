import { describe, expect, it } from 'vitest';

import { HISTORY_WINDOW_MS, appendSample, parseHistory, peakOf, sparklinePath } from '../src/history';
import type { Sample } from '../src/history';

const NOW = 1_800_000_000_000;

describe('parseHistory', () => {
  it('turns compressed states into readings, oldest first', () => {
    const response = {
      'sensor.cpu': [
        { s: '20', lu: 1_700_000_010 },
        { s: '10.5', lu: 1_700_000_000 },
      ],
    };

    expect(parseHistory(response, 'sensor.cpu')).toEqual([
      [1_700_000_000_000, 10.5],
      [1_700_000_010_000, 20],
    ]);
  });

  it('drops readings that are not numbers', () => {
    const response = {
      'sensor.cpu': [
        { s: 'unavailable', lu: 1 },
        { s: '', lu: 2 },
        { s: '7', lu: 3 },
      ],
    };

    expect(parseHistory(response, 'sensor.cpu')).toEqual([[3000, 7]]);
  });

  it('has nothing for an entity the recorder does not know', () => {
    expect(parseHistory({}, 'sensor.cpu')).toEqual([]);
  });
});

describe('appendSample', () => {
  const series: Sample[] = [[NOW - 1000, 5]];

  it('adds a newer reading', () => {
    expect(appendSample(series, NOW, '9', NOW)).toEqual([...series, [NOW, 9]]);
  });

  it('keeps the same series for a reading it already has, so Lit sees no change', () => {
    expect(appendSample(series, NOW - 1000, '5', NOW)).toBe(series);
  });

  it('keeps the same series for a state that is not a number', () => {
    expect(appendSample(series, NOW, 'unavailable', NOW)).toBe(series);
  });

  it('drops what has left the window, but for the value that held when it opened', () => {
    const held: Sample = [NOW - HISTORY_WINDOW_MS - 1, 1];
    const old: Sample[] = [[NOW - HISTORY_WINDOW_MS - 2, 7], held, [NOW - 10, 2]];

    expect(appendSample(old, NOW, '3', NOW)).toEqual([held, [NOW - 10, 2], [NOW, 3]]);
  });

  it('still knows the peak of a value that stood for the whole window', () => {
    const flat: Sample[] = [[NOW - 2 * HISTORY_WINDOW_MS, 80]];
    const series = appendSample(flat, NOW, '20', NOW);

    expect(peakOf(series, NOW)).toBe(80);
    expect(sparklinePath(series, NOW, 100, 20)).toBe('M0.0,4.0H100.0V16.0');
  });
});

describe('a longer window', () => {
  const windowMs = 3 * HISTORY_WINDOW_MS;
  const old: Sample = [NOW - 2 * HISTORY_WINDOW_MS, 40];

  it('keeps what the default window would have dropped', () => {
    expect(appendSample([old], NOW, '9', NOW, windowMs)).toEqual([old, [NOW, 9]]);
  });

  it('places readings along the whole window', () => {
    expect(sparklinePath([old], NOW, 90, 100, { windowMs })).toBe('M30.0,60.0H90.0V60.0');
  });
});

describe('peakOf', () => {
  it('is the highest reading in the window', () => {
    expect(
      peakOf(
        [
          [NOW - 30, 2],
          [NOW - 20, 9],
          [NOW - 10, 4],
        ],
        NOW,
      ),
    ).toBe(9);
  });

  it('counts the reading that still held when the window opened, but none before it', () => {
    const before: Sample[] = [
      [NOW - 3 * HISTORY_WINDOW_MS, 99],
      [NOW - 2 * HISTORY_WINDOW_MS, 7],
      [NOW - 10, 4],
    ];

    expect(peakOf(before, NOW)).toBe(7);
  });

  it('has none without readings', () => {
    expect(peakOf([], NOW)).toBeUndefined();
  });
});

describe('sparklinePath', () => {
  it('scales to the top it is given', () => {
    expect(sparklinePath([[NOW - HISTORY_WINDOW_MS, 5]], NOW, 100, 28, { top: 10 })).toBe('M0.0,14.0H100.0V14.0');
  });

  it('needs two points to draw a line', () => {
    expect(sparklinePath([], NOW, 100, 28)).toBeUndefined();
    expect(sparklinePath([[NOW, 50]], NOW, 100, 28)).toBeUndefined();
  });

  it('carries the last reading on to now', () => {
    expect(sparklinePath([[NOW - HISTORY_WINDOW_MS / 2, 50]], NOW, 100, 28)).toBe('M50.0,14.0H100.0V14.0');
  });

  it('holds a value until the next one instead of sloping towards it', () => {
    const jump: Sample[] = [
      [NOW - HISTORY_WINDOW_MS, 0],
      [NOW - HISTORY_WINDOW_MS / 10, 100],
    ];

    expect(sparklinePath(jump, NOW, 100, 20)).toBe('M0.0,20.0H90.0V0.0H100.0V0.0');
  });

  it('starts at the window edge with the reading that held there', () => {
    expect(sparklinePath([[NOW - 2 * HISTORY_WINDOW_MS, 100]], NOW, 100, 28)).toBe('M0.0,0.0H100.0V0.0');
  });

  it('keeps values outside 0–100 on the chart', () => {
    expect(sparklinePath([[NOW - HISTORY_WINDOW_MS, 250]], NOW, 100, 28)).toBe('M0.0,0.0H100.0V0.0');
  });
});
