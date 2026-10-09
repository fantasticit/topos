import { describe, expect, it } from 'vitest';

import { monitorModelOf } from '@/app/composition/conversation-monitor-model.js';
import type { GuiRow } from '@/features/conversation/model/index.js';
import type { LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

import { activityRows } from '../../fixtures/plugin-activity.js';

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

  it('只注册有内容的模块，并按任务、产出、团队排序', () => {
    const model = monitorModelOf({
      rows: [
        ...activityRows([{ key: 'a1', status: 'running', statusLabel: '运行中' }]),
        row({ id: 'tool-1', kind: 'tool', name: 'external__workspace__read_file' }),
      ],
      tree: [],
      library: [artifact('current', 's1'), artifact('other', 's2')],
      sessionId: 's1',
      hasBackgroundProcesses: false,
      hasTeam: true,
    });

    expect(model.modules).toEqual(['tasks', 'artifacts', 'team']);
    expect(model.artifacts.map((item) => item.id)).toEqual(['current']);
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
});
