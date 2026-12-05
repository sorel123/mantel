/**
 * Mock-mode plugins: the real manifests with fixture statuses, so Settings and the wizard
 * can be built and screenshotted with no accounts. Saving values and toggles works (they go
 * to the same stores), Test always succeeds, and nothing talks to the outside world.
 */
import type { PluginManifest } from '@mantel/shared';
import { integrationStatuses } from '@mantel/shared/fixtures';
import type { Plugin } from './types.js';
import { mailinPlugin, mockMailbox, mockMailinFallback } from './mailin/index.js';
import type { PackDeps } from './pack/util.js';
import { packPlugins } from './index.js';
import {
  localPlugins,
  googleManifest,
  homeAssistantManifest,
  icalManifest,
  inboxManifest,
  mailinManifest,
  icloudManifest,
  mealsManifest,
  photosManifest,
  immichManifest,
  googlePhotosManifest,
  photoFolderManifest,
  pollenManifest,
  quipsManifest,
  routesManifest,
  timersManifest,
  trashManifest,
  weatherManifest,
  digestManifest,
  remindersManifest,
  todoistManifest,
  haTodoManifest,
  ringManifest,
} from './index.js';

export const builtInManifests: PluginManifest[] = [
  googleManifest,
  icalManifest,
  icloudManifest,
  homeAssistantManifest,
  photosManifest,
  immichManifest,
  googlePhotosManifest,
  photoFolderManifest,
  routesManifest,
  pollenManifest,
  weatherManifest,
  quipsManifest,
  mealsManifest,
  trashManifest,
  timersManifest,
  inboxManifest,
  mailinManifest,
  digestManifest,
  ...packPlugins().map((p) => p.manifest),
  remindersManifest,
  todoistManifest,
  haTodoManifest,
  ringManifest,
];

/** The manifests whose plugins run for real in mock mode (they need no outside service). */
const LOCAL = new Set<string>([
  trashManifest.id,
  timersManifest.id,
  inboxManifest.id,
  mailinManifest.id,
  digestManifest.id,
  ...packPlugins().map((p) => p.manifest.id),
]);

/** `empty`: MOCK_EMPTY, a fresh install: Forward to Mantel is not set up and delivers nothing. */
export function mockPlugins(
  now: () => Date = () => new Date(),
  deps: Omit<PackDeps, 'mock' | 'fetch'> = {},
  opts: { empty?: boolean } = {},
): Plugin[] {
  const mocked = builtInManifests
    .filter((m) => !LOCAL.has(m.id))
    .map((manifest) => ({
      manifest,
      start() {},
      stop() {},
      apply() {},
      async test() {
        return {
          ok: true,
          message: `${manifest.name} answered (mock mode, nothing was contacted).`,
        };
      },
      status() {
        const fixture = integrationStatuses(now()).find((s) => s.id === manifest.id)!;
        return {
          state: fixture.state === 'disabled' ? 'not_set_up' : fixture.state,
          summary: fixture.state === 'disabled' ? 'Not set up' : fixture.summary,
          lastOkAt: fixture.lastOkAt,
          lastError: fixture.lastError,
        };
      },
      computed() {
        const fixture = integrationStatuses(now()).find((s) => s.id === manifest.id)!;
        return fixture.config;
      },
      ...(manifest.connect === 'oauth'
        ? {
            authorizeUrl: () => ({
              url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=mock&scope=calendar',
              redirectUri: 'http://localhost:8787/api/calendar/google/callback',
              pasteBack: true,
            }),
            callback: async () => {},
          }
        : {}),
    }));
  const mailin = opts.empty
    ? mailinPlugin({ open: mockMailbox(now()) })
    : mailinPlugin({ open: mockMailbox(now()), fallback: mockMailinFallback });
  return [...mocked, ...localPlugins({ ...deps, mock: true }), mailin];
}
