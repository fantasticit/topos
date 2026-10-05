/**
 * 产出行的形态（`topos-artifacts` tasks 9.3）。
 *
 * 历史产出只呈现事实；插件命令可能已停用，不能留下死指引。
 */
import { describe, expect, it } from 'vitest';
import { render } from 'ink-testing-library';

import { ExpandedArtifactPanel, FrozenArtifactRow } from '@/render/artifact-row.js';
import type { FrozenArtifact } from '@/render/types.js';

function artifact(overrides: Partial<FrozenArtifact> = {}): FrozenArtifact {
  return {
    kind: 'artifact',
    id: 'a3f9c1',
    name: 'report.md',
    category: 'document',
    bytes: 2_517_000,
    labels: [],
    excerpt: undefined,
    ...overrides,
  };
}

function framed(body: FrozenArtifact): readonly string[] {
  const view = render(<FrozenArtifactRow artifact={body} ascii={true} />);
  const lines = (view.lastFrame() ?? '').split('\n');
  view.unmount();
  return lines;
}

describe('产出行', () => {
  it('不嵌入可能已经不可用的插件命令', () => {
    const lines = framed(artifact());
    expect(lines.join('\n')).not.toContain('topos artifact get');
  });

  it('产出行自己带名称与可读大小：**这两样决定要不要取回它**', () => {
    const lines = framed(artifact());

    expect(lines[0]).toContain('report.md');
    expect(lines[0]).toContain('2.4 MB');
  });

  it('有摘录时多铺几行，超出部分提示可展开', () => {
    const lines = framed(artifact({ excerpt: '一\n二\n三\n四\n五' }));

    expect(lines.filter((line) => /^\s+[一二三]$/u.test(line))).toHaveLength(3);
    expect(lines.some((line) => line.includes('另隐藏') && line.includes('2'))).toBe(true);
  });

  it('没有摘录时只有产出事实，不留空行', () => {
    expect(framed(artifact()).filter((line) => line.trim() !== '')).toHaveLength(1);
  });

  it('标签跟在大小后面，没有标签时不留一对空方括号', () => {
    expect(framed(artifact({ labels: ['交付', '季度'] }))[0]).toContain('[交付 季度]');
    expect(framed(artifact())[0]).not.toContain('[');
  });

  it('展开面板摊开被截断的摘录，短摘录不占位', () => {
    const long = render(
      <ExpandedArtifactPanel artifact={artifact({ excerpt: '一\n二\n三\n四\n五' })} />,
    );
    expect(long.lastFrame() ?? '').toContain('四');
    expect(long.lastFrame() ?? '').toContain('Ctrl+O 收起');
    long.unmount();

    const short = render(<ExpandedArtifactPanel artifact={artifact({ excerpt: '一\n二' })} />);
    expect(short.lastFrame() ?? '').toBe('');
    short.unmount();
  });
});
