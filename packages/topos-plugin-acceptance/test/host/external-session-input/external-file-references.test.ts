/**
 * 文件引用经真实宿主的认领路径交给外部 Agent：引用解析到用户选中的工作区内容并形成独立副本；
 * 越出工作区的引用在提交应答前拒绝。
 *
 * P1-g：`@` 派发入口已删，改从模型优先引擎路径进入；引擎会话固定在工作区根执行，旧用例里
 * 「另选执行目录」那一半随 `@` 的目录附注一并消失。
 */
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import { ToposHost } from '../../fixtures/external-test-host.js';
import { mixedSupervisor, promptBody } from '../../fixtures/external-conversation-fixture.js';
import { pollExternal } from '../../fixtures/external-poll.js';
import { engineSubmit } from '../../fixtures/external-engine-submit.js';

it('文件引用指向用户选中的工作区内容并形成稳定副本，越界引用在应答前拒绝', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-files-'));
  const fixture = mixedSupervisor(createNodeProcessSupervisor());
  const host = new ToposHost({ home, homedir: home, processSupervisor: fixture.supervisor });
  try {
    await host.createWorkspace('workspace', '工作空间');
    host.selectWorkspace('workspace');
    await host.createSession('parent', 'workspace');
    const workspace = await host.workspaceOf('workspace');
    const source = path.join(workspace.scope.root, 'uploads', 'input.txt');
    await mkdir(path.dirname(source), { recursive: true });
    await writeFile(source, 'SELECTED_CONTENT');

    await engineSubmit(host, 'parent', '参考 @file{uploads/input.txt|input.txt} 完成检查');
    await pollExternal(() => fixture.prompts.length).toBe(1);
    // 引擎会话的首轮经上下文包交付（`instruction` 是 JSON 字段，引用随之再转义一层），先取出本轮指令。
    const head = promptBody(fixture.prompts[0]!).split('\n\n')[0]!;
    const packet = JSON.parse(head.split('\n').slice(1).join('\n')) as { instruction: string };
    const match = /"path":("(?:[^"\\]|\\.)*")/u.exec(packet.instruction);
    expect(match).not.toBeNull();
    const file = JSON.parse(match![1]!) as string;
    expect(await readFile(file, 'utf8')).toBe('SELECTED_CONTENT');
    await writeFile(source, 'LATER_CONTENT');
    expect(await readFile(file, 'utf8')).toBe('SELECTED_CONTENT');

    await pollExternal(() => host.sessions.require('parent').phase).toBe('idle');
    await expect(
      engineSubmit(host, 'parent', '引用 @file{uploads/../../private.txt}'),
    ).rejects.toThrow();
    expect(fixture.prompts).toHaveLength(1);
  } finally {
    await host.closePluginDataScopes();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
