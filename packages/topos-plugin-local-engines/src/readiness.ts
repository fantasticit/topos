/**
 * 就绪自报（平台通用口子 `declares.readiness`）：「插件」页列插件时平台调它，把「还差什么」并进卡片的
 * 「已启用，但……」。
 *
 * **只读落盘的检查结论**（`check.ts` 做出、记在配置的 `checks` 里），不另起子进程、不另写一套
 * 「装没装」的判据——列表每次都会问，平台只等 3 秒。
 *
 * **什么算「差一件事」**：两款引擎上一次检查**都**是「未找到程序」。
 * - 只缺其中一款不提示：用户只装一种命令行工具是常态（缺省态不摆标记）。
 * - 从未检查过的引擎算「不知道」，不算缺。
 */
import { ControlError } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import { engineCheckProfiles, readExternalConfig, type ExternalAgentConfig } from './config.js';

export const EXTERNAL_READINESS_METHOD = 'local-engines.readiness';

/**
 * 两款引擎都没找到程序时，卡片「已启用，但……」的后半句。沿用既有已批准文字；本插件设置页
 * （S3）落地后需随新设置页的入口另批（待批准，不在此处改写）。
 */
export const EXTERNAL_RUNTIMES_NOT_FOUND =
  '上一次检查时，本机未找到任何已启用的 Agent 运行时程序，暂时无法向其发送任务。' +
  '请按本插件「配置」中运行时卡片左下角「…」菜单里「安装与登录」的说明完成安装（或修改程序路径），' +
  '然后点击该菜单右侧的刷新按钮重新检查。';

export type ExternalReadiness =
  { readonly ready: true } | { readonly ready: false; readonly needsConfig: string };

export function externalReadinessOf(
  config: Pick<ExternalAgentConfig, 'checks'>,
): ExternalReadiness {
  const allMissing = engineCheckProfiles().every(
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
