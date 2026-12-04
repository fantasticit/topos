/**
 * **每款引擎该怎么摆：唯一的判据表**（切片 B，design.md「状态判据（唯一一处）」）。
 *
 * 输入是落盘结论（`state + cause`）、这款引擎的登录进度与是否正在检测；输出是展示态。设置页与
 * 输入框恢复行都读这一张表，各取各的那一列（说明句与动作），不各判一次。图形只有三种且永远与
 * 状态词同时出现；可用是缺省态，不摆图形与状态词。展示态只进 `data-*`，不上屏。
 */
import { AVAILABILITY_LABELS, type Availability, type LoginProgress } from './types.js';

export type EngineDisplay =
  | 'detecting'
  | 'not-installed'
  | 'grant-missing'
  | 'signed-out'
  | 'login-waiting'
  | 'login-timeout'
  | 'login-failed'
  | 'ready'
  | 'program-changed'
  | 'check-failed'
  | 'incompatible'
  | 'auth-unknown';

export type EngineAction =
  | 'use-local-account'
  | 'reauthorize'
  | 'login'
  | 'cancel-login'
  | 'recheck'
  | 'revoke'
  | 'choose-model'
  | 'open-settings';

/** 图形：需要您操作 / 出错 / 进行中。 */
export type EngineTone = 'attention' | 'error' | 'progress';

export const ENGINE_ACTION_LABELS: Readonly<Record<EngineAction, string>> = {
  'use-local-account': '使用本机账号',
  reauthorize: '重新授权本机程序',
  login: '登录',
  'cancel-login': '取消',
  recheck: '重新检测',
  revoke: '撤销授权',
  'choose-model': '选择其他模型',
  'open-settings': '打开本机编程助手设置',
};

/** 两款引擎都待授权时节顶的那个按钮（裁决 D-B4）。 */
export const USE_ALL_LOCAL_ACCOUNTS = '全部使用本机账号';
/** 节内首句（T1）。 */
export const SECTION_LEDE = '以您在本机登录的账号执行任务，用量计入该账号。';
/** 安装说明链接（T6）。 */
export const GUIDE_LINK = '查看安装说明';

const LOGIN_COMMANDS: Readonly<Record<string, string>> = {
  codex: 'codex login',
  claude: 'claude auth login',
};

export interface EngineSubject {
  readonly name: string;
  readonly provider: string;
}

interface DisplayRow {
  readonly tone?: EngineTone;
  readonly word?: string;
  /** 设置页的说明句。 */
  readonly message?: (engine: EngineSubject) => string;
  /** 是否摆原因行（`detail`，标出处）。 */
  readonly reason?: boolean;
  /** 是否摆安装说明链接（有地址时）。 */
  readonly guide?: boolean;
  readonly actions: readonly EngineAction[];
  /** 输入框恢复行：说明句与动作；缺席即这一态不占输入框。 */
  readonly composer?: {
    readonly message: (engine: EngineSubject, check: Availability) => string;
    readonly actions: readonly EngineAction[];
  };
}

const labels = AVAILABILITY_LABELS;
const signedOut = (e: EngineSubject) =>
  `${e.name} 尚未登录。点击「登录」，在浏览器中完成登录后即可发送。`;
const loginTimeout = () => '登录超时：5 分钟内未在浏览器中完成登录。请再次点击「登录」。';
const loginFailed = (e: EngineSubject) =>
  `登录未完成。请再次点击「登录」；如仍失败，可在终端运行 ${LOGIN_COMMANDS[e.provider] ?? ''} 后点击「重新检测」。`;

export const ENGINE_VIEWS: Readonly<Record<EngineDisplay, DisplayRow>> = {
  detecting: { tone: 'progress', word: '正在检测', actions: [] },
  'not-installed': {
    tone: 'attention',
    word: labels['not-installed'],
    message: (e) => `未在这台电脑上找到 ${e.name}。安装完成后，点击「重新检测」。`,
    guide: true,
    actions: ['recheck'],
    composer: {
      message: (e) => `尚未安装 ${e.name}，请在终端安装后重新检测，或选择其他模型。`,
      actions: ['recheck', 'choose-model'],
    },
  },
  'grant-missing': {
    tone: 'attention',
    word: labels['permission-required'],
    message: (e) => `已在这台电脑上找到 ${e.name}。授权后即可使用本机账号。`,
    actions: ['use-local-account'],
    composer: {
      message: (e) => `尚未授权梅莉运行本机 ${e.name}。授权后即可使用本机账号执行任务。`,
      actions: ['use-local-account'],
    },
  },
  'signed-out': {
    tone: 'attention',
    word: labels['not-authenticated'],
    message: (e) => `${e.name} 尚未登录。点击「登录」，在浏览器中完成登录后即可使用。`,
    actions: ['login', 'recheck'],
    composer: { message: signedOut, actions: ['login', 'choose-model'] },
  },
  'login-waiting': {
    tone: 'progress',
    word: '正在等待登录',
    message: () => '已在浏览器中打开登录页面。完成登录后，此处会自动更新。',
    actions: ['cancel-login'],
    composer: {
      message: () => '已在浏览器中打开登录页面。完成登录后，此处会自动更新。',
      actions: ['cancel-login', 'choose-model'],
    },
  },
  'login-timeout': {
    tone: 'attention',
    word: labels['not-authenticated'],
    message: loginTimeout,
    actions: ['login', 'recheck'],
    composer: { message: loginTimeout, actions: ['login', 'choose-model'] },
  },
  'login-failed': {
    tone: 'error',
    word: labels['not-authenticated'],
    message: loginFailed,
    reason: true,
    actions: ['login', 'recheck'],
    composer: { message: loginFailed, actions: ['login', 'choose-model'] },
  },
  ready: { actions: ['recheck', 'revoke'] },
  'program-changed': {
    tone: 'attention',
    word: labels['permission-required'],
    message: (e) => `${e.name} 的安装位置已变化，需要重新授权后才能使用。`,
    actions: ['reauthorize'],
    composer: {
      message: (e) => `${e.name} 的安装位置已变化，需要重新授权后才能使用。`,
      actions: ['reauthorize', 'choose-model'],
    },
  },
  'check-failed': {
    tone: 'error',
    word: labels['check-failed'],
    message: (e) =>
      `检查 ${e.name} 失败。请点击「重新检测」；如仍失败，请在「设置 → 关于 → 日志位置」中查看后台服务日志。`,
    reason: true,
    actions: ['recheck'],
    composer: {
      message: (e) => `检查 ${e.name} 失败。请点击「重新检测」，或打开设置查看原因。`,
      actions: ['recheck', 'open-settings'],
    },
  },
  incompatible: {
    tone: 'error',
    word: labels.incompatible,
    message: (e) => `当前版本的 ${e.name} 缺少梅莉需要的功能。请更新后点击「重新检测」。`,
    reason: true,
    guide: true,
    actions: ['recheck'],
    composer: { message: () => labels.incompatible, actions: ['recheck', 'choose-model'] },
  },
  'auth-unknown': {
    tone: 'attention',
    word: labels['auth-unknown'],
    message: (e) =>
      `无法确认 ${e.name} 的登录状态。请点击「重新检测」；如仍无法确认，请点击「登录」重新登录。`,
    reason: true,
    actions: ['recheck', 'login'],
  },
};

/** 落盘结论在没有登录过程时的展示态。 */
function settledDisplay(check: Availability): EngineDisplay {
  switch (check.state) {
    case 'permission-required':
      return check.cause === 'program-changed' ? 'program-changed' : 'grant-missing';
    case 'not-authenticated':
      return 'signed-out';
    case 'not-installed':
    case 'check-failed':
    case 'incompatible':
    case 'auth-unknown':
    case 'ready':
      return check.state;
  }
}

/**
 * 判据本体。检测中优先；登录过程只在「尚未登录 / 认证状态未知」上叠加（别的结论下登录进度无意义）：
 * 程序已给出登录地址即「正在等待登录」，上次超时或失败分别是 ④b / ④c。没有结论交回 `undefined`。
 */
export function engineDisplayOf(
  check: Availability | undefined,
  login: LoginProgress | undefined,
  detecting: boolean,
): EngineDisplay | undefined {
  if (detecting) {
    return 'detecting';
  }
  if (check === undefined) {
    return undefined;
  }
  const display = settledDisplay(check);
  if (display !== 'signed-out' && display !== 'auth-unknown') {
    return display;
  }
  switch (login?.phase) {
    case 'waiting':
      return 'login-waiting';
    case 'timed-out':
      return 'login-timeout';
    case 'failed':
      return 'login-failed';
    default:
      return display;
  }
}

/** 原因行：程序原文标「{name} 返回：」，本插件自己的话标「原因：」。没有可说的交回 `undefined`。 */
export function reasonOf(
  display: EngineDisplay,
  engine: EngineSubject,
  check: Availability | undefined,
  login: LoginProgress | undefined,
): { readonly source: string; readonly text: string } | undefined {
  if (ENGINE_VIEWS[display].reason !== true) {
    return undefined;
  }
  if (display === 'login-failed') {
    return login?.detail === undefined
      ? undefined
      : { source: `${engine.name} 返回：`, text: login.detail };
  }
  if (check?.detail === undefined || check.detail === '') {
    return undefined;
  }
  return {
    source: check.detailSource === 'program' ? `${engine.name} 返回：` : '原因：',
    text: check.detail,
  };
}

/** 可用态的副行（T4）。 */
export function readyLineOf(version: string | undefined): string {
  return version === undefined ? '使用本机账号' : `使用本机账号 · ${version}`;
}
