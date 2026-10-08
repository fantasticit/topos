/**
 * 预览没生成时**告诉用户的那句话**。
 *
 * 从前这里是 `文件预览未生成：${String(error)}`，屏幕上出现的是
 * 「文件预览未生成：Error: 外部执行引用的文件不在本次任务目录中。」——`Error:` 是
 * `String(error)` 的产物，「本次任务目录」是内部概念，用户手上没有这个词。按
 * `rules/user-facing-copy.md` 的判据：一个第一次打开这个产品的人读完，**不知道下一步
 * 该做什么**。
 *
 * 这里的每一句都按三段式写：发生了什么 / 为什么 / 接下来做什么。
 */
import { ExternalFileLibraryUnavailableError } from '@topos/plugin-external-agent';
import type { ExternalFileProvenance } from './external-file-scope.js';

/**
 * 这条提示的稳定标识。
 *
 * **界面与用例认它，不认措辞。** 文案随时可能被润色，而 `CLAUDE.md` 那条「测行为不测
 * 表现层、禁止断言文案」正是为此——按文案认的用例，一次合法的润色就会把它打红。
 */
export const EXTERNAL_FILE_NOTICE_CODE = 'topos.external-agent.file-preview-skipped';

/** 认领范围之外。**独立成类**，好让文案层认得出它，而不是去匹配错误正文。 */
export class ExternalFileOutOfScopeError extends Error {
  constructor(readonly file: string) {
    super(`外部执行引用的文件不在授权目录范围内：${file}`);
    this.name = 'ExternalFileOutOfScopeError';
  }
}

/** 超过预览上限。 */
export class ExternalFileTooLargeError extends Error {
  constructor(
    readonly file: string,
    readonly limitMiB: number,
  ) {
    super(`文件超过 ${limitMiB} MB：${file}`);
    this.name = 'ExternalFileTooLargeError';
  }
}

/**
 * 末几段，与 `claimNameOf` 的根外分支同口径（`OUTSIDE_SEGMENTS = 3`）。
 *
 * **只给叶子名会让不同文件说出一模一样的话。** 一轮里引用 `repo-a/SKILL.md`、
 * `repo-b/SKILL.md`、`repo-c/SKILL.md`，屏幕上是三条逐字节相同的通知——用户既不知道
 * 说的是哪个，也不知道这是三个不同文件。去重不该动（它们确实是三个文件、三个下一步），
 * 该动的是这里。
 *
 * 不给绝对路径的理由与 `claimNameOf` 一致：够认出是哪一个，又不把 `/Users/<姓名>/…`
 * 整条摆到用户面前。
 */
const NOTICE_SEGMENTS = 3;

function leafOf(file: string): string {
  const segments = file.split(/[\\/]/u).filter(Boolean);
  return segments.length === 0 ? file : segments.slice(-NOTICE_SEGMENTS).join('/');
}

function reasonOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(/^Error:\s*/u, '').trim();
}

export function externalFileNoticeOf(file: string, error: unknown): string {
  const leaf = leafOf(file);
  if (error instanceof ExternalFileOutOfScopeError) {
    return (
      `未生成「${leaf}」的预览：该文件不在您为这位 Agent 授权的可访问目录范围内。` +
      '如需在对话中预览它，请打开「智能体」页，在这位 Agent 的档案里把它所在的目录' +
      '填进「额外可访问目录」，然后重新执行本次任务。'
    );
  }
  if (error instanceof ExternalFileLibraryUnavailableError) {
    return (
      `未生成「${leaf}」的预览：资料库功能当前未启用或暂不可用，文件没有收入资料库。` +
      '如需在对话中预览它，请在「插件」页启用资料库相关功能，然后让这位 Agent 重新执行这一步。'
    );
  }
  if (error instanceof ExternalFileTooLargeError) {
    return (
      `未生成「${leaf}」的预览：文件超过 ${error.limitMiB} MB，超出对话内预览的上限。` +
      '请在文件所在目录中直接打开它查看。'
    );
  }
  return (
    `未生成「${leaf}」的预览：读取该文件时出错（${reasonOf(error)}）。` +
    '请确认该文件仍然存在且可读，然后让这位 Agent 重新执行这一步。'
  );
}

/** 不会因为重跑而自行改变的失败原因。**两处共用一个判据**：分流认它，记账键也认它。 */
type SettledReason = 'out-of-scope' | 'too-large';

/**
 * 这次失败属不属于「不重新做点什么就不会变」的那一类。
 *
 * 返回 tag 而不是布尔：记账键此前用的是 `error.name`——一个**可写的字符串属性**，
 * 构造器里那行 `this.name = …` 被删掉或重命名，两类原因就会悄悄塌成同一个键、少报
 * 一条，而且没有任何一处报错。正是本模块自己反对的那种失效方式。
 */
function settledReasonOf(error: unknown): SettledReason | undefined {
  if (error instanceof ExternalFileOutOfScopeError) {
    return 'out-of-scope';
  }
  if (error instanceof ExternalFileTooLargeError) {
    return 'too-large';
  }
  return undefined;
}

/**
 * 记账认哪个路径。
 *
 * 模型写下的是什么形态由它自己定（`./SKILL.md` 与绝对路径是同一个文件），而
 * `publishExternalFile` 判定与抛错用的都是 `realpath` 之后的 target，成功时
 * 回的 `source` 也是同一个值。**按 target 记账**，两种写法才合成一条账。
 */
function accountedFileOf(file: string, error: unknown): string {
  if (error instanceof ExternalFileOutOfScopeError || error instanceof ExternalFileTooLargeError) {
    return error.file;
  }
  return file;
}

/**
 * 记账标记。
 *
 * **`out-of-scope` 必须按 provenance 分桶，`too-large` 不必。** 认领判据本身就带
 * provenance（`claimableFile(scope, target, provenance)`）：同一个越界文件被**写**
 * 可以放行、在正文里被**提及**仍会拒。若不分桶，「写成功了」就会把「提及被拒」的账
 * 一起清掉，于是每一轮先 write 后 mention 都重新播报一次——原症状原样回来，而且屏幕上
 * 自相矛盾：文件刚进资料库，紧接着一句「未生成预览：不在授权范围内」。
 *
 * 大小上限与 provenance 无关（`stat` 出来的字节数不看是谁引用的），所以那一档不分。
 */
function markOf(reason: SettledReason, provenance: ExternalFileProvenance): string {
  return reason === 'out-of-scope' ? `${reason}:${provenance}` : reason;
}

/**
 * 预览失败**说几遍**的闸门。
 *
 * 轮次内说一遍是既有纪律（一次真实执行里 8 个文件被写了 90 次，屏幕上排了 24 条
 * 一模一样的警告）。本闸门加的是跨轮那一半。
 *
 * ## 判据不是「原因会不会变」，是「有没有证据表明情况变了」
 *
 * 第一版写的是前者，**立论垮在「超过预览上限」上**：授权范围是用户那一侧的静态配置，
 * 而文件大小是**这位 Agent 自己正在改的东西**。turn 2 写到 20 MB 报一次、turn 4 裁到
 * 2 MB 正常发布、turn 6 又涨回 20 MB——按「原因不会变」压掉第三次，用户看到的是预览
 * 无声无息停止更新，而 `rules/ux-design-principles.md` 把这种降级判为不可接受。
 *
 * 所以判据改成：**同一个文件后来成功发布过，就把它的账清掉**（`forgetFile`）。
 * 没成功过就是「没有任何证据表明情况变了」，再说一遍也确实只是噪音；成功过一次，
 * 下一次失败就是新消息。可重试原因（读取出错）仍按轮次计——它可能这次就好了，
 * 一起压掉会让用户以为这一轮没出问题。
 *
 * ## 已知口子：`byTask` 没有清理点，而「一个任务」在对话那条路上很长
 *
 * 成员那条路每次派活就是一个新任务、跑完即终态，**那一档有终点**；对话任务不是——
 * 它按 `(ownerSessionId, project, profileKey)` 复用且没有终态，用户下周在同一段对话里
 * 再 @ 一次还是同一个 `task.id`。也就是说这一档的「只说一次」实际跨度是**整段对话**，
 * 而且因为闸门是进程内存，宿主一重启又会重新说一遍——准确的说法是「每进程每任务一次」。
 *
 * 于是这张表在进程生命周期内只增不减。一个条目是「某任务里某个文件因某个静态原因失败
 * 过」，量级是任务数乘以失败文件数，几百到几千条短字符串；不是不能接受，但也不是没有。
 *
 * **还有一条更值得下一个人知道**：授权范围随任务冻结（`task-manager.ts` 的 `send()`
 * 全程不碰 `access`，`ConversationCommand` 根本没有这一格）。于是通知里那句「填进
 * 额外可访问目录，然后重新执行本次任务」，用户在**同一段对话里**照做是不会生效的。
 * 那是既有欠账、不在本模块修，但它正是 `forgetFile` 那条判据要紧的原因：成功过一次
 * 是用户唯一能观察到的「情况真的变了」的信号。
 */
export function createFileNoticeGate() {
  const byTurn = new Map<string, Set<string>>();
  const byTask = new Map<string, Map<string, Set<string>>>();
  return {
    /** 这一条该不该播报。返回 `true` 的同时就记下账——调用方拿到 `true` 就去说。 */
    shouldWarn(
      taskId: string,
      turn: string,
      file: string,
      error: unknown,
      provenance: ExternalFileProvenance,
    ): boolean {
      const accounted = accountedFileOf(file, error);
      const reason = settledReasonOf(error);
      if (reason === undefined) {
        const seen = byTurn.get(turn) ?? new Set<string>();
        byTurn.set(turn, seen);
        if (seen.has(accounted)) {
          return false;
        }
        seen.add(accounted);
        return true;
      }
      const files = byTask.get(taskId) ?? new Map<string, Set<string>>();
      byTask.set(taskId, files);
      const marks = files.get(accounted) ?? new Set<string>();
      files.set(accounted, marks);
      const mark = markOf(reason, provenance);
      if (marks.has(mark)) {
        return false;
      }
      marks.add(mark);
      return true;
    },
    /**
     * 这个文件**在这个 provenance 下成功发布过**：清掉它对应的静态记录。
     *
     * 传的必须是 `publishExternalFile` 回的 `source`（realpath 之后的 target），
     * 与失败时记账用的 `error.file` 是同一个值——传模型写下的原始串会清不掉。
     *
     * **只清同 provenance 的授权范围那一档**：写成功不构成「提及也可以了」的证据，
     * 那是两个不同的信任级。大小那一档与 provenance 无关，一并清。
     */
    forgetFile(taskId: string, file: string, provenance: ExternalFileProvenance): void {
      const marks = byTask.get(taskId)?.get(file);
      if (marks === undefined) {
        return;
      }
      marks.delete(markOf('out-of-scope', provenance));
      marks.delete(markOf('too-large', provenance));
    },
    /**
     * 一轮收尾：回收这一轮的可重试记录。静态那张表**刻意不动**。
     *
     * **它不是「下一轮会重新播报」的原因**——可重试那一档的桶键就是轮次本身，
     * 换一轮天然换桶，不调这个函数也照样重报。这里只负责不让旧桶一直占着内存。
     * 而且它只从 `complete()` 调用，走 `failed` 那条路收场的轮次不会被回收，
     * 与 `byTask` 同性质、量级更小。
     */
    forgetTurn(turn: string): void {
      byTurn.delete(turn);
    },
  };
}
