/**
 * **`@` 后面敲的字要真的把清单缩小。**
 *
 * 工作区文件的标识全部以 `uploads/` 打头。把整条标识丢进匹配里，`uploads` 这七个字母
 * 里随便一个都会命中**每一份**工作区文件——而用户敲下第一个字母正是想缩小范围。
 */
import { describe, expect, it } from 'vitest';

import { matchingFiles, type ComposerFile } from '@/shared/lib/file-picker.js';

const workspace = (relative: string): ComposerFile => ({
  id: `uploads/${relative}`,
  name: relative.slice(relative.lastIndexOf('/') + 1),
  origin: 'workspace',
});

const sessionFile = (id: string, name: string): ComposerFile => ({ id, name, origin: 'session' });

describe('matchingFiles', () => {
  const files = [workspace('报告.md'), workspace('照片/封面.png'), sessionFile('a1', 'notes.bin')];

  it('目录前缀不参与匹配——`uploads` 里的字母不该命中每一份', () => {
    // 这六个字母都在 `uploads/` 里。命中的必须只有名字里真有它们的那些。
    for (const letter of ['u', 'l', 'o', 'a', 'd', 'p']) {
      const hit = matchingFiles(files, letter).map((file) => file.id);
      expect(hit).not.toEqual(files.map((file) => file.id));
    }
  });

  it('子目录那一段仍然参与——按目录名找得到里面的文件', () => {
    expect(matchingFiles(files, '照片').map((file) => file.id)).toEqual(['uploads/照片/封面.png']);
  });

  it('文件名照常匹配，两类都在范围内', () => {
    expect(matchingFiles(files, '报告').map((file) => file.id)).toEqual(['uploads/报告.md']);
    expect(matchingFiles(files, 'notes').map((file) => file.id)).toEqual(['a1']);
  });

  /**
   * **照着屏幕上那串字敲一遍，必须命中。**
   *
   * 选择器每一行的副标题原样画着整条路径，上传回执给用户看的也是这种带前缀的路径。
   * 只剥草堆不剥针的话，`@uploads/报告.md` 一行都匹配不到——屏幕上明明摆着那一行，
   * 照着它敲反而落进「没有匹配的文件」。
   */
  it('照着界面上显示的整条路径敲也命中', () => {
    expect(matchingFiles(files, 'uploads/报告.md').map((file) => file.id)).toEqual([
      'uploads/报告.md',
    ]);
    expect(matchingFiles(files, 'uploads/照片').map((file) => file.id)).toEqual([
      'uploads/照片/封面.png',
    ]);
  });

  it('空针给全表', () => {
    expect(matchingFiles(files, '  ')).toHaveLength(3);
  });
});
