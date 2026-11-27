import type { HostBridge } from '@topos/ui/rpc.js';

export interface PluginDeclarationSummary {
  readonly tools: number;
  readonly controls: number;
  readonly surfaces: readonly { readonly title: string; readonly slot: string }[];
}
export interface PluginInstallPreview {
  readonly candidateId: string;
  readonly generation: number;
  readonly confirmationToken: string;
  readonly pluginId: string;
  readonly title: string;
  readonly version: string;
  readonly digest: string;
  readonly canInstall: boolean;
  readonly defaultEnabled: boolean;
  readonly dependencies: readonly {
    readonly id: string;
    readonly range: string;
    readonly required: boolean;
  }[];
  readonly declarations: PluginDeclarationSummary;
  readonly issues: readonly string[];
  readonly optionalIssues: readonly string[];
}
export type InstallationPhase =
  | 'inspecting'
  | 'preview-ready'
  | 'prepared'
  | 'committed'
  | 'cancelled'
  | 'rejected'
  | 'rolled-back'
  | 'recovery-required';
export interface PluginInstallReceipt {
  readonly operationId: string;
  readonly pluginId: string;
  readonly phase: InstallationPhase;
  readonly title: string;
  readonly version: string;
  readonly digest: string;
}
export interface PluginDetail {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly version: string;
  readonly digest: string;
  readonly source: 'bundled' | 'local';
  readonly state: string;
  readonly dependencies: readonly {
    readonly id: string;
    readonly title: string | null;
    readonly range: string;
    readonly required: boolean;
  }[];
  readonly contributions: PluginDeclarationSummary;
}
export interface PluginSourceDraft {
  readonly id: string;
  readonly locator: string;
  readonly displayName: string;
  readonly connection: 'not-connected';
}
export interface PluginPublishDraft {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly summary: string;
  readonly validation: 'not-checked' | 'valid';
  readonly inspection?: { readonly candidateId: string; readonly digest: string };
}
export interface PluginDraftDocument<T> {
  readonly schemaVersion: 1;
  readonly revision: number;
  readonly items: readonly T[];
}
export type PluginManagementBridge = Pick<HostBridge, 'call'>;

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('INVALID_PLUGIN_RESPONSE');
  }
  return value as Record<string, unknown>;
}
export function installPreviewOf(value: unknown): PluginInstallPreview {
  const row = record(value);
  if (
    typeof row.candidateId !== 'string' ||
    typeof row.confirmationToken !== 'string' ||
    !Number.isSafeInteger(row.generation) ||
    typeof row.canInstall !== 'boolean' ||
    !Array.isArray(row.dependencies) ||
    !Array.isArray(row.issues) ||
    !Array.isArray(row.optionalIssues)
  ) {
    throw new Error('INVALID_PLUGIN_PREVIEW');
  }
  const declarations = record(row.declarations);
  if (
    !Array.isArray(declarations.surfaces) ||
    typeof declarations.tools !== 'number' ||
    typeof declarations.controls !== 'number'
  ) {
    throw new Error('INVALID_PLUGIN_PREVIEW');
  }
  return row as unknown as PluginInstallPreview;
}
export function installReceiptOf(value: unknown): PluginInstallReceipt {
  const row = record(value);
  const phases: readonly unknown[] = [
    'inspecting',
    'preview-ready',
    'prepared',
    'committed',
    'cancelled',
    'rejected',
    'rolled-back',
    'recovery-required',
  ];
  if (typeof row.operationId !== 'string' || !phases.includes(row.phase)) {
    throw new Error('INVALID_PLUGIN_RECEIPT');
  }
  return row as unknown as PluginInstallReceipt;
}
export async function readPluginDrafts<T>(
  bridge: PluginManagementBridge,
  kind: 'sources' | 'publish-drafts',
): Promise<PluginDraftDocument<T>> {
  const row = record(await bridge.call(`plugin.${kind}.list`));
  if (row.schemaVersion !== 1 || !Number.isSafeInteger(row.revision) || !Array.isArray(row.items)) {
    throw new Error('INVALID_PLUGIN_DRAFTS');
  }
  return row as unknown as PluginDraftDocument<T>;
}
