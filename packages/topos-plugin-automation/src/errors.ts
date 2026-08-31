/**
 * 本包自己那条错。**插件包抛不了 `HostError`**——那个类住在 `@topos/host`，而依赖
 * 方向是宿主依赖插件，反过来引一次就把两个组合根的装配倒过来了。
 *
 * 形态照 `@topos/plugin-memory` 的 `MemoryError`（`plugin-memory/src/types.ts`）：一个
 * 自带 `code` 的 `Error`，翻成宿主那条线上的错由**宿主自己**做一层
 * （`host/src/automation-rpc.ts` 的 `asHostError()`，照 `memory-rpc.ts` 的先例）。
 *
 * ## 为什么 `code` 沿用宿主从前那三个字面量
 *
 * 与 `MemoryError` 那份**刻意不同**：记忆那边的码是语义名（`invalid-input` 一类），
 * 翻译层负责把它映到宿主的码。这里三个码本身就是**线上那三个**，理由是它们**原样落进
 * JSON-RPC 的 `data.code`**，也就是宿主对 webview 的协议面：
 *
 * `AutomationError.code` → `automation-rpc.ts` 的 `asHostError()` **不改名**地搬进
 * `HostError.code` → `control.ts` 的 `failure()` 写成 `{ code: error.code }`（那是
 * `rpcFailure` 的 `data`）。**改这里的字面量就是改线上协议**，而这条线的另一端在另一个
 * 包、另一个进程里，编译器一个字都不会说。
 *
 * **今天 webview 里还没有任何一处按这三个码分岔**——`app-flows.ts` 的 `codeOf()` 是
 * 读 `data.code` 的通用形态，眼下只有会话被占用那一格在用它。这一节从前把"界面按它
 * 分岔"写成既成事实，那是假的（`topos-app` 里只有 `use-automation.ts` 的一句注释提到
 * 过这个名字）。**但结论不变，而且理由比原来那个硬**：协议面的稳定不取决于此刻有没有
 * 消费者，取决于换个版本的界面接上来时它还是不是同一个字符串。
 *
 * 于是翻译层剩下的**不是改名，是补上宿主那一侧的两格**：`rpcCode` 与 `HostError` 这个
 * 类型本身（`control.ts` 的 `failure()` 只认它）。
 *
 * `rpcCode` 那一格与上面三个字面量是**同一条理由的两半**，不要写成"界面据它分岔"
 * ——今天没有：`rpc-client.ts` 把它装进 `RpcError.code`，而 `topos-app/src` 里一处
 * 读它的都没有（会话被占用那条分岔走的是字符串 `data.code`，见 `SubmitError.tsx`）。
 * 它成立的理由是 JSON-RPC 本身：`-32602` 是"参数无效"这件事在协议上的说法，而
 * `HostError` 的缺省是 `-32000`（"服务端故障"）。不翻的话，一条本该让人回去改表单
 * 的错，在协议这一层被说成了宿主自己出了岔子——同一条错，同一句话，指向完全不同的
 * 下一步，而这个分歧对任何一个接上来的客户端都成立，不只是今天这一个界面。
 */

/**
 * 三档，**与从前 `HostError` 上那三个字面量逐字相同**。
 *
 * - `AUTOMATION_TASK_CORRUPT`——盘上那份任务文档读不回来（手工改坏、非法 JSON）。
 * - `AUTOMATION_TASK_INVALID`——调用方递进来的那份存不进去。它在宿主那侧是
 *   `-32602`（参数错），与上面那一档的下一步不同：这一条要用户改表单，那一条要
 *   用户改文件。
 * - `AUTOMATION_RUN_CORRUPT`——只追加的运行记录被外部程序改写过。
 */
export const AUTOMATION_ERROR_CODES = [
  'AUTOMATION_TASK_CORRUPT',
  'AUTOMATION_TASK_INVALID',
  'AUTOMATION_RUN_CORRUPT',
] as const;

export type AutomationErrorCode = (typeof AUTOMATION_ERROR_CODES)[number];

export class AutomationError extends Error {
  readonly code: AutomationErrorCode;

  constructor(code: AutomationErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'AutomationError';
    this.code = code;
  }
}

export function isAutomationError(value: unknown): value is AutomationError {
  return value instanceof AutomationError;
}
