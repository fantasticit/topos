import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import * as core from '@/index.js';
import * as protocol from '@/protocol/index.js';

const srcRoot = path.resolve(import.meta.dirname, '../../src');

function sourceFiles(dir: string): readonly string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(target);
    }
    return entry.isFile() && /\.tsx?$/u.test(entry.name) ? [target] : [];
  });
}

describe('Workflow 路径归插件 owner', () => {
  it('Core 根入口与协议入口不再导出 Workflow 正文文件名', () => {
    expect(core).not.toHaveProperty('WORKFLOW_FILE_NAME');
    expect(protocol).not.toHaveProperty('WORKFLOW_FILE_NAME');
  });

  it('Core 生产树不再定义或转出 Workflow 正文文件名', () => {
    const offenders = sourceFiles(srcRoot)
      .filter((file) => readFileSync(file, 'utf8').includes('WORKFLOW_FILE_NAME'))
      .map((file) => path.relative(srcRoot, file));

    expect(offenders).toEqual([]);
  });

  it('Core 生产树不再定义 Workflow 工作区路径字段或读取旧字段', () => {
    const forbidden = [
      /readonly\s+workflows\s*:/u,
      /\bworkflows\s*:\s*path\.join/u,
      /\bpaths\.workflows\b/u,
    ];
    const offenders = sourceFiles(srcRoot)
      .filter((file) => {
        const source = readFileSync(file, 'utf8');
        return forbidden.some((pattern) => pattern.test(source));
      })
      .map((file) => path.relative(srcRoot, file));

    expect(offenders).toEqual([]);
  });
});
