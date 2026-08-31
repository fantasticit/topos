import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useAutomation, type AutomationOps } from '@/ui/use-automation.js';
import { emptyAutomation } from '@/ui/automation-view.js';
import { automationDraftOf, type AutomationTaskFields } from '@/ui/automation-draft.js';
import { AUTOMATION_UI_ROUTE } from '@/ui/identity.js';
import type { AutomationBridge } from '@/ui/contracts.js';
afterEach(cleanup);
const fields: AutomationTaskFields = {
  name: 'task',
  enabled: true,
  workspaceId: 'w',
  prompt: 'prompt',
  approvedMode: 'workspace-write',
  timeZone: 'UTC',
  graceSeconds: 30,
  effectiveRange: { fromDate: null, untilDate: null },
  trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
};
function fixture(over: Partial<AutomationOps> = {}) {
  const bridge = { call: async () => ({}) } as AutomationBridge;
  const ops: AutomationOps = {
    read: vi.fn(async () => fields),
    save: vi.fn(async () => fields),
    remove: vi.fn(async () => undefined),
    newTaskId: () => 'new-task',
    timeZone: () => 'UTC',
    ...over,
  };
  const load = vi.fn(async () => emptyAutomation()),
    dispatch = vi.fn();
  const view = renderHook(() =>
    useAutomation(bridge, AUTOMATION_UI_ROUTE, emptyAutomation(), dispatch, [], load, ops),
  );
  return { view, ops, load, bridge, dispatch };
}
it('新建、修改、保存及回执更新保持编辑页且区分真实改动', async () => {
  const { view, ops, bridge } = fixture();
  act(() => view.result.current.onNew?.());
  expect(view.result.current.editing?.existing).toBe(false);
  act(() => view.result.current.editing?.onChange(automationDraftOf(fields)));
  await act(async () => {
    await view.result.current.editing?.onSubmit(fields);
  });
  expect(ops.save).toHaveBeenCalledWith(bridge, 'new-task', fields);
  expect(view.result.current.editing?.saved).toBe(true);
  act(() => view.result.current.editing?.onChange(automationDraftOf(fields)));
  expect(view.result.current.editing?.saved).toBe(true);
  act(() =>
    view.result.current.editing?.onChange({ ...automationDraftOf(fields), prompt: 'changed' }),
  );
  expect(view.result.current.editing?.saved).toBe(false);
  act(() => view.result.current.editing?.onClose());
  expect(view.result.current.editing).toBeUndefined();
});
it('编辑读完整文档，列表开关只改enabled并重取', async () => {
  const { view, ops, bridge, load } = fixture();
  await act(async () => view.result.current.onEdit?.('a'));
  expect(view.result.current.editing?.draft.prompt).toBe('prompt');
  const before = load.mock.calls.length;
  await act(async () => view.result.current.onSetEnabled?.('a', false));
  expect(ops.save).toHaveBeenCalledWith(bridge, 'a', { ...fields, enabled: false });
  expect(load.mock.calls.length).toBeGreaterThan(before);
});
it('删除其他任务保留编辑页，删除当前任务关闭编辑页', async () => {
  const { view } = fixture();
  await act(async () => view.result.current.onEdit?.('a'));
  await act(async () => view.result.current.onDelete?.('b'));
  expect(view.result.current.editing).toBeDefined();
  await act(async () => view.result.current.onDelete?.('a'));
  expect(view.result.current.editing).toBeUndefined();
});
it.each(['read', 'save', 'remove'] as const)(
  '%s失败留在当前页面错误状态且可恢复',
  async (method) => {
    const failure = vi.fn().mockRejectedValue(new Error('failure'));
    const { view } = fixture({ [method]: failure });
    if (method === 'save') {
      act(() => view.result.current.onNew?.());
      await act(async () => {
        expect(await view.result.current.editing?.onSubmit(fields)).toBeNull();
      });
    } else if (method === 'read') {
      await act(async () => view.result.current.onEdit?.('a'));
    } else {
      await act(async () => view.result.current.onDelete?.('a'));
    }
    expect(view.result.current.actionError).toBe('failure');
    act(() => view.result.current.onNew?.());
    expect(view.result.current.actionError).toBeUndefined();
  },
);
it('禁用控制能力仍可显示任务，未连接时不暴露无效操作', async () => {
  const bridge = { call: async () => ({}) } as AutomationBridge;
  const dispatch = vi.fn();
  const view = renderHook(
    ({ connected }) =>
      useAutomation(
        connected ? bridge : undefined,
        AUTOMATION_UI_ROUTE,
        emptyAutomation(),
        dispatch,
        [{ id: 'automation', enabled: false }],
        async () => {
          throw 'failed';
        },
      ),
    { initialProps: { connected: true } },
  );
  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ automation: expect.objectContaining({ error: 'failed' }) }),
    ),
  );
  expect(view.result.current.capabilityDisabled).toBe(true);
  view.rerender({ connected: false });
  expect(view.result.current.onRefresh).toBeUndefined();
  expect(view.result.current.onNew).toBeUndefined();
});
it('保存无回执时不伪造草稿，并保留后续编辑操作', async () => {
  const { view } = fixture({ save: async () => null });
  act(() => view.result.current.onNew?.());
  await act(async () => {
    expect(await view.result.current.editing?.onSubmit(fields)).toBeNull();
  });
  act(() => view.result.current.editing?.onChange(automationDraftOf(fields)));
  expect(view.result.current.editing?.saved).toBe(false);
});
