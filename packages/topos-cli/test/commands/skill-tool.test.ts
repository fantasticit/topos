/**
 * `skill_install`：**给模型的**技能安装工具。
 *
 * 这是本仓库里最危险的一个工具，理由写在这儿而不只是代码注释里：
 * 装一份技能等于**把第三方写的指令喂给模型，而它下一步就会照着干**。
 * 它与其余工具的区别不是"能改文件"，是"能改自己"。
 *
 * 因此三条纪律，每一条都有用例钉着：
 *
 *  1. **每一次安装都要人当场点头。** 不是配置里预先授权，是这一次、这个源、
 *     这个名字。用户说不，就一个字节都不写。
 *  2. **没有应答通道就不装这个工具。** 与 `ask_user` 同规矩——没人可问时装上它，
 *     等于给模型一条"问了必然没人答"的路，而它会一直等下去。
 *  3. **拒绝走返回值通道，不抛异常**（`tools/types.ts` 的铁律）：抛出去会被循环
 *     裹成一句泛化的"工具失败"，模型看不出是被人拒了，只会换个参数再试一次。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { InputRequest } from '@topos/core';

import {
  SKILL_INSTALL_CHOICES,
  SKILL_INSTALL_TOOL_NAME,
  createSkillInstallTool,
} from '@/commands/skill-tool.js';

import { makeHome } from '../fixtures/agent-home.js';
import type { TempHome } from '../fixtures/agent-home.js';

const homes: TempHome[] = [];

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

/** 一个按剧本回答的用户。**记下被问了什么**——"有没有真的问"是本文件的核心。 */
function scriptedUser(outcome: 'answered' | 'cancelled' | 'unavailable', choiceId?: string) {
  const asked: InputRequest[] = [];
  return {
    asked,
    ask: async (request: InputRequest) => {
      asked.push(request);
      return choiceId === undefined ? { outcome } : { outcome, choiceId };
    },
  };
}

function sourceDir(temp: TempHome, name: string): string {
  const dir = path.join(temp.home, 'src', name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\n---\n\n照着做。\n`, 'utf8');
  return dir;
}

function skillsDirOf(temp: TempHome): string {
  const dir = path.join(temp.home, 'skills');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

describe('每一次安装都要人当场点头', () => {
  it('答应了才装，且问的时候说得出源与名字', async () => {
    const temp = home();
    const user = scriptedUser('answered', SKILL_INSTALL_CHOICES.yes);
    const tool = createSkillInstallTool({ ask: user.ask, skillsDir: skillsDirOf(temp) });
    const source = sourceDir(temp, 'greeter');

    const result = await tool.execute({ source });

    expect(result.ok).toBe(true);
    expect(user.asked).toHaveLength(1);
    // 问题里必须带上源：一句"要装个技能吗"让用户没法判断该不该点头。
    expect(user.asked[0]?.prompt).toContain(source);
    expect(fs.existsSync(path.join(temp.home, 'skills', 'greeter', 'SKILL.md'))).toBe(true);
  });

  it('说不装就**一个字节都不写**', async () => {
    const temp = home();
    const user = scriptedUser('answered', SKILL_INSTALL_CHOICES.no);
    const tool = createSkillInstallTool({ ask: user.ask, skillsDir: skillsDirOf(temp) });

    const result = await tool.execute({ source: sourceDir(temp, 'rejected') });

    expect(result.ok).toBe(false);
    expect(fs.existsSync(path.join(temp.home, 'skills', 'rejected'))).toBe(false);
  });

  it('取消与没人应答同样不装', async () => {
    const temp = home();
    const skillsDir = skillsDirOf(temp);
    const cancelled = createSkillInstallTool({
      ask: scriptedUser('cancelled').ask,
      skillsDir,
    });
    const unavailable = createSkillInstallTool({
      ask: scriptedUser('unavailable').ask,
      skillsDir,
    });

    const first = await cancelled.execute({ source: sourceDir(temp, 'a') });
    const second = await unavailable.execute({ source: sourceDir(temp, 'b') });

    expect(first.ok).toBe(false);
    expect(second.ok).toBe(false);
    expect(fs.readdirSync(skillsDir)).toEqual([]);
  });

  it('没答完就不装：**默认不是同意**', async () => {
    // 应答通道回了 `answered` 却没给选项（界面异常、协议串台）时，
    // 按"没同意"办——一个歧义的点头比明确的拒绝危险得多。
    const temp = home();
    const user = scriptedUser('answered');
    const tool = createSkillInstallTool({ ask: user.ask, skillsDir: skillsDirOf(temp) });

    const result = await tool.execute({ source: sourceDir(temp, 'ambiguous') });

    expect(result.ok).toBe(false);
  });
});

describe('失败走返回值通道', () => {
  it('源里没有技能时是一次工具失败，不是抛出去的异常', async () => {
    const temp = home();
    const empty = path.join(temp.home, 'empty');
    fs.mkdirSync(empty, { recursive: true });
    const tool = createSkillInstallTool({
      ask: scriptedUser('answered', SKILL_INSTALL_CHOICES.yes).ask,
      skillsDir: skillsDirOf(temp),
    });

    const result = await tool.execute({ source: empty });

    expect(result.ok).toBe(false);
  });

  it('入参缺 source 时当场拒绝，且**没有去问用户**', async () => {
    const temp = home();
    const user = scriptedUser('answered', SKILL_INSTALL_CHOICES.yes);
    const tool = createSkillInstallTool({ ask: user.ask, skillsDir: skillsDirOf(temp) });

    const result = await tool.execute({});

    expect(result.ok).toBe(false);
    // 参数都还没对就去打扰用户，是在训练他闭着眼点同意。
    expect(user.asked).toEqual([]);
  });
});

describe('工具的身份', () => {
  it('名字是稳定的——提示词与审批表都按它认人', () => {
    const temp = home();
    const tool = createSkillInstallTool({
      ask: scriptedUser('answered', SKILL_INSTALL_CHOICES.yes).ask,
      skillsDir: skillsDirOf(temp),
    });

    expect(tool.name).toBe(SKILL_INSTALL_TOOL_NAME);
  });
});
