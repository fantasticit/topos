/** 三个平台的原生揭示命令；揭示哪个 Artifact 路径由插件 owner 决定。 */
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { revealCommandOf } from '@/reveal.js';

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
