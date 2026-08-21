/**
 * **模型要知道自己手上有哪些运行时。**
 *
 * `buildAgentProcessEnv` 现在会把探测结果逐条写进 `TOPOS_RUNTIMES`（装了给绝对路径，
 * 没装明写 `absent`）。但那只是把事实放进了环境表——**不保证模型会去读**。
 *
 * 差着这一句时，模型仍要撞一次墙才知道去看：实测记着的那次是它一路撞
 * `npx: command not found`、`/.nvm/...`、npm 缓存无权限，十四次调用之后把技能装进了
 * `~/.claude/skills`。而这台机器上**确实有 node、确实没有 npx**——那个差别一直写在
 * 环境表里，只是没人告诉它去看。
 *
 * 断言落在「这个变量名出现在工具纪律那一节里」，不断言措辞。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { AGENT_RUNTIMES_ENV } from '@/node/agent-env.js';
import { BUILTIN_PROMPTS_DIR } from '@/composition/prompts.js';

import { describe, expect, it } from 'vitest';

describe('运行时清单要写进提示词', () => {
  const text = readFileSync(path.join(BUILTIN_PROMPTS_DIR, '20-tools.md'), 'utf8');

  it('工具纪律那一节点名了那个环境变量', () => {
    expect(text).toContain(AGENT_RUNTIMES_ENV);
  });

  /**
   * **`absent` 这个词也要出现。** 只说「清单在某某变量里」，模型仍会把
   * `npm=absent` 读成"有一个叫 absent 的路径"——它没见过这个约定。
   */
  it('说清楚没装的那些长什么样', () => {
    expect(text).toContain('absent');
  });
});
