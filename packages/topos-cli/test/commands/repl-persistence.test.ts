/**
 * 折叠是**界面状态**（tasks 4.5，spec「展开不影响持久数据」）。
 *
 * 这条要证的是一件否定式的事，因此断言必须落在**持久那一侧**，而不是界面上：
 * 真跑一轮（真运行时、真会话日志、真工作区目录），把盘上的一切拍一张快照，
 * 然后在界面上反复展开与折叠，再拍一张——两张必须逐字节相同。
 *
 * 只断言"界面变了"是不够的：一个把展开状态写进会话日志的实现，界面照样会变。
 * 反过来只断言"日志没变"也不够——一个根本没实现展开的实现同样能过。
 * 所以两半都要：**界面确实变了，而盘上一个字节都没动。**
 */
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { openSessionLog } from '@topos/core';
import { render } from 'ink-testing-library';
import { afterEach, describe, expect, it } from 'vitest';

import { readConfig } from '@/commands/config.js';
import { mountReplUi } from '@/commands/repl-tui.js';
import { openReplSession } from '@/commands/repl-session.js';
import { openProcess, openWorkspace } from '@/commands/runtime.js';
import { runReplLoop } from '@/repl/loop.js';
import type { ReplSession } from '@/repl/types.js';
import type { ViewEvent } from '@/render/types.js';

import { fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { TempHome } from '../fixtures/agent-home.js';

const FIXED_TS = 1_700_000_000_000;
const CTRL_O = '';
const CTRL_C = '';

const homes: TempHome[] = [];
const sessions: ReplSession[] = [];

afterEach(async () => {
  for (const session of sessions.splice(0)) {
    session.dispose();
  }
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

async function settle(ms = 80): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** 盘上的一切：每个文件的路径、字节数、修改时刻。 */
function treeOf(root: string): readonly string[] {
  return readdirSync(root, { withFileTypes: true })
    .flatMap((entry) => {
      const full = path.join(root, entry.name);
      if (entry.isDirectory()) {
        return treeOf(full);
      }
      const stat = statSync(full);
      return [`${path.relative(root, full)}|${String(stat.size)}|${String(stat.mtimeMs)}`];
    })
    .sort();
}

/** 会话日志的全部记录（与 `topos replay` 走同一个入口）。 */
async function logTextOf(
  env: Readonly<Record<string, string>>,
  sessionId: string,
): Promise<string> {
  const runtime = openProcess({ home: readConfig(env).home, env });
  try {
    const workspace = await openWorkspace(runtime, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: false,
    });
    try {
      return JSON.stringify(await openSessionLog({ store: workspace.events, sessionId }).records());
    } finally {
      workspace.dispose();
    }
  } finally {
    runtime.dispose();
  }
}

/** 一条吐了四十行的工具调用：**够长，才会被折叠**。 */
function noisyTool(outcome: 'ok' | 'error' = 'ok'): readonly ViewEvent[] {
  return [
    { kind: 'tool-started', callId: 'noisy', name: 'bash', category: 'exec', detail: undefined },
    {
      kind: 'tool-progress',
      callId: 'noisy',
      text: `${Array.from({ length: 40 }, (_, index) => `输出行 ${index}`).join('\n')}\n`,
    },
    {
      kind: 'tool-finished',
      callId: 'noisy',
      name: 'bash',
      category: 'exec',
      outcome,
      durationMs: 3,
      detail: outcome === 'ok' ? undefined : '退出码 1',
    },
  ];
}

describe('展开与折叠不改变任何持久数据', () => {
  it('真跑一轮之后反复展开收起：界面变了，盘上一个字节都没动', async () => {
    const temp = makeHome();
    homes.push(temp);
    const env = temp.env();
    const session = await openReplSession({
      env,
      sessionId: 'sess-collapse',
      now: () => FIXED_TS,
      modelTransport: fakeModel([saysTurn('好的')]),
    });
    sessions.push(session);

    let view: ReturnType<typeof render> | undefined;
    const ui = mountReplUi({
      productName: 'Topos',
      version: '0.0.0-test',
      ascii: true,
      settings: { scope: 'cache-included', window: undefined },
      facts: () => ({
        sessionId: session.sessionId,
        workspaceId: session.workspaceId,
        modelName: session.modelName,
        branch: undefined,
        cwd: undefined,
      }),
      intervalMs: 5,
      render: (node) => {
        view = render(node);
        return {
          rerender: (next) => view?.rerender(next),
          unmount: () => view?.unmount(),
        };
      },
    });
    const type = (text: string): void => view?.stdin.write(text);

    const loop = runReplLoop({
      io: ui.io,
      readLine: ui.readLine,
      session,
      now: () => FIXED_TS,
      onEvent: ui.onEvent,
      onPrompt: ui.onPrompt,
      onTurnStart: ui.onTurnStart,
      onTurnEnd: ui.onTurnEnd,
      interrupt: ui.interrupt,
    });

    await settle();
    type('干活');
    await settle();
    type('\r');

    /*
     * 等这一轮真正落盘再拍快照——否则展开等待期间迟到的落盘会被误判成「展开改了盘」。
     *
     * **收场记录是 `run.settled`，不是 `topos.turn.ended`。** 后者是轮次留痕，
     * 而运行的收场（协议次版本 14 新增的那条）写在它**之后**：只等留痕的话，
     * 快照一与快照二之间会多出一条 `run.settled`，用例以「盘上多了字节」的形态
     * 假红——实测三次里红两次，且它与被测的折叠行为毫无关系。
     */
    let logBefore = '';
    for (let attempt = 0; attempt < 50; attempt += 1) {
      await settle(50);
      logBefore = await logTextOf(env, 'sess-collapse');
      if (logBefore.includes('run.settled')) {
        break;
      }
    }
    expect(logBefore).toContain('干活');
    expect(logBefore).toContain('topos.turn.ended');
    expect(logBefore).toContain('run.settled');
    for (const event of noisyTool()) {
      ui.onEvent(event);
    }
    await settle();
    const treeBefore = treeOf(temp.home);
    const collapsed = view?.lastFrame() ?? '';

    type(CTRL_O);
    await settle();
    const expanded = view?.lastFrame() ?? '';
    type(CTRL_O);
    await settle();
    type(CTRL_O);
    await settle();
    const reExpanded = view?.lastFrame() ?? '';

    // 界面确实变了：折叠态看不到中间那些行，展开态看得到。
    expect(collapsed).not.toContain('输出行 35');
    expect(expanded).toContain('输出行 35');
    expect(reExpanded).toContain('输出行 35');
    // 而盘上一个字节都没动：会话日志逐字相同，工作区目录树也是。
    expect(await logTextOf(env, 'sess-collapse')).toBe(logBefore);
    expect(treeOf(temp.home)).toEqual(treeBefore);

    type(CTRL_C);
    await settle();
    type(CTRL_C);
    await loop;
    ui.unmount();
  }, 30_000);

  it('失败工具的折叠行如实报出隐藏了多少——折叠与悄悄丢弃在人眼里必须分得开', async () => {
    const temp = makeHome();
    homes.push(temp);
    const session = await openReplSession({
      env: temp.env(),
      sessionId: 'sess-collapse-2',
      now: () => FIXED_TS,
      modelTransport: fakeModel([saysTurn('好的')]),
    });
    sessions.push(session);

    let view: ReturnType<typeof render> | undefined;
    const ui = mountReplUi({
      productName: 'Topos',
      version: '0.0.0-test',
      ascii: true,
      settings: { scope: undefined, window: undefined },
      facts: () => ({
        sessionId: session.sessionId,
        workspaceId: session.workspaceId,
        modelName: session.modelName,
        branch: undefined,
        cwd: undefined,
      }),
      intervalMs: 5,
      render: (node) => {
        view = render(node);
        return {
          rerender: (next) => view?.rerender(next),
          unmount: () => view?.unmount(),
        };
      },
    });

    for (const event of noisyTool('error')) {
      ui.onEvent(event);
    }
    await settle();

    // 四十行输出，摘要占一行，其余三十九行是隐藏的（仅失败时默认露出）。
    expect(view?.lastFrame() ?? '').toContain('39 行');
    ui.unmount();
  }, 30_000);
});
