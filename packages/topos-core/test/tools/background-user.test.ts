/**
 * **用户视角那一条**：「帮我起个服务」。
 *
 * 用户的原话是判据（`topos-sandbox-consent` 的 Why）：
 *
 *  > 现在写用户路径、帮用户起服务等等都跑不起来。
 *
 * 因此这条用例一样东西都不替身：**真的起一个进程**、**真的跨两轮**、**真的去问操作
 * 系统它还在不在**。手搭的 `ToolContext` 与假运行器证明不了这件事——接线少一行、
 * 生命周期挂错一层，它们照样全绿，而用户拿到的仍然是一条活不过本轮的命令。
 *
 * 走 `danger-full-access` 档，理由有两条且都是实的：那正是用户在盾牌菜单里选的那一档
 * （命令直接启动原命令行，不依赖本机有没有沙箱后端），而假沙箱包出来的 `fake-confine`
 * 在真机上根本不存在。
 */
import fs from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  beginRun,
  createProcessContext,
  createToolSuite,
  openSessionContext,
  openWorkspaceContext,
  type SessionContext,
} from '@/composition/index';
import { createNodeProcessRunner } from '@/node/process-runner';
import { createBackgroundProcesses, type BackgroundProcesses } from '@/tools/background';
import type { Tool, ToolContext } from '@/tools';

import { fakeSandbox } from '../integration/support/agent-fixture';
import { createFakeTransport } from '../model/support';

import { until, untilAsync } from './background-support';

/**
 * 一条不会自己结束的「服务」，而且它**自己还派生了一个孙进程**。
 *
 * 孙进程是这条用例的要害：`pnpm dev` 起的是 `pnpm` → `node`，只杀那层壳的结果是
 * 端口仍被占着，而账上写着"已经杀掉了"。把孙进程的 pid 打出来，收走之后直接去问
 * 操作系统——这比任何一条"我们记得调用了 kill"的断言都硬。
 */
const SERVICE = [
  `${process.execPath} -e 'setTimeout(() => {}, 60000)' &`,
  'echo "gc=$!";',
  `${process.execPath} -e 'setInterval(() => console.log("listening on 127.0.0.1:3000"), 30)'`,
].join(' ');

/** 正文里"新增输出"那一段的抬头。抬头之前那一半原样带着模型写的命令。 */
const CHUNK_MARK = '--- 新增输出 ---\n';

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

interface Desk {
  readonly session: SessionContext;
  readonly background: BackgroundProcesses;
  /** 起新的一轮，交出这一轮的工具面与收场函数。 */
  turn(): { tool(name: string): Tool; ctx: ToolContext; end(): void };
  cleanup(): Promise<void>;
}

async function openDesk(): Promise<Desk> {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), 'topos-bg-user-')));
  const runtime = createProcessContext({
    home,
    sandbox: fakeSandbox(),
    runner: createNodeProcessRunner(),
    searchRunner: createNodeProcessRunner(),
    transport: createFakeTransport({ attempts: [] }),
  });
  const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
  fs.mkdirSync(workspace.scope.root, { recursive: true });
  const session = openSessionContext(workspace, { sessionId: 's1' });
  /*
   * **注册表按会话建一份**，两轮共用它——这一行就是"生命周期挂在会话上"的全部落地
   * 形态。挂到运行上（每轮新建一份）的话，第二轮拿到的是一张空表，而那正是今天的 bug。
   */
  const background = createBackgroundProcesses();
  let turns = 0;

  return {
    session,
    background,
    turn() {
      turns += 1;
      const run = beginRun(session, { runId: `r${String(turns)}` });
      const suite = createToolSuite(run, {
        background,
        deploymentMode: 'danger-full-access',
        requiredEnforcement: 'partial',
        shell: ['/bin/bash', '--norc', '-c'],
      });
      return {
        ctx: suite.context,
        tool(name: string): Tool {
          const found = suite.tools.find((candidate) => candidate.name === name);
          if (found === undefined) {
            throw new Error(
              `这一轮的工具表里没有 ${name}：${suite.tools.map((t) => t.name).join(', ')}`,
            );
          }
          return found;
        },
        end: () => {
          run.dispose();
        },
      };
    },
    async cleanup(): Promise<void> {
      background.killAll();
      session.dispose();
      runtime.dispose();
      await rm(home, { recursive: true, force: true });
    },
  };
}

let desk: Desk | undefined;

afterEach(async () => {
  await desk?.cleanup();
  desk = undefined;
});

describe('帮用户起个服务', () => {
  it('起的进程活过本轮，下一轮读得到它的输出，也杀得掉它派生的整组', async () => {
    desk = await openDesk();

    // —— 第一轮：用户说「起个开发服务器」 ——
    const first = desk.turn();
    const started = await first
      .tool('Bash')
      .execute({ command: SERVICE, runInBackground: true }, first.ctx);
    expect(started.ok).toBe(true);
    const id = desk.background.list()[0]?.id ?? '';
    expect(id).not.toBe('');
    // 这一轮到此为止：中止信号已经拉响，运行上下文已经关掉。
    first.end();

    // —— 第二轮：用户说「它起来了吗」 ——
    const second = desk.turn();
    const output = second.tool('BackgroundOutput');
    /*
     * 读是**取走**增量，因此这里自己攒一份：孙进程的 pid 只在最早那一段里。
     *
     * 只攒 `CHUNK_MARK` 之后的那一半，**不是整段正文**——正文的抬头里原样带着模型
     * 写的那条命令，而命令文本里就有 `listening on 127.0.0.1:3000` 这几个字。
     * 拿整段去匹配的话，这条用例在进程一个字都没输出时也会绿（本轮真的这么绿过一次）。
     */
    let seen = '';
    await untilAsync(async () => {
      const body = (await output.execute({ id }, second.ctx)).output;
      const at = body.indexOf(CHUNK_MARK);
      seen += at < 0 ? '' : body.slice(at + CHUNK_MARK.length);
      return /gc=\d+/.test(seen) && seen.includes('listening on 127.0.0.1:3000');
    }, '服务在上一轮结束之后仍在输出');

    const listed = await output.execute({}, second.ctx);
    expect(listed.output).toContain('运行中');

    // —— 第三轮：用户说「关掉它」 ——
    second.end();
    const third = desk.turn();
    const grandchild = Number(/gc=(\d+)/.exec(seen)?.[1] ?? '0');
    expect(grandchild).toBeGreaterThan(0);
    expect(alive(grandchild)).toBe(true);

    const killed = await third.tool('BackgroundKill').execute({ id }, third.ctx);
    expect(killed.ok).toBe(true);
    await until(() => !alive(grandchild), '孙进程被连带收走');
    third.end();

    expect(desk.background.list()[0]?.status).toBe('killed');
  }, 60_000);
});
