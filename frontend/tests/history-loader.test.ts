import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeAssistant } from 'custom-card-helpers';

import { HOUR_MS } from '../src/history';
import type { HistoryResponse } from '../src/history';
import { GAP_MS, HistoryLoader } from '../src/history-loader';
import type { HistoryMap } from '../src/history-loader';

const NOW = 1_800_000_000_000;
const ID = 'sensor.cpu';

/** A `hass` whose recorder answers when the test says so. */
function recorder() {
  const answers: Array<(response: HistoryResponse) => void> = [];
  const callWS = vi.fn(() => new Promise<HistoryResponse>((resolve) => answers.push(resolve)));

  return { hass: { states: {}, callWS } as unknown as HomeAssistant, callWS, answers };
}

const at = (hoursAgo: number, value: string) => ({ s: value, lu: (NOW - hoursAgo * HOUR_MS) / 1000 });

describe('HistoryLoader', () => {
  let drawn: HistoryMap;
  let loader: HistoryLoader;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    drawn = new Map();
    loader = new HistoryLoader((history) => {
      drawn = history;
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks the recorder once per entity', async () => {
    const { hass, callWS, answers } = recorder();

    loader.request(hass, [ID]);
    loader.request(hass, [ID]);
    answers[0]({ [ID]: [at(0.5, '7')] });
    await vi.runAllTimersAsync();

    expect(callWS).toHaveBeenCalledTimes(1);
    expect(drawn.get(ID)).toEqual([[NOW - HOUR_MS / 2, 7]]);
  });

  it('starts over with a new window, and keeps going with the same one', () => {
    const { hass, callWS } = recorder();

    loader.request(hass, [ID]);
    loader.setWindow(HOUR_MS);
    loader.request(hass, [ID]);
    expect(callWS).toHaveBeenCalledTimes(1);

    loader.setWindow(6 * HOUR_MS);
    loader.request(hass, [ID]);
    expect(callWS).toHaveBeenLastCalledWith(
      expect.objectContaining({ start_time: new Date(NOW - 6 * HOUR_MS).toISOString() }),
    );
  });

  it('fills in what it missed while the card heard nothing', async () => {
    const { hass, callWS, answers } = recorder();
    const live = (value: string) => ({
      ...hass,
      states: { [ID]: { state: value, last_updated: new Date().toISOString() } },
    });

    loader.heard();
    loader.request(hass, [ID]);
    answers[0]({ [ID]: [at(0.5, '7')] });
    await vi.runAllTimersAsync();

    vi.setSystemTime(NOW + GAP_MS);
    loader.heard();
    loader.request(live('8') as unknown as HomeAssistant, [ID]);
    expect(callWS).toHaveBeenCalledTimes(1);

    vi.setSystemTime(NOW + 3 * GAP_MS);
    loader.heard();
    loader.request(live('9') as unknown as HomeAssistant, [ID]);
    loader.request(live('9') as unknown as HomeAssistant, [ID]);
    expect(callWS).toHaveBeenCalledTimes(2);

    answers[1]({ [ID]: [at(0.5, '7'), { s: '90', lu: (NOW + 2 * GAP_MS) / 1000 }] });
    await vi.runAllTimersAsync();
    expect(drawn.get(ID)?.map(([, value]) => value)).toEqual([7, 90, 9]);
  });

  it('ignores an answer for a window no longer shown', async () => {
    const { hass, answers } = recorder();

    loader.request(hass, [ID]);
    loader.setWindow(6 * HOUR_MS);
    loader.request(hass, [ID]);
    answers[1]({ [ID]: [at(5, '5')] });
    await vi.runAllTimersAsync();
    answers[0]({ [ID]: [at(0.5, '7')] });
    await vi.runAllTimersAsync();

    expect(drawn.get(ID)).toEqual([[NOW - 5 * HOUR_MS, 5]]);
  });
});
