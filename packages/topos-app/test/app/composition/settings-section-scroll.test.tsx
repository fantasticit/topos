import { readFileSync } from 'node:fs';
import styles from '@/app/composition/app-settings.module.css';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { SettingsShell } from '@/app/composition/SettingsShell.js';
import { UsageCenter } from '@/features/diagnostics/ui/UsageCenter.js';

afterEach(cleanup);
function SettingsFixture() {
  const [section, setSection] = useState<string>();
  return (
    <SettingsShell
      open
      tab="usage"
      section={section}
      nav={[
        {
          id: 'preferences',
          title: '',
          items: [{ key: 'usage', title: '使用情况', description: '' }],
        },
      ]}
      pages={[
        {
          id: 'usage',
          title: '使用情况',
          description: '',
          group: 'preferences',
          keywords: [],
          component: UsageCenter,
        },
      ]}
      retained={null}
      renderPage={() => null}
      onClose={vi.fn()}
      onPick={(_tab, next) => setSection(next)}
    />
  );
}
it('页内分区切换不把正文当锚点滚动，页标题仍在滚动区之外', () => {
  const view = render(<SettingsFixture />);
  const scroll = view.container.querySelector<HTMLElement>('[data-settings-scroll]')!;
  scroll.scrollTop = 128;
  fireEvent.scroll(scroll);
  const target = view.container.querySelector<HTMLElement>('[data-settings-section="details"]')!;
  target.getBoundingClientRect = () => ({ top: 320 }) as DOMRect;
  fireEvent.click(view.getAllByRole('tab')[1]!);
  expect(scroll.scrollTop).toBe(128);
  expect(scroll.contains(view.container.querySelector('[data-settings-header]'))).toBe(false);
  expect(
    view.container
      .querySelector('[data-settings-page-tabs]')
      ?.contains(view.getAllByRole('tab')[1]!),
  ).toBe(true);
});

it('分区栏在唯一设置内容滚动区内吸顶，正文轨道允许收缩', () => {
  const source = readFileSync('src/app/composition/app-settings.module.css', 'utf8');
  const sheet = document.createElement('style');
  sheet.textContent = source
    .replaceAll('.content', `.${styles.content}`)
    .replaceAll('.page', `.${styles.page}`);
  document.head.append(sheet);
  try {
    const view = render(<SettingsFixture />);
    const scroll = view.container.querySelector<HTMLElement>('[data-settings-scroll]')!;
    const tabs = view.container.querySelector<HTMLElement>('[data-settings-page-tabs]')!;
    expect(getComputedStyle(scroll).overflowY).toBe('auto');
    expect(getComputedStyle(tabs).position).toBe('sticky');
    expect(getComputedStyle(tabs).top).toBe('0px');
    expect(getComputedStyle(scroll.firstElementChild!).gridTemplateColumns).toBe('minmax(0, 1fr)');
  } finally {
    sheet.remove();
  }
});
