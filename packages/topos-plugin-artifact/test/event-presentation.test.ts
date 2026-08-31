import type { AgentEvent } from '@topos/core';
import { describe, expect, it } from 'vitest';
import { ARTIFACT_EVENT_PRESENTATIONS } from '@/event-presentation';

function published(excerpt?: string): AgentEvent {
  return {
    type: 'artifact.published',
    artifact: {
      id: 'a3f9c1',
      name: 'report.md',
      kind: 'document',
      mediaType: 'text/markdown',
      bytes: 2_517_000,
      digest: 'sha256-x',
      createdAt: 1,
      labels: ['交付', '季度'],
      origin: { runId: 'run-1' },
      locator: 'blob-1',
      ...(excerpt === undefined ? {} : { preview: { excerpt } }),
    },
  };
}

describe('产物终端呈现贡献', () => {
  it('名称、大小、分类和标签都在索引行，取回命令独占下一行', () => {
    const lines = ARTIFACT_EVENT_PRESENTATIONS[0]?.summarize(published()) ?? [];
    expect(lines).toHaveLength(2);
    for (const fact of ['report.md', '2.4 MB', 'document', '[交付 季度]']) {
      expect(lines[0]?.text).toContain(fact);
    }
    expect(lines[1]?.text).toBe('topos artifact get a3f9c1 -o .');
  });
  it('摘录原样逐行给消费者，尾部空行不占位，长摘录最多四十行', () => {
    expect(
      ARTIFACT_EVENT_PRESENTATIONS[0]
        ?.summarize(published('一\n二\n三\n四\n五\n'))
        ?.slice(2)
        .map((line) => line.text),
    ).toEqual(['一', '二', '三', '四', '五']);
    expect(
      ARTIFACT_EVENT_PRESENTATIONS[0]?.summarize(
        published(Array.from({ length: 100 }, (_, index) => String(index)).join('\n')),
      ),
    ).toHaveLength(42);
  });
  it('不透明新分类不丢失，无标签不产生空方括号', () => {
    const event = published();
    if (event.type !== 'artifact.published') {
      throw new Error('事件类型错误');
    }
    const lines = ARTIFACT_EVENT_PRESENTATIONS[0]?.summarize({
      ...event,
      artifact: { ...event.artifact, labels: [], kind: '新分类' },
    });
    expect(lines?.[0]?.text).toContain('新分类');
    expect(lines?.[0]?.text).not.toContain('[');
  });
  it('替代关系保留两个标识，不匹配事件不生成输出', () => {
    const lines = ARTIFACT_EVENT_PRESENTATIONS[1]?.summarize({
      type: 'artifact.superseded',
      id: 'old',
      by: 'new',
    });
    expect(lines?.[0]?.text).toContain('old');
    expect(lines?.[0]?.text).toContain('new');
    expect(
      ARTIFACT_EVENT_PRESENTATIONS[0]?.summarize({
        type: 'artifact.superseded',
        id: 'old',
        by: 'new',
      }),
    ).toBeUndefined();
  });
});
