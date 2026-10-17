/**
 * 落点基线：改走平台的用户层键原语之后，用户已有的任务与运行记录必须逐字节同址。
 * 下面的字面量就是改动之前插件自己拼出来的键与目录段。
 */
import path from 'node:path';

import { createAgentHomeLayout } from '@topos/core';
import { describe, expect, it } from 'vitest';

import {
  automationRunsDirSegments,
  automationTaskDirSegments,
  automationTaskKey,
  automationTasksPrefix,
} from '@/node/user-data.js';

describe('定时任务的用户层落点', () => {
  it('任务文档键与目录段等于改动前的字面量', () => {
    expect(automationTasksPrefix('u1')).toBe('users/u1/automation/tasks');
    expect(automationTaskKey('u1', 'daily')).toBe('users/u1/automation/tasks/daily.json');
    expect(automationTaskDirSegments('u1')).toEqual(['users', 'u1', 'automation', 'tasks']);
    expect(automationRunsDirSegments('u1')).toEqual(['users', 'u1', 'automation', 'runs']);
  });

  it('与平台布局给出的用户层数据目录是同一处', () => {
    const root = path.join(path.sep, 'srv', 'topos');
    const user = createAgentHomeLayout(root).user('u1');
    expect(path.join(root, ...automationTaskDirSegments('u1'))).toBe(
      path.join(user.dataDir('automation'), 'tasks'),
    );
    expect(path.join(root, ...automationRunsDirSegments('u1'))).toBe(
      path.join(user.dataDir('automation'), 'runs'),
    );
  });
});
