/**
 * 权限审批走**真的运行时**（不是脚本化运行体）。
 *
 * ## 为什么要另起一个文件
 *
 * `run.test.ts` 里的审批用例接的是脚本化运行体：它自己调 `channel.ask(...)`，
 * 于是验的是"应答帧一来一回对不对"。那一段有价值，但它绕开了**闸门本身**——
 * 边界判定器、`ApprovalGate` 的四态、拒绝之后工具管线怎么走、模型收到的是什么，
 * 一条都没经过。而这几件事恰恰是审批里最难事后修改的部分。
 *
 * 本文件因此把替身收缩到只剩模型端点：进程上下文、工作区、会话日志、审批闸门、
 * 工具管线全是真的。注入的边界表与真端点冒烟（`test/live/approval.test.ts`）
 * 共用同一份（`test/fixtures/boundary.ts`）——两边验的必须是同一张表。
 *
 * ## 断言落在哪
 *
 * 落在**帧**与**模型看到的输入**上，不落在界面画了什么：
 * 界面画错了只是难看，帧错了是运行拿到了错误的裁决，而模型看不懂拒绝原因
 * 会让它一头撞死在同一堵墙上。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, afterAll, describe, expect, it } from 'vitest';
import type { ServerFrame } from '@topos/core/protocol';

import { runCli } from '@/cli.js';
import { readConfig } from '@/commands/config.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { openProcess } from '@/commands/runtime.js';
import { EXIT_CODES } from '@/exit-codes.js';
import type { RunConnector } from '@/commands/run.js';
import type { MountTui, MountedTui } from '@/commands/tui.js';
import type { PromptView } from '@/render/types.js';

import { callsToolTurn, fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { FakeModel, TempHome } from '../fixtures/agent-home.js';
import { outsideWorkspaceGuard } from '../fixtures/boundary.js';

const FIXED_TS = 1_700_000_000_000;
const SESSION_ID = 'sess-approval';
/**
 * 工作区之外的一个**真文件**。
 *
 * 它此前是 `/etc/hosts`，注释写着「只用来触发边界判定，测试从不真的读它」——因为
 * 那时**读不成**：闸门放行之后，工具自己那道与模式无关的边界会再拒一次。
 * 那条路已经改了（读不设防，写按可写根判），于是「允许一次」终于有了后果，
 * 而要断言那个后果，样本必须是一个内容已知的文件。
 */
const OUTSIDE_DIR = fs.realpathSync.native(
  // **落在用户主目录下，不落在临时区**：临时区本身就在可写根里（`writableRootsFor`），
  // 拿它当"工作区之外"的样本，一份仍然拦读的实现照样能过这条用例。
  fs.mkdtempSync(path.join(os.homedir(), '.topos-approval-outside-')),
);
const OUTSIDE = path.join(OUTSIDE_DIR, 'note.txt');
const OUTSIDE_BODY = '工作区之外那份文件的内容';

fs.writeFileSync(OUTSIDE, `${OUTSIDE_BODY}\n`, 'utf8');

afterAll(() => {
  fs.rmSync(OUTSIDE_DIR, { recursive: true, force: true });
});

const homes: TempHome[] = [];

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

type Env = Readonly<Record<string, string>>;

/** 工作区文件根：边界表就是围着它画的。 */
function filesRoot(env: Env): string {
  const config = readConfig(env);
  const runtime = openProcess({ home: config.home, env });
  const root = runtime.layout.workspace(config.userId, config.workspaceId).files;
  runtime.dispose();
  return root;
}

/** 一挂上就替用户按下指定键的界面替身。**同时把看到的提示留一份**。 */
function autoAnswer(choice: 'allow' | 'reject' | 'cancel', seen: PromptView[]): MountTui {
  return (options): MountedTui => {
    const unsubscribe = options.source.subscribe((event) => {
      if (event.kind === 'prompt-opened') {
        seen.push(event.prompt);
        options.onAnswer?.(event.prompt.id, { kind: 'approval', choice });
      }
    });
    return { unmount: unsubscribe };
  };
}

/** 在连接器外面再套一层，把**服务端发过来的每一帧**留下来。 */
function capturing(base: RunConnector, frames: ServerFrame[]): RunConnector {
  return async (spec) => {
    const connection = await base(spec);
    connection.client.onServerFrame((frame) => frames.push(frame));
    return connection;
  };
}

interface Outcome {
  readonly code: number;
  readonly frames: readonly ServerFrame[];
  readonly prompts: readonly PromptView[];
  readonly model: FakeModel;
}

interface Options {
  readonly sandboxMode?: 'workspace-write' | 'danger-full-access' | 'default';
  readonly choice?: 'allow' | 'reject' | 'cancel';
  /** 不注入边界表时留空——那正是缺省形态（core 的 design D7）。 */
  readonly guarded?: boolean;
  readonly interactive?: boolean;
}

/** 跑一次真运行：模型第一轮调 `Read` 去够工作区之外，第二轮说句话收工。 */
async function runOnce(env: Env, options: Options = {}): Promise<Outcome> {
  const runEnv =
    options.sandboxMode === 'default'
      ? env
      : { ...env, TOPOS_SANDBOX_MODE: options.sandboxMode ?? 'workspace-write' };
  const model = fakeModel([callsToolTurn('c1', 'Read', { path: OUTSIDE }), saysTurn('那就算了。')]);
  const frames: ServerFrame[] = [];
  const prompts: PromptView[] = [];
  const connector = createInProcessConnector({
    modelTransport: model,
    now: () => FIXED_TS,
    ...(options.guarded === false ? {} : { boundary: outsideWorkspaceGuard(filesRoot(env)) }),
  });
  const interactive = options.interactive ?? true;
  const code = await runCli(
    ['run', `读一下 ${OUTSIDE}`, '--session', SESSION_ID, '--max-turns', '4'],
    { out: () => undefined, err: () => undefined },
    {
      env: runEnv,
      now: () => FIXED_TS,
      isTty: interactive,
      ...(interactive ? { mount: autoAnswer(options.choice ?? 'reject', prompts) } : {}),
      connect: capturing(connector, frames),
    },
  );
  return { code, frames, prompts, model };
}

/** 那一次调用的收尾事件。**协议增补之后它自带工具名**。 */
function finishedEvent(frames: readonly ServerFrame[]): Record<string, unknown> | undefined {
  for (const frame of frames) {
    if (frame.kind === 'event' && frame.event.type === 'tool.finished') {
      return frame.event as unknown as Record<string, unknown>;
    }
  }
  return undefined;
}

describe('注入边界表之后，审批真的发生在真运行里', () => {
  it('未显式设置档位的产品默认完全访问也不发审批帧', async () => {
    const env = { ...home().env() };
    delete env['TOPOS_SANDBOX_MODE'];
    const outcome = await runOnce(env, { sandboxMode: 'default', choice: 'reject' });
    expect(outcome.prompts).toEqual([]);
    expect(outcome.frames.some((frame) => frame.kind === 'request')).toBe(false);
    expect(finishedEvent(outcome.frames)).toMatchObject({ status: 'ok', name: 'Read' });
    expect(JSON.stringify(outcome.model.requests[1])).toContain(OUTSIDE_BODY);
  });
  it.each([true, false])('完全访问不发审批帧且实际读取成功，交互通道=%s', async (interactive) => {
    const outcome = await runOnce(home().env(), {
      sandboxMode: 'danger-full-access',
      interactive,
      choice: 'reject',
    });
    expect(outcome.prompts).toEqual([]);
    expect(outcome.frames.some((frame) => frame.kind === 'request')).toBe(false);
    expect(finishedEvent(outcome.frames)).toMatchObject({ status: 'ok', name: 'Read' });
    expect(JSON.stringify(outcome.model.requests[1])).toContain(OUTSIDE_BODY);
  });
  it('请求帧真的到达客户端，且说得清是哪个工具、越了哪条边界', async () => {
    const temp = home();
    const outcome = await runOnce(temp.env());
    const request = outcome.frames.find((frame) => frame.kind === 'request');

    expect(request?.kind).toBe('request');
    // 界面能呈现的两件事：谁越的界、越的是哪条界。
    expect(outcome.prompts[0]?.body).toMatchObject({
      kind: 'approval',
      toolName: 'Read',
      boundary: { kind: 'path-outside', subject: OUTSIDE, access: 'read', enforcedBy: 'policy' },
    });
  });

  it('不注入边界表就一次审批都没有——库不猜，宿主也不猜（core 的 D7）', async () => {
    const temp = home();
    const outcome = await runOnce(temp.env(), { guarded: false });

    expect(outcome.prompts).toEqual([]);
    expect(outcome.frames.some((frame) => frame.kind === 'request')).toBe(false);
  });

  it('非交互运行没有规则时按无应答通道直接拒绝，不生成无人能回答的请求', async () => {
    const temp = home();
    const outcome = await runOnce(temp.env(), { interactive: false });

    expect(outcome.frames.some((frame) => frame.kind === 'request')).toBe(false);
    expect(finishedEvent(outcome.frames)).toMatchObject({ status: 'rejected', name: 'Read' });
  });
});

describe('拒绝之后运行继续，而不是崩掉', () => {
  it('被拒的调用以 `rejected` 收尾，且**收尾事件带着工具名**', async () => {
    const temp = home();
    const outcome = await runOnce(temp.env(), { choice: 'reject' });

    // 名字这一条正是协议刚增补的字段：没有它，续传后接入的界面只剩一串调用标识。
    expect(finishedEvent(outcome.frames)).toMatchObject({
      status: 'rejected',
      name: 'Read',
      callId: 'c1',
    });
  });

  it('模型收到的是**可读的拒绝原因**，不是一个错误码', async () => {
    const temp = home();
    const outcome = await runOnce(temp.env(), { choice: 'reject' });
    // 第二次模型调用的入参里就带着上一轮的工具结果——那正是模型看得见的东西。
    const followUp = JSON.stringify(outcome.model.requests[1] ?? {});

    expect(outcome.model.requests.length).toBeGreaterThan(1);
    expect(followUp).toContain('用户拒绝了该操作');
    // 而且告诉了它下一步该怎么办，不是一句死路。
    expect(followUp).toContain('换一种不触碰该边界的做法');
  });

  it('拒绝一次不终止运行：仍然跑到终态，退出码是正常结束', async () => {
    const temp = home();
    const outcome = await runOnce(temp.env(), { choice: 'reject' });

    expect(outcome.code).toBe(EXIT_CODES.OK);
    expect(
      outcome.frames.some((frame) => frame.kind === 'event' && frame.event.type === 'run.finished'),
    ).toBe(true);
  });
});

describe('允许与拒绝是两条真的不同的路径', () => {
  /*
   * **「允许一次」终于有了后果。**
   *
   * 这条此前断的是 `status: 'error'` + 「落在工作区根之外」——也就是说用户点了头，
   * 闸门放行，然后工具自己那道与模式无关的边界再拒一次，**盘上一个字节都没动**。
   * 那正是本轮要修的东西：边界跟着模式走之后，工具面不再有第二套自己的判定。
   *
   * 断言落在**模型看到的东西**上：`ok` 只说明没报错，而"真的执行了"要有内容作证。
   */
  it('允许之后调用**真的执行了**，内容进到了模型手里', async () => {
    const temp = home();
    const outcome = await runOnce(temp.env(), { choice: 'allow' });
    const finished = finishedEvent(outcome.frames);

    expect(finished?.['status']).toBe('ok');
    expect(finished?.['name']).toBe('Read');
    expect(JSON.stringify(outcome.model.requests[1] ?? {})).toContain(OUTSIDE_BODY);
  });

  it('取消不是拒绝：结局是 `cancelled`，措辞也不同', async () => {
    const temp = home();
    const outcome = await runOnce(temp.env(), { choice: 'cancel' });

    expect(finishedEvent(outcome.frames)).toMatchObject({ status: 'cancelled', name: 'Read' });
    expect(JSON.stringify(outcome.model.requests[1] ?? {})).toContain('取消');
  });
});
