import { LitElement, html, svg, nothing, css } from 'lit';
import type { CSSResultGroup, PropertyValues, TemplateResult } from 'lit';
import { property, state } from 'lit/decorators.js';
import type { HassEntity, UnsubscribeFunc } from 'home-assistant-js-websocket';
import { fireEvent, handleAction, hasAction } from 'custom-card-helpers';
import type { ActionHandlerEvent, HomeAssistant, LovelaceCardEditor } from 'custom-card-helpers';

import type { LovelaceGridOptions, MosDetailCardConfig } from './types';
import { KIND_INFO, isUnavailableState, subscribeDeviceRegistry, subscribeEntityRegistry } from './devices';
import type { DeviceRegistryEntry, EntityRegistryEntry, RowMetric } from './devices';
import { DETAIL_DEFAULTS, normalizeDetailConfig } from './config';
import { celsius, isGuestKind, poolDisks, resolveDevice, scaleTop, shareOf, stateFacts, versionStep } from './detail';
import type { DetailMiss, DeviceDetail, DiskDetail, StateFacts } from './detail';
import { moreInfoEntity, showsMeasurements, toneFor } from './rows';
import { gaugePercent, severityFor } from './gauge';
import { activeProblems } from './overview';
import { peakOf, sparklinePath } from './history';
import { HistoryLoader } from './history-loader';
import type { HistoryMap } from './history-loader';
import { PowerControl } from './power';
import type { PendingMap } from './power';
import {
  SPARK_HEIGHT,
  SPARK_WIDTH,
  controlStyles,
  entityLabel,
  formatNumber,
  formatState,
  readableState,
  renderBar,
  renderFigure,
  renderGauge,
  renderLinkButton,
  renderPowerButton,
  renderServices,
  renderUptime,
  summaryStyles,
} from './render';
import { actionHandler } from './action-handler-directive';
import { announceCard, defineWhenHostReady } from './register';
import type { CustomCardEntry } from './register';
import { localize, setLanguage } from './localize/localize';

const pickerWindow = window as unknown as Window & { customCards?: CustomCardEntry[] };
pickerWindow.customCards = announceCard(pickerWindow.customCards, {
  type: 'mos-detail-card',
  name: 'MOS NAS Detail',
  description: 'One guest, pool, disk or the server: state, history, updates, temperatures and controls',
});

const HOUR_MS = 60 * 60 * 1000;

const SERVER_ICON = 'mdi:nas';

/** `hass.devices`, which `custom-card-helpers` predates. */
type HassWithDevices = HomeAssistant & { devices?: Record<string, DeviceRegistryEntry> };

/**
 * One device with everything the integration knows about it. Made for a popup
 * opened from a row of the list card, and as much at home on a dashboard.
 *
 * After the detail card in AzAel76's ha-mos-card-addons (MIT).
 */
export class MosDetailCard extends LitElement {
  public static async getConfigElement(): Promise<LovelaceCardEditor> {
    const { detailEditorDefined } = await import('./detail-editor');
    await detailEditorDefined;
    return document.createElement('mos-detail-card-editor');
  }

  /** The picker's preview shows the first guest there is, rather than a request to pick one. */
  public static getStubConfig(hass?: HassWithDevices): Record<string, unknown> {
    const guest = Object.values(hass?.devices ?? {}).find((device) => isGuestKind(device.model_id));

    return guest ? { device_id: guest.id } : {};
  }

  @property({ attribute: false }) public hass!: HomeAssistant;

  @state() private config!: MosDetailCardConfig;

  @state() private devices?: DeviceRegistryEntry[];

  @state() private entities?: EntityRegistryEntry[];

  /** Power switches with a request in flight; see `PowerControl`. */
  @state() private pending: PendingMap = new Map();

  /** The update entity whose installation was started from here and has not come back yet. */
  @state() private installing?: string;

  @state() private history: HistoryMap = new Map();

  private historyLoader = this.createHistoryLoader(DETAIL_DEFAULTS.history_hours);

  private readonly power = new PowerControl((pending) => {
    this.pending = pending;
  });

  private unsubscribe: UnsubscribeFunc[] = [];

  private detailCache?: {
    devices: DeviceRegistryEntry[];
    entities: EntityRegistryEntry[];
    deviceId: string;
    detail: DeviceDetail | DetailMiss;
  };

  public setConfig(config: MosDetailCardConfig): void {
    const before = this.config?.history_hours;
    this.config = normalizeDetailConfig(config);

    if (this.config.history_hours !== (before ?? DETAIL_DEFAULTS.history_hours)) {
      this.history = new Map();
      this.historyLoader = this.createHistoryLoader(this.historyHours);
    }
  }

  public connectedCallback(): void {
    super.connectedCallback();
    this.subscribeRegistries();
    this.power.resume();
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    for (const unsub of this.unsubscribe) {
      unsub();
    }
    this.unsubscribe = [];
    this.power.pause();
  }

  public getCardSize(): number {
    return 4;
  }

  public getGridOptions(): LovelaceGridOptions {
    return { columns: 12, rows: 'auto', min_columns: 6 };
  }

  protected willUpdate(changedProps: PropertyValues): void {
    if (changedProps.has('hass') && this.hass) {
      setLanguage(this.hass.locale?.language);
      this.historyLoader.continue(this.hass);
      this.power.settle(this.hass);
    }
  }

  protected updated(changedProps: PropertyValues): void {
    if (changedProps.has('hass') && !this.unsubscribe.length) {
      this.subscribeRegistries();
    }

    const detail = this.detail();

    if (typeof detail === 'object' && this.config.show_stats && this.config.show_history) {
      this.historyLoader.request(
        this.hass,
        detail.metrics.filter((metric) => !metric.ref.over).map((metric) => metric.entity.entity_id),
      );
    }
  }

  /** Re-render only when an entity the card shows changed; same reasoning as the list card. */
  protected shouldUpdate(changedProps: PropertyValues): boolean {
    if (!this.config) {
      return false;
    }

    if (!this.unsubscribe.length && this.isConnected) {
      return true;
    }

    if ([...changedProps.keys()].some((name) => name !== 'hass')) {
      return true;
    }

    const oldHass = changedProps.get('hass') as HomeAssistant | undefined;

    if (!changedProps.has('hass') || !oldHass) {
      return changedProps.has('hass');
    }

    if (oldHass.locale !== this.hass.locale || oldHass.localize !== this.hass.localize) {
      return true;
    }

    const detail = this.detail();

    return (
      typeof detail === 'object' &&
      detail.entityIds.some((entityId) => oldHass.states[entityId] !== this.hass.states[entityId])
    );
  }

  private subscribeRegistries(): void {
    if (this.unsubscribe.length || !this.isConnected || !this.hass?.connection) {
      return;
    }

    this.unsubscribe = [
      subscribeDeviceRegistry(this.hass.connection, (devices) => {
        this.devices = devices;
      }),
      subscribeEntityRegistry(this.hass.connection, (entities) => {
        this.entities = entities;
      }),
    ];
  }

  private get historyHours(): number {
    return this.config?.history_hours ?? DETAIL_DEFAULTS.history_hours;
  }

  private createHistoryLoader(hours: number): HistoryLoader {
    const loader: HistoryLoader = new HistoryLoader((history) => {
      // A loader replaced by a new window may still get its answer.
      if (loader === this.historyLoader) {
        this.history = history;
      }
    }, hours * HOUR_MS);

    return loader;
  }

  /** The configured device, memoized on the registries; undefined while there is nothing to resolve. */
  private detail(): DeviceDetail | DetailMiss | undefined {
    const { devices, entities } = this;
    const deviceId = this.config.device_id;

    if (!devices || !entities || !deviceId) {
      return undefined;
    }

    const cache = this.detailCache;

    if (cache && cache.devices === devices && cache.entities === entities && cache.deviceId === deviceId) {
      return cache.detail;
    }

    const detail = resolveDevice(devices, entities, deviceId);
    this.detailCache = { devices, entities, deviceId, detail };

    return detail;
  }

  protected render(): TemplateResult {
    return html` <ha-card><div class="card-content">${this.renderBody()}</div></ha-card> `;
  }

  private renderBody(): TemplateResult {
    if (!this.config.device_id) {
      return this.renderNotice('detail.no_device');
    }

    const detail = this.detail();

    if (!detail) {
      return this.renderNotice('common.loading');
    }

    return typeof detail === 'string' ? this.renderNotice(`detail.${detail}`) : this.renderDevice(detail);
  }

  private renderNotice(key: string): TemplateResult {
    return html`<div class="notice">${localize(key)}</div>`;
  }

  private renderDevice(detail: DeviceDetail): TemplateResult {
    const stateObj = this.stateOf(detail.state);
    const facts = stateFacts(stateObj?.attributes);
    const isServer = detail.kind === 'server';
    const tone = detail.kind === 'server' ? 'neutral' : toneFor(detail.kind, stateObj?.state);
    const measured = detail.kind === 'server' || showsMeasurements(detail.kind, stateObj?.state);

    return html`
      <div class="device tone-${tone}">
        ${this.renderHead(detail, facts, stateObj)} ${this.renderInstall(detail)}
        ${this.config.show_status ? this.renderStatus(detail) : nothing}
        ${this.config.show_stats && measured ? this.renderMetrics(detail) : nothing}
        ${this.config.show_identity ? this.renderFacts(detail, facts) : nothing}
        ${this.config.show_containers ? this.renderContainers(facts) : nothing}
        ${detail.kind === 'storage_pool' && this.config.show_pool_disks ? this.renderPoolDisks(detail, stateObj) : nothing}
        ${isServer && this.config.show_stats ? this.renderTemperatures(detail) : nothing}
      </div>
    `;
  }

  private stateOf(entity?: EntityRegistryEntry): HassEntity | undefined {
    return entity ? this.hass?.states[entity.entity_id] : undefined;
  }

  private nameOf(detail: DeviceDetail): string {
    return this.config.title || detail.name;
  }

  /** What the device is and how it is doing, with the two controls at the end of the line. */
  private renderHead(detail: DeviceDetail, facts: StateFacts, stateObj?: HassEntity): TemplateResult | typeof nothing {
    const switchObj = this.config.show_power_toggle ? this.stateOf(detail.power) : undefined;
    const link = renderLinkButton(facts.webUiUrl, detail.device);

    if (!this.config.show_identity && !switchObj && link === nothing) {
      return nothing;
    }

    const origin = [localize(`detail.kind.${detail.kind}`), detail.serverName].filter(Boolean).join(' · ');

    return html`
      <div class="head">
        ${
          this.config.show_identity
            ? html`<div
                class="identity"
                role="button"
                tabindex="0"
                @action=${(ev: ActionHandlerEvent) => this.handleAction(ev, detail)}
                ${actionHandler({
                  hasHold: hasAction(this.config.hold_action),
                  hasDoubleClick: hasAction(this.config.double_tap_action),
                })}
              >
                ${this.renderArtwork(detail, stateObj)}
                <div class="text">
                  <span class="name" title=${this.nameOf(detail)}>${this.nameOf(detail)}</span>
                  <span class="line"
                    >${
                      this.stateIsHeadline(detail, stateObj)
                        ? html`<span class="state">${formatState(this.hass, stateObj)}</span>
                            <span class="origin">· ${origin}</span>`
                        : html`<span class="origin">${origin}</span>`
                    }
                    ${renderUptime(this.hass, detail.bootTime)}</span
                  >
                </div>
              </div>`
            : html`<span class="spacer"></span>`
        }
        ${link}
        ${
          switchObj
            ? renderPowerButton(switchObj, this.pending.has(switchObj.entity_id), () =>
                this.power.toggle(
                  this.hass,
                  switchObj.entity_id,
                  () =>
                    !this.config.confirm_stop ||
                    confirm(localize('common.confirm_stop', '{name}', this.nameOf(detail))),
                ),
              )
            : nothing
        }
      </div>
    `;
  }

  /** A pool's state is how full it is, which its measurements show; a server has none. */
  private stateIsHeadline(detail: DeviceDetail, stateObj?: HassEntity): boolean {
    return detail.kind !== 'server' && (detail.kind !== 'storage_pool' || isUnavailableState(stateObj?.state));
  }

  private renderArtwork(detail: DeviceDetail, stateObj?: HassEntity): TemplateResult {
    const picture = stateObj?.attributes.entity_picture;
    const fallback = detail.kind === 'server' ? SERVER_ICON : KIND_INFO[detail.kind].icon;

    return picture
      ? html`<img class="icon picture" src=${picture} alt="" />`
      : html`<ha-icon class="icon" .icon=${stateObj?.attributes.icon || fallback}></ha-icon>`;
  }

  /** The waiting update as a line of its own with the button that installs it. */
  private renderInstall(detail: DeviceDetail): TemplateResult | typeof nothing {
    const stateObj = this.installable(detail);

    if (!stateObj) {
      return nothing;
    }

    // `in_progress` covers an installation started elsewhere, such as from
    // Home Assistant's own updates page.
    const busy = this.installing === stateObj.entity_id || Boolean(stateObj.attributes.in_progress);
    const step = versionStep(
      readableState(this.hass, detail.installedVersion)?.state,
      readableState(this.hass, detail.latestVersion)?.state,
    );

    return html`
      <div class="install">
        <ha-icon icon="mdi:package-up"></ha-icon>
        <span class="install-text">
          <span>${localize(busy ? 'detail.installing' : 'common.update_available')}</span>
          ${step ? html`<span class="install-step">${step}</span>` : nothing}
        </span>
        ${
          busy
            ? html`<span class="spinner" role="progressbar"></span>`
            : html`<button class="install-button" @click=${() => this.install(detail, stateObj.entity_id)}>
                ${localize('detail.install')}
              </button>`
        }
      </div>
    `;
  }

  /** The update entity with something to install or an installation running, if the button is asked for. */
  private installable(detail: DeviceDetail): HassEntity | undefined {
    const stateObj = this.config.show_update_button ? readableState(this.hass, detail.install) : undefined;

    return stateObj && (stateObj.state === 'on' || stateObj.attributes.in_progress) ? stateObj : undefined;
  }

  private install(detail: DeviceDetail, entityId: string): void {
    if (!confirm(localize('detail.confirm_install', '{name}', this.nameOf(detail)))) {
      return;
    }

    const done = (): void => {
      if (this.installing === entityId) {
        this.installing = undefined;
      }
    };

    this.installing = entityId;
    // The call comes back once the installation is through; Home Assistant
    // reports a failed one itself.
    this.hass.callService('update', 'install', { entity_id: entityId }).then(done, done);
  }

  /** What is wrong, what is running, whether an update waits, and what starts with or runs on the server. */
  private renderStatus(detail: DeviceDetail): TemplateResult {
    const badges: TemplateResult[] = [];

    for (const entity of detail.problems) {
      const stateObj = this.stateOf(entity);

      if (stateObj?.attributes.device_class === 'problem' && stateObj.state === 'on') {
        badges.push(this.renderBadge('problem', 'mdi:alert', entityLabel(detail.device, stateObj)));
      }
    }

    for (const activity of detail.activities) {
      if (this.stateOf(activity.entity)?.state === 'on') {
        badges.push(this.renderBadge('activity', activity.ref.icon, localize(`metrics.${activity.ref.label}`)));
      }
    }

    if (this.stateOf(detail.update)?.state === 'on' && !this.installable(detail)) {
      badges.push(this.renderBadge('update', 'mdi:package-up', localize('common.update_available')));
    }

    const autostart = readableState(this.hass, detail.autostart)?.state;

    if (autostart) {
      const on = autostart === 'on';

      badges.push(
        this.renderBadge(
          on ? 'on' : 'off',
          on ? 'mdi:play-box-outline' : 'mdi:close-box-outline',
          localize(on ? 'detail.autostart_on' : 'detail.autostart_off'),
        ),
      );
    }

    return html`${badges.length ? html`<div class="badges">${badges}</div>` : nothing}
    ${renderServices(this.hass, detail.services)}`;
  }

  private renderBadge(tone: string, icon: string, label: string): TemplateResult {
    return html`<span class="badge ${tone}"><ha-icon .icon=${icon}></ha-icon>${label}</span>`;
  }

  private renderMetrics(detail: DeviceDetail): TemplateResult | typeof nothing {
    const rows = detail.metrics
      .map((metric) => this.renderMetric(detail, metric))
      .filter((row): row is TemplateResult => row !== undefined);

    return rows.length ? html`<div class="metrics">${rows}</div>` : nothing;
  }

  /**
   * One measurement: a ring where it is a share of something, its figure, and
   * its course. Left out while the server cannot report it.
   */
  private renderMetric(detail: DeviceDetail, metric: RowMetric): TemplateResult | undefined {
    const stateObj = readableState(this.hass, metric.entity);

    if (!stateObj) {
      return undefined;
    }

    const total = readableState(this.hass, metric.over);
    const unit = stateObj.attributes.unit_of_measurement as string | undefined;
    const share = metric.ref.label === 'memory' ? shareOf(stateObj, this.stateOf(detail.serverMemory)) : undefined;
    const percent = unit === '%' ? gaugePercent(stateObj.state) : share;
    const title =
      share !== undefined
        ? localize('detail.share_of_server', '{percent}', `${formatNumber(this.hass, share)} %`)
        : formatState(this.hass, stateObj);

    return html`
      <button
        class="metric ${percent === undefined ? '' : `severity-${severityFor(percent)}`}"
        title=${title}
        @click=${() => fireEvent(this, 'hass-more-info', { entityId: metric.entity.entity_id })}
      >
        <span class="tile-icon ${percent === undefined ? 'plain' : ''}">
          ${percent === undefined ? nothing : renderGauge(percent)}
          <ha-icon .icon=${metric.ref.icon}></ha-icon>
        </span>
        <span class="tile-text tile">
          <span
            >${renderFigure(this.hass, stateObj)}${
              total ? html`<span class="of">/</span>${renderFigure(this.hass, total)}` : nothing
            }</span
          >
          <span class="tile-label">${localize(`metrics.${metric.ref.label}`)}</span>
        </span>
        ${metric.ref.over ? nothing : this.renderHistory(metric.entity.entity_id, unit)}
      </button>
    `;
  }

  /** The course of a measurement with the window it covers and its peak, which is the top of its scale. */
  private renderHistory(entityId: string, unit = ''): TemplateResult | typeof nothing {
    const samples = this.config.show_history ? this.history.get(entityId) : undefined;
    const now = Date.now();
    const windowMs = this.historyHours * HOUR_MS;
    const peak = samples && peakOf(samples, now, windowMs);

    if (!samples || peak === undefined) {
      return nothing;
    }

    const path = sparklinePath(samples, now, SPARK_WIDTH, SPARK_HEIGHT, {
      windowMs,
      top: scaleTop(peak, unit === '%'),
    });

    if (!path) {
      return nothing;
    }

    return html`
      <span class="course">
        <svg class="spark" viewBox="0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}" preserveAspectRatio="none" aria-hidden="true">
          ${svg`<path d=${path}></path>`}
        </svg>
        <span class="course-legend">
          <span>${localize('detail.peak', '{value}', `${formatNumber(this.hass, peak)} ${unit}`.trim())}</span>
          <span>${localize('detail.window', '{hours}', formatNumber(this.hass, this.historyHours))}</span>
        </span>
      </span>
    `;
  }

  private renderFacts(detail: DeviceDetail, facts: StateFacts): TemplateResult | typeof nothing {
    const rows: Array<[string, string | undefined]> = [
      ['image', facts.image],
      ['version', readableState(this.hass, detail.installedVersion)?.state],
      ['network', facts.network],
      ...detail.facts.map((fact): [string, string | undefined] => {
        const stateObj = readableState(this.hass, fact.entity);

        return [fact.ref.label, stateObj && formatState(this.hass, stateObj)];
      }),
      ['raid', facts.raid],
      ['serial', detail.kind === 'disk' ? (detail.device.serial_number ?? undefined) : undefined],
    ];
    const known = rows.filter((row): row is [string, string] => row[1] !== undefined);

    return html`
      ${facts.description ? html`<p class="description">${facts.description}</p>` : nothing}
      ${
        known.length
          ? html`<dl class="facts">
              ${known.map(
                ([key, value]) =>
                  html`<dt>${localize(`detail.${key}`)}</dt>
                    <dd>${value}</dd>`,
              )}
            </dl>`
          : nothing
      }
    `;
  }

  /** What a Compose stack consists of; empty for every other kind. */
  private renderContainers(facts: StateFacts): TemplateResult[] {
    return (['containers', 'images'] as const)
      .filter((key) => facts[key].length)
      .map(
        (key) => html`
          <div class="heading">${localize(`detail.${key}`)}</div>
          <ul class="members">
            ${facts[key].map((name) => html`<li>${name}</li>`)}
          </ul>
        `,
      );
  }

  /** The disks a pool is made of, each with how full and how warm it is. */
  private renderPoolDisks(detail: DeviceDetail, stateObj?: HassEntity): TemplateResult[] {
    const { data, parity } = poolDisks(detail.disks, stateObj?.attributes);

    return (
      [
        ['disks', data],
        ['parity', parity],
      ] as const
    )
      .filter(([, disks]) => disks.length)
      .map(
        ([key, disks]) => html`
          <div class="heading">${localize(`detail.${key}`)}</div>
          <div class="metrics">${disks.map((disk) => this.renderDisk(disk))}</div>
        `,
      );
  }

  private renderDisk(disk: DiskDetail): TemplateResult {
    const usage = readableState(this.hass, disk.usage);
    const percent = usage && gaugePercent(usage.state);
    const temperature = readableState(this.hass, disk.temperature);
    const facts = [disk.model, disk.size, disk.state].flatMap((entity) => {
      const stateObj = readableState(this.hass, entity);

      return stateObj ? [formatState(this.hass, stateObj)] : [];
    });
    const faulty = activeProblems((entityId) => this.hass.states[entityId], disk.problems) > 0;

    return this.renderBarRow(
      disk.state,
      html`${faulty ? html`<ha-icon class="fault" icon="mdi:alert"></ha-icon>` : nothing}${disk.name}`,
      html`${temperature ? renderFigure(this.hass, temperature) : nothing}
      ${usage ? renderFigure(this.hass, usage) : nothing}`,
      percent === undefined ? nothing : renderBar(percent),
      facts.join(' · '),
    );
  }

  /** The temperatures beside the CPU's own: its average and maximum, the hardware sensors' and the disks'. */
  private renderTemperatures(detail: DeviceDetail): TemplateResult[] {
    const named = (entity: EntityRegistryEntry): [EntityRegistryEntry, string] => {
      const stateObj = this.stateOf(entity);

      // The integration puts this word in front of every hardware sensor.
      return [entity, stateObj ? entityLabel(detail.device, stateObj).replace(/^Sensor /, '') : ''];
    };
    const byLabel = ([, a]: [unknown, string], [, b]: [unknown, string]) =>
      a.localeCompare(b, undefined, { numeric: true });
    const groups: Array<[string, Array<[EntityRegistryEntry, string]>]> = [
      ['cpu', detail.cpuTemperatures.map(named)],
      ['hardware', this.config.show_hardware_sensors ? detail.hardware.map(named).sort(byLabel) : []],
      [
        'disks',
        detail.disks.flatMap((disk): Array<[EntityRegistryEntry, string]> =>
          disk.temperature ? [[disk.temperature, disk.name]] : [],
        ),
      ],
    ];

    return groups.flatMap(([key, readings]) => {
      const rows = readings.flatMap(([entity, label]) => this.renderTemperature(entity, label) ?? []);

      return rows.length
        ? [
            html`<div class="heading">${localize(`detail.temperatures.${key}`)}</div>
              <div class="metrics">${rows}</div>`,
          ]
        : [];
    });
  }

  /**
   * One temperature as a bar up to 100 °C. In one colour rather than the
   * severity scale: what is hot depends on the part, and none reports its limit.
   */
  private renderTemperature(entity: EntityRegistryEntry, label: string): TemplateResult | undefined {
    const stateObj = readableState(this.hass, entity);
    const degrees = stateObj?.attributes.device_class === 'temperature' ? celsius(stateObj) : undefined;

    return stateObj && degrees !== undefined
      ? this.renderBarRow(
          entity,
          label,
          renderFigure(this.hass, stateObj),
          renderBar(Math.min(100, Math.max(0, degrees)), 'temperature'),
        )
      : undefined;
  }

  /** A name and its figures over a bar; a press opens the entity behind them. */
  private renderBarRow(
    entity: EntityRegistryEntry | undefined,
    name: TemplateResult | string,
    figures: TemplateResult,
    bar: TemplateResult | typeof nothing,
    line = '',
  ): TemplateResult {
    return html`
      <button
        class="bar-row"
        ?disabled=${!entity}
        @click=${() => entity && fireEvent(this, 'hass-more-info', { entityId: entity.entity_id })}
      >
        <span class="bar-head">
          <span class="bar-name">${name}</span>
          <span class="bar-figures">${figures}</span>
        </span>
        ${line ? html`<span class="bar-line">${line}</span>` : nothing} ${bar}
      </button>
    `;
  }

  /**
   * Run a configured action on the device. `toggle` means its switch, and a
   * `more-info` may name an entity of its own; both as on the list card.
   */
  private handleAction(ev: ActionHandlerEvent, detail: DeviceDetail): void {
    const { tap_action, hold_action, double_tap_action } = this.config;
    const gesture = ev.detail.action;
    const configured = gesture === 'hold' ? hold_action : gesture === 'double_tap' ? double_tap_action : tap_action;
    const own = configured?.action === 'toggle' ? detail.power : (detail.state ?? detail.bootTime);
    const entity = moreInfoEntity(configured, {}) ?? own?.entity_id;

    if (configured?.action === 'toggle' && !entity) {
      return;
    }

    handleAction(this, this.hass, { entity, tap_action, hold_action, double_tap_action }, gesture);
  }

  static get styles(): CSSResultGroup {
    return [
      summaryStyles,
      controlStyles,
      css`
        .notice {
          padding: 16px 0;
          color: var(--secondary-text-color);
          text-align: center;
        }

        .card-content {
          padding: 16px;
        }

        .device {
          display: flex;
          flex-direction: column;
          gap: 14px;
        }

        .head {
          display: flex;
          align-items: center;
          gap: 12px;
        }

        .spacer {
          flex: 1;
        }

        .identity {
          display: flex;
          align-items: center;
          gap: 14px;
          flex: 1;
          min-width: 0;
          cursor: pointer;
          border-radius: 12px;
          outline: none;
        }

        .identity:focus-visible {
          box-shadow: 0 0 0 2px var(--primary-color);
        }

        .icon {
          flex: none;
          width: 52px;
          height: 52px;
          padding: 10px;
          box-sizing: border-box;
          border-radius: 14px;
          color: var(--tone-color);
          background: color-mix(in srgb, var(--tone-color) 16%, transparent);
          --mdc-icon-size: 32px;
        }

        .icon.picture {
          padding: 6px;
          object-fit: contain;
          background: color-mix(in srgb, var(--primary-text-color) 6%, transparent);
        }

        .tone-active .icon,
        .tone-idle .icon {
          box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--tone-color) 35%, transparent);
        }

        .text {
          display: flex;
          flex-direction: column;
          gap: 2px;
          min-width: 0;
        }

        .name {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          font-size: 1.2em;
          font-weight: 500;
          line-height: 1.3;
          color: var(--primary-text-color);
        }

        .line {
          font-size: 0.9em;
          line-height: 1.3;
          color: var(--secondary-text-color);
        }

        .tone-active .state,
        .tone-idle .state {
          color: var(--tone-color);
        }

        .origin {
          white-space: nowrap;
        }

        .install {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 8px 8px 8px 12px;
          border-radius: 12px;
          background: color-mix(in srgb, var(--warning-color, #ffa726) 14%, transparent);
          --mdc-icon-size: 20px;
        }

        .install > ha-icon {
          flex: none;
          color: var(--warning-color, #ffa726);
        }

        .install-text {
          display: flex;
          flex-direction: column;
          flex: 1;
          min-width: 0;
          line-height: 1.3;
        }

        .install-step {
          overflow-wrap: anywhere;
          font-size: 0.85em;
          color: var(--secondary-text-color);
        }

        .install-button {
          flex: none;
          padding: 8px 14px;
          border: none;
          border-radius: 10px;
          cursor: pointer;
          font: inherit;
          font-weight: 500;
          color: var(--text-primary-color, #fff);
          background: var(--primary-color);
        }

        .install-button:focus-visible,
        .bar-row:focus-visible,
        .metric:focus-visible {
          outline: 2px solid var(--primary-color);
          outline-offset: 1px;
        }

        .install .spinner {
          flex: none;
          margin: 8px;
        }

        .badges {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
        }

        .badge {
          --badge-color: var(--secondary-text-color);
          display: inline-flex;
          align-items: center;
          gap: 4px;
          padding: 3px 10px 3px 7px;
          border-radius: 12px;
          font-size: 0.85em;
          color: var(--badge-color);
          background: color-mix(in srgb, var(--badge-color) 14%, transparent);
          --mdc-icon-size: 16px;
        }

        .badge.problem {
          --badge-color: var(--error-color, #db4437);
        }

        .badge.update {
          --badge-color: var(--warning-color, #ffa726);
        }

        .badge.activity {
          --badge-color: var(--info-color, #039be5);
        }

        .badge.on {
          --badge-color: var(--success-color, #43a047);
        }

        .metrics {
          display: flex;
          flex-direction: column;
          gap: 6px;
        }

        .metric {
          display: flex;
          align-items: center;
          gap: 12px;
          width: 100%;
          padding: 8px 12px;
          border: none;
          border-radius: 12px;
          cursor: pointer;
          font: inherit;
          text-align: start;
          color: inherit;
          background: color-mix(
            in srgb,
            var(--primary-text-color) 7%,
            var(--ha-card-background, var(--card-background-color))
          );
        }

        .bar-row {
          display: block;
          width: 100%;
          padding: 8px 12px 10px;
          border: none;
          border-radius: 12px;
          cursor: pointer;
          font: inherit;
          text-align: start;
          color: inherit;
          background: color-mix(
            in srgb,
            var(--primary-text-color) 7%,
            var(--ha-card-background, var(--card-background-color))
          );
        }

        .bar-row:disabled {
          cursor: default;
        }

        .bar-head {
          display: flex;
          align-items: baseline;
          justify-content: space-between;
          gap: 12px;
        }

        .bar-name {
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .bar-figures {
          display: flex;
          flex: none;
          gap: 12px;
          font-weight: 500;
        }

        .bar-line {
          display: block;
          overflow-wrap: anywhere;
          font-size: 0.85em;
          color: var(--secondary-text-color);
        }

        .bar.temperature {
          --gauge-color: var(--primary-color);
        }

        .fault {
          margin-right: 4px;
          color: var(--error-color, #db4437);
          --mdc-icon-size: 16px;
        }

        .services {
          margin: 0;
        }

        .metric .tile-text {
          flex: none;
          align-items: flex-start;
          gap: 0;
          min-width: 88px;
        }

        .of {
          margin: 0 1px;
          opacity: 0.6;
        }

        .course {
          display: flex;
          flex-direction: column;
          gap: 4px;
          flex: 1;
          min-width: 0;
        }

        .course .spark {
          flex: none;
          width: 100%;
        }

        .course-legend {
          /* One line that holds the peak; the window wraps out of sight where both do not fit. */
          display: flex;
          flex-flow: row-reverse wrap;
          justify-content: space-between;
          column-gap: 8px;
          height: 1.3em;
          line-height: 1.3;
          overflow: hidden;
          font-size: 0.72em;
          color: var(--secondary-text-color);
          white-space: nowrap;
        }

        .description {
          margin: 0;
          line-height: 1.4;
          color: var(--secondary-text-color);
        }

        .facts {
          display: grid;
          grid-template-columns: auto minmax(0, 1fr);
          gap: 4px 16px;
          margin: 0;
          font-size: 0.9em;
        }

        .facts dt {
          color: var(--secondary-text-color);
        }

        .facts dd {
          margin: 0;
          overflow-wrap: anywhere;
          color: var(--primary-text-color);
        }

        .heading {
          margin-bottom: -8px;
          font-size: 0.75em;
          font-weight: 500;
          text-transform: uppercase;
          letter-spacing: 0.08em;
          color: var(--secondary-text-color);
        }

        .members {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
          margin: 0;
          padding: 0;
          list-style: none;
        }

        .members li {
          padding: 3px 10px;
          border-radius: 12px;
          font-size: 0.85em;
          overflow-wrap: anywhere;
          background: color-mix(in srgb, var(--primary-text-color) 7%, transparent);
        }
      `,
    ];
  }
}

void defineWhenHostReady(() => customElements, 'mos-detail-card', MosDetailCard);
