import { describe, expect, it } from 'vitest';

import {
  fetchAuditEvent,
  fetchReplayEntry,
  searchAuditEvent,
  searchReplayEntry,
  searchRequestAuditEvent,
  WEB_FETCH_EVENT,
} from '@/events';
import { recordAudit } from '@/tool-result';

describe('审计事件', () => {
  it('模型与界面都不读：两份判定封存为 none，载荷只有账目', () => {
    const event = fetchAuditEvent({ url: 'https://docs.test/', status: 200, bytes: 10 });

    expect(event).toEqual({
      type: 'extension',
      extType: WEB_FETCH_EVENT,
      payload: { url: 'https://docs.test/', status: 200, bytes: 10 },
      modelProjection: { version: 1, kind: 'none' },
      uiPresentation: { version: 1, kind: 'none' },
    });
  });

  it('诊断页条目认得自己的事件，认不得别人的', () => {
    const fetched = fetchReplayEntry(
      fetchAuditEvent({ url: 'https://docs.test/', code: 'WEB_BLOCKED_URL' }),
    );
    const searched = searchReplayEntry(
      searchAuditEvent({ queries: ['甲', '乙'], results: 3, provider: 'p' }),
    );
    const requested = searchReplayEntry(
      searchRequestAuditEvent({
        endpoint: 'https://s.test/',
        query: '甲',
        results: 2,
        durationMs: 5,
      }),
    );

    expect([fetched?.kind, searched?.kind, requested?.kind]).toEqual([
      'presented',
      'presented',
      'presented',
    ]);
    expect(
      fetchReplayEntry(searchAuditEvent({ queries: [], results: 0, provider: 'p' })),
    ).toBeUndefined();
    expect(searchReplayEntry(fetchAuditEvent({ url: 'https://docs.test/' }))).toBeUndefined();
  });

  it('审计写不进去不抛，工具结果不受影响', async () => {
    let attempts = 0;
    const failing = async (): Promise<void> => {
      attempts += 1;
      throw new Error('磁盘满');
    };

    await expect(
      recordAudit(failing, fetchAuditEvent({ url: 'https://docs.test/' })),
    ).resolves.toBeUndefined();
    await expect(
      recordAudit(undefined, fetchAuditEvent({ url: 'https://docs.test/' })),
    ).resolves.toBeUndefined();
    expect(attempts).toBe(1);
  });
});
