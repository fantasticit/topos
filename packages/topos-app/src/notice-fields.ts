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
  return {};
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
function runFinishedFields(event: Record<string, unknown>): Partial<GuiRow> {
  const status = typeof event.status === 'string' ? event.status : 'unknown';
  if (status === 'ok') {
    return {};
  }
  if (status === 'error') {
    const error = typeof event.error === 'object' && event.error !== null ? event.error : {};
    const message = (error as { message?: unknown }).message;
    const code = (error as { code?: unknown }).code;
    const text = typeof message === 'string' && message !== '' ? message : '这次运行以失败收场。';
    return {
      status: 'error',
      text,
      preview: text,
      ...(typeof code === 'string' ? { name: code } : {}),
    };
  }
  if (status === 'interrupted') {
    /*
     * **用户自己按的停止，不留痕。**
     *
     * 与 `ok` 同处：他知道自己停了什么，再给他一块"这次运行没有做完"的黄告示
     * 只是噪音——而这次改动的全部动机正是黄块通胀让人学会无视整类提示。
     * 中止这件事在别处有更合适的表达（会话相位、那一行状态）。
     */
    return {};
  }
  const text = `这次运行没有做完（${status}）。`;
  return { status: 'warn', text, preview: text, name: status };
}
