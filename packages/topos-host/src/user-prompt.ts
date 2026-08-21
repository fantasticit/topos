/**
 * **用户的称呼那一节提示词**：`<数据根>/desktop/prompts/06-user.md`。
 *
 * 为什么是生成的文件而不是包里的静态节：名字来自用户，而 `promptDirs` 吃的是真实
 * 目录（`WorkspaceConfig.promptDirs`，fail-closed）。包里那份 `05-persona.md` 定的是
 * "它是谁"，这一节定的是"它对面坐着谁"——后者每台机器都不一样。
 *
 * 为什么与 `desktop/config.json` 放在同一层：两者是同一件事的两面——配置是事实，
 * 这一节是把那个事实说给模型听。分开放会出现"改了名字但模型还叫旧的"，而那种不一致
 * 没有任何地方会报错。
 */
import { mkdirSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { CORE_ORIGIN, type PromptDirectory } from '@topos/core';

import { DESKTOP_CONFIG_DIRNAME, writeDesktopConfig } from './desktop-config.js';
import { HOST_PROMPT_DIRS } from './prompts.js';

const PROMPTS_DIRNAME = 'prompts';

/** 这一节的文件名。序号排在人格节（05）之后：先知道自己是谁，再知道对面是谁。 */
const SECTION_FILE = '06-user.md';

export function userPromptsDir(home: string): string {
  return path.join(home, DESKTOP_CONFIG_DIRNAME, PROMPTS_DIRNAME);
}

/**
 * 正文。**只说称呼这一件事**——引导页问的就这一句，别顺手替用户编出偏好、职业、语气。
 */
function sectionBody(name: string): string {
  return `---
id: user
order: 6
---

## 你在跟谁说话

用户希望你称呼他 **${name}**。用这个称呼，不要改写、不要加敬语后缀，也不要在每句话开头都喊一遍。

这是他自己填的称呼，不是身份信息：不要据此推测他的性别、职位或偏好。
`;
}

/**
 * 写下（或删掉）这一节。
 *
 * **目录总是造出来**：`promptDirs` 缺目录会让整次装配抛错，而"这台机器还没填过称呼"
 * 是正常状态，不该让 app 起不来。
 *
 * **没有称呼就删掉那一节**：留一节写着"用户希望你称呼他 undefined"的提示词，
 * 比没有这一节糟得多。
 */
export async function writeUserPromptSection(
  home: string,
  name: string | undefined,
): Promise<void> {
  const dir = userPromptsDir(home);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, SECTION_FILE);
  const trimmed = name?.trim() ?? '';
  if (trimmed === '') {
    await rm(file, { force: true });
    return;
  }
  await writeFile(file, sectionBody(trimmed), { encoding: 'utf8', mode: 0o600 });
}

/**
 * 记住用户希望被怎么称呼。**两处一起写**：配置里的事实，与模型读得到的那一节。
 *
 * 只写配置的话，引导页问的那一句就是白问的——用户期待的"它记住了"，而那件事唯一
 * 看得见的形态是下一句话它就这么叫他。空串是"清掉"：那一节会被删掉，而不是留下
 * 一个空称呼。
 */
export async function rememberUserName(home: string, displayName: string): Promise<void> {
  const trimmed = displayName.trim();
  /*
   * **空串是一个答案，不是"还没答"。**
   *
   * 它有两个来源，说的是同一件事：引导页上点了「跳过」，或者在设置里把名字删掉。
   * 两者都是用户明确表态"不用称呼我"——所以连同 `nameSkipped` 一起记下来，下次开机
   * 不再拿一整屏引导去问他。不记的话他每次开机都被同一屏挡住，而唯一出口还是「跳过」。
   *
   * 反过来给了名字时**不去清这个标记**：`displayName` 一旦有值，`missingSteps` 就不会
   * 再问了，标记是死的。少写一次 = 少一条要维护的状态转移。
   */
  writeDesktopConfig(home, {
    displayName: trimmed,
    ...(trimmed === '' ? { nameSkipped: true } : {}),
  });
  await writeUserPromptSection(home, trimmed);
}

/**
 * 装配时的提示词来源：包自带的人格节 + 这台机器上生成的用户节。
 *
 * **目录必须存在**（`promptDirs` 是 fail-closed 的），而"还没填过称呼"是正常状态——
 * 因此这里顺手把目录建出来，不让一次没填过名字的启动把整次装配炸掉。
 */
export function hostPromptDirs(home: string): readonly PromptDirectory[] {
  const dir = userPromptsDir(home);
  mkdirSync(dir, { recursive: true });
  /*
   * **这一节也是核心来源**：它由宿主自己在运行时生成（`06-user.md`，order 6），
   * 内容只有用户填的那个称呼，与运行时同信任级。`origin` 现在是必填的——写下来
   * 是要让「往这个数组里再塞一个来路不同的目录」变成一次看得见的表态。
   */
  return [...HOST_PROMPT_DIRS, { dir, origin: CORE_ORIGIN }];
}
