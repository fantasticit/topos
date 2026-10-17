import { loadAppShortcuts } from '@/features/preferences/data/shortcut-storage.js';
import { shortcutMatches } from '@/features/preferences/model/app-shortcuts.js';
import { afterEach, expect, it } from 'vitest';

afterEach(() => localStorage.clear());

it('旧配置保留自定义按键，同时补齐新增操作并可触发设置', () => {
  localStorage.setItem(
    'topos.app-shortcuts.v1',
    JSON.stringify({ newTask: 'modifier|KeyK', toggleSidebar: 'none' }),
  );
  const loaded = loadAppShortcuts();
  expect(loaded.newTask).toBe('modifier|KeyK');
  expect(loaded.toggleSidebar).toBe('none');
  expect(
    shortcutMatches(loaded.openSettings, {
      code: 'Comma',
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
    }),
  ).toBe(true);
});

it('旧自定义组合优先于新增操作的默认组合', () => {
  localStorage.setItem('topos.app-shortcuts.v1', JSON.stringify({ newTask: 'modifier|Comma' }));
  const loaded = loadAppShortcuts();
  expect(loaded.newTask).toBe('modifier|Comma');
  expect(loaded.openSettings).toBe('none');
});

it('旧持久化 id 的自定义绑定迁到会话文件面板的新 id', () => {
  localStorage.setItem(
    'topos.app-shortcuts.v1',
    JSON.stringify({ toggleArtifacts: 'modifier|shift|KeyJ' }),
  );
  const loaded = loadAppShortcuts();
  expect(loaded.toggleSessionFiles).toBe('modifier|shift|KeyJ');
  expect('toggleArtifacts' in loaded).toBe(false);
});

it('新 id 已有用户设置时不被旧 id 覆盖', () => {
  localStorage.setItem(
    'topos.app-shortcuts.v1',
    JSON.stringify({ toggleArtifacts: 'modifier|shift|KeyJ', toggleSessionFiles: 'none' }),
  );
  expect(loadAppShortcuts().toggleSessionFiles).toBe('none');
});
