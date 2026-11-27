import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { readDesktopConfig, writeDesktopConfig, desktopConfigFile } from '@/desktop-config.js';
import { dispatchControl } from '@/control.js';
import { createPrivacyController, focusGuardPreference } from '@/desktop-behavior.js';
import { withPreferenceHost } from '@test/preferences-fixture.js';

describe('桌面行为偏好与隐私状态', () => {
  it('真实控制面迁移只生效一次，冲突键拒绝，替换失败保留旧配置与未知字段', async () => {
    await withPreferenceHost(async (host, home) => {
      const call = (method: string, params = {}) =>
        dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
      expect(
        await call('desktop.shortcuts.migrate', {
          bindings: { newTask: 'modifier|KeyN', stopGeneration: 'Escape' },
        }),
      ).toHaveProperty('result');
      await call('desktop.shortcuts.migrate', { bindings: { newTask: 'modifier|KeyA' } });
      expect(readDesktopConfig(home).shortcuts?.bindings.newTask).toBe('modifier|KeyN');
      const conflict = await call('desktop.behavior.save', {
        patch: { shortcuts: { version: 1, bindings: { one: 'F11', two: 'F11' } } },
      });
      expect('error' in conflict).toBe(true);
      const file = desktopConfigFile(home);
      fs.writeFileSync(
        file,
        JSON.stringify({ ...readDesktopConfig(home), unknown: { keep: true } }),
      );
      writeDesktopConfig(home, { startup: { page: 'new-task' } });
      expect(JSON.parse(fs.readFileSync(file, 'utf8')).unknown).toEqual({ keep: true });
      const previous = fs.readFileSync(file, 'utf8');
      const replace = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
        throw new Error('disk');
      });
      try {
        expect(() => writeDesktopConfig(home, { startup: { page: 'resume' } })).toThrow('disk');
      } finally {
        replace.mockRestore();
      }
      expect(fs.readFileSync(file, 'utf8')).toBe(previous);
      expect(fs.readdirSync(path.dirname(file))).toEqual(['config.json']);
    });
  });
  it('偏好持久化保留其他配置，请求值和当前值分离', async () => {
    await withPreferenceHost(async (_host, home) => {
      writeDesktopConfig(home, {
        user: 'u1',
        windowBehavior: { focusGuardRequested: true },
        privacy: { idleEnabled: true, idleMinutes: 5 },
        startup: { page: 'new-task' },
      });
      const config = readDesktopConfig(home);
      expect(config.user).toBe('u1');
      expect(config.startup?.page).toBe('new-task');
      expect(focusGuardPreference(config, { supported: true, effective: false })).toMatchObject({
        requested: true,
        effective: false,
        requiresRestart: true,
      });
      expect(focusGuardPreference(config, { supported: false, effective: false })).toMatchObject({
        supported: false,
        effective: false,
      });
    });
  });
  it('新窗口继承遮罩，非有意输入不恢复，恢复事件只消费一次', () => {
    const privacy = createPrivacyController({ idleEnabled: true, idleMinutes: 1 }, 0);
    privacy.register('main');
    privacy.tick(60_000);
    expect(privacy.register('settings').phase).toBe('covered');
    expect(privacy.input({ trusted: false, intentional: true, now: 60_010 })).toBe(false);
    expect(privacy.input({ trusted: true, intentional: false, now: 60_020 })).toBe(false);
    expect(privacy.snapshot().phase).toBe('covered');
    expect(privacy.input({ trusted: true, intentional: true, now: 60_030 })).toBe(true);
    expect(privacy.input({ trusted: true, intentional: true, now: 60_040 })).toBe(false);
    expect(privacy.snapshot().phase).toBe('visible');
  });
});
