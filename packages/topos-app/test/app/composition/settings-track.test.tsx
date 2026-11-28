import { readFileSync } from 'node:fs';
import { render, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SettingsShell } from '@/app/composition/SettingsShell';
import styles from '@/app/composition/app-settings.module.css';

afterEach(cleanup);
it('页头与正文使用相同轨道和水平内边距来源，响应式只修改共用变量', () => {
  const source = readFileSync('src/app/composition/app-settings.module.css', 'utf8');
  for (const selector of ['header', 'content']) {
    const rules = [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(
      (match) => match[1]?.trim() === `.${selector}`,
    );
    const horizontal = rules.flatMap((rule) =>
      [...rule[2]!.matchAll(/padding(?:-inline)?:\s*([^;]+);/g)].map((match) => match[1]!),
    );
    expect(horizontal.some((value) => value.includes('var(--settings-inline-inset)'))).toBe(true);
    expect(horizontal.every((value) => value.includes('var(--settings-inline-inset)'))).toBe(true);
  }
  const view = render(
    <SettingsShell
      open
      tab="page"
      nav={[
        { id: 'preferences', title: '', items: [{ key: 'page', title: '页面', description: '' }] },
      ]}
      pages={[]}
      retained={null}
      renderPage={() => <div data-card />}
      onPick={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  expect(
    view.container
      .querySelector('[data-settings-track="header"]')
      ?.classList.contains(styles.track!),
  ).toBe(true);
  expect(
    view.container.querySelector('[data-card]')?.parentElement?.classList.contains(styles.track!),
  ).toBe(true);
});
