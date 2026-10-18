/**
 * **模型要知道自己手上有哪些运行时——而且要在第一眼就知道。**
 *
 * `buildAgentProcessEnv` 一直会把探测结果逐条写进 `TOPOS_RUNTIMES`（装了给绝对路径，
 * 没装明写 `absent`）。但那份事实此前只到了**子进程的环境表**为止，而提示词里那句
 * 「这台机器上有什么，看 `TOPOS_RUNTIMES`」对模型不成立：**它看不了环境变量**。
 *
 * 两次实测的形态：
 *
 *  1. 它一路撞 `npx: command not found`、`/.nvm/...`、npm 缓存无权限，十四次调用之后
 *     把可复用指令装进了别的产品目录——而这台机器上确实有 node、确实没有 npx；
 *  2. 换了个说法之后更直接：它把那串大写字母**当成一个文件**去读，读不到，于是回
 *     「环境未知：`TOPOS_RUNTIMES` 缺失，无法确认 node / npm / python / git 是否可用」
 *     并停下来等用户——而 node 与 npm 都装着。
 *
 * 所以判据变了：不再断言"变量名出现在提示词里"（那正是坏掉的那个设计），改为断言
 * **探测出来的清单本身**出现在提示词里。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { BUILTIN_PROMPTS_DIR } from '@/composition/prompts.js';
import { promptVarsOf } from '@/composition/prompt-vars.js';
import {
  AGENT_RUNTIMES_ENV,
  RUNTIME_ABSENT_TEXT,
  RUNTIME_INVENTORY_UNKNOWN,
  describeRuntimeInventory,
} from '@/node/agent-env.js';

describe('运行时清单要写进提示词', () => {
  const text = readFileSync(path.join(BUILTIN_PROMPTS_DIR, '20-tools.md'), 'utf8');

  it('工具纪律那一节插值的是清单本身，而不是一个模型看不见的变量名', () => {
    expect(text).toContain('{{runtimeInventory}}');
    /*
     * **那个变量名不许再出现在提示词里**。留着它，模型仍会去"看"一个它看不了的
     * 东西——上面第 2 条实测就是这么来的。这条断言是那次事故的墓碑。
     */
    expect(text).not.toContain(AGENT_RUNTIMES_ENV);
  });

  it('清单从环境表里取，装了的给绝对路径、没装的说人话', () => {
    const vars = promptVarsOf({
      workspaceRoot: '/w',
      env: { [AGENT_RUNTIMES_ENV]: 'node=/usr/bin/node;npm=absent' },
    });

    expect(vars.runtimeInventory).toContain('/usr/bin/node');
    // `absent` 是给机器读的写法；摆进提示词的必须是模型不会误解的那一句。
    expect(vars.runtimeInventory).not.toContain('absent');
    expect(vars.runtimeInventory).toContain(`- npm：${RUNTIME_ABSENT_TEXT}`);
  });

  it('没拿到环境表时如实说不知道，不编一份', () => {
    expect(promptVarsOf({ workspaceRoot: '/w' }).runtimeInventory).toBe(RUNTIME_INVENTORY_UNKNOWN);
    expect(describeRuntimeInventory('')).toBe(RUNTIME_INVENTORY_UNKNOWN);
  });

  /**
   * 老会话、老 sidecar 写下的格式可能与今天不同。**认不出的段落跳过即可**——
   * 为一段没解析出来的清单让整份系统提示词装不出来，代价与收益完全不成比例。
   */
  it('认不出的段落跳过，不让整份提示词装不出来', () => {
    const text = describeRuntimeInventory('node=/usr/bin/node;垃圾段落;git=absent');

    expect(text).toContain('- node：/usr/bin/node');
    expect(text).toContain(`- git：${RUNTIME_ABSENT_TEXT}`);
    expect(text).not.toContain('垃圾段落');
  });

  /**
   * **「清单怎么读」那两句跟着清单走**（design §1.1）。它们此前写死在 `20-tools.md`，
   * 于是清单缺席时提示词仍在讲一份清单。现在清单在场时两句都在，缺席时一句不出现，
   * 且缺席那句不提「清单」——没有东西可指。判据是「出现在同一侧」，不是措辞。
   */
  it('清单的读法说明随清单一起出现或消失', () => {
    const present = describeRuntimeInventory('node=/usr/bin/node;npm=absent');
    const absent = describeRuntimeInventory(undefined);

    expect(present.indexOf('- node')).toBeGreaterThan(0);
    expect(present.lastIndexOf('\n')).toBeGreaterThan(present.indexOf('- npm'));
    expect(absent).not.toContain('清单');
    expect(absent).not.toContain('\n');
  });
});
