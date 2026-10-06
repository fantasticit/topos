/**
 * **命令行的插件斜杠命令真的接通了**：`KernelPluginRegistrar.commands` →
 * `CliKernelPluginContributions.commands`（`runtime-plugins.ts`）→
 * `openReplSession` 交出来的 `pluginCommands`（`repl-session.ts`）。
 *
 * 断的是"一个真的贡献了命令的插件，它的命令出现在命令行的命令表里、且真的分派得动"，
 * 不是"字段被赋值了"：一个只查字段的用例杀不死"赋了值但没人读"这一类事故——
 * CLAUDE.md 记着的 `orphanJobsOf` 就是这个形态。因此这里像 `plugin-prompt-wiring.test.ts`
 * 一样，把一个真的三方插件包种在磁盘上，走真的 `openReplSession` → `runReplLoop`，
 * 断言落在"模型这一轮真正收到的那句话"上。
 *
 * `run.ts` 的 `RunCommandDeps.pluginCommands` → `runReplLoop` 那一段由另一个用例
 * （`run-plugin-commands.test.ts`）守着，不在本文件重复：那边验证的是"装配点给了
 * 命令表，`run.ts` 会用它"，这里验证的是"装配点（`openReplSession`）真的能把命令表
 * 给出来"。两条用例合起来才是这条链的完整证据，但各自的断言互不重叠。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { appActionContribution } from '@topos/plugin-node-api';
import {
  createPluginContributionRegistry,
  startFilesystemPluginRuntimeHost,
} from '@topos/plugin-runtime';

import { openReplSession } from '@/commands/repl-session.js';
import { runReplLoop } from '@/repl/loop.js';

import { fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { FakeModel, TempHome } from '../fixtures/agent-home.js';
import { stageSyntheticPluginCatalog } from '../fixtures/synthetic-plugin-catalog.js';

const FIXED_TS = 1_700_000_000_000;
const homes: TempHome[] = [];

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

/**
 * 在 `<home>/plugins/<id>/` 下种一个**贡献斜杠命令**的内核插件。
 *
 * 与 `plugin-prompt-wiring.test.ts` 的 `plantPromptPlugin` 同一套形状：入口引不到
 * `@topos/core`（真机上的形态），它拿到的一切都来自 `activate(registry)` 那一个入参。
 */
function plantCommandPlugin(homeDir: string, id: string): void {
  const root = path.join(homeDir, 'plugins', id);
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: id,
      version: '1.0.0',
      // `registers.commands` 是**清单**（念给用户看的那份），真的注册发生在
      // `activate` 里调 `addSlashCommand`——两处必须报同一个名字，理由见
      // `@topos/core` 的 `manifest.ts` 里 `NAME_RULES.commands` 那段。
      toposKernel: { entry: 'index.mjs', registers: { commands: ['ping'] } },
    }),
  );
  fs.writeFileSync(
    path.join(root, 'index.mjs'),
    'export function activate(registry) {\n' +
      '  registry.addSlashCommand({\n' +
      "    name: 'ping',\n" +
      "    summary: '回声测试',\n" +
      "    action: { kind: 'send', template: 'pong {args}' },\n" +
      '  });\n' +
      '}\n',
  );
}

async function stageCommandPlugin(root: string): Promise<string> {
  return stageSyntheticPluginCatalog(root, [
    {
      id: '@fixture/repl-command',
      key: 'repl-command',
      declares: { appActions: [{ id: 'commands' }] },
      source: `export function activate(registrar) {
  registrar.register('app-action', 'commands', {
    commands: [{ name: 'ping', summary: '回声测试', action: { kind: 'send', template: 'pong {args}' } }]
  });
}
`,
    },
  ]);
}

/** 模型这一次收到的最后一条用户消息全文。 */
function lastUserText(model: FakeModel): string {
  const request = model.requests[model.requests.length - 1];
  const message = request?.messages.filter((one) => one.role === 'user').pop();
  return JSON.stringify(message ?? {});
}

describe('命令行组合根：插件贡献的斜杠命令真的接通了持续会话', () => {
  it('装上的插件命令：/ping 展开成 send 模板，落进这一轮真正发给模型的那句话', async () => {
    const temp = home();
    const catalogRoot = await stageCommandPlugin(temp.home);
    const plugins = await startFilesystemPluginRuntimeHost({ bundledRoot: catalogRoot });
    const model = fakeModel([saysTurn('好')]);

    const session = await openReplSession({
      env: temp.env(),
      sessionId: 'sess-cmd-yes',
      now: () => FIXED_TS,
      modelTransport: model,
      pluginContributions: plugins.registry,
    });

    try {
      await runReplLoop({
        io: { out: () => undefined, err: () => undefined },
        readLine: (() => {
          const lines = ['/ping 你好'];
          return async (): Promise<string | undefined> => lines.shift();
        })(),
        session,
        pluginCommands: session.pluginCommands,
        now: () => FIXED_TS,
      });
    } finally {
      session.dispose();
      await plugins.revoke();
    }

    // 断的是"这一轮真正发给模型的那句话"：`/ping` 本身按铁律不该进模型历史，
    // 进去的是它展开后的 `pong 你好`——与 `run-plugin-commands.test.ts` 断言的
    // `session.prompts` 是同一件事的两种验法。
    expect(model.requests.length).toBeGreaterThan(0);
    expect(lastUserText(model)).toContain('pong 你好');
    expect(lastUserText(model)).not.toContain('/ping');
  });

  it('没人点头就一条命令都装不上：/ping 认不出来，原样当普通输入发给模型', async () => {
    const temp = home();
    plantCommandPlugin(temp.home, 'demo-plugin');
    const model = fakeModel([saysTurn('好')]);

    const session = await openReplSession({
      env: temp.env(),
      sessionId: 'sess-cmd-no',
      now: () => FIXED_TS,
      modelTransport: model,
      pluginTrust: async () => false,
      onPluginNotice: () => undefined,
    });

    try {
      /*
       * **三方那一份一条都没进来。**
       *
       * 不断"整张来源表是空的"：同一张表上还有标准目录插件贡献的命令，它们不走这条
       * 动态模块链——不在盘上、不需要授信、不经 `import()`。把它们算进来，等于让
       * "没点头就装不上"这条随着标准目录又开了哪一块能力而红，而那是两件事。
       */
      expect(session.pluginCommands.sources.map((one) => one.pluginId)).not.toContain(
        'demo-plugin',
      );
      await runReplLoop({
        io: { out: () => undefined, err: () => undefined },
        readLine: (() => {
          const lines = ['/ping 你好'];
          return async (): Promise<string | undefined> => lines.shift();
        })(),
        session,
        pluginCommands: session.pluginCommands,
        now: () => FIXED_TS,
      });
    } finally {
      session.dispose();
    }

    expect(lastUserText(model)).toContain('/ping 你好');
  });

  it('目录贡献按当前工作区保留名称：与保留名撞名的插件命令不装', async () => {
    const temp = home();
    plantCommandPlugin(temp.home, 'demo-plugin');
    const contributions = createPluginContributionRegistry();
    contributions.register(
      { id: '@fixture/reservations', version: '1.0.0', generation: 1 },
      'app-action',
      'reservations',
      appActionContribution({ reservedCommandNames: async () => ['ping'] }),
    );
    const model = fakeModel([saysTurn('好')]);
    const out: string[] = [];

    const session = await openReplSession({
      env: temp.env(),
      sessionId: 'sess-cmd-skill-clash',
      now: () => FIXED_TS,
      modelTransport: model,
      pluginTrust: async () => true,
      onPluginNotice: () => undefined,
      pluginContributions: contributions,
    });

    try {
      expect(session.pluginCommands.reservedNames).toContain('ping');

      await runReplLoop({
        io: { out: (t) => out.push(t), err: () => undefined },
        readLine: (() => {
          const lines = ['/ping 你好'];
          return async (): Promise<string | undefined> => lines.shift();
        })(),
        session,
        pluginCommands: session.pluginCommands,
        now: () => FIXED_TS,
      });
    } finally {
      session.dispose();
    }

    // 撞名之后 `/ping` 在命令表里不存在，因此走"未注册的斜杠输入"那条路：
    // 原样（含斜杠）当普通话发给模型，且开场就说清是哪个插件的哪条命令被拦下。
    expect(lastUserText(model)).toContain('/ping 你好');
    expect(out.some((line) => line.includes('demo-plugin') && line.includes('ping'))).toBe(true);
  });
});
