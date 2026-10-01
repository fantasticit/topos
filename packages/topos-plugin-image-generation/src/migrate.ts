import type { PluginMigrationPlan, ToposPluginMigrationModule } from '@topos/plugin-node-api';

import { IMAGE_GENERATION_NAMESPACE } from './types.js';

const SOURCE_ID = 'legacy-model-binding';
const LEGACY_SELECTOR = '/models/imageGenId';
const TARGET_SELECTOR = `/models/bindings/${IMAGE_GENERATION_NAMESPACE}`;

function selectedOf(input: Parameters<ToposPluginMigrationModule['migrate']>[0]) {
  const source = input.sources[SOURCE_ID];
  return typeof source === 'object' && source !== null
    ? (source as Readonly<Record<string, unknown>>)
    : {};
}

export function migrate(
  input: Parameters<ToposPluginMigrationModule['migrate']>[0],
): PluginMigrationPlan {
  const selected = selectedOf(input);
  const legacyId = selected[LEGACY_SELECTOR];
  const currentId = selected[TARGET_SELECTOR];
  const writes =
    currentId === undefined && typeof legacyId === 'string' && legacyId !== ''
      ? [
          {
            target: { locator: 'doc:config.json', selector: TARGET_SELECTOR },
            value: legacyId,
          },
        ]
      : [];
  return Object.freeze({ writes: Object.freeze(writes), secretWrites: [], cleanup: [] });
}

export default { migrate } satisfies ToposPluginMigrationModule;
