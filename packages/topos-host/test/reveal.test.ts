/**
 * 「在文件夹中显示」。
 *
 * 两处必须分开测，因为它们的失效方式完全不同：
 *
 *  - **揭示哪个路径**：产物是内容快照，不是文件——它在盘上的真身是一个哈希命名的
 *    blob，把那个丢给 Finder 等于什么都没给。真正对用户有意义的是它在交付目录里的
 *    那个文件，而今天两条产生路径都落在那儿、都以产物名当相对路径（收录那条一直如此，
 *    发布那条是新契约之后的事）。只有捞回来的残骸与越界的名字答不上来，那时退到
 *    工作区根，而不是瞎猜。
 *  - **用什么命令揭示**：三个平台三种写法，且 Windows 那条 `explorer /select,`
 *    **成功时退出码也是 1**——把它当失败会让一个明明打开了窗口的操作报错。
 */
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { revealCommandOf } from '@/reveal.js';
import { deliveredPathOf, revealTargetOf } from '@topos/plugin-artifact';

const ROOT = path.join('/ws', '测试', 'files');

describe('揭示哪个路径', () => {
  it('输出目录收录的产物：名字就是相对 out/ 的路径', () => {
    expect(revealTargetOf(ROOT, { name: '报告.md', origin: { via: 'output-dir' } })).toBe(
      path.join(ROOT, 'out', '报告.md'),
    );
  });

  it('层级不压平：out/ 下的子目录照原样拼', () => {
    expect(
      revealTargetOf(ROOT, { name: 'report/2024/q1.csv', origin: { via: 'output-dir' } }),
    ).toBe(path.join(ROOT, 'out', 'report', '2024', 'q1.csv'));
  });

  /**
   * **这一条的期望是改过的，改的理由是契约改了。**
   *
   * 旧契约下 `artifact_publish` 收的是一个任意工作区路径、源路径又没落进记录，
   * 所以发布产物只能退到工作区根。新契约下落点由工具决定——它就写在 `out/<name>`
   * （`tools/artifact-write.ts` 的 `landArtifactFile`），名字即相对路径。
   * 继续退到工作区根不是"保守"，是明知道答案却不答。
   */
  it('显式发布的产物落在交付目录下，名字就是那条相对路径', () => {
    expect(revealTargetOf(ROOT, { name: '华为调研', origin: { via: 'publish' } })).toBe(
      path.join(ROOT, 'out', '华为调研'),
    );
  });

  it('从对象存储捞回来的残骸没有落点可言，退到工作区根——不许拿名字去猜', () => {
    expect(revealTargetOf(ROOT, { name: '残骸.bin', origin: { via: 'recovered' } })).toBe(ROOT);
    expect(
      deliveredPathOf(ROOT, { name: '残骸.bin', origin: { via: 'recovered' } }),
    ).toBeUndefined();
  });

  /**
   * **「退到工作区根」与「说不出落点」必须分得开。**
   *
   * 揭示那一路两者都表现为打开工作区根，因此它单独看不出区别；而对账那一路差别是
   * 决定性的——`undefined` 是"答不上来"，`false` 是"确实没了"。把前者塌进后者，
   * 一件其实还在的东西会被说成不在，而用户没有任何办法分辨。
   */
  it('越界的名字说不出落点，而不是给一个工作区外的路径', () => {
    expect(
      deliveredPathOf(ROOT, { name: '../../etc/passwd', origin: { via: 'publish' } }),
    ).toBeUndefined();
    expect(
      deliveredPathOf(ROOT, { name: '/etc/passwd', origin: { via: 'output-dir' } }),
    ).toBeUndefined();
  });

  it('名字里带上跳目录的产物一律退到工作区根——不许揭示工作区之外', () => {
    expect(revealTargetOf(ROOT, { name: '../../etc/passwd', origin: { via: 'output-dir' } })).toBe(
      ROOT,
    );
    expect(revealTargetOf(ROOT, { name: '/etc/passwd', origin: { via: 'output-dir' } })).toBe(ROOT);
  });
});

describe('用什么命令揭示', () => {
  it('macOS 选中文件用 open -R，目录直接 open', () => {
    expect(revealCommandOf('darwin', '/a/b.md', true)).toEqual({
      command: 'open',
      args: ['-R', '/a/b.md'],
    });
    expect(revealCommandOf('darwin', '/a', false)).toEqual({ command: 'open', args: ['/a'] });
  });

  it('Windows 用 explorer /select,，且分隔符与路径之间不能有空格', () => {
    const selected = revealCommandOf('win32', 'C:\\a\\b.md', true);

    expect(selected?.command).toBe('explorer.exe');
    // 一个参数不是两个：拆开的话 explorer 会打开"我的文档"而不是那个文件。
    expect(selected?.args).toEqual(['/select,C:\\a\\b.md']);
  });

  it('Linux 只能开目录：xdg-open 没有「选中某个文件」', () => {
    expect(revealCommandOf('linux', '/a/b.md', true)).toEqual({
      command: 'xdg-open',
      args: [path.dirname('/a/b.md')],
    });
  });

  it('不认识的平台不硬造命令', () => {
    expect(revealCommandOf('sunos', '/a/b.md', true)).toBeUndefined();
  });
});
