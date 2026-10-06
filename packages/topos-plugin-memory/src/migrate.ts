import type { PluginMigrationPlan, ToposPluginMigrationModule } from '@topos/plugin-node-api';

import { MEMORY_EMBEDDING_MODEL_SLOT, MEMORY_ORGANIZER_MODEL_SLOT } from './model-slots.js';
import { decodeMemorySettings } from './settings.js';

const SOURCE_ID = 'legacy-model-bindings';
const PROFILES_SELECTOR = '/models/profiles';
const LEGACY_SETTINGS_SOURCE_ID = 'legacy-memory-settings';
const OWNER_SETTINGS_SOURCE_ID = 'memory-owner-settings';
const LEGACY_PROPOSAL_FORMATION_SELECTOR = '/memoryProposals';
const OWNER_SETTINGS_LOCATOR = 'doc:plugin-settings/memory.json';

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

function selectedSourceOf(
  input: Parameters<ToposPluginMigrationModule['migrate']>[0],
  sourceId: string,
) {
  const source = input.sources[sourceId];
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
  const selected = selectedSourceOf(input, SOURCE_ID);
  const profiles = Array.isArray(selected[PROFILES_SELECTOR]) ? selected[PROFILES_SELECTOR] : [];
  const modelWrites = CLAIMS.flatMap((claim) => {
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
  const legacySettings = selectedSourceOf(input, LEGACY_SETTINGS_SOURCE_ID);
  const ownerSettings = selectedSourceOf(input, OWNER_SETTINGS_SOURCE_ID);
  const legacyProposalFormation = legacySettings[LEGACY_PROPOSAL_FORMATION_SELECTOR];
  const ownerValue = Object.hasOwn(ownerSettings, '') ? ownerSettings[''] : undefined;
  const decodedOwner = decodeMemorySettings(ownerValue);
  const recoverableLegacy = typeof legacyProposalFormation === 'boolean';
  const shouldClaimLegacySetting = decodedOwner === null && recoverableLegacy;
  const settingsWrites = shouldClaimLegacySetting
    ? [
        {
          target: { locator: OWNER_SETTINGS_LOCATOR, selector: '' },
          value: { version: 1, proposalFormation: legacyProposalFormation },
        },
      ]
    : [];
  const canCleanupLegacy =
    Object.hasOwn(legacySettings, LEGACY_PROPOSAL_FORMATION_SELECTOR) &&
    (decodedOwner !== null || recoverableLegacy);
  const cleanup = canCleanupLegacy
    ? [{ sourceId: LEGACY_SETTINGS_SOURCE_ID, selector: LEGACY_PROPOSAL_FORMATION_SELECTOR }]
    : [];
  return Object.freeze({
    writes: Object.freeze([...modelWrites, ...settingsWrites]),
    secretWrites: [],
    cleanup: Object.freeze(cleanup),
  });
}

export default { migrate } satisfies ToposPluginMigrationModule;
