import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SessionError, openSessionLog } from '@/session/log';
import { sealedFactProblemOf } from '@/session/sealed-facts';
import type { ExtensionEvent, SessionEvent } from '@/session/types';
import { createLocalEventStore } from '@/store/local/event-store';

let root = '';

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'topos-sealed-facts-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function extension(fields: Partial<ExtensionEvent>): SessionEvent {
  return {
    type: 'extension',
    extType: 'plugin.p_Zml4dHVyZQ.note',
    payload: {},
    modelProjection: { version: 1, kind: 'none' },
    ...fields,
  };
}

async function types(log: ReturnType<typeof openSessionLog>): Promise<readonly string[]> {
  const out: string[] = [];
  for await (const record of log.read()) {
    out.push(record.value.type);
  }
  return out;
}

describe('扩展事件的封存事实（作证 U11 / 计量 G5）', () => {
  it('作证只许指向由本会话派生的会话', () => {
    expect(sealedFactProblemOf(extension({ derivedSessionId: 'p--fix-a' }), 'p')).toBeUndefined();
    // 派生之派生：父会话自己是派生会话时，作证的仍须是它的直接派生。
    expect(
      sealedFactProblemOf(extension({ derivedSessionId: 'p--fix-a--fix-b' }), 'p--fix-a'),
    ).toBeUndefined();
    for (const forged of ['q--fix-a', 'p', 'p--fix-a--fix-b', 'p--x-a']) {
      expect(sealedFactProblemOf(extension({ derivedSessionId: forged }), 'p')).toBeDefined();
    }
  });

  it('计量键按文法、标签非空且有上限，未知键拒收', () => {
    const ok = [{ key: 'dispatch' }, { key: 'dispatch', label: '甲' }, { key: 'a-1' }];
    for (const metric of ok) {
      expect(sealedFactProblemOf(extension({ metric }), 's')).toBeUndefined();
    }
    const bad = [
      { key: '' },
      { key: 'Dispatch' },
      { key: '1st' },
      { key: 'dispatch', label: '' },
      { key: 'dispatch', label: '长'.repeat(121) },
      { key: 'dispatch', extra: 1 },
    ];
    for (const metric of bad) {
      expect(
        sealedFactProblemOf(
          extension({ metric: metric as NonNullable<ExtensionEvent['metric']> }),
          's',
        ),
      ).toBeDefined();
    }
  });

  it('日志整批拒写不合规的封存事实，合规的照常落盘', async () => {
    const log = openSessionLog({
      store: createLocalEventStore<SessionEvent>({ root }),
      sessionId: 'p',
    });

    await expect(
      log.append([
        { type: 'user.message', text: '一' },
        extension({ derivedSessionId: 'q--fix-a' }),
      ]),
    ).rejects.toBeInstanceOf(SessionError);
    expect(await types(log)).toEqual([]);

    await log.append([extension({ derivedSessionId: 'p--fix-a', metric: { key: 'dispatch' } })]);
    expect(await types(log)).toEqual(['extension']);
  });
});
