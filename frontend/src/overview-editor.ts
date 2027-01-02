import { LitElement, html, css, nothing } from 'lit';
import type { CSSResultGroup, PropertyValues, TemplateResult } from 'lit';
import { property, state } from 'lit/decorators.js';
import { fireEvent } from 'custom-card-helpers';
import type { HomeAssistant, LovelaceCardEditor } from 'custom-card-helpers';
import type { UnsubscribeFunc } from 'home-assistant-js-websocket';

import type { MosOverviewCardConfig } from './types';
import { findServerDevices, subscribeDeviceRegistry } from './devices';
import type { DeviceRegistryEntry } from './devices';
import { MAX_HISTORY_HOURS, OVERVIEW_DEFAULTS, OVERVIEW_TOGGLES } from './config';
import { localize, setLanguage } from './localize/localize';
import { defineWhenHostReady } from './register';

/** The action options by the part they belong to, each with what the card does without it. */
const ACTIONS: Readonly<Record<'server' | 'pool', Readonly<Record<string, string>>>> = {
  server: { server_tap_action: 'none', server_hold_action: 'none', server_double_tap_action: 'none' },
  pool: { pool_tap_action: 'more-info', pool_hold_action: 'none', pool_double_tap_action: 'none' },
};

const ACTION_OPTIONS = Object.values(ACTIONS).flatMap((actions) => Object.keys(actions));

interface FormSchema {
  name: string;
  /** Absent on an `expandable` section, which holds fields rather than a value. */
  selector?: Record<string, unknown>;
  type?: 'expandable';
  flatten?: boolean;
  title?: string;
  icon?: string;
  schema?: FormSchema[];
}

/** The overview card's editor: the server, a title, its sections and where a kind leads. */
export class MosOverviewCardEditor extends LitElement implements LovelaceCardEditor {
  @property({ attribute: false }) public hass?: HomeAssistant;

  @state() private _config?: MosOverviewCardConfig;

  @state() private _servers: DeviceRegistryEntry[] = [];

  private _unsubscribe?: UnsubscribeFunc;

  public setConfig(config: MosOverviewCardConfig): void {
    this._config = config;
  }

  public connectedCallback(): void {
    super.connectedCallback();
    this._subscribe();
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this._unsubscribe?.();
    this._unsubscribe = undefined;
  }

  protected willUpdate(changedProps: PropertyValues): void {
    if (changedProps.has('hass')) {
      setLanguage(this.hass?.locale?.language);
    }
  }

  protected updated(changedProps: PropertyValues): void {
    if (changedProps.has('hass')) {
      this._subscribe();
    }
  }

  private _subscribe(): void {
    if (this._unsubscribe || !this.isConnected || !this.hass?.connection) {
      return;
    }

    this._unsubscribe = subscribeDeviceRegistry(this.hass.connection, (devices) => {
      this._servers = findServerDevices(devices);
    });
  }

  private _schema(data: Record<string, unknown>): FormSchema[] {
    return [
      { name: 'title', selector: { text: {} } },
      {
        name: 'server',
        selector: {
          select: {
            mode: 'dropdown',
            options: [
              { value: '', label: localize('editor.all_servers') },
              ...this._servers.map((server) => ({
                value: server.id,
                label: server.name_by_user || server.name || server.id,
              })),
            ],
          },
        },
      },
      ...OVERVIEW_TOGGLES.flatMap((option): FormSchema[] => [
        { name: option, selector: { boolean: {} } },
        ...(option === 'show_history' && data.show_history
          ? [{ name: 'history_hours', selector: { number: { min: 1, max: MAX_HISTORY_HOURS, mode: 'slider' } } }]
          : []),
      ]),
      { name: 'navigation_path', selector: { text: {} } },
      this._actionSection('server', 'mdi:nas'),
      ...(data.show_storage ? [this._actionSection('pool', 'mdi:database')] : []),
    ];
  }

  private _actionSection(part: keyof typeof ACTIONS, icon: string): FormSchema {
    return {
      name: `${part}_actions`,
      type: 'expandable',
      flatten: true,
      title: localize(`overview_editor.${part}_actions`),
      icon,
      schema: Object.entries(ACTIONS[part]).map(([name, fallback]) => ({
        name,
        selector: { ui_action: { default_action: fallback } },
      })),
    };
  }

  private _data(config: MosOverviewCardConfig): Record<string, unknown> {
    const data: Record<string, unknown> = {
      title: config.title ?? '',
      server: config.server ?? '',
      navigation_path: config.navigation_path ?? '',
      history_hours: config.history_hours ?? OVERVIEW_DEFAULTS.history_hours,
    };

    for (const option of ACTION_OPTIONS) {
      data[option] = config[option];
    }

    for (const option of OVERVIEW_TOGGLES) {
      const value = config[option];
      data[option] = typeof value === 'boolean' ? value : OVERVIEW_DEFAULTS[option];
    }

    return data;
  }

  protected render(): TemplateResult | typeof nothing {
    if (!this._config || !this.hass) {
      return nothing;
    }

    const data = this._data(this._config);

    return html`
      <ha-form
        .hass=${this.hass}
        .data=${data}
        .schema=${this._schema(data)}
        .computeLabel=${this._computeLabel}
        .computeHelper=${this._computeHelper}
        @value-changed=${this._valueChanged}
      ></ha-form>
    `;
  }

  private _computeLabel = (schema: { name: string }): string => localize(`overview_editor.${schema.name}`);

  private _computeHelper = (schema: { name: string }): string =>
    schema.name === 'navigation_path' ? localize('overview_editor.navigation_path_hint') : '';

  private _valueChanged(ev: CustomEvent): void {
    if (!this._config) {
      return;
    }

    const value = ev.detail.value as Record<string, unknown>;
    const config = { ...this._config, ...value } as MosOverviewCardConfig;

    // What is left at its default stays out of the YAML: the form hands back
    // every field on the first change, not just the one that was flipped.
    for (const option of [...OVERVIEW_TOGGLES, 'history_hours'] as const) {
      if (config[option] === OVERVIEW_DEFAULTS[option]) {
        delete config[option];
      }
    }

    // Cleared fields come back empty; dropped so the YAML stays clean.
    for (const key of ['title', 'server', 'navigation_path', ...ACTION_OPTIONS]) {
      if (!value[key]) {
        delete config[key];
      }
    }

    fireEvent(this, 'config-changed', { config });
  }

  static get styles(): CSSResultGroup {
    return css`
      ha-form {
        display: block;
      }
    `;
  }
}

/** Settles once `mos-overview-card-editor` can be created; `getConfigElement` waits for it. */
export const overviewEditorDefined = defineWhenHostReady(
  () => customElements,
  'mos-overview-card-editor',
  MosOverviewCardEditor,
);
