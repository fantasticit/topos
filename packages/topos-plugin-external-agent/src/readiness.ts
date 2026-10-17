/**
 * 就绪自报（平台通用口子 `declares.readiness`，`openspec/changes/topos-plugin-readiness-status` tasks 2.3）：
 * 「插件」页列插件时平台调它，把「还差什么」并进卡片的「已启用，但……」。
 *
 * **判据与本插件配置页是同一份**：「没找到程序」这个结论只由 `checkExternalProfile`（`check.ts`）
 * 做出，落盘在配置的 `checks` 里，配置页那一格「未找到程序」读的就是它。这里只读那份落盘结论，
 * **不另起子进程、不另写一套"装没装"的判据**——列表每次都会问，平台只等 3 秒，而一次完整检查
 * 要起子进程、做握手，远不止这个时长；另写一套判据则会和配置页说出两种话。
 *
 * **什么算「差一件事」**：存在已启用的档案，且**每一个**已启用档案的上一次检查都是「未找到程序」。
 * - 只缺其中几个不提示：用户只装一种命令行工具是常态，其余档案没装是他的选择（缺省态不摆标记）。
 * - 从未检查过的档案算「不知道」，不算缺：替用户断言"没装"是一句程序说不出口的话。
 * - 一个已启用的档案都没有不提示：那是用户在配置页里亲手停用的，不是本机缺程序。
 */
import { ControlError } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import { readExternalConfig, type ExternalAgentConfig } from './config.js';

export const EXTERNAL_READINESS_METHOD = 'external-agent.readiness';

/**
 * 每个已启用的运行时都没找到程序时，卡片「已启用，但……」的后半句。
 * 结论是落盘的观测、不会自己更新（装好后 `@` 里仍禁选、走不到「执行成功即翻成可用」），
 * 所以下一步必须落在「重新检查」上，不论用户是去安装还是改路径。
 */
export const EXTERNAL_RUNTIMES_NOT_FOUND =
  '上一次检查时，本机未找到任何已启用的 Agent 运行时程序，暂时无法向其发送任务。' +
  '请按本插件「配置」中运行时卡片左下角「…」菜单里「安装与登录」的说明完成安装（或修改程序路径），' +
  '然后点击该菜单右侧的刷新按钮重新检查。';

export type ExternalReadiness =
  { readonly ready: true } | { readonly ready: false; readonly needsConfig: string };

export function externalReadinessOf(
  config: Pick<ExternalAgentConfig, 'profiles' | 'checks'>,
): ExternalReadiness {
  const enabled = config.profiles.filter((profile) => profile.enabled);
  const allMissing =
    enabled.length > 0 &&
    enabled.every(
      (profile) =>
        config.checks.find((check) => check.profileId === profile.id)?.state === 'not-installed',
    );
  return allMissing ? { ready: false, needsConfig: EXTERNAL_RUNTIMES_NOT_FOUND } : { ready: true };
}

async function handleReadiness(context: PluginControlContext): Promise<ExternalReadiness> {
  if (context.runtime === undefined) {
    // 拿不到配置存储就不知道；抛出去，平台按「不知道」处理，不答一个假的就绪。
    throw new ControlError(
      'PLUGIN_RUNTIME_UNAVAILABLE',
      '当前宿主没有提供插件配置存储，无法检查 Agent 运行时配置。',
    );
  }
  return externalReadinessOf(await readExternalConfig(context.runtime.docs));
}

export const externalReadinessControl = controlContribution(
  [EXTERNAL_READINESS_METHOD],
  handleReadiness,
);
