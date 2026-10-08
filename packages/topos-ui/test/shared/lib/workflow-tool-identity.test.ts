import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { AGENT_ICON_KEYS, processIdentityOf, toolIdentityOf } from '@/shared/lib/agent-identity.js';
import { PROCESS_KIND_LABELS, toolLabelOf } from '@/shared/lib/process-names.js';

const WORKFLOW_TOOLS = ['workflow_list', 'workflow_load', 'workflow_start'] as const;

describe('Workflow 工具的展示身份只来自回执', () => {
  it('无回执时插件工具原样显示名字、退成通用扳手，不再走 v1 兜底表', () => {
    for (const name of WORKFLOW_TOOLS) {
      expect(toolLabelOf(name)).toBe(name);
      expect(toolIdentityOf(name)).toMatchObject({ tone: 'slate', icon: 'wrench' });
    }
  });

  it('owner 回执要用的 workflow 图标仍在图标闭集里', () => {
    expect(AGENT_ICON_KEYS).toContain('workflow');
  });

  it('行上的持久展示快照决定工具身份', () => {
    expect(
      processIdentityOf({
        kind: 'tool',
        name: 'workflow_list',
        uiPresentation: { title: '历史快照', tone: 'blue', icon: 'puzzle' },
      }),
    ).toEqual({ label: '历史快照', tone: 'blue', icon: 'puzzle' });
  });
});

describe('Workflow 不再冒充一种转录行', () => {
  it('过程类别表不含 workflow', () => {
    expect(Object.hasOwn(PROCESS_KIND_LABELS, 'workflow')).toBe(false);
  });

  it('过程身份派生不再为 workflow 行保留专门分支', () => {
    const source = readFileSync(
      path.resolve(import.meta.dirname, '../../../src/shared/lib/agent-identity.ts'),
      'utf8',
    );
    expect(source.includes("row.kind === 'workflow'")).toBe(false);
  });
});
