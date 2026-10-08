import { mkdtemp, writeFile, rm, realpath } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import {
  bindExternalSession,
  readExternalBinding,
  upsertExternalProfile,
} from '@topos/plugin-external-agent';
import { openProcess } from '@cli/commands/runtime-scopes.js';
import { createCliExternalRuntime } from '../../fixtures/cli-external/external-runtime.js';
import { externalWireFixture } from '../../fixtures/cli-external/external-wire.js';
import { createExternalProcessPlatformFixture } from '../../fixtures/cli-external/external-process-platform.js';

it('绑定发布后首次任务索引写失败，重建索引后能继续且不重放原指令', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-index-'));
  const fixture = await externalWireFixture(home);
  const context = openProcess({ home, homedir: home, env: process.env });
  let runtime: ReturnType<typeof createCliExternalRuntime> | undefined;
  let processPlatform: Awaited<ReturnType<typeof createExternalProcessPlatformFixture>> | undefined;
  const scope = { userId: 'local', workspaceId: 'default' };
  try {
    await upsertExternalProfile(context.docs, {
      id: 'codex',
      name: 'Codex',
      provider: 'codex',
      command: fixture.command,
      enabled: true,
    });
    processPlatform = await createExternalProcessPlatformFixture(
      context,
      process.env,
      fixture.command,
    );
    runtime = createCliExternalRuntime(
      context,
      'local',
      process.env,
      undefined,
      processPlatform.runs,
    );
    await runtime.ready;
    /*
     * **绑定里的项目目录必须是 realpath**，与两个宿主的绑定入口一致
     * （`external-session.ts` 的 `resolveBinding`、`external-agent-session.ts` 都先
     * `realpath` 再写绑定）。任务派发拿到的 `directory.project` 同样来自
     * `workspace.prepare` 的 `realpath`，而日志镜像回写绑定时按字符串比对这一项。
     *
     * 这里直接调 `bindExternalSession` 绕过了宿主那一层，写进未规范化的路径就会在
     * macOS 上把本用例送进另一条路：`os.tmpdir()` 是 `/var/folders/...`，realpath 后
     * 变成 `/private/var/folders/...`，镜像回写被判成"改了项目目录"而拒绝，于是
     * 提交在**第一次 `/tasks/` 写入发生之前**就失败——下面那个故障注入根本没被触发，
     * 这条用例名义上验的索引恢复一次都没跑到。
     */
    const project = await realpath(fixture.project);
    await bindExternalSession(context.docs, {
      ...scope,
      engine: 'external',
      agent: 'codex',
      project,
      sessionId: 'owner',
    });
    const write = context.docs.write.bind(context.docs);
    let injected = false;
    context.docs.write = async (key, text) => {
      if (!injected && key.includes('/tasks/')) {
        injected = true;
        throw new Error('一次性索引写入失败');
      }
      await write(key, text);
    };
    await expect(runtime.submit('owner', 'default', 'first', async () => true)).rejects.toThrow();
    // 失败必须来自注入的索引写入，否则本用例是在验别的东西。
    expect(injected).toBe(true);
    const binding = await readExternalBinding(context.docs, 'owner', scope);
    expect(binding?.taskId).toBeDefined();
    await runtime.manager.recover();
    await writeFile(path.join(fixture.project, 'release'), '');
    const retried = await runtime.submit('owner', 'default', 'retry', async () => true);
    const result = await runtime.manager.wait(retried.id, 'owner');
    expect(result.status).toBe('completed');
    expect(retried.id).toBe(binding?.taskId);
    /*
     * **`input` 事件记的是真正发给 provider 的那一份轮次文本，不是用户那句话。**
     *
     * `task-execution.ts` 在指令后面接一条语言规矩，两条投递分支共用一处；按
     * 「模型可见即已记录」，进了模型请求的东西就必须能从日志重建，所以它出现在这里
     * 是对的。因此本条断言不再逐字比对整段文本——那样比的是提示词的措辞，
     * 而这条用例要守的是**只有重试那一条进过 provider、原指令没有被重放**。
     */
    const delivered = (await runtime.manager.options.journal.read(result))
      .filter((row) => row.event.kind === 'input')
      .map((row) => row.event.text ?? '');
    expect(delivered).toHaveLength(1);
    expect(delivered[0]?.startsWith('retry')).toBe(true);
    expect(delivered.some((text) => text.includes('first'))).toBe(false);
  } finally {
    await runtime?.close();
    await processPlatform?.close();
    context.dispose();
    await rm(home, { recursive: true, force: true });
  }
}, 30000);
