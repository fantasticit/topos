import type { PluginMigrationPlan, ToposPluginMigrationModule } from '@topos/plugin-node-api';

import { IMAGE_UNDERSTANDING_CONFIG_KEY } from './runtime.js';

const SOURCE_ID = 'legacy-model-binding';
const LEGACY_SELECTOR = '/models/visionId';
const PROFILES_SELECTOR = '/models/profiles';
const TARGET_SELECTOR = `/models/bindings/${IMAGE_UNDERSTANDING_CONFIG_KEY}`;

function pointerToken(value: string): string {
  return value.replaceAll('~', '~0').replaceAll('/', '~1');
}

function selectedOf(input: Parameters<ToposPluginMigrationModule['migrate']>[0]) {
  const source = input.sources[SOURCE_ID];
  return typeof source === 'object' && source !== null
    ? (source as Readonly<Record<string, unknown>>)
    : {};
}

function profileIdOf(currentId: unknown, legacyId: unknown): string | undefined {
  if (typeof currentId === 'string' && currentId !== '') {
    return currentId;
  }
  return typeof legacyId === 'string' && legacyId !== '' ? legacyId : undefined;
}

export function migrate(
  input: Parameters<ToposPluginMigrationModule['migrate']>[0],
): PluginMigrationPlan {
  const selected = selectedOf(input);
  const legacyId = selected[LEGACY_SELECTOR];
  const currentId = selected[TARGET_SELECTOR];
  const profileId = profileIdOf(currentId, legacyId);
  const profiles = Array.isArray(selected[PROFILES_SELECTOR]) ? selected[PROFILES_SELECTOR] : [];
  const legacyProfile = profiles.find(
    (profile) =>
      typeof profile === 'object' &&
      profile !== null &&
      (profile as Record<string, unknown>).id === profileId &&
      !('purpose' in profile),
  );
  const writes: PluginMigrationPlan['writes'][number][] = [];
  if (currentId === undefined && profileId !== undefined) {
    writes.push({
      target: { locator: 'doc:config.json', selector: TARGET_SELECTOR },
      value: profileId,
    });
  }
  if (legacyProfile !== undefined && profileId !== undefined) {
    writes.push({
      target: {
        locator: 'doc:config.json',
        selector: `/models/migrationClaims/${pointerToken(profileId)}/${pointerToken(
          IMAGE_UNDERSTANDING_CONFIG_KEY,
        )}`,
      },
      value: {
        purpose: 'chat',
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
      },
    });
  }
  return Object.freeze({ writes: Object.freeze(writes), secretWrites: [], cleanup: [] });
}

export default { migrate } satisfies ToposPluginMigrationModule;
