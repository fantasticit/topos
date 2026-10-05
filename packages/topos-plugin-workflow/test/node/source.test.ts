/**
 * 流程来源的 Node 实现（tasks 1.1 / 1.2）。
 *
 * 与技能来源同形态，但多一件事：`list()` 要**读文件却只交出元数据**。因此这里
 * 最该钉住的是那条负向性质——列表里一个字的正文都没有。它不是性能优化：
 * 几十个流程的正文全灌进初始上下文，上下文还没开始干活就没了。
 *
 * 另有一条与技能来源刻意不同：**frontmatter 坏掉不算「没有这个流程」**。静默跳过的
 * 现象是"我写的流程模型看不见"，而这与"我还没写"完全无法区分。
 *
 * tasks 8.6 把这条的**接线形态**改了一次（用例随之改向，见文件末尾那一组）：从前
 * `list()` 遇到坏模板直接抛，于是一份写坏的模板打死整次发现——为了让一个错误可见，
 * 把其余流程全弄没了。现在改成「坏的那份不可用 + 一条拿得到的诊断」，其余照常加载。
 * 换来的可见性必须真的到手，因此下面钉的是**诊断说得出是哪个流程、哪一处不对**；
 * 少了这一条，降级就退回成了当初报错要防的静默忽略。
 *
 * 降级只发生在**发现**阶段。真去实例化一份坏模板（`workflow_start`）必须照旧硬失败，
 * 这两条路的差别本文件末尾有专门用例钉着。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  WORKFLOW_DIRECTORY_NAME,
  WORKFLOW_FILE_NAME,
  createNodeWorkflowSource,
  workflowRootOf,
} from '@/node/source';
import type { ToolContext } from '@topos/core';
import { createWorkflowTools } from '@/tools';
import type { WorkStore } from '@topos/plugin-work';
import type { WorkflowDiagnostic } from '@/diagnostics';

let root = '';
let workflowsDir = '';

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'topos-workflows-'));
  workflowsDir = path.join(root, 'workflows');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function writeWorkflow(name: string, body: string): Promise<void> {
  await mkdir(path.join(workflowsDir, name), { recursive: true });
  await writeFile(path.join(workflowsDir, name, WORKFLOW_FILE_NAME), body, 'utf8');
}

function longTemplate(): string {
  const lines = ['---', 'description: 代码评审的标准流程', 'whenToUse: 有人提了 PR 时', '---', ''];
  for (let index = 0; index < 300; index += 1) {
    lines.push(`## 步骤${index} [必经]`, `正文第 ${index} 段，含独有标记 BODYMARK${index}。`);
  }
  return lines.join('\n');
}

describe('Node 流程来源', () => {
  it('目录与正文文件名由 Workflow owner 统一派生', () => {
    expect(WORKFLOW_DIRECTORY_NAME).toBe('workflows');
    expect(WORKFLOW_FILE_NAME).toBe('WORKFLOW.md');
    expect(workflowRootOf(root)).toBe(path.join(root, 'workflows'));
  });

  it('启动只暴露元数据：正文三百行，列表里一个字都没有', async () => {
    await writeWorkflow('review', longTemplate());
    const source = createNodeWorkflowSource({ dir: workflowsDir });

    const metas = await source.list();

    expect(metas).toHaveLength(1);
    const serialized = JSON.stringify(metas);
    expect(serialized).not.toContain('BODYMARK');
    expect(serialized).not.toContain('步骤0');
    expect(serialized).not.toContain('必经');
    expect(metas[0]).toEqual({
      name: 'review',
      description: '代码评审的标准流程',
      whenToUse: '有人提了 PR 时',
    });
  });

  it('正文只在显式请求后才拿得到', async () => {
    await writeWorkflow('review', longTemplate());
    const source = createNodeWorkflowSource({ dir: workflowsDir });

    const body = await source.load('review');

    expect(body).toContain('BODYMARK0');
    expect(body).toContain('## 步骤299 [必经]');
  });

  it('按名排序列出——顺序随文件系统变会让两次运行看起来不一样', async () => {
    await writeWorkflow('review', ['---', 'description: 甲', '---', '', '## 一步'].join('\n'));
    await writeWorkflow('deploy', ['---', 'description: 乙', '---', '', '## 一步'].join('\n'));
    const source = createNodeWorkflowSource({ dir: workflowsDir });

    expect((await source.list()).map((meta) => meta.name)).toEqual(['deploy', 'review']);
  });

  it('没有这个流程时返回 null——「没有」是正常状态，不是异常', async () => {
    await writeWorkflow('review', ['---', 'description: 甲', '---', '', '## 一步'].join('\n'));
    const source = createNodeWorkflowSource({ dir: workflowsDir });

    expect(await source.load('nope')).toBeNull();
  });

  it('流程目录整个不存在时列表为空、加载为 null，而不是抛错', async () => {
    const source = createNodeWorkflowSource({ dir: path.join(root, 'never-created') });

    expect(await source.list()).toEqual([]);
    expect(await source.load('anything')).toBeNull();
  });

  it('目录里没有 WORKFLOW.md 的条目不算流程', async () => {
    await mkdir(path.join(workflowsDir, 'empty-dir'), { recursive: true });
    await writeFile(path.join(workflowsDir, 'stray.md'), '# 不是流程', 'utf8');
    await writeWorkflow('review', ['---', 'description: 甲', '---', '', '## 一步'].join('\n'));
    const source = createNodeWorkflowSource({ dir: workflowsDir });

    expect((await source.list()).map((meta) => meta.name)).toEqual(['review']);
  });

  it('流程名必须过安全片段校验——按名取流程不许变成按路径读任意文件', async () => {
    // 关键是这份**确实读得到**的文件：若只用 `../../etc/passwd` 这种读不到的路径，
    // 校验被整个删掉用例照样绿——那条断言就等于没写。
    await mkdir(path.join(root, 'outside'), { recursive: true });
    await writeFile(path.join(root, 'outside', WORKFLOW_FILE_NAME), '偷到的内容', 'utf8');
    const source = createNodeWorkflowSource({ dir: workflowsDir });

    expect(await source.load('../outside')).toBeNull();
    expect(await source.load('..')).toBeNull();
    expect(await source.load('../../etc/passwd')).toBeNull();
  });

  it('load 不解析正文——坏掉的模板照样交得出原文，报错留给解析器', async () => {
    await writeWorkflow('broken', '# 忘了写 frontmatter\n');
    const source = createNodeWorkflowSource({ dir: workflowsDir });

    expect(await source.load('broken')).toBe('# 忘了写 frontmatter\n');
  });
});

/** frontmatter 拼错一个字母的模板：现象是"这个流程永远选不中"，所以不许静默丢掉。 */
const TYPO_KEY = [
  '---',
  'description: 发版流程',
  'whenToUsee: 要发一个版本时',
  '---',
  '',
  '## 跑测试',
].join('\n');

const GOOD = (label: string): string =>
  ['---', `description: ${label}`, '---', '', '## 一步'].join('\n');

/** 落盘一次都不该发生：坏模板必须在解析处就失败，走不到写树那一步。 */
const NEVER_APPLIED: WorkStore = {
  async apply() {
    throw new Error('坏模板不该走到落盘');
  },
  async load() {
    return [];
  },
};

describe('Node 流程来源：坏模板逐个隔离（tasks 8.6）', () => {
  it('一个坏模板不打死其余：三个流程里坏一个，另外两个照常列出来', async () => {
    await writeWorkflow('audit', GOOD('审计流程'));
    await writeWorkflow('broken', TYPO_KEY);
    await writeWorkflow('review', GOOD('评审流程'));
    const source = createNodeWorkflowSource({ dir: workflowsDir });

    const metas = await source.list();

    expect(metas.map((meta) => meta.name)).toEqual(['audit', 'review']);
  });

  it('坏的那个是「不可用 + 说得清的诊断」，不是静默消失：点名流程、文件与拼错的那个键', async () => {
    await writeWorkflow('broken', TYPO_KEY);
    await writeWorkflow('review', GOOD('评审流程'));
    const source = createNodeWorkflowSource({ dir: workflowsDir });

    const diagnostics = await source.diagnose();

    expect(diagnostics).toHaveLength(1);
    const [only] = diagnostics as [WorkflowDiagnostic];
    expect(only.workflow).toBe('broken');
    // 「哪一处不对」必须落到那个拼错的键上：只说"这份模板坏了"等于让人自己去猜，
    // 而拼错一个字母恰恰是最难用肉眼发现的那种坏法。
    expect(only.detail).toContain('whenToUsee');
    expect(only.source).toBe(path.join(workflowsDir, 'broken', WORKFLOW_FILE_NAME));
    expect(only.code).toBe('workflow-invalid');
  });

  it('诊断在发现时就推出去一份——启动时提示得到，不必等谁想起来去查', async () => {
    await writeWorkflow('broken', TYPO_KEY);
    await writeWorkflow('review', GOOD('评审流程'));
    const seen: WorkflowDiagnostic[] = [];
    const source = createNodeWorkflowSource({
      dir: workflowsDir,
      onDiagnostic: (item) => seen.push(item),
    });

    await source.list();

    expect(seen.map((item) => item.workflow)).toEqual(['broken']);
    expect(seen[0]?.detail).toContain('whenToUsee');
  });

  it('诊断可枚举可聚合：几个坏模板一次全拿到，按名有序', async () => {
    await writeWorkflow('no-front', '# 忘了写 frontmatter\n\n## 一步\n');
    await writeWorkflow(
      'bad-marker',
      ['---', 'description: 甲', '---', '', '## 一步 [必须]'].join('\n'),
    );
    await writeWorkflow('ok', GOOD('好的'));
    const source = createNodeWorkflowSource({ dir: workflowsDir });

    const diagnostics = await source.diagnose();

    expect(diagnostics.map((item) => item.workflow)).toEqual(['bad-marker', 'no-front']);
    expect(diagnostics.map((item) => item.code)).toEqual([
      'workflow-unknown-marker',
      'workflow-invalid',
    ]);
    expect((await source.list()).map((meta) => meta.name)).toEqual(['ok']);
  });

  it('一切正常时诊断为空——「没有流程」「目录不存在」都不是毛病', async () => {
    await writeWorkflow('review', GOOD('评审流程'));
    const source = createNodeWorkflowSource({ dir: workflowsDir });
    const missing = createNodeWorkflowSource({ dir: path.join(root, 'never-created') });

    expect(await source.diagnose()).toEqual([]);
    expect(await missing.diagnose()).toEqual([]);
    // 目录里没有 WORKFLOW.md 同理：那不是流程，不是坏流程。
    await mkdir(path.join(workflowsDir, 'empty-dir'), { recursive: true });
    expect(await source.diagnose()).toEqual([]);
  });

  it('降级只在发现阶段：真去实例化坏模板时 workflow_start 硬失败，同一份工作区的 list 却照常', async () => {
    await writeWorkflow('broken', TYPO_KEY);
    await writeWorkflow('review', GOOD('评审流程'));
    const source = createNodeWorkflowSource({ dir: workflowsDir });
    const [, start] = createWorkflowTools({
      newId: () => 'wf-1',
      source,
      work: NEVER_APPLIED,
    });

    const started = await start?.execute({ name: 'broken' }, {} as ToolContext);

    expect(started?.ok).toBe(false);
    // 必须是**解析失败**，不是"没有这个流程"：若发现阶段的降级顺手让 load 也丢掉坏模板，
    // 这里会退化成一句 not-found，人照着去找"我明明写了的那份"要找很久。
    expect(started?.output).toContain('workflow-invalid');
    expect(started?.output).toContain('whenToUsee');
    expect((await source.list()).map((meta) => meta.name)).toEqual(['review']);
  });
});
