/**
 * **`@` 的候选是两类东西合起来的一张表。**
 *
 * 会话过滤（`sessionFilesOf`）只该管产物那一类。工作区文件是用户给模型的**输入**，
 * 它不属于任何一次会话——把它也过一遍那道门，结果不是"少几行"，是**整类消失**
 * （它们没有 `sessionId`，任何按会话的比较都留不下任何一行），而那正是这次的缺陷原状。
 */
import { describe, expect, it } from 'vitest';

import { composerFilesOf } from '@/features/conversation/model/composer/composer-files.js';
import {
  isReferenceableId,
  unreferenceableCount,
  type WorkspaceFileRow,
} from '@/features/workspaces/model/workspace-files.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

const artifact = (id: string, sessionId: string, name = `${id}.bin`): LibraryRow => ({
  id,
  name,
  kind: 'document',
  status: 'available',
  bytes: 1,
  createdAt: 1,
  mediaType: 'text/plain',
  sessionId,
});

const dropped = (relative: string, name: string): WorkspaceFileRow => ({
  path: `uploads/${relative}`,
  name,
});

describe('composerFilesOf', () => {
  it('工作区文件不受会话过滤：连一条会话都还没有时也列得出来', () => {
    const files = composerFilesOf({
      workspaceFiles: [dropped('报告.md', '报告.md')],
      library: [],
      sessionId: null,
    });

    expect(files.map((file) => file.id)).toEqual(['uploads/报告.md']);
    expect(files.map((file) => file.origin)).toEqual(['workspace']);
  });

  it('别的会话产的东西照旧滤掉，本会话的照旧留下', () => {
    const files = composerFilesOf({
      workspaceFiles: [],
      library: [artifact('a1', 's1'), artifact('a2', 's2')],
      sessionId: 's1',
    });

    expect(files.map((file) => file.id)).toEqual(['a1']);
    expect(files.map((file) => file.origin)).toEqual(['session']);
  });

  it('两类同时在场时工作区文件排在前面——用户刚放进去的那一份是他要挑的', () => {
    const files = composerFilesOf({
      workspaceFiles: [dropped('新的.png', '新的.png')],
      library: [artifact('a1', 's1')],
      sessionId: 's1',
    });

    expect(files.map((file) => file.origin)).toEqual(['workspace', 'session']);
  });

  it('与产物重名时两条都在，且各自指向自己那一份', () => {
    const files = composerFilesOf({
      workspaceFiles: [dropped('报告.md', '报告.md')],
      library: [artifact('a1', 's1', '报告.md')],
      sessionId: 's1',
    });

    expect(files.map((file) => file.id)).toEqual(['uploads/报告.md', 'a1']);
    expect(files.map((file) => file.name)).toEqual(['报告.md', '报告.md']);
  });

  it('工作区文件的标识就是工作区相对路径——模型据此拿到精确指向', () => {
    const files = composerFilesOf({
      workspaceFiles: [dropped('照片/第一批/封面.png', '封面.png')],
      library: [],
      sessionId: 's1',
    });

    expect(files[0]?.id).toBe('uploads/照片/第一批/封面.png');
    expect(files[0]?.name).toBe('封面.png');
  });
});

/**
 * **挑得到、却指向别处，比挑不到更糟。**
 *
 * `serializeMention` 把标识里的 `{` `}` `|` **剥掉**（不是转义）。于是一份
 * `设计稿{终版}.png` 在选择器上看着正常，提交给模型的却是 `uploads/设计稿终版.png`
 * ——一条盘上并不存在的路径，模型读它拿到 ENOENT。用户看到的现象与他这次报的缺陷
 * 是同一句话：「我明明放进去了」。
 *
 * **这一关只挡用户手动放进来的那些。** 上传那条路由宿主保证产不出这种名字
 * （`topos-host/src/uploads.ts` 的 `uploadNameOf`，那边有自己的用例）——它的替换表从前
 * 不含花括号，于是回形针传上去的文件同样会踩中，**而那个名字不是用户起的**，这时叫他
 * 重命名是把应用自己的账记到他头上。两处一起补才闭合。
 */
describe('引用不了的名字', () => {
  const bad = ['设计稿{终版}.png', 'a|b.txt', '右括号}.md'];

  it('名字里带 { } | 的工作区文件不摆进候选', () => {
    const files = composerFilesOf({
      workspaceFiles: [
        ...bad.map((name) => dropped(name, name)),
        dropped('好名字.md', '好名字.md'),
      ],
      library: [],
      sessionId: null,
    });

    expect(files.map((file) => file.name)).toEqual(['好名字.md']);
  });

  it('数得出少了几份——界面据此说出口，不许默默少几行', () => {
    expect(
      unreferenceableCount([...bad.map((name) => dropped(name, name)), dropped('好.md', '好.md')]),
    ).toBe(bad.length);
  });

  it('路径里任何一段带这三个字符都算——不只看最后那一段', () => {
    expect(isReferenceableId('uploads/项目{甲}/报告.md')).toBe(false);
    expect(isReferenceableId('uploads/项目甲/报告.md')).toBe(true);
  });

  /**
   * **产物那一类不过这一关。** 它的标识是宿主生成的短标识，里面不会有这三个字符；
   * 被剥掉的只是显示名，那是纯装饰，剥了也仍然指得到东西。
   */
  it('产物即使显示名带花括号也照旧列出', () => {
    const files = composerFilesOf({
      workspaceFiles: [],
      library: [artifact('a1', 's1', '报告{第二版}.md')],
      sessionId: 's1',
    });

    expect(files.map((file) => file.id)).toEqual(['a1']);
  });
});
