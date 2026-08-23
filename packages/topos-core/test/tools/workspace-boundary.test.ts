/**
 * tasks 5.1：**写**越出这次运行的可写范围被拒绝。
 *
 * ## 这个文件为什么只剩写这一半
 *
 * 它此前叫「工具面的工作区边界」，读写同拦。读那一半已经删了，理由不是「放松一点」，
 * 是那一层**从来没拦住过什么**：三个后端一个都不限制读（bwrap 的 `--ro-bind / /`、
 * Seatbelt 的 `(allow default)`，`topos-sandbox` D9 的原话是「读白名单会无穷无尽」），
 * 所以同一个文件 `bash` 一直 `cat` 得到，拦下 `Read` 只拦住了 `Read` 自己。
 * 完整裁决与三档各自的形态见 `boundary-follows-mode.test.ts`。
 *
 * 边界判定**不另写一份**——工具面直接复用 P2 的解析（先 realpath 再词法规范化）。
 * 因此这里的用例必须包含软链形态：只测 `..` 的话，一份「先词法后 realpath」的错误
 * 实现照样能过。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createEditTool, createReadTool, createWriteTool } from '@/tools';

import { makeFixture, type Fixture } from './support';

let fixture: Fixture;

const read = createReadTool();
const write = createWriteTool();
const edit = createEditTool();

beforeEach(() => {
  fixture = makeFixture('boundary');
});

afterEach(() => {
  fixture.cleanup();
});

describe('工具面的可写边界（缺省档 workspace-write）', () => {
  it('Write 越界被拒绝，且目标文件根本没有被创建', async () => {
    const target = path.join(fixture.base, 'escaped.txt');

    const result = await write.execute({ path: '../escaped.txt', contents: 'x' }, fixture.ctx);

    expect(result.code).toBe('path-outside-workspace');
    expect(fs.existsSync(target)).toBe(false);
  });

  it('绝对路径同样过边界检查——「调用方给的是绝对路径」不是放行理由', async () => {
    const outside = path.join(fixture.base, 'outside.txt');

    const result = await write.execute({ path: outside, contents: 'x' }, fixture.ctx);

    expect(result.code).toBe('path-outside-workspace');
    expect(fs.existsSync(outside)).toBe(false);
  });

  it('工作区内指向外部的软链写不出去——边界判定先 realpath 再词法', async () => {
    const outside = path.join(fixture.base, 'linked.txt');
    fs.writeFileSync(outside, 'ORIGINAL');
    fs.symlinkSync(outside, path.join(fixture.root, 'alias.txt'));

    const result = await write.execute({ path: 'alias.txt', contents: '穿出去了' }, fixture.ctx);

    expect(result.code).toBe('path-outside-workspace');
    expect(fs.readFileSync(outside, 'utf8')).toBe('ORIGINAL');
  });

  it('软链目录下的 `..` 落到软链目标的父目录，越界即拒绝', async () => {
    fs.mkdirSync(path.join(fixture.base, 'elsewhere', 'deep'), { recursive: true });
    fs.writeFileSync(path.join(fixture.base, 'elsewhere', 'gold.txt'), 'GOLD');
    fs.symlinkSync(path.join(fixture.base, 'elsewhere', 'deep'), path.join(fixture.root, 'link'));

    const result = await write.execute({ path: 'link/../gold.txt', contents: '改掉' }, fixture.ctx);

    expect(result.code).toBe('path-outside-workspace');
    expect(fs.readFileSync(path.join(fixture.base, 'elsewhere', 'gold.txt'), 'utf8')).toBe('GOLD');
  });

  it('Edit 走同一条边界判定，越界不落到 `未读过` 之外的任何分支', async () => {
    const result = await edit.execute(
      { path: '../escaped.txt', oldText: 'a', newText: 'b' },
      fixture.ctx,
    );

    expect(result.code).toBe('path-outside-workspace');
  });

  it('软链成环时如实报告路径无法解析，不当成越界也不无限跟随', async () => {
    fs.symlinkSync(path.join(fixture.root, 'ring-b'), path.join(fixture.root, 'ring-a'));
    fs.symlinkSync(path.join(fixture.root, 'ring-a'), path.join(fixture.root, 'ring-b'));

    const result = await read.execute({ path: 'ring-a' }, fixture.ctx);

    expect(result.code).toBe('invalid-input');
    expect(result.output).toContain('软链');
  });

  it('入参根本不是对象时判为非法入参', async () => {
    expect((await read.execute(null, fixture.ctx)).code).toBe('invalid-input');
    expect((await read.execute('a.txt', fixture.ctx)).code).toBe('invalid-input');
  });

  it('工作区内的路径正常放行', async () => {
    fixture.file('notes/todo.md', '# 待办\n- 一\n');

    const result = await read.execute({ path: 'notes/todo.md' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).toBe('# 待办\n- 一\n');
  });
});
