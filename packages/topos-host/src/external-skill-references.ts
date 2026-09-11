/**
 * **`@skill{...}` 交给外部 Agent 之前要换成它看得懂的东西。**
 *
 * ## 现场
 *
 * 用户在输入框里挂了一份技能再 `@` 一位外部 Agent，落盘的那条消息是：
 *
 * ```text
 * @agent{claude|Claude Code}  @skill{lark-slides-pro} 做个上海城市历史和旅游的 ppt
 * ```
 *
 * `parseAgentAddress` 只剥掉 `@agent{...}`，**剩下的原样交了出去**。于是 Claude Code
 * 收到一串它不认识的内部文法，自己猜成"要装载一个叫 `lark-slides-pro` 的 skill"，
 * 按它自己的规矩去 `<cwd>/.claude/skills/` 里找——那里当然没有。本仓的技能是三层叠加
 * （`plugin-skill/src/runtime.ts` 的 `workspaceSkillSource`，前面的盖后面的）：
 * **工作区级 `<ws>/skills`** > **用户级 `~/.topos/skills`** > **预制资产**（包自带那批）。
 * 用户报障的那一份实测在第二层（`~/.topos/skills/lark-slides-pro`），而工作区那层只有
 * 另外两份——屏幕上的结果是「装载技能 失败」。
 *
 * 两层毛病，这一份两层都治：
 *
 *  1. **内部标识不许吐给外部**（`rules/ux-design-principles.md` §5.1 的同一条道理——
 *     那一条讲的是不许吐给用户，而一个不认识这套文法的外部程序，处境比用户更糟：
 *     它会照着猜，然后给出一个像模像样的错误结论）；
 *  2. **技能正文从没跟过去**。
 *
 * ## 为什么是"给绝对路径"，不是"把正文拼进去"
 *
 * 用户裁的（2026-09-11）。技能正文动辄几 KB，而三家命令行都自带读文件的本事；
 * `@` 出来的那条路**不传 `access`**（`ports.ts`：「不给即完全放行」），因此它读得到
 * 那个目录。给路径因此比拼正文省得多，也不必在这里替它决定"哪几段该看"。
 *
 * **形态照抄同目录的 `external-file-references.ts`**：那一份把 `@file{...}` 换成
 * `文件引用 {"name":…,"path":…}`，已经在线上跑着。同一类事写成两种形态，读的人得
 * 分别学两遍。
 */
import path from 'node:path';

import type { SessionContext } from '@topos/core';
import { SKILL_FILE_NAME, workspaceSkillSource } from '@topos/plugin-skill';

/** 一次最多引用几份技能。与文件引用那条同一个量级，理由也一样。 */
const MAX_SKILLS = 8;

/**
 * 正文里**其余那些记号**：专家与 Agent。
 *
 * 这一轮不把专家的定义交过去（外部 Agent 自带人格，两套叠在一起会打架，见 design.md
 * 的范围一节）——**但那只否掉了"注入正文"，没有否掉"泄露记号"**。
 * `@expert{local-claude-code|Claude Code}` 原样交出去，毛病与技能那次一模一样：
 * 对方不认识这套文法，于是照着猜。
 *
 * 处置是收成人话（`@Claude Code`），与界面上那些只吃字符串的口子同一个办法。
 *
 * **这是本仓 mention 文法的第四份手写副本**（`external-file-references.ts`、
 * `plugin-external-agent/src/conversation.ts`、`conversation-context.ts` 各有一份），
 * 而 `@topos/ui` 那份自称唯一真相。`@topos/host` 不依赖 `@topos/ui`，要复用得把文法
 * 下沉到 `@topos/core/protocol`——记在 `tasks.md` 的已知口子里，不在这一轮做。
 */
const LEFTOVER_MENTION = /@(?:expert|agent)\{([^{}|]+)(?:\|([^{}]*))?\}/gu;

function plainMentions(text: string): string {
  return text.replace(LEFTOVER_MENTION, (_match, id: string, label?: string) => `@${label || id}`);
}

/**
 * 把正文里的 `@skill{id}` 换成技能正文的**绝对路径**。
 *
 * **找不到就抛**，与文件引用那条一致：用户挂了一份不存在的技能，那是他要知道的事——
 * 让外部 Agent 拿着一个不存在的名字去猜，只会换回一份更难查的失败。
 */
export async function externalSkillReferences(
  owner: SessionContext,
  text: string,
): Promise<string> {
  const matches = [...text.matchAll(/@skill\{([^{}|]+)(?:\|([^{}]*))?\}/gu)];
  if (matches.length === 0) {
    return plainMentions(text);
  }
  if (matches.length > MAX_SKILLS) {
    throw new Error(`一次最多引用 ${String(MAX_SKILLS)} 份技能，请分批发送。`);
  }
  const source = workspaceSkillSource(owner.workspace);
  const replacements: { start: number; end: number; replacement: string }[] = [];
  for (const matched of matches) {
    const id = matched[1]!;
    const dir = await source.dirOf?.(id);
    if (dir === undefined || dir === null) {
      throw new Error(
        `没有找到名为 ${id} 的技能。它可能尚未安装，或名称已经变更；请在「插件」页的「技能」里确认后重新发送。`,
      );
    }
    replacements.push({
      start: matched.index,
      end: matched.index + matched[0].length,
      /*
       * **路径指到 `SKILL.md` 本身，不是目录**：技能的通行形态是「SKILL.md + scripts/」，
       * 只给目录的话对方还要再猜一次文件名。目录由那份正文自己的相对路径带出来。
       *
       * 反斜杠一律换成正斜杠：Windows 上的路径进了提示词还要被对方当字符串解析，
       * 而三家命令行都吃正斜杠（文件引用那条走的是同一条处置）。
       */
      replacement: `技能 ${JSON.stringify({
        name: id,
        path: path.join(dir, SKILL_FILE_NAME).replaceAll('\\', '/'),
      })}（动手前先读这份文件）`,
    });
  }
  let result = text;
  // 从后往前替换：先替前面的会把后面那几处的下标全部推歪。
  for (const entry of replacements.reverse()) {
    result = result.slice(0, entry.start) + entry.replacement + result.slice(entry.end);
  }
  return plainMentions(result);
}
