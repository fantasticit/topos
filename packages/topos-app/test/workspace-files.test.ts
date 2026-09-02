/**
 * **`@` 的候选是两类东西合起来的一张表。**
 *
 * 会话过滤（`sessionFilesOf`）只该管产物那一类。工作区文件是用户给模型的**输入**，
 * 它不属于任何一次会话——把它也过一遍那道门，结果不是"少几行"，是**整类消失**
 * （它们没有 `sessionId`，任何按会话的比较都留不下任何一行），而那正是这次的缺陷原状。
 */
import { describe, expect, it } from 'vitest';

import type { LibraryRow } from '@/live-state.js';
import { composerFilesOf, type WorkspaceFileRow } from '@/workspace-files.js';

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
  bytes: 1,
  modifiedAt: 1,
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
