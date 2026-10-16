/**
 * `Read`：读工作区内的文件（design D5），以及**只读地**读运行时自己记下的东西。
 *
 * 三个决定：
 *
 *  - **返回原文，不加行号前缀。** `Edit` 做的是精确匹配，模型手里拿的必须就是
 *    文件里的字节；给它一份带装饰的副本，它照抄回来的 `oldText` 永远匹配不上。
 *  - **读过即登记**，登记的是解析后的真实路径（见 `ledger.ts`）。
 *  - **`scope: 'runtime'` 那条路不登记**：登记册是「先读后写」的记忆，而这条路上
 *    没有配套的写入。登记它等于在册子里留下一条永远兑不了现的凭据。
 *
 * ## 为什么运行日志也从这里读
 *
 * 与扩展资产子文件同一个形状：会话日志住在 `<ws>/sessions`，
 * 而可写边界是 `<ws>/files`——两者平级，日志**本来就**在边界之外，而且那是刻意的
 * （`scope/workspace.ts` 的 `assertKeepsLogsOutside`：agent 能改自己的历史，改过之后
 * 没有任何地方看得出来）。
 *
 * 因此修法是给它一条**只读**的路，不是把可写边界撕开。开放哪些目录由
 * `runtimeReadableRoots(scope)` 单点派生，装配点不自己填列表——`<home>/config.json`
 * 里的明文密钥被挡住，靠的是「它从来没被包含进来」，不是一条点名它的黑名单。
 */
import path from 'node:path';

import {
  assertReadableRoots,
  guardReadPath,
  guardReadablePath,
  messageOf,
  type PathGuardOutcome,
} from './guard.js';
import { FS_SCOPES, runtimeScopeField } from './fs-scope.js';
import {
  fieldOf,
  toolFailure,
  type Tool,
  type ToolContext,
  type ToolInputSchema,
  type ToolResult,
} from './types.js';
import { fileSecurity } from './security.js';
import { modelImageTypeOf, readImageResult } from './image-read.js';

export { MAX_READ_IMAGE_BYTES } from './image-read.js';

const BASE_DESCRIPTION =
  '读取某个文件的内容，可按行偏移与行数截取。缺省读工作区；' +
  'scope=runtime 读运行时目录里开放出来的那几个（会话日志等）。';

/** 主模型接受图像时描述多出的那半句。 */
const IMAGE_SENTENCE = 'PNG / JPEG / GIF / WebP 图片返回图像本身，忽略 offset 与 limit。';

/** 读不出来时最多列几个同根文件。列全等于把一个上百会话的目录整个倒进上下文。 */
const LISTING_LIMIT = 40;

const SCHEMA: ToolInputSchema = {
  properties: {
    limit: { description: '最多读取的行数，缺省读到文件末尾。', type: 'integer' },
    offset: { description: '起始行号，从 1 起，缺省 1。', type: 'integer' },
    path: {
      description: '文件路径，可相对可绝对；相对路径以所选 scope 的根为基准。',
      type: 'string',
    },
    scope: {
      description:
        `读哪一片：${FS_SCOPES.join(' / ')}，缺省 workspace。` +
        'runtime 是运行时目录里开放出来的那几个（会话日志等）。',
      enum: [...FS_SCOPES],
      type: 'string',
    },
  },
  required: ['path'],
  type: 'object',
};

export interface ReadToolOptions {
  /**
   * `scope: 'runtime'` 放行的目录，由 `runtimeReadableRoots(scope)` 派生。
   *
   * **缺省为空即那条路一律拒绝**（fail-closed）：不给就没有任何路径走得通，
   * 而不是悄悄退回工作区边界去读一个同名文件。
   */
  readonly readableRoots?: readonly string[] | undefined;
  /**
   * 主模型接受图像输入。只决定**描述**里有没有「图片返回图像」那半句；执行时的判据是
   * `ToolContext.imageInput`，两者由组合根从同一个档案事实取值。
   */
  readonly imageInput?: boolean | undefined;
}

/** 可选的正整数字段：给了就必须是正整数，「给了个 0」是入参错误而不是缺省。 */
function positiveIntegerField(
  input: unknown,
  name: string,
): { readonly ok: true; readonly value: number | undefined } | { readonly ok: false } {
  const raw = fieldOf(input, name);
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw <= 0) {
    return { ok: false };
  }
  return { ok: true, value: raw };
}

function slice(contents: string, offset: number | undefined, limit: number | undefined): string {
  if (offset === undefined && limit === undefined) {
    return contents;
  }
  const lines = contents.split('\n');
  const from = (offset ?? 1) - 1;
  const to = limit === undefined ? lines.length : from + limit;
  const picked = lines.slice(from, to);
  // 切片一律以换行收尾：模型据此看得出「这不是文件末尾」，而不是误以为最后一行没换行。
  return picked.length === 0 ? '' : `${picked.join('\n')}\n`;
}

/**
 * 这份内容看着像不像二进制。
 *
 * **只看开头一截**：判它是不是文本不需要读完，而一个几十兆的压缩包全扫一遍纯属浪费。
 * NUL 是最省事也最准的那一条——合法的 UTF-8 文本里不会有它。
 */
function looksBinary(bytes: Uint8Array): boolean {
  const span = Math.min(bytes.byteLength, 8_192);
  for (let index = 0; index < span; index += 1) {
    if (bytes[index] === 0) {
      return true;
    }
  }
  return false;
}

/**
 * 只读根里到底有哪些文件，按相对路径给，列不出来就空表。
 *
 * 与受限子文件读取同一个道理：只说「没有」，模型只会把同一个不存在的路径再拼一遍。
 */
async function listingHint(roots: readonly string[], context: ToolContext): Promise<string> {
  const names: string[] = [];
  for (const root of roots) {
    try {
      const entries = await context.fs.listFiles(root);
      names.push(...entries.map((entry) => path.relative(root, entry.path)));
    } catch {
      // 列不出来不该变成一次失败：读失败本身才是要报的事。
    }
  }
  if (names.length === 0) {
    return '';
  }
  const shown = names.sort().slice(0, LISTING_LIMIT);
  const more =
    names.length > shown.length ? `（另有 ${names.length - shown.length} 个未列出）` : '';
  return `这几个只读目录里有：${shown.join('、')}${more}。`;
}

export function createReadTool(options: ReadToolOptions = {}): Tool {
  const readableRoots = assertReadableRoots(options.readableRoots ?? []);
  return {
    description: `${BASE_DESCRIPTION}${options.imageInput === true ? IMAGE_SENTENCE : ''}`,
    inputSchema: SCHEMA,
    name: 'Read',
    security: fileSecurity('read', 'read', (requested, context) =>
      guardReadablePath(readableRoots, requested, context.resolver),
    ),
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      const scope = runtimeScopeField(input);
      if (scope === null) {
        return toolFailure('invalid-input', `scope 只能是 ${FS_SCOPES.join(' / ')} 之一。`);
      }
      const guarded: PathGuardOutcome =
        scope === 'runtime'
          ? guardReadablePath(readableRoots, fieldOf(input, 'path'), context.resolver)
          : guardReadPath(context, fieldOf(input, 'path'));
      if (guarded.kind === 'rejected') {
        return guarded.result;
      }
      const offset = positiveIntegerField(input, 'offset');
      const limit = positiveIntegerField(input, 'limit');
      if (!offset.ok || !limit.ok) {
        return toolFailure('invalid-input', 'offset 与 limit 必须是正整数（行号从 1 起）。');
      }

      let bytes: Uint8Array;
      try {
        bytes = await context.fs.readBytes(guarded.path);
      } catch (error) {
        const hint = scope === 'runtime' ? await listingHint(readableRoots, context) : '';
        return toolFailure('read-failed', `读取失败：${messageOf(error)}。${hint}`);
      }
      /*
       * **二进制要响亮地失败**，不许吐一堆替换字符。
       *
       * 用户上传进来的多半是截图、PDF、压缩包，而按 UTF-8 解码之后它们是几千个
       * `\ufffd`。模型看不出那是什么，只会当成"文件内容"接着往下推——**没有任何
       * 一处报错**。这类失败最贵：它不是报错，是给了一个假答案。
       *
       * 判据是 NUL 字节，与 `Grep` 那边同一条启发（`search-fs.ts` 的「含 NUL 的
       * 文件不出现在命中里」）。两处用同一条规矩，用户才不会遇到"搜得到却读不了"。
       */
      const imageType = context.imageInput === true ? modelImageTypeOf(bytes) : undefined;
      if (imageType !== undefined) {
        const image = await readImageResult(guarded.path, bytes, imageType, context);
        if (image.ok) {
          context.ledger.markRead(guarded.path);
        }
        return image;
      }
      if (looksBinary(bytes)) {
        return toolFailure(
          'read-failed',
          `${guarded.path} 是二进制文件（${String(bytes.byteLength)} 字节），按文本读不了。` +
            '若要基于它产出，用命令行工具处理它，或让用户说明它是什么。',
        );
      }
      const contents = new TextDecoder().decode(bytes);

      /*
       * 即便只读了一个片段也登记：约束要挡的是「凭记忆改写」，不是「没读全」。
       * 真正把错误面积收窄到一个片段的是精确匹配，不是这本册子。
       *
       * **runtime 那条路同样登记。** 此前它不登记，理由是"那片没有配套的写入，
       * 登记等于留一张兑不了现的凭据"——而现在其中几个目录（主题）是可写的，
       * 不登记就意味着模型永远覆盖不了一份既有主题：`Write` 会说"你没读过它"，
       * 而它刚刚读过。放行与否始终由 `guardRuntimeWritePath` 决定，不由这本册子决定。
       */
      context.ledger.markRead(guarded.path);
      // 全文原样返回，截断交给 `tools.post-execute` 上的溢出策略。
      return { ok: true, output: slice(contents, offset.value, limit.value) };
    },
  };
}
