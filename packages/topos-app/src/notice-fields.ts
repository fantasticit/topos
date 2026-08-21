/**
 * 把 `error` / `notice` / `run.finished` 投影成**给人看的那几个字段**。
 *
 * 从 `transcript-model.ts` 里搬出来（那份文件已到 500 行上限）：它们自成一块——
 * 输入是一个事件，输出是行上的 `status` / `text` / `name`，与"行怎么归组、
 * 哪些行看得见"无关。
 */
import type { GuiRow } from './transcript-model.js';

/**
 * **不给人看的那几个提示码。**
 *
 * `MODEL_USAGE_FILLED`（"端点没有回传用量里的 cacheWriteTokens…"）是给**部署方**看的：
 * 它要说的是"把这几项声明给传输层，提醒即不再出现"。而如今绝大多数端点都不回传
 * 缓存那几项，于是它对每个用户、每个端点都出现一次——用户什么都做不了，
 * 只学会了无视这一整类黄块，包括真出事那次。
 *
 * **只静掉"给人看"这一面**：它照旧进会话日志（"模型可见即已记录"——用量补了零
 * 这件事必须留痕），命令行那边也照旧显示，那是运维工具。
 *
 * 判据只看顶层 `code`——协议里**只有 `notice` 有这个字段**（`error` 的码裹在
 * `error.code` 里，`run.finished` 同理）。因此不必再加一个 `type === 'notice'`：
 * 那个判断没有任何协议合法输入能否证它，而一段永远为真的条件会让真正的判据在
 * 变异检验里杀不死（实测：加上它之后，"把 error 也静掉"这个变异照样绿）。
 */
export const MUTED_NOTICES = new Set(['MODEL_USAGE_FILLED']);

/**
 * 从 `error` / `notice` 里把**给人看的那部分**取出来。
 *
 * 两者的形状不同（`error` 把码与文案裹在 `error` 里，`notice` 摊平在事件上），
 * 但界面要的是同两样：一句话，和一个排障时比文案有用的码。
 *
 * 其余已知事件（`run.started` 这类）没有正文——**它们本来就不该占屏幕**，
 * 信息已经由相位与转录本身表达了。
 */
export function noticeFields(event: Record<string, unknown>): Partial<GuiRow> {
  if (event.type === 'run.finished') {
    return runFinishedFields(event);
  }
  if (event.type === 'error') {
    const error = typeof event.error === 'object' && event.error !== null ? event.error : {};
    const message = (error as { message?: unknown }).message;
    const code = (error as { code?: unknown }).code;
    return {
      status: 'error',
      ...(typeof message === 'string' ? { text: message, preview: message } : {}),
      ...(typeof code === 'string' ? { name: code } : {}),
    };
  }
  if (event.type === 'notice') {
    return {
      ...(typeof event.level === 'string' ? { status: event.level } : {}),
      ...(typeof event.message === 'string' ? { text: event.message, preview: event.message } : {}),
      ...(typeof event.code === 'string' ? { name: event.code } : {}),
    };
  }
  if (event.type === 'context.pressure') {
    return contextPressureFields(event);
  }
  return {};
}

/**
 * 上下文快满了。
 *
 * **必须带数字**：只说「快满了」而不说还剩多少，用户没法判断是"马上收尾"还是"还早"。
 * 用量是**估计值**（`context/estimate.ts` 明说量级正确、方向偏高），所以摆的是千分位
 * 的近似而不是精确到个位——把估计值印成精确数字，读的人会当它是精确的。
 *
 * 走 `warn` 而不是 `error`：它是提前预警，这一刻什么都还没坏。染成红色会让用户
 * 学会无视整类提示（本文件开头那条实测记着）。
 */
function contextPressureFields(event: Record<string, unknown>): Partial<GuiRow> {
  const used = typeof event.estimatedTokens === 'number' ? event.estimatedTokens : undefined;
  const limit = typeof event.limitTokens === 'number' ? event.limitTokens : undefined;
  if (used === undefined || limit === undefined) {
    return {};
  }
  const text = `上下文已使用约 ${kilo(used)} / ${kilo(limit)} token，接近上限。`;
  return { status: 'warn', name: 'topos.context.pressure', text, preview: text };
}

/** 千分位，估计值不必精确到个位。 */
function kilo(value: number): string {
  return value.toLocaleString('en-US');
}

/**
 * 一次运行**怎么收的尾**。
 *
 * `run.finished` 此前落进兜底分支、正文为空，随即被 `rowHasSurface` 滤掉——于是
 * 「agent 报错了但页面一片寂静」。而这一帧是**唯一**说得出运行为什么停的地方：
 * Windows 上第一次 Bash 调用撞上 `sandbox-unavailable`（那台机器没有沙箱后端）时，
 * 分类是 `never-ran` → 必须终止运行，而屏幕上什么都没有。
 *
 * 三档分开：
 *
 *  - `ok` **不留痕**：它不该占屏幕，正文本身就是结果；
 *  - `error` 按失败呈现，并带上码——`TOOL_EXECUTION_IMPOSSIBLE` 与
 *    `MODEL_CALL_FAILED` 要求的下一步完全不同，码是排障的起点；
 *  - `interrupted` 同样不留痕：那是用户自己按的停止；
 *  - 其余（`max_turns` / `truncated` / `unknown_stop`）按提示呈现：它们是
 *    **未完成**，把它当成正常结束会让用户把一次没做完的运行当成做完了。
 */
/**
 * **用户自己按的停止**。与宿主那一侧（`session-table.ts` 的 `USER_STOP_REASON`）
 * 逐字相同：两边各写一份中文串的话，改一个字就会让"该静默的说了话、该说话的静默了"，
 * 而没有一处会报错。它经协议的 `interruptedBy` 传过来，是一个不透明的字符串。
 */
export const USER_STOP_REASON = '用户手动停止';

/**
 * 一次中止**该不该说出口**，取决于是谁掐的。
 *
 * 这里曾经一律静默，理由是「用户自己按的停止，他知道自己停了什么，再给他一块
 * 黄告示只是噪音」。那条理由对**用户按停**成立，对别的中止不成立——而能掐一次运行的
 * 至少有三样：用户手动停止、会话被归档、宿主收场（sidecar 重启时客户端自动重连重生，
 * 用户根本看不到进程换过）。后两种落进同一档静默之后，屏幕上就是
 * 「上一轮对话莫名结束」——那是用户的实测原话。
 *
 * **不知道是谁掐的也要说出口**：缺了 `interruptedBy` 的情形有两种（老端点、
 * 或中止方没给原因），两种都不能当成用户按停。把未知归进静默那一档，正是这次要修的
 * 那个毛病——它会让一整类真实故障继续没有声音。
 */
function interruptedFields(event: Record<string, unknown>): Partial<GuiRow> {
  const by = event.interruptedBy;
  if (by === USER_STOP_REASON) {
    // 他知道自己停了什么；中止这件事在别处有更合适的表达（会话相位、那一行状态）。
    return {};
  }
  const text =
    typeof by === 'string' && by.trim() !== '' ? `运行已中止：${by}` : '运行已中止，中止来源未知。';
  return { status: 'warn', text, preview: text };
}

function runFinishedFields(event: Record<string, unknown>): Partial<GuiRow> {
  const status = typeof event.status === 'string' ? event.status : 'unknown';
  if (status === 'ok') {
    return {};
  }
  if (status === 'error') {
    const error = typeof event.error === 'object' && event.error !== null ? event.error : {};
    const message = (error as { message?: unknown }).message;
    const code = (error as { code?: unknown }).code;
    const text = typeof message === 'string' && message !== '' ? message : '运行以失败结束。';
    return {
      status: 'error',
      text,
      preview: text,
      ...(typeof code === 'string' ? { name: code } : {}),
    };
  }
  if (status === 'interrupted') {
    return interruptedFields(event);
  }
  const text = `运行未完成（${status}）。`;
  return { status: 'warn', text, preview: text, name: status };
}

/**
 * 收场那一帧上的**墙钟耗时**，如果这一帧确实带得出来的话。
 *
 * 与上面几个字段同住一处：它们都是"`run.finished` 这一帧能给界面什么"，分开住的话
 * 下一个人只会在其中一处找。
 *
 * 三道闸各挡一种假数：**回放的帧一律不认**（`core/session/replay.ts` 投影时写死
 * `wallMs: 0`，那是投影自己的收场）、**非数字不认**（老服务端漏字段）、**非正数不认**
 * （一次真跑起来的运行不可能是 0 毫秒，那个 0 只可能是补上去的）。任何一道漏过去，
 * 屏幕上都会出现一个看着毫无破绽的「0 毫秒」——它说的是"这次回答是瞬间完成的"。
 */
export function durationFields(
  event: Record<string, unknown>,
  context: { readonly replay?: boolean },
): Partial<GuiRow> {
  if (context.replay === true || event.type !== 'run.finished') {
    return {};
  }
  const usage = typeof event.usage === 'object' && event.usage !== null ? event.usage : {};
  const wallMs = (usage as { wallMs?: unknown }).wallMs;
  if (typeof wallMs !== 'number' || !Number.isFinite(wallMs) || wallMs <= 0) {
    return {};
  }
  return { durationMs: wallMs };
}
