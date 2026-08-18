/**
 * 「在文件夹中显示」。
 *
 * 两处必须分开测，因为它们的失效方式完全不同：
 *
 *  - **揭示哪个路径**：产物是内容快照，不是文件——它在盘上的真身是一个哈希命名的
 *    blob，把那个丢给 Finder 等于什么都没给。真正对用户有意义的是它**来自**的那个
 *    文件；只有约定输出目录那条路径记得住（产物名就是相对 `out/` 的路径），
 *    显式发布那条连源路径都没落进记录。所以答不上来时退到工作区根，而不是瞎猜。
 *  - **用什么命令揭示**：三个平台三种写法，且 Windows 那条 `explorer /select,`
 *    **成功时退出码也是 1**——把它当失败会让一个明明打开了窗口的操作报错。
 */
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { revealCommandOf, revealTargetOf } from '@/reveal.js';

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

  it('显式发布的产物没有源路径，退到工作区根', () => {
    expect(revealTargetOf(ROOT, { name: '华为调研', origin: { via: 'publish' } })).toBe(ROOT);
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
      okExitCodes: [0],
    });
    expect(revealCommandOf('darwin', '/a', false)).toEqual({
      command: 'open',
      args: ['/a'],
      okExitCodes: [0],
    });
  });

  it('Windows 用 explorer /select,，且退出码 1 也算成功', () => {
    const selected = revealCommandOf('win32', 'C:\\a\\b.md', true);

    expect(selected?.command).toBe('explorer.exe');
    expect(selected?.args).toEqual(['/select,C:\\a\\b.md']);
    // 实测契约：`explorer` 打开成功也返回 1。当失败处理会让一个成功的操作报错。
    expect(selected?.okExitCodes).toContain(1);
  });

  it('Linux 只能开目录：xdg-open 没有「选中某个文件」', () => {
    expect(revealCommandOf('linux', '/a/b.md', true)).toEqual({
      command: 'xdg-open',
      args: [path.dirname('/a/b.md')],
      okExitCodes: [0],
    });
  });

  it('不认识的平台不硬造命令', () => {
    expect(revealCommandOf('sunos', '/a/b.md', true)).toBeUndefined();
  });
});
