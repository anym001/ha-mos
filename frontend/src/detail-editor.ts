import { LitElement, html, css, nothing } from 'lit';
import type { CSSResultGroup, PropertyValues, TemplateResult } from 'lit';
import { property, state } from 'lit/decorators.js';
import { fireEvent } from 'custom-card-helpers';
import type { HomeAssistant, LovelaceCardEditor } from 'custom-card-helpers';
import type { UnsubscribeFunc } from 'home-assistant-js-websocket';

import type { MosDetailCardConfig } from './types';
import { subscribeDeviceRegistry } from './devices';
import type { DeviceRegistryEntry, MosDeviceKind } from './devices';
import { DETAIL_DEFAULTS, DETAIL_TOGGLES, MAX_HISTORY_HOURS, visibleDetailFields } from './config';
import { isGuestKind } from './detail';
import { GUEST_KINDS } from './overview';
import { localize, setLanguage } from './localize/localize';
import { defineWhenHostReady } from './register';

/** The action options, paired with the action the card falls back to without them. */
const ACTIONS: Readonly<Record<string, string>> = {
  tap_action: 'more-info',
  hold_action: 'none',
  double_tap_action: 'none',
};

/** Fields with a line of explanation under them, at `detail_editor.<field>_hint`. */
const HINTED: readonly string[] = ['title', 'show_update_button'];

interface FormSchema {
  name: string;
  selector: Record<string, unknown>;
}

/** The detail card's editor: the device, then the options that device has a use for. */
export class MosDetailCardEditor extends LitElement implements LovelaceCardEditor {
  @property({ attribute: false }) public hass?: HomeAssistant;

  @state() private _config?: MosDetailCardConfig;

  @state() private _devices: DeviceRegistryEntry[] = [];

  private _unsubscribe?: UnsubscribeFunc;

  public setConfig(config: MosDetailCardConfig): void {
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
      this._devices = devices;
    });
  }

  private _kind(): MosDeviceKind | undefined {
    const kind = this._devices.find((device) => device.id === this._config?.device_id)?.model_id;

    return isGuestKind(kind) ? kind : undefined;
  }

  private _schema(data: Record<string, unknown>): FormSchema[] {
    return [
      {
        name: 'device_id',
        selector: { device: { filter: GUEST_KINDS.map((kind) => ({ integration: 'mos', model_id: kind })) } },
      },
      ...visibleDetailFields(this._kind(), data).map((name) => ({ name, selector: this._selector(name) })),
    ];
  }

  private _selector(name: string): Record<string, unknown> {
    if (name in ACTIONS) {
      return { ui_action: { default_action: ACTIONS[name] } };
    }
    if (name === 'history_hours') {
      return { number: { min: 1, max: MAX_HISTORY_HOURS, mode: 'slider' } };
    }

    return (DETAIL_TOGGLES as readonly string[]).includes(name) ? { boolean: {} } : { text: {} };
  }

  protected render(): TemplateResult | typeof nothing {
    if (!this._config || !this.hass) {
      return nothing;
    }

    const data = { ...DETAIL_DEFAULTS, ...this._config };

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

  private _computeLabel = (schema: FormSchema): string => localize(`detail_editor.${schema.name}`);

  private _computeHelper = (schema: FormSchema): string =>
    HINTED.includes(schema.name) ? localize(`detail_editor.${schema.name}_hint`) : '';

  private _valueChanged(ev: CustomEvent): void {
    if (!this._config) {
      return;
    }

    const config = { ...this._config, ...(ev.detail.value as Record<string, unknown>) } as MosDetailCardConfig;

    // The form hands back every field on the first change, so what stands at
    // its default or was cleared is dropped to keep the YAML clean.
    for (const [option, value] of Object.entries(DETAIL_DEFAULTS)) {
      if (config[option] === value) {
        delete config[option];
      }
    }
    for (const option of ['device_id', 'title', ...Object.keys(ACTIONS)]) {
      if (!config[option]) {
        delete config[option];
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

/** Settles once `mos-detail-card-editor` can be created; `getConfigElement` waits for it. */
export const detailEditorDefined = defineWhenHostReady(
  () => customElements,
  'mos-detail-card-editor',
  MosDetailCardEditor,
);
