/**
 * 设置页「已授权的网站」的行为（本 change 初稿 v1 的 S6）：界面经真实的 control 读平台给的
 * 审批规则端口；只列工作区与任务范围的允许规则；点「撤销授权」先出确认对话框，确认后才以那一行
 * 的句柄撤销，成功该行消失，失败该行保留并在页面顶部提示。定位元素用数据属性与可访问名称，
 * 不断言文案。
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApprovalMatcher } from '@topos/core';
import type {
  PluginControlContext,
  PluginToolApprovalAccess,
  PluginToolApprovalRule,
} from '@topos/plugin-node-api';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { createApprovalsControl } from '@/approvals-control.js';
import { SITES_METHODS, SITES_REVOKE } from '@/settings-methods.js';
import { BrowserSettings } from '@/surface/BrowserSettings.js';
import { REVOKE } from '@/surface/browser-status.js';

afterEach(cleanup);

const AVAILABLE = {
  available: true,
  name: 'Google Chrome',
  executable: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  source: 'standard',
};
const VIEW = { revision: 1, executable: '', sitePolicy: 'interactions', status: AVAILABLE };

const site = (protocol: string, host: string, port: number): ApprovalMatcher => ({
  kind: 'network',
  protocol,
  host,
  port,
});

function rule(
  id: string,
  extra: Partial<PluginToolApprovalRule> & Pick<PluginToolApprovalRule, 'scope'>,
): PluginToolApprovalRule {
  return {
    id,
    effect: 'allow',
    matcher: site('http', '127.0.0.1', 8080),
    toolName: 'browser_automation',
    createdAt: '2026-12-01T00:00:00.000Z',
    ...extra,
  };
}

const WORKSPACE = { id: 'w1', name: 'w-name' };
const TASK_RULE = rule('handle-task', {
  scope: 'session',
  workspace: WORKSPACE,
  session: { id: 's1', title: 't-title' },
  createdAt: '2026-12-02T00:00:00.000Z',
});
const WORKSPACE_RULE = rule('handle-workspace', {
  scope: 'workspace',
  workspace: WORKSPACE,
  matcher: site('http', 'localhost', 3000),
  createdAt: '2026-12-01T00:00:00.000Z',
});

type RevokeAnswer = (id: string) => Promise<boolean>;

/**
 * 挂上设置页：设置读取答「可用」，「已授权的网站」两个方法交给真实的 control，
 * 它从上下文里取端口（`undefined` 即宿主没给）。
 */
function mount(
  rules: readonly PluginToolApprovalRule[] | undefined,
  answer: RevokeAnswer = async () => true,
) {
  let current = rules === undefined ? undefined : [...rules];
  const revoke = vi.fn(async (id: string) => {
    const ok = await answer(id);
    if (ok && current !== undefined) {
      current = current.filter((one) => one.id !== id);
    }
    return ok;
  });
  const port: PluginToolApprovalAccess | undefined =
    current === undefined ? undefined : { list: async () => current ?? [], revoke };
  const control = createApprovalsControl();
  const context = { toolApprovals: port } as unknown as PluginControlContext;
  const callControl = vi.fn(async (method: string, params?: Record<string, unknown>) =>
    (SITES_METHODS as readonly string[]).includes(method)
      ? control.handle(context, method, params ?? {})
      : VIEW,
  );
  render(<BrowserSettings client={{ callControl } as unknown as PluginSurfaceClient} />);
  const revokeCalls = () => callControl.mock.calls.filter(([method]) => method === SITES_REVOKE);
  return { revoke, revokeCalls };
}

/** 一个由测试决定何时结束的答复。 */
function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const pickAll = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const pick = (selector: string) => document.querySelector<HTMLElement>(selector);
const rows = () => pickAll('[data-browser-site-grant]');
const rowIds = () => rows().map((one) => one.getAttribute('data-browser-site-grant'));
const revokeButtonOf = (row: HTMLElement) =>
  row.querySelector<HTMLElement>('[data-browser-site-revoke]')!;
const confirmButton = () => pick('[data-browser-site-confirm]');
const cancelButton = () => pick('[data-browser-site-cancel]');
const emptyHint = () => pick('[data-browser-sites-empty]');
const revokeFailed = () => pick('[data-browser-site-revoke-failed]');
const sitesGroup = () => pick('[data-browser-sites]');

async function listed(count: number): Promise<HTMLElement[]> {
  await waitFor(() => expect(rows()).toHaveLength(count));
  return rows();
}

/** 点某一行的「撤销授权」并等确认对话框出现。 */
async function openConfirm(row: HTMLElement): Promise<void> {
  fireEvent.click(revokeButtonOf(row));
  await waitFor(() => expect(confirmButton()).not.toBeNull());
}

describe('已授权的网站：列表', () => {
  it('端口给工作区、任务各一条 → 两行，按授权时间新的在前，各带范围；确认撤销第一行 → 以那一行的句柄撤销、该行消失', async () => {
    const { revoke } = mount([WORKSPACE_RULE, TASK_RULE]);
    const [first, second] = await listed(2);
    expect(rowIds()).toEqual(['handle-task', 'handle-workspace']);
    expect(first!.getAttribute('data-browser-site-scope')).toBe('task');
    expect(second!.getAttribute('data-browser-site-scope')).toBe('workspace');
    expect(within(first!).getByRole('button', { name: REVOKE })).toBe(revokeButtonOf(first!));

    await openConfirm(first!);
    fireEvent.click(confirmButton()!);
    await waitFor(() => expect(rowIds()).toEqual(['handle-workspace']));
    expect(revoke).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledWith('handle-task');
    expect(revokeFailed()).toBeNull();
  });

  it('拒绝规则、用户级规则、不是站点的目标、没有标题的任务都不显示', async () => {
    mount([
      WORKSPACE_RULE,
      rule('deny-workspace', { scope: 'workspace', workspace: WORKSPACE, effect: 'deny' }),
      rule('deny-task', { ...TASK_RULE, id: 'deny-task', effect: 'deny' }),
      rule('user-level', { scope: 'user' }),
      rule('not-a-site', {
        scope: 'workspace',
        workspace: WORKSPACE,
        matcher: { kind: 'path', root: '/tmp', access: 'read' },
      }),
      rule('untitled-task', { scope: 'session', workspace: WORKSPACE, session: { id: 's2' } }),
    ]);
    await listed(1);
    expect(rowIds()).toEqual(['handle-workspace']);
  });

  it('没有授权时是空态，没有任何撤销按钮', async () => {
    mount([]);
    await waitFor(() => expect(emptyHint()).not.toBeNull());
    expect(rows()).toHaveLength(0);
    expect(pick('[data-browser-site-revoke]')).toBeNull();
  });

  it('只有用户级与拒绝规则时同样是空态', async () => {
    mount([rule('user-level', { scope: 'user' }), { ...WORKSPACE_RULE, effect: 'deny' }]);
    await waitFor(() => expect(emptyHint()).not.toBeNull());
    expect(rows()).toHaveLength(0);
  });

  it('端口缺席（宿主没给）：走本页的读取失败提示，不显示空态', async () => {
    mount(undefined);
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByRole('button')).not.toBeNull();
    expect(emptyHint()).toBeNull();
    expect(rows()).toHaveLength(0);
    expect(sitesGroup()).toBeNull();
  });
});

describe('已授权的网站：撤销', () => {
  it('点「撤销授权」只出确认对话框，不调 control；焦点落在取消上', async () => {
    const { revoke, revokeCalls } = mount([WORKSPACE_RULE, TASK_RULE]);
    const [first] = await listed(2);
    await openConfirm(first!);
    // 确认与取消在一个对话框里，不就地挂在行上（就地气泡会翻到上方盖住上一行）。
    const dialog = screen.getByRole('dialog');
    expect(dialog.contains(confirmButton())).toBe(true);
    expect(dialog.contains(cancelButton())).toBe(true);
    expect(first!.contains(confirmButton())).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(cancelButton()));
    expect(revokeCalls()).toHaveLength(0);
    expect(revoke).not.toHaveBeenCalled();
  });

  it('取消：对话框关掉，什么都不发生，焦点还给触发按钮', async () => {
    const { revokeCalls } = mount([WORKSPACE_RULE, TASK_RULE]);
    const [first] = await listed(2);
    await openConfirm(first!);
    fireEvent.click(cancelButton()!);
    await waitFor(() => expect(confirmButton()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(revokeButtonOf(rows()[0]!)));
    expect(revokeCalls()).toHaveLength(0);
    expect(rows()).toHaveLength(2);
  });

  it('Esc 等于取消：对话框关掉，焦点还给触发按钮', async () => {
    const { revokeCalls } = mount([WORKSPACE_RULE, TASK_RULE]);
    const [first] = await listed(2);
    await openConfirm(first!);
    await waitFor(() => expect(document.activeElement).toBe(cancelButton()));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape', code: 'Escape', keyCode: 27 });
    await waitFor(() => expect(confirmButton()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(revokeButtonOf(rows()[0]!)));
    expect(revokeCalls()).toHaveLength(0);
  });

  it('撤销成功后焦点落到下一行的按钮；撤完最后一行即空态，焦点落在空态上', async () => {
    mount([WORKSPACE_RULE, TASK_RULE]);
    const [first] = await listed(2);
    await openConfirm(first!);
    fireEvent.click(confirmButton()!);
    await waitFor(() => expect(rowIds()).toEqual(['handle-workspace']));
    await waitFor(() => expect(document.activeElement).toBe(revokeButtonOf(rows()[0]!)));

    await openConfirm(rows()[0]!);
    fireEvent.click(confirmButton()!);
    await waitFor(() => expect(emptyHint()).not.toBeNull());
    expect(rows()).toHaveLength(0);
    await waitFor(() => expect(document.activeElement).toBe(emptyHint()));
  });

  it.each([
    ['端口答没有撤销', async () => false],
    [
      '调用本身失败',
      async () => {
        throw new Error('unreachable');
      },
    ],
  ])(
    '撤销失败（%s）：该行保留，页面顶部出带图标与重新读取的提示，焦点还给那一行的按钮',
    async (_name, answer) => {
      mount([WORKSPACE_RULE, TASK_RULE], answer);
      const [first] = await listed(2);
      await openConfirm(first!);
      fireEvent.click(confirmButton()!);
      await waitFor(() => expect(revokeFailed()).not.toBeNull());
      expect(revokeFailed()!.getAttribute('role')).toBe('alert');
      expect(revokeFailed()!.querySelector('svg')).not.toBeNull();
      expect(rowIds()).toEqual(['handle-task', 'handle-workspace']);
      await waitFor(() => expect(confirmButton()).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(revokeButtonOf(rows()[0]!)));
    },
  );

  it('撤销失败后「重新读取」重新列出，提示收起；再撤一次成功', async () => {
    let attempt = 0;
    const { revoke } = mount([WORKSPACE_RULE, TASK_RULE], async () => attempt++ > 0);
    const [first] = await listed(2);
    await openConfirm(first!);
    fireEvent.click(confirmButton()!);
    await waitFor(() => expect(revokeFailed()).not.toBeNull());
    fireEvent.click(within(revokeFailed()!).getByRole('button'));
    await waitFor(() => expect(revokeFailed()).toBeNull());
    await listed(2);

    await openConfirm(rows()[0]!);
    fireEvent.click(confirmButton()!);
    await waitFor(() => expect(rowIds()).toEqual(['handle-workspace']));
    expect(revoke).toHaveBeenCalledTimes(2);
  });

  it('撤销在途时确定按钮进入加载态，再点不重复撤销', async () => {
    const answer = pending<boolean>();
    const { revoke } = mount([WORKSPACE_RULE, TASK_RULE], () => answer.promise);
    const [first] = await listed(2);
    await openConfirm(first!);
    fireEvent.click(confirmButton()!);
    await waitFor(() => expect(revoke).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(confirmButton()?.getAttribute('aria-busy')).toBe('true'));
    fireEvent.click(confirmButton()!);
    expect(revoke).toHaveBeenCalledTimes(1);
    answer.resolve(true);
    await waitFor(() => expect(rowIds()).toEqual(['handle-workspace']));
    expect(revoke).toHaveBeenCalledTimes(1);
  });
});
