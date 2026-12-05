/**
 * Server side of the plugin framework (types shared with the display are in
 * `@mantel/shared` `plugins.ts`). A plugin is one folder under `plugins/` exporting a
 * `Plugin`; the registry owns its config, secrets and lifecycle. See `docs/plugins.md`.
 */
import type {
  AuthorizeUrlResponse,
  ConfigValue,
  DigestNoticeInput,
  IntegrationConfig,
  IntegrationId,
  PluginActionResponse,
  PluginBlocksInput,
  PluginChipInput,
  PluginManifest,
  PluginRuntime,
} from '@mantel/shared';
import type { ProviderContext } from '../providers/types.js';

/** Merged values a plugin receives: config by field key, secrets by field key, both store-over-env. */
export interface PluginValues {
  config: IntegrationConfig;
  secrets: Record<string, string>;
}

export interface Plugin extends PluginRuntime<ProviderContext> {
  manifest: PluginManifest;
  /** OAuth plugins (`manifest.connect === 'oauth'`): where to send the browser. */
  authorizeUrl?(): AuthorizeUrlResponse;
  /** OAuth plugins: the address the provider redirected to (or pasted back). Connects on success. */
  callback?(url: string): Promise<void>;
  /** Fill server-computed read-only fields (a redirect URI) into the status config. */
  computed?(): IntegrationConfig;

  /* ---- what it shows on the display (`manifest.contributes`); see docs/plugins.md ---- */

  /**
   * The blocks a card, Ambient line or sheet draws, by the name the manifest gives as `data`.
   * Null shows nothing (an Ambient line with nothing to say); undefined means no such name.
   */
  blocks?(name: string): Blocks | Promise<Blocks>;
  /**
   * The same blocks drawn from `config` instead of the saved values, without storing or
   * announcing anything: Settings' live preview while someone types.
   */
  preview?(config: IntegrationConfig, name: string): Blocks | Promise<Blocks>;
  /** Choices a setup row offers (Sports: the teams of league `q`). Throw an HttpError when it cannot. */
  options?(
    name: string,
    q: string,
  ): Promise<Array<{ value: string; label: string }>> | Array<{ value: string; label: string }>;
  /** The dock chip, by name. Null hides it (or shows the manifest's `idle` chip). */
  chip?(name: string): Chip | Promise<Chip>;
  /** A button was pressed on a card, sheet or banner. Throw an HttpError for a bad request. */
  action?(name: string, args: Record<string, ConfigValue>): Promise<PluginActionResponse>;
  /**
   * Lines for a person's morning digest (Family heads-up: things from email that are not on the
   * calendar). `personId` null is the household.
   */
  digest?(personId: string | null): DigestNoticeInput[] | Promise<DigestNoticeInput[]>;
}

type Blocks = PluginBlocksInput | null | undefined;
type Chip = PluginChipInput | null | undefined;

export type PluginFactory = (ctx: ProviderContext) => Plugin;

export interface PluginStatusFields {
  state: 'not_set_up' | 'connected' | 'error' | 'disabled';
  summary: string;
  lastOkAt: string | null;
  lastError: string | null;
}

export type { IntegrationId };
