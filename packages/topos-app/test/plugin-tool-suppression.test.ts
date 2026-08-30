import { describe, expect, it } from 'vitest';
import { dispatchToolIds } from '@/transcript-groups.js';
import { appPresentations } from '@/ui-extensions.js';
import type { GuiRow } from '@/transcript-model.js';

describe('插件执行记录承接工具行', () => {
  it('只有同owner同callId引用能承接，其他调用、失败或审批不能消失', () => {
    const off = appPresentations.register('fixture', {
      tools: {
        fixture_start: {
          label: 'fixture',
          icon: 'bot',
          tone: 'slate',
          output: 'markdown',
          suppressWhenReference: 'call',
        },
      },
    });
    const tool = (id: string, status = 'completed'): GuiRow => ({
      id,
      callId: id,
      kind: 'tool',
      name: 'fixture_start',
      status,
      seq: 1,
      frozen: true,
    });
    const rows: GuiRow[] = [
      tool('one'),
      tool('other'),
      tool('failed', 'failed'),
      tool('requested'),
      {
        id: 'execution',
        kind: 'extension',
        extensionOwner: 'fixture',
        seq: 1,
        frozen: true,
        references: ['one', 'failed', 'requested'].map((key) => ({
          namespace: 'call',
          key,
          label: '',
        })),
      },
      { id: 'request', kind: 'request', callId: 'requested', seq: 1, frozen: true },
    ];
    expect([...dispatchToolIds(rows)]).toEqual(['one']);
    expect(dispatchToolIds(rows.filter((row) => row.kind !== 'extension')).size).toBe(0);
    off();
  });
});
