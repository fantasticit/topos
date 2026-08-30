import { describe, expect, it } from 'vitest';
import { appPresentations } from '@/ui-extensions';
import { replayEntryViewOf, replayEntryBodyOf } from '@/session-replay-view';
describe('回放呈现插件生命周期', () => {
  it('任意扩展无需修改App，停用后保留原始事件以供核对', () => {
    const entry = {
      kind: 'other',
      seq: 1,
      eventType: 'extension',
      extType: 'custom.fixture',
      extensionPayload: { text: 'recorded body' },
    } as const;
    const dispose = appPresentations.register('fixture-replay', {
      replay: {
        'custom.fixture': {
          label: '自定义记录',
          summary: { kind: 'field', path: 'extensionPayload.text' },
          body: { path: 'extensionPayload.text' },
        },
      },
    });
    expect(replayEntryViewOf(entry).detail).toBe('recorded body');
    expect(replayEntryBodyOf(entry)?.text).toBe('recorded body');
    dispose();
    expect(replayEntryViewOf(entry).label).not.toBe('自定义记录');
    expect(JSON.parse(replayEntryBodyOf(entry)!.text)).toEqual(entry.extensionPayload);
  });
});
