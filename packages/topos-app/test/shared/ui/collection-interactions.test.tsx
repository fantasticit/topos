import { BackHeading } from '@topos/ui/shared/ui/BackButton.js';
import { CollectionSearchHost } from '@topos/ui/shared/ui/CollectionSearch.js';
import { useState } from 'react';
import userEvent from '@testing-library/user-event';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { CollectionShell } from '@topos/ui/v6.js';

afterEach(cleanup);
function Fixture() {
  const [query, setQuery] = useState('');
  const [detail, setDetail] = useState(false);
  return (
    <CollectionShell
      title="资源"
      headingPresentation="hidden"
      searchPresentation="expandable"
      query={query}
      onQuery={setQuery}
      status="ready"
      detail={
        detail
          ? {
              content: <button onClick={() => setDetail(false)}>关闭详情</button>,
              onBack: () => setDetail(false),
            }
          : undefined
      }
    >
      <button onClick={() => setDetail(true)}>打开条目</button>
    </CollectionShell>
  );
}
it('展开搜索聚焦，组合输入与重复按键不退出，Esc清空并收起归还焦点', () => {
  render(<Fixture />);
  const trigger = screen.getByRole('button', { name: '搜索资源' });
  expect(screen.queryByRole('searchbox')).toBeNull();
  fireEvent.click(trigger);
  const search = screen.getByRole('searchbox');
  expect(document.activeElement).toBe(search);
  fireEvent.change(search, { target: { value: 'fixture-query' } });
  fireEvent.keyDown(search, { key: 'Escape', isComposing: true });
  expect(search).toHaveProperty('value', 'fixture-query');
  fireEvent.keyDown(search, { key: 'Escape', repeat: true });
  expect(screen.queryByRole('searchbox')).not.toBeNull();
  fireEvent.keyDown(search, { key: 'Escape' });
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});
it('详情返回保持集合查询并归还条目焦点', async () => {
  render(<Fixture />);
  fireEvent.click(screen.getByRole('button', { name: '搜索资源' }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'fixture-query' } });
  const item = screen.getByRole('button', { name: '打开条目' });
  item.focus();
  fireEvent.click(item);
  fireEvent.click(screen.getByRole('button', { name: '关闭详情' }));
  await waitFor(() => expect(document.activeElement).toBe(item));
  expect(screen.getByRole('searchbox')).toHaveProperty('value', 'fixture-query');
});

it('搜索投影到页头后只保留一个入口，查询与焦点仍由集合管理', () => {
  const host = document.createElement('header');
  document.body.append(host);
  const view = render(
    <CollectionSearchHost.Provider value={host}>
      <Fixture />
    </CollectionSearchHost.Provider>,
  );
  const trigger = screen.getByRole('button', { name: '搜索资源' });
  expect(host.contains(trigger)).toBe(true);
  expect(view.container.querySelector('header')?.hidden).toBe(true);
  fireEvent.click(trigger);
  expect(host.contains(screen.getByRole('searchbox'))).toBe(true);
  expect(document.activeElement).toBe(screen.getByRole('searchbox'));
  fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' });
  expect(document.activeElement).toBe(trigger);
  view.unmount();
  expect(host.childElementCount).toBe(0);
  host.remove();
});
it('大标题只让箭头响应返回和键盘聚焦，标题保持独立', () => {
  let returned = 0;
  render(<BackHeading onClick={() => returned++}>设置</BackHeading>);
  const heading = screen.getByRole('heading');
  const button = screen.getByRole('button', { name: '返回' });
  expect(button.contains(heading)).toBe(false);
  fireEvent.click(heading);
  expect(returned).toBe(0);
  button.focus();
  expect(document.activeElement).toBe(button);
  fireEvent.click(button);
  expect(returned).toBe(1);
});

it('关闭按钮在空值也可用，清空查询并收起，放大镜可再次切换', async () => {
  const user = userEvent.setup();
  render(<Fixture />);
  const trigger = screen.getByRole('button', { name: '搜索资源' });
  await user.click(trigger);
  await user.click(screen.getByRole('button', { name: '关闭搜索' }));
  expect(screen.queryByRole('searchbox')).toBeNull();
  await user.click(trigger);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'query' } });
  await user.click(screen.getByRole('button', { name: '清除并关闭搜索' }));
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  await user.click(trigger);
  expect(screen.getByRole('searchbox')).toHaveProperty('value', '');
  await user.click(trigger);
  expect(screen.queryByRole('searchbox')).toBeNull();
});
it('组外失焦时空值收起，有查询保持展开，组内切换焦点不关闭', () => {
  render(<Fixture />);
  fireEvent.click(screen.getByRole('button', { name: '搜索资源' }));
  fireEvent.blur(screen.getByRole('searchbox'), {
    relatedTarget: screen.getByRole('button', { name: '打开条目' }),
  });
  expect(screen.queryByRole('searchbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '搜索资源' }));
  const search = screen.getByRole('searchbox');
  fireEvent.blur(search, { relatedTarget: screen.getByRole('button', { name: '关闭搜索' }) });
  expect(screen.queryByRole('searchbox')).not.toBeNull();
  fireEvent.change(search, { target: { value: 'query' } });
  fireEvent.blur(search, { relatedTarget: screen.getByRole('button', { name: '打开条目' }) });
  expect(screen.getByRole('searchbox')).toHaveProperty('value', 'query');
});
