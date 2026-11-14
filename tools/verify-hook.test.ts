import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { extractEditedFilePaths } from './verify-hook.mjs';

describe('编辑后校验路径提取', () => {
  test('读取 Claude Edit 或 Write 的单文件路径', () => {
    expect(
      extractEditedFilePaths({ tool_input: { file_path: 'apps/frontend/src/App.tsx' } }),
    ).toEqual(['apps/frontend/src/App.tsx']);
  });

  test('读取 Codex apply_patch 中的全部变更文件', () => {
    const payload = {
      tool_input: {
        command: [
          '*** Begin Patch',
          '*** Update File: control/rules/git-workflow.md',
          '@@',
          '-old',
          '+new',
          '*** Add File: .codex/hooks.json',
          '+{}',
          '*** Delete File: obsolete.txt',
          '*** End Patch',
        ].join('\n'),
      },
    };

    expect(extractEditedFilePaths(payload)).toEqual([
      'control/rules/git-workflow.md',
      '.codex/hooks.json',
      'obsolete.txt',
    ]);
  });

  test('重命名时同时提取旧路径与新路径', () => {
    const payload = {
      tool_input: {
        command: [
          '*** Update File: apps/frontend/src/old-name.ts',
          '*** Move to: apps/frontend/src/new-name.ts',
        ].join('\n'),
      },
    };

    expect(extractEditedFilePaths(payload)).toEqual([
      'apps/frontend/src/old-name.ts',
      'apps/frontend/src/new-name.ts',
    ]);
  });

  test('忽略重复路径、空路径和非编辑负载', () => {
    const payload = {
      tool_input: {
        command: [
          '*** Update File: control/rules/git-workflow.md',
          '*** Update File: control/rules/git-workflow.md',
          '*** Update File: ',
        ].join('\n'),
      },
    };

    expect(extractEditedFilePaths(payload)).toEqual(['control/rules/git-workflow.md']);
    expect(extractEditedFilePaths({ tool_input: { command: 'pnpm test' } })).toEqual([]);
    expect(extractEditedFilePaths(null)).toEqual([]);
  });
});

test('编辑后钩子以退出码 2 阻断，并将校验器的 stdout 转到 stderr', () => {
  const root = mkdtempSync(join(tmpdir(), 'topos-verify-hook-'));
  try {
    const entry = fileURLToPath(new URL('./verify-hook.mjs', import.meta.url));
    const editedFile = join(root, 'edited.mjs');
    const eslintBin = join(root, 'node_modules/eslint/bin');
    const diagnostic = 'fixture-rule-id';
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages: []');
    writeFileSync(editedFile, '');
    mkdirSync(eslintBin, { recursive: true });
    writeFileSync(
      join(eslintBin, 'eslint.js'),
      `process.stdout.write(${JSON.stringify(diagnostic)}); process.exitCode = 1;`,
    );

    const result = spawnSync(process.execPath, [entry], {
      cwd: root,
      input: JSON.stringify({ tool_input: { file_path: editedFile } }),
      encoding: 'utf8',
    });

    expect(result.status, result.stderr).toBe(2);
    expect(result.stderr).toContain(diagnostic);
    expect(result.stdout).toBe('');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
