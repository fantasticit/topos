import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { INVOKE_ALLOWLIST, PACKAGES } from '../src/invoke-allowlist.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lib = readFileSync(path.join(root, 'src-tauri/src/lib.rs'), 'utf8');
const cargo = readFileSync(path.join(root, 'src-tauri/Cargo.toml'), 'utf8');
const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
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

  it('invoke 白名单只有窗口/对话框/更新器', () => {
    const commands = [
      ...lib.matchAll(/#\[tauri::command\]\s*(?:pub\s+)?(?:async\s+)?fn\s+(\w+)/g),
    ].map((match) => match[1]);
    expect(commands.sort()).toEqual([...INVOKE_ALLOWLIST].sort());
    expect(lib.includes('workspace_create') || lib.includes('session_create')).toBe(false);
  });

  it('壳会 spawn sidecar，并把 token 注入 WebView', () => {
    expect(
      lib.includes('spawn_host') && lib.includes('__TOPOS_TOKEN') && lib.includes('kill_sidecar'),
    ).toBe(true);
  });

  it('按平台×架构切包，Linux 声明 webkit2gtk，不用 UPX 压 Node', () => {
    expect([...PACKAGES]).toEqual(['macos-arm64', 'macos-x64', 'windows-x64', 'linux-x64']);
    expect(
      readme.includes('webkit2gtk') && readme.includes('不压缩 Node') && cargo.includes('tauri'),
    ).toBe(true);
  });

  it('窗口图标在约定路径上，否则 generate_context 编不过', () => {
    expect(existsSync(path.join(root, 'src-tauri/icons/icon.png'))).toBe(true);
  });

  it('5173 已被占用时 beforeDevCommand 复用而不是再起一份 Vite', () => {
    expect(tauriConf.build.beforeDevCommand).toContain('ensure-app-dev');
  });
});
