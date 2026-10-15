/**
 * 真实资料库插件装进真实宿主的夹具（硬切 C3a 自 `topos-host/test` 迁入）。
 *
 * 宿主包不再依赖资料库插件，需要它真实行为的用例统一在验收包里装配：插件入口、清单与
 * 资料库落盘都走真实实现，宿主只经通用 `plugin.call` 与插件间调用碰它。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import artifactPlugin from '@test-plugin/artifact';
import workPlugin from '@test-plugin/work';
import { externalAgentPlugin } from '@topos/plugin-external-agent';
import {
  DEFAULT_OUTPUT_DIRNAME,
  artifactLibraryFor,
  type ArtifactVia,
} from '@topos/plugin-artifact';

import type { ToposHost } from '@/host.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';

import { OFFICIAL_PLUGIN_CATALOG } from './official-plugin-catalog.js';
import { contributionsOf } from '@host-test/plugin-contribution-fixture.js';
import { withHost } from '@host-test/support.js';

export const ARTIFACT_PLUGIN_ID = '@topos/plugin-artifact';

export const ARTIFACT_PLUGIN_CATALOG = OFFICIAL_PLUGIN_CATALOG.filter(
  (entry) => entry.manifest.id === ARTIFACT_PLUGIN_ID,
);

export async function artifactPluginContributions() {
  return contributionsOf([{ id: ARTIFACT_PLUGIN_ID, module: artifactPlugin }]);
}

export function installArtifactPluginCatalog(host: ToposHost): void {
  installPluginCatalog(host, ARTIFACT_PLUGIN_CATALOG);
}

export function artifactControlRequest(
  id: string | number,
  method: string,
  params: Record<string, unknown> = {},
) {
  return {
    jsonrpc: '2.0' as const,
    id,
    method: 'plugin.call',
    params: { pluginId: ARTIFACT_PLUGIN_ID, method, params },
  };
}

export async function withArtifactHost<T>(
  run: (host: ToposHost, home: string) => Promise<T>,
  options: NonNullable<Parameters<typeof withHost>[1]> = {},
): Promise<T> {
  return withHost(run, {
    ...options,
    pluginCatalog: ARTIFACT_PLUGIN_CATALOG,
    pluginContributions: await artifactPluginContributions(),
  });
}

/**
 * 发布一件产物：**内容进资料库，同时落进交付目录**。
 *
 * 两步都做才是产线的形态——`artifact_publish` 自己把内容写进 `out/<name>`，收录那一路
 * 则本来就是从 `out/` 里扫进来的。**只进库不落盘的夹具会得到一张空表**：列举滤掉交付
 * 目录里已经没有的那些。返回产物标识与那个交付文件的路径。
 */
export async function publishDelivered(
  host: ToposHost,
  workspaceId: string,
  name: string,
  options: {
    readonly content?: Uint8Array;
    readonly mediaType?: string;
    readonly via?: ArtifactVia;
  } = {},
): Promise<{ readonly id: string; readonly file: string }> {
  const workspace = await host.workspaceOf(workspaceId);
  const content = options.content ?? new TextEncoder().encode(`${name} 的内容`);
  const published = await artifactLibraryFor(workspace).publish({
    name,
    content,
    mediaType: options.mediaType ?? 'text/plain',
    origin: { sessionId: 's1', runId: 'r1', via: options.via ?? 'publish' },
  });
  const file = path.join(workspace.scope.root, DEFAULT_OUTPUT_DIRNAME, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
  return { id: published.id, file };
}

/** 同上，但**指定是哪条会话产出的**：按会话筛选那一档，判据恰恰是这一位不同。 */
export async function publishFromSession(
  host: ToposHost,
  workspaceId: string,
  name: string,
  sessionId: string,
): Promise<string> {
  const workspace = await host.workspaceOf(workspaceId);
  const content = new TextEncoder().encode(`${name} 的内容`);
  const published = await artifactLibraryFor(workspace).publish({
    name,
    content,
    mediaType: 'text/plain',
    origin: { sessionId, runId: 'r1', via: 'publish' },
  });
  const file = path.join(workspace.scope.root, DEFAULT_OUTPUT_DIRNAME, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
  return published.id;
}

/**
 * 外部 Agent + 资料库同装的贡献表：外部 Agent 的产出文件经插件间调用入库，两份真实清单
 * （外部 Agent 以可选依赖声明资料库、资料库声明可被调用的方法）缺一不可。
 */
export async function externalWithArtifactContributions() {
  return contributionsOf([
    { id: '@topos/plugin-work', module: workPlugin },
    { id: '@topos/plugin-external-agent', module: externalAgentPlugin },
    { id: ARTIFACT_PLUGIN_ID, module: artifactPlugin },
  ]);
}
