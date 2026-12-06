/**
 * 设置项级搜索（U27）：命中设置项 → 跳到所在页，控件获得焦点并描边 1.2 秒；
 * 减少动态效果时描边保持到焦点离开。判据是焦点落点与描边标记，不断言文案。
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { SettingsRow } from '@topos/ui/v6.js';
import { SettingsShell } from '@/app/composition/SettingsShell.js';
import { SETTINGS_ITEM_FLASH_MS } from '@/app/composition/settings-item-search.js';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function GeneralFixture() {
  return (
    <SettingsRow searchId="autostart" title="自动启动">
      <button type="button" role="switch" aria-checked="false" data-fixture-control="autostart">
        开关
      </button>
    </SettingsRow>
  );
}

function Fixture() {
  const [tab, setTab] = useState('other');
  return (
    <SettingsShell
      open
      tab={tab}
      nav={[
        {
          id: 'preferences',
          title: '',
          items: [
            {
              key: 'general',
              title: '常规',
              description: '',
              items: [{ id: 'autostart', title: '自动启动', keywords: ['开机', '常用'] }],
            },
            { key: 'other', title: '其他', description: '' },
          ],
        },
      ]}
      pages={[
        {
          id: 'general',
          title: '常规',
          description: '',
          group: 'preferences',
          component: GeneralFixture,
        },
        {
          id: 'other',
          title: '其他',
          description: '',
          group: 'preferences',
          component: () => null,
        },
      ]}
      retained={null}
      renderPage={() => null}
      onClose={vi.fn()}
      onPick={(next) => setTab(next)}
    />
  );
}

const search = () => document.querySelector<HTMLInputElement>('input[type="search"]')!;
const control = () => document.querySelector<HTMLElement>('[data-fixture-control="autostart"]');
const type = (value: string) => fireEvent.change(search(), { target: { value } });

function reducedMotion(matches: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: matches && query === '(prefers-reduced-motion: reduce)',
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

it('关键词命中设置项：结果带所在页；Enter 跳页并聚焦控件，描边 1.2 秒后撤下', () => {
  reducedMotion(false);
  render(<Fixture />);
  type('开机');
  expect(document.querySelector('[data-settings-search-item="general:autostart"]')).not.toBeNull();
  fireEvent.keyDown(search(), { key: 'Enter' });
  expect(document.activeElement).toBe(control());
  expect(control()?.hasAttribute('data-settings-flash')).toBe(true);
  act(() => {
    vi.advanceTimersByTime(SETTINGS_ITEM_FLASH_MS + 10);
  });
  expect(control()?.hasAttribute('data-settings-flash')).toBe(false);
});

it('减少动态效果时描边不随时间撤下，焦点离开才撤', () => {
  reducedMotion(true);
  render(<Fixture />);
  type('自动启动');
  fireEvent.keyDown(search(), { key: 'Enter' });
  act(() => {
    vi.advanceTimersByTime(SETTINGS_ITEM_FLASH_MS * 3);
  });
  expect(control()?.hasAttribute('data-settings-flash')).toBe(true);
  fireEvent.blur(control()!);
  expect(control()?.hasAttribute('data-settings-flash')).toBe(false);
});

it('↓ 在设置项与页面两组结果间移动，Enter 跳到选中的页面', () => {
  reducedMotion(false);
  render(<Fixture />);
  /* 「常」同时命中设置项（关键词）与「常规」页：先设置项、后页面。 */
  type('常');
  const active = () => document.querySelector('[data-search-active="true"]');
  expect(active()?.getAttribute('data-settings-search-item')).toBe('general:autostart');
  fireEvent.keyDown(search(), { key: 'ArrowDown' });
  expect(active()?.getAttribute('data-settings-pane')).toBe('general');
  fireEvent.keyDown(search(), { key: 'Enter' });
  /* 跳的是页面，不是设置项：页面已挂载，但焦点不被抢到控件上。 */
  expect(control()).not.toBeNull();
  expect(document.activeElement).not.toBe(control());
});

it('什么都没命中时给出空态，不留空白', () => {
  reducedMotion(false);
  render(<Fixture />);
  type('不存在的设置');
  expect(document.querySelector('[data-settings-search-empty]')).not.toBeNull();
  expect(document.querySelector('[data-settings-search-results]')).toBeNull();
});
