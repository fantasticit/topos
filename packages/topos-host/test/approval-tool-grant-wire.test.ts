/**
 * **「本次任务内这个工具不再逐条问」在真机上真的生效了没有。**
 *
 * 单测证明得了策略函数，证明不了这条链接上了：候选生成 → 用户选中 → 落成一条会话事件
 * → 下一次调用读回来 → 不再询问。中间任何一环断掉，现象都是"点了不管用"，
 * 而那与"根本没给这一档"在屏幕上不可分辨。
 *
 * 判据落在**下一条不一样的命令**上——同一条命令本来就被精确规则挡住了，
 * 拿它做判据的话，这条用例在按工具那一档整个不存在时也会绿。
 */
import { createHash } from 'node:crypto';

import { expect, it } from 'vitest';
import { openSessionContext } from '@topos/core';
import { createApprovalGate } from '@topos/core/extension';
import type { ApprovalSubject } from '@topos/core';

import { openWorkspace, withHost } from '@/../test/support.js';

const SANDBOX = 'workspace-write' as const;

function subjectOf(command: string, toolName = 'Bash'): ApprovalSubject {
  return {
    callId: command,
    toolName,
    effect: 'process',
    input: { command },
    target: {
      kind: 'command',
      shell: 'bash',
      cwd: '/ws',
      sandboxMode: SANDBOX,
      commandHash: createHash('sha256').update(command).digest('hex'),
    },
    sandboxMode: SANDBOX,
    requiresApproval: true,
  };
}

it('选中「本次任务内不再询问这个工具」之后，同一会话的下一条命令不再询问', async () => {
  await withHost(async (host) => {
    await openWorkspace(host, 'grants');
    const workspace = await host.workspaceOf('grants');
    const session = openSessionContext(workspace, { sessionId: 'run-1' });
    const policyFor = () =>
      host.security.policyFor({ workspaceId: 'grants', unattended: false, session: session.log });

    let offered: string | undefined;
    const interactive = createApprovalGate({
      policy: policyFor(),
      permission: async (request) => {
        const candidate = request.candidates?.find(
          (one) => one.action === 'allow' && one.matcher?.kind === 'tool',
        );
        offered = candidate?.id;
        return {
          type: 'permission',
          decision: 'allowed-once',
          candidateId: candidate?.id ?? 'missing',
        };
      },
    });

    const first = await interactive.authorize(subjectOf('ls -la'));

    expect(offered).toBeDefined();
    expect(first.decision).toBe('allowed-once');

    /*
     * **换一条命令，且换一个不会再问的闸门**：这一次若还要问，`permission` 会再被叫到；
     * 用一个只会抛错的应答器，"其实又问了一次"就不会伪装成通过。
     */
    const later = createApprovalGate({
      policy: policyFor(),
      permission: async () => {
        throw new Error('这一次不该再问');
      },
    });
    const second = await later.authorize(subjectOf('git status --short'));

    expect(second.decisionSource).toBe('allow-rule');
  });
});

it('换一个工具照旧要问——那一档只放行它自己', async () => {
  await withHost(async (host) => {
    await openWorkspace(host, 'grants');
    const workspace = await host.workspaceOf('grants');
    const session = openSessionContext(workspace, { sessionId: 'run-2' });
    const policyFor = () =>
      host.security.policyFor({ workspaceId: 'grants', unattended: false, session: session.log });

    const granting = createApprovalGate({
      policy: policyFor(),
      permission: async (request) => ({
        type: 'permission',
        decision: 'allowed-once',
        candidateId:
          request.candidates?.find((one) => one.matcher?.kind === 'tool')?.id ?? 'missing',
      }),
    });
    await granting.authorize(subjectOf('ls -la'));

    let askedAgain = false;
    const other = createApprovalGate({
      policy: policyFor(),
      permission: async () => {
        askedAgain = true;
        return { type: 'permission', decision: 'rejected' };
      },
    });
    await other.authorize(subjectOf('ls -la', 'PowerShell'));

    expect(askedAgain).toBe(true);
  });
});

it('选中「当前工作区始终不再询问」之后，换一条会话也不再询问', async () => {
  await withHost(async (host) => {
    await openWorkspace(host, 'standing');
    const workspace = await host.workspaceOf('standing');
    /*
     * 长期那一档要先开高风险长期授权——它是这一档唯一的事前闸门。
     * **它是用户级的**：`readEffectiveApprovalSettings` 只读用户那一份，
     * 工作区级写了不生效（写在工作区上会得到一条静默无效的设置）。
     */
    await host.security.writeSettings(undefined, 'user', {
      allowHighRiskPersistentGrants: true,
    });
    const first = openSessionContext(workspace, { sessionId: 'run-1' });
    const granting = createApprovalGate({
      policy: host.security.policyFor({
        workspaceId: 'standing',
        unattended: false,
        session: first.log,
      }),
      permission: async (request) => ({
        type: 'permission',
        decision: 'allowed-once',
        candidateId:
          request.candidates?.find(
            (one) => one.matcher?.kind === 'tool' && one.scope === 'workspace',
          )?.id ?? 'missing',
      }),
    });
    const granted = await granting.authorize(subjectOf('ls -la'));
    expect(granted.decision).toBe('allowed-once');

    /*
     * **换一条会话**：会话级规则住在会话日志里，跨会话必然失效。
     * 这条判据因此同时钉住"落成的是工作区级规则"和"它真的被下一次运行读到了"。
     */
    const later = openSessionContext(workspace, { sessionId: 'run-2' });
    const next = createApprovalGate({
      policy: host.security.policyFor({
        workspaceId: 'standing',
        unattended: false,
        session: later.log,
      }),
      permission: async () => {
        throw new Error('这一次不该再问');
      },
    });

    expect((await next.authorize(subjectOf('git status --short'))).decisionSource).toBe(
      'allow-rule',
    );
  });
});
