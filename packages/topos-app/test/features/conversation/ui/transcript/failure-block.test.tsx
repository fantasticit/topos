/**
 * U01：失败块各状态可达——重试重发失败那一轮原指令、断连时禁用、修改密钥直达该来源、
 * 选择其他模型打开输入框菜单（没有菜单时退到模型设置）、原始信息默认收起。
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { noticeFields } from '@/features/conversation/model/transcript/notice-fields.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { FailureBlock } from '@/features/conversation/ui/transcript/FailureBlock.js';
import {
  usePublishFailureRecovery,
  type ComposerRecoverySource,
} from '@/features/conversation/ui/transcript/failure-recovery-context.js';
import { modelSourceOfSection } from '@/features/models/model/index.js';

afterEach(cleanup);

const origin = { sourceKey: 'src-a', sourceTitle: '来源甲', model: 'm-1' };

function failureRow(category: string): GuiRow {
  return {
    id: 'fail',
    kind: 'notice',
    frozen: true,
    seq: 3,
    ...noticeFields({
      type: 'run.finished',
      status: 'error',
      error: { code: 'X', message: '401 bad key', category, origin },
    }),
  };
}

function rowsWith(failure: GuiRow): GuiRow[] {
  return [
    { id: 'u0', kind: 'text', role: 'user', frozen: true, seq: 0, text: '更早的一句' },
    { id: 'a0', kind: 'text', role: 'assistant', frozen: true, seq: 1, text: '好' },
    { id: 'u1', kind: 'text', role: 'user', frozen: true, seq: 2, text: '整理安装步骤' },
    failure,
  ];
}

function Composer(props: Partial<ComposerRecoverySource> & { rows: readonly GuiRow[] }) {
  usePublishFailureRecovery({
    connected: true,
    send: async () => undefined,
    openModelMenu: () => true,
    openSettings: () => undefined,
    ...props,
  });
  return null;
}

function mount(category: string, source: Partial<ComposerRecoverySource> = {}) {
  const row = failureRow(category);
  const view = render(
    <>
      <Composer rows={rowsWith(row)} {...source} />
      <FailureBlock row={row} times="" />
    </>,
  );
  const action = (name: string) =>
    view.container.querySelector<HTMLButtonElement>(`[data-recovery-action="${name}"]`);
  return { view, action };
}

describe('失败块', () => {
  it('「重试」把失败那一轮的原指令（不是更早的那句）交给输入框发送', async () => {
    const send = vi.fn(async () => undefined);
    const { action } = mount('rate-limit', { send });
    await act(async () => {
      fireEvent.click(action('retry')!);
    });
    expect(send).toHaveBeenCalledWith('整理安装步骤');
  });

  it('重试进行中再点不重复提交', async () => {
    let finish: () => void = () => undefined;
    const send = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const { action } = mount('network', { send });
    await act(async () => {
      fireEvent.click(action('retry')!);
      fireEvent.click(action('retry')!);
    });
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => finish());
  });

  it('后台服务断连时「重试」禁用并就地说明，不发送', async () => {
    const send = vi.fn(async () => undefined);
    const { view, action } = mount('network', { send, connected: false });
    expect(action('retry')?.disabled).toBe(true);
    expect(view.container.querySelector('[data-recovery-offline]')).not.toBeNull();
    await act(async () => {
      fireEvent.click(action('retry')!);
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('「修改密钥」打开该来源的编辑，「打开模型设置」只定位该来源', () => {
    const openSettings = vi.fn();
    const auth = mount('auth', { openSettings });
    fireEvent.click(auth.action('edit-key')!);
    expect(modelSourceOfSection(openSettings.mock.calls[0]?.[0])).toEqual({
      sourceKey: 'src-a',
      edit: true,
    });
    cleanup();
    const quota = mount('quota-exhausted', { openSettings });
    expect(quota.action('retry')).toBeNull();
    fireEvent.click(quota.action('model-settings')!);
    expect(modelSourceOfSection(openSettings.mock.calls[1]?.[0])).toEqual({
      sourceKey: 'src-a',
      edit: false,
    });
  });

  it('「选择其他模型」打开输入框的模型菜单；菜单不在时退到模型设置', () => {
    const openModelMenu = vi.fn(() => false);
    const openSettings = vi.fn();
    const { action } = mount('not-found', { openModelMenu, openSettings });
    fireEvent.click(action('pick-model')!);
    expect(openModelMenu).toHaveBeenCalledTimes(1);
    expect(openSettings).toHaveBeenCalledTimes(1);
  });

  it('原始信息默认收起，开关展开后可见；标题以 alert 播报', () => {
    const { view } = mount('auth');
    const body = view.container.querySelector<HTMLElement>('[data-recovery-raw="body"]')!;
    expect(body.hidden).toBe(true);
    const toggle = view.container.querySelector<HTMLElement>('[data-recovery-raw="toggle"]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(body.hidden).toBe(false);
    expect(view.getAllByRole('alert')).toHaveLength(1);
  });

  it('没有输入框登记时不摆任何下一步按钮', () => {
    const row = failureRow('auth');
    const view = render(<FailureBlock row={row} times="" />);
    expect(view.container.querySelector('[data-recovery-action]')).toBeNull();
  });
});
