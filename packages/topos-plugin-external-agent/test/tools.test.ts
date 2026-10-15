import { describe, expect, it } from 'vitest';
import type { SessionEvent, SessionLog, StoredRecord, Tool } from '@topos/core';
import { createExternalManager, type ExternalManager } from '@/task-manager.js';
import {
  EXTERNAL_CANCEL_TOOL_NAME,
  EXTERNAL_DISPATCH_TOOL_NAME,
  EXTERNAL_INSPECT_TOOL_NAME,
  EXTERNAL_LIST_TOOL_NAME,
  EXTERNAL_SEND_TOOL_NAME,
  EXTERNAL_WAIT_TOOL_NAME,
  createExternalTools,
} from '@/tools.js';
import { EXTERNAL_RESULT_EVENT } from '@/session-events.js';
import { managerFixture } from '@test/manager-fixture.js';

const PROFILE = {
  id: 'codex',
  name: 'Codex',
  provider: 'codex' as const,
  enabled: true,
  command: 'codex',
};

function toolsFixture(
  manager: ExternalManager,
  authorize: () => Promise<boolean> = async () => true,
) {
  const rows: SessionEvent[] = [];
  const sessions: { agent: string; project: string }[] = [];
  const log = {
    sessionId: 'owner',
    async append(events: readonly SessionEvent[]) {
      rows.push(...events);
      return { from: rows.length - events.length + 1, to: rows.length };
    },
    async records(): Promise<readonly StoredRecord<SessionEvent>[]> {
      return rows.map((value, index) => ({ seq: index + 1, value }) as StoredRecord<SessionEvent>);
    },
  } as unknown as SessionLog;
  const listed = { calls: 0 };
  const tools = createExternalTools({
    manager,
    profiles: async () => [PROFILE],
    async list() {
      listed.calls += 1;
      return [{ profileId: 'codex', state: 'ready' }];
    },
    async createSession(selection) {
      sessions.push(selection);
      return `child-${sessions.length}`;
    },
    ownerSessionId: 'owner',
    workspaceId: 'workspace',
    project: '/default-project',
    authorize,
    log,
    signal: new AbortController().signal,
  });
  const call = async (name: string, input: Record<string, unknown>) => {
    const tool = tools.find((item: Tool) => item.name === name)!;
    return tool.execute(input, undefined as never);
  };
  const parsed = async (name: string, input: Record<string, unknown>) => {
    const result = await call(name, input);
    expect(result.ok).toBe(true);
    return JSON.parse(result.output!) as Record<string, unknown>;
  };
  return { tools, call, parsed, rows, sessions, listed };
}

async function ready() {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  return { fixture, manager, tools: toolsFixture(manager) };
}

/**
 * 这张工具面是模型手上唯一的把手。它把异常吞掉换成一条结果，正是因为抛出去会让整轮
 * 运行崩掉；而吞掉之后，「失败有没有如实回到模型手上」就成了这里唯一要守的事。
 */
describe('外部 Agent 工具面', () => {
  it('六件工具齐备，且各自声明了必填参数', async () => {
    const { manager, tools } = await ready();
    try {
      expect(tools.tools.map((tool) => tool.name)).toEqual([
        EXTERNAL_LIST_TOOL_NAME,
        EXTERNAL_DISPATCH_TOOL_NAME,
        EXTERNAL_SEND_TOOL_NAME,
        EXTERNAL_INSPECT_TOOL_NAME,
        EXTERNAL_WAIT_TOOL_NAME,
        EXTERNAL_CANCEL_TOOL_NAME,
      ]);
      expect(
        Object.fromEntries(tools.tools.map((tool) => [tool.name, tool.inputSchema.required ?? []])),
      ).toEqual({
        [EXTERNAL_LIST_TOOL_NAME]: [],
        [EXTERNAL_DISPATCH_TOOL_NAME]: ['agent', 'task'],
        [EXTERNAL_SEND_TOOL_NAME]: ['task_id', 'instruction'],
        [EXTERNAL_INSPECT_TOOL_NAME]: ['task_id'],
        [EXTERNAL_WAIT_TOOL_NAME]: ['task_id'],
        [EXTERNAL_CANCEL_TOOL_NAME]: ['task_id'],
      });
    } finally {
      await manager.dispose();
    }
  });

  it('每一个入参都带描述：模型只凭 schema 决定填什么', async () => {
    const { manager, tools } = await ready();
    try {
      const undescribed = tools.tools.flatMap((tool) =>
        Object.entries(tool.inputSchema.properties ?? {})
          .filter(([, schema]) => {
            const description = (schema as { description?: unknown }).description;
            return typeof description !== 'string' || description.trim() === '';
          })
          .map(([name]) => `${tool.name}.${name}`),
      );

      expect(undescribed).toEqual([]);
    } finally {
      await manager.dispose();
    }
  });

  it('用户拒绝授权时，工具结果是一次失败，而不是一条 ok 的已取消任务', async () => {
    const fixture = managerFixture();
    const manager = createExternalManager(fixture.options);
    fixture.connect(manager.executor);
    const tools = toolsFixture(manager, async () => false);
    try {
      const denied = await tools.call(EXTERNAL_DISPATCH_TOOL_NAME, {
        agent: 'codex',
        task: '整理依赖',
      });

      expect(denied.ok).toBe(false);
      expect(denied.code).toBe('command-failed');
      // 任务本身仍按被拒处置：留下记录、队列清空、不会起跑。
      const [task] = await manager.repository.list('owner', 'workspace');
      expect(task?.status).toBe('cancelled');
    } finally {
      await manager.dispose();
    }
  });

  it('查询档案直接转交宿主的检测结果', async () => {
    const { manager, tools } = await ready();
    try {
      expect(await tools.parsed(EXTERNAL_LIST_TOOL_NAME, {})).toEqual([
        { profileId: 'codex', state: 'ready' },
      ]);
      expect(tools.listed.calls).toBe(1);
    } finally {
      await manager.dispose();
    }
  });

  it('委派时不给目录就用当前会话的项目目录，给了就用给的那个', async () => {
    const { manager, tools } = await ready();
    try {
      const fallback = await tools.parsed(EXTERNAL_DISPATCH_TOOL_NAME, {
        agent: 'codex',
        task: '整理依赖',
      });
      const explicit = await tools.parsed(EXTERNAL_DISPATCH_TOOL_NAME, {
        agent: 'codex',
        task: '整理依赖',
        project: '/another-project',
      });

      expect((fallback.directory as { project: string }).project).toBe('/default-project');
      expect((explicit.directory as { project: string }).project).toBe('/another-project');
      // 每次委派各开一条外部会话，且会话是按档案与目录开的。
      expect(tools.sessions).toEqual([
        { agent: 'codex', project: '/default-project' },
        { agent: 'codex', project: '/another-project' },
      ]);
      expect(fallback.sessionId).toBe('child-1');
      expect(explicit.sessionId).toBe('child-2');
    } finally {
      await manager.dispose();
    }
  });

  it('档案不存在时当场回绝，且不去开一条外部会话', async () => {
    const { manager, tools } = await ready();
    try {
      const unknown = await tools.call(EXTERNAL_DISPATCH_TOOL_NAME, {
        agent: 'gemini',
        task: '整理依赖',
      });

      expect(unknown.ok).toBe(false);
      expect(unknown.code).toBe('command-failed');
      expect(tools.sessions).toEqual([]);
    } finally {
      await manager.dispose();
    }
  });

  /**
   * **已知口子（不由本条断言遮盖）**：任务正文为空时，`createSession` 在
   * `requiredText(input.task, …)` 之前就被求值了（对象字面量按书写次序求值），
   * 于是这条失败的委派仍会在宿主那边留下一条没人用的外部会话。本条只钉住
   * 「失败必须回到模型手上」，不把那条泄漏当成期望行为写死。
   */
  it('任务正文为空时回绝，不派出任何任务', async () => {
    const { manager, tools } = await ready();
    try {
      const blank = await tools.call(EXTERNAL_DISPATCH_TOOL_NAME, { agent: 'codex', task: '  ' });

      expect(blank.ok).toBe(false);
      expect(blank.code).toBe('command-failed');
      expect(await manager.repository.list('owner', 'workspace')).toEqual([]);
    } finally {
      await manager.dispose();
    }
  });

  it('追加指令落进同一条任务的轮次里，不另起一条任务', async () => {
    const { manager, tools } = await ready();
    try {
      const task = await tools.parsed(EXTERNAL_DISPATCH_TOOL_NAME, {
        agent: 'codex',
        task: '整理依赖',
      });
      await manager.wait(String(task.id), 'owner');

      const sent = await tools.parsed(EXTERNAL_SEND_TOOL_NAME, {
        task_id: task.id,
        instruction: '再跑一次测试',
      });

      expect(sent.id).toBe(task.id);
      expect(await manager.repository.list('owner', 'workspace')).toHaveLength(1);
    } finally {
      await manager.dispose();
    }
  });

  it('查看任务同时交回状态与执行日志', async () => {
    const { manager, tools } = await ready();
    try {
      const task = await tools.parsed(EXTERNAL_DISPATCH_TOOL_NAME, {
        agent: 'codex',
        task: '整理依赖',
      });
      await manager.wait(String(task.id), 'owner');

      const view = await tools.parsed(EXTERNAL_INSPECT_TOOL_NAME, { task_id: task.id });

      expect((view.task as { id: string }).id).toBe(task.id);
      expect((view.events as unknown[]).length).toBeGreaterThan(0);
    } finally {
      await manager.dispose();
    }
  });

  it('等待完成后把已收到的持久结果写进当前会话，收件箱随之清空', async () => {
    const fixture = managerFixture();
    const manager = createExternalManager(fixture.options);
    fixture.connect(manager.executor);
    const tools = toolsFixture(manager);
    try {
      const task = await manager.dispatch(
        { ...fixture.request, delivery: 'conversation' },
        async () => true,
      );

      const settled = await tools.parsed(EXTERNAL_WAIT_TOOL_NAME, { task_id: task.id });

      expect(settled.status).toBe('completed');
      expect(
        tools.rows.filter(
          (row) => row.type === 'extension' && row.extType === EXTERNAL_RESULT_EVENT,
        ),
      ).toHaveLength(1);
      expect(await manager.inbox('owner', 'workspace')).toEqual([]);
    } finally {
      await manager.dispose();
    }
  });

  it('停止任务后状态落在已取消，队列不再执行', async () => {
    const { manager, tools } = await ready();
    try {
      const task = await tools.parsed(EXTERNAL_DISPATCH_TOOL_NAME, {
        agent: 'codex',
        task: '整理依赖',
      });
      await manager.wait(String(task.id), 'owner');

      const cancelled = await tools.parsed(EXTERNAL_CANCEL_TOOL_NAME, { task_id: task.id });

      expect(cancelled.queue).toEqual([]);
      expect((await manager.repository.get(String(task.id))).status).not.toBe('running');
    } finally {
      await manager.dispose();
    }
  });

  it('任务标识缺失或指向别人的任务时失败，而不是抛出去把整轮运行打断', async () => {
    const { manager, tools } = await ready();
    try {
      const missing = await tools.call(EXTERNAL_INSPECT_TOOL_NAME, {});
      const foreign = await tools.call(EXTERNAL_INSPECT_TOOL_NAME, { task_id: 'no-such-task' });

      expect([missing.ok, foreign.ok]).toEqual([false, false]);
      expect([missing.code, foreign.code]).toEqual(['command-failed', 'command-failed']);
    } finally {
      await manager.dispose();
    }
  });

  it('团队成员正在执行的工作项，读写两侧都够不着', async () => {
    const fixture = managerFixture();
    const manager = createExternalManager(fixture.options);
    fixture.connect(manager.executor);
    const tools = toolsFixture(manager);
    try {
      const task = await manager.dispatch(
        { ...fixture.request, delivery: 'conversation', origin: 'member', member: '复核' },
        async () => true,
      );
      await manager.wait(task.id, 'owner');

      const inspect = await tools.call(EXTERNAL_INSPECT_TOOL_NAME, { task_id: task.id });
      const send = await tools.call(EXTERNAL_SEND_TOOL_NAME, {
        task_id: task.id,
        instruction: '再来一次',
      });
      const wait = await tools.call(EXTERNAL_WAIT_TOOL_NAME, { task_id: task.id });

      expect([inspect.ok, send.ok, wait.ok]).toEqual([false, false, false]);
      // 被挡住之后任务一格都没变——这才是「够不着」的判据。
      expect((await manager.repository.get(task.id)).queue).toEqual([]);
    } finally {
      await manager.dispose();
    }
  });
});
