/**
 * **落点这一半，两个工具共用的那一条实现。**
 *
 * `artifact_publish` 与 `artifact_draft` 的差别只有两点：落在哪个目录、进不进资料库。
 * 「落在哪个目录」这件事本身——校验名字、拼路径、过工作区边界、写字节、登记读过——
 * 一个字都不该写两遍。本仓反复吃亏于「同一件事两份实现然后漂移」，而这里漂移的
 * 表现最难发现：其中一个工具悄悄绕过边界判定自己拼路径，只测另一个的用例照样全绿。
 *
 * ## 为什么模型给的是名字而不是路径
 *
 * 旧契约收的是一个**已经存在的工作区路径**，交付因此是两步：先自己 `Write` 到某处，
 * 再指着它发布。第一步就是错的来源——实测「经常写错文件或者漏写文件」。提示词里那句
 * 「最终交付物写进 `out/`」治不了它：那正是**要模型自己记住的路径约定**。
 *
 * 新契约把落点从模型手里整个拿走：它只说「这份东西叫什么、内容是什么」，
 * 往哪儿写由装配决定（`ArtifactRuntimeConfig.outputDir` 改的是装配，不是模型要学的东西）。
 *
 * ## 名字仍然要过两道
 *
 * ## 扩展名不补，但那句话要说出口
 *
 * 实测里模型写入 `book_summary`、随后按 `book_summary.md` 去读，找不到。**原样落盘是对的**
 * ——猜调用方意图是这一层最不该做的事。缺的只是那句话：原说明举的例子带扩展名，
 * 而一个举例只示范了正确形态，排除不掉错误形态。
 *
 * `assertArtifactName` 管**词法**（不能是绝对路径、不能含 `..` 与空段），
 * `guardWritePath` 管**文件系统语义**（realpath 之后仍落在本次运行的可写根内，因此指向
 * 外面的软链同样被拒）。两道都要：前者拦得住 `../../x`，拦不住一条指向工作区外的软链；
 * 后者反过来。少任何一道，「名字」就成了一条可以逃出去的路径。
 */
import { ArtifactError, assertArtifactName } from '../artifact/types.js';

import { guardConfinedReadPath, guardWritePath, messageOf } from '@topos/core/tool-guard';
import type { ToolContext, ToolInputSchema, ToolResult } from '@topos/core';
import { fieldOf, stringField, toolFailure } from '@topos/core/extension';

/**
 * 两个工具共用的那几个入参。**没有 path**——落点不是模型的事。
 *
 * `append` 是「一次说不完」的出路。实测形态：一份 48KB 的交付物，模型必须在一次响应里
 * 把它整个吐进 `contents`，撞上单次输出上限就是截断，截断的 JSON 解析不了，这次调用
 * 整个作废——而且重试必然再次失败，因为那个限制在模型那一侧，不在这里。分段之后每一段
 * 都在上限之内，落点与名字一个字都不用变，路径仍然不在模型手里。
 */
export function landingSchemaProperties(what: string): ToolInputSchema['properties'] {
  return {
    append: {
      description:
        `把这一段接在同名的那份${what}后面，而不是覆盖它（缺省覆盖）。` +
        '内容一次说不完就分几段写，每段都带上它。',
      type: 'boolean',
    },
    contents: { description: `${what}的完整内容。`, type: 'string' },
    name: {
      description:
        `${what}的名称，可含 / 表示层级（如 report/2024/q1.csv）。不是路径，别带 ..。` +
        '扩展名要自己写全，系统按给的名字原样落盘、不会替你补。',
      type: 'string',
    },
  };
}

/**
 * 名字解析出来的落点。
 *
 * **与「写字节」分成两步**，因为有一条路只要落点不要写：`artifact_publish` 收尾时
 * （只给名字、不给内容）要读回盘上那份完整的内容进库。合成一步的话，那条路就只能靠
 * 再写一遍已经在盘上的东西来拿到路径——一次没有任何理由的覆盖，而且它会把并发写进来
 * 的内容盖掉。
 */
export interface ArtifactTarget {
  /** 绝对路径。 */
  readonly path: string;
  /** 相对工作区根的落点，形如 `out/report.md`。**回话里给的是它**，不是绝对路径。 */
  readonly at: string;
  /** 规范化后的名称（`\` 已换成 `/`）。产物记录里存的就是它。 */
  readonly name: string;
}

export interface LandedFile extends ArtifactTarget {
  /**
   * **落盘之后这个文件的完整内容**，不是这一次写进去的那一段。
   *
   * 摘要与入库都认它：追加的场景下"这一次写了什么"根本不是这份产物的身份，拿段内容去
   * 算摘要会得到一个与盘上那份对不上的指纹，而资料库是内容寻址的。
   */
  readonly content: Uint8Array;
  /** 这一次实际写进去的字节数。追加时是这一段的长度，覆盖时与 `content` 等长。 */
  readonly written: number;
  /** 这一次是追加还是覆盖。调用方据它决定进不进资料库。 */
  readonly appended: boolean;
}

export type LandingOutcome =
  | { readonly kind: 'landed'; readonly file: LandedFile }
  | { readonly kind: 'rejected'; readonly result: ToolResult };

export type TargetOutcome =
  | { readonly kind: 'target'; readonly target: ArtifactTarget }
  | { readonly kind: 'rejected'; readonly result: ToolResult };

/**
 * 名字 → 落点，**两道闸一道都不少**。
 *
 * `assertArtifactName` 管**词法**（不能是绝对路径、不能含 `..` 与空段），
 * `guardWritePath` 管**文件系统语义**（realpath 之后仍落在本次运行的可写根内）。
 * 追加与收尾两条路都经这里——绕过去自己拼一次路径的实现，在那两条路上读到的、写到的
 * 都可能是工作区之外的文件，而只测覆盖写的用例照样全绿。
 */
export function resolveArtifactTarget(
  context: ToolContext,
  dir: string,
  input: unknown,
): TargetOutcome {
  let name: string;
  try {
    name = assertArtifactName(stringField(input, 'name'));
  } catch (error) {
    const reason = error instanceof ArtifactError ? error.message : messageOf(error);
    return {
      kind: 'rejected',
      result: toolFailure(
        'invalid-input',
        `${reason}。name 是这份东西的名称，不是路径——落在哪个目录由运行时决定，你不必也不能指定。`,
      ),
    };
  }
  const at = `${dir}/${name}`;
  const guarded = guardWritePath(context, at);
  if (guarded.kind === 'rejected') {
    return { kind: 'rejected', result: guarded.result };
  }
  return { kind: 'target', target: { path: guarded.path, at, name } };
}

/**
 * **本次运行里，哪些名字已经开过头。**
 *
 * 这张表承载的是"这是一次新的分段写入的开头"这个信号。没有它，工具只能去问盘上有没有
 * 那个文件——而那个问题答不了它真正想问的事，于是长出两个静默的误用形态（独立评审实测）：
 *
 *  1. 一份上一轮已完整发布的 `report.md`，这一轮改用几段 `append` 重写 → 盘上变成
 *     「旧全文 + 新全文」，随后被整坨交付出去；
 *  2. 收尾（只给名字）落在一份上一轮的文件上 → 把上一轮的产出当成这一次的交付出去，
 *     还带着这一次的描述与标签，`ok: true`，**没有任何一处会报错**。
 *
 * 第一段 `append` 就是那个信号，**模型本来就必须做这一步**——不新增任何仪式。
 *
 * **作用域是一次装配**：工具由 `createArtifact*Tool` 每次运行各造一份，因此"本次运行"
 * 这个范围是天然的，没有谁需要去清空它。
 *
 * ## 那个范围的粒度，如实记着
 *
 * 「一次运行」是**一次用户提交**，不是整条会话。模型分三段写到一半、这一轮的预算用完，
 * 下一轮用户说"继续"时这张表是空的——那一轮的第一段 `append` 会被判成"新的开头"，
 * 把上一轮那三段**覆盖掉**。
 *
 * 它不是完全静默（回话里报的累计字节会突然变小），但也没有任何一处说"你上一轮写的那些
 * 没了"。这是这个设计的取舍代价：换来的是"盘上有没有那个文件"这个答不对的问题被彻底
 * 绕开。要治的话得把这张表挂到会话作用域上，那是另一次改动。
 */
export interface AppendLedger {
  /** 这个名字在本次运行里已经开过头了吗。 */
  opened(name: string): boolean;
  /** 记下"这个名字从此刻起正在分段写"。 */
  open(name: string): void;
}

export function createAppendLedger(): AppendLedger {
  const names = new Set<string>();
  return {
    opened: (name) => names.has(name),
    open: (name) => {
      names.add(name);
    },
  };
}

/**
 * 追加时该接在什么后面。
 *
 * **本次运行还没开过头，就接在空的后面**——也就是覆盖。理由见 {@link AppendLedger}：
 * 那时盘上那份是上一轮的东西，把新内容接到它后面从来不是任何人要的结果。
 *
 * 开过头之后文件却不在，也当空的：那是本次运行自己刚写的东西被外面删了，重新写出来
 * 比报错有用。
 */
async function appendBase(
  context: ToolContext,
  target: string,
  fresh: boolean,
): Promise<Uint8Array> {
  if (fresh || !(await context.fs.exists(target))) {
    return new Uint8Array(0);
  }
  return context.fs.readBytes(target);
}

function concatBytes(head: Uint8Array, tail: Uint8Array): Uint8Array {
  const joined = new Uint8Array(head.byteLength + tail.byteLength);
  joined.set(head, 0);
  joined.set(tail, head.byteLength);
  return joined;
}

/**
 * 把一份内容落进工作区里的某个约定目录。
 *
 * **先校验再落盘**：一次名字非法的调用不该在盘上留下半个文件，也不该建出目录来。
 *
 * **`append` 只认 `true`**，与 `@topos/plugin-work` 的 `parallelChildren` 同一条判据：
 * 这个键在契约上是"要不要接在后面"，把 `'false'`、`0`、`null` 一律当成"不接"是唯一
 * 不会让人吃惊的读法。
 */
export async function landArtifactFile(
  context: ToolContext,
  dir: string,
  input: unknown,
  ledger: AppendLedger,
): Promise<LandingOutcome> {
  const contents = stringField(input, 'contents');
  if (contents === undefined) {
    return {
      kind: 'rejected',
      result: toolFailure('invalid-input', 'contents 必须是字符串（这份东西的完整内容）。'),
    };
  }
  const resolved = resolveArtifactTarget(context, dir, input);
  if (resolved.kind === 'rejected') {
    return { kind: 'rejected', result: resolved.result };
  }
  const target = resolved.target;
  const appended = fieldOf(input, 'append') === true;
  // **开头由这一刻决定，不看盘。** 见 `AppendLedger`：问盘只能答"有没有文件"，
  // 答不了"这是不是本次运行的一次新分段写入"。
  const fresh = appended && !ledger.opened(target.name);
  const chunk = new TextEncoder().encode(contents);
  /*
   * **读与写分开报。** 合在一个 `try` 里的时候，读失败会被报成
   * 「写入失败：EISDIR…」——错误码与那句话都指着错误的方向，而模型据它决定下一步。
   * 这条路真的到得了：`fs.exists` 对目录返回真，于是同名目录会让读当场抛。
   */
  let content: Uint8Array;
  try {
    content = appended ? concatBytes(await appendBase(context, target.path, fresh), chunk) : chunk;
  } catch (error) {
    return {
      kind: 'rejected',
      result: toolFailure(
        'read-failed',
        `要接着往下写，得先读回已经写下的那部分，而这一步失败了：${messageOf(error)}。` +
          '盘上那份没有被改动。',
      ),
    };
  }
  try {
    await context.fs.writeBytes(target.path, content);
  } catch (error) {
    return {
      kind: 'rejected',
      result: toolFailure('write-failed', `写入失败：${messageOf(error)}`),
    };
  }
  // 刚写出去的文件当然是"已经知道内容"的：登记它，后续 `Edit` / `Write` 覆盖不必再读一遍。
  context.ledger.markRead(target.path);
  // **写成功之后才记**：写失败的那一次没有开成头，下一次仍该从头来。
  if (appended) {
    ledger.open(target.name);
  }
  return {
    kind: 'landed',
    file: { ...target, content, written: chunk.byteLength, appended },
  };
}

/**
 * `artifact_publish` 那一格「内容从哪儿来」的入参说明。
 *
 * **单独在这里而不进 `landingSchemaProperties`**：草稿那件工具不要它。草稿的用途是
 * 「模型自己写工作面」，"从一个已有文件建一份草稿"没有真实场景，多一格只会让模型多一个
 * 要判断的东西。
 */
export function sourcePathSchemaProperty(): ToolInputSchema['properties'] {
  return {
    path: {
      description:
        '这份交付物的内容取自一个**已经存在**的工作区文件时，填它的路径' +
        '（跑命令生成出来的图表、上一步写下的稿子、用户传上来的那一份）。' +
        '与 contents 二选一：内容在你手上就用 contents，内容已经在盘上就用 path，' +
        '不必先把文件读出来再发一遍。' +
        '它只决定内容从哪儿来，交付物叫什么仍然由 name 定、落在哪儿仍由运行时定。',
      type: 'string',
    },
  };
}

/**
 * 从一个已经落盘的文件取内容。
 *
 * **读那一侧同样要过闸**（`guardConfinedReadPath`，与 `@topos/plugin-image-understanding`
 * 读图那条路同一个函数）：只守写那一侧的话，`path` 就成了一条把工作区之外的文件读进
 * 资料库的路——而资料库会被检索、被取回、被展示给用户。
 */
async function contentFromPath(
  context: ToolContext,
  requested: string,
): Promise<{ readonly content: Uint8Array } | { readonly result: ToolResult }> {
  const guarded = guardConfinedReadPath(context, requested);
  if (guarded.kind === 'rejected') {
    return { result: guarded.result };
  }
  if (!(await context.fs.exists(guarded.path))) {
    return {
      result: toolFailure(
        'read-failed',
        `path 指向的 ${requested} 不存在，没有内容可以交付。` +
          '先确认那个文件真的写出来了，或者改用 contents 直接把内容给上。',
      ),
    };
  }
  try {
    return { content: await context.fs.readBytes(guarded.path) };
  } catch (error) {
    return { result: toolFailure('read-failed', `读取 ${requested} 失败：${messageOf(error)}`) };
  }
}

/**
 * 把一个**已经落盘的文件**交付出去：读它的内容，写进交付目录里那个由 `name` 决定的落点。
 *
 * **仍然要走 `resolveArtifactTarget`**：来源在哪儿与落点在哪儿是两件事，落点这一半的规矩
 * （名字不是路径、两道闸）一个字都没变。
 *
 * 源与目标是同一个文件时（`Bash` 直接生成到交付目录里，最常见的形态），这是一次幂等的
 * 回写——**内容是先读进内存再写的**，不会把它清空。
 */
async function landSourceFile(
  context: ToolContext,
  dir: string,
  input: unknown,
  source: string,
): Promise<LandingOutcome> {
  const taken = await contentFromPath(context, source);
  if ('result' in taken) {
    return { kind: 'rejected', result: taken.result };
  }
  const resolved = resolveArtifactTarget(context, dir, input);
  if (resolved.kind === 'rejected') {
    return { kind: 'rejected', result: resolved.result };
  }
  const target = resolved.target;
  try {
    await context.fs.writeBytes(target.path, taken.content);
  } catch (error) {
    return {
      kind: 'rejected',
      result: toolFailure('write-failed', `写入失败：${messageOf(error)}`),
    };
  }
  context.ledger.markRead(target.path);
  return {
    kind: 'landed',
    file: { ...target, content: taken.content, written: taken.content.byteLength, appended: false },
  };
}

/**
 * **给了内容就写，只给名字就读回**——`artifact_publish` 那两条路合成的一个入口。
 *
 * 只给名字的意思是「这份东西已经写完了（多半是分几段 `append` 写的），交付它」。
 * 那一路一个字节都不写：盘上那份就是定稿，再覆盖一遍既没有理由，也会把这中间别的
 * 工具写进去的内容盖掉。
 *
 * **名字底下什么都没有时要说清是哪一种错**：模型的出路完全不同——一个是"名字写错了"，
 * 一个是"还没写内容"。一句泛化的失败只会让它换个写法再试一遍。
 *
 * ## 「没给内容」与「这份写完了」必须分得开
 *
 * 光看 `contents` 在不在是不够的，两条路都会误判（独立评审实测）：
 *
 *  - **入参被填坏**：`contents` 是数字 / 数组 / `null` 时 `stringField` 返回 `undefined`，
 *    于是一次"我给了内容"的调用被读成"这份写完了"。而"入参被端点填坏"正是分段这整件事
 *    要治的病本身，在这里把它咽下去等于换个地方再犯一次。
 *  - **盘上躺着上一轮的东西**：本次运行根本没对这个名字分段写过，收尾却读回上一轮那份
 *    交付出去——带着这一次的描述与标签。那是替模型断言一件它没做过的事。
 *
 * 所以收尾这条路要求 `ledger` 里确实开过头，而"开头"就是第一段 `append`。
 */
export async function landOrReadArtifactFile(
  context: ToolContext,
  dir: string,
  input: unknown,
  ledger: AppendLedger,
): Promise<LandingOutcome> {
  const raw = fieldOf(input, 'contents');
  if (raw !== undefined && typeof raw !== 'string') {
    return {
      kind: 'rejected',
      result: toolFailure(
        'invalid-input',
        'contents 必须是字符串。收到的不是字符串，本次调用没有落盘、也没有交付任何东西——' +
          '这不会被当成「这份已经写完了」，请把内容按字符串重新给一次。',
      ),
    };
  }
  /*
   * **三条来源互斥，撞了就说出来。**
   *
   * `contents`（内容在这儿）/ `path`（内容在那个文件里）/ 都不给（分段写完了，收尾）。
   * 同时给两条不是"更明确"，是两个互相矛盾的指令——静默挑一条执行的后果是模型以为交付
   * 的是这个、实际交付的是那个，而没有任何一处会报错。
   */
  const source = stringField(input, 'path');
  if (source !== undefined && raw !== undefined) {
    return {
      kind: 'rejected',
      result: toolFailure(
        'invalid-input',
        'contents 与 path 只能给一个：内容在你手上就用 contents，已经在盘上就用 path。' +
          '两个都给了，没法知道该以哪一份为准，本次没有落盘、也没有交付任何东西。',
      ),
    };
  }
  if (source !== undefined && fieldOf(input, 'append') === true) {
    return {
      kind: 'rejected',
      result: toolFailure(
        'invalid-input',
        'path 与 append 不能一起给：append 是把这一段接在同名那份后面，而 path 说的是' +
          '整份内容已经在那个文件里。要分段写就用 contents 一段一段给；' +
          '要交付一个现成的文件就只给 path。',
      ),
    };
  }
  if (source !== undefined) {
    /*
     * **正在分段写的名字，不许被 `path` 一把盖掉。**
     *
     * `landSourceFile` 是覆盖写，而这条路此前排在任何 ledger 判断之前：一个已经用
     * `append` 写了几段的名字，一次 `path` 调用会把那几段静默丢掉并报 `ok: true`。
     * 那是 `AppendLedger` 当初要杀的误用换了个门进来——上一次是拼接，这次是丢弃，
     * 同样没有一处会报错。
     */
    const target = resolveArtifactTarget(context, dir, input);
    if (target.kind === 'target' && ledger.opened(target.target.name)) {
      return {
        kind: 'rejected',
        result: toolFailure(
          'invalid-input',
          `${target.target.name} 正在分段写（本次运行已经用 append 往里写过），` +
            'path 是整份覆盖，会把已经写下的那几段丢掉。' +
            '要接着写就继续用 contents 带 append；要改用那个文件的内容，请换一个 name。',
        ),
      };
    }
    return landSourceFile(context, dir, input, source);
  }
  if (raw !== undefined) {
    return landArtifactFile(context, dir, input, ledger);
  }
  const resolved = resolveArtifactTarget(context, dir, input);
  if (resolved.kind === 'rejected') {
    return { kind: 'rejected', result: resolved.result };
  }
  const target = resolved.target;
  if (!ledger.opened(target.name)) {
    return {
      kind: 'rejected',
      result: toolFailure(
        'invalid-input',
        `本次运行没有用 append 往 ${target.name} 里写过东西，没有"已经写完"这回事。` +
          '要发布一份新的东西，把 contents 一并给上；' +
          '要分段写，先用同一个 name 带 append 把每一段写进去，最后再不带 contents 调用一次。',
      ),
    };
  }
  if (!(await context.fs.exists(target.path))) {
    return {
      kind: 'rejected',
      result: toolFailure(
        'invalid-input',
        `${target.name} 底下还没有任何内容，没有东西可以交付。` +
          '要发布一份新的东西就把 contents 一并给上；' +
          '要交付一份分段写好的东西，请先确认每一段都用同一个 name 写进去了。',
      ),
    };
  }
  let content: Uint8Array;
  try {
    content = await context.fs.readBytes(target.path);
  } catch (error) {
    return {
      kind: 'rejected',
      result: toolFailure('read-failed', `读取失败：${messageOf(error)}`),
    };
  }
  // 与落盘那条路同一条纪律（`landArtifactFile` 末尾）：刚读过的内容当然算"已经知道"，
  // 后续 `Edit` / `Write` 不必再读一遍。
  context.ledger.markRead(target.path);
  return { kind: 'landed', file: { ...target, content, written: 0, appended: false } };
}
