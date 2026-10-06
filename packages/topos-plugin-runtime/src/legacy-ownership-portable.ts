import type { SignedLegacyOwnershipProof } from '@topos/plugin-contract';

import {
  type LegacyOwnershipReference,
  type LegacyOwnershipRegistry,
} from './legacy-ownership-registry.js';

export async function importLegacyOwnershipProofsBefore<T>(options: {
  readonly proofs: readonly SignedLegacyOwnershipProof[];
  readonly registry: LegacyOwnershipRegistry;
  readonly references: readonly LegacyOwnershipReference[];
  readonly then: () => Promise<T>;
}): Promise<T> {
  const snapshot = await options.registry.importMany(options.proofs);
  for (const reference of options.references) {
    if (snapshot.claimOf(reference.kind, reference.id) === undefined) {
      throw new Error(`缺少历史所有权 proof：${reference.kind}:${reference.id}。`);
    }
  }
  return options.then();
}
