import { describe, expect, it } from 'vitest';
import { parseArtifact, parseLibrary } from '@/cli/args';
const parseArgs = (argv: readonly string[]) =>
  argv[0] === 'library' ? parseLibrary(argv.slice(1)) : parseArtifact(argv.slice(1));
describe('artifact / library', () => {
  it('artifact list 缺省不带任何筛选，也不展开历史版本', () => {
    expect(parseArgs(['artifact', 'list'])).toEqual({
      kind: 'artifact',
      action: 'list',
      filter: { runId: undefined, artifactKind: undefined, label: undefined, history: false },
    });
  });

  it('list 的四个筛选各自解析，互不干扰', () => {
    expect(
      parseArgs([
        'artifact',
        'list',
        '--run',
        'r1',
        '--kind',
        'document',
        '--label',
        '交付',
        '--history',
      ]),
    ).toEqual({
      kind: 'artifact',
      action: 'list',
      filter: { runId: 'r1', artifactKind: 'document', label: '交付', history: true },
    });
  });

  it('show 与 get 都要一个标识，get 另收一个落点', () => {
    expect(parseArgs(['artifact', 'show', 'a1'])).toEqual({
      kind: 'artifact',
      action: 'show',
      id: 'a1',
    });
    expect(parseArgs(['artifact', 'get', 'a1', '-o', 'dist'])).toEqual({
      kind: 'artifact',
      action: 'get',
      id: 'a1',
      out: 'dist',
    });
  });

  it('缺标识是参数错误——不给一个"默认取哪一件"的猜测', () => {
    expect(parseArgs(['artifact', 'get'])).toMatchObject({ kind: 'usage-error' });
    expect(parseArgs(['artifact', 'show'])).toMatchObject({ kind: 'usage-error' });
  });

  it('认不出的子命令是参数错误，不静默退化成 list', () => {
    expect(parseArgs(['artifact', 'delete', 'a1'])).toMatchObject({ kind: 'usage-error' });
  });

  it('library 缺省浏览全部，--search 收窄', () => {
    expect(parseArgs(['library'])).toEqual({ kind: 'library', search: undefined, all: false });
    expect(parseArgs(['library', '--search', '季度'])).toEqual({
      kind: 'library',
      search: '季度',
      all: false,
    });
  });

  it('library --all 跨所有工作空间——缺省只看当前那个', () => {
    expect(parseArgs(['library', '--all'])).toEqual({
      kind: 'library',
      search: undefined,
      all: true,
    });
    // 两个开关能一起用：跨空间地搜。
    expect(parseArgs(['library', '--all', '--search', '季度'])).toEqual({
      kind: 'library',
      search: '季度',
      all: true,
    });
  });

  it('--search 后面没跟值是参数错误，而不是搜一个空串', () => {
    expect(parseArgs(['library', '--search'])).toMatchObject({ kind: 'usage-error' });
  });
});
