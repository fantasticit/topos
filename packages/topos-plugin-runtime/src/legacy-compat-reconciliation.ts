import type { PluginCompatDeclaration } from '@topos/plugin-contract';

import type { PluginCompatArtifactIdentity } from './candidate-pipeline.js';
import type { LegacyOwnershipSnapshot } from './legacy-ownership-registry.js';

interface CompatManifestIdentity {
  readonly id: string;
  readonly compat?: PluginCompatDeclaration | undefined;
}

export type LegacyCompatReconciliation =
  | { readonly compatible: true }
  | {
      readonly compatible: false;
      readonly code:
        | 'LEGACY_OWNERSHIP_UNPROVEN'
        | 'LEGACY_OWNER_MISMATCH'
        | 'LEGACY_COMPAT_ARTIFACT_MISSING'
        | 'LEGACY_COMPAT_VERSION_MISMATCH'
        | 'LEGACY_COMPAT_DIGEST_MISMATCH';
      readonly kind: 'event' | 'tool';
      readonly id: string;
    };

export function reconcileLegacyOwnershipManifest(
  manifest: CompatManifestIdentity,
  artifact: PluginCompatArtifactIdentity | undefined,
  ownership: LegacyOwnershipSnapshot,
): LegacyCompatReconciliation {
  const compat = manifest.compat;
  if (compat === undefined) {
    return Object.freeze({ compatible: true });
  }
  if (artifact === undefined) {
    return Object.freeze({
      compatible: false,
      code: 'LEGACY_COMPAT_ARTIFACT_MISSING',
      kind: 'event',
      id: compat.ownedLegacyEventTypes[0] ?? compat.ownedLegacyToolIds[0] ?? manifest.id,
    });
  }
  const references = [
    ...compat.ownedLegacyEventTypes.map((id) => ({ kind: 'event' as const, id })),
    ...compat.ownedLegacyToolIds.map((id) => ({ kind: 'tool' as const, id })),
  ];
  if (references.length === 0) {
    return Object.freeze({
      compatible: false,
      code: 'LEGACY_OWNERSHIP_UNPROVEN',
      kind: 'event',
      id: manifest.id,
    });
  }
  let unproven: (typeof references)[number] | undefined;
  for (const reference of references) {
    const claim = ownership.claimOf(reference.kind, reference.id);
    if (claim === undefined) {
      unproven ??= reference;
      continue;
    }
    if (claim.owner.kind !== 'plugin' || claim.owner.pluginId !== manifest.id) {
      return Object.freeze({
        compatible: false,
        code: 'LEGACY_OWNER_MISMATCH',
        ...reference,
      });
    }
    if (claim.compatVersion !== compat.version || claim.compatVersion !== artifact.version) {
      return Object.freeze({
        compatible: false,
        code: 'LEGACY_COMPAT_VERSION_MISMATCH',
        ...reference,
      });
    }
    if (claim.compatDigest !== artifact.digest) {
      return Object.freeze({
        compatible: false,
        code: 'LEGACY_COMPAT_DIGEST_MISMATCH',
        ...reference,
      });
    }
  }
  return unproven === undefined
    ? Object.freeze({ compatible: true })
    : Object.freeze({
        compatible: false,
        code: 'LEGACY_OWNERSHIP_UNPROVEN',
        ...unproven,
      });
}
