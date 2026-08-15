/**
 * 产出行的形态（`topos-artifacts` tasks 9.3）。
 *
 * 只验一件事，且它就是这一节的验收点：**取回命令必须独占一行，且能被整行复制走。**
 * 挤进产出那一行的话，用户选中复制到的是「已产出 report.md 2.4 MB topos artifact
 * get a3f9c1 -o .」——粘进终端是一条跑不动的命令，而"跑不动"这件事他要试过才知道。
 */
import { describe, expect, it } from 'vitest';
import { render } from 'ink-testing-library';

import { ExpandedArtifactPanel, FrozenArtifactRow } from '@/render/artifact-row.js';
import { artifactGetCommand } from '@/render/artifact.js';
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
  it('取回命令独占一行，整行复制走就能跑', () => {
    const lines = framed(artifact());

    const command = lines.find((line) => line.includes(artifactGetCommand('a3f9c1')));
    expect(command).toBeTypeOf('string');
    // 行内除了缩进与引导符，不该再混进别的内容——否则整行复制就废了。
    expect((command ?? '').trim().replace(/^\S+\s/u, '')).toBe(artifactGetCommand('a3f9c1'));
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

  it('没有摘录时只有两行：产出 + 取回。降级形态不留空行', () => {
    expect(framed(artifact()).filter((line) => line.trim() !== '')).toHaveLength(2);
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
