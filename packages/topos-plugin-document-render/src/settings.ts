/**
 * 「文档渲染」配置页（`topos-office-render` design §十二 S-DR-02）的界面与 control 共用的契约。
 * **浏览器可用**：不 import 任何 `node:` 内置，界面包与 control 两边都引它。
 */

/** 插件页「配置」二级页：`slot: settings` + `settingsPlacement: plugin`（清单里同一份）。 */
export const DOCUMENT_RENDER_SETTINGS_SURFACE = Object.freeze({
  id: 'document-render-settings',
  capabilityId: 'document-render',
  title: '文档渲染',
  icon: 'stack-simple',
});

export const SETTINGS_READ_METHOD = 'document-render.settings.read';
export const SETTINGS_SAVE_METHOD = 'document-render.settings.save';
/** 丢掉探测缓存后重读状态（「重新检测」）。 */
export const SETTINGS_REDETECT_METHOD = 'document-render.settings.redetect';
export const DOCUMENT_RENDER_SETTINGS_METHODS = [
  SETTINGS_READ_METHOD,
  SETTINGS_SAVE_METHOD,
  SETTINGS_REDETECT_METHOD,
] as const;

/** 就绪自报（清单 `declares.readiness.status`）：平台列插件时调它。 */
export const READINESS_METHOD = 'document-render.readiness';

/** 官方下载页（The Document Foundation）。 */
export const LIBREOFFICE_DOWNLOAD_URL =
  'https://www.libreoffice.org/download/download-libreoffice/';

/** 路径哪里不对：不是完整路径，或那里没有一个可执行文件。 */
export type ExecutablePathProblem = 'not-absolute' | 'not-executable';

/** 不可用的四类（与渲染器的判据同一份，见 `@topos/document-render` 的 `status.ts`）。 */
export type RenderUnavailableReason =
  'not-installed' | 'configured-invalid' | 'unsupported-version' | 'cannot-run';

/** 配置页状态块看的那一份：可用时带版本与落点，不可用时带类别与卡片上的那句话。 */
export type RenderStatusView =
  | { readonly available: true; readonly version: string; readonly executable: string }
  | {
      readonly available: false;
      readonly reason: RenderUnavailableReason;
      readonly message: string;
    };

export interface DocumentRenderSettingsView {
  /** 用户配置里写的路径；没写（自动查找）为 `null`。 */
  readonly executablePath: string | null;
  /** 已保存的路径哪里不对；没写或没问题时缺省。 */
  readonly problem?: ExecutablePathProblem | undefined;
  /** 本插件渲染器此刻的状态；读不到（旧版答复）时缺省，界面不画状态块。 */
  readonly status?: RenderStatusView | undefined;
  /** 所需的最低版本（如 `26.2`），状态块「未安装」那一句用。 */
  readonly minimumVersion?: string | undefined;
}

export interface DocumentRenderSettingsSaveResult extends DocumentRenderSettingsView {
  /** 这次没有写入的原因；写入了则缺省。 */
  readonly rejected?: ExecutablePathProblem | undefined;
}

const REASONS: readonly RenderUnavailableReason[] = [
  'not-installed',
  'configured-invalid',
  'unsupported-version',
  'cannot-run',
];

function problemOf(value: unknown): ExecutablePathProblem | undefined {
  return value === 'not-absolute' || value === 'not-executable' ? value : undefined;
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function statusOf(value: unknown): RenderStatusView | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const version = textOf(raw.version);
  const executable = textOf(raw.executable);
  if (raw.available === true && version !== undefined && executable !== undefined) {
    return { available: true, version, executable };
  }
  const reason = REASONS.find((one) => one === raw.reason);
  const message = textOf(raw.message);
  return raw.available === false && reason !== undefined && message !== undefined
    ? { available: false, reason, message }
    : undefined;
}

/** 界面这一侧对 control 答复的解码：认不出的字段一律丢掉。 */
export function settingsResultOf(value: unknown): DocumentRenderSettingsSaveResult {
  const raw = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const problem = problemOf(raw.problem);
  const rejected = problemOf(raw.rejected);
  const status = statusOf(raw.status);
  const minimumVersion = textOf(raw.minimumVersion);
  return {
    executablePath: textOf(raw.executablePath) ?? null,
    ...(problem === undefined ? {} : { problem }),
    ...(rejected === undefined ? {} : { rejected }),
    ...(status === undefined ? {} : { status }),
    ...(minimumVersion === undefined ? {} : { minimumVersion }),
  };
}
