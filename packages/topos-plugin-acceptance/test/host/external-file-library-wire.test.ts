/**
 * 本机编程助手的文件入库纵切（硬切 C3a 自宿主包 `external-files-live` 迁入）：真实宿主 +
 * 真实本机编程助手插件 + 真实资料库，入库经插件间调用（G3 / U10），帧由资料库插件造好。
 *
 * 引擎会话的执行中工具过程与文件入库、只有正文链接也入库、资料库缺席时降级提示三条见
 * `external-engine-files-wire.test.ts`。入库端口本身的越界与版本规则仍由下面这条直接验证；
 * 旧插件里重放历史版本帧的那一半随它的唯一调用方（对话投递恢复）一并下线。
 */
import { dispatchControl } from '@/control.js';
import { mkdtemp, readFile, rm, mkdir, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { publishExternalFile } from '@topos/plugin-local-engines/node';
import {
  createExternalFileLibrary,
  EXTERNAL_AGENT_PLUGIN_ID as ownerId,
  type ExternalTask,
} from '@topos/plugin-local-engines';
import { artifactLibraryFor } from '@topos/plugin-artifact';
import { ToposHost } from '../fixtures/external-test-host.js';
import { sessionOf } from '../fixtures/external-owner.js';
import { invokePeerControl } from '@/plugin-call-rpc.js';
import { createPluginPeerAccess } from '@topos/plugin-runtime';

import {
  artifactControlRequest,
  externalWithArtifactContributions,
} from '../fixtures/artifact-host.js';

it('只预览已核验目录内的文件，拒绝父目录和目录链接越界，快照不修改源文件', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-file-scope-'));
  const host = new ToposHost({
    home,
    homedir: home,
    pluginContributions: await externalWithArtifactContributions(),
  });
  try {
    await host.createWorkspace('workspace');
    const owner = await sessionOf(host, 'workspace', 'parent');
    // 入库端口照插件自己那样建：本代身份签发的插件间调用端口，授权取自真实清单。
    const registry = host.pluginContributions!;
    const caller = registry.activePlugins().find((plugin) => plugin.id === ownerId)!;
    const files = createExternalFileLibrary(
      createPluginPeerAccess({
        registry,
        caller,
        invoke: (record, method, params, signal) =>
          invokePeerControl(host, record, method, params, signal),
      }),
    );
    const publish = (turn: string, file: string) =>
      publishExternalFile(owner, task, turn, file, 'mention', files);
    const root = owner.workspace.scope.root;
    const task = {
      id: 'task',
      workspaceId: 'workspace',
      ownerSessionId: 'parent',
      directory: { cwd: root },
    } as ExternalTask;
    await writeFile(path.join(root, 'index.html'), 'FIRST_SNAPSHOT');
    const first = (await publish('turn', 'index.html'))!;
    const refused = await dispatchControl(
      host,
      artifactControlRequest(1, 'library.delete', {
        workspaceId: 'workspace',
        id: first.id,
        confirmed: true,
      }),
    );
    expect(refused).toMatchObject({ error: { data: { code: 'DELETE_EXTERNAL_FILE' } } });
    expect((await publish('turn', 'index.html'))?.id).toBe(first.id);
    await writeFile(path.join(root, 'index.html'), 'SECOND_SNAPSHOT');
    const second = (await publish('turn-2', 'index.html'))!;
    expect(second.id).not.toBe(first.id);
    expect(second.supersedes).toBe(first.id);
    const retrieved = await dispatchControl(
      host,
      artifactControlRequest(2, 'library.retrieve', {
        workspaceId: 'workspace',
        id: first.id,
      }),
    );
    expect(retrieved).toMatchObject({ result: { name: 'index.html' } });
    expect(await readFile(path.join(root, 'index.html'), 'utf8')).toBe('SECOND_SNAPSHOT');
    await mkdir(path.join(root, 'a'));
    await mkdir(path.join(root, 'b'));
    await writeFile(path.join(root, 'a/index.html'), 'A');
    await writeFile(path.join(root, 'b/index.html'), 'B');
    const a1 = (await publish('turn', 'a/index.html'))!;
    const b1 = (await publish('turn', 'b/index.html'))!;
    expect(a1.supersedes).toBeUndefined();
    expect(b1.supersedes).toBeUndefined();
    await writeFile(path.join(root, 'a/index.html'), 'A2');
    const a2 = (await publish('turn', 'a/index.html'))!;
    expect(a2.supersedes).toBe(a1.id);
    expect(
      (await artifactLibraryFor(owner.workspace).search({ sessionId: 'parent' })).map(
        (entry) => entry.artifact.id,
      ),
    ).toContain(b1.id);
    const outside = path.join(home, 'outside');
    await mkdir(outside);
    await writeFile(path.join(outside, 'secret.txt'), 'OUTSIDE_CONTENT');
    await symlink(outside, path.join(root, 'linked'), 'junction');
    await expect(publish('turn', path.join(outside, 'secret.txt'))).rejects.toThrow();
    await expect(publish('turn', 'linked/secret.txt')).rejects.toThrow();
  } finally {
    await host.closePluginDataScopes();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
