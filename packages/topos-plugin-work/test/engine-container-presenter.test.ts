/**
 * **引擎会话的容器项不上清单卡、不出活动行。**
 *
 * 本机编程助手插件给每条引擎任务建一个容器项（`local-engines-<任务>`，派给 `self`），
 * 它由该插件自己的界面呈现；工作项这一侧按前缀把它挡在清单卡与活动行之外。
 * 同形状、换个前缀的项照常上卡——判据落在前缀上，不落在派给谁上。
 */
import type { AgentEvent } from '@topos/core/protocol';
import { describe, expect, it } from 'vitest';

import { assigneeTagOf } from '@/display-labels';
import { workPresenterFor } from '@/presenter';
import type { WorkItemView } from '@/wire';

function view(id: string): WorkItemView {
  return { id, title: `任务 ${id}`, status: 'in_progress', scope: 'session', assignee: 'self' };
}

function published(id: string): readonly AgentEvent[] {
  const events: AgentEvent[] = [];
  const presenter = workPresenterFor({ workspace: {}, sessionId: `s-${id}` }, (event) =>
    events.push(event),
  );
  presenter.publish('run-1', [view(id)], false);
  return events;
}

describe('引擎会话容器项', () => {
  it('容器前缀的项不发任何展示帧', () => {
    expect(published('local-engines-task-1')).toEqual([]);
  });

  it('同形状的普通项照常发帧（对照）', () => {
    expect(published('ordinary-task-1').length).toBeGreaterThan(0);
  });

  it('引擎执行项的派发键有自己的标签，不把内部键原样摆给用户', () => {
    const tag = assigneeTagOf({ assignee: 'topos.local-engines' });
    expect(tag).toBeDefined();
    expect(tag?.label).not.toBe('topos.local-engines');
  });
});
