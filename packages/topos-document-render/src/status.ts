/**
 * 渲染能力的状态与它对用户说的那句话（design §六）。
 *
 * 这些句子出现在「插件」页卡片「已启用，但……」那一行（插件经就绪自报交给平台，平台并进
 * `needsConfig`）。按 `control/rules/user-facing-copy.md`：说清发生了什么、
 * 下一步做什么，并写明无需重启。**它们不进模型**：不可用时工具根本不装。
 */
import type { LocateResult } from './locate.js';
import { MINIMUM_SOFFICE_VERSION, type SofficeVersion } from './version.js';

export type DocumentRenderUnavailableReason =
  'not-installed' | 'configured-invalid' | 'unsupported-version' | 'cannot-run';

export type DocumentRenderStatus =
  | {
      readonly available: true;
      readonly version: string;
      readonly executable: string;
      /** 转换缓存身份；完整版本输出、执行路径与可变环境的摘要，不进入配置页。 */
      readonly cacheSignature?: string;
    }
  | {
      readonly available: false;
      readonly reason: DocumentRenderUnavailableReason;
      /** 面向用户的一句话（卡片）。 */
      readonly message: string;
      /** 排障细节（底层错误原文）；不进用户可见的句子。 */
      readonly detail?: string | undefined;
    };

/**
 * 一句状态话的上限，与就绪自报协议的上限（`@topos/plugin-contract` 的 `PLUGIN_READINESS_TEXT_LIMIT`）
 * 同值：超过它，平台会把整句当成认不出、卡片上什么都不显示。本库不依赖平台包，故在此重申一次。
 */
export const STATUS_MESSAGE_LIMIT = 400;

/**
 * 过长的路径截短到 `max` 个字符以内：保留开头与文件名，中间换成省略号。文件名本身就放不下时
 * 保留末尾（最能说明「是哪一个」的那一段）。
 */
export function elidePath(file: string, max: number): string {
  if (file.length <= max) {
    return file;
  }
  const room = Math.max(max - 1, 0);
  const cut = Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\'));
  const tail = cut >= 0 ? file.slice(cut) : '';
  if (tail.length === 0 || tail.length >= room) {
    return `…${file.slice(file.length - room)}`;
  }
  return `${file.slice(0, room - tail.length)}…${tail}`;
}

/** 在整句不超过上限的前提下放进一条路径：先按占位量出其余文字的长度，再给路径剩下的预算。 */
function withPath(build: (file: string) => string, file: string): string {
  const budget = STATUS_MESSAGE_LIMIT - build('').length;
  return build(elidePath(file, budget));
}

const MINIMUM = `${String(MINIMUM_SOFFICE_VERSION.major)}.${String(MINIMUM_SOFFICE_VERSION.minor)}`;

export function notInstalledStatus(): DocumentRenderStatus {
  return {
    available: false,
    reason: 'not-installed',
    message:
      '尚未找到 LibreOffice，渲染文档的功能不会出现。' +
      `请从 LibreOffice 官网下载并安装 ${MINIMUM} 或更高版本，安装完成后无需重启应用。`,
  };
}

/** 配置的路径不可用。下一步在本插件的「配置」二级页（S-DR-02）里改，那一页有输入框与清空。 */
export function configuredInvalidStatus(
  configured: string,
  relative = false,
): DocumentRenderStatus {
  return {
    available: false,
    reason: 'configured-invalid',
    message: withPath(
      (file) =>
        `配置的 LibreOffice 路径不可用：${file}` +
        `${relative ? '（必须是完整路径）' : '（不存在或不可执行）'}。` +
        '请在本插件的「配置」中更正路径，或清空该路径以恢复自动查找，无需重启应用。',
      configured,
    ),
  };
}

/** 用户配置文件读不出来：不回退自动查找——用户可能显式指定过路径，猜一个只会更难排查。 */
export function configUnreadableStatus(configFile: string, detail: string): DocumentRenderStatus {
  return {
    available: false,
    reason: 'configured-invalid',
    message: withPath(
      (file) =>
        `用户配置文件无法读取：${file}，因此无法确定要使用哪个 LibreOffice。` +
        '请确认当前用户对该文件有读取权限，修正后无需重启应用。',
      configFile,
    ),
    detail,
  };
}

export function unsupportedVersionStatus(version: SofficeVersion): DocumentRenderStatus {
  const sameLinePrerelease =
    version.major === MINIMUM_SOFFICE_VERSION.major &&
    version.minor === MINIMUM_SOFFICE_VERSION.minor &&
    version.kind !== undefined;
  return {
    available: false,
    reason: 'unsupported-version',
    message: sameLinePrerelease
      ? `已安装的 LibreOffice（${version.text}）尚未达到 ${MINIMUM} 正式版要求，渲染文档的功能不会出现。` +
        `请从 LibreOffice 官网下载并安装 ${MINIMUM} 正式版或更高版本，安装完成后无需重启应用。`
      : `已安装的 LibreOffice（${version.text}）低于所需的 ${MINIMUM}，渲染文档的功能不会出现。` +
        `请从 LibreOffice 官网下载并安装 ${MINIMUM} 或更高版本，安装完成后无需重启应用。`,
  };
}

export function cannotRunStatus(detail: string): DocumentRenderStatus {
  return {
    available: false,
    reason: 'cannot-run',
    message:
      // 卡片上前面已有「已启用，但」，这里不再起一个「但」。
      'LibreOffice 无法在受限环境中启动，渲染文档的功能不会出现。' +
      '请在「设置 → 诊断」中查看沙箱状态。',
    detail,
  };
}

/** 探测结果里不需要起进程就能定论的几档，直接给出状态；找到了则答 `undefined`。 */
export function statusOfLocate(
  result: LocateResult,
  configFile: string,
): DocumentRenderStatus | undefined {
  switch (result.kind) {
    case 'not-found':
      return notInstalledStatus();
    case 'configured-invalid':
      return configuredInvalidStatus(result.path, result.relative === true);
    case 'config-unreadable':
      return configUnreadableStatus(configFile, result.detail);
    default:
      return undefined;
  }
}
