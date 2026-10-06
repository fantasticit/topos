import type { PluginMigrationPlan, ToposPluginMigrationModule } from '@topos/plugin-node-api';

const LEGACY_SOURCE_ID = 'legacy-desktop-pet-preferences';
const OWNER_SOURCE_ID = 'desktop-pet-owner-settings';
const OWNER_LOCATOR = 'doc:plugin-settings/desktop-pet.json';

function sourceOf(
  input: Parameters<ToposPluginMigrationModule['migrate']>[0],
  sourceId: string,
): Readonly<Record<string, unknown>> {
  const source = input.sources[sourceId];
  return typeof source === 'object' && source !== null
    ? (source as Readonly<Record<string, unknown>>)
    : {};
}

export function migrate(
  input: Parameters<ToposPluginMigrationModule['migrate']>[0],
): PluginMigrationPlan {
  const legacy = sourceOf(input, LEGACY_SOURCE_ID);
  const owner = sourceOf(input, OWNER_SOURCE_ID);
  const hasLegacy = Object.hasOwn(legacy, '');
  const writes =
    hasLegacy && !Object.hasOwn(owner, '')
      ? [{ target: { locator: OWNER_LOCATOR, selector: '' }, value: legacy[''] }]
      : [];
  const cleanup = hasLegacy ? [{ sourceId: LEGACY_SOURCE_ID, selector: '' }] : [];
  return Object.freeze({
    writes: Object.freeze(writes),
    secretWrites: [],
    cleanup: Object.freeze(cleanup),
  });
}

export default { migrate } satisfies ToposPluginMigrationModule;
