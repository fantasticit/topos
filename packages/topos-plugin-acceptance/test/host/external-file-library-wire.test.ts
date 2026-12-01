/**
 * 外部 Agent 文件入库纵切（硬切 C3a 自宿主包 `external-files-live` 迁入）：真实宿主 +
 * 真实外部 Agent + 真实资料库，入库经插件间调用（G3 / U10），帧由资料库插件造好。
 *
 * P1-g：`@` 派发入口已删。原先经 `@` 发起对话任务、验证「执行中工具过程与文件入库 / 只有正文
 * 链接也入库 / 资料库缺席时降级提示」的三条随入口删除：文件入库只挂在对话任务（交接、团队成员）
 * 的呈现上，模型优先引擎会话不走这条路，用户直发没有别的入口能触发它。入库端口本身的越界与
 * 版本规则仍由下面这条直接验证。
 */
import { dispatchControl } from '@/control.js';
import { mkdtemp, readFile, rm, mkdir, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { publishExternalFile } from '@topos/plugin-external-agent/node';
import {
  createExternalFileLibrary,
  EXTERNAL_AGENT_PLUGIN_ID as ownerId,
  EXTERNAL_PRESENTATION_EVENT,
  restoreExternalFileVersions,
  type ExternalTask,
} from '@topos/plugin-external-agent';
import type { AgentEvent } from '@topos/core/protocol';
import { artifactFrameOf, artifactLibraryFor } from '@topos/plugin-artifact';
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
    const versions: unknown[] = [];
    await restoreExternalFileVersions(
      task,
      async () => owner,
      async (_task, events) => {
        versions.push(...events);
      },
      files,
    );
    expect(versions.map((event) => artifactFrameOf(event as AgentEvent))).toContainEqual({
      kind: 'superseded',
      id: first.id,
      by: second.id,
    });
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
    const persisted: unknown[] = [];
    const recordVersions = async (_task: ExternalTask, events: readonly AgentEvent[]) => {
      persisted.push(...events);
      await owner.log.append(
        // 与平台呈现端口落盘的形状一致：一帧一条、封存 agent-events。
        events.map((event) => ({
          type: 'extension' as const,
          extType: EXTERNAL_PRESENTATION_EVENT,
          at: Date.now(),
          payload: { taskId: task.id },
          modelProjection: { version: 1 as const, kind: 'none' as const },
          uiPresentation: { version: 1 as const, kind: 'agent-events' as const, events: [event] },
        })),
      );
    };
    await restoreExternalFileVersions(task, async () => owner, recordVersions, files);
    const count = persisted.length;
    expect(count).toBeGreaterThan(0);
    await restoreExternalFileVersions(task, async () => owner, recordVersions, files);
    expect(persisted).toHaveLength(count);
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
