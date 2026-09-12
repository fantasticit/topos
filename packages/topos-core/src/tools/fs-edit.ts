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

/** 行尾只有这两种形态值得分辨；孤立的 `\r`（老 Mac）不在本仓的输入面上。 */
type Eol = '\r\n' | '\n';

/**
 * 这份文件的行尾**是不是只有一种**。混着两种即 `undefined`。
 *
 * 判据是数出来的，不是看第一行：一份 CRLF 文件里混进一行 LF 是真实存在的形态
 * （两个人用不同编辑器改过同一个文件），而那时 `\n` → `\r\n` 不再是双射——
 * 归一会把 `oldText` 匹配到模型没看见的那一段上。**判不出就不归一**，
 * 与本层别处同规矩。
 *
 * 一行都没有（整份文件不含换行）同样返回 `undefined`：那时无从判断，也无需归一
 * ——不含换行的 `oldText` 精确匹配本来就成立。
 */
function soleEol(text: string): Eol | undefined {
  let total = 0;
  let crlf = 0;
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) {
    total += 1;
    if (at > 0 && text[at - 1] === '\r') {
      crlf += 1;
    }
  }
  if (total === 0) {
    return undefined;
  }
  if (crlf === total) {
    return '\r\n';
  }
  return crlf === 0 ? '\n' : undefined;
}

/** 把一段文本的行尾统一成 `eol`。两个方向都要有——模型两种都写得出来。 */
function toEol(text: string, eol: Eol): string {
  return eol === '\r\n' ? text.replaceAll(/\r?\n/gu, '\r\n') : text.replaceAll('\r\n', '\n');
}

/** 给人读的名字。回话里写 `\r\n` 只会让模型以为那是要它照抄的字面量。 */
function eolName(eol: Eol): string {
  return eol === '\r\n' ? 'CRLF' : 'LF';
}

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

/** 一次定位的结果：**真正拿去替换的那个针**、命中几处、以及要不要说一句。 */
interface Located {
  readonly needle: string;
  readonly matches: number;
  /** 归一过才非空。空串拼进回话里不留痕迹，省掉调用点一个 `if`。 */
  readonly alignedNote: string;
}

/**
 * 找 `oldText`：**先逐字节精确找一遍**，一处都没有时才按文件的行尾对齐重试。
 *
 * 顺序是要害。反过来（先归一再找）会让一件今天成立的事悄悄改掉语义：一份 LF 文件里
 * 精确匹配得上的 `oldText`，归一之后可能匹配到**另一个数量**的位置。先精确、
 * 只在零匹配时回退，于是**精确匹配得上的每一次调用逐字与从前相同**——
 * 这是本次改动承诺的全部范围，Unix 侧一个字节都没动。
 */
function locate(contents: string, oldText: string, eol: Eol | undefined): Located {
  const exact = countOccurrences(contents, oldText);
  if (exact > 0 || eol === undefined) {
    return { needle: oldText, matches: exact, alignedNote: '' };
  }
  const aligned = toEol(oldText, eol);
  if (aligned === oldText) {
    return { needle: oldText, matches: 0, alignedNote: '' };
  }
  const matches = countOccurrences(contents, aligned);
  return matches === 0
    ? { needle: oldText, matches: 0, alignedNote: '' }
    : {
        needle: aligned,
        matches,
        alignedNote: `（oldText 的行尾已按该文件的 ${eolName(eol)} 对齐）`,
      };
}

/**
 * 零匹配那一刻，**关于行尾还能说的那一句**。
 *
 * 两种情形要分开说，因为模型的下一步完全不同：
 *
 *  - **混行尾**：工具没有归一，而且不会归一。它要么照抄候选片段（那里带着真实的
 *    `\r`），要么把这个文件的行尾先理顺。只说"没找到"的话它只会把同一段再交一遍。
 *  - **行尾一致但归一也没救回来**：那就是真的不在这个文件里，别让它继续往行尾上猜。
 *
 * 行尾无关的零匹配（`oldText` 根本不含换行）一个字都不说——那一句在那里是噪声。
 */
function eolHint(contents: string, oldText: string, eol: Eol | undefined): string {
  if (!oldText.includes('\n')) {
    return '';
  }
  if (eol === undefined) {
    return contents.includes('\n')
      ? '这个文件混着 CRLF 与 LF 两种行尾，因此没有替你按行尾对齐——那时对齐会匹配到另一处。' +
          '请照抄下面的候选片段。'
      : '';
  }
  return `已按该文件的 ${eolName(eol)} 行尾对齐后重试，仍然没有匹配——差的不是行尾。`;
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

      /*
       * **行尾按这个文件的来**（`topos-windows-tool-stability` D1）。
       *
       * Windows 上落盘的文件行尾是 `\r\n`，而模型交上来的 `oldText` 几乎总是只带
       * `\n`——它看到的那几行正是本仓自己剔过 `\r` 的（`search-fs.ts` 明写着
       * 「那个 `\r` 进了模型上下文只会变成噪声」）。于是**任何跨行的编辑在 CRLF
       * 文件上必然零匹配**，而报出去的只有一句"没找到"。两处口径不一致，不一致的
       * 那一次不报错。
       *
       * 这**不是**文件头禁掉的那种空白归一：行尾之外的空白一个字都没松，
       * 而在一份行尾一致的文件里 `\n` 与 `\r\n` 之间是双射——换过去之后匹配到
       * 哪一段一个字都不会变。混行尾的文件不做（`soleEol` 返回 `undefined`）。
       */
      const eol = soleEol(contents);
      const found = locate(contents, parsed.oldText, eol);
      if (found.matches === 0) {
        const candidates = renderCandidates(findClosestSnippets(contents, parsed.oldText));
        return toolFailure(
          'no-match',
          `oldText 在 ${guarded.path} 中没有出现（精确匹配，不做空白归一）。` +
            `${eolHint(contents, parsed.oldText, eol)}\n${candidates}`,
        );
      }
      const matches = found.matches;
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
      /*
       * **`newText` 无条件跟着文件的行尾走**，不管 `oldText` 有没有归一过。
       *
       * 往一份 CRLF 文件里插一段只带 `\n` 的正文，产出的是**混行尾**：用户的 diff
       * 里整份文件都是改动，而下一次 `Edit` 连归一都不敢做了（`soleEol` 从此返回
       * `undefined`），也就是说这一次编辑会把下一次编辑的退路一起堵掉。
       *
       * 这与 BOM 那一条是同一条纪律的两半：`Edit` 的语义是「改一处，其余一切照旧」，
       * 而这个文件的行尾属于"其余一切"。`Write` 那一侧反过来（整份替换，不贴回
       * 任何既有标记），理由写在 `store/text.ts` 的 `decodeText` 上。
       */
      const replacement = eol === undefined ? parsed.newText : toEol(parsed.newText, eol);
      const next = parsed.replaceAll
        ? contents.split(found.needle).join(replacement)
        : contents.replace(found.needle, () => replacement);
      try {
        // 原样贴回去：**编辑一行不该改掉这个文件的编码标记**。
        await context.fs.writeFile(guarded.path, bom + next);
      } catch (error) {
        return toolFailure('write-failed', `写入失败：${messageOf(error)}`);
      }

      context.ledger.markRead(guarded.path);
      return {
        ok: true,
        // **归一过就说出来**：那是工具替模型做的决定，静默做掉就是一次查不到的改写。
        output: `已替换 ${matches} 处，文件：${guarded.path}。${found.alignedNote}`,
      };
    },
  };
}
