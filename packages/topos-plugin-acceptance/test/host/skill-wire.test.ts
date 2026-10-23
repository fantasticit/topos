/**
 * **接线**：技能这一块要从组合根一路走到模型看得见的地方。
 *
 * 四件事缺一不可——配置口袋、工具贡献、提示词目录、标志与**变量**。做了三件的
 * 失败形态各不相同，而只有一件是响的：
 *
 *  - 目录加了、标志没声明 → `UNKNOWN_FLAG`，整份系统提示词当场装不出来。**响的**。
 *  - 标志声明了、目录没加 → 那一节压根不在装配面里。`test/prompt-dirs.test.ts` 守它。
 *  - 键给了、工具贡献没给 → 提示词教模型用 `Skill`，工具表里没有。**不响**。
 *  - 前三件都做了、**变量漏递** → 那一节照常渲染，`{{skillRoster}}` 被插件那句
 *    兜底话顶掉（"本次装配没有提供技能名称"）。**同样不响**，而且是最难发现的一种：
 *    提示词长度、节清单、工具表三样全都对。
 *
 * 判据落在**传输层收到的那些请求**上，断 `HOST_PROMPT_DIRS` 或断 `skillPromptVars`
 * 的返回值都不作数——那只能证明那个函数是对的。
 *
 * ## 观察点为什么是"名称常驻，描述按需"
 *
 * 那份清单实测 **2,287 字符**，整份进系统提示词、每一轮请求都发，而绝大多数轮次一份
 * 技能都不用。完整清单曾被撤成数量，但模型会因此完全不查。现在提示词只常驻一份有上限
 * 的**名称索引**（变量漏递即当场红），描述与正文仍由 `Skill` 按需取得。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { SKILL_TOOL_NAME } from '@topos/plugin-skill';

import { ToposHost } from '@/host.js';
import { dispatchControl } from '@/control.js';

import { openWorkspace, provisionModel, withHost as platformWithHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(new Set(['@topos/plugin-skill']));
});

afterAll(async () => {
  await plugins?.dispose();
});

type TestHostOptions = NonNullable<Parameters<typeof platformWithHost>[1]>;

function withHost<T>(
  run: (host: ToposHost, home: string) => Promise<T>,
  options: TestHostOptions = {},
): Promise<T> {
  return platformWithHost(run, {
    ...options,
    pluginCatalog: plugins.host.catalog,
    pluginContributions: plugins.host.registry,
  });
}

/** 一个不联网的端点：先问一次技能清单，再说一句话收工，并把收到的请求留下来。 */
function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  let asked = false;
  return {
    id: 'recording',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      if (asked) {
        yield { type: 'text_delta', text: '好' };
        yield { type: 'stop', reason: 'end_turn' };
      } else {
        asked = true;
        // **不给 `name`**：这正是模型发现技能的那条路，它不必先知道任何一个名字。
        yield { type: 'tool_call_start', callId: 'c1', name: SKILL_TOOL_NAME };
        yield { type: 'tool_call_input_delta', callId: 'c1', partialJson: '{}' };
        yield { type: 'tool_call_end', callId: 'c1' };
        yield { type: 'stop', reason: 'tool_use' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 起一次真运行并等它落回 idle，交出模型收到的那些请求。 */
async function requestsSeenByModel(): Promise<readonly TransportRequest[]> {
  const transport = recordingTransport();
  await withHost(
    async (host: ToposHost) => {
      await provisionModel(host);
      await openWorkspace(host);
      await host.createSession('s-skill', 'w1');
      await host.submit('s-skill', '干点活', 'workspace-write');
      await new Promise<void>((resolve) => {
        const stop = host.onEnvelope((envelope) => {
          if (envelope.type === 'status' && envelope.phase === 'idle') {
            stop();
            resolve();
          }
        });
      });
    },
    { transport },
  );
  return transport.requests;
}

function systemTextOf(requests: readonly TransportRequest[]): string {
  const system = requests[0]?.messages.find((message) => message.role === 'system');
  return JSON.stringify(system ?? {});
}

describe('技能装到了模型面前', () => {
  it('斜杠候选声明经真实插件目录分派，停用项不再列出', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const owner = plugins.host.catalog.find((entry) =>
        entry.manifest.declares.mentionSources?.some((source) => source.trigger === 'slash'),
      );
      const source = owner?.manifest.declares.mentionSources?.find(
        (one) => one.trigger === 'slash',
      );
      if (owner === undefined || source === undefined) {
        throw new Error('斜杠候选来源未进入真实插件目录。');
      }
      const call = (id: number, method: string, params: Record<string, unknown>) =>
        dispatchControl(host, {
          jsonrpc: '2.0',
          id,
          method: 'plugin.call',
          params: { pluginId: owner.manifest.id, method, params },
        });
      const before = await call(1, source.list, { workspaceId: 'w1' });
      await call(2, 'skill.set-enabled', { workspaceId: 'w1', name: 'humanizer', enabled: false });
      const after = await call(3, source.list, { workspaceId: 'w1' });
      expect(source.mentionKind).toBe('skill');
      expect(before).toMatchObject({
        result: { items: expect.arrayContaining([expect.objectContaining({ id: 'humanizer' })]) },
      });
      expect(
        (after as { result: { items: { id: string }[] } }).result.items.some(
          (item) => item.id === 'humanizer',
        ),
      ).toBe(false);
    });
  });

  it('安装只经真实 catalog 的 plugin.call 分派，Host 不再注册 skill 专用路由', async () => {
    await withHost(async (host, home) => {
      const source = path.join(home, 'fixture-source');
      await mkdir(source, { recursive: true });
      await writeFile(path.join(source, 'SKILL.md'), '# 验收技能\n', 'utf8');
      const owner = plugins.host.catalog.find((entry) =>
        entry.manifest.declares.controls.includes('skill.install-dir'),
      );
      if (owner === undefined) {
        throw new Error('技能安装 control 未进入真实插件目录。');
      }

      const installed = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'plugin.call',
        params: {
          pluginId: owner.manifest.id,
          method: 'skill.install-dir',
          params: { source },
        },
      });
      const legacy = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'skill.install-dir',
        params: { source },
      });

      expect(installed).toMatchObject({ result: { installed: ['fixture-source'] } });
      expect(legacy).toMatchObject({ error: { code: -32601 } });
      expect(
        await readFile(
          path.join(
            host.process.layout.user(host.userId).dataDir('skills'),
            'fixture-source',
            'SKILL.md',
          ),
          'utf8',
        ),
      ).toBe('# 验收技能\n');
    });
  });

  it('资产管理只经真实 catalog 的 plugin.call 分派，Host 不再注册 skill 专用路由', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const owner = plugins.host.catalog.find((entry) =>
        entry.manifest.declares.controls.includes('skill.list'),
      );
      if (owner === undefined) {
        throw new Error('技能管理 control 未进入真实插件目录。');
      }
      const call = (id: number, method: string, params: Record<string, unknown>) =>
        dispatchControl(host, {
          jsonrpc: '2.0',
          id,
          method: 'plugin.call',
          params: { pluginId: owner.manifest.id, method, params },
        });

      const written = await call(1, 'skill.write', {
        workspaceId: 'w1',
        name: '验收技能',
        body: '---\ndescription: 真实目录验收\n---\n正文',
      });
      const listed = await call(2, 'skill.list', { workspaceId: 'w1' });
      const read = await call(3, 'skill.read', { workspaceId: 'w1', name: '验收技能' });
      const removed = await call(4, 'skill.remove', { workspaceId: 'w1', name: '验收技能' });
      const dormant = await call(5, 'skill.dormant', {});
      const legacy = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 6,
        method: 'skill.list',
        params: { workspaceId: 'w1' },
      });
      const legacyDormant = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 7,
        method: 'skill.dormant',
      });

      expect(written).toMatchObject({ result: { name: '验收技能' } });
      expect(listed).toMatchObject({
        result: expect.arrayContaining([
          expect.objectContaining({
            name: '验收技能',
            description: '真实目录验收',
            origin: 'workspace',
            removable: true,
          }),
        ]),
      });
      expect(read).toMatchObject({
        result: { name: '验收技能', body: expect.stringContaining('正文') },
      });
      expect(removed).toMatchObject({
        result: { name: '验收技能', origin: 'workspace', removed: true },
      });
      expect(dormant).toMatchObject({
        result: {
          names: expect.arrayContaining(['document-skills/docx']),
        },
      });
      expect(legacy).toMatchObject({ error: { code: -32601 } });
      expect(legacyDormant).toMatchObject({ error: { code: -32601 } });
    });
  });

  it('启用状态经真实 catalog 分派：停用后列表与状态一致，启用后复原，Host 无专用路由', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const owner = plugins.host.catalog.find((entry) =>
        entry.manifest.declares.controls.includes('skill.set-enabled'),
      );
      if (owner === undefined) {
        throw new Error('技能启用状态 control 未进入真实插件目录。');
      }
      const call = (id: number, method: string, params: Record<string, unknown>) =>
        dispatchControl(host, {
          jsonrpc: '2.0',
          id,
          method: 'plugin.call',
          params: { pluginId: owner.manifest.id, method, params },
        });

      const off = await call(1, 'skill.set-enabled', {
        workspaceId: 'w1',
        name: 'humanizer',
        enabled: false,
      });
      const state = await call(2, 'skill.state', { workspaceId: 'w1' });
      const listed = await call(3, 'skill.list', { workspaceId: 'w1' });
      await call(4, 'skill.set-enabled', { workspaceId: 'w1', name: 'humanizer', enabled: true });
      const restored = await call(5, 'skill.state', { workspaceId: 'w1' });
      const legacy = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 6,
        method: 'skill.set-enabled',
        params: { workspaceId: 'w1', name: 'humanizer', enabled: false },
      });

      expect(off).toMatchObject({ result: { name: 'humanizer', enabled: false } });
      expect(state).toMatchObject({ result: { disabled: ['humanizer'] } });
      expect(listed).toMatchObject({
        result: expect.arrayContaining([
          expect.objectContaining({ name: 'humanizer', enabled: false }),
          expect.objectContaining({ name: 'minimax-pdf', enabled: true }),
        ]),
      });
      expect(restored).toMatchObject({ result: { disabled: [] } });
      expect(legacy).toMatchObject({ error: { code: -32601 } });
    });
  });

  /**
   * **名称索引在提示词里，完整描述不在。**
   *
   * 名称是"变量真的递到了"的证据：漏递的话这里是"本次装配没有提供技能名称"。
   */
  it('工具表里有 Skill；提示词里有名称索引，但没有完整描述', async () => {
    const requests = await requestsSeenByModel();
    const system = systemTextOf(requests);

    expect((requests[0]?.tools ?? []).map((tool) => tool.name)).toContain(SKILL_TOOL_NAME);
    expect(system).toContain('humanizer');
    expect(system).not.toContain('Remove signs of AI-generated writing from text.');
  });

  /**
   * **这一条是整刀的验收**：清单没有消失，只是从"每轮都发"变成"要了才发"。
   *
   * 断言落在**第二次请求的历史**上，不是工具的返回值上——后者只证明函数对，
   * 前者证明那份清单真的到了模型手里，而且它不必先知道任何一个技能名。
   */
  it('模型不给 name 调一次 Skill，下一次请求的历史里就带着整份清单', async () => {
    const requests = await requestsSeenByModel();

    expect(systemTextOf(requests)).not.toContain('Remove signs of AI-generated writing from text.');
    expect(JSON.stringify(requests[1]?.messages ?? [])).toContain(
      'Remove signs of AI-generated writing from text.',
    );
  });

  /**
   * **技能正文不进提示词**——那会让按名加载这套机制失去意义，且每一份都挤占上下文。
   *
   * 与上一条同一次运行本可以合并，但两条守的是相反的方向：一条防"漏了"，
   * 一条防"灌多了"。合成一条时任何一侧变红都指向同一个用例名，查起来更慢。
   */
  it('技能正文一个字都不进提示词', async () => {
    // `humanizer/SKILL.md` 正文里的句子。
    expect(systemTextOf(await requestsSeenByModel())).not.toContain(
      'This guide is based on Wikipedia',
    );
  });
});
