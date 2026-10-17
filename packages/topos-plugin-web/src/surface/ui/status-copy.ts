/**
 * 两行状态的文字（S-WEB-06 逐档）。判据不在这里——control 已经答了枚举，这里只按枚举查表，穷举每一档。
 *
 * 缺省档（直连、DeepSeek 缺省端点可用）是一句说明、不摆标记；其余可用档同样不摆标记；不可用、仅 PAC、
 * 代理地址无效这几档带标记（图形 + 标题文字），不只靠颜色。
 */
import type {
  NetworkStatusView,
  ProxyOrigin,
  SearchStatusKind,
  SearchStatusView,
} from '../../settings-contract.js';

/** 一段状态文字：`code` 部分以等宽字体显示（地址、主机名）。 */
export interface StatusPart {
  readonly text: string;
  readonly code?: boolean | undefined;
}

export type StatusCopy =
  | { readonly tone: 'plain'; readonly parts: readonly StatusPart[]; readonly origin?: string }
  | {
      readonly tone: 'warn';
      readonly what: string;
      readonly why: string;
      /** 只有「服务商无法识别」一档带按钮。 */
      readonly resetProvider?: boolean | undefined;
    };

const UNAVAILABLE = '网页搜索当前不可用';

function quoted(name: string | undefined, fallback: string): string {
  return name === undefined ? fallback : `「${name}」`;
}

function readyCopy(view: SearchStatusView, override: boolean): StatusCopy {
  return {
    tone: 'plain',
    parts: [
      { text: '搜索请求发往 ' },
      { text: view.endpointHost ?? '', code: true },
      { text: override ? '（您填写的端点）' : '' },
      {
        text: `，使用${quoted(view.channelName, '所选')}渠道的密钥并按该渠道计费。`,
      },
    ],
  };
}

type WarnFor = (view: SearchStatusView) => string;

const SEARCH_WARN: Readonly<
  Record<Exclude<SearchStatusKind, `ready-${string}` | 'provider-unknown'>, WarnFor>
> = {
  unbound: () =>
    '尚未在上方为网页搜索指定模型档案。指定 DeepSeek 渠道的档案并保存后，下一轮对话起可用；对话中仍可抓取指定网页。',
  'credential-missing': (view) =>
    `为网页搜索指定的${quoted(view.profileName, '模型档案')}所在渠道设置为无需认证、没有密钥，网页搜索无法发出请求。请在「设置 → 模型」中编辑该渠道，将「认证方式」改为「Bearer API Key」并填写 API Key，或在上方改选其他模型档案。`,
  'endpoint-invalid-deepseek': () =>
    '已保存的搜索端点不是 https 地址，因此没有改用默认端点。请在下方改为 https 地址，或清空以使用默认端点。',
  'endpoint-invalid-other': () =>
    '已保存的搜索端点不是 https 地址。请在下方改为 https 地址；该渠道没有默认端点，清空后网页搜索仍不可用。',
  'channel-unsupported': (view) =>
    `为网页搜索指定的${quoted(view.profileName, '模型档案')}属于${quoted(view.channelName, '其他')}渠道，目前只支持 DeepSeek 渠道。请在上方改选 DeepSeek 渠道的模型档案；若该渠道的网关提供了兼容的搜索端点，也可以在下方填写并确认。`,
  'confirm-required': (view) =>
    `已填写搜索端点，但尚未确认允许将${quoted(view.channelName, '所选')}渠道的密钥发送到该端点。勾选下方确认并保存后，下一轮对话起可用。`,
};

export function searchStatusCopy(view: SearchStatusView): StatusCopy {
  switch (view.kind) {
    case 'ready-default':
      return readyCopy(view, false);
    case 'ready-override':
    case 'ready-other-channel':
      return readyCopy(view, true);
    case 'provider-unknown':
      return {
        tone: 'warn',
        what: UNAVAILABLE,
        why: '配置文件中指定的搜索服务不受支持，网页搜索没有启用。恢复默认后将使用 DeepSeek 搜索。',
        resetProvider: true,
      };
    default:
      return { tone: 'warn', what: UNAVAILABLE, why: SEARCH_WARN[view.kind](view) };
  }
}

const ORIGIN_LABEL: Readonly<Record<ProxyOrigin, string>> = {
  config: '此处填写的代理地址',
  env: '应用启动时的代理环境变量',
  system: '系统代理设置',
};

function invalidWhy(view: NetworkStatusView): string {
  const origin = view.origin ?? 'config';
  const head = `来自${ORIGIN_LABEL[origin]}的地址 ${view.proxy ?? ''} 不是 http 或 https 地址，抓取网页与网页搜索将失败。`;
  return origin === 'config'
    ? `${head}请在下方改为 http 或 https 代理地址。`
    : `${head}请在下方填写 http 或 https 代理地址，它将优先于${ORIGIN_LABEL[origin]}。`;
}

export function networkStatusCopy(view: NetworkStatusView): StatusCopy {
  switch (view.kind) {
    case 'direct':
      return { tone: 'plain', parts: [{ text: '当前直接连接，未检测到代理设置。' }] };
    case 'pac-only':
      return {
        tone: 'warn',
        what: '检测到自动代理配置脚本（PAC），暂不支持',
        why: '系统代理设置只提供了自动代理配置脚本，抓取网页与网页搜索将直接连接，外部网页可能无法访问。请在下方填写代理地址（可在代理软件中查看，例如 http://127.0.0.1:7890）。',
      };
    case 'invalid':
      return { tone: 'warn', what: '代理地址无法使用', why: invalidWhy(view) };
    default:
      return {
        tone: 'plain',
        parts: [{ text: '当前经代理 ' }, { text: view.proxy ?? '', code: true }, { text: ' 连接' }],
        origin: `来自${ORIGIN_LABEL[view.kind]}`,
      };
  }
}
