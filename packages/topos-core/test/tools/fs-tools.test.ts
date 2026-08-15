/**
 * tasks 5.3：文件系统三工具的正常语义（越界与 `Edit` 的三条约束另有专门用例）。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createReadTool, createWriteTool } from '@/tools';

import { makeFixture, type Fixture } from './support';

let fixture: Fixture;

const read = createReadTool();
const write = createWriteTool();

beforeEach(() => {
  fixture = makeFixture('fs');
});

afterEach(() => {
  fixture.cleanup();
});

describe('Read', () => {
  it('返回文件原文', async () => {
    fixture.file('a.txt', 'first\nsecond\nthird\n');

    const result = await read.execute({ path: 'a.txt' }, fixture.ctx);

    expect(result.output).toBe('first\nsecond\nthird\n');
    expect(result.ok).toBe(true);
  });

  it('offset / limit 按行切片，offset 从 1 起', async () => {
    fixture.file('a.txt', 'l1\nl2\nl3\nl4\nl5\n');

    const result = await read.execute({ path: 'a.txt', offset: 2, limit: 2 }, fixture.ctx);

    expect(result.output).toBe('l2\nl3\n');
  });

  it('offset 超出文件长度返回空片段而不是报错——「读到头了」是正常结果', async () => {
    fixture.file('a.txt', 'l1\nl2\n');

    const result = await read.execute({ path: 'a.txt', offset: 99 }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).toBe('');
  });

  it('文件不存在时返回可读失败而不是抛错', async () => {
    const result = await read.execute({ path: 'missing.txt' }, fixture.ctx);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('read-failed');
  });

  it('入参缺 path 时判为非法入参', async () => {
    const result = await read.execute({}, fixture.ctx);

    expect(result.code).toBe('invalid-input');
  });

  it('offset 非正整数被拒绝', async () => {
    fixture.file('a.txt', 'l1\n');

    const result = await read.execute({ path: 'a.txt', offset: 0 }, fixture.ctx);

    expect(result.code).toBe('invalid-input');
  });
});

describe('Write', () => {
  it('新建文件不要求先读过——没有既有内容可覆盖', async () => {
    const result = await write.execute({ path: 'new/note.md', contents: 'hello' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(fixture.disk('new/note.md')).toBe('hello');
  });

  it('覆盖既有文件而未读过时被拒绝，且磁盘内容一字未动', async () => {
    fixture.file('a.txt', 'ORIGINAL');

    const result = await write.execute({ path: 'a.txt', contents: 'CLOBBERED' }, fixture.ctx);

    expect(result.code).toBe('file-not-read');
    expect(fixture.disk('a.txt')).toBe('ORIGINAL');
  });

  it('先读后写即放行', async () => {
    fixture.file('a.txt', 'ORIGINAL');
    await read.execute({ path: 'a.txt' }, fixture.ctx);

    const result = await write.execute({ path: 'a.txt', contents: 'REPLACED' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(fixture.disk('a.txt')).toBe('REPLACED');
  });

  it('写入后该文件即视为已读，后续覆盖不必再读一遍', async () => {
    await write.execute({ path: 'a.txt', contents: 'v1' }, fixture.ctx);

    const result = await write.execute({ path: 'a.txt', contents: 'v2' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(fixture.disk('a.txt')).toBe('v2');
  });

  it('contents 不是字符串时判为非法入参，不写盘', async () => {
    const result = await write.execute({ path: 'a.txt', contents: 42 }, fixture.ctx);

    expect(result.code).toBe('invalid-input');
    expect(fixture.exists('a.txt')).toBe(false);
  });

  it('文件系统拒绝写入时如实报告，而不是假装成功', async () => {
    // 把一个**文件**当目录用：父目录创建必然失败，这是真实会遇到的一类失败。
    fixture.file('blocker', 'x');

    const result = await write.execute({ path: 'blocker/child.txt', contents: 'y' }, fixture.ctx);

    expect(result.code).toBe('write-failed');
    expect(fixture.disk('blocker')).toBe('x');
  });
});
