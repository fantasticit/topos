/**
 * 记忆落点改走通用原语 `dataDir` 之后，**物理路径与改动之前逐字节相同**。
 *
 * 这是用户已有记忆不丢的唯一证据：基线是改动前 Memory 实际写盘的两处目录
 * ——`<AGENT_HOME>/users/<uid>/memory` 与 `<AGENT_HOME>/users/<uid>/workspaces/<wsid>/memory`
 * （候选在后者的 `proposals/` 下）——这里把它们写成字面量，不从任何被测代码推导。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createNodeMemoryPersistence } from '@/node/persistence.js';
import {
  MEMORY_DATA_DIR_NAME,
  memoryProposalsDirOf,
  userMemoryDirOf,
  workspaceMemoryDirOf,
} from '@/paths.js';
import { memoryStorageKey } from '@/storage-key.js';

import { makeAgentFixture, type AgentFixture } from '@topos/core/testing';

const SRC = path.resolve(import.meta.dirname, '..', 'src');

function sourceFiles(dir: string): readonly string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(target);
    }
    return /\.tsx?$/u.test(entry.name) ? [target] : [];
  });
}

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

describe('记忆落点与改动前基线逐字节一致', () => {
  it('三处目录等于基线字面量', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const home = fixture.runtime.home;
    const user = fixture.runtime.layout.user('u1');
    const workspace = fixture.workspace.scope.paths;
    const userBaseline = [home, 'users', 'u1', 'memory'].join(path.sep);
    const workspaceBaseline = [home, 'users', 'u1', 'workspaces', 'w1', 'memory'].join(path.sep);

    expect(MEMORY_DATA_DIR_NAME).toBe('memory');
    expect(userMemoryDirOf(user)).toBe(userBaseline);
    expect(workspaceMemoryDirOf(workspace)).toBe(workspaceBaseline);
    expect(memoryProposalsDirOf(workspace)).toBe(`${workspaceBaseline}/proposals`);
  });

  it('经运行时真实写盘：用户层、工作区层记录与候选都落在基线目录里', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const home = fixture.runtime.home;
    const persistence = createNodeMemoryPersistence(fixture.run);

    await persistence.repository.create({
      id: 'user-rule',
      scope: 'user',
      text: '回复使用中文',
      source: 'user',
    });
    await persistence.repository.create({
      id: 'workspace-rule',
      scope: 'workspace',
      text: '发布前运行验证',
      source: 'user',
    });
    await persistence.proposals.create({
      id: 'candidate-1',
      operation: 'add',
      suggested: { scope: 'workspace', text: '保留结构化错误' },
      reason: '已确认规则',
      source: {
        sessionId: fixture.session.log.sessionId,
        runId: fixture.run.runId,
        fromSeq: 1,
        toSeq: 1,
        promptVersion: 'memory-organizer/1',
      },
    });

    const users = path.join(home, 'users', 'u1');
    expect(
      existsSync(path.join(users, 'memory', 'records', `${memoryStorageKey('user-rule')}.json`)),
    ).toBe(true);
    expect(
      existsSync(
        path.join(
          users,
          'workspaces',
          'w1',
          'memory',
          'records',
          `${memoryStorageKey('workspace-rule')}.json`,
        ),
      ),
    ).toBe(true);
    expect(existsSync(path.join(users, 'workspaces', 'w1', 'memory', 'proposals'))).toBe(true);
  });
});

describe('记忆落点只有一处判据', () => {
  it('core 布局里不再有 Memory 专用字段，记忆目录只能经 dataDir 取得', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const user = fixture.runtime.layout.user('u1');
    const workspace = fixture.workspace.scope.paths;

    expect(user).not.toHaveProperty('memoryDir');
    expect(workspace).not.toHaveProperty('memory');
  });

  it('源码不再读取 core 布局里的 Memory 专用字段（memoryDir / paths.memory）', () => {
    const leaks = sourceFiles(SRC).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, index) =>
          /\.memoryDir\b|paths\.memory\b/u.test(line)
            ? [`${path.relative(SRC, file)}:${String(index + 1)}`]
            : [],
        ),
    );

    expect(leaks).toEqual([]);
  });
});
