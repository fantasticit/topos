import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { AGENT_ICON_KEYS, processIdentityOf, toolIdentityOf } from '@/shared/lib/agent-identity.js';
import { PROCESS_KIND_LABELS, toolLabelOf } from '@/shared/lib/process-names.js';

const WORKFLOW_TOOLS = ['workflow_list', 'workflow_load', 'workflow_start'] as const;

describe('Workflow 工具保留自己的展示身份', () => {
  it('三件工具都有标题、固定图标与色调，不退回原始标识或通用扳手', () => {
    for (const name of WORKFLOW_TOOLS) {
      const identity = toolIdentityOf(name);
      expect(toolLabelOf(name)).not.toBe(name);
      expect(identity.icon).toBe('workflow');
      expect(identity.tone).toBe('cyan');
    }
    expect(AGENT_ICON_KEYS).toContain('workflow');
  });

  it('行上的持久展示快照优先于同名工具的 legacy v1 fallback', () => {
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
