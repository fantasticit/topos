import { describe, expect, it } from 'vitest';
import { parseSidebarSection, sidebarDeclarationOf } from '@/index.js';
const item = { key: 'row-a', title: '资源条目', input: { selection: 'row-a' } };
describe('侧栏分区公开契约', () => {
  it('接受两个独立所有者使用的相同机制，不解释输入', () => {
    expect(sidebarDeclarationOf({ method: 'items.read', order: 1 })).not.toBeNull();
    expect(sidebarDeclarationOf({ method: 'entries.read', order: 2 })).not.toBeNull();
    expect(
      parseSidebarSection({
        items: [item],
        actions: [{ key: 'new', title: '新建', input: { action: 'new' } }],
      })?.items[0]?.input,
    ).toEqual({ selection: 'row-a' });
  });
  it('头像只接受受限的内嵌图片，时间戳与导航载荷分别保留', () => {
    const avatar = 'data:image/png;base64,AAAA';
    const parsed = parseSidebarSection({ items: [{ ...item, avatar, updatedAt: 1 }], actions: [] });
    expect(parsed?.items[0]).toMatchObject({ avatar, updatedAt: 1, input: item.input });
    for (const value of [
      'javascript:alert(1)',
      'data:image/svg+xml;base64,AAAA',
      `data:image/png;base64,${'A'.repeat(131072)}`,
    ]) {
      expect(parseSidebarSection({ items: [{ ...item, avatar: value }], actions: [] })).toBeNull();
    }
    expect(parseSidebarSection({ items: [{ ...item, updatedAt: -1 }], actions: [] })).toBeNull();
  });
  it('拒绝重复身份、越界载荷、无效计数和额外声明键', () => {
    expect(parseSidebarSection({ items: [item, item], actions: [] })).toBeNull();
    expect(
      parseSidebarSection({ items: [{ ...item, input: { text: 'a'.repeat(5000) } }], actions: [] }),
    ).toBeNull();
    expect(parseSidebarSection({ items: [{ ...item, unread: -1 }], actions: [] })).toBeNull();
    expect(sidebarDeclarationOf({ method: 'items.read', order: -1 })).toBeNull();
    expect(sidebarDeclarationOf({ method: 'items.read', order: 1, extra: true })).toBeNull();
  });
});

describe('侧栏分区清单声明', () => {
  it('只允许运行期路由声明分区', async () => {
    const { surfacesOf } = await import('@/surface-declaration.js');
    const surface = {
      id: 'fixture-home',
      title: '资源',
      icon: 'folder',
      slot: 'route',
      layout: 'page',
      entry: 'dist/page.js',
      lifecycle: 'runtime',
      sidebarSection: { method: 'items.read', order: 1 },
    };
    expect(surfacesOf([surface])[0]?.sidebarSection).toEqual({ method: 'items.read', order: 1 });
    expect(() => surfacesOf([{ ...surface, slot: 'settings' }])).toThrow();
    expect(() =>
      surfacesOf([{ ...surface, sidebarSection: { method: 'items.read', order: -1 } }]),
    ).toThrow();
  });
});

it('行菜单保留抽屉目标和所有者输入，拒绝重复动作与非法呈现方式', () => {
  const action = {
    key: 'edit',
    title: '资料设置',
    presentation: 'drawer',
    input: { record: 'one' },
  };
  const value = (actions: unknown[]) => ({ items: [{ ...item, actions }], actions: [] });
  expect(parseSidebarSection(value([action]))?.items[0]?.actions).toEqual([action]);
  expect(parseSidebarSection(value([action, action]))).toBeNull();
  expect(parseSidebarSection(value([{ ...action, presentation: 'script' }]))).toBeNull();
});

it('准备会话的控制请求保留所有者载荷，拒绝非法方法与越界输入', () => {
  const openSession = { method: 'items.open', input: { id: 'one' } };
  const value = (openSession: unknown) => ({ items: [{ ...item, openSession }], actions: [] });
  expect(parseSidebarSection(value(openSession))?.items[0]?.openSession).toEqual(openSession);
  expect(parseSidebarSection(value({ ...openSession, method: '../other' }))).toBeNull();
  expect(
    parseSidebarSection(value({ ...openSession, input: { text: 'a'.repeat(5000) } })),
  ).toBeNull();
});
