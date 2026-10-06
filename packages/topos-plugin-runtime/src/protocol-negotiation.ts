import {
  negotiatePluginProtocol,
  type PluginProtocolVersion,
  type ToposPluginManifest,
} from '@topos/plugin-contract';

import {
  isBundledExecutablePluginCandidate,
  type BundledExecutablePluginCandidate,
  type PluginCandidate,
} from './candidate-pipeline.js';

const SUPPORTED_PLUGIN_PROTOCOL: PluginProtocolVersion = Object.freeze({ major: 1, minor: 0 });

export interface PluginProtocolIncompatibility {
  readonly state: 'incompatible';
  readonly code: 'PLUGIN_PROTOCOL_MAJOR_UNSUPPORTED';
  readonly reason: string;
}

export interface PluginProtocolBlock extends PluginProtocolIncompatibility {
  readonly pluginId: string;
}

export interface PluginDiscoveryBlock {
  readonly pluginId: string;
  readonly state: 'approval-required' | 'incompatible' | 'unavailable';
  readonly code: string;
  readonly reason: string;
}

export interface PluginProtocolCatalogEntry {
  readonly manifest: ToposPluginManifest;
  readonly source: PluginCandidate['source'];
  readonly packageRoot: string;
  readonly digest: string;
  readonly nativeCapabilities: readonly string[];
  readonly nativeCapabilityPolicies?: Readonly<Record<string, unknown>> | undefined;
  readonly compatArtifact?: PluginCandidate['compatArtifact'];
  readonly state: 'discovered' | 'approval-required' | 'incompatible' | 'unavailable';
  readonly code?: string;
  readonly reason?: string;
  readonly loadMigration?: BundledExecutablePluginCandidate['loadMigration'];
}

export function pluginProtocolIncompatibility(
  manifest: ToposPluginManifest,
): PluginProtocolIncompatibility | undefined {
  const negotiation = negotiatePluginProtocol(manifest.protocol, SUPPORTED_PLUGIN_PROTOCOL);
  if (negotiation.compatible) {
    return undefined;
  }
  return Object.freeze({
    state: 'incompatible',
    code: negotiation.code,
    reason:
      `插件协议主版本 ${String(negotiation.requested.major)} 不受支持；` +
      `当前支持 ${String(negotiation.supported.major)}。`,
  });
}

export function pluginProtocolBlocks(
  candidates: readonly { readonly manifest: ToposPluginManifest }[],
): ReadonlyMap<string, PluginProtocolBlock> {
  return new Map(
    candidates.flatMap((candidate) => {
      const incompatibility = pluginProtocolIncompatibility(candidate.manifest);
      return incompatibility === undefined
        ? []
        : [
            [
              candidate.manifest.id,
              { pluginId: candidate.manifest.id, ...incompatibility },
            ] as const,
          ];
    }),
  );
}

export function protocolCatalogOf(
  candidates: readonly PluginCandidate[],
  protocolBlocks: ReadonlyMap<string, PluginDiscoveryBlock>,
): readonly PluginProtocolCatalogEntry[] {
  return Object.freeze(
    candidates.map((candidate) => {
      const block = protocolBlocks.get(candidate.manifest.id);
      return Object.freeze({
        manifest: candidate.manifest,
        source: candidate.source,
        packageRoot: candidate.packageRoot,
        digest: candidate.digest,
        nativeCapabilities: candidate.nativeCapabilities ?? Object.freeze([]),
        ...(candidate.nativeCapabilityPolicies === undefined
          ? {}
          : { nativeCapabilityPolicies: candidate.nativeCapabilityPolicies }),
        ...(candidate.compatArtifact === undefined
          ? {}
          : { compatArtifact: candidate.compatArtifact }),
        state: block?.state ?? ('discovered' as const),
        ...(block === undefined ? {} : { code: block.code, reason: block.reason }),
        ...(block !== undefined ||
        !isBundledExecutablePluginCandidate(candidate) ||
        candidate.loadMigration === undefined
          ? {}
          : { loadMigration: candidate.loadMigration.bind(candidate) }),
      });
    }),
  );
}
