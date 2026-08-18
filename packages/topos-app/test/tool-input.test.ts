/**
 * 工具卡片得说出**它在对什么下手**。
 *
 * 实测原话：「很多工具提示打不开，比如 派出专家（没写派的什么专家）、任务列表（空的）、
 * 查找文件（没写查什么文件）」。协议里 `tool.started` 一直带着 `input`（原样透传），
 * 是投影从来没看过它——于是一屏卡片全是「派出专家」「任务列表」，一模一样，
 * 点开还是空的。
 *
 * 两个出口分开：**摘要**进标题（一行，短），**入参正文**进折叠区（没有输出时它就是
 * 唯一可看的东西）。
 */
import { describe, expect, it } from 'vitest';

import { toolArgsTextOf, toolSummaryOf } from '@/tool-input.js';

describe('工具入参摘要', () => {
  it('派出专家报出专家名与任务', () => {
    expect(toolSummaryOf('subagent_start', { expert: '审查员', task: '核对协议版本闸门' })).toBe(
      '审查员 · 核对协议版本闸门',
    );
  });

  it('追问报出问的是哪一个', () => {
    expect(toolSummaryOf('subagent_ask', { id: 'sa-3', question: '第二条呢' })).toBe('sa-3');
  });

  it('按名字找文件报出模式，带目录时一并报', () => {
    expect(toolSummaryOf('Glob', { pattern: '**/*.ts' })).toBe('**/*.ts');
    expect(toolSummaryOf('Glob', { pattern: '*.md', path: 'docs' })).toBe('docs · *.md');
  });

  it('读写编辑报出路径，命令报出命令首行', () => {
    expect(toolSummaryOf('Read', { path: 'src/a.ts' })).toBe('src/a.ts');
    expect(toolSummaryOf('Bash', { command: 'pnpm test\n# 第二行' })).toBe('pnpm test');
  });

  it('任务列表报出条目数或标题', () => {
    expect(toolSummaryOf('work_create', { items: [{ title: 'a' }, { title: 'b' }] })).toBe('2 项');
    expect(toolSummaryOf('work_update', { id: 'w-7', status: 'done' })).toBe('w-7 → done');
  });

  it('认不出的工具不硬造摘要', () => {
    expect(toolSummaryOf('未知工具', { a: 1 })).toBeUndefined();
    expect(toolSummaryOf('Glob', undefined)).toBeUndefined();
    expect(toolSummaryOf('Glob', { pattern: '' })).toBeUndefined();
  });

  it('摘要不铺满标题栏：超长的截断', () => {
    const summary = toolSummaryOf('subagent_start', { expert: 'e', task: '甲'.repeat(200) });

    expect((summary ?? '').length).toBeLessThanOrEqual(80);
  });

  it('入参正文是可读的 JSON，且有上限', () => {
    const text = toolArgsTextOf({ pattern: '**/*.ts', path: 'src' });

    expect(text).toContain('"pattern"');
    expect(text.split('\n').length).toBeGreaterThan(1);
    expect(toolArgsTextOf({ blob: 'x'.repeat(10_000) }).length).toBeLessThanOrEqual(2_000);
  });

  it('没有入参就没有正文', () => {
    expect(toolArgsTextOf(undefined)).toBe('');
    expect(toolArgsTextOf({})).toBe('');
  });
});
