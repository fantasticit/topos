/**
 * **人格由部署方注入，不进 `@topos/core`。**
 *
 * core 的基础节是领域无关的运行时事实，那边有一条守卫明写着基础节不带人格
 * （`topos-core/test/prompt/builtin-sections.test.ts`：正文不许出现「性格 / 口吻 /
 * 你是一个」）。而桌面宿主**就是**那个部署方：它有名字、有对用户的自称。
 *
 * 判据落在**接线**上：宿主打开的工作区，装配出来的节里必须有人格那一节。只测
 * 「文件存在」挡不住真正的事故——目录写好了、`promptDirs` 忘了传，模型照旧不知道
 * 自己是谁，而没有任何地方会报错。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { OVERRIDABLE_SECTION_ORDERS } from '@topos/core';
import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { ToposHost } from '@/host.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

const homes: string[] = [];

function freshHome(): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-persona-'));
  homes.push(home);
  return home;
}

afterEach(() => {
  while (homes.length > 0) {
    const home = homes.pop();
    if (home !== undefined) {
      fs.rmSync(home, { recursive: true, force: true });
    }
  }
});

describe('宿主注入的人格节', () => {
  it('宿主打开的工作区，装配清单里有 persona', async () => {
    const home = freshHome();
    const host = new ToposHost({ home, homedir: home, env: {} });

    const workspace = await host.workspaceOf('w1');
    const ids = (await workspace.prompts.sections()).map((section) => section.id);

    expect(ids).toContain('persona');
    // 基础节还在：注入不是替换。
    expect(ids).toContain('identity');
  });

  it('prompts/ 在发布物里：不进 files 就等于装了包却没有人格节', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.resolve(import.meta.dirname, '../package.json'), 'utf8'),
    ) as { files: string[] };

    expect(manifest.files).toContain('prompts');
  });

  it('人格节声明的 order 紧跟 identity，排在其余基础节之前', async () => {
    const home = freshHome();
    const host = new ToposHost({ home, homedir: home, env: {} });

    const sections = await host.workspaceOf('w1').then((ws) => ws.prompts.sections());
    const persona = sections.find((section) => section.id === 'persona');
    const identity = sections.find((section) => section.id === 'identity');
    const loop = sections.find((section) => section.id === 'loop');

    expect(persona).toBeDefined();
    expect(identity?.order ?? 0).toBeLessThan(persona?.order ?? 0);
    expect(persona?.order ?? 0).toBeLessThan(loop?.order ?? 0);
  });

  /*
   * 「人格节的位置」现在写在**两个地方**：这份 md 的 frontmatter，与 core 那份
   * 可覆盖白名单（专家的正文按名替换 persona 时落在哪一格）。两者一分家，被召唤的
   * 专家就排在别处——**而两边各自都合法，没有任何一处会报错**。这条把它们绑起来。
   */
  it('宿主人格节的位置与 core 白名单给覆盖留的那一格是同一个', async () => {
    const home = freshHome();
    const host = new ToposHost({ home, homedir: home, env: {} });

    const sections = await host.workspaceOf('w1').then((ws) => ws.prompts.sections());
    const persona = sections.find((section) => section.id === 'persona');

    expect(persona?.order).toBe(OVERRIDABLE_SECTION_ORDERS.persona);
  });
});

describe('人设里的内部词来自插件声明', () => {
  const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

  async function systemTextWithoutPlugins(): Promise<string> {
    const requests: TransportRequest[] = [];
    const transport: ModelTransport = {
      id: 'recording',
      async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
        requests.push(request);
        yield { type: 'message_start', messageId: 'm1' };
        yield { type: 'text_delta', text: '好' };
        yield { type: 'stop', reason: 'end_turn' };
        yield { type: 'usage', usage: USAGE };
      },
    };
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s-persona', 'w1');
        await host.submit('s-persona', '你好', 'workspace-write');
        await new Promise<void>((resolve) => {
          const stop = host.onEnvelope((envelope) => {
            if (envelope.type === 'status' && envelope.phase === 'idle') {
              stop();
              resolve();
            }
          });
        });
      },
      {
        transport,
        pluginCatalog: [],
        pluginContributions: createPluginContributionRegistry(),
      },
    );
    const system = requests[0]?.messages.find((one) => one.role === 'system');
    return system === undefined ? '' : JSON.stringify(system);
  }

  it('人设原文只留变量占位，不含任何插件功能的名字', () => {
    const raw = fs.readFileSync(
      path.resolve(import.meta.dirname, '../prompts/05-persona.md'),
      'utf8',
    );
    expect(raw).toContain('{{pluginInternalTerms}}');
    expect(raw).not.toMatch(/子代理|工作项/u);
  });

  it('没有任何声明时占位被替换为空：不留占位符，也没有多余顿号', async () => {
    const system = await systemTextWithoutPlugins();
    expect(system).not.toContain('pluginInternalTerms');
    expect(system).not.toContain('（、');
    expect(system).toContain('内部结构（事件流');
  });
});
