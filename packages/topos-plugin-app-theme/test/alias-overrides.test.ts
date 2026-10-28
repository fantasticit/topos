import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { pickThemeExtras, themeExtrasProblem } from '@/schema.js';
import { readUserSkin, writeUserSkin } from '@/store.js';
import { userThemesLocation } from '@/user-themes.js';

const readable = {
  aliases: {
    background: { light: '#FFFFFF', dark: '#101010' },
    foreground: { light: '#111111', dark: '#F5F5F5' },
    card: { light: '#F8F8F8', dark: '#1B1B1B' },
    muted: { light: '#E8E8E8', dark: '#282828' },
    subtle: { light: '#555555', dark: '#B5B5B5' },
  },
};

describe('第三方语义色覆盖', () => {
  it('同时提供亮暗值与可读前景时可注册', () => {
    expect(themeExtrasProblem(readable)).toBeUndefined();
    expect(pickThemeExtras(readable).aliases).toEqual(readable.aliases);
  });

  it('拒绝结构 token 与不完整的亮暗对', () => {
    expect(
      themeExtrasProblem({ aliases: { 'radius-card': { light: '#FFFFFF', dark: '#000000' } } }),
    ).toContain('radius-card');
    expect(themeExtrasProblem({ aliases: { background: { light: '#FFFFFF' } } })).toContain(
      'background.dark',
    );
  });

  it('拒绝降低文本对比度的覆盖', () => {
    const aliases = { ...readable.aliases, foreground: { light: '#EFEFEF', dark: '#F5F5F5' } };
    expect(themeExtrasProblem({ aliases })).toContain('对比度');
  });

  it('拒绝只覆盖局部底色而遗漏其他文字与底色组合', () => {
    const home = mkdtempSync(join(tmpdir(), 'topos-alias-partial-'));
    const location = userThemesLocation({ home }, 'local');
    try {
      for (const aliases of [
        {
          background: { light: '#101010', dark: '#101010' },
          foreground: { light: '#FFFFFF', dark: '#FFFFFF' },
        },
        { card: { light: '#101010', dark: '#101010' } },
        { ...readable.aliases, card: { light: '#101010', dark: '#1B1B1B' } },
        { ...readable.aliases, subtle: { light: '#C0C0C0', dark: '#B5B5B5' } },
      ]) {
        expect(() =>
          writeUserSkin(location, {
            schemaVersion: 1,
            id: 'partial-alias',
            name: '局部覆盖',
            origin: 'user',
            appearance: 'light',
            hero: null,
            colors: {
              accent: '#111111',
              secondary: '#555555',
              surface: '#FFFFFF',
              text: '#111111',
            },
            aliases,
          }),
        ).toThrow();
      }
      expect(readUserSkin(location, 'partial-alias')).toBeUndefined();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('经主题包写盘与读取保留成对覆盖', () => {
    const home = mkdtempSync(join(tmpdir(), 'topos-alias-'));
    const location = userThemesLocation({ home }, 'local');
    try {
      writeUserSkin(location, {
        schemaVersion: 1,
        id: 'alias-test',
        name: '语义色',
        origin: 'user',
        appearance: 'light',
        hero: null,
        colors: { accent: '#111111', secondary: '#555555', surface: '#FFFFFF', text: '#111111' },
        ...readable,
      });
      expect(readUserSkin(location, 'alias-test')?.aliases).toEqual(readable.aliases);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
