import {
  parseAssetSelectionRef,
  readSessionAssetSelection,
  resolvePluginAssetOwner,
  type WorkspaceContext,
} from '@topos/core';
import type { SummonRef } from '@topos/core/protocol';
import type { ToposHost } from './host.js';
import { diagnosticRuntimeOf } from './diagnostics/plugins.js';
import { HostError } from './errors.js';
import { kernelPluginCapabilitiesOf } from './kernel-plugins.js';
import { capabilityEnabledSet } from './host-capabilities.js';
import { readDisabledCapabilities } from './capability-state.js';

/** 当前格式由core读取；遗留格式只由拥有它的插件解析。 */
export async function hostAssetSelection(
  host: ToposHost,
  workspace: WorkspaceContext,
  sessionId: string,
): Promise<SummonRef | undefined> {
  const stored = await readSessionAssetSelection(workspace, sessionId);
  if (stored.state === 'selected') {
    return validateSelection(host, stored.selection);
  }
  if (stored.state === 'none') {
    return undefined;
  }
  const rows = await (
    await diagnosticRuntimeOf(host)
  ).catalog('asset-selection', {
    workspaceId: workspace.manifest.id,
    sessionId,
    raw: stored.raw,
  });
  const selected = rows.filter((row) => row.items !== null && row.items !== undefined);
  if (selected.length > 1) {
    throw new HostError(
      'ASSET_SELECTION_CONFLICT',
      `多个插件同时提供了会话选择：${selected
        .map((row) => row.owner)
        .sort()
        .join('、')}。请停用冲突插件后重试。`,
    );
  }
  return selected[0] === undefined
    ? undefined
    : validateSelection(host, parseAssetSelectionRef(selected[0].items));
}

export async function prepareHostAssetSelection(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
  input: unknown,
): Promise<void> {
  const selection = await validateSelection(host, parseAssetSelectionRef(input));
  const methods = kernelPluginCapabilitiesOf(host)
    .filter((one) => one.pluginId === selection.provider)
    .flatMap((one) =>
      one.contribution.assetSelectionMethod ? [one.contribution.assetSelectionMethod] : [],
    );
  if (new Set(methods).size !== 1) {
    throw new HostError(
      'ASSET_SELECTION_UNAVAILABLE',
      '当前插件没有提供可用的资产选择入口。请重新安装插件后重试。',
    );
  }
  await (
    await diagnosticRuntimeOf(host)
  ).dispatchControl(`${selection.provider}.${methods[0]}`, {
    workspaceId,
    sessionId,
    ...selection,
  });
}

async function validateSelection(host: ToposHost, selection: SummonRef): Promise<SummonRef> {
  const plugins = kernelPluginCapabilitiesOf(host);
  return resolvePluginAssetOwner(
    selection,
    plugins,
    capabilityEnabledSet({
      env: host.env,
      disabled: await readDisabledCapabilities(host.process.docs),
      plugins,
    }),
  );
}
