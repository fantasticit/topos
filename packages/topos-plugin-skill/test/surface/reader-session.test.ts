import { describe, expect, it } from 'vitest';
import { draftQueue, relativeFile } from '@/surface/reader-session.js';

describe('阅读会话', () => {
  it('串行保存草稿，前次失败后仍保存最新输入并向调用方报告失败', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const starting = new Promise<void>((resolve) => {
      started = resolve;
    });
    const writes: string[] = [];
    const queue = draftQueue(async (body) => {
      writes.push(body);
      started();
      if (body === 'first') {
        await gate;
        throw new Error('磁盘不可写');
      }
    });
    const first = queue.put('first');
    const second = queue.put('second');
    await starting;
    expect(writes).toEqual(['first']);
    release();
    await expect(first).rejects.toThrow();
    await second;
    await queue.flush();
    expect(writes).toEqual(['first', 'second']);
  });
  it('相对文件只跳转到当前资源清单，越界与外部链接不会成为文件路径', () => {
    const files = ['SKILL.md', 'notes/a.md', 'notes/b.md'];
    expect(relativeFile('notes/a.md', './b.md#part', files)).toBe('notes/b.md');
    expect(relativeFile('notes/a.md', '../../secret', files)).toBeUndefined();
    expect(relativeFile('SKILL.md', 'https://127.0.0.1', files)).toBeUndefined();
  });
});
