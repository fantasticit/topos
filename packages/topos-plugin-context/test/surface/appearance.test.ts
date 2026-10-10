// @vitest-environment jsdom
/**
 * 用量界面跟随 App 外观的那一半：明暗档、字体、字号三项各自独立生效，读不到或取值不合法时
 * 保持缺省（不写任何东西），而 App 的缺省正文字体落回本界面自己的缺省栈。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { applyAppearance } from '@/surface/appearance';

const root = () => document.documentElement;

afterEach(() => {
  delete root().dataset.scheme;
  root().style.removeProperty('--font');
  root().style.removeProperty('--type-size');
});

describe('applyAppearance', () => {
  it('三项合法取值都落到根节点上', () => {
    applyAppearance({ appearance: { scheme: 'dark', font: 'Inter', typeSize: 15 } });

    expect(root().dataset.scheme).toBe('dark');
    expect(root().style.getPropertyValue('--font')).toBe('Inter');
    expect(root().style.getPropertyValue('--type-size')).toBe('15px');
  });

  it('读不到外观时一项都不写', () => {
    for (const value of [undefined, null, 'dark', {}, { appearance: null }, { appearance: 1 }]) {
      applyAppearance(value);
    }

    expect(root().dataset.scheme).toBeUndefined();
    expect(root().style.getPropertyValue('--font')).toBe('');
    expect(root().style.getPropertyValue('--type-size')).toBe('');
  });

  it('不合法的单项被逐项忽略，不连累其它项', () => {
    applyAppearance({ appearance: { scheme: 'sepia', font: '  ', typeSize: 0 } });
    applyAppearance({ appearance: { typeSize: Number.POSITIVE_INFINITY, font: 3 } });

    expect(root().dataset.scheme).toBeUndefined();
    expect(root().style.getPropertyValue('--font')).toBe('');
    expect(root().style.getPropertyValue('--type-size')).toBe('');

    applyAppearance({ appearance: { scheme: 'light', typeSize: 'big' } });
    expect(root().dataset.scheme).toBe('light');
    expect(root().style.getPropertyValue('--type-size')).toBe('');
  });

  it('App 的缺省正文字体不覆盖本界面的缺省栈', () => {
    applyAppearance({ appearance: { font: 'ui-sans-serif, system-ui, sans-serif' } });

    expect(root().style.getPropertyValue('--font')).toBe('');
  });
});
