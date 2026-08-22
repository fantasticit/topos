/**
 * **今天是哪天，得由运行时告诉它。**
 *
 * ## 守的是哪一下
 *
 * 用户给 agent 装了浏览器技能让它查资料，它去搜了两年前的消息——因为提示词里
 * 从头到尾没有一句话说过今天是几号，它手上只有训练数据的截止时间。整条链上
 * 没有一处报错：搜得到结果、结果也真实，只是全都过期了。
 *
 * 这不是"模型不听话"，是**我们没给事实**。所以修法有两半，缺一不可：
 *
 *  1. **给日期**（`{{today}}`）——没有它，下面那句纪律无处可依；
 *  2. **说清它压过记忆**——只摆一个日期而不说"以它为准"，模型照样会用印象里的
 *     年份去拼查询词。这条与 `20-tools.md` 那句「不知道有没有 npm，就不该按
 *     『有 npm』去做事」是同一条纪律的两个面。
 *
 * ## 判据为什么落在这几处
 *
 * 日期取值走 `promptVarsOf` 的时钟接缝，因此**测得出确定值**；纪律那半只能按
 * 关键词钉——但钉的是"这句话在不在"，不是它怎么措辞：只要那一节还说得出
 * 「以给定日期为准」与「检索时用它」，换种说法照样绿。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { BUILTIN_PROMPTS_DIR, promptVarsOf } from '@/composition';

const IDENTITY = path.join(BUILTIN_PROMPTS_DIR, '00-identity.md');

describe('当前日期是运行时给的事实', () => {
  it('按本机时区算，不是 UTC 那一天', () => {
    // 本地时间的深夜：UTC 已经是第二天了，而用户嘴里的"今天"仍是这一天。
    const at = new Date(2026, 7, 22, 23, 30);

    expect(promptVarsOf({ workspaceRoot: '/ws', now: () => at }).today).toBe('2026-08-22');
  });

  it('月与日补零，给出的是可直接用的 YYYY-MM-DD', () => {
    const at = new Date(2026, 0, 5, 9, 0);

    expect(promptVarsOf({ workspaceRoot: '/ws', now: () => at }).today).toBe('2026-01-05');
  });

  /** 不给时钟就用真实挂钟——生产路径不必显式传它。 */
  it('不给时钟时退到真实当天', () => {
    const now = new Date();
    const want = `${String(now.getFullYear())}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    expect(promptVarsOf({ workspaceRoot: '/ws' }).today).toBe(want);
  });
});

describe('那一节把日期说成压过记忆的事实', () => {
  it('身份节插值了当天日期', async () => {
    const body = await readFile(IDENTITY, 'utf8');

    expect(body).toContain('{{today}}');
  });

  /**
   * **光给日期不够**：得说清它压过模型自己记得的年份，否则它会一边读着 2026、
   * 一边按 2024 拼查询词。
   */
  it('说得出以给定日期为准、而不是模型记忆里的那个', async () => {
    const body = await readFile(IDENTITY, 'utf8');

    expect(body).toMatch(/为准/);
    expect(body).toMatch(/训练数据|截止/);
  });

  /**
   * **点名检索这件事**：用户遇到的正是这个形态（装了浏览器技能去搜过期年份）。
   * 不点名等于没有——与 `expectNonZero` 那一格靠"点名典型场景"同一条经验。
   */
  it('点名检索时也要用这个日期', async () => {
    const body = await readFile(IDENTITY, 'utf8');

    expect(body).toMatch(/检索|查询/);
  });
});
