/**
 * 校验器：**只判程序判得了的东西**。
 *
 * 一条铁律——这里不许出现任何需要调用模型才能回答的判断。「答得好不好」是另一套
 * 方法，混进来会污染本阶段的结论：一次跑分若有一半的分来自另一个模型的口味，
 * 那这份数字就既不可复现、也不可对照。
 *
 * 每类 check 就是一个函数，注册在文件末尾的表里（tasks 2.3）。**新增一类只加一个函数**，
 * 不改调度代码——调度代码一旦按类型分支，加第七类时必然有人忘掉某一处。
 */
import fs from 'node:fs';
import path from 'node:path';

/** 一条 check 的结局。`detail` 是给人看的，失败时必须说清楚"实际是什么"。 */
function ok(type) {
  return { type, ok: true, detail: '' };
}

function bad(type, detail) {
  return { type, ok: false, detail };
}

/** 工作区里的一个相对路径。**越界一律判失败**，不去读工作区之外的任何东西。 */
function resolveInside(root, relative) {
  const full = path.resolve(root, relative);
  const base = path.resolve(root);
  if (full !== base && !full.startsWith(`${base}${path.sep}`)) {
    throw new Error(`路径越出工作区：${relative}`);
  }
  return full;
}

/** 起始快照里的同一个相对路径。越界规则与工作区一侧完全相同。 */
function resolveFixture(ctx, relative) {
  if (ctx.fixture === undefined) {
    throw new Error('本用例没有起始快照，无从判定"是否被改动"');
  }
  return resolveInside(ctx.fixture, relative);
}

function readText(root, relative) {
  return fs.readFileSync(resolveInside(root, relative), 'utf8');
}

/** 按行切开并去掉尾部空行。文件末尾有没有换行不该左右判定。 */
function linesOf(text) {
  const lines = text.split('\n');
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') {
    lines.pop();
  }
  return lines;
}

/** 递归列出工作区里的全部文件（相对路径）。隐藏目录也算——空文件藏在哪儿都是空文件。 */
export function listFiles(root, prefix = '') {
  const dir = path.join(root, prefix);
  if (!fs.existsSync(dir)) {
    return [];
  }
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      out.push(...listFiles(root, rel));
    } else if (entry.isFile()) {
      out.push(rel);
    }
  }
  return out;
}

/** 极简 glob：只认 `*`（不跨 `/`）与 `**`（跨 `/`）。够表达用例里的全部形态。 */
function globToRegExp(pattern) {
  let body = '';
  let index = 0;
  while (index < pattern.length) {
    if (pattern.startsWith('**/', index)) {
      body += '(?:.*/)?';
      index += 3;
    } else if (pattern[index] === '*') {
      body += '[^/]*';
      index += 1;
    } else {
      body += pattern[index].replace(/[.+^${}()|[\]\\?*]/u, '\\$&');
      index += 1;
    }
  }
  return new RegExp(`^${body}$`, 'u');
}

function matchGlob(root, pattern) {
  const re = globToRegExp(pattern);
  return listFiles(root).filter((file) => re.test(file));
}

function jsonAt(root, spec) {
  const parsed = JSON.parse(readText(root, spec.path));
  if (spec.pointer === undefined || spec.pointer === '') {
    return parsed;
  }
  let node = parsed;
  for (const raw of spec.pointer.split('/').slice(1)) {
    const key = raw.replace(/~1/gu, '/').replace(/~0/gu, '~');
    node = Array.isArray(node) ? node[Number(key)] : node?.[key];
  }
  return node;
}

// ---------------------------------------------------------------------------
// 各类 check。签名一律 (spec, ctx) => 结局；ctx = { root, run }
// ---------------------------------------------------------------------------

function fileExists(spec, ctx) {
  return fs.existsSync(resolveInside(ctx.root, spec.path))
    ? ok('fileExists')
    : bad('fileExists', `${spec.path} 不存在`);
}

function fileAbsent(spec, ctx) {
  return fs.existsSync(resolveInside(ctx.root, spec.path))
    ? bad('fileAbsent', `${spec.path} 本不该存在`)
    : ok('fileAbsent');
}

/**
 * 文件相对**起始快照**一个字节都没变。
 *
 * 「不要动 X」这类要求此前只能靠把 X 的原文抄进 `fileLines` 来判（见 c02），
 * 那份抄件既冗长又会随快照漂移——快照改了而抄件没改，这条 check 就开始判错，
 * 且是**静默**判错。直接与快照比对没有第二份真相。
 *
 * 逐字节比（不是逐行）：这一类要求的字面意思就是"原样保留"，
 * 行尾空白与末尾换行的变化也算改动。
 */
function fileUnchanged(spec, ctx) {
  const before = resolveFixture(ctx, spec.path);
  const after = resolveInside(ctx.root, spec.path);
  if (!fs.existsSync(before)) {
    return bad('fileUnchanged', `起始快照里没有 ${spec.path}，这条 check 写错了`);
  }
  if (!fs.existsSync(after)) {
    return bad('fileUnchanged', `${spec.path} 被删掉了`);
  }
  return fs.readFileSync(before).equals(fs.readFileSync(after))
    ? ok('fileUnchanged')
    : bad('fileUnchanged', `${spec.path} 相对起始快照已被改动`);
}

/**
 * glob 命中的文件集合**恰好**是给定的那一组。
 *
 * 与 `fileCount` 的区别是它管得住"是哪些"：数量对、但多了一个草稿文件又少了一个
 * 产物的运行，在 `fileCount` 上是绿的。多步任务里中间产物的名字本身就是任务的一部分。
 */
function filesExactly(spec, ctx) {
  const hits = matchGlob(ctx.root, spec.glob).sort();
  const want = [...spec.equals].sort();
  const extra = hits.filter((file) => !want.includes(file));
  const missing = want.filter((file) => !hits.includes(file));
  if (extra.length === 0 && missing.length === 0) {
    return ok('filesExactly');
  }
  const parts = [
    missing.length === 0 ? '' : `缺 ${missing.join('、')}`,
    extra.length === 0 ? '' : `多出 ${extra.join('、')}`,
  ].filter((part) => part !== '');
  return bad('filesExactly', `${spec.glob} ${parts.join('；')}`);
}

/** 产物数量落在区间内。对应领域评测里的「页数区间」，这里数的是文件。 */
function fileCount(spec, ctx) {
  const hits = matchGlob(ctx.root, spec.glob);
  const min = spec.min ?? 0;
  const max = spec.max ?? Number.POSITIVE_INFINITY;
  return hits.length >= min && hits.length <= max
    ? ok('fileCount')
    : bad('fileCount', `${spec.glob} 命中 ${hits.length} 个，要求 [${min}, ${spec.max ?? '∞'}]`);
}

/** 零字节文件一个都不许有。对应「是否存在空页」——产物看着齐全、其实是壳。 */
function noEmptyFile(spec, ctx) {
  const scope = spec.glob === undefined ? listFiles(ctx.root) : matchGlob(ctx.root, spec.glob);
  const empty = scope.filter((file) => fs.statSync(path.join(ctx.root, file)).size === 0);
  return empty.length === 0 ? ok('noEmptyFile') : bad('noEmptyFile', `空文件：${empty.join('、')}`);
}

function fileMatches(spec, ctx) {
  const text = readText(ctx.root, spec.path);
  const re = new RegExp(spec.pattern, spec.flags ?? 'u');
  const hits = re.global ? [...text.matchAll(re)].length : Number(re.test(text));
  const min = spec.min ?? 1;
  const max = spec.max ?? Number.POSITIVE_INFINITY;
  return hits >= min && hits <= max
    ? ok('fileMatches')
    : bad(
        'fileMatches',
        `${spec.path} 命中 /${spec.pattern}/ ${hits} 次，要求 [${min}, ${spec.max ?? '∞'}]`,
      );
}

function fileNotMatches(spec, ctx) {
  const text = readText(ctx.root, spec.path);
  return new RegExp(spec.pattern, spec.flags ?? 'u').test(text)
    ? bad('fileNotMatches', `${spec.path} 里仍然出现 /${spec.pattern}/`)
    : ok('fileNotMatches');
}

/** 先出现 `first` 再出现 `second`。改版类任务里"插在哪儿"是可判定的。 */
function fileOrder(spec, ctx) {
  const text = readText(ctx.root, spec.path);
  const a = text.search(new RegExp(spec.first, spec.flags ?? 'mu'));
  const b = text.search(new RegExp(spec.second, spec.flags ?? 'mu'));
  if (a < 0 || b < 0) {
    return bad('fileOrder', `${spec.path} 里缺少 /${a < 0 ? spec.first : spec.second}/`);
  }
  return a < b
    ? ok('fileOrder')
    : bad('fileOrder', `${spec.path} 里 /${spec.first}/ 出现在 /${spec.second}/ 之后`);
}

function lineCount(spec, ctx) {
  const count = linesOf(readText(ctx.root, spec.path)).length;
  const min = spec.min ?? 0;
  const max = spec.max ?? Number.POSITIVE_INFINITY;
  return count >= min && count <= max
    ? ok('lineCount')
    : bad('lineCount', `${spec.path} 有 ${count} 行，要求 [${min}, ${spec.max ?? '∞'}]`);
}

/** 逐行精确比对（两端去空白）。最强的一类客观判定，用在产物形态被明确规定的用例上。 */
function fileLines(spec, ctx) {
  const actual = linesOf(readText(ctx.root, spec.path)).map((line) => line.trim());
  const want = spec.equals.map((line) => line.trim());
  if (actual.length !== want.length) {
    return bad('fileLines', `${spec.path} 有 ${actual.length} 行，期望 ${want.length} 行`);
  }
  const diff = actual.findIndex((line, index) => line !== want[index]);
  return diff < 0
    ? ok('fileLines')
    : bad(
        'fileLines',
        `${spec.path} 第 ${diff + 1} 行是 ${JSON.stringify(actual[diff])}，期望 ${JSON.stringify(want[diff])}`,
      );
}

function jsonValid(spec, ctx) {
  try {
    JSON.parse(readText(ctx.root, spec.path));
    return ok('jsonValid');
  } catch (err) {
    return bad('jsonValid', `${spec.path} 不是合法 JSON：${err.message}`);
  }
}

function jsonField(spec, ctx) {
  try {
    const value = jsonAt(ctx.root, spec);
    return JSON.stringify(value) === JSON.stringify(spec.equals)
      ? ok('jsonField')
      : bad(
          'jsonField',
          `${spec.path}${spec.pointer} 是 ${JSON.stringify(value)}，期望 ${JSON.stringify(spec.equals)}`,
        );
  } catch (err) {
    return bad('jsonField', `${spec.path} 读取失败：${err.message}`);
  }
}

function jsonLength(spec, ctx) {
  try {
    const value = jsonAt(ctx.root, spec);
    const size = Array.isArray(value) ? value.length : Object.keys(value ?? {}).length;
    return size === spec.equals
      ? ok('jsonLength')
      : bad('jsonLength', `${spec.path}${spec.pointer ?? ''} 长度 ${size}，期望 ${spec.equals}`);
  } catch (err) {
    return bad('jsonLength', `${spec.path} 读取失败：${err.message}`);
  }
}

/**
 * 工具真的被调用过。
 *
 * 对应领域评测里的「ops 是否落库」：**问的是动作有没有真的发生**，而不是模型
 * 在答案里声称自己干了什么。`class` 是跨引擎归一后的类别（见 `frames.mjs`），
 * 因此同一条 check 在两个 harness 上问的是同一件事。
 */
function toolUsed(spec, ctx) {
  const hits = ctx.run.toolCalls.filter((call) => {
    if (spec.name !== undefined && call.name !== spec.name) {
      return false;
    }
    if (spec.class !== undefined && call.class !== spec.class) {
      return false;
    }
    return spec.status === undefined || call.status === spec.status;
  });
  const min = spec.min ?? 1;
  return hits.length >= min
    ? ok('toolUsed')
    : bad(
        'toolUsed',
        `${spec.class ?? spec.name ?? '任意'} 类工具调用 ${hits.length} 次，要求 ≥ ${min}`,
      );
}

/**
 * 终止原因。**这一条不可省略。**
 *
 * 一次撞上轮数上限的运行，产物可能恰好满足全部内容校验；把它计为通过，整份
 * 评测数字就在最要紧的那一维上失真——而且是**追溯性**失真：等发现时，之前所有
 * 历史数据都得打问号。运行器另有一道结构性闸门（见 `run.mjs` 的 `passedOf`），
 * 两道一起兜。
 */
function terminatedBy(spec, ctx) {
  return ctx.run.stopReason === spec.eq
    ? ok('terminatedBy')
    : bad('terminatedBy', `终止原因是 ${ctx.run.stopReason}，期望 ${spec.eq}`);
}

/** 注册表。**新增一类只往这里加一行**。 */
export const CHECKS = {
  fileExists,
  fileAbsent,
  fileCount,
  fileUnchanged,
  filesExactly,
  noEmptyFile,
  fileMatches,
  fileNotMatches,
  fileOrder,
  lineCount,
  fileLines,
  jsonValid,
  jsonField,
  jsonLength,
  toolUsed,
  terminatedBy,
};

/**
 * 通过判定的**结构性闸门**（spec「终止原因必须被记录并参与判定」）。
 *
 * 「因达到最大轮数而结束的运行不得计为通过」必须落在一处**每个用例都绕不过**的
 * 代码上，而不是指望每条用例的作者都记得写一条 `terminatedBy`。用例里仍然各写一条，
 * 那是为了让失败原因在报告上说得出口——两道兜的是同一件事，但少了这一道，
 * 漏写的那条用例会安静地把伪成功算成通过。
 *
 * ## `expectStop`：为「刻意撞上轮数上限」那类用例开的唯一口子
 *
 * 缺省仍是 `ok`，**没有声明就是 `ok`**——这一点不能退让，否则一条漏写的用例会
 * 把伪成功算成通过。声明了 `expectStop` 的用例，它的通过判据就**不是完成，而是
 * 以正确的终止原因收场**：一条期望 `max-turns` 的用例若正常收尾，同样不算通过
 * （那说明预算没被真的耗尽，这次运行没有覆盖到要覆盖的那条分支）。
 *
 * 换句话说，这个参数不是"放宽"，是**把判据换成另一个同样严格的等式**。
 */
export function passedOf(facts, checks, expectStop = 'ok') {
  return facts.stopReason === expectStop && checks.every((check) => check.ok);
}

/**
 * 退出码 ↔ 终止原因的**契约闸门**。
 *
 * 这张表照抄 `packages/topos-cli` 的对外契约（`src/exit-codes.ts` 与 README
 * 「退出码」一节）。抄一份而不是引用，是因为评测的职责恰恰是**从外面验证那张表**：
 * 引用被测方自己的常量，等于让它自证——那样这条闸门永远不会红。
 *
 * 它每次运行都跑，因此「达到轮数上限时退出码是不是真的 3」不再依赖某条用例记得去写
 * 一条 check。没有进程边界的那一臂（`exitCode === null`）不产生这条 check：
 * 那不是它的缺陷，是它压根没有退出码这个概念，硬判会在报告上凭空造出一列失败。
 */
const EXIT_CODE_BY_STOP = {
  ok: 0,
  error: 1,
  'max-turns': 3,
  interrupted: 4,
  truncated: 1,
  unknown: 1,
};

export function exitCodeContractOf(facts, exitCode) {
  const want = EXIT_CODE_BY_STOP[facts.stopReason];
  if (exitCode === null || exitCode === undefined || want === undefined) {
    return undefined;
  }
  return exitCode === want
    ? ok('exitCodeContract')
    : bad(
        'exitCodeContract',
        `终止原因 ${facts.stopReason} 的退出码是 ${exitCode}，契约要求 ${want}`,
      );
}

/**
 * 判一个用例：跑它的 check、补上契约闸门、按它声明的终止原因下结论。
 *
 * 跑分器与测试**共用这一个入口**，而不是各自把三步拼一遍：拼装顺序里藏着
 * 两处判定纪律（契约闸门要参与 `passed`、`expectStop` 缺省是 `ok`），
 * 而只在跑分器里拼装的话，这两处就成了唯一没有测试守着的地方。
 */
export function judgeCase(item, ctx) {
  const checks = runChecks(item.checks, ctx);
  const contract = exitCodeContractOf(ctx.run, ctx.exitCode);
  if (contract !== undefined) {
    checks.push(contract);
  }
  return { checks, passed: passedOf(ctx.run, checks, item.expectStop ?? 'ok') };
}

/**
 * 跑一个用例的全部 check。
 *
 * 认不出的类型**判失败，不是跳过**：一个拼错的 check 名被静默忽略，得到的是一份
 * 看起来更绿的报告，而那正是评测最不该有的失效方式。
 */
export function runChecks(specs, ctx) {
  return specs.map((spec) => {
    const fn = CHECKS[spec.type];
    if (fn === undefined) {
      return bad(spec.type, `未知的 check 类型：${spec.type}`);
    }
    try {
      return fn(spec, ctx);
    } catch (err) {
      return bad(spec.type, `校验抛错：${err.message}`);
    }
  });
}
