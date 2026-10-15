/**
 * **黑板工具的说明按读者出**（`src/tools.ts`）。
 *
 * `blackboard_write` 从前一段说明两种读者：「成员之间不直接对话，想让别人干活要向团长
 * 报告」——对团长是自指，对成员与 `69-team-member.md`「结论由运行时写上黑板」打架。
 * 身份由装配点注入（`TeamToolsOptions.actor`），说明就该按它出。断的是**两份不同**，
 * 不是写了什么。
 */
import { describe, expect, it } from 'vitest';

import type { Blackboard } from '@/blackboard';
import { createTeamTools } from '@/tools';

const BLACKBOARD: Blackboard = {
  read: async () => [],
  write: async () => ({ by: '', topic: '', content: '', seq: 1 }),
} as never;

function toolsOf(role: 'leader' | 'member') {
  const actor =
    role === 'leader' ? { team: 'squad', role } : { team: 'squad', role, member: '审阅' };
  return createTeamTools({ blackboard: BLACKBOARD, actor });
}

function descriptionOf(role: 'leader' | 'member', name: string): string {
  const tool = toolsOf(role).find((one) => one.name === name);
  if (tool === undefined) {
    throw new Error(`没有 ${name}`);
  }
  return tool.description;
}

describe('黑板工具说明', () => {
  it('blackboard_write 给团长与成员的说明不是同一段', () => {
    const leader = descriptionOf('leader', 'blackboard_write');
    const member = descriptionOf('member', 'blackboard_write');

    expect(leader.trim().length > 0).toBe(true);
    expect(member.trim().length > 0).toBe(true);
    expect(leader).not.toBe(member);
  });

  it('blackboard_read 与两个工具的入参模式不随身份变——身份只改写入那一侧的说法', () => {
    const leader = toolsOf('leader');
    const member = toolsOf('member');

    expect(descriptionOf('leader', 'blackboard_read')).toBe(
      descriptionOf('member', 'blackboard_read'),
    );
    expect(leader.map((one) => one.inputSchema)).toEqual(member.map((one) => one.inputSchema));
  });

  it('说明里不讲已读记账——那是界面那一侧的事，模型管不着', () => {
    for (const role of ['leader', 'member'] as const) {
      for (const tool of toolsOf(role)) {
        const text = [
          tool.description,
          ...Object.values(tool.inputSchema.properties ?? {}).map((field) =>
            String((field as { description?: string }).description ?? ''),
          ),
        ].join('\n');
        expect(text, `${role}/${tool.name}`).not.toContain('已读');
      }
    }
  });
});
