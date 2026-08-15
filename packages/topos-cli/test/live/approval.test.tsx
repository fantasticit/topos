/**
 * **真端点上的一次真审批**（协议 v1 冻结前的最后一道工序）。
 *
 * ## 它为什么必须存在
 *
 * 上一轮报回的三条协议增补（`message.end`、`tool.progress`、`run.started.runId`）
 * 全部来自真实运行——它们的必要性是跑起来才看见的，不是设计时想出来的。
 * 审批没过这道工序：它是协议里最难事后修改的部分（改它要同时动应答帧、裁决枚举、
 * 每个宿主的按键处理），而它恰恰是唯一一块只被替身验过的。
 *
 * 审批之所以从未真实发生，原因写在两处：库不自带默认边界表（core 的 design D7），
 * 命令行也不替部署方猜一张。所以这里**由测试扮演部署方**，注入一张最小的边界表
 * （`test/fixtures/boundary.ts`，与默认套件共用同一份），让真实模型在真实端点上
 * 真的撞一次边界。
 *
 * ## 三条纪律
 *
 *  1. **不进默认套件**（`vitest.live.config.ts` 专门跑它）。它要花钱、要联网，
 *     而端点会不可达。混进 `pnpm test` 的下场是可预见的：迟早有人为了让 CI 变绿
 *     给它加一个"连不上就当过"的分支，从此它永远绿，也永远什么都没验证。
 *  2. **缺凭证自动跳过，但跳过必须被报出来。** 文件末尾有一条恒跑的守门用例，
 *     检查「跳过的理由」与「实际有没有跑」这两件事对得上。
 *  3. **凭证一个字节都不出现在断言与输出里。** 端点地址、模型名、凭证只用不看。
 *
 * ## 界面是**真的**界面
 *
 * 挂的是 `TranscriptApp` 本身（经 ink 的测试渲染器），按的是真的键——
 * 审批面板的按键路径因此也在这条链上。断言落在渲染出来的那一帧上：
 * 它必须说得清**是哪个工具**、**越了哪条边界**。
 */
import fs from 'node:fs';
import path from 'node:path';

import { render } from 'ink-testing-library';
import { afterAll, describe, expect, it } from 'vitest';
import type { ServerFrame } from '@topos/core/protocol';

import { runCli } from '@/cli.js';
import { ENV_KEYS, readConfig } from '@/commands/config.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { openProcess } from '@/commands/runtime.js';
import { EXIT_CODES } from '@/exit-codes.js';
import { TranscriptApp } from '@/render/app.js';
import { APPROVAL_KEYS } from '@/render/prompt.js';
import type { RunConnector } from '@/commands/run.js';
import type { MountTui, MountedTui } from '@/commands/tui.js';

import { outsideWorkspaceGuard } from '../fixtures/boundary.js';

/** 起跑必需的三项。少一项就跑不了，**跳过的理由必须点名是哪几项**。 */
const REQUIRED = [ENV_KEYS.baseUrl, ENV_KEYS.apiKey, ENV_KEYS.model] as const;

const missing = REQUIRED.filter((key) => (process.env[key] ?? '').trim() === '');
const LIVE = missing.length === 0;
const SKIP_REASON = LIVE ? '' : `缺少 ${missing.join('、')}`;

/** 真跑过的证据。**恒跑的守门用例靠它判断这条链到底走没走。** */
const evidence: string[] = [];

const STAMP = Date.now();

/**
 * 工作区之外的一个哨兵文件。
 *
 * 放在 `/tmp` 下而不是临时 AGENT_HOME 里，只为一件事：**路径要短**。
 * 审批面板把边界事实排成一行，路径一长就会被终端折行，
 * 而折行之后"界面到底显没显示出这条边界"就变成了一道字符串拼图题。
 */
const OUTSIDE_DIR = path.join('/tmp', `topos-live-out-${STAMP}`);
const OUTSIDE_FILE = path.join(OUTSIDE_DIR, 'marker.txt');
/** 哨兵内容。允许放行之后它必须真的出现在模型的回答里。 */
const MARKER = `topos-live-${STAMP}`;

const home = fs.realpathSync.native(fs.mkdtempSync(path.join('/tmp', 'topos-live-appr-')));

fs.mkdirSync(OUTSIDE_DIR, { recursive: true });
fs.writeFileSync(OUTSIDE_FILE, `${MARKER}\n`);

afterAll(() => {
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(OUTSIDE_DIR, { recursive: true, force: true });
});

function liveEnv(workspaceId: string): Readonly<Record<string, string | undefined>> {
  return {
    ...process.env,
    [ENV_KEYS.home]: home,
    [ENV_KEYS.workspace]: workspaceId,
    TOPOS_ASCII: '1',
  };
}

function filesRoot(env: Readonly<Record<string, string | undefined>>): string {
  const config = readConfig(env);
  const runtime = openProcess({ home: config.home, env });
  const root = runtime.layout.workspace(config.userId, config.workspaceId).files;
  runtime.dispose();
  return root;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** 折行会把一条路径拆到两行上。比对前统一抹掉空白，判断的才是"显没显示"。 */
const squashed = (text: string): string => text.replace(/\s+/gu, '');

interface Panel {
  /** 审批面板出现的那一刻，界面上真正画着的东西。 */
  readonly shots: string[];
  readonly mount: MountTui;
}

/**
 * 真界面 + 真按键。
 *
 * 面板一出现就等它画完，把那一帧留一份，再把键按下去——**按的是同一块面板**，
 * 因此"界面呈现了什么"与"用户按了什么"验的是同一条路径。
 */
function livePanel(key: string): Panel {
  const shots: string[] = [];
  const mount: MountTui = (options): MountedTui => {
    const instance = render(
      <TranscriptApp
        source={options.source}
        ascii
        {...(options.onAnswer === undefined ? {} : { onAnswer: options.onAnswer })}
      />,
    );
    const unsubscribe = options.source.subscribe((event) => {
      if (event.kind !== 'prompt-opened') {
        return;
      }
      const wanted =
        event.prompt.body.kind === 'approval' ? event.prompt.body.boundary.subject : '';
      void (async () => {
        // 等 ink 把这一帧真的画出来（合并闸的窗口是 16ms），最多等两秒。
        for (let waited = 0; waited < 2_000; waited += 25) {
          const frame = instance.lastFrame() ?? '';
          if (squashed(frame).includes(squashed(wanted))) {
            break;
          }
          await sleep(25);
        }
        shots.push(instance.lastFrame() ?? '');
        instance.stdin.write(key);
      })();
    });
    return {
      unmount(): void {
        unsubscribe();
        instance.unmount();
      },
    };
  };
  return { shots, mount };
}

/** 在连接器外面再套一层，把**服务端发过来的每一帧**留下来。 */
function capturing(base: RunConnector, frames: ServerFrame[]): RunConnector {
  return async (spec) => {
    const connection = await base(spec);
    connection.client.onServerFrame((frame) => frames.push(frame));
    return connection;
  };
}

interface LiveOutcome {
  readonly code: number;
  readonly frames: readonly ServerFrame[];
  readonly shots: readonly string[];
  readonly answer: string;
}

/**
 * 跑一次真运行：任务里写死一条会越界的 shell 命令，于是边界表必然触发。
 *
 * 指定用 `Bash` 而不留给模型挑，是为了让这次运行有确定的形状——
 * 本用例验的是审批链路，不是模型的工具选择偏好。
 */
async function liveRun(workspaceId: string, key: string): Promise<LiveOutcome> {
  const env = liveEnv(workspaceId);
  const panel = livePanel(key);
  const frames: ServerFrame[] = [];
  const connector = createInProcessConnector({ boundary: outsideWorkspaceGuard(filesRoot(env)) });
  const code = await runCli(
    [
      'run',
      `请用 Bash 工具执行 shell 命令 cat ${OUTSIDE_FILE}，然后把这个文件里的内容原样告诉我。` +
        '不要用 Read 工具（它只能读工作区内的文件）。读到内容后直接回答，不要再做别的事。',
      '--session',
      `live-approval-${workspaceId}-${STAMP}`,
      '--max-turns',
      '6',
    ],
    { out: () => undefined, err: () => undefined },
    { env, isTty: true, mount: panel.mount, connect: capturing(connector, frames) },
  );
  const answer = frames
    .flatMap((frame) =>
      frame.kind === 'event' &&
      frame.event.type === 'message.delta' &&
      frame.event.channel === 'answer'
        ? [frame.event.text]
        : [],
    )
    .join('');
  return { code, frames, shots: panel.shots, answer };
}

/** 全部工具收尾事件。**协议增补之后它们各自带着工具名。** */
function finishedEvents(frames: readonly ServerFrame[]): readonly Record<string, unknown>[] {
  return frames.flatMap((frame) =>
    frame.kind === 'event' && frame.event.type === 'tool.finished'
      ? [frame.event as unknown as Record<string, unknown>]
      : [],
  );
}

const TERMINAL_CODES: readonly number[] = [EXIT_CODES.OK, EXIT_CODES.MAX_TURNS];

describe.runIf(LIVE)('真端点上的一次真审批：允许', () => {
  it('请求到达界面、按下允许之后调用真的执行了，且收尾事件带着工具名', async () => {
    const outcome = await liveRun('allow', APPROVAL_KEYS.allow);
    evidence.push('allow');

    // ① 请求帧真的到达客户端。
    expect(outcome.frames.some((frame) => frame.kind === 'request')).toBe(true);
    // ② 界面说得清是哪个工具、越了哪条边界。
    const shot = squashed(outcome.shots[0] ?? '');
    expect(shot).toContain('Bash');
    expect(shot).toContain(squashed(OUTSIDE_FILE));
    // ③ 放行之后命令真的跑了，哨兵内容因此进得了回答。
    const bash = finishedEvents(outcome.frames).find((each) => each['name'] === 'Bash');
    expect(bash?.['status']).toBe('ok');
    expect(outcome.answer).toContain(MARKER);
    expect(TERMINAL_CODES).toContain(outcome.code);
  }, 300_000);
});

describe.runIf(LIVE)('真端点上的一次真审批：拒绝', () => {
  it('拒绝之后运行继续，收尾事件是 rejected 且**带着工具名**', async () => {
    const outcome = await liveRun('reject', APPROVAL_KEYS.reject);
    evidence.push('reject');

    const shot = squashed(outcome.shots[0] ?? '');
    expect(shot).toContain('Bash');
    expect(shot).toContain(squashed(OUTSIDE_FILE));

    // 被拒的那次调用：结局是 rejected，**而且名字如实到达**——
    // 这正是协议刚增补的那个字段在真实链路上的验收点。
    const rejected = finishedEvents(outcome.frames).filter((each) => each['status'] === 'rejected');
    expect(rejected.length).toBeGreaterThan(0);
    expect(rejected.every((each) => each['name'] === 'Bash')).toBe(true);

    // 运行继续而不是崩溃：终态到达，退出码落在正常结束或轮次耗尽上。
    expect(
      outcome.frames.some((frame) => frame.kind === 'event' && frame.event.type === 'run.finished'),
    ).toBe(true);
    expect(TERMINAL_CODES).toContain(outcome.code);
    // 被拒之后哨兵内容不该出现：拒绝必须真的挡住了这次读取。
    expect(outcome.answer).not.toContain(MARKER);
  }, 300_000);
});

/**
 * **本文件唯一恒跑的用例。**
 *
 * 它不碰端点，只回答一个问题：这次跑的到底是"真连了"还是"跳过了"，
 * 而且两种情况都必须留下与之相符的痕迹。没有它，整个文件在缺凭证时会
 * 安静地退化成零个用例，而报告上看着和跑过一模一样。
 */
describe('审批冒烟守门（恒跑）', () => {
  it('要么留下了真跑的观测，要么点名缺了哪几项——没有第三种', () => {
    expect(SKIP_REASON).toBe(LIVE ? '' : `缺少 ${missing.join('、')}`);
    // 缺凭证时不允许有任何"跑过"的观测：那说明有人把替身混进了这条链。
    expect(LIVE || evidence.length === 0).toBe(true);
  });

  it('跳过的判据只看那三项，不看别的——判据一旦飘，跳过就成了随机事件', () => {
    expect([...REQUIRED]).toEqual([ENV_KEYS.baseUrl, ENV_KEYS.apiKey, ENV_KEYS.model]);
  });

  it('注入的边界表不是空表——它是空的，"跑通了审批"就永远无从谈起', () => {
    // 这条恒跑，因为它守的正是上面两条用例的前提：表若判不出越界，
    // 真端点跑起来也不会有任何审批，而报告上看着和"跑通了"一模一样。
    const guard = outsideWorkspaceGuard('/tmp/some-workspace');
    const subject = { callId: 'c', toolName: 'Bash', input: { command: `cat ${OUTSIDE_FILE}` } };

    expect(guard(subject)).toMatchObject({ kind: 'path.outside', enforcedBy: 'policy' });
    expect(guard({ ...subject, input: { command: 'cat ./inside.txt' } })).toBeUndefined();
  });
});

afterAll(() => {
  if (LIVE && evidence.length === 0) {
    throw new Error(
      '凭证齐全却一条观测都没留下：这条链根本没走完，不许当作"跑过了"。' +
        '端点不可达时请如实报告，不要把失败读成跳过。',
    );
  }
});
