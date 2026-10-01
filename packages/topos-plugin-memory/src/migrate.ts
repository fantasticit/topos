import type { PluginMigrationPlan, ToposPluginMigrationModule } from '@topos/plugin-node-api';

import { MEMORY_EMBEDDING_MODEL_SLOT, MEMORY_ORGANIZER_MODEL_SLOT } from './model-slots.js';

const SOURCE_ID = 'legacy-model-bindings';
const PROFILES_SELECTOR = '/models/profiles';

interface ClaimSpec {
  readonly key: string;
  readonly purpose: string;
}

const CLAIMS: readonly ClaimSpec[] = Object.freeze([
  Object.freeze({ key: MEMORY_EMBEDDING_MODEL_SLOT.key, purpose: 'embedding' }),
  Object.freeze({ key: MEMORY_ORGANIZER_MODEL_SLOT.key, purpose: 'chat' }),
]);

function pointerToken(value: string): string {
  return value.replaceAll('~', '~0').replaceAll('/', '~1');
}

function selectedOf(input: Parameters<ToposPluginMigrationModule['migrate']>[0]) {
  const source = input.sources[SOURCE_ID];
  return typeof source === 'object' && source !== null
    ? (source as Readonly<Record<string, unknown>>)
    : {};
}

function isLegacyProfile(profiles: readonly unknown[], profileId: string): boolean {
  return profiles.some(
    (profile) =>
      typeof profile === 'object' &&
      profile !== null &&
      (profile as Record<string, unknown>).id === profileId &&
      !('purpose' in profile),
  );
}

export function migrate(
  input: Parameters<ToposPluginMigrationModule['migrate']>[0],
): PluginMigrationPlan {
  const selected = selectedOf(input);
  const profiles = Array.isArray(selected[PROFILES_SELECTOR]) ? selected[PROFILES_SELECTOR] : [];
  const writes = CLAIMS.flatMap((claim) => {
    const profileId = selected[`/models/bindings/${claim.key}`];
    if (typeof profileId !== 'string' || !isLegacyProfile(profiles, profileId)) {
      return [];
    }
    return [
      {
        target: {
          locator: 'doc:config.json' as const,
          selector: `/models/migrationClaims/${pointerToken(profileId)}/${pointerToken(claim.key)}`,
        },
        value: {
          purpose: claim.purpose,
          inputModalities: ['text'],
          outputModalities: ['text'],
        },
      },
    ];
  });
  return Object.freeze({ writes: Object.freeze(writes), secretWrites: [], cleanup: [] });
}

export default { migrate } satisfies ToposPluginMigrationModule;
