/**
 * 引擎会话插话的会话一侧（`engine-steer.ts`）：平台交来的那一句只交给这条会话此刻绑上的那一轮；
 * 收下即按「模型可见即已记录」记进会话日志并标插话，没绑上（本机程序接不住）即答不收、什么都不写。
 */
import { describe, expect, it } from 'vitest';

import { engineProfile, externalEngineOf } from '@/engine/engines.js';
import { createEngineSteering, steerEngineSession } from '@/node/session-input/engine-steer.js';
import type { ExternalSessionInputContext } from '@/node/session-input/context.js';
import type { ExternalTask } from '@/task-types.js';

const session = { sessionId: 'session-a', workspaceId: 'workspace-a' };

function fixture() {
  const appended: unknown[] = [];
  const host = {
    runtime: () => ({
      ready: Promise.resolve(),
      openSession: async () => ({
        log: {
          async append(events: readonly unknown[]) {
            appended.push(...events);
          },
        },
      }),
    }),
  } as unknown as ExternalSessionInputContext;
  const task = {
    sessionId: session.sessionId,
    profile: engineProfile(externalEngineOf('codex')!, 'gpt-test'),
  } as unknown as ExternalTask;
  return { host, task, appended, steering: createEngineSteering() };
}

describe('引擎会话插话', () => {
  it('这一轮绑上了：交给本机程序，并把这一句标成插话记进会话日志', async () => {
    const { host, task, appended, steering } = fixture();
    const delivered: string[] = [];
    steering.portFor(task)!.bind(async (text) => {
      delivered.push(text);
      return true;
    });

    const accepted = await steerEngineSession(host, steering, session, {
      id: 'i-1',
      text: '只改 docs 目录',
      at: 5,
      inputId: 'i-1',
    });

    expect(accepted).toBe(true);
    expect(delivered).toEqual(['只改 docs 目录']);
    expect(appended).toEqual([
      { type: 'user.message', text: '只改 docs 目录', at: 5, delivery: 'steer', inputId: 'i-1' },
    ]);
  });

  it('没绑上或本机程序报错：答不收，会话日志一个字都不写', async () => {
    const { host, task, appended, steering } = fixture();
    expect(await steerEngineSession(host, steering, session, { id: 'a', text: '甲', at: 1 })).toBe(
      false,
    );
    const unbind = steering.portFor(task)!.bind(async () => {
      throw new Error('unknown method');
    });
    expect(await steerEngineSession(host, steering, session, { id: 'b', text: '乙', at: 2 })).toBe(
      false,
    );
    unbind();
    expect(appended).toEqual([]);
  });

  it('不是引擎会话（召唤、同伴、成员任务）不给插话入口', () => {
    const { task, steering } = fixture();
    const plain = {
      ...task,
      profile: { id: 'codex', provider: 'codex' },
    } as unknown as ExternalTask;
    expect(steering.portFor(plain)).toBeUndefined();
  });
});
