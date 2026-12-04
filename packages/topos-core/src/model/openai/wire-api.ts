/**
 * 线上形状的选择：chat completions 还是 Responses。
 *
 * **只按已经给出的端点地址选，不猜地址、不读环境变量**。OpenAI 官方接口上，新一代推理
 * 模型在 chat completions 里带工具时不能调整推理强度（服务端直接 400，并指向
 * `/v1/responses`），而 Topos 的会话几乎每一轮都带工具。中转网关与兼容服务未必实现
 * Responses，所以只有官方主机走它，其余维持 chat completions。
 *
 * 判据是**主机名**，不是地址字符串里有没有 `openai`：`http://127.0.0.1/openai/v1` 这类
 * 本地反代路径与官方接口毫无关系，按字符串包含判就会把它们一并切过去。
 */
export type OpenAIWireApi = 'chat-completions' | 'responses';

const OFFICIAL_HOST = 'api.openai.com';

/** Responses 线上形状产出的推理续传状态的标识（`ReasoningReplay.wire`）。 */
export const RESPONSES_REPLAY_WIRE = 'openai-responses';

export function defaultWireApiOf(baseUrl: string): OpenAIWireApi {
  let host: string;
  try {
    host = new URL(baseUrl.trim()).hostname.toLowerCase();
  } catch {
    // 地址不合法时传输层装配阶段已经拒绝（`requireConfig`），这里只求不抛。
    return 'chat-completions';
  }
  return host === OFFICIAL_HOST || host.endsWith(`.${OFFICIAL_HOST}`)
    ? 'responses'
    : 'chat-completions';
}
