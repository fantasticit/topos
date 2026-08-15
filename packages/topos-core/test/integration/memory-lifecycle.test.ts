/**
 * tasks 6.4：分级记忆接在**真的能跑的一次运行**上。
 *
 * 这里不重测检索的排序、不重测存储的解析（`test/memory/` 已经测透），只测**接线**：
 * 写进去的东西真的会被检索出来、真的会进模型历史、压缩之后真的还在、
 * 四级作用域真的是同一份真相、跨工作区真的进不来。这五件事只有把组合根、
 * 工具面、循环、日志、压缩装在一起才成立，任何一层的替身都会让结论失效。
 *
 * 判据一律取**投影出来的文本与日志事件**，不取 store 的返回值：
 * store 说它有，与模型看得见，是两件事，而本文件测的正是后者。
 *
 * ## 本文件当前是红的，两条都是实现缺陷，不是用例写错
 *
 *  1. `composition/memory.ts` 把 `DocStore` 的根开在 `workspace.scope.root`
 *     （即 `<ws>/files`，沙箱根），却拿 `<ws>/memory` 与 `<home>/users/<uid>/memory`
 *     当键去读写——两者都落在那个根之外，于是 `user` / `workspace` 两级的每一次读写
 *     都以 `INVALID_DOC_KEY` 失败。长期记忆整块不通，且注入那条路上四级是一起 `list` 的，
 *     `user` 级一抛，**连带 `session` / `run` 两级也注入不成**。
 *     进程层本来就备好了开在 `AGENT_HOME` 上的那一份：`runtime.docs`。
 *  2. `attachMemoryInjection` 的查询只从日志里找最近一条 `user.message`，而 `pre-step`
 *     拦截点跑在 `log.append(inputs)` **之前**（`loop/turn.ts`）——本轮用户刚说的话
 *     那时还没落盘。于是检索恒用上一轮的查询，一个全新会话的第一轮**一条都注入不了**。
 *     本轮的话就在 `payload.claim.inputs` 里，而那个参数被 `void payload` 丢掉了；
 *     该改的是「先取 claim，取不到再回落日志」，不是二选一。
 */
import fs from 'node:fs';

import { afterEach, describe, expect, it } from 'vitest';

import {
  beginRun,
  createAgent,
  openSessionContext,
  openWorkspaceContext,
  type Agent,
  type AgentConfig,
  type RunContext,
} from '@/composition/index';
import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@/model/types';
import { deriveMessages } from '@/session/derive';
import type { MemoryInjectedEvent, MemoryScope, SessionEvent, SessionId } from '@/session/types';
import type { StoredRecord } from '@/store/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { userInput } from '../loop/support';

let fixture: AgentFixture | undefined;
/** 夹具之外自己开的作用域（第二个工作区、重开的会话），倒序拆。 */
let extra: (() => void)[] = [];

afterEach(async () => {
  for (const dispose of [...extra].reverse()) {
    dispose();
  }
  extra = [];
  await fixture?.cleanup();
  fixture = undefined;
});

const USAGE = { inputTokens: 10, outputTokens: 4, cacheReadTokens: 0, cacheWriteTokens: 0 };

/**
 * 一个只会说一句话的端点，同时把每次请求的正文留下来。
 *
 * 留正文是为了对照：注入的判据是投影，而**投影与真的发出去的那份必须一致**，
 * 两者只对上一个的话，说明中间还有第二条拼装历史的路。
 */
function recordingTransport(): ModelTransport & { readonly texts: string[] } {
  const texts: string[] = [];
  return {
    id: 'recording',
    texts,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      texts.push(
        request.messages
          .flatMap((message) => message.content)
          .map((block) => (block.kind === 'text' ? block.text : ''))
          .join('\n'),
      );
      yield { type: 'message_start', messageId: 'm-1' };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/**
 * 查询与四条记忆。查询与每条记忆共享「部署 / 署脚 / 脚本」这几个二元词元——
 * 检索是 BM25，用例必须自己保证查得到，否则测的就是分词而不是接线。
 */
const QUERY = '部署脚本这次怎么跑';
const WORKSPACE_TEXT = '部署脚本必须先跑数据库迁移再重启服务';
const SESSION_TEXT = '部署脚本这次只在预发环境上跑，不碰生产';
const USER_TEXT = '部署脚本的输出一律用中文，这是我的长期偏好';
const OTHER_WORKSPACE_TEXT = '部署脚本在工作区甲要带上 legacy 开关';

/** 装 agent 用的公共配置。夹具之外自己开的运行也得用同一份，否则比的就不是同一件事。 */
function agentConfig(overrides: Partial<AgentConfig> = {}): AgentConfig {
  return {
    modelName: 'topos-test-model',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    retry: { baseDelayMs: 0, sleep: async (): Promise<void> => {} },
    transport: recordingTransport(),
    systemPrompt: false,
    memory: {},
    ...overrides,
  };
}

/** 经**模型工具面**写一条记忆。这是运行时里唯一会往记忆写字节的入口。 */
async function writeMemory(agent: Agent, input: Record<string, unknown>): Promise<void> {
  const tool = agent.tools.find((one) => one.name === 'memory_write');
  expect(tool).toBeDefined();
  const result = await tool?.execute(input, agent.toolContext);
  expect(result?.ok).toBe(true);
}

function injectedOf(
  events: readonly SessionEvent[],
  scope?: MemoryScope,
): readonly MemoryInjectedEvent[] {
  return events.filter(
    (event): event is MemoryInjectedEvent =>
      event.type === 'memory.injected' && (scope === undefined || event.scope === scope),
  );
}

/**
 * 从日志投影出模型历史，取其中**出身为记忆注入**的那几条消息的正文。
 *
 * 按 `origin.sourceType` 筛而不是按正文找：出身是结构化字段，正是为这种用途留的；
 * 且压缩顶掉的那一段在这里天然消失——「压缩之后还在不在」因此就是这个函数的返回值。
 */
function projectedMemoryText(
  sessionId: SessionId,
  records: readonly StoredRecord<SessionEvent>[],
): string {
  return deriveMessages(sessionId, records)
    .messages.filter((message) => message.origin.sourceType === 'memory.injected')
    .flatMap((message) => message.content)
    .map((block) => (block.kind === 'text' ? block.text : ''))
    .join('\n');
}

/** 夹具那一份会话的记忆投影。 */
async function projectedOf(target: AgentFixture): Promise<string> {
  return projectedMemoryText(target.session.sessionId, await target.session.log.records());
}

describe('集成：写入 → 检索 → 注入 一条链', () => {
  it('经 memory_write 写下的工作区级记忆，逐字出现在投影出来的模型历史里', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const transport = recordingTransport();
    const agent = fixture.agent(agentConfig({ transport }));

    // 不给 scope 即工作区级（长期有效、有边界），这是工具面的缺省。
    await writeMemory(agent, { text: WORKSPACE_TEXT });
    await agent.start({ input: userInput(QUERY) });

    const injected = injectedOf(await fixture.records());
    // 作用域是结构化字段，据它分流不必解析正文。
    expect(injected.map((event) => event.scope)).toContain('workspace');
    // 判据是**投影出来的文本**：store 说它有，与模型看得见，是两件事。
    expect(await projectedOf(fixture)).toContain(WORKSPACE_TEXT);
    // 投影与真的发出去的那份必须一致——对不上就说明还有第二条拼装历史的路。
    expect(transport.texts.join('\n')).toContain(WORKSPACE_TEXT);
  });

  it('不给 memory 配置即整块不装：既没有工具面，也没有注入', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const agent = fixture.agent(agentConfig({ memory: undefined }));

    await agent.start({ input: userInput(QUERY) });

    expect(agent.tools.map((tool) => tool.name)).not.toContain('memory_write');
    expect(injectedOf(await fixture.records())).toHaveLength(0);
  });
});

describe('集成：记忆跨压缩存活', () => {
  it('压缩把上一条注入遮蔽之后，下一步重新注入，投影里仍然逐字可见', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const transport = recordingTransport();
    // 走**装配好的自动压缩**那条路，而不是手工调一次 `compactSession`：
    // 手工那条路绕开了组合根，压缩与注入的先后就不再是生产里的先后。
    const agent = fixture.agent(
      agentConfig({
        transport,
        context: { mode: 'auto', limitTokens: 200, lifecycleId: 'life-1', keepRecentEvents: 2 },
      }),
    );
    await writeMemory(agent, { text: WORKSPACE_TEXT });

    await agent.start({ input: userInput(QUERY.repeat(60)) });
    await agent.start({ input: userInput(QUERY) });

    const events = await fixture.records();
    expect(events.map((event) => event.type)).toContain('compaction.summary');
    // **重新**注入：被摘要顶掉之后模型确实看不见了，此时不重发等于记忆凭空消失。
    expect(injectedOf(events).filter((one) => one.text.includes(WORKSPACE_TEXT))).toHaveLength(2);
    // 而且重发的那条落在压缩边界之后——否则它根本投影不出来。
    expect(await projectedOf(fixture)).toContain(WORKSPACE_TEXT);
    expect(transport.texts.at(-1) ?? '').toContain(WORKSPACE_TEXT);
  });
});

describe('集成：幂等的判据是日志，不是进程内状态', () => {
  it('同一份记忆连着两步：第二步一个事件都不写', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const agent = fixture.agent(agentConfig());
    await writeMemory(agent, { text: WORKSPACE_TEXT });

    await agent.start({ input: userInput(QUERY) });
    await agent.start({ input: userInput(QUERY) });

    expect(injectedOf(await fixture.records())).toHaveLength(1);
  });

  it('换一份全新的存储与日志对象重来，结论不变——判据来自共享的那条日志', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const first = fixture.agent(agentConfig());
    await writeMemory(first, { text: WORKSPACE_TEXT });
    await first.start({ input: userInput(QUERY) });

    // 同一个会话标识**重新打开**：新的 `SessionContext`、新的 `SessionLog` 对象、
    // 因而也是新的一份记忆存储（按会话对象缓存）。进程内状态在这里全部归零，
    // 唯一还连着上一次的东西是盘上那条日志。
    const reopened = openSessionContext(fixture.workspace, {
      sessionId: fixture.session.sessionId,
    });
    const run = beginRun(reopened, { runId: 'r-reopen' });
    extra.push(run.dispose, reopened.dispose);
    await createAgent(run, agentConfig()).start({ input: userInput(QUERY) });

    // 仍然只有一条：幂等不是靠"这个进程注入过没有"记着的。
    expect(injectedOf(await fixture.records())).toHaveLength(1);
  });
});

describe('集成：会话级记忆是一份真相', () => {
  /**
   * 这条钉的是工具面与每步注入**共用同一份存储**。
   *
   * 会话级与运行级只活在 store 实例的闭包里：两边各建一份的话，模型刚写下的
   * 会话级记忆落在工具面那份里，而下一步注入读的是另一份——同一个作用域两份真相，
   * 现象是"写成功了但它想不起来"，且没有任何东西会报错。
   *
   * 因此必须走 `createAgent`（内部即 `createToolSuite` + `attachMemoryInjection`）
   * 这条真装配路径，不许自己 new 两个 store 来模拟。
   */
  it('经工具面写下的会话级记忆，经每步注入那条路读得到', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const transport = recordingTransport();
    const agent = fixture.agent(agentConfig({ transport }));

    await writeMemory(agent, { text: SESSION_TEXT, scope: 'session' });
    await agent.start({ input: userInput(QUERY) });

    expect(injectedOf(await fixture.records(), 'session')).toHaveLength(1);
    expect(await projectedOf(fixture)).toContain(SESSION_TEXT);
    expect(transport.texts.join('\n')).toContain(SESSION_TEXT);
  });
});

describe('集成：跨工作区不串', () => {
  it('另一个工作区的工作区级记忆进不来，而用户级记忆照常跨工作区进来', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const home = fixture;
    const writer = home.agent(agentConfig());
    // 两条都写在工作区 w1 里：一条工作区级（有边界），一条用户级（跨工作区）。
    await writeMemory(writer, { text: OTHER_WORKSPACE_TEXT });
    await writeMemory(writer, { text: USER_TEXT, scope: 'user' });

    const run = await openSecondWorkspace(home);
    const transport = recordingTransport();
    await createAgent(run, agentConfig({ transport })).start({ input: userInput(QUERY) });

    const events = (await run.session.log.records()).map((record) => record.value);
    const injected = injectedOf(events)
      .map((event) => event.text)
      .join('\n');
    // 对照组：用户级不以工作区为命名空间，照常进来。
    expect(injected).toContain(USER_TEXT);
    // 正题：工作区是记忆的命名空间边界，隔壁那条一个字都不该出现。
    expect(injected).not.toContain(OTHER_WORKSPACE_TEXT);
    expect(transport.texts.join('\n')).not.toContain(OTHER_WORKSPACE_TEXT);
    expect(projectedMemoryText(run.session.sessionId, await run.session.log.records())).toContain(
      USER_TEXT,
    );
  });
});

/** 同一个进程、同一个用户下的第二个工作区。真目录、真存储，随用例一起拆。 */
async function openSecondWorkspace(target: AgentFixture): Promise<RunContext> {
  const workspace = await openWorkspaceContext(target.runtime, { userId: 'u1', workspaceId: 'w2' });
  fs.mkdirSync(workspace.scope.root, { recursive: true });
  const session = openSessionContext(workspace, { sessionId: 's2' });
  const run = beginRun(session, { runId: 'r2' });
  extra.push(run.dispose, session.dispose, workspace.dispose);
  return run;
}
