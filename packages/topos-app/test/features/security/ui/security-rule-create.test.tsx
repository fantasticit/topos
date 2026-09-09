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
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SecurityRuleCreate } from '@/features/security/ui/SecurityRuleCreate';

afterEach(cleanup);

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
