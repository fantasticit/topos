import { describe, expect, it, vi } from 'vitest';
import type { SummonKind, SummonRef } from '@topos/core/protocol';
import { createSummonController } from '@/ui/summon-controller.js';

const owner = '@topos/plugin-subagent';
const ref: SummonRef = { kind: 'expert', id: 'designer' };
const scope = { workspaceId: 'w1', sessionId: 's1' };
const listing = {
  experts: [{ ...ref, lead: 'agent', members: [], skills: [] }],
  teams: [{ kind: 'team', id: 'company', lead: 'lead', members: [] }],
};
function fixture(kind: SummonKind = 'expert', reply?: unknown) {
  let selected: unknown = null;
  const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method.endsWith('.list')) {
      return listing;
    }
    if (method.endsWith('.current')) {
      return { summoned: reply ?? selected };
    }
    if (method.endsWith('.select')) {
      selected = { kind: params?.kind, id: params?.id };
    }
    if (method.endsWith('.clear')) {
      selected = null;
    }
    return {};
  });
  const ensure = vi.fn(async () => scope);
  const controller = createSummonController(owner, kind, {
    control: { call },
    sessions: { ensure },
  });
  controller.setScope(scope.workspaceId, scope.sessionId);
  return { controller, call, ensure };
}

describe('所属插件的目录与当前选择', () => {
  it('按canonical owner与工作区读取目录', async () => {
    const { controller, call } = fixture();
    await controller.refreshCatalog();
    expect(call).toHaveBeenCalledWith(`${owner}.list`, { workspaceId: 'w1' });
  });
  it('两个owner只读取各自类别，不把同id混为同一对象', async () => {
    const expert = fixture();
    const team = fixture('team');
    await Promise.all([expert.controller.refreshCatalog(), team.controller.refreshCatalog()]);
    expect(expert.controller.snapshot().cards.map((card) => card.id)).toEqual(['designer']);
    expect(team.controller.snapshot().cards.map((card) => card.id)).toEqual(['company']);
  });
  it('工作区尚未确定时不发读取', async () => {
    const { controller, call } = fixture();
    controller.setScope('', 's1');
    await Promise.all([controller.refreshCatalog(), controller.refreshCurrent()]);
    expect(call).not.toHaveBeenCalled();
  });
  it('缺省工作区同样不发送目录和当前选择读取', async () => {
    const { controller, call } = fixture();
    controller.setScope(undefined, 's1');
    await Promise.all([controller.refreshCatalog(), controller.refreshCurrent()]);
    expect(call).not.toHaveBeenCalled();
  });
  it('重新打开目录重新取数', async () => {
    const { controller, call } = fixture();
    await controller.refreshCatalog();
    await controller.refreshCatalog();
    expect(call).toHaveBeenCalledTimes(2);
  });
  it('目录失败抛出并暴露错误，不伪装空目录成功', async () => {
    const { controller, call } = fixture();
    call.mockRejectedValueOnce(new Error('read denied'));
    await expect(controller.refreshCatalog()).rejects.toThrow('read denied');
    expect(controller.snapshot().error).toBe('read denied');
  });
  it('重新读取成功后清除上次错误', async () => {
    const { controller, call } = fixture();
    call.mockRejectedValueOnce(new Error('read denied'));
    await controller.refreshCatalog().catch(() => undefined);
    await controller.refreshCatalog();
    expect(controller.snapshot().error).toBeUndefined();
  });
  it('当前选择为null时保持没有选择', async () => {
    const { controller } = fixture();
    await controller.refreshCurrent();
    expect(controller.snapshot().summoned).toBeNull();
  });
  it('当前选择保留kind和id', async () => {
    const { controller, call } = fixture('expert', ref);
    await controller.refreshCurrent();
    expect(controller.snapshot().summoned).toEqual(ref);
    expect(call).toHaveBeenCalledWith(`${owner}.current`, scope);
  });
  it('未知kind不猜测成专家', async () => {
    const { controller } = fixture('expert', { kind: 'unknown', id: ref.id });
    await controller.refreshCurrent();
    expect(controller.snapshot().summoned).toBeNull();
  });
  it('同名团队不是当前owner的专家', async () => {
    const { controller } = fixture('expert', { kind: 'team', id: ref.id });
    await controller.refreshCurrent();
    expect(controller.snapshot().summoned).toBeNull();
  });
  it('尚无会话时不读取空标识', async () => {
    const { controller, call } = fixture();
    controller.setScope('w1', undefined);
    await controller.refreshCurrent();
    expect(call).not.toHaveBeenCalled();
  });
});

describe('显式选择准备会话，不保留宿主待落状态', () => {
  it('选择先准备会话再发canonical select', async () => {
    const { controller, call, ensure } = fixture();
    await controller.select(ref);
    expect(ensure).toHaveBeenCalledWith({ workspaceId: 'w1', fresh: false });
    expect(call).toHaveBeenCalledWith(`${owner}.select`, { ...scope, ...ref });
  });
  it('成功落盘后芯片指向刚选的对象', async () => {
    const { controller } = fixture();
    await controller.select(ref);
    expect(controller.snapshot().summoned).toEqual(ref);
  });
  it('显式取消发clear，不选择空id', async () => {
    const { controller, call } = fixture();
    await controller.select(ref);
    await controller.clear();
    expect(call).toHaveBeenCalledWith(`${owner}.clear`, scope);
    expect(controller.snapshot().summoned).toBeNull();
  });
  it('没有用户动作时不会自动写入', async () => {
    const { controller, call, ensure } = fixture();
    await controller.refreshCurrent();
    await controller.refreshCatalog();
    expect(ensure).not.toHaveBeenCalled();
    expect(
      call.mock.calls.every(
        ([method]) => !method.endsWith('.select') && !method.endsWith('.clear'),
      ),
    ).toBe(true);
  });
  it('没有会话也通过通用ensure准备真实会话后写入', async () => {
    const { controller, call } = fixture();
    controller.setScope('w1', undefined);
    await controller.select(ref);
    expect(call).toHaveBeenCalledWith(`${owner}.select`, { ...scope, ...ref });
  });
  it('会话准备失败时拒绝，不发空标识控制写入', async () => {
    const { controller, call, ensure } = fixture();
    ensure.mockRejectedValueOnce(new Error('running'));
    await expect(controller.select(ref)).rejects.toThrow('running');
    expect(call).not.toHaveBeenCalled();
  });
  it('尚未连接宿主时显式选择可见拒绝，不留下虚假芯片', async () => {
    const controller = createSummonController(owner, 'expert', {});
    await expect(controller.select(ref)).rejects.toThrow();
    expect(controller.snapshot().summoned).toBeNull();
  });
  it('失败不会因订阅者重读快照而反复重试', async () => {
    const { controller, call } = fixture();
    const subscriber = vi.fn(() => controller.snapshot());
    controller.subscribe(subscriber);
    call.mockRejectedValueOnce(new Error('denied'));
    await expect(controller.select(ref)).rejects.toThrow('denied');
    for (let index = 0; index < 10; index += 1) {
      controller.snapshot();
    }
    expect(call).toHaveBeenCalledTimes(1);
    expect(controller.snapshot().summoned).toBeNull();
  });
  it('配置另一类对象必须拒绝，不绕过owner代理', async () => {
    const { controller, call } = fixture();
    await expect(controller.select({ kind: 'team', id: 'company' })).rejects.toThrow();
    expect(call).not.toHaveBeenCalled();
  });
});
