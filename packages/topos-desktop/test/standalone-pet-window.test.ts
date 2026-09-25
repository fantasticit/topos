import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const conf = JSON.parse(readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')) as {
  app: {
    windows: readonly Record<string, unknown>[];
  };
};
const windowsConf = JSON.parse(
  readFileSync(path.join(root, 'src-tauri/tauri.windows.conf.json'), 'utf8'),
) as {
  app: {
    windows: readonly Record<string, unknown>[];
  };
};
const capabilities = JSON.parse(
  readFileSync(path.join(root, 'src-tauri/capabilities/default.json'), 'utf8'),
) as { windows: readonly string[]; permissions: readonly string[] };

describe('独立桌宠窗口', () => {
  const main = conf.app.windows.find((window) => window.label === 'main');
  const pet = conf.app.windows.find((window) => window.label === 'desktop-pet');
  const windowsPet = windowsConf.app.windows.find((window) => window.label === 'desktop-pet');

  it('主窗口保持不透明，桌宠单独使用透明无边框窗口', () => {
    expect(main).toMatchObject({ transparent: false, decorations: true });
    expect(pet).toMatchObject({
      url: 'index.html?surface=desktop-pet',
      transparent: true,
      decorations: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      visible: false,
      minWidth: 190,
      minHeight: 234,
      maxWidth: 824,
      maxHeight: 868,
    });
  });

  it('Windows 独立窗口使用同一组缩放边界', () => {
    expect(windowsPet).toMatchObject({
      minWidth: 190,
      minHeight: 234,
      maxWidth: 824,
      maxHeight: 868,
    });
  });

  it('桌宠窗口标签进入能力边界并获得拖拽权限', () => {
    expect(capabilities.windows).toContain('desktop-pet');
    expect(capabilities.permissions).toContain('core:window:allow-start-dragging');
  });
});
