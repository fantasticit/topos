/**
 * 应答通道（tasks 4.1 / 4.3 / 4.4，design D4，spec「无应答通道时审批为不可用」）。
 *
 * 这里是**审批四态里三态的验证场所**：命令行是唯一天然具备应答通道的宿主。
 * 因此断言全部落在**真的回到服务端的那个应答帧**上，而不是落在界面上画了什么——
 * 界面画错了只是难看，应答帧错了是运行拿到了错误的裁决。
 *
 * 帧走的是同进程传输，因而**仍然经过完整编解码**：一个只在直传下成立的应答
 * （比如 `undefined` 字段没被 JSON 抹掉）在这里会露馅。
 */
import { describe, expect, it } from 'vitest';
import {
  PROTOCOL_MAJOR_VERSION,
  PROTOCOL_MINOR_VERSION,
  createServerJournal,
  unknownAgentRequest,
} from '@topos/core/protocol';
import type { AgentRequest, ClientFrame, ReplyPayload, ServerJournal } from '@topos/core/protocol';

import { driveRun } from '@/commands/drive.js';
import { createInProcessTransportPair } from '@/transport/inproc.js';
import type { TransportPair } from '@/transport/types.js';
import type { PromptAnswer, PromptView, ViewEvent } from '@/render/types.js';

const RUN_ID = 'run-1';
const FIXED_TS = 1_700_000_000_000;

const VIOLATION = {
  kind: 'path.outside',
  path: '/etc/hosts',
  workspaceRoot: '/ws',
  access: 'write',
} as const;

const PERMISSION: AgentRequest = { type: 'permission', violation: VIOLATION, toolName: 'Bash' };

const OK_FINISH = {
  type: 'run.finished',
  status: 'ok',
  usage: {
    inputTokens: 1,
    outputTokens: 2,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    turns: 1,
    wallMs: 3,
  },
} as const;

interface Harness {
  readonly pair: TransportPair;
  readonly journal: ServerJournal;
  readonly replies: ReplyPayload[];
  readonly events: ViewEvent[];
}

function harness(): Harness {
  const pair = createInProcessTransportPair();
  const journal = createServerJournal({ runId: RUN_ID, now: () => FIXED_TS });
  const replies: ReplyPayload[] = [];
  pair.server.onClientFrame((frame: ClientFrame) => {
    if (frame.kind === 'reply') {
      replies.push(frame.payload);
    }
  });
  return { pair, journal, replies, events: [] };
}

/**
 * 跑一次"发一个请求、等应答落定、再收尾"的完整往返。
 *
 * 服务端**等到应答真的回来了才收尾**——这正是真实运行的形态（运行阻塞在请求上）。
 * 若驱动侧漏发应答，这里会超时而不是悄悄通过。
 */
async function roundTrip(
  h: Harness,
  request: AgentRequest,
  onPrompt?: (prompt: PromptView) => Promise<PromptAnswer>,
): Promise<ReplyPayload | undefined> {
  h.pair.server.onClientFrame((frame) => {
    if (frame.kind === 'reply') {
      h.pair.server.send(h.journal.event(OK_FINISH));
    }
  });
  const report = driveRun({
    transport: h.pair.client,
    runId: RUN_ID,
    now: () => FIXED_TS,
    onEvent: (event) => h.events.push(event),
    ...(onPrompt === undefined ? {} : { onPrompt }),
  });
  h.pair.server.send(h.journal.request('req-1', request));
  await report;
  return h.replies[0];
}

describe('交互模式：审批的三种结局各自正确回传（tasks 4.1）', () => {
  const answer = (choice: 'allow' | 'reject' | 'cancel') => async (): Promise<PromptAnswer> => ({
    kind: 'approval',
    choice,
  });

  it('允许回传 allowed-once', async () => {
    const h = harness();

    expect(await roundTrip(h, PERMISSION, answer('allow'))).toEqual({
      type: 'permission',
      decision: 'allowed-once',
    });
  });

  it('拒绝回传 rejected', async () => {
    const h = harness();

    expect(await roundTrip(h, PERMISSION, answer('reject'))).toEqual({
      type: 'permission',
      decision: 'rejected',
    });
  });

  it('取消回传 cancelled——它与拒绝是两回事，不能合并', async () => {
    const h = harness();

    expect(await roundTrip(h, PERMISSION, answer('cancel'))).toEqual({
      type: 'permission',
      decision: 'cancelled',
    });
  });

  it('应答落定后界面收到结局，且请求离开活跃面板', async () => {
    const h = harness();
    await roundTrip(h, PERMISSION, answer('allow'));

    expect(h.events.filter((event) => event.kind === 'prompt-closed')).toEqual([
      { kind: 'prompt-closed', id: 'req-1', outcome: 'allowed', detail: undefined },
    ]);
  });

  it('问的过程本身炸了：按取消收场，绝不按允许', async () => {
    const h = harness();
    const boom = async (): Promise<PromptAnswer> => {
      throw new Error('界面在应答前被卸载了');
    };

    expect(await roundTrip(h, PERMISSION, boom)).toEqual({
      type: 'permission',
      decision: 'cancelled',
    });
  });
});

describe('非交互模式：结局必须是「不可用」而不是「拒绝」（tasks 4.3）', () => {
  it('没有应答通道时，审批结局是 unavailable', async () => {
    const h = harness();

    expect(await roundTrip(h, PERMISSION)).toEqual({
      type: 'permission',
      decision: 'unavailable',
    });
  });

  it('「不可用」与「拒绝」在应答帧上就是两个不同的值', async () => {
    const noChannel = harness();
    const rejected = harness();

    const withoutChannel = await roundTrip(noChannel, PERMISSION);
    const withRejection = await roundTrip(rejected, PERMISSION, async () => ({
      kind: 'approval',
      choice: 'reject',
    }));

    expect(withoutChannel).not.toEqual(withRejection);
  });

  it('报告里的应答结局同样区分两者，供命令层据以措辞', async () => {
    const h = harness();
    h.pair.server.onClientFrame((frame) => {
      if (frame.kind === 'reply') {
        h.pair.server.send(h.journal.event(OK_FINISH));
      }
    });
    const report = driveRun({ transport: h.pair.client, runId: RUN_ID, now: () => FIXED_TS });
    h.pair.server.send(h.journal.request('req-1', PERMISSION));

    expect((await report).prompts).toEqual(['unavailable']);
  });

  it('提问在无通道时同样是 unavailable，而不是"答了个空"', async () => {
    const h = harness();

    expect(await roundTrip(h, { type: 'input', prompt: '选哪个？' })).toEqual({
      type: 'input',
      outcome: 'unavailable',
    });
  });
});

describe('提问的多选与自由输入（tasks 4.4）', () => {
  it('多选把选中的选项标识回传', async () => {
    const h = harness();
    const request: AgentRequest = {
      type: 'input',
      prompt: '用哪个后端？',
      choices: [
        { id: 'bwrap', label: 'bwrap' },
        { id: 'landlock', label: 'Landlock' },
      ],
    };

    const reply = await roundTrip(h, request, async (prompt) => {
      const body = prompt.body;
      const choice = body.kind === 'input' ? body.choices[1] : undefined;
      return {
        kind: 'input',
        outcome: 'answered',
        value: choice?.label,
        choiceId: choice?.id,
      };
    });

    expect(reply).toEqual({
      type: 'input',
      outcome: 'answered',
      value: 'Landlock',
      choiceId: 'landlock',
    });
  });

  it('自由输入把正文原样回传，且经完整编解码后一字不差', async () => {
    const h = harness();
    const typed = '第一行\n第二行';

    const reply = await roundTrip(
      h,
      { type: 'input', prompt: '说点什么', multiline: true },
      async () => ({ kind: 'input', outcome: 'answered', value: typed, choiceId: undefined }),
    );

    expect(reply).toEqual({ type: 'input', outcome: 'answered', value: typed });
  });

  it('选项被呈现成结构化的选择题，界面不必解析自由文本', async () => {
    const h = harness();
    const seen: PromptView[] = [];
    await roundTrip(
      h,
      { type: 'input', prompt: '选一个', choices: [{ id: 'a', label: '甲' }] },
      async (prompt) => {
        seen.push(prompt);
        return { kind: 'input', outcome: 'cancelled', value: undefined, choiceId: undefined };
      },
    );

    /*
     * `multiple` 与 `allowCustom` 是**归一之后**的两位（`view/requests.ts` 把缺席
     * 压成 `false`）。整份相等而不是逐字段挑：多长一位而没人发现，正是这条用例要防的。
     */
    expect(seen[0]?.body).toEqual({
      kind: 'input',
      question: '选一个',
      choices: [{ id: 'a', label: '甲' }],
      multiline: false,
      multiple: false,
      allowCustom: false,
      defaultValue: undefined,
    });
  });
});

describe('本端不认识的请求', () => {
  it('立刻回一个「不可用」，而不是让运行永远卡着', async () => {
    const h = harness();

    expect(
      await roundTrip(
        h,
        unknownAgentRequest('plugin.custom', { type: 'plugin.custom', anything: 1 }),
      ),
    ).toEqual({
      type: 'input',
      outcome: 'unavailable',
    });
  });
});

describe('运行报告', () => {
  it('终态到达即收工，结局与错误码都留在报告里', async () => {
    const h = harness();
    const report = driveRun({ transport: h.pair.client, runId: RUN_ID, now: () => FIXED_TS });
    h.pair.server.send(
      h.journal.event({
        type: 'run.finished',
        status: 'error',
        usage: OK_FINISH.usage,
        error: { code: 'SANDBOX_UNAVAILABLE', message: '本主机上没有可用的沙箱后端' },
      }),
    );

    expect(await report).toMatchObject({ outcome: 'error', errorCode: 'SANDBOX_UNAVAILABLE' });
  });

  it('链路先断而终态没来：结局如实缺省，不冒充成功', async () => {
    const h = harness();
    const report = driveRun({ transport: h.pair.client, runId: RUN_ID, now: () => FIXED_TS });
    await h.pair.server.close();

    expect((await report).outcome).toBeUndefined();
  });

  it('原始帧出口拿到的是**帧**，`--json` 模式按行打印的就是它', async () => {
    const h = harness();
    const frames: unknown[] = [];
    const report = driveRun({
      transport: h.pair.client,
      runId: RUN_ID,
      now: () => FIXED_TS,
      onFrame: (frame) => frames.push(frame),
    });
    h.pair.server.send(h.journal.event(OK_FINISH));
    await report;

    // 版本字段取自 core 的常量而**不写死**：这条断言要守的是「本端发出去的帧
    // 长什么样」这个同一性（字段一个不多、一个不少），不是"次版本恰好等于 3"。
    // 写死的次版本会让 core 每加一条向后兼容的增补就红一次，而那次红灯什么都没测出来。
    expect(frames).toEqual([
      {
        v: PROTOCOL_MAJOR_VERSION,
        vMinor: PROTOCOL_MINOR_VERSION,
        runId: RUN_ID,
        seq: 1,
        ts: FIXED_TS,
        kind: 'event',
        event: OK_FINISH,
      },
    ]);
  });
});
