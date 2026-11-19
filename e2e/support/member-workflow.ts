import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  beginRun,
  openSessionContext,
  type ModelStreamChunk,
  type ModelTransport,
} from '@topos/core';
import { serializeExpertConfig } from '@topos/core/extension';
import { dispatchControl, ToposHost } from '@topos/host';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import type { ToposPluginModule } from '@topos/plugin-node-api';
import {
  activatePlugin,
  createPluginContributionRegistry,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';
import { MEMBER_HISTORY_EVENT } from '@topos/plugin-team';
import { createWorkStoreFor } from '@topos/plugin-work';
import { workflowRootOf } from '@topos/plugin-workflow/node';

import { installPluginCatalog } from '../../packages/topos-host/src/plugin-catalog-rpc.ts';
import { prepareSession, sessionId, workspaceId } from './host.ts';

const SCENARIOS = {
  'bid-review': [
    ['资质', '核对资质和附件'],
    ['技术', '核对技术响应'],
    ['汇总', '汇总预审清单'],
  ],
  'release-review': [
    ['测试', '核对测试证据'],
    ['回滚', '核对回滚证据'],
    ['汇总', '汇总发布评审'],
  ],
} as const;

export type TemplateName = keyof typeof SCENARIOS;
export const materialInput = '本次核对范围为第 12 批资料。';
export const evidence = ['fixture-file-24#p3', 'fixture-file-71#p9'] as const;
const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

async function pluginSetup() {
  const registry = createPluginContributionRegistry();
  const catalog: PluginRuntimeCatalogEntry[] = [];
  for (const name of ['work', 'team', 'workflow']) {
    const root = new URL(`../../packages/topos-plugin-${name}/`, import.meta.url);
    const manifest = parseToposPluginManifest(
      await readFile(new URL('package.json', root), 'utf8'),
    );
    // 与 BDD 的源码加载规则相同，插件入口从真实发行清单定位。
    const pathname = manifest.runtime.entry.replace(/^dist\//u, 'src/').replace(/\.js$/u, '.ts');
    const { default: plugin } = (await import(new URL(pathname, root).href)) as {
      default: ToposPluginModule;
    };
    await activatePlugin({ ...plugin, manifest, generation: 1, contributionSink: registry });
    catalog.push({
      manifest,
      source: 'bundled',
      state: 'active',
      nativeCapabilities: [],
      packageRoot: root.pathname,
      digest: `sha256:${'1'.repeat(64)}`,
    });
  }
  return { pluginContributions: registry, pluginCatalog: catalog };
}

async function call(host: ToposHost, method: string, params: Record<string, unknown>) {
  const reply = await dispatchControl(host, { jsonrpc: '2.0', id: 'fixture', method, params });
  assert.ok('result' in reply, JSON.stringify(reply));
  return reply.result;
}

export async function prepareTeamWorkflow(
  home: string,
  name: TemplateName,
  transport: ModelTransport,
) {
  const { pluginContributions, pluginCatalog } = await pluginSetup();
  const host = new ToposHost({ home, homedir: home, transport, env: {}, pluginContributions });
  installPluginCatalog(host, pluginCatalog);
  try {
    await prepareSession(host);
    const workspace = await host.workspaceOf(workspaceId);
    const dir = path.join(workflowRootOf(workspace.scope.dir), name);
    await mkdir(dir, { recursive: true });
    const source = await readFile(
      new URL(
        `../../openspec/changes/topos-honeycomb-workflows/examples/${name}/WORKFLOW.md`,
        import.meta.url,
      ),
    );
    await writeFile(path.join(dir, 'WORKFLOW.md'), source);
    await mkdir(workspace.scope.paths.experts, { recursive: true });
    await writeFile(
      path.join(workspace.scope.paths.experts, 'fixture-reviewer.json'),
      serializeExpertConfig({
        name: 'fixture-reviewer',
        description: '只读地核对资料。',
        tools: ['Read'],
      }),
    );
    await writeFile(
      path.join(workspace.scope.paths.experts, 'fixture-lead.json'),
      serializeExpertConfig({
        name: 'fixture-lead',
        description: '组织工作并在需要时重开任务。',
        tools: ['workflow_start', 'work_update'],
      }),
    );
    await call(host, 'plugin.call', {
      pluginId: '@topos/plugin-team',
      method: 'team.save',
      workspaceId,
      params: {
        workspaceId,
        config: {
          name: 'reviewers',
          description: '资料复核',
          charter: '收集证据并交由负责人确认。',
          leader: 'fixture-lead',
          members: SCENARIOS[name].map(([member]) => ({
            name: member,
            expert: 'fixture-reviewer',
          })),
        },
      },
    });
    await call(host, 'summon.select', {
      workspaceId,
      sessionId,
      provider: '@topos/plugin-team',
      id: 'reviewers',
    });
    return host;
  } catch (error) {
    await host.dispose();
    throw error;
  }
}

export async function readWorkflowWork(host: ToposHost) {
  const workspace = await host.workspaceOf(workspaceId);
  const session = openSessionContext(workspace, { sessionId });
  const run = beginRun(session, { runId: 'inspect-ephemeral' });
  try {
    return await createWorkStoreFor(run).load();
  } finally {
    run.dispose();
    session.dispose();
  }
}

export async function readMemberHistory(host: ToposHost, workItemId: string) {
  const workspace = await host.workspaceOf(workspaceId);
  const session = openSessionContext(workspace, { sessionId });
  try {
    return (await session.log.records()).flatMap(({ value }) => {
      const presentation = value.type === 'extension' ? value.uiPresentation : undefined;
      if (
        value.type !== 'extension' ||
        value.extType !== MEMBER_HISTORY_EVENT ||
        value.payload.workItemId !== workItemId ||
        presentation?.kind !== 'descriptor'
      ) {
        return [];
      }
      return [presentation.descriptor];
    });
  } finally {
    session.dispose();
  }
}

function toolChunks(name: string, input: Record<string, unknown>): ModelStreamChunk[] {
  return [
    { type: 'message_start', messageId: `fixture-${name}` },
    { type: 'tool_call_start', callId: name, name },
    { type: 'tool_call_input_delta', callId: name, partialJson: JSON.stringify(input) },
    { type: 'tool_call_end', callId: name },
    { type: 'stop', reason: 'tool_use' },
    { type: 'usage', usage },
  ];
}

function reply(text: string): ModelStreamChunk[] {
  return [
    { type: 'message_start', messageId: 'fixture-reply' },
    { type: 'text_delta', text },
    { type: 'stop', reason: 'end_turn' },
    { type: 'usage', usage },
  ];
}

export function teamWorkflowModel(name: TemplateName) {
  const roles = SCENARIOS[name];
  const arrivals = Promise.withResolvers<void>();
  const counts = [0, 0, 0];
  const handoffs: string[] = [];
  let started = false;
  let retry: string | undefined;
  const transport: ModelTransport = {
    id: 'fixture-team-workflow',
    async *stream(request, { signal }) {
      const message = request.messages.findLast((entry) => entry.role === 'user');
      const input =
        message?.content.map((part) => (part.kind === 'text' ? part.text : '')).join('\n') ?? '';
      const role =
        message?.origin?.sourceType === 'user.message' && message.origin.sessionId !== sessionId
          ? roles.findIndex(([, title]) => input.split('\n').includes(title))
          : -1;
      if (role < 0) {
        if (!started) {
          started = true;
          assert.ok(input.includes(materialInput));
          yield* toolChunks('workflow_start', { name, brief: materialInput });
        } else if (retry !== undefined) {
          const id = retry;
          retry = undefined;
          yield* toolChunks('work_update', { id, reopen: true });
        } else {
          yield* reply('已查看当前执行状态。');
        }
        return;
      }
      assert.ok(input.includes(materialInput));
      counts[role] = (counts[role] ?? 0) + 1;
      if (role < 2) {
        if (counts[0] && counts[1]) {
          arrivals.resolve();
        }
        await Promise.race([
          arrivals.promise,
          new Promise<void>((resolve) =>
            signal?.addEventListener('abort', () => resolve(), { once: true }),
          ),
        ]);
        signal?.throwIfAborted();
      } else {
        handoffs.push(input);
      }
      if (role === 1 && counts[role] === 1) {
        yield* reply(JSON.stringify({ summary: '证据未填写' }));
        return;
      }
      yield* reply(
        JSON.stringify({
          summary: '已核对',
          evidence: role < 2 ? [evidence[role]] : [...evidence],
          unresolved: [],
        }),
      );
    },
  };
  return {
    transport,
    counts,
    handoffs,
    retry: (id: string) => {
      retry = id;
    },
  };
}
