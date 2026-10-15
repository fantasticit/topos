import type { PluginMigrationPlan, ToposPluginMigrationModule } from '@topos/plugin-node-api';

import { IMAGE_GENERATION_NAMESPACE } from './types.js';

const SOURCE_ID = 'legacy-model-binding';
const LEGACY_SELECTOR = '/models/imageGenId';
const PROFILES_SELECTOR = '/models/profiles';
const TARGET_SELECTOR = `/models/bindings/${IMAGE_GENERATION_NAMESPACE}`;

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
  ) as Readonly<Record<string, unknown>> | undefined;
  const writes: PluginMigrationPlan['writes'][number][] = [];
  if (currentId === undefined && profileId !== undefined) {
    writes.push({
      target: { locator: 'doc:config.json', selector: TARGET_SELECTOR },
      value: profileId,
    });
  }
  if (legacyProfile !== undefined && profileId !== undefined) {
    const chatRoute =
      typeof legacyProfile.model === 'string' && /^gemini/i.test(legacyProfile.model);
    writes.push({
      target: {
        locator: 'doc:config.json',
        selector: `/models/migrationClaims/${pointerToken(profileId)}/${pointerToken(
          IMAGE_GENERATION_NAMESPACE,
        )}`,
      },
      value: {
        purpose: chatRoute ? 'chat' : 'image-generation',
        inputModalities: ['text'],
        outputModalities: chatRoute ? ['text', 'image'] : ['image'],
        extensions: {
          [IMAGE_GENERATION_NAMESPACE]: { legacyRoute: chatRoute ? 'chat' : 'images' },
        },
      },
    });
  }
  return Object.freeze({ writes: Object.freeze(writes), secretWrites: [], cleanup: [] });
}

export default { migrate } satisfies ToposPluginMigrationModule;
