import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const source = fileURLToPath(new URL('../src-tauri/src/window_rescue.rs', import.meta.url));

it('原生执行窗口救援用例，覆盖最小化与恢复后的越界救援', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'topos-window-rescue-'));
  const executable = path.join(directory, process.platform === 'win32' ? 'rescue.exe' : 'rescue');
  try {
    // 此纯函数模块不依赖 Tauri；原生门禁无需准备 sidecar，也不会混入 POSIX 进程用例。
    const compile = spawnSync('rustc', ['--edition=2021', '--test', source, '-o', executable], {
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(compile.status, `${compile.error ?? ''}\n${compile.stderr}`).toBe(0);
    const run = spawnSync(executable, [], { encoding: 'utf8', timeout: 10_000 });
    expect(run.status, `${run.error ?? ''}\n${run.stdout}\n${run.stderr}`).toBe(0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 45_000);
