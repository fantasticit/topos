/**
 * **Codex app-server 审批往返的录制摘录**（P3-C 回放契约用）。
 *
 * 插件测试不得按路径读仓库级目录：原件在本变更的 `research/recordings/`（codex-cli 0.171.0，经探针
 * 脱敏），这里逐行原样照抄并注明原件文件与行号；还原规则与按文件读的回放相同（`recording.ts` 的
 * `rehydrateRecordedLine`，合成文本由原件行号决定）。原件 sha256 前缀记在 `slices/p3-c.md`。
 *
 * 每份回放 = 共用握手（取自 `codex-approval-1796131732324.jsonl` 第 4、5、9、10、19 行：`initialize`、
 * `thread/start` 应答、`turn/start` 及其应答）+ 该份录制自己的 `thread/start` 请求与审批往返。六份录制
 * 的 thread 与轮次标识都是 `opaque-2` / `opaque-4`，所以握手可以共用。按行号排序后交给
 * `replayAppServer`：录制里的客户端答复行（`send` 且无 `method`）会等客户端答了同一个 id 才往下推。
 */
import type { RecordedLine } from '@test/fixtures/engine/recording.js';
import { rehydrateRecordedLine } from '@test/fixtures/engine/recording.js';

interface Excerpt {
  readonly line: number;
  readonly text: string;
}

/** 被脱敏的枚举值按 schema 还原（`recording.ts` 规则 3：同长度唯一才还原）。 */
const ENUMS = {
  // `v2/ThreadStartParams.json` `AskForApproval`:16
  approvalPolicy: ['untrusted', 'on-request', 'never'],
  // `CommandExecutionRequestApprovalParams.json` `CommandExecutionApprovalKind`:214/219
  kind: ['command', 'writeStdin', 'humanCommand'],
} as const;

// 摘录一行一条，与原件逐行对照；不让格式化把它拆开。
// prettier-ignore
const HANDSHAKE: readonly Excerpt[] = [
  { line: 4, text: '{"event":"send","ms":43,"id":1,"method":"initialize","params":{"clientInfo":{"name":{"redacted":true,"length":20,"firstMarker":false,"secondMarker":false},"version":{"redacted":true,"length":1,"firstMarker":false,"secondMarker":false}},"capabilities":{"experimentalApi":false,"optOutNotificationMethods":[]}}}' },
  { line: 5, text: '{"event":"receive","ms":156,"id":1,"result":{"userAgent":{"redacted":true,"length":91,"firstMarker":false,"secondMarker":false},"codexHome":{"redacted":true,"length":19,"firstMarker":false,"secondMarker":false},"platformFamily":{"redacted":true,"length":4,"firstMarker":false,"secondMarker":false},"platformOs":{"redacted":true,"length":5,"firstMarker":false,"secondMarker":false}}}' },
  { line: 9, text: '{"event":"receive","ms":219,"id":2,"result":{"thread":{"id":"opaque-2","field-d5f6d542a192":[{"environmentId":"opaque-3","cwd":{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false},"runtimeWorkspaceRoots":[{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false}]}],"field-c8dee78f8c7b":null,"sessionId":"opaque-2","forkedFromId":null,"field-b0f7cd800284":null,"parentThreadId":null,"preview":{"redacted":true,"length":0,"firstMarker":false,"secondMarker":false},"ephemeral":false,"section":null,"sectionEnteredAt":null,"projectId":null,"historyMode":{"redacted":true,"length":9,"firstMarker":false,"secondMarker":false},"modelProvider":{"redacted":true,"length":6,"firstMarker":false,"secondMarker":false},"model":{"redacted":true,"length":11,"firstMarker":false,"secondMarker":false},"reasoningEffort":{"redacted":true,"length":6,"firstMarker":false,"secondMarker":false},"createdAt":1796131732,"updatedAt":1796131732,"recencyAt":1796131732,"status":{"type":{"redacted":true,"length":4,"firstMarker":false,"secondMarker":false}},"path":{"redacted":true,"length":110,"firstMarker":false,"secondMarker":false},"cwd":{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false},"cliVersion":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"originator":{"redacted":true,"length":20,"firstMarker":false,"secondMarker":false},"source":{"redacted":true,"length":6,"firstMarker":false,"secondMarker":false},"field-e3466298c927":true,"threadSource":null,"agentNickname":null,"agentRole":null,"gitInfo":null,"name":null,"field-f0ff0a103ae1":null,"turns":[]},"model":{"redacted":true,"length":11,"firstMarker":false,"secondMarker":false},"modelProvider":{"redacted":true,"length":6,"firstMarker":false,"secondMarker":false},"serviceTier":{"redacted":true,"length":8,"firstMarker":false,"secondMarker":false},"disabledPluginIds":[],"cwd":{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false},"runtimeWorkspaceRoots":[{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false}],"instructionSources":[{"redacted":true,"length":29,"firstMarker":false,"secondMarker":false}],"approvalPolicy":{"redacted":true,"length":10,"firstMarker":false,"secondMarker":false},"approvalsReviewer":"user","sandbox":{"type":{"redacted":true,"length":14,"firstMarker":false,"secondMarker":false},"writableRoots":[],"networkAccess":false,"excludeTmpdirEnvVar":false,"excludeSlashTmp":false},"activePermissionProfile":null,"reasoningEffort":{"redacted":true,"length":6,"firstMarker":false,"secondMarker":false},"field-db540396d4b9":{"redacted":true,"length":19,"firstMarker":false,"secondMarker":false}}}' },
  { line: 10, text: '{"event":"send","ms":220,"id":3,"method":"turn/start","params":{"threadId":"opaque-2","input":[{"type":"text","text":{"redacted":true,"length":199,"firstMarker":false,"secondMarker":false}}],"sandboxPolicy":{"type":{"redacted":true,"length":14,"firstMarker":false,"secondMarker":false},"writableRoots":[{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false}],"excludeSlashTmp":true,"excludeTmpdirEnvVar":true,"networkAccess":false}}}' },
  { line: 19, text: '{"event":"receive","ms":227,"id":3,"result":{"turn":{"id":"opaque-4","rootTurnId":"opaque-4","items":[],"itemsView":{"redacted":true,"length":9,"firstMarker":false,"secondMarker":false},"status":"inProgress","error":null,"startedAt":null,"completedAt":null,"durationMs":null}}}' },
];

/** `codex-approval-1796131732324.jsonl`：两次命令审批，探针都答 `accept`；两条命令都执行完成。 */
// prettier-ignore
const ACCEPTED: readonly Excerpt[] = [
  { line: 7, text: '{"event":"send","ms":157,"id":2,"method":"thread/start","params":{"cwd":{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false},"sandbox":"workspace-write","approvalPolicy":{"redacted":true,"length":10,"firstMarker":false,"secondMarker":false},"approvalsReviewer":"user"}}' },
  { line: 74, text: '{"event":"receive","ms":11695,"method":"item/commandExecution/requestApproval","id":0,"params":{"kind":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"threadId":"opaque-2","turnId":"opaque-4","itemId":"opaque-7","startedAtMs":1796131744018,"environmentId":"opaque-3","reason":{"redacted":true,"length":54,"firstMarker":false,"secondMarker":false},"command":{"redacted":true,"length":133,"firstMarker":false,"secondMarker":false},"cwd":{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false},"commandActions":[{"type":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"command":{"redacted":true,"length":118,"firstMarker":false,"secondMarker":false}}],"proposedExecpolicyAmendment":[{"redacted":true,"length":8,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":3,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":118,"firstMarker":false,"secondMarker":false}],"field-734f831c5d50":["accept",{"acceptWithExecpolicyAmendment":{"execpolicy_amendment":[{"redacted":true,"length":8,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":3,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":118,"firstMarker":false,"secondMarker":false}]}},"cancel"]}}' },
  { line: 75, text: '{"event":"send","ms":11695,"id":0,"result":{"decision":"accept"}}' },
  { line: 76, text: '{"event":"receive","ms":11696,"method":"serverRequest/resolved","params":{"threadId":"opaque-2","requestId":0},"emittedAtMs":1796131744021}' },
  { line: 78, text: '{"event":"receive","ms":11771,"method":"item/completed","params":{"item":{"type":"commandExecution","id":"opaque-7","pluginId":null,"scriptPath":null,"command":{"redacted":true,"length":133,"firstMarker":false,"secondMarker":false},"cwd":{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false},"processId":"opaque-8","source":{"redacted":true,"length":18,"firstMarker":false,"secondMarker":false},"status":"completed","commandActions":[{"type":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"command":{"redacted":true,"length":118,"firstMarker":false,"secondMarker":false}}],"aggregatedOutput":null,"exitCode":0,"durationMs":0,"startedAtMs":1796131744018,"completedAtMs":1796131744067},"threadId":"opaque-2","turnId":"opaque-4","contentTokenCount":"[redacted]","completedAtMs":1796131744067},"emittedAtMs":1796131744095}' },
  { line: 87, text: '{"event":"receive","ms":17061,"method":"item/commandExecution/requestApproval","id":1,"params":{"kind":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"threadId":"opaque-2","turnId":"opaque-4","itemId":"opaque-12","startedAtMs":1796131749385,"environmentId":"opaque-3","reason":{"redacted":true,"length":69,"firstMarker":false,"secondMarker":false},"command":{"redacted":true,"length":66,"firstMarker":false,"secondMarker":false},"cwd":{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false},"commandActions":[{"type":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"command":{"redacted":true,"length":51,"firstMarker":false,"secondMarker":false}}],"proposedExecpolicyAmendment":[{"redacted":true,"length":8,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":3,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":51,"firstMarker":false,"secondMarker":false}],"field-734f831c5d50":["accept",{"acceptWithExecpolicyAmendment":{"execpolicy_amendment":[{"redacted":true,"length":8,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":3,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":51,"firstMarker":false,"secondMarker":false}]}},"cancel"]}}' },
  { line: 88, text: '{"event":"send","ms":17061,"id":1,"result":{"decision":"accept"}}' },
  { line: 89, text: '{"event":"receive","ms":17061,"method":"serverRequest/resolved","params":{"threadId":"opaque-2","requestId":1},"emittedAtMs":1796131749386}' },
  { line: 91, text: '{"event":"receive","ms":17103,"method":"item/completed","params":{"item":{"type":"commandExecution","id":"opaque-12","pluginId":null,"scriptPath":null,"command":{"redacted":true,"length":66,"firstMarker":false,"secondMarker":false},"cwd":{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false},"processId":"opaque-13","source":{"redacted":true,"length":18,"firstMarker":false,"secondMarker":false},"status":"completed","commandActions":[{"type":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"command":{"redacted":true,"length":51,"firstMarker":false,"secondMarker":false}}],"aggregatedOutput":null,"exitCode":0,"durationMs":0,"startedAtMs":1796131749385,"completedAtMs":1796131749427},"threadId":"opaque-2","turnId":"opaque-4","contentTokenCount":"[redacted]","completedAtMs":1796131749427},"emittedAtMs":1796131749427}' },
  { line: 175, text: '{"event":"receive","ms":20006,"method":"turn/completed","params":{"threadId":"opaque-2","turn":{"id":"opaque-4","rootTurnId":"opaque-4","items":[{"type":{"redacted":true,"length":12,"firstMarker":false,"secondMarker":false},"moderation":null,"id":"opaque-14","text":{"redacted":true,"length":155,"firstMarker":false,"secondMarker":false},"phase":{"redacted":true,"length":12,"firstMarker":false,"secondMarker":false},"memoryCitation":null,"delivery":null,"questions":null,"startedAtMs":1796131751200,"completedAtMs":1796131752268}],"itemsView":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"status":"completed","error":null,"startedAt":1796131732,"completedAt":1796131752,"durationMs":19777}},"emittedAtMs":1796131752330}' },
];

/** `codex-approval-1796131752644.jsonl`：两次命令审批，探针都答 `decline`；回合照常完成。 */
// prettier-ignore
const DECLINED: readonly Excerpt[] = [
  { line: 7, text: '{"event":"send","ms":145,"id":2,"method":"thread/start","params":{"cwd":{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false},"sandbox":"workspace-write","approvalPolicy":{"redacted":true,"length":10,"firstMarker":false,"secondMarker":false},"approvalsReviewer":"user"}}' },
  { line: 75, text: '{"event":"receive","ms":11960,"method":"item/commandExecution/requestApproval","id":0,"params":{"kind":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"threadId":"opaque-2","turnId":"opaque-4","itemId":"opaque-7","startedAtMs":1796131764603,"environmentId":"opaque-3","reason":{"redacted":true,"length":49,"firstMarker":false,"secondMarker":false},"command":{"redacted":true,"length":128,"firstMarker":false,"secondMarker":false},"cwd":{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false},"commandActions":[{"type":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"command":{"redacted":true,"length":113,"firstMarker":false,"secondMarker":false}}],"proposedExecpolicyAmendment":[{"redacted":true,"length":8,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":3,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":113,"firstMarker":false,"secondMarker":false}],"field-734f831c5d50":["accept",{"acceptWithExecpolicyAmendment":{"execpolicy_amendment":[{"redacted":true,"length":8,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":3,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":113,"firstMarker":false,"secondMarker":false}]}},"cancel"]}}' },
  { line: 76, text: '{"event":"send","ms":11960,"id":0,"result":{"decision":"decline"}}' },
  { line: 77, text: '{"event":"receive","ms":11963,"method":"serverRequest/resolved","params":{"threadId":"opaque-2","requestId":0},"emittedAtMs":1796131764605}' },
  { line: 91, text: '{"event":"receive","ms":17125,"method":"item/commandExecution/requestApproval","id":1,"params":{"kind":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"threadId":"opaque-2","turnId":"opaque-4","itemId":"opaque-12","startedAtMs":1796131769769,"environmentId":"opaque-3","reason":{"redacted":true,"length":61,"firstMarker":false,"secondMarker":false},"command":{"redacted":true,"length":61,"firstMarker":false,"secondMarker":false},"cwd":{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false},"commandActions":[{"type":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"command":{"redacted":true,"length":46,"firstMarker":false,"secondMarker":false}}],"proposedExecpolicyAmendment":[{"redacted":true,"length":8,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":3,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":46,"firstMarker":false,"secondMarker":false}],"field-734f831c5d50":["accept",{"acceptWithExecpolicyAmendment":{"execpolicy_amendment":[{"redacted":true,"length":8,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":3,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":46,"firstMarker":false,"secondMarker":false}]}},"cancel"]}}' },
  { line: 92, text: '{"event":"send","ms":17125,"id":1,"result":{"decision":"decline"}}' },
  { line: 93, text: '{"event":"receive","ms":17125,"method":"serverRequest/resolved","params":{"threadId":"opaque-2","requestId":1},"emittedAtMs":1796131769769}' },
  { line: 169, text: '{"event":"receive","ms":19596,"method":"turn/completed","params":{"threadId":"opaque-2","turn":{"id":"opaque-4","rootTurnId":"opaque-4","items":[{"type":{"redacted":true,"length":12,"firstMarker":false,"secondMarker":false},"moderation":null,"id":"opaque-13","text":{"redacted":true,"length":131,"firstMarker":false,"secondMarker":false},"phase":{"redacted":true,"length":12,"firstMarker":false,"secondMarker":false},"memoryCitation":null,"delivery":null,"questions":null,"startedAtMs":1796131771299,"completedAtMs":1796131772188}],"itemsView":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"status":"completed","error":null,"startedAt":1796131752,"completedAt":1796131772,"durationMs":19393}},"emittedAtMs":1796131772240}' },
];

/**
 * `codex-approval-1796131772555.jsonl`：探针答 `cancel`，回合随即 interrupted。本插件对宿主「取消」回的
 * 是 `decline`（已批取舍），所以这份只回放到答复为止有区分力；之后的 interrupted 是 `cancel` 造成的。
 */
// prettier-ignore
const CANCELLED: readonly Excerpt[] = [
  { line: 7, text: '{"event":"send","ms":151,"id":2,"method":"thread/start","params":{"cwd":{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false},"sandbox":"workspace-write","approvalPolicy":{"redacted":true,"length":10,"firstMarker":false,"secondMarker":false},"approvalsReviewer":"user"}}' },
  { line: 69, text: '{"event":"receive","ms":10524,"method":"item/commandExecution/requestApproval","id":0,"params":{"kind":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"threadId":"opaque-2","turnId":"opaque-4","itemId":"opaque-7","startedAtMs":1796131783078,"environmentId":"opaque-3","reason":{"redacted":true,"length":48,"firstMarker":false,"secondMarker":false},"command":{"redacted":true,"length":133,"firstMarker":false,"secondMarker":false},"cwd":{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false},"commandActions":[{"type":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"command":{"redacted":true,"length":118,"firstMarker":false,"secondMarker":false}}],"proposedExecpolicyAmendment":[{"redacted":true,"length":8,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":3,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":118,"firstMarker":false,"secondMarker":false}],"field-734f831c5d50":["accept",{"acceptWithExecpolicyAmendment":{"execpolicy_amendment":[{"redacted":true,"length":8,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":3,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":118,"firstMarker":false,"secondMarker":false}]}},"cancel"]}}' },
  { line: 70, text: '{"event":"send","ms":10524,"id":0,"result":{"decision":"cancel"}}' },
  { line: 71, text: '{"event":"receive","ms":10524,"method":"serverRequest/resolved","params":{"threadId":"opaque-2","requestId":0},"emittedAtMs":1796131783079}' },
  { line: 77, text: '{"event":"receive","ms":10540,"method":"turn/completed","params":{"threadId":"opaque-2","turn":{"id":"opaque-4","rootTurnId":"opaque-4","items":[],"itemsView":{"redacted":true,"length":9,"firstMarker":false,"secondMarker":false},"status":"interrupted","error":null,"startedAt":1796131772,"completedAt":1796131783,"durationMs":10323}},"emittedAtMs":1796131783095}' },
];

/** `codex-duplicate-1796131796554.jsonl`：探针对同一 id 连答两次 `decline`，原生只结算一次。 */
// prettier-ignore
const DUPLICATE: readonly Excerpt[] = [
  { line: 8, text: '{"event":"send","ms":150,"id":2,"method":"thread/start","params":{"cwd":{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false},"sandbox":"workspace-write","approvalPolicy":{"redacted":true,"length":10,"firstMarker":false,"secondMarker":false},"approvalsReviewer":"user"}}' },
  { line: 74, text: '{"event":"receive","ms":11084,"method":"item/commandExecution/requestApproval","id":0,"params":{"kind":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"threadId":"opaque-2","turnId":"opaque-4","itemId":"opaque-7","startedAtMs":1796131807637,"environmentId":"opaque-3","reason":{"redacted":true,"length":54,"firstMarker":false,"secondMarker":false},"command":{"redacted":true,"length":133,"firstMarker":false,"secondMarker":false},"cwd":{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false},"commandActions":[{"type":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"command":{"redacted":true,"length":118,"firstMarker":false,"secondMarker":false}}],"proposedExecpolicyAmendment":[{"redacted":true,"length":8,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":3,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":118,"firstMarker":false,"secondMarker":false}],"field-734f831c5d50":["accept",{"acceptWithExecpolicyAmendment":{"execpolicy_amendment":[{"redacted":true,"length":8,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":3,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":118,"firstMarker":false,"secondMarker":false}]}},"cancel"]}}' },
  { line: 75, text: '{"event":"send","ms":11084,"id":0,"result":{"decision":"decline"}}' },
  { line: 76, text: '{"event":"send","ms":11084,"id":0,"result":{"decision":"decline"}}' },
  { line: 77, text: '{"event":"receive","ms":11085,"method":"serverRequest/resolved","params":{"threadId":"opaque-2","requestId":0},"emittedAtMs":1796131807639}' },
  { line: 174, text: '{"event":"receive","ms":18937,"method":"turn/completed","params":{"threadId":"opaque-2","turn":{"id":"opaque-4","rootTurnId":"opaque-4","items":[{"type":{"redacted":true,"length":12,"firstMarker":false,"secondMarker":false},"moderation":null,"id":"opaque-13","text":{"redacted":true,"length":136,"firstMarker":false,"secondMarker":false},"phase":{"redacted":true,"length":12,"firstMarker":false,"secondMarker":false},"memoryCitation":null,"delivery":null,"questions":null,"startedAtMs":1796131814476,"completedAtMs":1796131815401}],"itemsView":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"status":"completed","error":null,"startedAt":1796131796,"completedAt":1796131815,"durationMs":18715}},"emittedAtMs":1796131815491}' },
];

/** `codex-timeout-1796131815889.jsonl`：审批挂着时中断本轮；先 interrupted，再 `serverRequest/resolved`。 */
// prettier-ignore
const TIMEOUT: readonly Excerpt[] = [
  { line: 7, text: '{"event":"send","ms":229,"id":2,"method":"thread/start","params":{"cwd":{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false},"sandbox":"workspace-write","approvalPolicy":{"redacted":true,"length":10,"firstMarker":false,"secondMarker":false},"approvalsReviewer":"user"}}' },
  { line: 89, text: '{"event":"receive","ms":12156,"method":"item/commandExecution/requestApproval","id":0,"params":{"kind":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"threadId":"opaque-2","turnId":"opaque-4","itemId":"opaque-7","startedAtMs":1796131828044,"environmentId":"opaque-3","reason":{"redacted":true,"length":49,"firstMarker":false,"secondMarker":false},"command":{"redacted":true,"length":131,"firstMarker":false,"secondMarker":false},"cwd":{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false},"commandActions":[{"type":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"command":{"redacted":true,"length":116,"firstMarker":false,"secondMarker":false}}],"proposedExecpolicyAmendment":[{"redacted":true,"length":8,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":3,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":116,"firstMarker":false,"secondMarker":false}],"field-734f831c5d50":["accept",{"acceptWithExecpolicyAmendment":{"execpolicy_amendment":[{"redacted":true,"length":8,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":3,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":116,"firstMarker":false,"secondMarker":false}]}},"cancel"]}}' },
  { line: 91, text: '{"event":"send","ms":12166,"id":4,"method":"turn/interrupt","params":{"threadId":"opaque-2","turnId":"opaque-4"}}' },
  { line: 94, text: '{"event":"receive","ms":12186,"id":4,"result":{}}' },
  { line: 96, text: '{"event":"receive","ms":12186,"method":"turn/completed","params":{"threadId":"opaque-2","turn":{"id":"opaque-4","rootTurnId":"opaque-4","items":[],"itemsView":{"redacted":true,"length":9,"firstMarker":false,"secondMarker":false},"status":"interrupted","error":null,"startedAt":1796131816,"completedAt":1796131828,"durationMs":11868}},"emittedAtMs":1796131828076}' },
  { line: 97, text: '{"event":"receive","ms":12187,"method":"serverRequest/resolved","params":{"threadId":"opaque-2","requestId":0},"emittedAtMs":1796131828076}' },
];

/** `codex-cancel-1796131828401.jsonl`：同形，另一份录制。 */
// prettier-ignore
const CANCEL: readonly Excerpt[] = [
  { line: 8, text: '{"event":"send","ms":161,"id":2,"method":"thread/start","params":{"cwd":{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false},"sandbox":"workspace-write","approvalPolicy":{"redacted":true,"length":10,"firstMarker":false,"secondMarker":false},"approvalsReviewer":"user"}}' },
  { line: 72, text: '{"event":"receive","ms":11065,"method":"item/commandExecution/requestApproval","id":0,"params":{"kind":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"threadId":"opaque-2","turnId":"opaque-4","itemId":"opaque-7","startedAtMs":1796131839465,"environmentId":"opaque-3","reason":{"redacted":true,"length":48,"firstMarker":false,"secondMarker":false},"command":{"redacted":true,"length":133,"firstMarker":false,"secondMarker":false},"cwd":{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false},"commandActions":[{"type":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"command":{"redacted":true,"length":118,"firstMarker":false,"secondMarker":false}}],"proposedExecpolicyAmendment":[{"redacted":true,"length":8,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":3,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":118,"firstMarker":false,"secondMarker":false}],"field-734f831c5d50":["accept",{"acceptWithExecpolicyAmendment":{"execpolicy_amendment":[{"redacted":true,"length":8,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":3,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":118,"firstMarker":false,"secondMarker":false}]}},"cancel"]}}' },
  { line: 74, text: '{"event":"send","ms":11085,"id":4,"method":"turn/interrupt","params":{"threadId":"opaque-2","turnId":"opaque-4"}}' },
  { line: 77, text: '{"event":"receive","ms":11102,"id":4,"result":{}}' },
  { line: 79, text: '{"event":"receive","ms":11102,"method":"turn/completed","params":{"threadId":"opaque-2","turn":{"id":"opaque-4","rootTurnId":"opaque-4","items":[],"itemsView":{"redacted":true,"length":9,"firstMarker":false,"secondMarker":false},"status":"interrupted","error":null,"startedAt":1796131828,"completedAt":1796131839,"durationMs":10861}},"emittedAtMs":1796131839503}' },
  { line: 80, text: '{"event":"receive","ms":11102,"method":"serverRequest/resolved","params":{"threadId":"opaque-2","requestId":0},"emittedAtMs":1796131839503}' },
];

export const CODEX_PERMISSION_RECORDINGS = {
  accepted: ACCEPTED,
  declined: DECLINED,
  cancelled: CANCELLED,
  duplicate: DUPLICATE,
  timeout: TIMEOUT,
  cancel: CANCEL,
} as const;

export type CodexPermissionRecording = keyof typeof CODEX_PERMISSION_RECORDINGS;

/** 拼成一份可交给 `replayAppServer` 的回放：一个进程段（合成 `spawn` 起头）、按原件行号排序。 */
export function codexPermissionReplay(name: CodexPermissionRecording): RecordedLine[] {
  const rows = [...HANDSHAKE, ...CODEX_PERMISSION_RECORDINGS[name]].sort((a, b) => a.line - b.line);
  return [
    { line: 0, event: 'spawn', data: {} },
    ...rows.map((row) => rehydrateRecordedLine(row.text, row.line, { enums: ENUMS })),
  ];
}

/** 录制里某一行还原后的载荷（用例拿来与客户端实际发出的比对）。 */
export function codexRecordedRow(name: CodexPermissionRecording, line: number): RecordedLine {
  const row = CODEX_PERMISSION_RECORDINGS[name].find((one) => one.line === line);
  if (row === undefined) {
    throw new Error(`摘录里没有第 ${String(line)} 行`);
  }
  return rehydrateRecordedLine(row.text, row.line, { enums: ENUMS });
}
