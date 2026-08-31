/**
 * 分级记忆接在**真的能跑的一次运行**上。
 *
 * 这里不重测检索的排序、不重测存储的解析（`test/search.test.ts` 与 `test/store.test.ts`
 * 已经测透），只测**接线**：写进去的东西真的会被检索出来、真的会进模型历史、
 * 四级作用域真的是同一份真相、跨工作区真的进不来。这几件事只有把组合根、工具面、
 * 循环、日志装在一起才成立，任何一层的替身都会让结论失效。
 *
 * 判据一律取**投影出来的文本与日志事件**，不取 store 的返回值：
 * store 说它有，与模型看得见，是两件事，而本文件测的正是后者。
 *
 * ## 它从 core 搬过来的
 *
 * 源头是 `packages/topos-core/test/integration/memory-lifecycle.test.ts`。记忆整块外置
 * 之后 core 里没有任何东西会写、会检索、会注入记忆，那份用例在那边**已经无法成立**
 * （`AgentConfig` 连 `memory` 字段都没有了）；删掉又会丢掉全仓唯一一份记忆全链路覆盖。
 * 于是整份搬到这里，装配写法按外置后的形状改：`memory: {}` → `extensions` 口袋里的
 * `MEMORY_CONFIG_KEY` + `toolExtensions: [memoryToolExtension()]`。
 *
 * **少了一条**：「记忆跨压缩存活」要用 `@topos/plugin-context` 的自动压缩，而本包
 * 加一条到它的 devDependency 会与它已有的那条（为跨包座次用例加的 `@topos/plugin-memory`）
 * 成环。那一条因此住在 `@topos/plugin-context/test/memory-across-compaction.test.ts`
 * ——那边同时引得到两个包。
 *
 * ## 落点为什么是 `test/` 根下而不是 `test/integration/`
 *
 * `test/` 镜像 `src/`，而本包的 `src/` 是平的、没有 `integration/`。再开一层等于凭空
 * 造一个源码里不存在的目录层级。同为跨模块性质的 `prompts.test.ts` / `public-surface.test.ts`
 * 也在这一层。
 */
import fs from 'node:fs';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { MEMORY_BUILTIN_PLUGIN } from '@/node/builtin-plugin';

let pluginRegistry = createKernelPluginRegistry();
beforeEach(async () => {
  pluginRegistry = createKernelPluginRegistry();
  await activateKernelPluginDefinition(pluginRegistry, MEMORY_BUILTIN_PLUGIN, {
    provenance: 'builtin',
  });
});
afterEach(() => pluginRegistry.dispose());

import {
  beginRun,
  createAgent,
  deriveMessages,
  openSessionContext,
  openWorkspaceContext,
  type Agent,
  type AgentConfig,
  type MemoryScope,
  type ModelStreamChunk,
  type ModelTransport,
  type RunContext,
  type SessionEvent,
  type SessionId,
  type StoredRecord,
  type TransportRequest,
} from '@topos/core';

import {
  MEMORY_CONFIG_KEY,
  MEMORY_CONTEXT_EVENT,
  createMemoryProposalRepository,
  createMemoryRepositoryFor,
  memoryToolExtension,
  type MemoryContextEvent,
} from '@/index';

import { makeAgentFixture, userInput, type AgentFixture } from './support/agent';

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
const WINDOWS_TEST_SHELL = [
  'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  '-NoLogo',
  '-NoProfile',
  '-NonInteractive',
  '-Command',
] as const;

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

/**
 * 装 agent 用的公共配置。夹具之外自己开的运行也得用同一份，否则比的就不是同一件事。
 *
 * 记忆整块要两半才装得起来，**缺任一半都不报错**：配置进 `extensions` 口袋
 * （每步注入的拦截器据它决定这次装不装），工具面走 `toolExtensions`
 * （它与注入共用同一份按会话缓存的存储）。这正是外置之后组合根要抄对的形状。
 */
function agentConfig(overrides: Partial<AgentConfig> = {}): AgentConfig {
  return {
    modelName: 'topos-test-model',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    retry: { baseDelayMs: 0, sleep: async (): Promise<void> => {} },
    transport: recordingTransport(),
    systemPrompt: false,
    ...(process.platform === 'win32' ? { shell: WINDOWS_TEST_SHELL } : {}),
    extensions: { [MEMORY_CONFIG_KEY]: {} },
    toolExtensions: [memoryToolExtension()],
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

function contextsOf(
  events: readonly SessionEvent[],
  scope?: MemoryScope,
): readonly MemoryContextEvent[] {
  return events.filter(
    (event): event is MemoryContextEvent =>
      event.type === 'extension' &&
      event.extType === MEMORY_CONTEXT_EVENT &&
      (scope === undefined ||
        (event.payload as MemoryContextEvent['payload']).records.some(
          (record) => record.scope === scope,
        )),
  );
}

/**
 * 从日志投影出模型历史，取其中**出身为记忆注入**的那几条消息的正文。
 *
 * 按 `origin.sourceType` 筛而不是按正文找：出身是结构化字段，正是为这种用途留的。
 */
function projectedMemoryText(
  sessionId: SessionId,
  records: readonly StoredRecord<SessionEvent>[],
  runId: string,
): string {
  return deriveMessages(sessionId, records, { audience: { runId } })
    .messages.filter((message) => message.origin.sourceType === MEMORY_CONTEXT_EVENT)
    .flatMap((message) => message.content)
    .map((block) => (block.kind === 'text' ? block.text : ''))
    .join('\n');
}

/** 夹具那一份会话的记忆投影。 */
async function projectedOf(target: AgentFixture): Promise<string> {
  return projectedMemoryText(
    target.session.sessionId,
    await target.session.log.records(),
    target.run.runId,
  );
}

describe('集成：写入 → 检索 → 注入 一条链', () => {
  it('用户维护的长期记忆通过现有更新工具进入候选箱，正式记录保持不变', async () => {
    fixture = await makeAgentFixture();
    const agent = fixture.agent(agentConfig());
    const repository = createMemoryRepositoryFor(fixture.run);
    await repository.create({
      id: 'user-owned',
      scope: 'workspace',
      text: '用户维护的原文',
      source: 'user',
    });
    const evidence = await fixture.session.log.append([
      { type: 'user.message', text: '请把这条记忆改成新的内容' },
      { type: 'assistant.message', text: '我会提交更正候选。', toolCalls: [] },
    ]);
    const update = agent.tools.find((tool) => tool.name === 'memory_update');

    const result = await update?.execute(
      {
        id: 'user-owned',
        expectedRevision: 1,
        text: '新的内容',
        reason: '用户在当前轮次明确要求更正',
      },
      agent.toolContext,
    );

    expect(result).toMatchObject({ ok: true });
    expect((await repository.list('workspace'))[0]?.text).toBe('用户维护的原文');
    const proposals = createMemoryProposalRepository({
      docs: fixture.run.session.workspace.process.docs,
      repository,
      dir: `${fixture.run.session.workspace.scope.paths.memory}/proposals`,
    });
    expect(await proposals.list()).toMatchObject([
      {
        operation: 'update',
        target: { id: 'user-owned', expectedRevision: 1 },
        suggested: { text: '新的内容' },
        source: { fromSeq: evidence.from, toSeq: evidence.to },
      },
    ]);
  });

  it('经 memory_write 写下的工作区级记忆，逐字出现在投影出来的模型历史里', async () => {
    fixture = await makeAgentFixture();
    const transport = recordingTransport();
    const agent = fixture.agent(agentConfig({ transport }));

    // 不给 scope 即工作区级（长期有效、有边界），这是工具面的缺省。
    await writeMemory(agent, { text: WORKSPACE_TEXT });
    await agent.start({ input: userInput(QUERY) });

    const injected = contextsOf(await fixture.records());
    // 作用域是结构化字段，据它分流不必解析正文。
    expect(
      injected.flatMap((event) => event.payload.records.map((record) => record.scope)),
    ).toContain('workspace');
    // 判据是**投影出来的文本**：store 说它有，与模型看得见，是两件事。
    expect(await projectedOf(fixture)).toContain(WORKSPACE_TEXT);
    // 投影与真的发出去的那份必须一致——对不上就说明还有第二条拼装历史的路。
    expect(transport.texts.join('\n')).toContain(WORKSPACE_TEXT);
  });

  /**
   * Wire：`memory_remove` 真的出现在**模型拿得到的那张工具表**里。
   *
   * `agent.tools` 就是发给端点的那一份（`createToolSuite` 的产物）。只测
   * `createMemoryTools` 返回三个是不够的——本仓库出过「有实现、有用例、零调用者」
   * 的账，判据必须落在装配结果上。顺带把「删掉之后就真的注入不进来了」一并钉住：
   * 工具面与每步注入共用同一份存储，两份存储的话删完照样会被注入。
   */
  it('删掉一条自己写的记忆之后，它不再被注入模型历史', async () => {
    fixture = await makeAgentFixture();
    const transport = recordingTransport();
    const agent = fixture.agent(agentConfig({ transport }));
    await writeMemory(agent, { text: WORKSPACE_TEXT });

    const removeTool = agent.tools.find((one) => one.name === 'memory_remove');
    expect(removeTool).toBeDefined();
    // 标识从模型看得到的地方取：检索结果，而不是 store 的返回值。
    const searchTool = agent.tools.find((one) => one.name === 'memory_search');
    const found = await searchTool?.execute({ text: '部署脚本' }, agent.toolContext);
    const match = /\[([^@\]]+)@(\d+)\]/u.exec(found?.output ?? '');
    const id = match?.[1] ?? '<未找到>';
    const expectedRevision = Number(match?.[2] ?? 0);
    const removed = await removeTool?.execute({ id, expectedRevision }, agent.toolContext);
    expect(removed?.ok).toBe(true);

    await agent.start({ input: userInput(QUERY) });

    const contexts = contextsOf(await fixture.records());
    expect(contexts).toHaveLength(1);
    expect(contexts[0]?.payload.text).toBe('');
    expect(transport.texts.join('\n')).not.toContain(WORKSPACE_TEXT);
  });

  it('两半都不给即整块不装：既没有工具面，也没有注入', async () => {
    fixture = await makeAgentFixture();
    const agent = fixture.agent(agentConfig({ extensions: {}, toolExtensions: [] }));

    await agent.start({ input: userInput(QUERY) });

    expect(agent.tools.map((tool) => tool.name)).not.toContain('memory_write');
    expect(contextsOf(await fixture.records())).toHaveLength(0);
  });
});

describe('集成：每轮上下文快照以日志为唯一真相', () => {
  it('同一运行对象重复启动不会把同一轮误判成两个轮次', async () => {
    fixture = await makeAgentFixture();
    const agent = fixture.agent(agentConfig());
    await writeMemory(agent, { text: WORKSPACE_TEXT });

    await agent.start({ input: userInput(QUERY) });
    await agent.start({ input: userInput(QUERY) });

    expect(contextsOf(await fixture.records())).toHaveLength(1);
    expect(await projectedOf(fixture)).toContain(WORKSPACE_TEXT);
  });

  it('重新打开同一会话后会写新轮快照，旧快照由同名槽替换', async () => {
    fixture = await makeAgentFixture();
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

    expect(contextsOf(await fixture.records())).toHaveLength(2);
    expect(
      projectedMemoryText(reopened.sessionId, await reopened.log.records(), run.runId),
    ).toContain(WORKSPACE_TEXT);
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
   * 因此必须走 `createAgent`（内部即 `createToolSuite` + 拦截器展开）这条真装配路径，
   * 不许自己 new 两个 store 来模拟。
   */
  it('经工具面写下的会话级记忆，经每步注入那条路读得到', async () => {
    fixture = await makeAgentFixture();
    const transport = recordingTransport();
    const agent = fixture.agent(agentConfig({ transport }));

    await writeMemory(agent, { text: SESSION_TEXT, scope: 'session' });
    await agent.start({ input: userInput(QUERY) });

    expect(contextsOf(await fixture.records(), 'session')).toHaveLength(1);
    expect(await projectedOf(fixture)).toContain(SESSION_TEXT);
    expect(transport.texts.join('\n')).toContain(SESSION_TEXT);
  });
});

describe('集成：跨工作区不串', () => {
  it('另一个工作区的工作区级记忆进不来，而用户级记忆照常跨工作区进来', async () => {
    fixture = await makeAgentFixture();
    const home = fixture;
    const writer = home.agent(agentConfig());
    // 两条都写在工作区 w1 里：一条工作区级（有边界），一条用户级（跨工作区）。
    await writeMemory(writer, { text: OTHER_WORKSPACE_TEXT });
    await writeMemory(writer, { text: USER_TEXT, scope: 'user' });

    const run = await openSecondWorkspace(home);
    const transport = recordingTransport();
    await createAgent(run, agentConfig({ transport })).start({ input: userInput(QUERY) });

    const events = (await run.session.log.records()).map((record) => record.value);
    const injected = contextsOf(events)
      .map((event) => event.payload.text)
      .join('\n');
    // 对照组：用户级不以工作区为命名空间，照常进来。
    expect(injected).toContain(USER_TEXT);
    // 正题：工作区是记忆的命名空间边界，隔壁那条一个字都不该出现。
    expect(injected).not.toContain(OTHER_WORKSPACE_TEXT);
    expect(transport.texts.join('\n')).not.toContain(OTHER_WORKSPACE_TEXT);
    expect(
      projectedMemoryText(run.session.sessionId, await run.session.log.records(), run.runId),
    ).toContain(USER_TEXT);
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
