import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { TranscriptPane } from '@/AppTranscript.js';
import { applyFrame, emptyTranscript } from '@/transcript-model.js';

afterEach(cleanup);
function paint(events: readonly Record<string, unknown>[]) {
  const transcript = events.reduce(
    (state, event, index) =>
      applyFrame(state, {
        v: 1,
        seq: index + 1,
        ts: index + 1,
        runId: 'r',
        kind: 'event',
        event,
      } as never),
    emptyTranscript(),
  );
  render(<TranscriptPane transcript={transcript} session={undefined} />);
  return transcript.rows.map((row) =>
    document.querySelector(`[data-dock-target=${JSON.stringify(row.id)}]`),
  );
}
function work(id: string) {
  return { id, title: id, status: 'in_progress', scope: 'session', assignee: 'self' };
}
function member(name: string) {
  return {
    type: 'member.started',
    member: name,
    expert: 'researcher',
    workItemId: name,
    task: name,
  };
}

it('清单内两条工作项各自拥有不同的真实锚点', () => {
  const anchors = paint([{ type: 'work.delta', added: [work('w1'), work('w2')] }]);
  expect(anchors).toHaveLength(2);
  expect(anchors.every((anchor) => anchor !== null)).toBe(true);
  expect(anchors[0]).not.toBe(anchors[1]);
});
it('成员卡拥有自己行的锚点', () => {
  expect(paint([member('侦查手')])[0]).not.toBeNull();
});
it('同一团队的两位成员拥有不同锚点', () => {
  const anchors = paint([member('侦查手'), member('撰稿手')]);
  expect(anchors.every((anchor) => anchor !== null)).toBe(true);
  expect(anchors[0]).not.toBe(anchors[1]);
});
it('子代理卡通过真实插件渲染带上锚点', () => {
  expect(
    paint([{ type: 'subagent.started', id: 'child', expert: 'researcher', task: '查端点' }])[0],
  ).not.toBeNull();
});
it('工作流的工作项事实通过清单渲染提供锚点', () => {
  expect(
    paint([
      {
        type: 'work.delta',
        added: [{ ...work('workflow-1'), origin: { kind: 'workflow', id: 'release' } }],
      },
    ])[0],
  ).not.toBeNull();
});
it('普通工具不声明活动锚点', () => {
  paint([{ type: 'tool.started', callId: 'c1', name: 'Read', input: { path: 'file' } }]);
  expect(document.querySelector('[data-dock-target]')).toBeNull();
});
