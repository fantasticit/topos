/**
 * **写前观察者的接线证据**：组合根给的观察者真的在每一次落盘**之前**被问到，
 * 而且问到时文件还是原来那份内容——宿主据此留下「改前快照」。
 *
 * 断在「观察时磁盘上的内容」而不是「观察者被调用过」：先写后问也能让调用计数变绿，
 * 而那正是改前快照全部丢失的形态。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createToolSuite } from '@/composition/index';
import type { Tool } from '@/tools';

import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function toolOf(tools: readonly Tool[], name: string): Tool {
  const tool = tools.find((candidate) => candidate.name === name);
  if (tool === undefined) {
    throw new Error(`工具表里没有 ${name}`);
  }
  return tool;
}

describe('写入工具在落盘之前通知写前观察者', () => {
  it('覆盖既有文件时，观察者看到的是改前内容', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const target = path.join(fixture.workspace.scope.root, 'note.txt');
    fs.writeFileSync(target, '改前');
    const seen: { path: string; contents: string | null }[] = [];
    const suite = createToolSuite(fixture.run, {
      requiredEnforcement: 'full',
      deploymentMode: 'workspace-write',
      workspaceWriteObserver: {
        beforeWrite(absolutePath) {
          seen.push({
            path: absolutePath,
            contents: fs.existsSync(absolutePath) ? fs.readFileSync(absolutePath, 'utf8') : null,
          });
          return Promise.resolve();
        },
      },
    });

    await toolOf(suite.tools, 'Read').execute({ path: target }, suite.context);
    const written = await toolOf(suite.tools, 'Write').execute(
      { path: target, contents: '改后' },
      suite.context,
    );

    expect(written.ok).toBe(true);
    expect(seen).toEqual([{ path: fs.realpathSync(target), contents: '改前' }]);
    expect(fs.readFileSync(target, 'utf8')).toBe('改后');
  });

  it('新建文件时观察者在文件出现之前被问到', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const target = path.join(fixture.workspace.scope.root, 'fresh.txt');
    const existedAtObservation: boolean[] = [];
    const suite = createToolSuite(fixture.run, {
      requiredEnforcement: 'full',
      deploymentMode: 'workspace-write',
      workspaceWriteObserver: {
        beforeWrite(absolutePath) {
          existedAtObservation.push(fs.existsSync(absolutePath));
          return Promise.resolve();
        },
      },
    });

    await toolOf(suite.tools, 'Write').execute({ path: target, contents: '新' }, suite.context);

    expect(existedAtObservation).toEqual([false]);
    expect(fs.existsSync(target)).toBe(true);
  });

  it('不给观察者时写入照旧', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const target = path.join(fixture.workspace.scope.root, 'plain.txt');
    const suite = createToolSuite(fixture.run, {
      requiredEnforcement: 'full',
      deploymentMode: 'workspace-write',
    });

    const result = await toolOf(suite.tools, 'Write').execute(
      { path: target, contents: '照旧' },
      suite.context,
    );

    expect(result.ok).toBe(true);
    expect(fs.readFileSync(target, 'utf8')).toBe('照旧');
  });
});
