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

/** 主版本：兼容性的唯一单元。线上字段 `v`。 */
export const PROTOCOL_MAJOR_VERSION = 1;

/**
 * 次版本：只声明本端可能多发些什么，从不决定收不收。线上字段 `vMinor`，缺省 0。
 *
 * 变更史（只增不减；每一条都必须是「老端忽略即可」的增补，否则该动主版本）：
 *  - **1**：`BoundaryViolation` 增加 `enforcedBy`（`'policy' | 'kernel'`），
 *    用来区分「我们判定的越界」与「内核事实上拦下的越界」（topos-sandbox design D13）。
 *    老端不发也不认这个字段，忽略它得到的仍是本版之前的完整语义。
 *  - **2**：`RunStatus` 增加 `truncated`（输出被长度上限截断，topos-agent-loop design D9）。
 *    之所以只是次版本：老端判「成功」的依据是**等于 `ok`**，遇到未知状态一律落在
 *    非成功一侧，于是它对这个新值的处置天然是安全的——既不会把半截答案当完成，
 *    也不必认识它。反过来若判据是「不等于 error」，这就得是一次主版本变更。
 *  - **3**：第一个真实消费者（命令行 TUI）暴露出的三条增补，一并计入本次次版本：
 *      1. 新增 `message.end`——文本段的**显式**结束信号。此前结束点只能从
 *         「消息标识变了」反推，而标识是可选的；推断出来的结束点撑不起
 *         「已完成的内容必须冻结进静态区」这条架构级纪律。
 *      2. 新增 `tool.progress`——工具执行中的自由文本增量。此前只有起止两个点，
 *         一条跑几分钟的命令在界面上是一整段纯静默。
 *      3. `RunStartedEvent` 增加 `runId`。帧头本就有它，冗余一份是为了让视图层
 *         不必跨层去取帧头。
 *    三条都是「老端忽略即可」：前两条是**新的事件类型**，老端经 `$unknown` 逃生舱
 *    接住并降级呈现；第三条是**已知类型上的新字段**，老端按"未知字段一律忽略"处置。
 *    没有任何一条要求老端改变既有判定，因此不动主版本。
 *  - **4**：`ToolFinishedEvent` 增加 `name`（工具名）。理由与该事件此前已经重复携带
 *    `kind` 的理由**一字不差**：断线续传后接入的消费者可能从未见过对应的
 *    `tool.started`。既然为此重复了类别，同一理由对名称同样成立——缺了它，
 *    续传后的界面只能显示一个无意义的调用标识。
 *    同样只是次版本：这是**已知类型上的新字段**，老端按"未知字段一律忽略"处置；
 *    新端收到不含该字段的老帧时，解码器也不替它补齐（那会破坏「已知事件对象
 *    原样转发」），消费者把它当作可能缺省的值即可。没有任何一端需要改变既有判定。
 *  - **5**：`RunStatus` 增加 `unknown_stop`（端点回了一个本端不认识的终止原因）。
 *    此前这条路上的运行会被判成错误——**一次已经答完的调用整轮失败**，而实测兼容端点
 *    确实会回 `insufficient_system_resource` 这类值。猜成 `ok` 更糟（把截断伪装成完成），
 *    因此只能是一个独立终态，端点原样回的字符串另经 `notice` 与会话日志留痕。
 *    只是次版本的理由与 `truncated` 那条**一字不差**：判「成功」的依据是等于 `ok`，
 *    老端遇到未知状态一律落在非成功一侧，处置天然安全。
 *  - **6**：交付面的两个事件——`artifact.published` 与 `artifact.superseded`
 *    （`topos-artifacts` design D8）。两条都是**新的事件类型**，老端经 `$unknown`
 *    逃生舱接住并降级：前者退回"看不到产物卡片"，后者退回"两个版本并列显示"——
 *    而后者恰恰就是取代关系没被声明时本来的形态，不是一种新的错误状态。
 *    没有任何一端需要改变既有判定，因此不动主版本。
 *
 *    **事件里没有下载地址，只有不透明定位符**：授权属于宿主，协议不该假设存在 HTTP。
 *    这一条不是次版本的理由，而是这次增补自身的形状约束，机检见
 *    `test/protocol/artifact-events.test.ts`。
 *  - **7**：`context.pressure`——**发起请求之前**估算出用量已经临近上下文上限
 *    （`topos-context` 的「上下文临近上限时提醒」）。它与 `model/overflow.ts` 那条
 *    事后按错误措辞识别「已经撞墙」的路径互不替代：事后那条已经赔了一次往返，
 *    而事前这条是宿主唯一还来得及压缩或问用户的时机。
 *    载荷同时带估算值、上限与触发的阈值——只报"快满了"而不给数，宿主没法决定
 *    是自动压缩还是等确认。
 *    只是次版本：这是**新的事件类型**，老端经 `$unknown` 逃生舱接住，降级成
 *    一行通用提示或干脆不显示，等于回到增补之前「没有提醒」的状态——
 *    没有任何一端需要改变既有判定。
 *  - **8**：工作项的两个事件——`work.delta`（增量同步）与 `work.focus`（当前推进到哪一项），
 *    形状见 `work.ts`（`topos-work-tree` tasks §6）。
 *
 *    **同步是增量的**：一棵树几十上百项而一步通常只动一项，全量重发是一笔按步数计、
 *    随规模线性放大的固定开销。增量帧自己**不带任何序号**——顺序、去重与"错过了哪几帧"
 *    全部落在既有的 `seq` 与 `resume{fromSeq}` 上；补不回差量（`gap`）时服务端发一帧
 *    置了 `reset` 的增量当基线即可对齐，基线因此不是第三种机制，只是本帧的退化形态。
 *    **焦点单独成帧**，因为它与树结构的变化频率差着数量级：捆在一起等于每次移动焦点
 *    都要发一帧空的结构增量。
 *
 *    只是次版本：两条都是**新的事件类型**，老端经 `$unknown` 逃生舱接住并降级——
 *    工作树不显示，退回增补之前「界面上没有这棵树」的状态。没有任何一端需要改变既有判定。
 *  - **9**：子代理的三个事件——`subagent.started` / `subagent.status` / `subagent.report`，
 *    形状见 `subagent.ts`（`topos-subagent` tasks §4）。
 *
 *    **三类而不是一类**：合成一个「子代理事件」再靠字段缺省区分阶段，界面就得先猜
 *    这一帧说的是哪件事——而 JSON 里"没写"与"被清空"是同一种形态，猜错的代价是
 *    把一份结论渲染成一次启动。**层级在帧里**（每帧带 `parentId`，缺省即根子代理），
 *    否则每个消费者都要从到达顺序或标识去反推同一份关系；而**帧里没有第二份「深度」**，
 *    因为深度是父子链的导出量，两者同时上线就多出一种"对不上"且无人有权裁决的状态。
 *    **中间过程一条都不上线**：子代理的全部意义是上下文防火墙，把它内部的消息与工具
 *    事件搬进同一条帧流等于在传输层拆墙——帧数随其步数线性膨胀，而并发两个子代理时
 *    「同一通道至多一个未结束文本段」这条约定当场破掉。
 *
 *    只是次版本：三条都是**新的事件类型**，老端经 `$unknown` 逃生舱接住并降级——
 *    子代理这一层不显示，退回增补之前的状态。没有任何一端需要改变既有判定。
 *  - **10**：`WorkItemView` 增加 `waivers`——这一项身上生效过的豁免，形状见 `work.ts`
 *    （`topos-work-tree` tasks §9.10）。
 *
 *    豁免是一次**解除硬约束的具名决定**（`waive` 因此单独成一种操作，而不是给
 *    `update` 加一个补丁字段）。它的四条纪律里，前三条——封闭枚举、理由必填、
 *    不改写原字段——落在运行时，**「必须对用户可见」这条只能落在协议上**：
 *    只落盘不呈现等于没留痕。又因为豁免不改写原字段、而必经标记本身从不上线，
 *    这份记录是**线上唯一**能说明"这里有过一次解除硬约束的决定"的东西；`constraint`
 *    与 `reason` 因此都带：缺前者留痕退化成一个感叹号，缺后者用户没有第二条通道
 *    能问出为什么。
 *
 *    只是次版本：这是**已知类型上的新字段**，次版本 8 及之后的老端按"未知字段一律
 *    忽略"处置，退回"看不到豁免痕迹"的旧观感；更老的、连 `work.delta` 都不认识的
 *    那一端经 `$unknown` 逃生舱原样接住。解码器**没有因此多出任何一条校验**——
 *    加了，"次版本不同则接受"当场作废。没有任何一端需要改变既有判定。
 *  - **11**：新增 `tool.pending`——模型**正在生成**某次工具调用的入参，工具尚未执行
 *    （形状见 `events.ts`）。
 *
 *    补它是因为一段实测出来的静默：一次响应的绝大部分 token 可能全花在工具入参上
 *    （让 agent 写一个单文件 HTML，它用了 9 分 55 秒生成 `Write` 的 `content`），
 *    而那段时间里协议**一个事件都不发**——没有 `text_delta`（它不是在说话）、
 *    没有 `tool.started`（那要等整个响应流完）、`assistant.message` 更要等响应结束
 *    才落盘。于是「模型正在写一个大文件」与「端点挂了」在界面上长得一模一样，
 *    而这两件事的处置完全相反。
 *
 *    只是次版本：这是**新的事件类型**，老端经 `$unknown` 逃生舱原样接住，退回那段
 *    静默——降级方向安全。解码器没有因此多出任何一条校验。没有任何一端需要改变
 *    既有判定。
 */
export const PROTOCOL_MINOR_VERSION = 11;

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
