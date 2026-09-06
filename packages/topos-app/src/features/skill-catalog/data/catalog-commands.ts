import {
  asAssets,
  asBuiltinTeamNames,
  asTeamDisplays,
  asTeamNames,
} from '@/features/skill-catalog/data/assets-parse.js';
import { type TeamOption } from '@/features/skill-catalog/model/catalog-types.js';
import { type ListedAsset } from '@/platform/host/contracts/asset-listings.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { asStrings } from '@/shared/lib/parse-rows.js';

/**
 * 一个工作区里的三类资产：技能、专家、流程。
 *
 * **流程此前一次都没拉过**——宿主一直有 `workflow.list`，而界面从没调它：用户在
 * 工作区里放了流程模板，在 app 里遍寻不着，只能去命令行或文件管理器确认它还在。
 *
 * 某一类拉不回来时给空表而不是让整页崩掉：老版本的 sidecar 不认某个方法，
 * 代价至多是那一栏为空。
 *
 * 技能与专家带描述，工作流只有名字——**这不是遗漏**：工作流那一路走的是扫目录，
 * 为的是让解析不了的坏模板也露面（用户得看得见才改得动）。
 */
export async function loadWorkspaceAssets(
  bridge: HostBridge,
  workspaceId: string,
): Promise<{ skills: ListedAsset[]; experts: ListedAsset[]; workflows: string[] }> {
  const scope = { workspaceId };
  const [skills, experts, workflows] = await Promise.all([
    bridge.call('skill.list', scope).catch(() => []),
    bridge.call('expert.list', scope).catch(() => []),
    bridge.call('workflow.list', scope).catch(() => []),
  ]);
  return {
    skills: asAssets(skills),
    experts: asAssets(experts),
    workflows: asStrings(workflows),
  };
}

export async function listTeams(
  bridge: HostBridge,
  scope: { workspaceId: string },
): Promise<string[]> {
  try {
    return asTeamNames(await bridge.call('team.list', scope));
  } catch {
    return [];
  }
}

/**
 * **选得动的团队，每次打开都重新取。**
 *
 * 不复用工作区打开时灌进来的那份：模型可以在会话中途 `team_create` 出一个新团队，
 * 而一份开场缓存里没有它——用户刚让它建完，选择器里却找不到。
 */
export async function listTeamOptions(
  bridge: HostBridge,
  scope: { workspaceId: string },
): Promise<readonly TeamOption[]> {
  /*
   * **不吞错误。**
   *
   * 这里曾经 `catch { return [] }`。一次失败因此与"这个工作区里没有团队"在屏幕上
   * 完全同形——用户连着三次报「还是选不到团队」，而每一次真正的原因都在别处，
   * 恰恰是这个 `catch` 让它们全都看不见。调用方（`use-team-picker.ts`）接了
   * `onError`，让它说出去。
   */
  const reply = await bridge.call('team.list', scope);
  const own = asTeamNames(reply);
  const builtin = asBuiltinTeamNames(reply);
  /*
   * 展示面按名字查（`displays`）：两份名单是分开报的，而团队叫什么对两份都适用。
   * 查不到就是没有——团章坏掉的那一个照样列出来，只是写的是标识。
   */
  const displays = asTeamDisplays(reply);
  const choiceOf = (id: string, isBuiltin: boolean): TeamOption => {
    const shown = displays.get(id);
    return {
      id,
      builtin: isBuiltin,
      ...(shown?.displayName === undefined ? {} : { displayName: shown.displayName }),
      ...(shown?.description === undefined ? {} : { description: shown.description }),
    };
  };
  return [...own.map((id) => choiceOf(id, false)), ...builtin.map((id) => choiceOf(id, true))];
}

/**
 * 一份团章的原文。
 *
 * **读不到给 `undefined`，不给空串**：空串会被上游当成"这个团队的团章是空的"，
 * 于是弹出一个空面板，而用户分不出是团章真的空着还是根本没读到。
 */
export async function readTeamCharter(
  bridge: HostBridge,
  name: string,
  workspaceId: string,
): Promise<string | undefined> {
  const raw = await bridge
    .call('team.read', { name, ...(workspaceId === '' ? {} : { workspaceId }) })
    .catch(() => undefined);
  const body = (raw as { body?: unknown } | undefined)?.body;
  return typeof body === 'string' ? body : undefined;
}

/**
 * 装一份技能：**上传一个压缩包**那一路。
 *
 * 界面在 webview 里，手上只有一个 `File`——它说不出这份东西在盘上的路径，那也不该
 * 由它说。所以发的是内容（base64）与名字，落到哪、解到哪、装到哪全由宿主决定
 * （`<AGENT_HOME>/skills`，见 `skill-install-rpc.ts`）。
 *
 * **失败一律往上抛，不吞。** `installSkills` 的消息是专门写给用户看的
 * （「找不到 SKILL.md，两种拼法与两种位置都试过了」这种），在这里换成 `undefined`
 * 等于把它唯一有用的部分丢掉——用户只会看到"装不上"，而下一步无从谈起。
 */
export async function installSkillArchive(
  bridge: HostBridge,
  args: { fileName: string; base64Bytes: string; force: boolean },
): Promise<readonly string[]> {
  return installedNamesOf(
    await bridge.call('skill.install-archive', {
      name: args.fileName,
      bytes: args.base64Bytes,
      force: args.force,
    }),
  );
}

/**
 * 装一份技能：**指定本机一个已有目录**那一路。
 *
 * 存在的理由：用户自己在盘上攒了一份技能，或从别处 clone 了一整个仓库。让他先压成
 * zip 再传上来是白绕一圈，而桌面端本来就选得到目录（`pickFolderPath`）。
 */
export async function installSkillFromFolder(
  bridge: HostBridge,
  args: { source: string; force: boolean },
): Promise<readonly string[]> {
  return installedNamesOf(
    await bridge.call('skill.install-dir', { source: args.source, force: args.force }),
  );
}

/**
 * 从回话里取出装上了哪几个。**形状不认得就当失败**，不退回空数组：
 * 空数组在界面上与"装上了零个"同形，而那会变成一句"装好了"配着什么都没发生。
 */
function installedNamesOf(reply: unknown): readonly string[] {
  const installed = (reply as { installed?: unknown } | null)?.installed;
  if (!Array.isArray(installed)) {
    throw new Error(
      '后台服务未返回已安装的技能列表，无法确认本次安装是否成功。' +
        '请在「插件 → 技能」中查看该技能是否已出现；若未出现，请重新安装。',
    );
  }
  return installed.filter((one): one is string => typeof one === 'string');
}
