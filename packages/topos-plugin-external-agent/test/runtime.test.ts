import path from 'node:path';
import { access, readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { AGENT_PRE_STEP, type SessionEvent, type SessionLog } from '@topos/core';
import type { AgentExtensionContext } from '@topos/core/extension';
import { EXTERNAL_AGENT_NAMESPACE } from '@/config.js';
import { EXTERNAL_RESULT_EVENT } from '@/session-events.js';
import { EXTERNAL_LIST_TOOL_NAME } from '@/tools.js';
import { EXTERNAL_PROMPTS_DIR, externalAgentExtension, externalPromptDir } from '@/runtime.js';
import type { ExternalToolsOptions } from '@/tools.js';
import { createExternalManager } from '@/task-manager.js';
import { managerFixture } from '@test/manager-fixture.js';

interface Attached {
  readonly definition: unknown;
  readonly interceptor: (payload: unknown, next: () => Promise<unknown>) => Promise<unknown>;
}

function runFixture(overrides: { sessionId?: string; workspaceId?: string; userId?: string } = {}) {
  const base = managerFixture();
  const manager = createExternalManager(base.options);
  const rows: SessionEvent[] = [];
  const attached: Attached[] = [];
  const log = {
    sessionId: 'owner',
    async append(events: readonly SessionEvent[]) {
      rows.push(...events);
      return { from: rows.length - events.length + 1, to: rows.length };
    },
    async records() {
      return rows.map((value, index) => ({ seq: index + 1, value }));
    },
  } as unknown as SessionLog;
  const options: ExternalToolsOptions = {
    manager,
    profiles: async () => [],
    list: async () => [],
    createSession: async () => 'child',
    ownerSessionId: 'owner',
    workspaceId: 'workspace',
    project: '/repo',
    authorize: async () => true,
    log,
    signal: new AbortController().signal,
  };
  const context = {
    run: {
      signal: new AbortController().signal,
      session: {
        sessionId: overrides.sessionId ?? 'owner',
        log,
        workspace: {
          workspaceId: overrides.workspaceId ?? 'workspace',
          userId: overrides.userId ?? 'local',
          scope: { root: '/repo' },
          process: {
            registry: {
              events: {
                use(definition: unknown, interceptor: Attached['interceptor']) {
                  attached.push({ definition, interceptor });
                  return () => undefined;
                },
              },
            },
          },
        },
      },
    },
    config: { extensions: { [EXTERNAL_AGENT_NAMESPACE]: options } },
  } as unknown as AgentExtensionContext;
  return { base, manager, context, rows, attached, options };
}

async function seedInbox(base: ReturnType<typeof managerFixture>) {
  await base.docs.write(
    'topos.external-agent/users/k-local/workspaces/k-workspace/inbox/k-owner/a.json',
    JSON.stringify({ instructionId: 'i-1', text: '外部执行结果：\n已完成' }),
  );
}

function extensionFor(fixture: ReturnType<typeof runFixture>) {
  return externalAgentExtension(() => ({
    manager: fixture.manager,
    profiles: fixture.options.profiles,
    list: fixture.options.list,
  }));
}

/**
 * 这条扩展是插件挂回运行时的唯一入口。它的守卫问的是「这次运行是不是**这条**会话」
 * ——判松了，一次运行会拿到另一条会话的外部任务工具面与另一条会话的收件箱。
 */
describe('外部 Agent 运行时扩展', () => {
  it('会话、工作区、用户三者全对上才装，任何一格不符即整块不装', () => {
    const fixture = runFixture();
    const extend = extensionFor(fixture);

    expect(extend(fixture.context)).not.toBe(undefined);
    expect(extend(runFixture({ sessionId: 'another-session' }).context)).toBe(undefined);
    expect(extend(runFixture({ workspaceId: 'another-workspace' }).context)).toBe(undefined);
    expect(extend(runFixture({ userId: 'another-user' }).context)).toBe(undefined);
  });

  it('没有 Host 私有配置口袋时从真实运行上下文装出六件工具', () => {
    const fixture = runFixture();
    const context = { ...fixture.context, config: { extensions: {} } } as AgentExtensionContext;

    expect(extensionFor(fixture)(context)?.tools?.map((tool) => tool.name)).toHaveLength(6);
  });

  it('装上之后带来外部 Agent 那张工具面', () => {
    const fixture = runFixture();
    const installation = extensionFor(fixture)(fixture.context);

    expect(installation?.tools?.map((tool) => tool.name)).toContain(EXTERNAL_LIST_TOOL_NAME);
  });

  it('起跑前先把收件箱倒进本次会话，模型第一步就看得见上一轮的结论', async () => {
    const fixture = runFixture();
    await seedInbox(fixture.base);

    await extensionFor(fixture)(fixture.context)?.prepare?.();

    expect(
      fixture.rows.filter(
        (row) => row.type === 'extension' && row.extType === EXTERNAL_RESULT_EVENT,
      ),
    ).toHaveLength(1);
  });

  it('每一步之前再倒一次，任务跑完那一刻正好落在两步之间也接得住', async () => {
    const fixture = runFixture();
    const installation = extensionFor(fixture)(fixture.context);
    const interceptor = installation?.interceptors?.[0];
    expect(interceptor?.id).toBe(EXTERNAL_AGENT_NAMESPACE);
    expect(interceptor?.order).toBe(110);

    interceptor?.attach?.({} as never);
    // 结论是在本轮开始之后才落进收件箱的。
    await seedInbox(fixture.base);
    const attached = fixture.attached[0]!;
    expect(attached.definition).toBe(AGENT_PRE_STEP);
    const decision = await attached.interceptor({}, async () => 'proceed');

    expect(decision).toBe('proceed');
    expect(
      fixture.rows.filter(
        (row) => row.type === 'extension' && row.extType === EXTERNAL_RESULT_EVENT,
      ),
    ).toHaveLength(1);
  });
});

describe('外部 Agent 提示词节', () => {
  it('提示词目录随包发布，且署名到本插件', async () => {
    const declared = externalPromptDir();

    expect(declared.dir).toBe(EXTERNAL_PROMPTS_DIR);
    expect(declared.origin).toEqual({ kind: 'plugin', plugin: '@topos/plugin-external-agent' });
    // 目录必须真的在包里，否则装配时这一节静默为空。
    await expect(access(declared.dir)).resolves.toBe(undefined);
    expect(path.basename(declared.dir)).toBe('prompts');
  });

  it('提示词节只依赖 owner 的通用 catalog 标志', async () => {
    const source = await readFile(path.join(EXTERNAL_PROMPTS_DIR, '75-external-agent.md'), 'utf8');
    const flag = /^when:\s*(.+)$/mu.exec(source)?.[1];

    expect(flag).toBe('plugin.topos_plugin_external_agent');
  });
});
