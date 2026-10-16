/**
 * 渲染能力的状态与它对用户说的那句话（design §六）。
 *
 * 这些句子出现在「插件」页卡片「已启用，但……」那一行（宿主把它填进 `needsConfig`），
 * 以及 Office 预览不可用时的原因里。按 `rules/user-facing-copy.md`：说清发生了什么、
 * 下一步做什么，并写明无需重启。**它们不进模型**：不可用时工具根本不装。
 */
import type { LocateResult } from './locate.js';
import { MINIMUM_SOFFICE_VERSION, type SofficeVersion } from './version.js';

export type DocumentRenderUnavailableReason =
  'not-installed' | 'configured-invalid' | 'unsupported-version' | 'cannot-run';

export type DocumentRenderStatus =
  | { readonly available: true; readonly version: string; readonly executable: string }
  | {
      readonly available: false;
      readonly reason: DocumentRenderUnavailableReason;
      /** 面向用户的一句话（卡片、预览降级）。 */
      readonly message: string;
      /** 排障细节（底层错误原文）；不进用户可见的句子。 */
      readonly detail?: string | undefined;
    };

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

/**
 * 配置的路径不可用。在「配置」二级页（S-DR-02）落地之前，下一步只能是去改配置文件，
 * 所以这句话要说出**确切的文件位置与那一项的名字**，否则用户无处下手。
 */
export function configuredInvalidStatus(
  configured: string,
  configFile: string,
  relative = false,
): DocumentRenderStatus {
  return {
    available: false,
    reason: 'configured-invalid',
    message:
      `配置的 LibreOffice 路径不可用：${configured}` +
      `${relative ? '（必须是绝对路径）' : '（不存在或不可执行）'}。` +
      `请在 ${configFile} 中更正 extensions › topos.document-render › sofficePath，` +
      '或删除该项以恢复自动查找，保存后无需重启应用。',
  };
}

/** 用户配置文件读不出来：不回退自动查找——用户可能显式指定过路径，猜一个只会更难排查。 */
export function configUnreadableStatus(configFile: string, detail: string): DocumentRenderStatus {
  return {
    available: false,
    reason: 'configured-invalid',
    message:
      `用户配置文件无法读取：${configFile}，因此无法确定要使用哪个 LibreOffice。` +
      '请确认当前用户对该文件有读取权限，修正后无需重启应用。',
    detail,
  };
}

export function unsupportedVersionStatus(version: SofficeVersion): DocumentRenderStatus {
  return {
    available: false,
    reason: 'unsupported-version',
    message:
      `已安装的 LibreOffice（${version.text}）低于所需的 ${MINIMUM}，渲染文档的功能不会出现。` +
      `请从 LibreOffice 官网下载并安装 ${MINIMUM} 或更高版本，安装完成后无需重启应用。`,
  };
}

export function cannotRunStatus(detail: string): DocumentRenderStatus {
  return {
    available: false,
    reason: 'cannot-run',
    message:
      '已找到 LibreOffice，但无法在受限环境中启动，渲染文档的功能不会出现。' +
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
      return configuredInvalidStatus(result.path, configFile, result.relative === true);
    case 'config-unreadable':
      return configUnreadableStatus(configFile, result.detail);
    default:
      return undefined;
  }
}
