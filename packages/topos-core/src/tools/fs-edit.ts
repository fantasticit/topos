/**
 * `Edit`：**精确匹配替换**，带三条前置约束（design D5、tasks 5.2）。
 *
 * 三条约束是防盲写覆盖的机制，不是繁琐——它把模型的错误面积从整个文件缩小到
 * 一个片段：
 *
 *  1. **未读过该文件即拒绝**：凭记忆改写是错误的首要来源；
 *  2. **零匹配返回最接近的候选片段**：只回「未匹配」等于让模型再猜一次；
 *  3. **多匹配要求显式全量替换标志**：「改第一处」是一个没人声明过的默认，
 *     而它在真实代码里几乎总是错的。
 *
 * 匹配是**精确**的：不做正则、不做空白归一。模糊匹配意味着模型以为自己在改 A，
 * 实际改了 B，而这种错误在下游没有任何地方能被发现。
 */
import { decodeText } from '../store/text.js';

import {
  assertRuntimeWriteAccess,
  guardRuntimeWritePath,
  guardWritePath,
  guardWriteMode,
  messageOf,
  type RuntimeWriteAccess,
} from './guard.js';
import { runtimeScopeField, writeScopeSchema, type FsWriteOptions } from './fs-scope.js';
import { findClosestSnippets, type SnippetCandidate } from './match.js';
import {
  fieldOf,
  stringField,
  toolFailure,
  type Tool,
  type ToolContext,
  type ToolInputSchema,
  type ToolResult,
} from './types.js';
import { fileSecurity } from './security.js';

const SCHEMA: ToolInputSchema = {
  properties: {
    newText: { description: '替换成的文本。', type: 'string' },
    oldText: { description: '待替换的文本，必须与文件内容精确一致。', type: 'string' },
    path: {
      description: '文件路径，可相对可绝对；相对路径以所选 scope 的根为基准。',
      type: 'string',
    },
    replaceAll: { description: '出现多处时是否全部替换，缺省 false。', type: 'boolean' },
    ...writeScopeSchema(),
  },
  required: ['path', 'oldText', 'newText'],
  type: 'object',
};

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) {
      return count;
    }
    count += 1;
    from = at + needle.length;
  }
}

function renderCandidates(candidates: readonly SnippetCandidate[]): string {
  if (candidates.length === 0) {
    return '文件里没有找到与之相近的片段——请确认改的是不是这个文件。';
  }
  const blocks = candidates.map(
    (candidate) => `— 第 ${candidate.startLine}–${candidate.endLine} 行：\n${candidate.text}`,
  );
  return `文件里最接近的片段如下，请照抄其中一段作为 oldText：\n${blocks.join('\n\n')}`;
}

interface EditInput {
  readonly oldText: string;
  readonly newText: string;
  readonly replaceAll: boolean;
}

function parseInput(input: unknown): EditInput | string {
  const oldText = stringField(input, 'oldText');
  const newText = stringField(input, 'newText');
  if (oldText === undefined || newText === undefined) {
    return 'oldText 与 newText 都必须是字符串。';
  }
  if (oldText === '') {
    return 'oldText 不能为空串：空串在任何文件里都能「匹配」无数次，那不是一次编辑。';
  }
  if (oldText === newText) {
    return 'oldText 与 newText 相同，这次调用不会改变任何内容。';
  }
  const replaceAll = fieldOf(input, 'replaceAll');
  if (replaceAll !== undefined && typeof replaceAll !== 'boolean') {
    return 'replaceAll 必须是布尔值。';
  }
  return { newText, oldText, replaceAll: replaceAll === true };
}

/** 没配可写根即空表——`guardRuntimeWritePath` 对空表一律拒绝（fail-closed）。 */
const EMPTY: RuntimeWriteAccess = { agentHome: '', roots: [] };

export function createEditTool(options: FsWriteOptions = {}): Tool {
  const runtime: RuntimeWriteAccess =
    options.runtimeWrite === undefined ? EMPTY : assertRuntimeWriteAccess(options.runtimeWrite);
  return {
    description:
      '精确匹配替换某个文件的一个片段；必须先读过该文件，且多处匹配时需显式声明全量替换。' +
      '缺省改工作区；scope=runtime 则改运行时开放出来的那几个目录（如主题）。',
    inputSchema: SCHEMA,
    name: 'Edit',
    security: fileSecurity('write', 'write', (requested, context) =>
      guardRuntimeWritePath(runtime, requested, context.resolver),
    ),
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      // **模式闸排在所有路径判定之前**，与 `Write` 同一条判定（见 `guardWriteMode`）。
      const forbidden = guardWriteMode(context.policy, 'Edit', context.callApproval);
      if (forbidden !== undefined) {
        return forbidden;
      }
      const scope = runtimeScopeField(input);
      if (scope === null) {
        return toolFailure('invalid-input', 'scope 只能是 workspace / runtime 之一。');
      }
      const guarded =
        scope === 'runtime'
          ? guardRuntimeWritePath(runtime, fieldOf(input, 'path'), context.resolver)
          : guardWritePath(context, fieldOf(input, 'path'));
      if (guarded.kind === 'rejected') {
        return guarded.result;
      }
      const parsed = parseInput(input);
      if (typeof parsed === 'string') {
        return toolFailure('invalid-input', parsed);
      }
      if (!context.ledger.hasRead(guarded.path)) {
        return toolFailure(
          'file-not-read',
          `本次运行中尚未读取过 ${guarded.path}，编辑已拒绝。请先用 Read 读取它。` +
            '凭记忆改写是错误的首要来源，这条约束把错误面积限制在一个片段之内。',
        );
      }

      /*
       * **走字节，不走 `readFile`**——这一条不是绕远路，是这条路与别处的差别：
       * `Edit` 是整份读、整份写回，因此它需要比"正文"多一样东西，即**原文件开头
       * 有没有那个编码标记**。拿一个已经剥干净的字符串是还不出来的，而还不出来的
       * 后果是一次改一行的编辑顺手把文件的 BOM 删掉——`.ps1` 在 Windows PowerShell
       * 5.1 下会因此被按 GBK 解析，`.csv` 在 Excel 里会因此全是乱码。
       * 完整论证在 `../store/text.ts` 的 `decodeText` 上。
       */
      let contents: string;
      let bom: string;
      try {
        const decoded = decodeText(await context.fs.readBytes(guarded.path));
        contents = decoded.text;
        bom = decoded.bom;
      } catch (error) {
        return toolFailure('read-failed', `读取失败：${messageOf(error)}`);
      }

      const matches = countOccurrences(contents, parsed.oldText);
      if (matches === 0) {
        const candidates = renderCandidates(findClosestSnippets(contents, parsed.oldText));
        return toolFailure(
          'no-match',
          `oldText 在 ${guarded.path} 中没有出现（精确匹配，不做空白归一）。\n${candidates}`,
        );
      }
      if (matches > 1 && !parsed.replaceAll) {
        return toolFailure(
          'multiple-matches',
          `oldText 在 ${guarded.path} 中出现了 ${matches} 次。` +
            '要全部替换请显式传 replaceAll=true；只想改其中一处，请把 oldText 扩到足以唯一定位。',
        );
      }

      /*
       * **replacement 传函数，不传字符串。**
       *
       * `String.prototype.replace` 即便 pattern 是字符串，replacement 里的 `$` 仍按
       * 替换模式解释：`$&` 是匹配本身、`$'` 是匹配之后的全部内容、`$1` 是捕获组。
       * 实测 `'abc'.replace('b', "x$'y")` 得到 `'axcyc'`——凭空多出一个 `c`。而
       * `replaceAll` 那条路走 `split/join`，**没有**这个行为：同一次编辑加不加
       * `replaceAll` 结果不同，这本身就说明有一条是错的。
       *
       * 触发它不需要任何刁钻输入（`$'\n'` 是 bash 的 ANSI-C 引用，`$1` / `$&` 在
       * sed 与正则代码里到处都是），而后果是**静默写坏文件**：工具报成功，盘上的
       * 内容与模型给的不是一回事。传函数是唯一一处让 `newText` 恒为字面量的写法。
       */
      const next = parsed.replaceAll
        ? contents.split(parsed.oldText).join(parsed.newText)
        : contents.replace(parsed.oldText, () => parsed.newText);
      try {
        // 原样贴回去：**编辑一行不该改掉这个文件的编码标记**。
        await context.fs.writeFile(guarded.path, bom + next);
      } catch (error) {
        return toolFailure('write-failed', `写入失败：${messageOf(error)}`);
      }

      context.ledger.markRead(guarded.path);
      return { ok: true, output: `已替换 ${matches} 处，文件：${guarded.path}。` };
    },
  };
}
