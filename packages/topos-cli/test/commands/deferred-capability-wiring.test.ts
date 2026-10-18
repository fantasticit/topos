/**
 * **命令行组合根：插件 manifest 声明的延迟加载组在真实装配路径里生效**。
 *
 * 断言落在模型看得见的那一层（传输层收到的请求）：首个请求的工具表里没有组内工具、
 * 有加载工具，系统提示词里有索引行、没有那一节的正文；模型调了加载工具之后，下一个请求
 * 的工具表里出现组内工具的完整定义。把组合根里接 `deferredToolGroups` 的那一行删掉，
 * 这里必须当场红。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { pluginPromptFlag } from '@topos/core';
import { startFilesystemPluginRuntimeHost } from '@topos/plugin-runtime';

import { runCli } from '@/cli.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { captureCliPluginGeneration } from '@/commands/plugin-generation.js';

import { callsToolTurn, fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { FakeModel, TempHome } from '../fixtures/agent-home.js';
import { stageSyntheticPluginCatalog } from '../fixtures/synthetic-plugin-catalog.js';

const FIXED_TS = 1_700_000_000_000;
const SILENT = { out: () => undefined, err: () => undefined };
const homes: TempHome[] = [];
const PLUGIN = '@fixture/example-deferred';
const BODY = '示例插件甲的使用说明：先列出条目，再逐条处理。';
const SUMMARY = '示例能力甲的一句话说明。';

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

async function stage(root: string): Promise<string> {
  const flag = pluginPromptFlag(PLUGIN);
  return stageSyntheticPluginCatalog(root, [
    {
      id: PLUGIN,
      key: 'example_deferred',
      protocol: { major: 1, minor: 10 },
      declares: {
        tools: [{ id: 'example_lookup' }],
        prompts: [{ id: 'example-section' }],
        deferred: [
          {
            id: 'example',
            summary: SUMMARY,
            tools: ['example_lookup'],
            prompts: ['example-section'],
          },
        ],
      },
      assets: {
        'prompts/60-example.md': `---\nid: example-section\norder: 60\nwhen: ${flag}\n---\n\n${BODY}\n`,
      },
      source: `import path from 'node:path';
import { fileURLToPath } from 'node:url';
export function activate(registrar) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  registrar.register('prompt', 'example-section', { dir: path.join(here, '..', 'prompts') });
  registrar.register('tool', 'example_lookup', {
    toolExtension: () => [{
      name: 'example_lookup',
      description: '示例工具甲',
      inputSchema: { type: 'object', properties: { mode: { type: 'string', enum: ['a', 'b'] } }, required: ['mode'] },
      execute: async () => ({ ok: true, output: '完成' }),
    }],
  });
}
`,
    },
  ]);
}

function namesOf(model: FakeModel, index: number): readonly string[] {
  return (model.requests[index]?.tools ?? []).map((tool) => tool.name);
}

function systemText(model: FakeModel): string {
  return JSON.stringify(model.requests[0]?.messages.find((one) => one.role === 'system') ?? {});
}

describe('命令行组合根：延迟加载组接上了', () => {
  it('首步只广告加载工具与索引；加载之后下一步出现组内工具的完整定义', async () => {
    const temp = makeHome();
    homes.push(temp);
    const plugins = await startFilesystemPluginRuntimeHost({ bundledRoot: await stage(temp.home) });
    const model = fakeModel([
      callsToolTurn('c1', 'load_capability', { names: ['example'] }),
      saysTurn('好'),
    ]);
    try {
      await runCli(['run', '干点活', '--session', 'sess-deferred'], SILENT, {
        env: temp.env(),
        now: () => FIXED_TS,
        connect: createInProcessConnector({
          modelTransport: model,
          now: () => FIXED_TS,
          pluginContributions: plugins.registry,
          pluginGeneration: captureCliPluginGeneration(plugins.registry),
        }),
      });
    } finally {
      await plugins.revoke();
    }

    expect(namesOf(model, 0)).toContain('load_capability');
    expect(namesOf(model, 0)).not.toContain('example_lookup');
    expect(systemText(model)).toContain(SUMMARY);
    expect(systemText(model)).not.toContain(BODY);
    const lookup = model.requests[1]?.tools?.find((tool) => tool.name === 'example_lookup');
    expect(lookup?.schema).toEqual({
      type: 'object',
      properties: { mode: { type: 'string', enum: ['a', 'b'] } },
      required: ['mode'],
    });
  });
});
