/**
 * **命令行的插件斜杠命令真的接通了**：`toposPlugin` app-action contribution →
 * 固定 generation →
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
import { afterEach, describe, expect, it } from 'vitest';
import { appActionContribution } from '@topos/plugin-node-api';
import { startFilesystemPluginRuntimeHost } from '@topos/plugin-runtime';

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

async function stageCommandPlugin(root: string, id = '@fixture/repl-command'): Promise<string> {
  return stageSyntheticPluginCatalog(root, [
    {
      id,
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

  it('目录贡献按当前工作区保留名称：与保留名撞名的插件命令不装', async () => {
    const temp = home();
    const catalogRoot = await stageCommandPlugin(temp.home);
    const plugins = await startFilesystemPluginRuntimeHost({ bundledRoot: catalogRoot });
    const revokeReservations = plugins.registry.register(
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
      pluginContributions: plugins.registry,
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
      revokeReservations();
      await plugins.revoke();
    }

    // 撞名之后 `/ping` 在命令表里不存在，因此走"未注册的斜杠输入"那条路：
    // 原样（含斜杠）当普通话发给模型，且开场就说清是哪个插件的哪条命令被拦下。
    expect(lastUserText(model)).toContain('/ping 你好');
    expect(
      out.some((line) => line.includes('@fixture/repl-command') && line.includes('ping')),
    ).toBe(true);
  });
});
