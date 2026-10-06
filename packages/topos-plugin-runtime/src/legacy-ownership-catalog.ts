import {
  parseLegacyOwnershipCatalogPayload,
  type LegacyOwnershipClaim,
} from '@topos/plugin-contract';

function keyOf(claim: LegacyOwnershipClaim): string {
  return `${claim.kind}:${claim.id}`;
}

function canonicalClaim(claim: LegacyOwnershipClaim): LegacyOwnershipClaim {
  if (claim.kind === 'event') {
    return {
      kind: 'event',
      id: claim.id,
      owner: { kind: 'plugin', pluginId: claim.owner.pluginId },
      compatVersion: claim.compatVersion,
      compatDigest: claim.compatDigest,
    };
  }
  return {
    kind: 'tool',
    id: claim.id,
    owner:
      claim.owner.kind === 'platform'
        ? { kind: 'platform' }
        : { kind: 'plugin', pluginId: claim.owner.pluginId },
    compatVersion: claim.compatVersion,
    compatDigest: claim.compatDigest,
  };
}

export function generateLegacyOwnershipCatalogPayload(options: {
  readonly issuer: string;
  readonly claims: readonly LegacyOwnershipClaim[];
}): string {
  const byId = new Map<string, LegacyOwnershipClaim>();
  for (const input of options.claims) {
    const claim = canonicalClaim(input);
    const key = keyOf(claim);
    const existing = byId.get(key);
    if (existing !== undefined && JSON.stringify(existing) !== JSON.stringify(claim)) {
      throw new Error(`历史所有权 claim 冲突：${key}。`);
    }
    byId.set(key, claim);
  }
  const text = `${JSON.stringify({
    schema: 'topos.legacy-ownership-catalog',
    version: 1,
    protocolMajor: 1,
    issuer: options.issuer,
    claims: [...byId.values()].sort((left, right) => keyOf(left).localeCompare(keyOf(right))),
  })}\n`;
  parseLegacyOwnershipCatalogPayload(text);
  return text;
}
