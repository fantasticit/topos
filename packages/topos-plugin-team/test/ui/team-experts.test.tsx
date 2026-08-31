import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { membersOf, signerIdentityOf } from '@/ui/team-experts.js';
import { TeamBoard } from '@/ui/TeamBoard.js';
import type { MemberView } from '@/ui/projection.js';
afterEach(cleanup);
const base: MemberView = {
  id: 'r',
  kind: 'member',
  workId: 'w',
  name: 'member',
  preview: 'task',
  frozen: false,
};
it('字段缺席保持默认与原因三态，非成员不进入名单', () => {
  const members = membersOf([
    base,
    { ...base, id: 'r2', name: 'reviewer', expert: 'reviewer', status: 'failed', reason: '' },
    { ...base, id: 'r3', reason: 'failure' },
  ]);
  expect(members[0]).toEqual({
    id: 'r',
    member: 'member',
    expert: '',
    workItemId: 'w',
    task: 'task',
    status: 'running',
  });
  expect(Object.hasOwn(members[0]!, 'reason')).toBe(false);
  expect(members[1]?.reason).toBe('');
  expect(members[2]?.reason).toBe('failure');
  expect(signerIdentityOf('reviewer', members).label).toBe('reviewer');
  expect(signerIdentityOf('outsider', members).label).toBe('outsider');
});
it('空成员名与失败原因保留，留言仅显示当前工作项且顺序由seq决定', () => {
  const view = render(
    <TeamBoard
      rows={[
        { ...base, name: '', reason: 'failure', status: 'failed' },
        {
          ...base,
          id: 'r2',
          workId: 'w2',
          name: '审阅员',
          expert: 'reviewer',
          status: 'completed',
          reason: '',
        },
      ]}
      board={{
        topics: [],
        entries: [
          { seq: 3, at: 0, topic: 'foreign', by: 'other', content: 'foreign' },
          { seq: 2, at: 2, topic: 'w2', by: 'unknown', content: 'second' },
          { seq: 1, at: 1, topic: 'w', by: '', content: 'first' },
        ],
      }}
    />,
  );
  expect(view.container.querySelector('[data-member-reason]')?.textContent).toBe('failure');
  expect(
    [...view.container.querySelectorAll('[data-entry-seq]')].map((node) =>
      node.getAttribute('data-entry-seq'),
    ),
  ).toEqual(['1', '2']);
  expect(view.container.querySelector('[data-entry-seq="3"]')).toBeNull();
});
