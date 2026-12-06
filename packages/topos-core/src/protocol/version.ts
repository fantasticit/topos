/**
 * 版本协商。
 *
 * 版本拆成主、次两级，两者的语义完全不同：
 *   - **主版本是兼容单元**。不同即拒绝，且**绝不解析其载荷**——未知主版本的载荷形状
 *     按定义就是未知的，对它做校验是在猜；崩溃或静默丢弃则更糟，前者让一端挂掉，
 *     后者让两端都以为对方在装死。
 *   - **次版本只表达"多了些什么"**。不同一律接受，接收方忽略自己不认识的部分即可。
 *     没有这层语义，两端就无从约定"此处出现未知是合法的"，也就不会有插件生态。
 *
 * 线上表示：主版本走 `v`（必填整数），次版本走 `vMinor`（可选非负整数，缺省即 0）。
 * 选两个标量、而不是嵌套对象 `{major, minor}` 或 `"1.3"` 字符串，理由有三：
 *   1. 无需解析，也就没有"解析失败"这一整类错误；校验就是两次 `Number.isInteger`。
 *   2. 帧是逐增量流式发的，每帧多一层对象或多一次字符串解析都要乘以帧数。
 *   3. 缺省即 0，于是只认识 `v` 的老发送端发出的帧恰好就是 `x.0`——前向兼容不需要额外规定。
 */
import type { EventFrame } from './frames.js';

/**
 * 主版本：兼容性的唯一单元。线上字段 `v`。
 *
 * **会话日志与线上帧共用这一个主版本**：帧在 codec 按 `v` 拒收；会话日志没有版本字段，
 * 断代靠目录——工作区下的会话目录名由它派生（`scope/home.ts` 的 `SESSIONS_DIRNAME`），
 * 抬一次主版本，旧会话就不再被列出、读取或写入。
 *
 * - **2**（2026-10，design §23.3）：v1 断代。v1 的次版本史、canonical fallback、
 *   历史 compat 物化与冻结 codec 一并删除；v1 会话留在旧目录 `sessions/` 下不删不读。
 *   v1 次版本史（1–35）只在 git 历史里。
 */
export const PROTOCOL_MAJOR_VERSION = 2;

/**
 * 次版本：只声明本端可能多发些什么，从不决定收不收。线上字段 `vMinor`，缺省 0。
 *
 * 变更史（只增不减；每一条都必须是「老端忽略即可」的增补，否则该动主版本）。
 * v2 起从 0 重新计数。
 *
 * - **1**：`tool.result` 的附件多一个可选字段 `modelVisible`。置位的图像附件投影成
 *   `blob` 块进模型历史（`openspec/changes/topos-read-image-block`）；老端忽略即按
 *   「附件只以定位符进日志」处理。`run.model` 多一个可选字段 `inputModalities`，重放据它
 *   决定是否内联历史里的图；老端忽略即按纯文本处理。
 * - **2**：`run.tools` 同一 `runId` 可出现多条，后者自下一步起生效；多一个可选字段 `expandedBy`
 *   （触发延迟加载展开的工具调用，`openspec/changes/topos-deferred-capabilities`）与 `deferredFallbacks`
 *   （退回常驻的延迟组与原因，诊断用）。老端忽略即按
 *   「又一份清单」展示。
 * - **3**：新增 core 自有 `session.tool-output-receipts`，仅稀疏替换历史工具结果正文；
 *   旧端忽略新事件并继续读取原始结果，会话目录与主版本保持不变。
 * - **4**：新增 core 自有 `session.view-commit`，持久保存来源可校验的机械折叠、历史片段与恢复映射；
 *   旧端忽略优化、继续按原始日志工作，顺序交替写入仍由旧替换屏障保守失效。
 * - **5**：插件公开输入结果保留结构化终态，并提供按日志序号恢复的工作区终态读取端口；
 *   `run.model` 增加可选来源身份快照 `source`，旧记录保持来源未知，老端忽略即可。
 * - **6**：展示描述符新增 footer；会话展示可附执行者图像，旧端忽略新字段。
 * - **7**：会话展示可附执行者身份 `executor`（名字 + 品牌种子）；插件线上视图可附执行者的
 *   展示身份。旧端忽略新字段，会话头回到原有身份、任务列表回到通用标签。
 * - **8**：会话展示可附引擎绑定事实 `engineBinding`（下一句交给哪个插件的哪个引擎）；输入框草稿答复
 *   多一格 `engine`（只答给该引擎的拥有者）。旧端忽略新字段，按普通持有会话处理。
 * - **9**：`PermissionRequest` 增加可选执行方身份 `requester`（显示名、品牌种子、宿主盖章的所属标识 `owner`），
 *   与可选动作类别 `category`（界面据它取卡片标题），`SecurityAuditEvent` 增加可选 `requester`；
 *   老端忽略即按主循环发起的审批呈现（标题取 `toolName`）。
 * - **10**：宿主控制面新增 `session.engines.quota`，答复来源额度快照（来源、窗口、剩余、重置、采集时点、
 *   有效性），由声明了 `sessionEngines[].quota`（插件清单协议 1.14）的插件提供；未知有效性按「暂不可用」。
 *   会话日志与帧形状不变，老端不调用即没有额度显示。
 * - **11**：插件按轮认领的一句（不持有会话）也是一轮运行：宿主为它发 `run.started` / `run.finished`
 *   帧，并往日志写不配 `run.model` 的 `run.settled`，带可选 `claimedBy`（认领者插件标识）。老端忽略
 *   `claimedBy` 即把它当作一条只有收场的运行（分段规则本就允许 `run.settled` 孤立出现）。
 * - **12**：`assistant.message` 增加可选 `reasoningReplay`（传输层不透明的推理续传状态，
 *   `openspec/changes/topos-openai-responses`）；老端忽略即按不续传处理。
 * - **13**：`PermissionRequest` 增加可选操作说明 `action`（工具给出的一句话，单行、有长度上限）、
 *   单次放行标记 `userOnce`（这张卡只能允许一次）与工具展示名 `toolTitle`；`SecurityAuditEvent`
 *   增加可选 `action`。老端忽略即按普通审批卡呈现（标题仍取 `toolName`，没有操作说明一行）。
 * - **14**：结构化错误 `ToposError` 增加可选 `category`（模型失败的分级类别，含新增的
 *   `quota-exhausted`）。老端忽略即按 `code` 与 `retryable` 呈现。
 * - **15**：`ToposError` 增加可选 `attempts`（含首次的尝试次数）与 `origin`（失败出处：来源快照、
 *   模型名、模型组换源耗尽时依次尝试过的来源与原因）；会话日志 `run.settled` 增加可选 `error`，
 *   重放据它恢复失败块。老端忽略即按通用失败呈现。
 * - **16**：插话（运行中交上来、并入当前这一轮的一句）。`user.message` 与投影出的用户那条
 *   `notice` 增加可选 `delivery: 'steer'`；宿主状态信封增加可选 `steerable`（这一轮的执行方收插话），
 *   控制面新增 `session.steer`（答 `accepted`，不收即由调用方改走排队）；队列项增加可选
 *   `delivery`（已交上来、尚未并入的插话）。老端忽略即按普通的一句与普通排队处理。
 */
export const PROTOCOL_MINOR_VERSION = 16;

/** 协议版本即主版本——兼容与否只由主版本决定，次版本不参与。 */
export const PROTOCOL_VERSION = PROTOCOL_MAJOR_VERSION;

/** 本端能解析的全部**主版本**，升序。 */
export const SUPPORTED_PROTOCOL_VERSIONS: readonly number[] = [PROTOCOL_MAJOR_VERSION];

export const VERSION_MISMATCH_CODE = 'PROTOCOL_VERSION_UNSUPPORTED';

/** 对端主版本相对本端的位置。`unknown` 表示版本字段缺失或根本不是整数。 */
export const VERSION_RELATIONS = ['newer', 'older', 'unknown'] as const;
export type VersionRelation = (typeof VERSION_RELATIONS)[number];

export interface ProtocolVersion {
  readonly major: number;
  readonly minor: number;
}

export interface VersionMismatch {
  readonly code: typeof VERSION_MISMATCH_CODE;
  /** 收到的主版本；非整数或缺失时为 null。 */
  readonly received: number | null;
  /** 收到的次版本；不可识别时为 0——次版本永远不构成拒绝理由。 */
  readonly receivedMinor: number;
  /** 本端支持的主版本集合。 */
  readonly supported: readonly number[];
  readonly relation: VersionRelation;
  /** 供人阅读的说明，包含收到的版本与本端支持的版本。 */
  readonly message: string;
}

export type VersionCheck =
  | { readonly ok: true; readonly version: ProtocolVersion }
  | { readonly ok: false; readonly mismatch: VersionMismatch };

/** 主版本是否在本端支持范围内。 */
export function isSupportedVersion(value: unknown): value is number {
  return typeof value === 'number' && SUPPORTED_PROTOCOL_VERSIONS.includes(value);
}

/**
 * 读次版本。缺失、非整数、负数一律按 0 处理，而**不判错**：
 * 次版本是建议性的，为一个建议字段丢掉整帧，恰恰是本协议要防的那种脆弱。
 */
export function readMinorVersion(raw: unknown): number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : 0;
}

function relationOf(received: number | null): VersionRelation {
  if (received === null) {
    return 'unknown';
  }
  const highest = Math.max(...SUPPORTED_PROTOCOL_VERSIONS);
  const lowest = Math.min(...SUPPORTED_PROTOCOL_VERSIONS);
  if (received > highest) {
    return 'newer';
  }
  if (received < lowest) {
    return 'older';
  }
  return 'unknown';
}

function describe(received: number | null): string {
  const supported = SUPPORTED_PROTOCOL_VERSIONS.join(', ');
  const tail = `本端支持的主版本：[${supported}]（次版本不同不影响兼容）。`;
  if (received === null) {
    return `协议主版本缺失或非法（期望整数），${tail}`;
  }
  return `协议主版本 ${received} 不受支持，${tail}`;
}

/**
 * 校验一对来路不明的版本字段。永不抛异常。
 *
 * 只有主版本能否决；次版本无论高低都不影响 `ok`。
 */
export function checkVersion(rawMajor: unknown, rawMinor?: unknown): VersionCheck {
  const minor = readMinorVersion(rawMinor);
  if (isSupportedVersion(rawMajor)) {
    return { ok: true, version: { major: rawMajor, minor } };
  }
  const received = typeof rawMajor === 'number' && Number.isInteger(rawMajor) ? rawMajor : null;
  return {
    ok: false,
    mismatch: {
      code: VERSION_MISMATCH_CODE,
      received,
      receivedMinor: minor,
      supported: SUPPORTED_PROTOCOL_VERSIONS,
      relation: relationOf(received),
      message: describe(received),
    },
  };
}

/**
 * 组装帧头的版本字段。次版本为 0 时**不写出** `vMinor`：缺省即 0，
 * 少一个字段就是每帧少几个字节，而流式协议里帧数以千计。
 */
export function versionFields(version?: ProtocolVersion): { v: number; vMinor?: number } {
  const major = version?.major ?? PROTOCOL_MAJOR_VERSION;
  const minor = version?.minor ?? PROTOCOL_MINOR_VERSION;
  return minor === 0 ? { v: major } : { v: major, vMinor: minor };
}

export interface VersionMismatchFrameInput {
  readonly runId: string;
  readonly seq: number;
  readonly ts: number;
  readonly mismatch: VersionMismatch;
}

/**
 * 把版本不匹配变成一个可发回对端的错误帧。
 * 用**本端**版本发送——对方若也不认识，至少能看到一个结构完整的拒绝。
 */
export function versionMismatchFrame(input: VersionMismatchFrameInput): EventFrame {
  return {
    ...versionFields(),
    runId: input.runId,
    seq: input.seq,
    ts: input.ts,
    kind: 'event',
    event: {
      type: 'error',
      error: {
        code: input.mismatch.code,
        message: input.mismatch.message,
        retryable: false,
      },
    },
  };
}
