/**
 * **安全中心能不能直接建一条规则。**
 *
 * 此前只有两条路：把一条已有规则复制到另一个作用域，或从一条审计记录派生——
 * 也就是说**必须先撞上一次审批**才配得出规则。用户的原话是"在安全中心也可以配置规则，
 * 如放开所有 bash 操作"，那正是这条路缺的东西。
 *
 * 判据落在**交给端口的那条规则长什么样**，不落在表单里有几个控件。
 */
// @vitest-environment jsdom
import { Modal } from 'antd';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SecurityRuleCreate } from '@/features/security/ui/SecurityRuleCreate';

/*
 * **确认框挂在 `document.body` 上，`cleanup()` 够不着它。** 不销的话，下一条用例
 * 一睁眼就看见上一条留下的那个框，点到的 `onOk` 绑的还是上一条的端口桩——
 * 现象是"点了确认却没人保存"，而它与真的没接上一模一样。
 */
afterEach(() => {
  cleanup();
  Modal.destroyAll();
});

function portOf(overrides: Record<string, unknown> = {}) {
  return {
    workspaceId: 'w1',
    saveRule: vi.fn(async () => undefined),
    ...overrides,
  } as never;
}

async function choose(name: string, option: RegExp) {
  await userEvent.click(screen.getByRole('combobox', { name }));
  await waitFor(() => {
    expect(document.querySelectorAll('.ant-select-item-option-content').length).toBeGreaterThan(0);
  });
  const target = [
    ...document.querySelectorAll<HTMLElement>('.ant-select-item-option-content'),
  ].find((one) => option.test(one.textContent ?? ''));
  await userEvent.click(target as HTMLElement);
}

describe('安全中心 · 新建规则', () => {
  it('不依赖任何已有规则，直接建出一条放开整个工具的长期规则', async () => {
    const port = portOf();
    render(<SecurityRuleCreate port={port} allowHighRisk onSaved={vi.fn()} />);

    await userEvent.type(screen.getByRole('textbox', { name: '工具' }), 'Bash');
    await userEvent.click(screen.getByRole('button', { name: '保存规则' }));

    await waitFor(() => {
      expect((port as { saveRule: ReturnType<typeof vi.fn> }).saveRule).toHaveBeenCalled();
    });
    const [rule] = (port as { saveRule: { mock: { calls: unknown[][] } } }).saveRule.mock
      .calls[0] as [Record<string, unknown>];
    expect(rule).toMatchObject({
      effect: 'allow',
      scope: 'workspace',
      enabled: true,
      matcher: { kind: 'tool', toolId: 'Bash', sandboxMode: 'workspace-write' },
    });
  });

  /*
   * **用户级 + 允许，要先过宿主那道确认闸。**
   *
   * 宿主对这个组合会回 `CONFIRMATION_REQUIRED`（`security-rpc.ts`），而这张表此前把
   * `confirmed` 恒填 `true`——那道闸对它永远不触发。后果：一次点击就能建出
   * 「所有工作区 · Bash 一律不再询问」的永久允许规则，而它是全仓最宽的一档匹配器。
   *
   * 同一页里既有的复制流程对同一组合是弹窗、拿到确认才传 `true`（`SecurityRulesPane`），
   * 这里照它。判据落在**交给端口的第二个参数**上，不落在弹窗长什么样。
   */
  it('用户级允许规则先弹确认，点掉就什么都不保存', async () => {
    const port = portOf();
    render(<SecurityRuleCreate port={port} allowHighRisk onSaved={vi.fn()} />);

    await choose('作用域', /用户级/);
    await userEvent.type(screen.getByRole('textbox', { name: '工具' }), 'Bash');
    await userEvent.click(screen.getByRole('button', { name: '保存规则' }));

    await waitFor(() => {
      expect(document.querySelector('.ant-modal-confirm-btns')).not.toBeNull();
    });
    expect((port as { saveRule: ReturnType<typeof vi.fn> }).saveRule).not.toHaveBeenCalled();
  });

  it('确认之后才保存，且带着那次确认交下去', async () => {
    const port = portOf();
    render(<SecurityRuleCreate port={port} allowHighRisk onSaved={vi.fn()} />);

    await choose('作用域', /用户级/);
    await userEvent.type(screen.getByRole('textbox', { name: '工具' }), 'Bash');
    await userEvent.click(screen.getByRole('button', { name: '保存规则' }));
    await waitFor(() => {
      expect(document.querySelector('.ant-modal-confirm-btns')).not.toBeNull();
    });
    await userEvent.click(
      document.querySelector('.ant-modal-confirm-btns .ant-btn-primary') as Element,
    );

    await waitFor(() => {
      expect((port as { saveRule: ReturnType<typeof vi.fn> }).saveRule).toHaveBeenCalled();
    });
    const call = (port as { saveRule: { mock: { calls: unknown[][] } } }).saveRule.mock.calls[0];
    expect(call?.[1]).toBe(true);
  });

  /*
   * **别的组合不该被这道闸挡住**：工作区级的允许、以及任何拒绝规则，
   * 宿主本来就直接收——多弹一次窗只是让用户多点一次。
   */
  it.each([
    ['工作区级的允许', /工作区级/, /允许/],
    ['用户级的拒绝', /用户级/, /拒绝/],
  ])('%s 不弹确认，直接保存', async (_label, scope, effect) => {
    const port = portOf();
    render(<SecurityRuleCreate port={port} allowHighRisk onSaved={vi.fn()} />);

    await choose('作用域', scope);
    await choose('效果', effect);
    await userEvent.type(screen.getByRole('textbox', { name: '工具' }), 'Bash');
    await userEvent.click(screen.getByRole('button', { name: '保存规则' }));

    await waitFor(() => {
      expect((port as { saveRule: ReturnType<typeof vi.fn> }).saveRule).toHaveBeenCalled();
    });
    expect(document.querySelector('.ant-modal-confirm-btns')).toBeNull();
    const call = (port as { saveRule: { mock: { calls: unknown[][] } } }).saveRule.mock.calls[0];
    expect(call?.[1]).toBe(false);
  });

  it('选得了拒绝、用户级与另一个沙箱模式', async () => {
    const port = portOf();
    render(<SecurityRuleCreate port={port} allowHighRisk onSaved={vi.fn()} />);

    await choose('效果', /拒绝/);
    await choose('作用域', /用户级/);
    await choose('沙箱模式', /只读/);
    await userEvent.type(screen.getByRole('textbox', { name: '工具' }), 'Bash');
    await userEvent.click(screen.getByRole('button', { name: '保存规则' }));

    await waitFor(() => {
      expect((port as { saveRule: ReturnType<typeof vi.fn> }).saveRule).toHaveBeenCalled();
    });
    const [rule] = (port as { saveRule: { mock: { calls: unknown[][] } } }).saveRule.mock
      .calls[0] as [Record<string, unknown>];
    expect(rule).toMatchObject({
      effect: 'deny',
      scope: 'user',
      matcher: { kind: 'tool', sandboxMode: 'read-only' },
    });
  });

  /*
   * **没开高风险长期授权时整个表单不出现**，并说明去哪儿开。
   * 摆一个填得完、保存必被存储层拒掉的表单，比不摆更糟。
   */
  it('未开启高风险长期授权时不提供这张表', () => {
    render(<SecurityRuleCreate port={portOf()} allowHighRisk={false} onSaved={vi.fn()} />);

    expect(screen.queryByRole('button', { name: '保存规则' })).toBeNull();
  });

  it('工具名为空时不提交', async () => {
    const port = portOf();
    render(<SecurityRuleCreate port={port} allowHighRisk onSaved={vi.fn()} />);

    await userEvent.click(screen.getByRole('button', { name: '保存规则' }));

    expect((port as { saveRule: ReturnType<typeof vi.fn> }).saveRule).not.toHaveBeenCalled();
  });

  /*
   * 保存失败**保留输入**并就地说明原因——重填一遍是这条路上最没必要的惩罚。
   */
  it('保存失败时保留输入并显示原因', async () => {
    const port = portOf({
      saveRule: vi.fn(async () => {
        throw new Error('高风险长期授权尚未启用');
      }),
    });
    render(<SecurityRuleCreate port={port} allowHighRisk onSaved={vi.fn()} />);

    await userEvent.type(screen.getByRole('textbox', { name: '工具' }), 'Bash');
    await userEvent.click(screen.getByRole('button', { name: '保存规则' }));

    expect(await screen.findByText(/高风险长期授权尚未启用/)).toBeTruthy();
    expect(screen.getByRole('textbox', { name: '工具' })).toHaveProperty('value', 'Bash');
  });
});
