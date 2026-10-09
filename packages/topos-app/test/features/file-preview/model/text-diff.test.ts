import { describe, expect, it } from 'vitest';

import { textDiff, type DiffLine } from '@topos/ui/shared/file-preview/model/text-diff.js';

function ready(before: string, after: string) {
  const diff = textDiff(before, after);
  if (diff.status !== 'ready') {
    throw new Error(`期望算出差异，实际是 ${diff.status}`);
  }
  return diff;
}

function flat(before: string, after: string): readonly DiffLine[] {
  return ready(before, after).hunks.flatMap((hunk) => hunk.lines);
}

describe('逐行差异', () => {
  it('内容相同时不给差异，呈现层据此不摆一个空面板', () => {
    expect(textDiff('a\nb', 'a\nb').status).toBe('identical');
  });

  it('纯新增、纯删除与替换分成三类，替换的两行成对', () => {
    const diff = ready('keep\nold\ngone\n', 'keep\nnew\nfresh\n');
    const lines = diff.hunks.flatMap((hunk) => hunk.lines);

    expect(lines.filter((line) => line.kind === 'removed').map((line) => line.text)).toEqual([
      'old',
      'gone',
    ]);
    expect(lines.filter((line) => line.kind === 'added').map((line) => line.text)).toEqual([
      'new',
      'fresh',
    ]);
    // 两删两增落在同一处变更块里，因此两两成对——这是「改」，不是「删了两行又加了两行」。
    expect(diff.changed).toBe(2);
    expect(diff.added).toBe(0);
    expect(diff.removed).toBe(0);
  });

  it('孤立的新增不算改，行号左右两列各自连续', () => {
    const lines = flat('a\nc\n', 'a\nb\nc\n');

    const added = lines.filter((line) => line.kind === 'added');
    expect(added).toHaveLength(1);
    expect(added[0]?.paired).toBeUndefined();
    expect(added[0]?.before).toBeUndefined();
    expect(added[0]?.after).toBe(2);
    expect(lines.filter((line) => line.kind === 'context').map((line) => line.before)).toEqual([
      1, 2, 3,
    ]);
    expect(lines.filter((line) => line.kind === 'context').map((line) => line.after)).toEqual([
      1, 3, 4,
    ]);
  });

  it('长文件里的一处改动只留上下文，中间未变内容折起来并报出折了多少行', () => {
    const before = [...Array(60).keys()].map((n) => `line ${n}`).join('\n');
    const after = before.replace('line 30', 'line 30 改过');
    const diff = ready(before, after);

    expect(diff.hunks).toHaveLength(1);
    // 上下各 3 行上下文 + 一删一增。
    expect(diff.hunks[0]?.lines).toHaveLength(8);
    expect(diff.hunks[0]?.skipped).toBe(27);
    expect(diff.changed).toBe(1);
  });

  it('两处相距很远的改动分成两段，第二段自己报出中间折了多少行', () => {
    const before = [...Array(80).keys()].map((n) => `line ${n}`).join('\n');
    const after = before.replace('line 10', 'A').replace('line 60', 'B');
    const diff = ready(before, after);

    expect(diff.hunks).toHaveLength(2);
    expect(diff.hunks[0]?.skipped).toBe(7);
    expect(diff.hunks[1]?.skipped).toBeGreaterThan(0);
  });

  it('规模超过上限时明确降级，而不是把渲染进程卡住', () => {
    const before = [...Array(4000).keys()].map((n) => `a${n}`).join('\n');
    const after = [...Array(4000).keys()].map((n) => `b${n}`).join('\n');
    const diff = textDiff(before, after);

    expect(diff.status).toBe('too-large');
    expect(diff.status === 'too-large' ? diff.lines : 0).toBe(4000);
  });

  it('公共前后缀先掐掉，因此长文件改一行仍然走得通', () => {
    const before = [...Array(4000).keys()].map((n) => `line ${n}`).join('\n');
    const after = before.replace('line 2000', 'line 2000 改过');

    expect(ready(before, after).changed).toBe(1);
  });
});
