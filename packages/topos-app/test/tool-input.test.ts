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

import { expertIdentityOf } from '@topos/plugin-subagent/ui';
import { toolArgsTextOf, toolSummaryOf } from '@/tool-input.js';
import { appPresentations } from '@/ui-extensions.js';

describe('插件拥有工具摘要', () => {
  it('新增工具只注册清单即可显示摘要，卸载后退回未知', () => {
    const off = appPresentations.register('fixture', {
      tools: {
        fixture_action: {
          label: '操作',
          tone: 'blue',
          icon: 'plug',
          output: 'plain',
          summary: { kind: 'field', path: 'target' },
        },
      },
    });
    try {
      expect(toolSummaryOf('fixture_action', { target: 'resource' })).toBe('resource');
    } finally {
      off();
    }
    expect(toolSummaryOf('fixture_action', { target: 'resource' })).toBeUndefined();
  });
});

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

  it('向用户提问报出第一段，同时兼容旧字符串入参', () => {
    expect(toolSummaryOf('ask_user', { prompt: ['第一段', '第二段'] })).toBe('第一段');
    expect(toolSummaryOf('ask_user', { prompt: '旧版问题' })).toBe('旧版问题');
  });

  it('任务列表报出条目数或标题', () => {
    expect(toolSummaryOf('work_create', { items: [{ title: 'a' }, { title: 'b' }] })).toBe('2 项');
    expect(toolSummaryOf('work_update', { id: 'w-7', status: 'done' })).toBe('w-7 → 已完成');
  });

  it('认不出的工具不硬造摘要', () => {
    expect(toolSummaryOf('未知工具', { a: 1 })).toBeUndefined();
    expect(toolSummaryOf('Glob', undefined)).toBeUndefined();
    expect(toolSummaryOf('Glob', { pattern: '' })).toBeUndefined();
  });
});

/**
 * 标识是**写给模型看的**，摆在标题栏里等于让用户读接口。
 *
 * 实测原话：「界面渲染的是 id，不是名称，进度也没有翻译成对应的语言」——屏幕上是
 * 「任务列表 cmsk-research → in_progress」「等待专家 1391874d-6d2c-492a-b09e-f47ecf18f77a」。
 * 这两截都不是给人看的：前一截的名字模型早就起过（工作项的标题），后一截的名字
 * 在派出那一刻就有（专家名）。转录里两样都在，只是摘要没去查。
 */
describe('摘要把标识换成名字', () => {
  const lookup = {
    workTitle: (id: string) => (id === 'cmsk-research' ? '招商蛇口深度调研' : undefined),
    expertName: (id: string) => (id === '1391874d' ? 'researcher' : undefined),
  };

  it('推进任务报出标题与中文状态，不报标识与英文枚举', () => {
    expect(
      toolSummaryOf('work_update', { id: 'cmsk-research', status: 'in_progress' }, lookup),
    ).toBe('招商蛇口深度调研 → 运行中');
  });

  /*
   * 原先只断言到「uuid → `researcher`」就收手了，而 `researcher` **仍然是标识**：
   * 同一屏上子代理那张卡显示「调研员」（`processIdentityOf` 早就翻了），这张工具卡
   * 显示 `researcher`——同一位专家两个名字，后一个还是写给模型看的。回查之后再翻一次。
   */
  it('等待与追问报出专家的称呼，既不是 uuid 也不是标识', () => {
    const label = expertIdentityOf('researcher').label;

    expect(label).not.toBe('researcher');
    expect(toolSummaryOf('subagent_wait', { id: '1391874d' }, lookup)).toBe(label);
    expect(toolSummaryOf('subagent_ask', { id: '1391874d', question: '第二条呢' }, lookup)).toBe(
      label,
    );
  });

  it('查不到名字就退回标识，不硬造', () => {
    expect(toolSummaryOf('work_update', { id: '查无此项', status: 'done' }, lookup)).toBe(
      '查无此项 → 已完成',
    );
    expect(toolSummaryOf('subagent_wait', { id: '查无此人' }, lookup)).toBe('查无此人');
  });

  it('状态翻译不依赖查名字：没给查询函数也照翻', () => {
    expect(toolSummaryOf('work_update', { id: 'w-7', status: 'in_progress' })).toBe('w-7 → 运行中');
  });
});

describe('入参正文', () => {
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
