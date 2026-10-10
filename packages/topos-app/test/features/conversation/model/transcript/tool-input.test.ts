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

import {
  toolArgsTextOf,
  toolSummaryOf,
} from '@/features/conversation/model/transcript/tool-input.js';

describe('工具入参摘要', () => {
  it('按名字找文件报出模式，带目录时一并报', () => {
    expect(toolSummaryOf('Glob', { pattern: '**/*.ts' })).toBe('**/*.ts');
    expect(toolSummaryOf('Glob', { pattern: '*.md', path: 'docs' })).toBe('docs · *.md');
  });

  it('读写编辑报出路径，命令报出命令首行', () => {
    expect(toolSummaryOf('Read', { path: 'src/a.ts' })).toBe('src/a.ts');
    expect(toolSummaryOf('Bash', { command: 'pnpm test\n# 第二行' })).toBe('pnpm test');
  });

  it('向用户提问报出第一段，同时兼容旧字符串入参', () => {
    expect(toolSummaryOf('ask_user', { prompt: ['第一段', '第二段'] })).toBe('第一段');
    expect(toolSummaryOf('ask_user', { prompt: '旧版问题' })).toBe('旧版问题');
  });

  /**
   * 插件工具的摘要由 owner 在 manifest 里声明规格（G2 U4），或由 owner 发同键吸收卡给出（design
   * §23.9 / §23.17）；平台这张表不认识它们。
   */
  it('插件自带的工具不在平台的摘要表里', () => {
    expect(
      toolSummaryOf('tasklist_create', { items: [{ title: 'a' }, { title: 'b' }] }),
    ).toBeUndefined();
    expect(toolSummaryOf('tasklist_update', { id: 'w-7', status: 'done' })).toBeUndefined();
  });

  it('认不出的工具不硬造摘要', () => {
    expect(toolSummaryOf('未知工具', { a: 1 })).toBeUndefined();
    expect(toolSummaryOf('Glob', undefined)).toBeUndefined();
    expect(toolSummaryOf('Glob', { pattern: '' })).toBeUndefined();
  });
});

describe('入参正文', () => {
  it('摘要不铺满标题栏：超长的截断', () => {
    const summary = toolSummaryOf('Bash', { command: '甲'.repeat(200) });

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
