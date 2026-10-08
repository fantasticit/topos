/**
 * **去重真的接在出口上**——闸门本身的用例证明不了这件事。
 *
 * `external-file-notice-gate.test.ts` 钉的是「说几遍」这条判据；本文件钉的是
 * `presentationIo` 的 `files` 真的问过它。两者缺一不可：把
 * `notices.shouldWarn(...)` 那三行从 `external-presentation.ts` 整个摘掉，
 * **本包 1700 条用例一条都不红**（实测）——也就是说这条纪律此前一直裸奔，
 * 它是不是还生效，全靠没人动过那几行。
 *
 * 这正是 `CLAUDE.md` 里 Wire 那一条说的形态：有实现、有用例、也接上了，
 * 唯独「接上了」本身没有任何一处证明得了。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import type { ExternalTask } from '@topos/plugin-external-agent';
import type { AgentEvent } from '@topos/core/protocol';
import { ToposHost } from '@test/test-host.js';
import { externalRuntimeFor } from '@/external-agent-runtime.js';
import { createExternalPresentation, presentationIo } from '@/external-presentation.js';
import { EXTERNAL_FILE_NOTICE_CODE } from '@/external-file-notice.js';
import { memoryFileLibrary } from './external-file-library-fixture.js';

async function fixture(name: string) {
  const home = await mkdtemp(path.join(os.tmpdir(), `topos-${name}-`));
  const host = new ToposHost({ home, homedir: home });
  await host.createWorkspace('workspace');
  const owner = await externalRuntimeFor(host).openSession('workspace', 'parent');
  return {
    home,
    owner,
    root: owner.workspace.scope.root,
    async close() {
      await host.closePluginDataScopes();
      host.dispose();
      await rm(home, { recursive: true, force: true });
    },
  };
}

/** 授权范围只有工作区那一棵树；别处的文件一律落在 `ExternalFileOutOfScopeError` 上。 */
function taskOf(root: string): ExternalTask {
  return {
    id: 'task',
    ownerSessionId: 'parent',
    directory: { project: root, cwd: root },
  } as ExternalTask;
}

/**
 * 按**稳定标识**认这条提示，不按措辞认。
 *
 * `CLAUDE.md` 的关键约束里写着「测行为不测表现层：禁止断言文案」——本文件第一版断的是
 * `toContain('额外可访问目录')`，机检（`topos/no-presentation-assertion`）拦不住它，
 * 但一次合法的文案润色就会把它打红。`code` 是为此存在的。
 */
function noticesOf(events: readonly AgentEvent[]): AgentEvent[] {
  return events.filter(
    (event) => event.type === 'notice' && event.code === EXTERNAL_FILE_NOTICE_CODE,
  );
}

/** 16 MiB 是预览上限；多给 1 MiB 就稳稳越过去。 */
const OVER_PREVIEW_LIMIT = Buffer.alloc(17 * 1024 * 1024, 0x61);

it('授权目录之外的同一个文件，跨轮只播报一次', async () => {
  const box = await fixture('external-notice-wire');
  try {
    const elsewhere = path.join(box.home, 'another-repo');
    await mkdir(elsewhere, { recursive: true });
    const outside = path.join(elsewhere, 'SKILL.md');
    await writeFile(outside, 'OUTSIDE');
    const seen: AgentEvent[] = [];
    const io = presentationIo({
      openSession: async () => box.owner,
      emit: (_task, event) => seen.push(event),
      files: memoryFileLibrary(),
    });
    const task = taskOf(box.root);

    /* 三轮都引用同一个越界文件，每轮收尾都按真实路径 forget 掉那一轮。 */
    for (const turn of ['turn-1', 'turn-2', 'turn-3']) {
      await io.files(task, turn, [outside]);
      io.forget(turn);
    }

    expect(noticesOf(seen)).toHaveLength(1);
  } finally {
    await box.close();
  }
});

it('组合根在轮次完成时回收可重试文件提示状态', async () => {
  const box = await fixture('external-notice-complete-wire');
  try {
    const missing = path.join(box.root, 'missing.md');
    const seen: AgentEvent[] = [];
    const task = {
      ...taskOf(box.root),
      workspaceId: 'workspace',
      delivery: 'conversation',
      profile: { provider: 'claude', name: 'Claude Code' },
      current: { id: 'turn-1' },
    } as ExternalTask;
    const presentation = createExternalPresentation({
      openSession: async () => box.owner,
      emit: (_task, event) => seen.push(event),
      files: memoryFileLibrary(),
    });

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await presentation.observe(task, {
        kind: 'provider',
        at: attempt + 1,
        instructionId: 'turn-1',
        data: { kind: 'text', text: `[产物](${missing})` },
      });
      await presentation.complete(task);
    }

    expect(noticesOf(seen)).toHaveLength(2);
  } finally {
    await box.close();
  }
});

/**
 * **靶心：文件大小不是用户那一侧的静态配置，是这位 Agent 自己在改的东西。**
 *
 * 写大 → 裁小（正常发布）→ 又写大。第三次必须重新说一遍，否则用户看到的是预览无声
 * 无息停止更新——`rules/ux-design-principles.md` 把这种降级判为不可接受，而它比多说
 * 一遍糟得多：用户分不出「这次没生成」和「这次根本没写」。
 *
 * 这条走真实 `publishExternalFile`：超限判的是 `stat` 出来的实时大小，
 * 「裁小那一轮真的发布成功了」也因此是真的，不是造出来的。
 */
it('超限的文件被裁小后又写大，重新播报而不是永久沉默', async () => {
  const box = await fixture('external-notice-resize');
  try {
    const target = path.join(box.root, 'report.md');
    const seen: AgentEvent[] = [];
    const io = presentationIo({
      openSession: async () => box.owner,
      emit: (_task, event) => seen.push(event),
      files: memoryFileLibrary(),
    });
    const task = taskOf(box.root);

    await writeFile(target, OVER_PREVIEW_LIMIT);
    await io.files(task, 'turn-1', [target]);
    io.forget('turn-1');
    expect(noticesOf(seen)).toHaveLength(1);

    // 这一轮 Agent 把它裁小了：正常发布，没有新的警告。
    await writeFile(target, 'SMALL');
    await io.files(task, 'turn-2', [target]);
    io.forget('turn-2');
    expect(noticesOf(seen)).toHaveLength(1);

    // 又写大了——这是新消息，不是上一次那条的重复。
    await writeFile(target, OVER_PREVIEW_LIMIT);
    await io.files(task, 'turn-3', [target]);

    expect(noticesOf(seen)).toHaveLength(2);
  } finally {
    await box.close();
  }
});

/**
 * **写成功不构成「提及也可以了」的证据。**
 *
 * 对话任务的 `access` 未设 ⇒ `claimableFile` 对 `write` 不受限，同一个越界文件因此
 * 可以被认领进库；而 `mention` 那一档仍然拒。账本若不按 provenance 分桶，写那次的成功
 * 会把提及那次的账清掉，于是每一轮先 write 后 mention 都重新播报——原症状原样回来，
 * 屏幕上还自相矛盾：文件刚进资料库，紧接着一句「未生成预览：不在授权范围内」。
 */
it('同一个越界文件先写后提及，跨三轮仍然只说一次', async () => {
  const box = await fixture('external-notice-provenance');
  try {
    const elsewhere = path.join(box.home, 'another-repo');
    await mkdir(elsewhere, { recursive: true });
    const outside = path.join(elsewhere, 'SKILL.md');
    await writeFile(outside, 'OUTSIDE');
    const seen: AgentEvent[] = [];
    const io = presentationIo({
      openSession: async () => box.owner,
      emit: (_task, event) => seen.push(event),
      files: memoryFileLibrary(),
    });
    const task = taskOf(box.root);

    for (const turn of ['turn-1', 'turn-2', 'turn-3']) {
      await io.files(task, turn, [outside], 'write');
      await io.files(task, turn, [outside], 'mention');
      io.forget(turn);
    }

    expect(noticesOf(seen)).toHaveLength(1);
  } finally {
    await box.close();
  }
});

/**
 * **三个不同文件必须说出三句不同的话。**
 *
 * 去重不该动——它们确实是三个文件、三个下一步；该动的是措辞。只给叶子名的话，
 * `repo-a/SKILL.md`、`repo-b/SKILL.md`、`repo-c/SKILL.md` 在屏幕上是三条逐字节相同的
 * 通知，用户既不知道说的是哪个，也不知道这是三个不同文件——与原缺陷在屏幕上是同一件事。
 *
 * 断「彼此不同」，不断具体措辞：文案可以润色，可区分不能丢。
 */
it('同叶子名不同目录的三个文件，三条通知彼此可区分', async () => {
  const box = await fixture('external-notice-samename');
  try {
    const targets: string[] = [];
    for (const repo of ['repo-a', 'repo-b', 'repo-c']) {
      const dir = path.join(box.home, repo);
      await mkdir(dir, { recursive: true });
      const file = path.join(dir, 'SKILL.md');
      await writeFile(file, repo);
      targets.push(file);
    }
    const seen: AgentEvent[] = [];
    const io = presentationIo({
      openSession: async () => box.owner,
      emit: (_task, event) => seen.push(event),
      files: memoryFileLibrary(),
    });

    await io.files(taskOf(box.root), 'turn-1', targets);

    const said = noticesOf(seen).map((event) => String((event as { message?: unknown }).message));
    expect(said).toHaveLength(3);
    expect(new Set(said).size).toBe(3);
  } finally {
    await box.close();
  }
});
