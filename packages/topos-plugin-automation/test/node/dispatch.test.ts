import { describe, expect, it, vi } from 'vitest';
import {
  automationRefOfSessionId,
  automationSessionIdOf,
  createAutomationDispatch,
  type AutomationAgentHost,
} from '@/node/dispatch';
import type { AutomationTask } from '@/types';

const NOW = 1_700_000_000_000;
const WINDOW = { startEpochMs: NOW, idempotencyKey: `sched.v1:daily-report:${NOW}` };
const TASK: AutomationTask = {
  taskId: 'daily-report',
  name: '每日汇总',
  enabled: true,
  workspaceId: 'w1',
  modelProfileId: 'selected',
  prompt: '汇总进展',
  approvedMode: 'workspace-write',
  timeZone: 'UTC',
  graceSeconds: 300,
  effectiveRange: { fromDate: null, untilDate: null },
  trigger: { kind: 'once', atEpochMs: NOW },
};

describe('交付策略由插件解释，宿主只提供运行事实端口', () => {
  it('稳定标识可反解含连字符的任务名，非自动会话不误认', () => {
    expect(automationRefOfSessionId(automationSessionIdOf('daily-report', NOW))).toEqual({
      taskId: 'daily-report',
      windowStartEpochMs: NOW,
    });
    for (const value of ['manual', 'auto-', 'auto-x', 'auto--1', 'auto-x-bad']) {
      expect(automationRefOfSessionId(value)).toBeUndefined();
    }
  });
  it('先建会话与资产选择、再盯结局、最后提交完整预批准', async () => {
    const order: string[] = [];
    const submit = vi.fn<AutomationAgentHost['submit']>(async () => {
      order.push('submit');
    });
    const host: AutomationAgentHost = {
      createSession: vi.fn(async () => {
        order.push('session');
      }),
      prepareAssetSelection: vi.fn(async () => {
        order.push('selection');
      }),
      submit,
    };
    const expectOutcome = vi.fn(() => {
      order.push('expect');
    });
    const forget = vi.fn();
    const summon = { kind: 'expert' as const, id: 'writer' };
    await createAutomationDispatch(host, { expect: expectOutcome, forget })(
      { ...TASK, summon },
      WINDOW,
    );
    const sessionId = automationSessionIdOf(TASK.taskId, NOW);
    expect(order).toEqual(['session', 'selection', 'expect', 'submit']);
    expect(host.createSession).toHaveBeenCalledWith(sessionId, 'w1');
    expect(host.prepareAssetSelection).toHaveBeenCalledWith('w1', sessionId, summon);
    expect(submit).toHaveBeenCalledWith(
      sessionId,
      TASK.prompt,
      TASK.approvedMode,
      'selected',
      expect.objectContaining({ approvedMode: 'workspace-write', allowedViolations: [] }),
    );
    expect(forget).not.toHaveBeenCalled();
  });
  it('提交失败必须撤销结局等待并保留原始错误', async () => {
    const error = new Error('端口失败');
    const forget = vi.fn();
    await expect(
      createAutomationDispatch(
        {
          createSession: async () => undefined,
          submit: async () => {
            throw error;
          },
        },
        { expect: vi.fn(), forget },
      )(TASK, WINDOW),
    ).rejects.toBe(error);
    expect(forget).toHaveBeenCalledWith(automationSessionIdOf(TASK.taskId, NOW));
  });
  it('无工作区不猜目录，无资产端口不忽略用户选择，非法权限不自行放行', async () => {
    const host: AutomationAgentHost = {
      createSession: vi.fn(async () => undefined),
      submit: vi.fn(async () => undefined),
    };
    const dispatch = createAutomationDispatch(host);
    await expect(dispatch({ ...TASK, workspaceId: '' }, WINDOW)).rejects.toMatchObject({
      code: 'AUTOMATION_TASK_NO_WORKSPACE',
    });
    const { workspaceId: _, ...unbound } = TASK;
    expect(_).toBe('w1');
    await expect(dispatch(unbound, WINDOW)).rejects.toMatchObject({
      code: 'AUTOMATION_TASK_NO_WORKSPACE',
    });
    expect(host.createSession).not.toHaveBeenCalled();
    await expect(
      dispatch({ ...TASK, summon: { kind: 'expert', id: 'writer' } }, WINDOW),
    ).rejects.toMatchObject({ code: 'AUTOMATION_SUMMON_UNAVAILABLE' });
    await expect(
      dispatch(
        { ...TASK, approvedMode: 'danger-full-access' } as unknown as AutomationTask,
        WINDOW,
      ),
    ).rejects.toMatchObject({ code: 'AUTOMATION_TASK_BAD_PREAPPROVAL', rpcCode: -32602 });
    expect(host.submit).not.toHaveBeenCalled();
    await dispatch(TASK, WINDOW);
    expect(host.submit).toHaveBeenCalledTimes(1);
  });
});
