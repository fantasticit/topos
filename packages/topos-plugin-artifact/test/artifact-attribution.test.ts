/**
 * 产物的**归属**：一次运行的收录器只认领自己那次运行的轮次终止。
 *
 * 实测撞到的形态：「任务 a 发起了多个子代理，这时候我发起了新的任务 b，
 * 任务 b 里显示了任务 a 子代理的产物。」
 *
 * 根因不在 `artifact/collect.ts`（那份扫描器只认一个目录，它压根不知道有"运行"
 * 这回事），而在**接线**：收录器注册在**进程级**事件总线上，却不看载荷是谁的轮次。
 * 于是同一进程里每一次在飞的运行，都会对**任何**一次运行的轮次终止做一次全目录扫描。
 * 拦截器是 `await next()` 之后才扫，链条按注册顺序展开——**最后起跑的那次运行排在
 * 最深处，因此它先扫，先扫的把内容领走**（后面的被摘要去重挡掉）。这正好解释了
 * 方向：后开的任务 b 把先开的任务 a（及其子代理）的产物全领走了。
 *
 * 修之前跑出来的证据很尖锐：串到旁观方转录里的那条事件，`origin.runId` 写的是
 * **产出方**——归属一直是对的，错的是**谁把它宣告出去**。
 *
 * 同一条纪律在 `attachWorkInjection` 与 `attachMemoryInjection` 上已经各写过一遍
 * （两处都有 `payload.runId !== run.runId` 的守卫），轮次终止这一处是漏的。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_OUTPUT_DIRNAME } from '@/artifact';

import { wiring } from './support/wiring';
import {
  beginRun,
  createAgent,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
  type ProcessContext,
  type RunContext,
  type SessionContext,
  type WorkspaceContext,
} from '@core/composition/index';
import { AGENT_TURN_STOPPING, type TurnStoppingPayload } from '@core/loop/index';
import type { ModelTransport, TransportRequest } from '@core/model/types';
import type { AgentEvent } from '@core/protocol/events';

import { artifactFrameOf, type ArtifactView } from '@/artifact/view';

import { textStep, toolStep, userInput } from './support/loop';
import type { ScriptedAttempt } from './support/model';
import { fakeRunner, fakeSandbox } from './support/agent-fixture';
import { dropHome, makeHome } from './support/composition';

/** 一个可以被显式打开的闸门。**制造交错靠编排事件顺序，不靠墙钟。** */
function gate(): { readonly wait: Promise<void>; open: () => void } {
  let open = (): void => undefined;
  const wait = new Promise<void>((resolve) => {
    open = () => resolve();
  });
  return { wait, open };
}

interface Script {
  /** 出现在用户消息里的记号：一个进程只有一个端点，靠它把两条运行的请求分开。 */
  readonly mark: string;
  readonly attempts: readonly ScriptedAttempt[];
  /** 第 `index` 次调用**开始之前**要等的东西。 */
  readonly before?: (index: number) => Promise<void>;
}

/** 按用户消息里的记号分流的传输层。两次运行共用一个进程，因此也共用一个端点。 */
function routedTransport(scripts: readonly Script[]): ModelTransport {
  const cursors = new Map<string, number>();
  return {
    id: 'routed',
    async *stream(request: TransportRequest) {
      const wire = JSON.stringify(request.messages);
      const script = scripts.find((candidate) => wire.includes(candidate.mark));
      if (script === undefined) {
        throw new Error('没有脚本认领这次请求');
      }
      const index = cursors.get(script.mark) ?? 0;
      cursors.set(script.mark, index + 1);
      await script.before?.(index);
      const attempt = script.attempts[Math.min(index, script.attempts.length - 1)] ?? {};
      for (const chunk of attempt.chunks ?? []) {
        yield chunk;
      }
    },
  };
}

function publishedIn(events: readonly AgentEvent[]): readonly { artifact: ArtifactView }[] {
  return events.flatMap((event) => {
    const frame = artifactFrameOf(event);
    return frame?.kind === 'published' ? [{ artifact: frame.artifact }] : [];
  });
}

const PRODUCER_MARK = 'MARK-PRODUCER';
const BYSTANDER_MARK = 'MARK-BYSTANDER';

const BASE_CONFIG = {
  modelName: 'topos-test-model',
  deploymentMode: 'workspace-write' as const,
  requiredEnforcement: 'full' as const,
  retry: { baseDelayMs: 0, sleep: async (): Promise<void> => undefined },
  // 交付面这一份装配：不给就没有收录器，本文件测的那条归属问题根本不会发生。
  ...wiring(),
};

/** 产出方的脚本：先写一份交付物，再卡在第二次调用上。 */
function producerScript(atSecondCall: () => Promise<void>): Script {
  return {
    mark: PRODUCER_MARK,
    attempts: [
      toolStep([
        {
          callId: 'c1',
          name: 'Write',
          input: {
            path: `${DEFAULT_OUTPUT_DIRNAME}/deliverable.md`,
            contents: '产出方写的交付物',
          },
        },
      ]),
      textStep('写完了。'),
    ],
    before: async (index) => {
      if (index === 1) {
        await atSecondCall();
      }
    },
  };
}

let home: string | undefined;
let runtime: ProcessContext | undefined;
let workspace: WorkspaceContext | undefined;
const openSessions: SessionContext[] = [];
const openRuns: RunContext[] = [];

afterEach(async () => {
  for (const run of openRuns.splice(0)) {
    run.dispose();
  }
  for (const session of openSessions.splice(0)) {
    session.dispose();
  }
  workspace?.dispose();
  runtime?.dispose();
  if (home !== undefined) {
    await dropHome(home);
  }
  workspace = undefined;
  runtime = undefined;
  home = undefined;
});

/** 起一条会话 + 一次运行，登记好等 `afterEach` 收。 */
function openRun(sessionId: string, runId: string): RunContext {
  const session = openSessionContext(workspace as WorkspaceContext, { sessionId });
  openSessions.push(session);
  const run = beginRun(session, { runId });
  openRuns.push(run);
  return run;
}

describe('并发运行的产物归属', () => {
  it('另一次运行的轮次终止不会把产物串进旁观运行的转录', async () => {
    const producerHold = gate();
    const bystanderHold = gate();
    const producerAtSecondCall = gate();
    const bystanderAtFirstCall = gate();

    home = await makeHome('artifact-attribution');
    runtime = createProcessContext({
      home,
      sandbox: fakeSandbox(),
      runner: fakeRunner(),
      searchRunner: fakeRunner(),
      transport: routedTransport([
        // 卡在第二次调用上：文件已落盘、收录器已挂上、轮次还没终止。
        producerScript(async () => {
          producerAtSecondCall.open();
          await producerHold.wait;
        }),
        {
          mark: BYSTANDER_MARK,
          attempts: [textStep('我什么都没产出。')],
          before: async (index) => {
            if (index === 0) {
              bystanderAtFirstCall.open();
              await bystanderHold.wait;
            }
          },
        },
      ]),
    });
    workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });

    const producerRun = openRun('s-producer', 'r-producer');
    const bystanderRun = openRun('s-bystander', 'r-bystander');
    const producerEvents: AgentEvent[] = [];
    const bystanderEvents: AgentEvent[] = [];

    const producerDone = createAgent(producerRun, {
      ...BASE_CONFIG,
      events: (event) => producerEvents.push(event),
    }).start({ input: userInput(`${PRODUCER_MARK} 把结论写进输出目录`) });
    await producerAtSecondCall.wait;

    // **旁观方后起跑**，于是它的收录器排在链条更深处——先扫的正是它。
    const bystanderDone = createAgent(bystanderRun, {
      ...BASE_CONFIG,
      events: (event) => bystanderEvents.push(event),
    }).start({ input: userInput(`${BYSTANDER_MARK} 随便聊两句`) });
    await bystanderAtFirstCall.wait;

    // 产出方的轮次在旁观方仍然挂着的时候终止。
    producerHold.open();
    await producerDone;
    bystanderHold.open();
    await bystanderDone;

    expect(publishedIn(bystanderEvents)).toEqual([]);
    // 反面同样要钉住：不能靠"谁都不宣告"把上一条蒙混过去。
    expect(publishedIn(producerEvents).map((event) => event.artifact.name)).toEqual([
      'deliverable.md',
    ]);
  });

  it('不认领也要把链条往下传：先起跑的旁观运行不能挡住后起跑那次自己的收录', async () => {
    const bystanderHold = gate();
    const bystanderAtFirstCall = gate();

    home = await makeHome('artifact-attribution-chain');
    runtime = createProcessContext({
      home,
      sandbox: fakeSandbox(),
      runner: fakeRunner(),
      searchRunner: fakeRunner(),
      transport: routedTransport([
        producerScript(async () => undefined),
        {
          mark: BYSTANDER_MARK,
          attempts: [textStep('我什么都没产出。')],
          before: async (index) => {
            if (index === 0) {
              bystanderAtFirstCall.open();
              await bystanderHold.wait;
            }
          },
        },
      ]),
    });
    workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });

    const bystanderRun = openRun('s-bystander', 'r-bystander');
    const producerRun = openRun('s-producer', 'r-producer');
    const bystanderEvents: AgentEvent[] = [];
    const producerEvents: AgentEvent[] = [];

    // **这次旁观方先起跑**：它的收录器排在链条更浅处，产出方那份在它下游。
    // 守卫若只是 `return` 而不 `return next()`，下游那份就永远轮不到——
    // 于是产出方永远收不到自己的产物，而这与"串到别人那里"是同一件事的另一半。
    const bystanderDone = createAgent(bystanderRun, {
      ...BASE_CONFIG,
      events: (event) => bystanderEvents.push(event),
    }).start({ input: userInput(`${BYSTANDER_MARK} 随便聊两句`) });
    await bystanderAtFirstCall.wait;

    await createAgent(producerRun, {
      ...BASE_CONFIG,
      events: (event) => producerEvents.push(event),
    }).start({ input: userInput(`${PRODUCER_MARK} 把结论写进输出目录`) });

    expect(publishedIn(producerEvents).map((event) => event.artifact.name)).toEqual([
      'deliverable.md',
    ]);
    expect(publishedIn(bystanderEvents)).toEqual([]);

    bystanderHold.open();
    await bystanderDone;
  });

  it('判据是运行不是会话：同一会话里别人那次运行的轮次终止照样不认领', async () => {
    const producerHold = gate();
    const producerAtSecondCall = gate();

    home = await makeHome('artifact-attribution-run');
    runtime = createProcessContext({
      home,
      sandbox: fakeSandbox(),
      runner: fakeRunner(),
      searchRunner: fakeRunner(),
      transport: routedTransport([
        producerScript(async () => {
          producerAtSecondCall.open();
          await producerHold.wait;
        }),
      ]),
    });
    workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });

    const producerRun = openRun('s-producer', 'r-producer');
    const producerEvents: AgentEvent[] = [];
    const producerDone = createAgent(producerRun, {
      ...BASE_CONFIG,
      events: (event) => producerEvents.push(event),
    }).start({ input: userInput(`${PRODUCER_MARK} 把结论写进输出目录`) });
    await producerAtSecondCall.wait;

    /*
     * 直接在总线上派发**同一会话、另一次运行**的轮次终止。
     *
     * 真实拓扑里会话与运行总是一起不同（子代理两者都换），因此只有这样才问得出
     * 「守卫看的到底是哪一个」——两次并发运行共用一条会话日志是跑不起来的形态。
     */
    const foreign: TurnStoppingPayload = {
      runId: 'r-somebody-else',
      sessionId: producerRun.session.sessionId,
      turnIndex: 0,
      steps: 1,
      outcome: 'completed',
    };
    await runtime.registry.events.run(AGENT_TURN_STOPPING, foreign, async () => undefined);

    expect(publishedIn(producerEvents)).toEqual([]);

    producerHold.open();
    await producerDone;

    // 轮到自己那次轮次终止时才收录——不能靠"永远不收"把上一条蒙混过去。
    expect(publishedIn(producerEvents).map((event) => event.artifact.name)).toEqual([
      'deliverable.md',
    ]);
  });
});
