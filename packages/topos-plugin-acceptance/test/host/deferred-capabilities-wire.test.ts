/**
 * **真插件、真桌面组合根：延迟加载组从 manifest 一路接到模型请求**
 * （`openspec/changes/topos-deferred-capabilities`）。
 *
 * 判据落在会话日志与传输层：首条 `run.tools` 与首个请求都没有组内工具、有加载工具；
 * `system.prompt` 里有每组的索引行、它的节来源里没有任何一节延迟节；加载之后的下一个请求
 * 里组内工具带着完整定义出现。团队那一组另有一条：选了团队之后管理面不贡献工具，
 * 连索引行都不出现。
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  openSessionLog,
  parsePromptSection,
  type ModelStreamChunk,
  type ModelTransport,
  type SessionEvent,
  type TransportRequest,
} from '@topos/core';
import { parseToposPluginManifest, type ToposPluginManifest } from '@topos/plugin-contract';
import teamPlugin from '@test-plugin/team';
import workPlugin from '@test-plugin/work';

import type { ToposHost } from '@/host.js';

import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';
import { contributionsOf } from '@host-test/plugin-contribution-fixture.js';
import { OFFICIAL_PLUGIN_CATALOG } from '../fixtures/official-plugin-catalog.js';
import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const PACKAGES = path.resolve(import.meta.dirname, '../../..');
const TARGETS = [
  'topos-plugin-wiki',
  'topos-plugin-automation',
  'topos-plugin-app-theme',
  'topos-plugin-team',
  'topos-plugin-external-agent',
] as const;

function manifestOf(dir: string): ToposPluginManifest {
  return parseToposPluginManifest(readFileSync(path.join(PACKAGES, dir, 'package.json'), 'utf8'));
}

/** 每个目标插件里被组引用的节文件（按 frontmatter 的 id 找，不按文件名猜）。 */
function deferredSectionFiles(dir: string): readonly string[] {
  const manifest = manifestOf(dir);
  const ids = new Set((manifest.declares.deferred ?? []).flatMap((group) => group.prompts));
  const prompts = path.join(PACKAGES, dir, 'prompts');
  let names: string[] = [];
  try {
    names = readdirSync(prompts).filter((name) => name.endsWith('.md'));
  } catch {
    return [];
  }
  return names.filter((name) =>
    ids.has(parsePromptSection(name, readFileSync(path.join(prompts, name), 'utf8')).id),
  );
}

/** 第一步按给定入参调一次加载工具（或别的工具），其后每步收口。 */
function scripted(
  first: { readonly name: string; readonly input: unknown } | undefined,
): ModelTransport & { readonly requests: TransportRequest[]; reset(): void } {
  const requests: TransportRequest[] = [];
  let step = 0;
  return {
    id: 'deferred',
    requests,
    reset: () => {
      step = 0;
    },
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      const index = step;
      step += 1;
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      if (index === 0 && first !== undefined) {
        yield { type: 'tool_call_start', callId: `c${String(requests.length)}`, name: first.name };
        yield {
          type: 'tool_call_input_delta',
          callId: `c${String(requests.length)}`,
          partialJson: JSON.stringify(first.input),
        };
        yield { type: 'tool_call_end', callId: `c${String(requests.length)}` };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '好' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

async function turn(host: ToposHost, session: string, text: string): Promise<void> {
  const idle = new Promise<void>((resolve) => {
    const stop = host.onEnvelope((envelope) => {
      if (envelope.type === 'status' && envelope.phase === 'idle') {
        stop();
        resolve();
      }
    });
  });
  await host.submit(session, text, 'workspace-write');
  await idle;
}

async function eventsOf(host: ToposHost, session: string): Promise<readonly SessionEvent[]> {
  const workspace = await host.workspaceOf('w1');
  const records = await openSessionLog({ store: workspace.events, sessionId: session }).records();
  return records.map((record) => record.value);
}

function names(request: TransportRequest | undefined): readonly string[] {
  return (request?.tools ?? []).map((tool) => tool.name);
}

let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set([
      '@topos/plugin-work',
      '@topos/plugin-subagent',
      ...TARGETS.map((dir) => manifestOf(dir).id),
    ]),
  );
});

afterAll(async () => {
  await plugins?.dispose();
});

describe('五个目标插件的延迟组在桌面端生效', () => {
  it('首步：没有组内工具、有加载工具；索引行在，延迟节不在系统提示词里', async () => {
    const transport = scripted(undefined);
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s-deferred', 'w1');
        await turn(host, 's-deferred', '你好');

        const events = await eventsOf(host, 's-deferred');
        const prompt = events.find((event) => event.type === 'system.prompt');
        const tables = events.filter((event) => event.type === 'run.tools');
        const groups = TARGETS.flatMap((dir) => manifestOf(dir).declares.deferred ?? []);
        const deferredTools = groups.flatMap((group) => group.tools);

        expect(names(transport.requests[0])).toContain('load_capability');
        for (const tool of deferredTools) {
          expect(names(transport.requests[0])).not.toContain(tool);
        }
        expect(tables).toHaveLength(1);
        for (const group of groups) {
          expect(prompt?.type === 'system.prompt' ? prompt.text : '').toContain(group.summary);
        }
        const sources = prompt?.type === 'system.prompt' ? (prompt.sections ?? []) : [];
        for (const file of TARGETS.flatMap(deferredSectionFiles)) {
          expect(sources.some((source) => source.endsWith(file))).toBe(false);
        }
      },
      {
        transport,
        pluginCatalog: plugins.host.catalog,
        pluginContributions: plugins.host.registry,
      },
    );
  });

  it('加载全部组之后，下一步的工具表里组内工具带着完整定义出现', async () => {
    const groups = TARGETS.flatMap((dir) => manifestOf(dir).declares.deferred ?? []);
    const transport = scripted({
      name: 'load_capability',
      input: { names: groups.map((group) => group.id) },
    });
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s-loaded', 'w1');
        await turn(host, 's-loaded', '你好');
      },
      {
        transport,
        pluginCatalog: plugins.host.catalog,
        pluginContributions: plugins.host.registry,
      },
    );

    const second = transport.requests[1]?.tools ?? [];
    for (const tool of groups.flatMap((group) => group.tools)) {
      expect(second.find((one) => one.name === tool)?.schema).toEqual(expect.any(Object));
    }
  });
});

describe('团队管理面：选了团队之后连索引行都不出现', () => {
  it('加载管理面、召集团队；下一次运行的系统提示词里没有管理面那一行', async () => {
    const team = manifestOf('topos-plugin-team');
    const admin = (team.declares.deferred ?? [])[0];
    const pluginContributions = await contributionsOf([
      { id: '@topos/plugin-work', module: workPlugin },
      { id: '@topos/plugin-team', module: teamPlugin },
    ]);
    const SCRIPT: readonly { readonly name: string; readonly input: unknown }[] = [
      { name: 'load_capability', input: { names: [admin?.id] } },
      { name: 'team_start', input: { name: 'gpt-researcher-team' } },
    ];
    const requests: TransportRequest[] = [];
    let step = 0;
    const transport: ModelTransport = {
      id: 'team-admin',
      async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
        requests.push(request);
        step += 1;
        yield { type: 'message_start', messageId: `m${String(step)}` };
        const call = SCRIPT[step - 1];
        if (call === undefined) {
          yield { type: 'text_delta', text: '好' };
          yield { type: 'stop', reason: 'end_turn' };
        } else {
          yield { type: 'tool_call_start', callId: `c${String(step)}`, name: call.name };
          yield {
            type: 'tool_call_input_delta',
            callId: `c${String(step)}`,
            partialJson: JSON.stringify(call.input),
          };
          yield { type: 'tool_call_end', callId: `c${String(step)}` };
          yield { type: 'stop', reason: 'tool_use' };
        }
        yield { type: 'usage', usage: USAGE };
      },
    };

    let prompts: readonly string[] = [];
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s-team', 'w1');
        await turn(host, 's-team', '组个调研团队');
        await turn(host, 's-team', '开始');
        prompts = (await eventsOf(host, 's-team')).flatMap((event) =>
          event.type === 'system.prompt' ? [event.text] : [],
        );
      },
      { transport, pluginCatalog: OFFICIAL_PLUGIN_CATALOG, pluginContributions },
    );

    expect(admin?.summary).toEqual(expect.any(String));
    expect(prompts[0]).toContain(admin?.summary);
    expect(prompts.at(-1)).not.toContain(admin?.summary);
    expect(names(requests.at(-1))).toContain('blackboard_write');
    expect(names(requests.at(-1))).not.toContain('load_capability');
  });
});
