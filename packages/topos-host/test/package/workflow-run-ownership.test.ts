import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(import.meta.dirname, '../..');

interface SourceFile {
  readonly path: string;
  readonly text: string;
}

function sourceFiles(): readonly SourceFile[] {
  const src = path.join(packageRoot, 'src');
  const files: SourceFile[] = [];
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const target = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(target);
      } else if (/\.tsx?$/u.test(entry.name)) {
        files.push({ path: path.relative(src, target), text: readFileSync(target, 'utf8') });
      }
    }
  };
  visit(src);
  return files;
}

describe('Workflow 运行装配归插件 owner', () => {
  it('Host 拼装层不再手工物化 source、配置、工具或提示词标志', () => {
    const wiring = readFileSync(path.join(packageRoot, 'src', 'run-wiring.ts'), 'utf8');

    for (const forbidden of [
      'WORKFLOW_CONFIG_KEY',
      'WORKFLOW_PROMPT_FLAG',
      'workflowToolExtension',
      'createNodeWorkflowSource',
      "enabled.has('workflow')",
    ]) {
      expect(wiring).not.toContain(forbidden);
    }
  });

  it('Host 生产树不再拥有 Workflow 控制路由、路径或写入实现', () => {
    for (const forbidden of [
      'workflow.list',
      'workflow.read',
      'workflow.write',
      'WORKFLOW_FILE_NAME',
      'writeWorkflow',
      'workflowPath',
      'paths.workflows',
    ]) {
      const offenders = sourceFiles()
        .filter((source) => source.text.includes(forbidden))
        .map((source) => source.path);
      expect(offenders).toEqual([]);
    }
  });
});
