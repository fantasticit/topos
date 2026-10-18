/**
 * 落点基线：改走平台的用户层键原语之后，用户已有的任务与运行记录必须逐字节同址。
 * 下面的字面量就是改动之前插件自己拼出来的键与目录段。
 */
import path from 'node:path';

import { createAgentHomeLayout } from '@topos/core';
import { describe, expect, it } from 'vitest';

import {
  automationDiagnosticsDirOf,
  automationLocksDirOf,
  automationRunsDirOf,
  automationSchedulerProgressPathOf,
  automationTaskDirOf,
  automationTaskKey,
  automationTasksPrefix,
} from '@/node/user-data.js';

describe('定时任务的用户层落点', () => {
  const root = path.join(path.sep, 'srv', 'topos');
  const layout = createAgentHomeLayout(root);

  it('任务文档键与目录等于改动前的字面量', () => {
    expect(automationTasksPrefix('u1')).toBe('users/u1/automation/tasks');
    expect(automationTaskKey('u1', 'daily')).toBe('users/u1/automation/tasks/daily.json');
    expect(automationTaskDirOf(layout, 'u1')).toBe(
      path.join(root, 'users', 'u1', 'automation', 'tasks'),
    );
    expect(automationRunsDirOf(layout, 'u1')).toBe(
      path.join(root, 'users', 'u1', 'automation', 'runs'),
    );
    expect(automationSchedulerProgressPathOf(layout, 'u1')).toBe(
      path.join(root, 'users', 'u1', 'automation', 'scheduler-health.json'),
    );
  });

  it('所有目录都在平台布局给出的用户层数据目录之下', () => {
    const base = layout.user('u1').dataDir('automation');
    for (const dir of [
      automationTaskDirOf(layout, 'u1'),
      automationRunsDirOf(layout, 'u1'),
      automationLocksDirOf(layout, 'u1'),
      automationDiagnosticsDirOf(layout, 'u1'),
    ]) {
      expect(path.dirname(dir)).toBe(base);
    }
  });

  it('不同用户落在不同目录', () => {
    expect(automationLocksDirOf(layout, 'u1')).not.toBe(automationLocksDirOf(layout, 'u2'));
  });
});
