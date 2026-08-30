import { describe, expect, it } from 'vitest';
import {
  memberParticipantOf,
  enrichTeamMemberParticipants,
} from '@/node/communication-participants';

describe('团队通信参与者归属', () => {
  it('只识别直接成员会话，不接管子代理或嵌套后代', () => {
    expect(memberParticipantOf('parent--member-writer.work-1', 'parent')).toMatchObject({
      kind: 'member',
    });
    expect(memberParticipantOf('parent--sub-one', 'parent')).toBeUndefined();
    expect(memberParticipantOf('parent--member-writer.work-1--sub-two', 'parent')).toBeUndefined();
    expect(
      memberParticipantOf('parent--member-writer.work-1--member-other.w2', 'parent'),
    ).toBeUndefined();
  });
  it('用团队展示面补齐成员的专家名称', () => {
    expect(
      enrichTeamMemberParticipants(
        [
          {
            participant: {
              kind: 'member',
              id: 'topic-researcher.p1',
              sessionId: 'parent--member-topic-2dresearcher.p1',
            },
            status: 'active',
          },
        ],
        'parent',
        [
          {
            name: 'topic-researcher',
            expert: 'researcher',
            displayName: '谭溯源',
            profession: '课题研究员',
            role: 'member',
          },
        ],
      ),
    ).toMatchObject([
      { participant: { id: 'topic-researcher', expert: 'researcher', displayName: '谭溯源' } },
    ]);
  });
});
