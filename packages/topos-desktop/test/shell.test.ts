import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { INVOKE_ALLOWLIST, PACKAGES } from '../src/invoke-allowlist.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lib = readFileSync(path.join(root, 'src-tauri/src/lib.rs'), 'utf8');
const tauriConf = JSON.parse(
  readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'),
) as {
  build: { beforeDevCommand: string };
  app: { withGlobalTauri?: boolean };
};

describe('Rust 无领域 invoke', () => {
  it('pick_path 打开系统文件夹对话框，不是前端桩', () => {
    expect(lib.includes('blocking_pick_folder')).toBe(true);
    expect(lib.includes('dialog frontend hook')).toBe(false);
    expect(tauriConf.app.withGlobalTauri).toBe(true);
  });

  it('invoke 白名单只有窗口、对话框、更新器与系统设置', () => {
    const commands = [
      ...lib.matchAll(/#\[tauri::command\]\s*(?:pub\s+)?(?:async\s+)?fn\s+(\w+)/g),
    ].map((match) => match[1]);
    expect(commands.sort()).toEqual([...INVOKE_ALLOWLIST].sort());
    expect(lib.includes('workspace_create') || lib.includes('session_create')).toBe(false);
  });

  it('原生壳只创建主窗口、菜单栏摘要、内容窗与任务窗口（U20），能力清单不再授予已删除的任务浮窗', () => {
    const sources = readdirSync(path.join(root, 'src-tauri/src'))
      .filter((name) => name.endsWith('.rs'))
      .map((name) => readFileSync(path.join(root, 'src-tauri/src', name), 'utf8'))
      .join('\n');
    const surfaces = [...sources.matchAll(/desktopSurface=([\w-]+)/g)].map((match) => match[1]);
    expect([...new Set(surfaces)].sort()).toEqual(['content', 'summary', 'task']);
    const capability = JSON.parse(
      readFileSync(path.join(root, 'src-tauri/capabilities/default.json'), 'utf8'),
    ) as { windows: string[] };
    expect([...capability.windows].sort()).toEqual([
      'content-*',
      'desktop-summary',
      'main',
      'task-*',
    ]);
    // 已删除的任务状态浮窗不得回来；任务窗口的标签是 `task-<序号>`，不是它。
    expect(capability.windows).not.toContain('task-status');
  });

  it('按平台×架构切包', () => {
    // 只留有区分力的这一条：切包清单与 `hostTriple` 一一对应，改一个就红。
    // 原来还断言 README 里出现过 'webkit2gtk' / '不压缩 Node' 等散文措辞——
    // 那既是文案断言，也证明不了任何行为（`cargo.includes('tauri')` 更是恒真）。
    expect([...PACKAGES]).toEqual(['macos-arm64', 'macos-x64', 'windows-x64', 'linux-x64']);
  });

  it('窗口图标在约定路径上，否则 generate_context 编不过', () => {
    expect(existsSync(path.join(root, 'src-tauri/icons/icon.png'))).toBe(true);
  });

  it('5173 已被占用时 beforeDevCommand 复用而不是再起一份 Vite', () => {
    expect(tauriConf.build.beforeDevCommand).toContain('ensure-app-dev');
  });
});
