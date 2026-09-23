import { describe, expect, it } from 'vitest';

import { monitorModelOf } from '@/app/composition/conversation-monitor-model.js';
import type { GuiRow } from '@/features/conversation/model/index.js';
import type { LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

function row(overrides: Partial<GuiRow> & Pick<GuiRow, 'id' | 'kind'>): GuiRow {
  return { frozen: false, seq: 1, ...overrides };
}

function artifact(id: string, sessionId: string): LibraryRow {
  return {
    id,
    sessionId,
    name: `${id}.md`,
    kind: 'document',
    status: 'available',
    bytes: 12,
    createdAt: 1,
    mediaType: 'text/markdown',
  };
}

describe('任务监控按当前会话事实组配模块', () => {
  it('没有任何事实时不注册局部模块，只进入总空态', () => {
    const model = monitorModelOf({
      rows: [],
      tree: [],
      library: [],
      sessionId: 's1',
      hasBackgroundProcesses: false,
      hasTeam: false,
    });

    expect(model.modules).toEqual([]);
  });

  it('只注册有内容的模块，并按任务、产出、技能与 MCP、团队排序', () => {
    const model = monitorModelOf({
      rows: [
        row({ id: 'task-w1', kind: 'task', preview: '检查交付', status: 'in_progress' }),
        row({ id: 'user-1', kind: 'text', text: '@skill{impeccable} @skill{impeccable}' }),
        row({ id: 'tool-1', kind: 'tool', name: 'mcp__workspace__read_file' }),
        row({ id: 'tool-2', kind: 'tool', name: 'mcp__workspace__write_file' }),
      ],
      tree: [],
      library: [artifact('current', 's1'), artifact('other', 's2')],
      sessionId: 's1',
      hasBackgroundProcesses: false,
      hasTeam: true,
    });

    expect(model.modules).toEqual(['tasks', 'artifacts', 'capabilities', 'team']);
    expect(model.artifacts.map((item) => item.id)).toEqual(['current']);
    expect(model.capabilities.map((item) => `${item.kind}:${item.id}`)).toEqual([
      'skill:impeccable',
      'mcp:workspace',
    ]);
  });

  it('清理过的产出与普通工具调用不注册产出或能力模块', () => {
    const cleaned = { ...artifact('removed', 's1'), status: 'cleaned' };
    const model = monitorModelOf({
      rows: [row({ id: 'tool-1', kind: 'tool', name: 'Read' })],
      tree: [],
      library: [cleaned],
      sessionId: 's1',
      hasBackgroundProcesses: false,
      hasTeam: false,
    });

    expect(model.modules).toEqual([]);
  });

  it('把技能工具调用记为实际使用的技能', () => {
    const model = monitorModelOf({
      rows: [row({ id: 'tool-1', kind: 'tool', name: 'Skill', summary: 'impeccable' })],
      tree: [],
      library: [],
      sessionId: 's1',
      hasBackgroundProcesses: false,
      hasTeam: false,
    });

    expect(model.capabilities.map((item) => `${item.kind}:${item.id}`)).toEqual([
      'skill:impeccable',
    ]);
  });
});
