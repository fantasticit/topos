import { describe, expect, it, vi } from 'vitest';

import { createPresentationRegistry } from '@/index.js';

const owner = '@topos/plugin-probe';
const icon = `${owner}:calendar-clock`;
const geometry = { paths: ['M 2 2 L 22 22'] };
const tool = { label: '探针', tone: 'cyan', icon, output: 'plain' as const };

describe('归属明确的纯数据图标', () => {
  it('冻结拷贝几何数据，按 owner 撤销且旧释放句柄不能删除重装图标', () => {
    const registry = createPresentationRegistry();
    const source = { paths: [...geometry.paths] };
    const off = registry.register(owner, { icons: { [icon]: source }, tools: { probe: tool } });
    source.paths.length = 0;
    expect(registry.icon(icon)?.paths).toEqual(geometry.paths);
    expect(Object.isFrozen(registry.icon(icon)?.paths)).toBe(true);
    registry.disposeOwner(owner);
    expect(registry.icon(icon)).toBeUndefined();
    registry.register(owner, { icons: { [icon]: geometry } });
    off();
    expect(registry.icon(icon)?.owner).toBe(owner);
  });

  it('图标冲突使整个批次失败，不留下其它呈现贡献', () => {
    const registry = createPresentationRegistry();
    registry.register(owner, { icons: { [icon]: geometry } });
    expect(() =>
      registry.register(owner, { icons: { [icon]: geometry }, tools: { probe: tool } }),
    ).toThrow();
    expect(registry.tool('probe')).toBeUndefined();
    expect(registry.icon(icon)?.owner).toBe(owner);
  });

  it('不能认领其它 owner 的图标，也不能冒充宿主兼容 token', () => {
    const registry = createPresentationRegistry();
    for (const key of ['other:calendar-clock', 'puzzle', `${owner}:`]) {
      expect(() => registry.register(owner, { icons: { [key]: geometry } })).toThrow();
    }
  });

  it('拒绝跨 owner 引用及悬空的命名空间引用', () => {
    const registry = createPresentationRegistry();
    registry.register('other', { icons: { 'other:clock': geometry } });
    for (const key of ['other:clock', icon]) {
      expect(() =>
        registry.register(owner, { tools: { probe: { ...tool, icon: key } } }),
      ).toThrow();
      expect(registry.tool('probe')).toBeUndefined();
    }
  });

  it('所有呈现入口共用同批图标，正常 token 保留；未知 token 每批仅报告一次', () => {
    const warning = vi.fn();
    const registry = createPresentationRegistry({
      hostIconKeys: ['puzzle'],
      onIconWarning: warning,
    });
    registry.register(owner, {
      icons: { [icon]: geometry },
      tools: {
        probe: tool,
        unknown: { ...tool, icon: 'unknown' },
        known: { ...tool, icon: 'puzzle' },
      },
      assignees: { probe: { label: '执行者', tone: 'cyan', icon } },
      processKinds: { probe: { label: '过程', icon: 'unknown' } },
      toolPatterns: [{ ...tool, prefix: 'probe__', separator: '__', labelPrefix: '探针' }],
    });
    expect(registry.assignee('probe')?.icon).toBe(icon);
    expect(registry.tool('probe__server__run')?.icon).toBe(icon);
    expect(registry.tool('known')?.icon).toBe('puzzle');
    expect(warning).toHaveBeenCalledTimes(1);
    expect(warning).toHaveBeenCalledWith(owner, 'unknown');
  });

  it('告警出口失败不影响呈现注册及释放，失败事务不发送告警', () => {
    const warning = vi.fn(() => {
      throw new Error('出口失败');
    });
    const registry = createPresentationRegistry({ hostIconKeys: [], onIconWarning: warning });
    const off = registry.register(owner, { tools: { probe: { ...tool, icon: 'unknown' } } });
    expect(registry.tool('probe')?.owner).toBe(owner);
    expect(() =>
      registry.register(owner, { tools: { probe: { ...tool, icon: 'other' } } }),
    ).toThrow();
    expect(warning).toHaveBeenCalledTimes(1);
    off();
    expect(registry.tool('probe')).toBeUndefined();
  });

  it('不执行路径 getter，不接受稀疏路径数组', () => {
    const registry = createPresentationRegistry();
    const getter = vi.fn(() => 'M 0 0');
    const paths = ['M 0 0'];
    Object.defineProperty(paths, '0', { get: getter });
    expect(() => registry.register(owner, { icons: { [icon]: { paths } } })).toThrow();
    expect(getter).not.toHaveBeenCalled();
    expect(() =>
      registry.register(owner, { icons: { [icon]: { paths: Array<string>(1) } } }),
    ).toThrow();
  });

  it.each([
    { paths: [] },
    { paths: Array.from({ length: 33 }, () => 'M 0 0') },
    { paths: [`M ${'1 '.repeat(4096)}`] },
    { paths: ['<script>alert(1)</script>'] },
    { paths: ['M 0 0'], href: 'https://localhost' },
    { paths: ['M 0 0'], onload: () => undefined },
    { paths: ['M 0 0 L Infinity 2'] },
    { paths: ['M 0 0 L 1e309 2'] },
    { paths: ['M 0 0 L 1000001 2'] },
    { paths: ['M 0 0 L NaN 2'] },
    { paths: ['M 0 0 L 2'] },
    { paths: ['M 0 0 A -2 2 0 0 1 2 2'] },
    { paths: ['M 0 0 A 2 2 0 2 1 2 2'] },
    { paths: ['M,, 0 0'] },
  ])('拒绝越界或非几何图标 %#', (invalid) => {
    const registry = createPresentationRegistry();
    expect(() => registry.register(owner, { icons: { [icon]: invalid } })).toThrow();
  });
});
