/**
 * 成员任务的结构化过程流（执行导轨 B1）：帧 → 中性条目的翻译，只交给登记了这次任务的出口。
 */
import { describe, expect, it } from 'vitest';

import { externalMessageEvent } from '@/conversation-message.js';
import { createMemberActivityRouter, memberActivityOf } from '@/member-activity.js';
import type { ExternalTask } from '@/task-types.js';

describe('帧 → 过程条目', () => {
  it('段落、工具步骤与状态各成一条；工具只摆一行摘要，不吐整段入参', () => {
    expect(memberActivityOf(externalMessageEvent('m1', 'Codex', '先摸清模型', false))).toEqual({
      kind: 'text',
      id: 'm1',
      text: '先摸清模型',
      replace: false,
      done: false,
    });
    expect(
      memberActivityOf({
        type: 'tool.started',
        callId: 't:1',
        name: 'Bash',
        kind: 'exec',
        input: { command: "rg -n 'slideLayout'", secret: 'never-shown' },
      }),
    ).toEqual({
      kind: 'tool',
      id: 't:1',
      name: 'Bash',
      detail: "rg -n 'slideLayout'",
      state: 'running',
    });
    expect(
      memberActivityOf({
        type: 'tool.finished',
        callId: 't:1',
        name: 'Bash',
        kind: 'exec',
        status: 'error',
      }),
    ).toMatchObject({ kind: 'tool', id: 't:1', state: 'failed' });
    expect(memberActivityOf({ type: 'notice', level: 'warn', message: '预览未生成' })).toEqual({
      kind: 'status',
      text: '预览未生成',
      level: 'warn',
    });
    expect(memberActivityOf({ type: 'tool.pending', callId: 't:2', name: 'Write', bytes: 0 })).toBe(
      undefined,
    );
  });
});

describe('出口路由', () => {
  const member = (sessionId: string) =>
    ({ origin: 'member', sessionId, ownerSessionId: 'owner' }) as unknown as ExternalTask;
  const frame = externalMessageEvent('m1', 'Codex', '步骤', false);

  it('只交给这次任务登记的出口，带回它的归并键；退订之后不再交', () => {
    const router = createMemberActivityRouter();
    const a: unknown[] = [];
    const b: unknown[] = [];
    const stopA = router.register('member-a', 'w-a', (one) => a.push(one));
    router.register('member-b', 'w-b', (one) => b.push(one));

    expect(router.route(member('member-a'), [frame])).toBe(true);
    stopA();
    router.route(member('member-a'), [frame]);

    expect(a).toEqual([{ key: 'w-a', entry: expect.objectContaining({ text: '步骤' }) }]);
    expect(b).toEqual([]);
  });

  it('不是成员任务不接；成员任务没有出口也按已接处理（过程不上转录顶层）', () => {
    const router = createMemberActivityRouter();
    const direct = { sessionId: 'member-a', ownerSessionId: 'owner' } as unknown as ExternalTask;

    expect(router.route(direct, [frame])).toBe(false);
    expect(router.route(member('member-z'), [frame])).toBe(true);
  });
});
