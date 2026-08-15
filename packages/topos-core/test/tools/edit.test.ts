/**
 * tasks 5.2 / design D5：`Edit` 的三条前置约束。
 *
 * 它们不是繁琐，是把模型的错误面积从整个文件缩小到一个片段：
 *  1. 未读过该文件即拒绝——凭记忆改写是盲写；
 *  2. 零匹配返回**最接近的候选片段**——只回一句「未匹配」等于让模型再猜一次；
 *  3. 多匹配要求显式全量替换标志——「改第一处」是一个没人声明过的默认。
 *
 * 每条拒绝用例都额外断言**磁盘内容一字未动**：拒绝的价值全在这里。
 */
import fs from 'node:fs';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createEditTool, createReadTool } from '@/tools';

import { makeFixture, type Fixture } from './support';

let fixture: Fixture;

const read = createReadTool();
const edit = createEditTool();

const SOURCE = [
  'function alpha(input) {',
  '  return input + 1;',
  '}',
  '',
  'function beta(input) {',
  '  return input + 2;',
  '}',
  '',
].join('\n');

beforeEach(() => {
  fixture = makeFixture('edit');
});

afterEach(() => {
  fixture.cleanup();
});

describe('约束一：未读先写被拒绝', () => {
  it('本次运行中未读过该文件时拒绝编辑，磁盘不变', async () => {
    fixture.file('a.ts', SOURCE);

    const result = await edit.execute(
      { path: 'a.ts', oldText: 'return input + 1;', newText: 'return input + 9;' },
      fixture.ctx,
    );

    expect(result.code).toBe('file-not-read');
    expect(fixture.disk('a.ts')).toBe(SOURCE);
  });

  it('读过之后同一路径即放行', async () => {
    fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);

    const result = await edit.execute(
      { path: 'a.ts', oldText: 'return input + 1;', newText: 'return input + 9;' },
      fixture.ctx,
    );

    expect(result.ok).toBe(true);
    expect(fixture.disk('a.ts')).toContain('return input + 9;');
  });

  it('登记的是解析后的真实路径：换一种写法指向同一文件同样算读过', async () => {
    fixture.file('nested/a.ts', SOURCE);
    await read.execute({ path: 'nested/a.ts' }, fixture.ctx);

    const result = await edit.execute(
      { path: './nested/../nested/a.ts', oldText: 'input + 2;', newText: 'input + 7;' },
      fixture.ctx,
    );

    expect(result.ok).toBe(true);
    expect(fixture.disk('nested/a.ts')).toContain('input + 7;');
  });

  it('编辑成功后该文件仍算已读，可连续编辑', async () => {
    fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);
    await edit.execute({ path: 'a.ts', oldText: 'alpha', newText: 'gamma' }, fixture.ctx);

    const second = await edit.execute(
      { path: 'a.ts', oldText: 'beta', newText: 'delta' },
      fixture.ctx,
    );

    expect(second.ok).toBe(true);
    expect(fixture.disk('a.ts')).toContain('function delta(input)');
  });
});

describe('约束二：零匹配返回最接近的候选片段', () => {
  it('待替换文本不存在时，返回文件里最像它的那一段及其行号', async () => {
    fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);

    const result = await edit.execute(
      { path: 'a.ts', oldText: 'function beta(inputs) {\n  return inputs + 2;\n}', newText: 'x' },
      fixture.ctx,
    );

    expect(result.code).toBe('no-match');
    // 候选必须是真实存在于文件里的片段，不是「未匹配」四个字。
    expect(result.output).toContain('function beta(input) {');
    expect(result.output).toContain('return input + 2;');
    // 行号让模型能直接定位：beta 从第 5 行开始。
    expect(result.output).toContain('5');
    expect(fixture.disk('a.ts')).toBe(SOURCE);
  });

  it('文件为空时如实说明没有候选，而不是编一个', async () => {
    fixture.file('empty.ts', '');
    await read.execute({ path: 'empty.ts' }, fixture.ctx);

    const result = await edit.execute(
      { path: 'empty.ts', oldText: 'anything', newText: 'x' },
      fixture.ctx,
    );

    expect(result.code).toBe('no-match');
    expect(result.output).toContain('没有找到');
  });
});

describe('约束三：多匹配要求显式全量替换标志', () => {
  it('出现多次且未声明全量替换时拒绝，并给出匹配次数', async () => {
    fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);

    const result = await edit.execute(
      { path: 'a.ts', oldText: 'function', newText: 'const' },
      fixture.ctx,
    );

    expect(result.code).toBe('multiple-matches');
    expect(result.output).toContain('2');
    expect(fixture.disk('a.ts')).toBe(SOURCE);
  });

  it('显式声明全量替换后全部替换', async () => {
    fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);

    const result = await edit.execute(
      { path: 'a.ts', oldText: 'input', newText: 'value', replaceAll: true },
      fixture.ctx,
    );

    expect(result.ok).toBe(true);
    expect(fixture.disk('a.ts')).not.toContain('input');
    expect(fixture.disk('a.ts')).toContain('function alpha(value)');
  });

  it('单处匹配不需要标志', async () => {
    fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);

    const result = await edit.execute(
      { path: 'a.ts', oldText: 'function alpha', newText: 'function omega' },
      fixture.ctx,
    );

    expect(result.ok).toBe(true);
    expect(fixture.disk('a.ts')).toContain('function omega(input)');
  });
});

describe('Edit 的入参校验', () => {
  it('oldText 与 newText 相同时拒绝——这不是一次编辑', async () => {
    fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);

    const result = await edit.execute(
      { path: 'a.ts', oldText: 'alpha', newText: 'alpha' },
      fixture.ctx,
    );

    expect(result.code).toBe('invalid-input');
    expect(fixture.disk('a.ts')).toBe(SOURCE);
  });

  it('读过之后文件被别人删掉，编辑如实报告读取失败', async () => {
    const target = fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);
    fs.rmSync(target);

    const result = await edit.execute(
      { path: 'a.ts', oldText: 'alpha', newText: 'x' },
      fixture.ctx,
    );

    expect(result.code).toBe('read-failed');
  });

  it('replaceAll 不是布尔值时拒绝——「truthy 即全量替换」是一次静默的越权', async () => {
    fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);

    const result = await edit.execute(
      { path: 'a.ts', oldText: 'function', newText: 'const', replaceAll: 'yes' },
      fixture.ctx,
    );

    expect(result.code).toBe('invalid-input');
    expect(fixture.disk('a.ts')).toBe(SOURCE);
  });

  it('oldText 为空串时拒绝——空串在任何文件里都「匹配」无数次', async () => {
    fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);

    const result = await edit.execute({ path: 'a.ts', oldText: '', newText: 'x' }, fixture.ctx);

    expect(result.code).toBe('invalid-input');
  });

  it('缺 newText 时拒绝，不把它当成「替换成空」', async () => {
    fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);

    const result = await edit.execute({ path: 'a.ts', oldText: 'alpha' }, fixture.ctx);

    expect(result.code).toBe('invalid-input');
    expect(fixture.disk('a.ts')).toBe(SOURCE);
  });

  it('写回失败时如实报告，不宣称已替换', async () => {
    fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);
    // 只读挂载、配额耗尽都是这个形态。用替身而不是 chmod：以 root 跑测试时
    // chmod 拦不住写入，那样的用例会在容器里静静地测不到东西。
    const context = {
      ...fixture.ctx,
      fs: {
        ...fixture.ctx.fs,
        writeFile: () => Promise.reject(new Error('EROFS: read-only file system')),
      },
    };

    const result = await edit.execute({ path: 'a.ts', oldText: 'alpha', newText: 'x' }, context);

    expect(result.code).toBe('write-failed');
    expect(fixture.disk('a.ts')).toBe(SOURCE);
  });
});
