/**
 * 两个落点工具的 `name` 那一格：**扩展名的责任落在调用方，系统只在格式确定时才补**。
 *
 * ## 守的是哪一下
 *
 * 实测里模型写入 `book_summary`，随后按 `book_summary.md` 去读，找不到。
 *
 * 原说明是「可含 / 表示层级（如 `report/2024/q1.csv`）。不是路径，别带 ..」。
 * 那个例子**带扩展名**，于是模型从它读到的是"名字长这样"，而不是"扩展名要自己写"。
 * 一个举例撑不起一条规则：它示范了正确形态，却没排除错误形态。
 *
 * ## 这一格的裁决改过一次，改的是哪半条
 *
 * 「猜调用方意图是这一层最不该做的事」这半条没变：`name` 里写了扩展名就照它落盘，
 * 内容看着像别的也不改。变的是**根本没写**的那一格——那里没有意图可猜，只有事实：
 * 来源文件的后缀、内容的魔数。用得上就补（整段复盘在 `artifact/naming.ts` 文件头），
 * 用不上仍然原样落盘。因此说明必须同时讲清两件事：**责任仍在调用方**，
 * **系统只在格式确定时才兜**。只讲后一件的话，模型会以为交给系统就行了。
 *
 * ## 为什么两个工具都要断言
 *
 * `landingSchemaProperties` 是 `artifact_draft` 与 `artifact_publish` 共用的一份，
 * 而共用的东西最容易发生"其中一个悄悄自己拼了一份"的漂移——那正是
 * `artifact-write.ts` 文件头点名的失败形态。只测一个的话，另一个漂走了照样全绿。
 *
 * 判据落在 `inputSchema`：模型看得见的就是这一层。
 */
import { describe, expect, it } from 'vitest';

import { createArtifactDraftTool, createArtifactPublishTool } from '@/tools';
import type { ArtifactLibrary } from '@/library';
import type { Tool } from '@topos/core';

/** 只读 schema，碰资料库就是错的。 */
const NEVER_TOUCHED = new Proxy(
  {},
  {
    get(): never {
      throw new Error('只读 schema 时不该碰资料库');
    },
  },
) as ArtifactLibrary;

function landingTools(): readonly Tool[] {
  return [
    createArtifactDraftTool({ dir: 'drafts' }),
    createArtifactPublishTool({
      library: NEVER_TOUCHED,
      origin: { sessionId: 'sess-1', runId: 'run-1' },
      dir: 'out',
    }),
  ];
}

function nameDescriptionOf(tool: Tool): string {
  const name = tool.inputSchema.properties?.name as Record<string, unknown> | undefined;
  return String(name?.description ?? '');
}

describe('落点工具的 name 说明要挡住「以为系统会补扩展名」', () => {
  it('两个工具都说清：扩展名自己写全，系统只在格式确定时才补', () => {
    for (const tool of landingTools()) {
      const description = nameDescriptionOf(tool);

      expect(description).toContain('扩展名');
      // 责任那一半：不许只说"系统会补"。
      expect(description).toMatch(/自己写全|自己写/);
      // 条件那一半：补是有前提的，不是无条件兜底。
      expect(description).toMatch(/只有|才替你补|才补/);
    }
  });

  /**
   * 原有的两条约束不能因为加了一句就丢掉：`/` 表层级是这一格的能力，
   * `..` 是它的边界。它们各自有用例在别处，这里只钉"没被顺手删掉"。
   */
  it('层级与 .. 那两句仍在', () => {
    for (const tool of landingTools()) {
      const description = nameDescriptionOf(tool);

      expect(description).toContain('/');
      expect(description).toContain('..');
    }
  });
});
