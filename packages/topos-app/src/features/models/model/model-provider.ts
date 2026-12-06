/** 添加向导里一张服务商卡片背后的预设。预设清单与它们分处两个模块，类型单放以免互相引用。 */
export interface ModelProvider {
  readonly id: string;
  readonly name: string;
  /** 添加流程卡片上的第二行。 */
  readonly note?: string;
  readonly group: 'api' | 'other';
  readonly local?: boolean;
  readonly description?: string;
  readonly baseUrl: string;
  readonly docsUrl?: string;
  /**
   * 图标资产 id：缺省同 `id`；同一厂商的另一形状预设复用厂商图标；
   * `null` 表示没有许可图标资产，显示名称首字。
   */
  readonly logo?: string | null;
  /** 「获取 API 密钥」打开的控制台页；没有核实过的预设不给。 */
  readonly keyUrl?: string;
  /** 线上形状；缺省 OpenAI 兼容。 */
  readonly protocol?: 'anthropic-messages';
  /** 仅 Messages 形状：凭证放哪个请求头，缺省 `x-api-key`。 */
  readonly credentialHeader?: 'authorization';
  /** 端点不提供模型目录时，用来探测的模型 id（取自厂商文档）。 */
  readonly models?: readonly string[];
  /** 本机客户端的检测结果；缺席表示尚未取回。 */
  readonly installed?: boolean;
  /** 本机客户端是否已登录；缺席表示无法从文件与环境判断。 */
  readonly signedIn?: boolean;
}
