import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { ToposHost } from '@/host.js';
import { externalRuntimeFor } from '@/external-agent-runtime.js';
import { prepareConversationInput } from '@/external-conversation-input.js';

it('切换执行目录时，文件引用仍指向用户选中的工作区内容并形成稳定快照', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-files-'));
  const host = new ToposHost({ home, homedir: home });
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
    const text = '参考 @file{uploads/input.txt|input.txt} 完成检查';
    const prepared = await prepareConversationInput(
      host,
      'parent',
      {
        id: 'input',
        text: `@agent{codex} ${text}`,
        at: 1,
        sandboxMode: 'read-only',
        externalProject: project,
      },
      { agent: 'codex', text },
    );
    const match = /"path":("(?:[^"\\]|\\.)*")/u.exec(prepared.address.text);
    expect(match).not.toBeNull();
    const file = JSON.parse(match![1]!) as string;
    expect(await readFile(file, 'utf8')).toBe('SELECTED_CONTENT');
    await writeFile(source, 'LATER_CONTENT');
    expect(await readFile(file, 'utf8')).toBe('SELECTED_CONTENT');
    const resumed = await prepareConversationInput(
      host,
      'parent',
      {
        id: 'input',
        text: `@agent{codex} ${text}`,
        at: 1,
        sandboxMode: 'read-only',
        externalProject: project,
        externalInputSnapshot: prepared.snapshot,
      },
      { agent: 'codex', text },
    );
    expect(resumed.address.text).toBe(prepared.address.text);
    await expect(
      prepareConversationInput(
        host,
        'parent',
        {
          id: 'escape',
          text: '@agent{codex} 引用',
          at: 2,
          sandboxMode: 'read-only',
          externalProject: project,
        },
        { agent: 'codex', text: '@file{uploads/../../private.txt}' },
      ),
    ).rejects.toThrow();
  } finally {
    await externalRuntimeFor(host).close();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
