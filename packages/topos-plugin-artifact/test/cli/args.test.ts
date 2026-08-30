import { describe, expect, it } from 'vitest';
import { parseArtifact } from '@/cli/args';

describe('artifact 插件命令解析', () => {
  it('保留既有参数结构和缺参数拒绝语义', () => {
    expect(parseArtifact(['list', '--history', '--run', 'r'])).toMatchObject({
      kind: 'artifact',
      action: 'list',
      filter: { history: true, runId: 'r' },
    });
    expect(parseArtifact(['get', 'a', '-o', '/tmp'])).toEqual({
      kind: 'artifact',
      action: 'get',
      id: 'a',
      out: '/tmp',
    });
    expect(parseArtifact(['show'])).toMatchObject({ kind: 'usage-error' });
  });
});
