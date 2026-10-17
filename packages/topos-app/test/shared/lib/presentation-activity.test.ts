/**
 * 活动摘要与身份那几格的防御性解码（U7，design §23.9 S-APP-08）。
 */
import { describe, expect, it } from 'vitest';

import { presentationOf } from '@/shared/lib/presentation.js';

function activityOf(activity: unknown) {
  return presentationOf({ title: '合成', activity })?.activity;
}

describe('活动摘要解码', () => {
  it('类别词超 8 字、状态词超 6 字截断并以省略号收尾，全文留给悬浮与读屏', () => {
    const activity = activityOf({
      kindLabel: '跨会话的待办条目内容',
      status: 'running',
      statusLabel: '正在等待审批中途',
    });

    expect(activity?.kindLabel).toEqual({ text: '跨会话的待办条…', full: '跨会话的待办条目内容' });
    expect(activity?.statusLabel).toEqual({ text: '正在等待审…', full: '正在等待审批中途' });
  });

  it('状态词缺席时取闭集缺省词；认不出状态但给了状态词时原样保留；都没有就不画徽章', () => {
    expect(activityOf({ kindLabel: '条目', status: 'blocked' })?.statusLabel?.text).toBe('受阻');
    const unknown = activityOf({
      kindLabel: '同步任务',
      status: 'verifying',
      statusLabel: '校验中',
    });
    expect([unknown?.status, unknown?.statusLabel?.text]).toEqual([undefined, '校验中']);
    expect(activityOf({ kindLabel: '同步任务', status: 'verifying' })?.statusLabel).toBeUndefined();
  });

  it.each([
    [{ done: 5, total: 3 }],
    [{ done: 0, total: 0 }],
    [{ done: -1, total: 2 }],
    [{ done: 0.5, total: 2 }],
    ['3/7'],
  ])('不合法的进度整格不出（%j）', (progress) => {
    expect(activityOf({ kindLabel: '条目', progress })?.progress).toBeUndefined();
  });

  it('合法进度原样保留', () => {
    expect(
      activityOf({ kindLabel: '派生运行', progress: { done: 3, total: 7 } })?.progress,
    ).toEqual({
      done: 3,
      total: 7,
    });
  });

  it('类别词后的标签至多两枚、各自色调，超长截断', () => {
    expect(
      activityOf({
        kindLabel: '条目',
        tags: [{ label: '后台作业', tone: 'teal' }, '等待审批', '第三枚'],
      })?.tags,
    ).toEqual([
      { label: '后台作业', tone: 'teal' },
      { label: '等待审批', tone: 'slate' },
    ]);
  });

  it('没有类别词的活动不成立', () => {
    expect(activityOf({ status: 'running' })).toBeUndefined();
  });

  it('身份章种子、关联键与活动放置；认不出的放置当缺席', () => {
    const view = presentationOf({
      title: '合成',
      avatar: { seed: 'researcher' },
      correlation: { key: 'w-3' },
      placement: 'activity',
    });
    expect([view?.avatarSeed, view?.correlationKey, view?.placement]).toEqual([
      'researcher',
      'w-3',
      'activity',
    ]);
    expect(presentationOf({ title: '合成', placement: 'sidebar' })?.placement).toBeUndefined();
  });
});
