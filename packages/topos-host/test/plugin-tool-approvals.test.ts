/**
 * **工具审批规则端口：插件只看得见、撤得掉自己工具的卡产生的规则。**
 *
 * 规则由真实的宿主审批策略产生（`host.security.policyFor` + 审批闸门，用户在卡上选范围），
 * 端口取自宿主真实的装配点（`createPluginPlatformContext`），判据落在端口答复、规则库与
 * 同一任务里下一次调用是否重新询问上。夹具是两件示例插件（甲、乙）各带一件示例工具，
 * 以及一件没有声明端口的示例插件丙。
 */
import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';
import { openSessionContext, openSessionLog, type ApprovalSubject } from '@topos/core';
import { createApprovalGate } from '@topos/core/extension';
import type { PluginToolApprovalAccess } from '@topos/plugin-node-api';
import {
  createPluginContributionRegistry,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';
import { controlContribution } from '@topos/plugin-node-api';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { createPluginPlatformContext } from '@/plugin-platform-context.js';
import { withHost } from '@test/support.js';

const PLUGIN_A = '@fixture/sample-a';
const PLUGIN_B = '@fixture/sample-b';
const PLUGIN_C = '@fixture/sample-c';
const TOOL_A = 'sample_tool_a';
const TOOL_B = 'sample_tool_b';
const WORKSPACE = 'ws-sample';
const WORKSPACE_NAME = '示例工作区';

function entryOf(id: string, tool: string, declared: boolean): PluginRuntimeCatalogEntry {
  return {
    manifest: {
      id,
      version: '1.0.0',
      protocol: { major: 1, minor: 17 },
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: id,
        title: '示例插件',
        description: '验证工具审批规则端口。',
        defaultEnabled: true,
        dependencies: [],
        requires: [],
        modelSlots: [],
      },
      declares: {
        tools: [{ id: tool }],
        prompts: [],
        controls: ['fixture.approvals'],
        surfaces: [],
        appActions: [],
        events: [],
        interceptors: [],
        backgroundServices: [],
        providedSlots: [],
        consumedSlots: [],
        ...(declared ? { toolApprovalAccess: true as const } : {}),
      },
    },
    source: 'bundled',
    nativeCapabilities: [],
    packageRoot: `/fixture/${id}`,
    digest: 'sha256:fixture',
    state: 'active',
  };
}

const CATALOG = [
  entryOf(PLUGIN_A, TOOL_A, true),
  entryOf(PLUGIN_B, TOOL_B, true),
  entryOf(PLUGIN_C, 'sample_tool_c', false),
];

function subjectOf(toolName: string, input: string): ApprovalSubject {
  return {
    callId: `${toolName}-${input}`,
    toolName,
    effect: 'external',
    input: { value: input },
    target: {
      kind: 'exact-call',
      toolId: toolName,
      inputHash: createHash('sha256').update(input).digest('hex'),
    },
    sandboxMode: 'workspace-write',
    requiresApproval: true,
  };
}

/** 在指定任务里调一次工具；`choose` 给出时代表用户在卡上选了那一档允许范围。 */
async function call(
  host: ToposHost,
  sessionId: string,
  subject: ApprovalSubject,
  choose?: 'session' | 'workspace',
): Promise<{ asked: boolean; decision: string }> {
  const workspace = await host.workspaceOf(WORKSPACE);
  const session = openSessionContext(workspace, { sessionId });
  let asked = false;
  const gate = createApprovalGate({
    policy: host.security.policyFor({
      workspaceId: WORKSPACE,
      unattended: false,
      session: session.log,
    }),
    permission: async (request) => {
      asked = true;
      const candidate = request.candidates?.find(
        (one) => one.action === 'allow' && one.scope === choose,
      );
      return candidate === undefined
        ? { type: 'permission', decision: 'rejected' }
        : { type: 'permission', decision: 'allowed-once', candidateId: candidate.id };
    },
  });
  const verdict = await gate.authorize(subject);
  return { asked, decision: verdict.decision };
}

async function titled(host: ToposHost, sessionId: string, text: string): Promise<void> {
  const workspace = await host.workspaceOf(WORKSPACE);
  await openSessionLog({ store: workspace.events, sessionId }).append([
    { type: 'session.started', sessionId },
    { type: 'user.message', text },
  ] as never);
}

async function ruleMutations(host: ToposHost): Promise<number> {
  const page = await host.security.audit.query({ pageSize: 200 });
  return page.items.filter((event) => event.type === 'rule.mutated').length;
}

function portOf(host: ToposHost, owner: string): PluginToolApprovalAccess {
  const port = createPluginPlatformContext(host, undefined, owner).toolApprovals;
  if (port === undefined) {
    throw new Error(`${owner} 没有拿到端口`);
  }
  return port;
}

async function withSample<T>(run: (host: ToposHost) => Promise<T>): Promise<T> {
  return withHost(
    async (host) => {
      await host.createWorkspace(WORKSPACE, WORKSPACE_NAME);
      host.selectWorkspace(WORKSPACE);
      return run(host);
    },
    { pluginCatalog: CATALOG },
  );
}

describe('工具审批规则端口', () => {
  it('甲的工具卡上选了工作区范围：甲列得到这一条且带工作区名，乙列不到', async () => {
    await withSample(async (host) => {
      await titled(host, 'task-1', '第一项任务');
      expect((await call(host, 'task-1', subjectOf(TOOL_A, 'one'), 'workspace')).asked).toBe(true);

      const listed = await portOf(host, PLUGIN_A).list();
      expect(listed).toHaveLength(1);
      expect(listed[0]).toMatchObject({
        effect: 'allow',
        scope: 'workspace',
        toolName: TOOL_A,
        matcher: { kind: 'exact-call', toolId: TOOL_A },
        workspace: { id: WORKSPACE, name: WORKSPACE_NAME },
      });
      expect(listed[0]?.session).toBeUndefined();
      expect(await portOf(host, PLUGIN_B).list()).toEqual([]);
    });
  });

  it('选了任务范围：列出的那一条带任务标识与标题', async () => {
    await withSample(async (host) => {
      await titled(host, 'task-1', '第一项任务');
      await call(host, 'task-1', subjectOf(TOOL_A, 'one'), 'session');

      const listed = await portOf(host, PLUGIN_A).list();
      expect(listed).toHaveLength(1);
      expect(listed[0]).toMatchObject({
        scope: 'session',
        toolName: TOOL_A,
        workspace: { id: WORKSPACE, name: WORKSPACE_NAME },
        session: { id: 'task-1', title: '第一项任务' },
      });
      expect(await portOf(host, PLUGIN_B).list()).toEqual([]);
    });
  });

  it('撤销工作区那一条：规则库里没了，治理审计多一条，同一调用重新询问', async () => {
    await withSample(async (host) => {
      await titled(host, 'task-1', '第一项任务');
      await call(host, 'task-1', subjectOf(TOOL_A, 'one'), 'workspace');
      const [rule] = await portOf(host, PLUGIN_A).list();
      const before = await ruleMutations(host);

      expect(await portOf(host, PLUGIN_A).revoke(rule?.id ?? '')).toBe(true);

      expect(await host.security.rules(WORKSPACE)).toEqual([]);
      expect(await portOf(host, PLUGIN_A).list()).toEqual([]);
      expect(await ruleMutations(host)).toBe(before + 1);
      expect((await call(host, 'task-2', subjectOf(TOOL_A, 'one'))).asked).toBe(true);
    });
  });

  it('撤销任务那一条：同一任务里下一次同样的调用重新询问', async () => {
    await withSample(async (host) => {
      await titled(host, 'task-1', '第一项任务');
      await call(host, 'task-1', subjectOf(TOOL_A, 'one'), 'session');
      // 对照：撤销之前，同一任务里同样的调用不再询问。
      expect((await call(host, 'task-1', subjectOf(TOOL_A, 'one'))).asked).toBe(false);
      const [rule] = await portOf(host, PLUGIN_A).list();
      const before = await ruleMutations(host);

      expect(await portOf(host, PLUGIN_A).revoke(rule?.id ?? '')).toBe(true);

      expect(await portOf(host, PLUGIN_A).list()).toEqual([]);
      expect((await call(host, 'task-1', subjectOf(TOOL_A, 'one'))).asked).toBe(true);
      expect(await ruleMutations(host)).toBe(before + 1);
    });
  });

  it('乙拿甲的句柄去撤：答否，规则还在；不存在的句柄同样答否', async () => {
    await withSample(async (host) => {
      await titled(host, 'task-1', '第一项任务');
      await call(host, 'task-1', subjectOf(TOOL_A, 'one'), 'workspace');
      await call(host, 'task-1', subjectOf(TOOL_A, 'two'), 'session');
      const owned = await portOf(host, PLUGIN_A).list();
      expect(owned).toHaveLength(2);

      for (const rule of owned) {
        expect(await portOf(host, PLUGIN_B).revoke(rule.id)).toBe(false);
      }
      expect(await portOf(host, PLUGIN_A).revoke('no-such-rule')).toBe(false);

      expect(await portOf(host, PLUGIN_A).list()).toHaveLength(2);
      expect((await call(host, 'task-1', subjectOf(TOOL_A, 'two'))).asked).toBe(false);
    });
  });

  it('清单没有声明端口的插件拿不到端口', async () => {
    await withSample(async (host) => {
      expect(createPluginPlatformContext(host, undefined, PLUGIN_C).toolApprovals).toBeUndefined();
      expect(
        createPluginPlatformContext(host, undefined, '@fixture/absent').toolApprovals,
      ).toBeUndefined();
    });
  });

  it('没有来源的规则不出现：手工新建的，以及经安全中心保存时自带来源的', async () => {
    await withSample(async (host) => {
      const base = {
        effect: 'allow',
        scope: 'workspace',
        enabled: true,
        createdAt: new Date().toISOString(),
        matcher: {
          kind: 'exact-call',
          toolId: TOOL_A,
          inputHash: createHash('sha256').update('one').digest('hex'),
        },
      } as const;
      await host.security.saveRule({ ...base, id: 'manual-1' }, WORKSPACE);
      // 安全中心的复制与提升是客户端拷一份再保存：来源字段不随之进入规则库。
      const saved = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'security.rule.save',
        params: {
          workspaceId: WORKSPACE,
          rule: { ...base, id: 'copied-1', origin: { toolName: TOOL_A } },
        },
      });
      expect(saved).toMatchObject({ result: { ok: true } });

      expect((await host.security.rules(WORKSPACE)).map((rule) => rule.id).sort()).toEqual([
        'copied-1',
        'manual-1',
      ]);
      expect(await portOf(host, PLUGIN_A).list()).toEqual([]);
    });
  });

  it('归档了的任务里的任务范围规则不出现', async () => {
    await withSample(async (host) => {
      await titled(host, 'task-1', '第一项任务');
      await call(host, 'task-1', subjectOf(TOOL_A, 'one'), 'session');
      expect(await portOf(host, PLUGIN_A).list()).toHaveLength(1);

      await host.archiveSession('task-1');

      expect(await portOf(host, PLUGIN_A).list()).toEqual([]);
    });
  });
});

describe('工具审批规则端口：经插件 control 的真实入口', () => {
  it('plugin.call → 列举 → 撤销 → 再调用重新询问', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(
      { id: PLUGIN_A, version: '1.0.0', generation: 1 },
      'control',
      'fixture.approvals',
      controlContribution(['fixture.approvals'], async (context, _method, params) => {
        const port = context.toolApprovals;
        if (port === undefined) {
          return { available: false };
        }
        if (typeof params.revoke === 'string') {
          return { revoked: await port.revoke(params.revoke) };
        }
        return { rules: await port.list() };
      }),
    );
    const request = (params: Record<string, unknown>) => ({
      jsonrpc: '2.0' as const,
      id: 1,
      method: 'plugin.call',
      params: { pluginId: PLUGIN_A, method: 'fixture.approvals', params },
    });

    await withHost(
      async (host) => {
        await host.createWorkspace(WORKSPACE, WORKSPACE_NAME);
        host.selectWorkspace(WORKSPACE);
        await call(host, 'task-1', subjectOf(TOOL_A, 'one'), 'workspace');

        const listed = await dispatchControl(host, request({}));
        expect(listed).toMatchObject({
          result: { rules: [{ toolName: TOOL_A, workspace: { name: WORKSPACE_NAME } }] },
        });
        const id = (listed as { result: { rules: { id: string }[] } }).result.rules[0]?.id;

        expect(await dispatchControl(host, request({ revoke: id }))).toMatchObject({
          result: { revoked: true },
        });
        expect(await host.security.rules(WORKSPACE)).toEqual([]);
        expect((await call(host, 'task-2', subjectOf(TOOL_A, 'one'))).asked).toBe(true);
      },
      { pluginCatalog: CATALOG, pluginContributions: registry },
    );
  });
});
