/**
 * 文件引用经真实宿主的认领路径交给外部 Agent：执行目录换成别处时，引用仍解析到用户选中的
 * 工作区内容并形成独立副本；越出工作区的引用在提交应答前拒绝。
 */
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import { ToposHost } from '../../fixtures/external-test-host.js';
import { mixedSupervisor } from '../../fixtures/external-conversation-fixture.js';
import { pollExternal } from '../../fixtures/external-poll.js';
import { externalProjectNote } from '../../fixtures/external-project-note.js';

function submitWith(host: ToposHost, text: string, project: string) {
  return host.submit(
    'parent',
    text,
    'read-only',
    undefined,
    undefined,
    undefined,
    undefined,
    externalProjectNote(project),
  );
}

it('切换执行目录时，文件引用仍指向用户选中的工作区内容并形成稳定副本', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-files-'));
  const fixture = mixedSupervisor(createNodeProcessSupervisor());
  const host = new ToposHost({ home, homedir: home, processSupervisor: fixture.supervisor });
  try {
    await host.createWorkspace('workspace', '工作空间');
    host.selectWorkspace('workspace');
    await host.createSession('parent', 'workspace');
    const workspace = await host.workspaceOf('workspace');
    const source = path.join(workspace.scope.root, 'uploads', 'input.txt');
    const project = path.join(home, 'another-project');
    await mkdir(path.dirname(source), { recursive: true });
    await mkdir(path.join(project, 'uploads'), { recursive: true });
    await writeFile(source, 'SELECTED_CONTENT');
    await writeFile(path.join(project, 'uploads', 'input.txt'), 'WRONG_CONTENT');

    await submitWith(
      host,
      '@agent{codex} 参考 @file{uploads/input.txt|input.txt} 完成检查',
      project,
    );
    await pollExternal(() => fixture.prompts.length).toBe(1);
    const match = /"path":("(?:[^"\\]|\\.)*")/u.exec(fixture.prompts[0]!);
    expect(match).not.toBeNull();
    const file = JSON.parse(match![1]!) as string;
    expect(await readFile(file, 'utf8')).toBe('SELECTED_CONTENT');
    await writeFile(source, 'LATER_CONTENT');
    expect(await readFile(file, 'utf8')).toBe('SELECTED_CONTENT');

    await pollExternal(() => host.sessions.require('parent').phase).toBe('idle');
    await expect(
      submitWith(host, '@agent{codex} 引用 @file{uploads/../../private.txt}', project),
    ).rejects.toThrow();
    expect(fixture.prompts).toHaveLength(1);
  } finally {
    await host.closePluginDataScopes();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
