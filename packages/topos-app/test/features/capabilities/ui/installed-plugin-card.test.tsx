import { BrandIconProvider } from '@topos/ui/shared/ui/BrandIcon.js';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { InstalledPluginCard } from '@/features/capabilities/ui/InstalledPluginCard.js';
import type { CapabilityRow } from '@/platform/host/contracts/capability-listings.js';

const row = {
  id: 'fixture-extension',
  version: '1.0.0',
  digest: 'sha256:abc',
  source: 'bundled' as const,
  state: 'active' as const,
  capability: { title: '示例插件', description: '扩展当前任务', icon: null },
  surfaces: [],
};
const capability: CapabilityRow = {
  id: 'fixture',
  packageName: row.id,
  title: row.capability.title,
  enabled: true,
  selfEnabled: true,
};
afterEach(cleanup);
it('可切换条目提交真实启停，标题仍能打开详情', async () => {
  const toggle = vi.fn().mockResolvedValue(undefined);
  const detail = vi.fn();
  render(
    <InstalledPluginCard
      row={row}
      capabilities={[capability]}
      rejections={[]}
      onDetail={detail}
      onSetEnabled={toggle}
    />,
  );
  fireEvent.click(screen.getByRole('switch'));
  await waitFor(() => expect(toggle).toHaveBeenCalledWith(row.id, false));
  fireEvent.click(screen.getByRole('button', { name: row.capability.title }));
  expect(detail).toHaveBeenCalledTimes(1);
});
it.each([
  { pinned: '必备能力' },
  { requiredBy: ['fixture-parent'] },
  { lockedBy: 'FIXTURE_POLICY' },
  { blockedBy: 'fixture-dependency' },
])('受约束条目只能进入管理，不提交启停 %#', (restriction) => {
  const toggle = vi.fn();
  const detail = vi.fn();
  render(
    <InstalledPluginCard
      row={row}
      capabilities={[{ ...capability, ...restriction }]}
      rejections={[]}
      onDetail={detail}
      onSetEnabled={toggle}
    />,
  );
  const control = screen.queryByRole('switch');
  if (control) {
    expect(control).toHaveProperty('disabled', true);
    fireEvent.click(control);
  }
  fireEvent.click(screen.getByRole('button', { name: row.capability.title }));
  expect(detail).toHaveBeenCalledTimes(1);
  expect(toggle).not.toHaveBeenCalled();
});

it('需要配置时提供下一步，不显示可误认为已就绪的开关', () => {
  const detail = vi.fn();
  render(
    <InstalledPluginCard
      row={row}
      capabilities={[{ ...capability, needsConfig: '缺少连接配置' }]}
      rejections={[]}
      onDetail={detail}
      onSetEnabled={vi.fn()}
    />,
  );
  expect(screen.queryByRole('switch')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /配\s*置/ }));
  expect(detail).toHaveBeenCalledOnce();
});

it('未连接时连接操作替代启用开关，并进入详情连接流程', async () => {
  const detail = vi.fn();
  const call = vi.fn(async () => ({ state: 'disconnected' }));
  render(
    <InstalledPluginCard
      row={{ ...row, connection: { kind: 'oauth' } }}
      bridge={{ call }}
      capabilities={[capability]}
      rejections={[]}
      onDetail={detail}
      onSetEnabled={vi.fn()}
    />,
  );
  const connect = await screen.findByRole('button', { name: /连\s*接/ });
  await waitFor(() => expect(call).toHaveBeenCalled());
  expect(screen.queryByRole('switch')).toBeNull();
  fireEvent.click(connect);
  expect(detail).toHaveBeenCalledOnce();
});

it('清单符号图标是图标容器的子节点', () => {
  const { container } = render(
    <InstalledPluginCard
      row={{
        ...row,
        capability: { ...row.capability, icon: { kind: 'symbol', name: 'book-open' } },
      }}
      capabilities={[capability]}
      rejections={[]}
      onDetail={vi.fn()}
      onSetEnabled={undefined}
    />,
  );
  const frame = container.querySelector('[data-plugin-icon]');
  expect(frame?.querySelector('svg')).not.toBeNull();
  expect(frame?.querySelector('[data-catalog-glyph]')?.parentElement).toBe(frame);
});

it('品牌图像加载失败后回退线性图标，仍在原图标容器内', () => {
  const seed = 'fixture-brand';
  const { container } = render(
    <BrandIconProvider icons={new Map([[seed, { src: 'data:image/png;base64,AA==' }]])}>
      <InstalledPluginCard
        row={{ ...row, capability: { ...row.capability, icon: { kind: 'brand', name: seed } } }}
        capabilities={[capability]}
        rejections={[]}
        onDetail={vi.fn()}
        onSetEnabled={undefined}
      />
    </BrandIconProvider>,
  );
  const frame = container.querySelector('[data-plugin-icon]')!;
  expect(frame.querySelector('img')).not.toBeNull();
  fireEvent.error(frame.querySelector('img')!);
  expect(frame.querySelector('img')).toBeNull();
  expect(frame.querySelector('svg')).not.toBeNull();
});
