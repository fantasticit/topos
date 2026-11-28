import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { appThemeControl } from '@/control.js';
import { userThemesLocation } from '@/user-themes.js';

it('打开目录使用当前用户的权威主题目录，忽略页面传入路径', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-theme-reveal-'));
  const reveal = vi.fn(async () => undefined);
  try {
    await appThemeControl.handle(
      { home, userId: 'local', nativeReveal: { reveal } },
      'theme.skin.reveal',
      { path: '/untrusted' },
    );
    const location = userThemesLocation({ home }, 'local');
    expect(reveal).toHaveBeenCalledWith(location.dir, false);
    expect(fs.statSync(location.dir).isDirectory()).toBe(true);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
