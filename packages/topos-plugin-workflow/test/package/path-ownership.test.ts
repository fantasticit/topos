import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { WORKFLOW_DIRECTORY_NAME, WORKFLOW_FILE_NAME, workflowRootOf } from '@/node/index.js';

const srcRoot = path.resolve(import.meta.dirname, '../../src');

interface SourceFile {
  readonly path: string;
  readonly text: string;
}

function sourcesIn(dir: string): readonly SourceFile[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourcesIn(target);
    }
    return entry.isFile() && entry.name.endsWith('.ts')
      ? [{ path: target, text: readFileSync(target, 'utf8') }]
      : [];
  });
}

function importsCoreWorkflowFileName(source: string): boolean {
  const core = String.raw`['"]@topos/core(?:/protocol)?['"]`;
  const named = new RegExp(
    String.raw`(?:import|export)\s*\{[^}]*\bWORKFLOW_FILE_NAME\b[^}]*\}\s*from\s+${core}`,
    'u',
  );
  if (named.test(source)) {
    return true;
  }
  const namespaces = [
    ...source.matchAll(new RegExp(String.raw`import\s*\*\s*as\s+(\w+)\s*from\s+${core}`, 'gu')),
  ];
  return namespaces.some((match) => {
    const alias = match[1];
    return (
      alias !== undefined &&
      new RegExp(String.raw`\b${alias}\.WORKFLOW_FILE_NAME\b`, 'u').test(source)
    );
  });
}

describe('Workflow 路径归 owner', () => {
  it('公开入口只从工作区根派生 owner 目录与正文文件名', () => {
    expect({ WORKFLOW_DIRECTORY_NAME, WORKFLOW_FILE_NAME }).toEqual({
      WORKFLOW_DIRECTORY_NAME: 'workflows',
      WORKFLOW_FILE_NAME: 'WORKFLOW.md',
    });
    expect(workflowRootOf('/workspace')).toBe(path.join('/workspace', 'workflows'));
  });

  it('插件生产源码不再读取 Core 的 Workflow 路径字段或文件名常量', () => {
    const offenders = sourcesIn(srcRoot)
      .filter(
        (source) =>
          /scope\.paths\.workflows/u.test(source.text) || importsCoreWorkflowFileName(source.text),
      )
      .map((source) => path.relative(srcRoot, source.path));

    expect(offenders).toEqual([]);
  });

  it.each([
    ['具名导入', "import { WORKFLOW_FILE_NAME } from '@topos/core';"],
    ['具名转出', "export { WORKFLOW_FILE_NAME } from '@topos/core/protocol';"],
    [
      '命名空间导入',
      "import * as protocol from '@topos/core/protocol';\nvoid protocol.WORKFLOW_FILE_NAME;",
    ],
  ])('门禁识别 Core 常量的%s回流', (_kind, source) => {
    expect(importsCoreWorkflowFileName(source)).toBe(true);
  });
});
