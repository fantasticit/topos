// @vitest-environment jsdom
/**
 * 定时任务模板——**每一条都得是一份能直接保存、到点能自己跑完的任务**。
 *
 * ## 为什么模板要过与编辑页同一套校验
 *
 * 模板的 `draft` 是整份合进编辑页草稿的（`AutomationPane.tsx` 的 `onUse(template.draft)`），
 * 用户点一下再按保存，中间不一定改任何一格。于是一条带着 `weekday: 7` 的模板
 * （一周只有 0 到 6）在屏幕上长得与别的模板一模一样，直到用户按保存才弹一条错——
 * 而那条错指着一格他根本没碰过。本文件把这件事挪到用例里：**每条模板套上空草稿
 * 之后一条毛病都挑不出来。**
 *
 * ## 为什么模板的 prompt 要过与 58 节同一把尺子
 *
 * 模板的 `prompt` 原样成为到点运行的全部指令（`node/dispatch.ts`），而那一刻没有人
 * 在场。58 节教模型"不要写提醒我、不要依赖此刻的对话、要写明结果落到哪里"，模板
 * 若自己写着「提醒我联系家人」「根据我提供的人数」，等于产品自己违反了自己教给模型的
 * 规矩。判据落在词表与落点上，不逐字比措辞。
 */
import { describe, expect, it } from 'vitest';

import { automationIssuesOf, emptyAutomationDraft } from '@/surface/model/automation-draft.js';
import {
  AUTOMATION_TEMPLATES,
  AUTOMATION_TEMPLATE_CATEGORIES,
} from '@/surface/model/automation-templates.js';

const TZ = 'Asia/Shanghai';

/**
 * 到点时没有人在场，这几种写法都在等一个不存在的人：被提醒的、被追问的、
 * 以及"我指定 / 我提供"里那个此刻正在填表的人。
 */
const UNATTENDED_FORBIDDEN = ['提醒我', '我指定', '我提供', '我们刚才', '接着上次'] as const;

describe('定时任务模板', () => {
  it('每一条套上空草稿之后都通过编辑页的校验', () => {
    const failing = AUTOMATION_TEMPLATES.map((template) => ({
      id: template.id,
      issues: automationIssuesOf({ ...emptyAutomationDraft(TZ), ...template.draft }).map(
        (issue) => issue.field,
      ),
    })).filter((one) => one.issues.length > 0);

    expect(failing).toEqual([]);
  });

  it('每一条的 prompt 都不等一个不在场的人', () => {
    const waiting = AUTOMATION_TEMPLATES.filter((template) =>
      UNATTENDED_FORBIDDEN.some((phrase) => template.draft.prompt?.includes(phrase)),
    ).map((template) => template.id);

    expect(waiting).toEqual([]);
  });

  /**
   * **结果要有落点。** 缺省只读模式下运行能写入的只有产物（`artifact_publish` 走
   * 内容寻址存储，不经沙箱的可写根），所以每条指令都得说出"生成一份产物"这一步；
   * 不说的话，到点那次运行把结论写在一条没人读的对话里，然后结束。
   */
  it('每一条的 prompt 都写明结果落到产物里', () => {
    const adrift = AUTOMATION_TEMPLATES.filter(
      (template) => !(template.draft.prompt ?? '').includes('产物'),
    ).map((template) => template.id);

    expect(adrift).toEqual([]);
  });

  it('标识不重复，分类都在分类表里', () => {
    const ids = AUTOMATION_TEMPLATES.map((template) => template.id);
    const categories = new Set<string>(AUTOMATION_TEMPLATE_CATEGORIES);

    expect(new Set(ids).size).toBe(ids.length);
    expect(AUTOMATION_TEMPLATES.filter((one) => !categories.has(one.category))).toEqual([]);
  });
});
