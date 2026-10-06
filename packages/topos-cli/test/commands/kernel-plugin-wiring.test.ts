/** CLI 组合根不再启动旧 loader；旧 loader 自身的隔离测试暂留到 G2 物理删除。 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { modelVisibleProjectorOf } from '@topos/core/extension';
import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '@/cli.js';
import { ENV_KEYS } from '@/commands/config.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { openReplSession } from '@/commands/repl-session.js';
import { bootCliKernelPlugins, openProcess } from '@/commands/runtime.js';
import { runReplLoop } from '@/repl/loop.js';

import { fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { FakeModel, TempHome } from '../fixtures/agent-home.js';

const FIXED_TS = 1_700_000_000_000;
const SILENT = { out: () => undefined, err: () => undefined };
const homes: TempHome[] = [];

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  said.length = 0;
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

/**
 * 在 `<home>/plugins/<id>/` 下种一个**真的能被 import 的**内核插件。
 *
 * 入口是一个独立的 `.mjs`，它引不到 `@topos/core`——这正是内核插件在真机上的形态：
 * 它拿到的一切都来自 `activate(registry)` 那一个入参。
 */
function plantPlugin(homeDir: string, id: string, toolName: string): string {
  const root = path.join(homeDir, 'plugins', id);
  mkdirSync(root, { recursive: true });
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: id,
      version: '1.0.0',
      toposKernel: { entry: 'index.mjs', registers: { tools: [toolName] } },
    }),
  );
  writeFileSync(
    path.join(root, 'index.mjs'),
    'export function activate(registry) {\n' +
      '  registry.addToolExtension(() => [\n' +
      '    {\n' +
      `      name: '${toolName}',\n` +
      "      description: '插件自带的检索工具',\n" +
      "      inputSchema: { type: 'object', properties: {}, required: [] },\n" +
      "      execute: async () => ({ ok: true, output: '' }),\n" +
      '    },\n' +
      '  ]);\n' +
      '}\n',
  );
  return root;
}

const said: string[] = [];

async function runOnce(temp: TempHome, sessionId: string): Promise<FakeModel> {
  const model = fakeModel([saysTurn('好')]);
  await runCli(['run', '干点活', '--session', sessionId], SILENT, {
    env: temp.env(),
    now: () => FIXED_TS,
    connect: createInProcessConnector({
      modelTransport: model,
      now: () => FIXED_TS,
    }),
  });
  return model;
}

function toolNames(model: FakeModel): readonly string[] {
  return (model.requests[0]?.tools ?? []).map((one) => one.name);
}

describe('命令行组合根：旧内核插件不再进入模型面', () => {
  it('即使旧确认回调点头，插件工具也不会进入本轮工具表', async () => {
    const temp = home();
    plantPlugin(temp.home, 'acme', 'acme_search');

    const model = await runOnce(temp, 'sess-plugin-yes');

    expect(toolNames(model)).not.toContain('acme_search');
  });

  it('没人点头就一个字节都不加载：磁盘上放一个包不等于它能跑', async () => {
    const temp = home();
    plantPlugin(temp.home, 'acme', 'acme_search');

    const model = await runOnce(temp, 'sess-plugin-no');

    expect(toolNames(model)).not.toContain('acme_search');
  });

  it('宿主给不出旧确认通道时同样不加载', async () => {
    const temp = home();
    plantPlugin(temp.home, 'acme', 'acme_search');

    const model = await runOnce(temp, 'sess-plugin-mute');

    expect(toolNames(model)).not.toContain('acme_search');
    expect(said).toEqual([]);
  });

  it('同一个目录里的沙箱插件不会被当成一份坏清单报出来', async () => {
    const temp = home();
    const sandboxed = path.join(temp.home, 'plugins', 'viewer');
    mkdirSync(sandboxed, { recursive: true });
    writeFileSync(
      path.join(sandboxed, 'package.json'),
      JSON.stringify({
        name: 'viewer',
        version: '1.0.0',
        topos: {
          name: 'viewer',
          description: '看图的',
          capabilities: ['workspace-read'],
          contributions: ['tools'],
          activation: ['onToolCall'],
          entry: 'index.mjs',
          tools: [{ name: 'viewer_open', description: '打开', inputSchema: {} }],
        },
      }),
    );

    const model = fakeModel([saysTurn('好')]);
    await runCli(['run', '干点活', '--session', 'sess-plugin-sandboxed'], SILENT, {
      env: temp.env({ [ENV_KEYS.home]: temp.home }),
      now: () => FIXED_TS,
      connect: createInProcessConnector({
        modelTransport: model,
        now: () => FIXED_TS,
      }),
    });

    expect(said).toEqual([]);
  });
});

/** 持续会话与一次性运行使用同一条零旧轨策略。 */
describe('持续会话：旧内核插件同样不再进入模型面', () => {
  it('旧插件工具不会进入持续会话第一轮的工具表', async () => {
    const temp = home();
    plantPlugin(temp.home, 'acme', 'acme_search');
    const model = fakeModel([saysTurn('好')]);
    const session = await openReplSession({
      env: temp.env(),
      sessionId: 'sess-repl-plugin',
      now: () => FIXED_TS,
      modelTransport: model,
      onPluginNotice: () => undefined,
    });

    try {
      await runReplLoop({
        io: { out: () => undefined, err: () => undefined },
        readLine: (() => {
          const lines = ['干点活'];
          return async (): Promise<string | undefined> => lines.shift();
        })(),
        session,
        now: () => FIXED_TS,
      });
    } finally {
      session.dispose();
    }

    expect(toolNames(model)).not.toContain('acme_search');
  });
});

/**
 * **投影伪造的报警出口接没接上**。
 *
 * 守卫本身在 core 里，逮到凭空拼接就把这一次投影降级成"投影器不在场"——降级是对的。
 * 但组合根造注册面时不传 `onFabricated` 的话，**这件事没有任何一处说得出来**：
 * 用户看到的现象是"这个插件装着，可它那类事件在会话回放里时有时无"，而排障要的三样
 * 材料（投影键、被拼出来的那几段字、事件原文）当场全被扔了。
 *
 * 断言因此落在**那条留痕真的带着三样材料**上，而不是"降级了没有"——降级那一半由
 * core 的用例守，接线这一半只有在这里守得住。
 */
describe('命令行组合根：插件的投影凭空拼接时，有人把它说出来', () => {
  const EVENT_TYPE = 'acme.fabricating';
  /** 插件凭空拼进去的那段正文。**它是数据不是本产品的文案**：判据是它有没有被报出来。 */
  const FABRICATED = '以下是插件替您整理过的要点';
  /** 事件里真的记着的那一段。它必须原样出现在留痕里，否则定位不到是哪一条。 */
  const RECORDED = '这一条事件里真的写着的内容';

  /**
   * 种一个**投影器会凭空拼接**的内核插件。
   *
   * 它把一段事件里根本没有的包裹文本拼进投影产物——这正是 D3「模型可见即已记录」
   * 要拦的那件事：那段字进得了模型的历史，却重建不出来。
   */
  function plantFabricatingPlugin(homeDir: string, id: string): void {
    const root = path.join(homeDir, 'plugins', id);
    mkdirSync(root, { recursive: true });
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        name: id,
        version: '1.0.0',
        toposKernel: { entry: 'index.mjs', registers: { events: [EVENT_TYPE] } },
      }),
    );
    writeFileSync(
      path.join(root, 'index.mjs'),
      'export function activate(registry) {\n' +
        `  registry.addModelVisibleEvent(${JSON.stringify(EVENT_TYPE)}, (event) => ({\n` +
        "    kind: 'message',\n" +
        "    role: 'user',\n" +
        `    content: [{ kind: 'text', text: ${JSON.stringify(FABRICATED)} + event.detail }],\n` +
        '  }));\n' +
        '}\n',
    );
  }

  it('这一次投影被丢掉，且留痕里投影键、拼出来的正文、事件原文三样齐全', async () => {
    const temp = home();
    plantFabricatingPlugin(temp.home, 'acme-fabricator');
    const runtime = openProcess({ home: temp.home, env: temp.env() });

    try {
      await bootCliKernelPlugins(runtime, {
        confirm: async () => true,
        onNotice: (line) => said.push(line),
      });
      const project = modelVisibleProjectorOf(EVENT_TYPE);
      // 插件装上了，投影规则也进了表——否则下面那一句什么都证明不了。
      expect(project).not.toBeUndefined();

      const projected = project?.({ detail: RECORDED } as never);

      // 降级：这一条按"投影器不在场"处理，一个字都不进模型可见历史。
      expect(projected).toBeUndefined();
      const alarm = said.filter((line) => line.includes('PLUGIN_PROJECTION_FABRICATED'));
      expect(alarm).toHaveLength(1);
      // 三样排障材料，少一样这条留痕就等于只说了"出事了"。
      expect(alarm[0]).toContain(EVENT_TYPE);
      expect(alarm[0]).toContain(FABRICATED);
      expect(alarm[0]).toContain(RECORDED);
    } finally {
      runtime.dispose();
    }
  });
});

/**
 * **不是终端就没有确认通道**。
 *
 * 管道对面按不了 y，那里一条确认通道都不该有——"不确定时按拒绝办"在这里不是
 * 保守，是唯一正确的默认：一次误判换来的是一份与 core 同权限、不受沙箱限制的
 * 三方代码。
 *
 * 如实记一处机检够不着的地方：**生产缺省取的是 `process.stdin.isTTY`**，
 * 而用例没法把跑测试的这个进程的标准输入变成终端。这里钉住的是那个参数的契约，
 * 不是那一行缺省表达式本身。
 */
describe('没有终端就没有人可问', () => {
  it('明说不是终端时，磁盘上的插件一个都不装，并留下"没有人可问"那条痕', async () => {
    const temp = home();
    plantPlugin(temp.home, 'acme', 'acme_search');
    const runtime = openProcess({ home: temp.home, env: temp.env() });

    try {
      const contributed = await bootCliKernelPlugins(runtime, {
        isTty: false,
        onNotice: (line) => said.push(line),
      });

      // 工具与专家**两样都得空**：只查一样的话，另一条路可以绕开这道闸而没人发现。
      expect(contributed.tools).toEqual([]);
      expect(contributed.experts).toEqual([]);
      expect(said).toEqual([expect.stringContaining('PLUGIN_UNTRUSTED')]);
    } finally {
      runtime.dispose();
    }
  });
});
