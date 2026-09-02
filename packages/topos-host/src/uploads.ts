import { constants, lstatSync } from 'node:fs';
import { copyFile, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  containsPath,
  resolveRealPath,
  resolveWithinWorkspace,
  type PathResolver,
} from '@topos/core';
import { DEFAULT_UPLOADS_DIRNAME } from '@topos/core/protocol';

import { HostError } from './errors.js';
import type { ToposHost } from './host.js';

/**
 * 用户上传的文件**叫什么名字**。
 *
 * 名字来自渲染层——也就是用户在文件选择器里挑的那个，里面可以有 `../`、可以有
 * 分隔符、可以是绝对路径。照单全收等于把「往工作区外任意位置写文件」这个能力
 * 交给渲染层，而它只该说得出「这份东西叫什么」。
 *
 * 因此只留**最后一段**（`path.basename` 两种分隔符都剥），再把剩下的危险字符换掉。
 * 剥完为空就是一次落不了盘的上传，交给调用方拒绝。
 */
export function uploadNameOf(raw: string): string | undefined {
  // Windows 的反斜杠在 POSIX 的 basename 眼里是普通字符，先统一。
  const flattened = raw.replaceAll('\\', '/');
  const base = path.posix.basename(flattened).trim();
  if (base === '' || base === '.' || base === '..') {
    return undefined;
  }
  /*
   * 分隔符已经没了；剩下的是控制字符与两个平台都不待见的那几个。
   *
   * 控制字符**逐个判码点**而不写进正则：`no-control-regex` 拦的正是"正则里藏着
   * 看不见的字节"，那条规矩是对的——显式比较读得出来，也测得到。
   */
  const safe = [...base]
    .map((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      return code < 0x20 || code === 0x7f || UNSAFE_NAME_CHARS.includes(ch) ? '_' : ch;
    })
    .join('');
  return safe === '' ? undefined : safe;
}

/**
 * 换成 `_` 的那些字符。
 *
 * 前七个（`<>:"|?*`）是两个平台都不待见的文件名字符。**后两个花括号是为了别的事**：
 * 界面把一份工作区文件塞进消息时用的是 mention 文法 `@file{标识|名字}`，而
 * `topos-app/src/mention.ts` 的 `sanitizeMentionPart` 会把标识里的 `{` `}` `|`
 * **剥掉**——那是删字符，不是转义。
 *
 * 于是一份叫 `设计稿{终版}.png` 的上传，落盘时原样保留花括号，进消息时却变成
 * `uploads/设计稿终版.png`：**一条盘上并不存在的路径**，模型读它拿到 ENOENT。而这个
 * 名字不是用户起的，是本函数留下来的——他没有任何办法自己发现，也没有一处会报错。
 *
 * `|` 本来就在表里，所以这条从来只对花括号成立；补上它们之后，**这条上传路径从此永远
 * 产得出引用得了的名字**。手动放进 `uploads/` 的文件不经过这里，那一半由界面挡
 * （`topos-app/src/workspace-files.ts` 的 `isReferenceableId`，它会连同原因一起说出口）。
 */
const UNSAFE_NAME_CHARS = '<>:"|?*{}';

/**
 * 同名时换一个名字。**不覆盖**：再传一次同名文件是"又给了一份"，不是"换掉刚才那份"，
 * 而覆盖掉的可能正是模型这一轮正在读的东西。
 *
 * 后缀加在扩展名之前（`图-2.png` 而不是 `图.png-2`）：扩展名决定别人怎么打开它。
 *
 * ## 一千个名字都被占之后
 *
 * 抛 `HostError` 而不是裸 `Error`：这句话要**原样**摆到用户面前（界面已经把宿主的
 * 消息接上了），而裸 `Error` 走的是控制面的兜底分支，落地是一句通用的 `-32000`。
 *
 * **这一格是本次改动新开的一条模型可触发的拒绝服务**，如实记在这里：断链在旧判据
 * （`existsSync`）下是隐形的，换成 `lstat` 之后开始计数，而摆断链零成本——模型跑
 * `for i in $(seq 2 999); do ln -s /nope uploads/报告-$i.pdf; done`，用户此后就再也
 * 传不上叫 `报告.pdf` 的附件。危害比它换掉的那条逃逸低得多（拒绝服务 vs 往工作区外
 * 写文件），但方向不该由此含糊：**它不是原本就有的，是这次带进来的。**
 */
export function freshUploadName(name: string, taken: (candidate: string) => boolean): string {
  if (!taken(name)) {
    return name;
  }
  const ext = path.extname(name);
  const stem = ext === '' ? name : name.slice(0, -ext.length);
  for (let index = 2; index < 1_000; index += 1) {
    const candidate = `${stem}-${String(index)}${ext}`;
    if (!taken(candidate)) {
      return candidate;
    }
  }
  // 一千个同名文件之后不再猜：这时候用户遇到的是别的问题。
  throw new HostError(
    'INVALID_PARAMS',
    `${name} 这个名字在该工作区的 ${DEFAULT_UPLOADS_DIRNAME} 中已被占用一千次以上，附件未上传。` +
      `请将文件重命名后重新上传，或在文件管理器中清理该文件夹下的同名文件。`,
    { rpcCode: -32602 },
  );
}

/**
 * 真的把一份上传落到 `<工作区根>/uploads/` 下。
 *
 * 起名与落盘住在一起：名字的规矩（剥路径、换危险字符、同名不覆盖）与"写在哪"是
 * 同一件事的两半，拆到两个文件里，改了一半的人不会看见另一半。
 *
 * 名字剥完为空就返回 `undefined`——那是一次落不了盘的上传，由调用方决定怎么回话
 * （宿主要的是一个带 RPC 码的错误，而本模块不认识控制面）。
 */
export async function saveUploadTo(
  workspaceRoot: string,
  name: string,
  base64Bytes: string,
  resolver: PathResolver,
): Promise<{ path: string; bytes: number } | undefined> {
  const spot = await reserveUploadPath(workspaceRoot, name, resolver);
  if (spot === undefined) {
    return undefined;
  }
  const bytes = Buffer.from(base64Bytes, 'base64');
  /*
   * **`'wx'` = `O_CREAT|O_EXCL`，与走路径那条的 `COPYFILE_EXCL` 是同一条语义。**
   *
   * 它管的是**最后一段**，而且只管那一段（`O_EXCL` 的语义就是如此）。落在它头上的
   * 是两件 containment 判定管不了的事：
   *
   *  1. 裸 `writeFile` 的默认 flag 是 `'w'`（`O_WRONLY|O_CREAT|O_TRUNC`），**跟随符号
   *     链接**；`O_CREAT|O_EXCL` 遇到符号链接一律失败，不管目标存不存在。
   *  2. **落点在工作区内、但那一拍里冒出来一份已有的普通文件时，不许静默覆盖。**
   *     containment 对这种情形一概放行（它确实在工作区里），只有这个 flag 拦得住。
   *     而「不覆盖」正是 `freshUploadName` 头上那条契约——覆盖掉的可能正是模型这一轮
   *     正在读的东西。竞态下守住它的**只有这一格**，见 `test/upload-race.test.ts`。
   *
   * 那一拍是确定性可测的：不 mock 写入侧（`writeFile` / `copyFile` 全程是真的），
   * 只把**检查**那一侧变成触发器——让它如实回答"空着"，并在同一次调用里把东西摆到
   * 盘上，语义上精确等价于「检查通过之后、写之前被塞了东西进来」。
   */
  await writeFile(spot.target, bytes, { flag: 'wx' });
  await confirmLanded(workspaceRoot, spot.target, resolver);
  return { path: `${DEFAULT_UPLOADS_DIRNAME}/${spot.name}`, bytes: bytes.byteLength };
}

/**
 * 用同一套规矩，为一份**已经在盘上**的文件挑个落点。
 *
 * 起名与「不覆盖」这两条不在这里重写：`saveUploadTo` 与本函数落的是同一个目录，
 * 各写一份必然漂移，而漂移的形态是"同名覆盖"这种不报错的。
 */
async function reserveUploadPath(
  workspaceRoot: string,
  rawName: string,
  resolver: PathResolver,
): Promise<{ target: string; name: string } | undefined> {
  const safe = uploadNameOf(rawName);
  if (safe === undefined) {
    return undefined;
  }
  const dir = path.join(workspaceRoot, DEFAULT_UPLOADS_DIRNAME);
  await makeUploadsDir(dir);
  const name = freshUploadName(safe, (candidate) => occupied(path.join(dir, candidate)));
  /*
   * **落盘用的是这个返回值，不是上面那条词法 `dir`——但别把它当一道闸。**
   *
   * 实测：普通目录上这两条路径**逐字节相同**（realpath 对真实目录恒等，而生产里的
   * `workspace.scope.root` 已经过 `resolveWorkspaceRoot` 的 realpath）。它消掉的只有
   * 根前缀未规范化、以及 `uploads` 自身是指向工作区内另一目录的软链这两种情形下的
   * 重解析——两种都不是默认部署形态。**保留这个调用、只把 `target` 换成词法路径，
   * `upload-race` 与 `workspace-upload` 两组共 30 条全绿。**
   *
   * **但别把整个 `insideWorkspace(...)` 调用删掉去验这件事——那样会红 3 条，而红的原因
   * 不是安全回归。** `test/upload-race.test.ts` 的 `afterResolving` 钩子挂在
   * `resolver.realpath` 的最后一段上，而唯一会 realpath 最后一段的就是这个调用里的
   * `resolveWithinWorkspace`：删掉它那一拍根本不发生，那几条用例塌成「没报错」而不是
   * 「守住了」。**这个调用同时是那组竞态用例的时钟**，动它得连带看时钟还在不在。
   * 照字面「删掉这一行」去验的人会看到 3 条红，然后得出与本段相反的结论。
   *
   * 真正守门的是落盘之后那次复验（`confirmLanded`）。这里保留解析结果只是不做那次
   * 多余的重解析，不是"攻击者从此得换掉真实目录"——普通目录上那两件事是同一条命令。
   */
  return { target: insideWorkspace(workspaceRoot, name, resolver), name };
}

/**
 * 建 `uploads/`。**失败要给人话**，不是把 errno 与绝对路径摆到用户面前。
 *
 * 模型一句 `ln -s` 就能让这一步炸出四种不同的 errno，而它们会**原样上屏**
 * （界面现在透传宿主的消息）：
 *
 *  - `ln -s /nonexistent uploads` → ENOENT
 *  - `ln -s ~/.bashrc uploads`、`touch uploads` → EEXIST
 *  - `ln -s uploads uploads` → ELOOP
 *
 * 与 `occupied` 那条 EACCES 是同一件事、同一句话：既违措辞规范，又把部署方的目录
 * 结构漏出去；而这几条比那条更容易触发——那条要用户自己 chmod。
 */
async function makeUploadsDir(dir: string): Promise<void> {
  try {
    await mkdir(dir, { recursive: true });
  } catch (cause) {
    throw uploadsUnusable(cause);
  }
}

/**
 * **这次落盘的绝对路径，realpath 之后还在工作区里吗。**
 *
 * `occupied` 守的是**最后一段**；这一条守的是**中间那一段**——落点是
 * `<工作区根>/uploads/<名字>`，而 `uploads` 这一段此前从头到尾没人问过它是不是链接：
 *
 *  - `mkdir(dir, { recursive: true })` 对一条**指向已存在目录**的软链**静默成功**
 *    （它 stat 到一个目录，认为"已经有了"）；
 *  - 于是 `occupied` 在链接目标那个目录里查名字——查得没错，只是查错了地方；
 *  - `writeFile` / `copyFile` 落的也是那里。**`'wx'` 与 `COPYFILE_EXCL` 一点忙都帮
 *    不上**：`O_EXCL` 只管最后一个路径分量，而那一段是个全新的文件名，创建理所当然
 *    成功。
 *
 * 利用起来比断链那条省事得多：模型跑一句 `ln -s ~/.ssh uploads`（新工作区里
 * `uploads/` 还不存在，连删都不用删），此后用户传**任何**附件都落进 `~/.ssh/`，
 * 而界面收到的回执是 `uploads/<名字>`——用户看到的是一次完全成功的上传。
 *
 * 所以判据的层次本来就搞错了：要问的不是"最后这一段是不是链接"，而是"整条路径
 * 解析完还在不在工作区里"。**`resolveWithinWorkspace` 是本仓这条判定的唯一真相**
 * （`@topos/core` 的 `scope/paths.ts`：先 realpath 逐段解析再词法比较，因此指向根外
 * 的软链与 `..` 逐级上爬同样被拒）——模型自己的 `Write` 工具走的就是它
 * （`tools/guard.ts` 的 `attemptResolve`），而宿主替用户写的这条路此前没走。
 * 在这里重写一份的下场是两处漂移，而漂移的表现正是"某种写法能穿出去"。
 */
function insideWorkspace(workspaceRoot: string, name: string, resolver: PathResolver): string {
  try {
    return resolveWithinWorkspace(
      workspaceRoot,
      path.join(DEFAULT_UPLOADS_DIRNAME, name),
      resolver,
    );
  } catch (cause) {
    throw escaped(cause);
  }
}

/**
 * **落盘之后再 realpath 一次：这份东西真的落在工作区里吗。**
 *
 * 为什么判定过了还要再看一遍：路径式的判定天生关不死 TOCTOU。判定读的是那一刻的
 * 文件系统，`open` 是另一刻的系统调用，中间那一拍谁都拦不住——Node 没有 `openat`，
 * 拿不到「按 fd 定位、与路径无关」的那种保证。
 *
 * **这一步是这条路上唯一真正守门的东西。** 上面那个「用判定解析出来的真实路径落盘」
 * 听着像也在守，实际上**在普通目录上是字符串意义的 no-op**：realpath 对真实目录恒等，
 * 而生产里的 `workspace.scope.root` 已经过 `resolveWorkspaceRoot` 的 realpath，连根
 * 前缀那点差都没有（实测两条路径逐字节相同）。它消掉的只有两种情形下的重解析——根
 * 前缀未规范化、以及 `uploads` 自身是指向工作区内另一目录的软链——**两种都不是默认
 * 部署形态，也都没有用例**。别把它记成一道闸：单独把落盘退回词法路径，整套用例全绿。
 *
 * ## 认出来之后怎么收拾
 *
 * 判据是 inode（`dev` + `ino`）。`rm(landed)` 的隐含前提是"landed 就是我刚写的那份"，
 * 而**这个函数存在的理由恰恰是竞态**——前提在竞态下不成立：真目录被 `mv` 走、
 * `uploads` 换成指向别处的软链之后，`landed` 指的是**别人的一份既有文件**，照删就是
 * 「用户传一次 `报告.pdf`，别处同名文件被删掉」。文件名不受攻击者控制（等于这次的
 * 上传名），但**目录受控**，所以这条真实可达。
 *
 * **但这道判据只挡得住一半，别把它读成"只删自己写的那份"。** 取身份走的是**同一条
 * 会被重新解析的路径**，因此它只分得清「换目录发生在取身份**之后**」那一支（两次
 * stat 读的是两份东西，inode 对不上，于是不动手）。发生在**之前**——也就是本文件
 * 用来论证那几种 errno 可达性的同一个窗口——两次 stat 读的是同一份，`written` 取到
 * 的就是外面那份受害文件的身份，`rm` 照删。实测：受害文件没了，自己写的那份留在被
 * 挪走的旧目录里成了孤儿。这是路径式判据关不死的部分，见开头 `openat` 那段。
 *
 * ## 这一段自己的三次 syscall 一律不许把裸 errno 抛出去
 *
 * 取身份、解析、收拾，三处撞上的都不会只是 ENOENT（`mv uploads stash &&
 * ln -s uploads uploads` 给 ELOOP，换成普通文件给 ENOTDIR，chmod 掉给 EACCES）。
 * 裸抛的后果是一句英文 errno 加绝对路径原样上屏，**而且会把这个函数该做的事整个
 * 跳过**。解析与收拾这两处杀得死（`test/upload-race.test.ts`），且**不是两条独立用例**：
 * 解析那处由 ELOOP 用例覆盖，收拾那处由 EACCES 那条覆盖。**取身份那一处杀不死**
 * ——理由写在 `identityOf` 自己的注释里，那是冗余不是洞。
 *
 * ## 已知残留（都是这道判定自己带进来的，不是原本就有的）
 *
 *  1. **字节仍旧瞬时落到过工作区外。** 对 `authorized_keys` 这类目标来说，
 *     "写进去又删掉"与"写进去"之间的差别可能并不存在。
 *  2. **字节落对了、判定却说没落对的那一支，且结局分两种。** 换目录发生在**取身份
 *     之后**时，inode 对不上，于是既不删也不认——用户读到"上传已停止"，盘上留下一份
 *     孤儿。发生在**取身份之前**时更糟：两次 stat 读的是同一份，外面那份**别人的**
 *     同名文件会被删掉，而自己写的那份仍旧成为孤儿（实测如此）。两支都没法两全：
 *     能靠名字定位的东西在竞态下都靠不住。
 *  3. **认不出就不删。** 取身份那一步失败（上面那几种 errno）时 `written` 是
 *     `undefined`，于是即便字节真的落到了外面也不去收拾它——宁可留下，不肯误删
 *     别人的文件。
 */
async function confirmLanded(
  workspaceRoot: string,
  target: string,
  resolver: PathResolver,
): Promise<void> {
  let landed: string;
  let root: string;
  let written: FileIdentity | undefined;
  try {
    /*
     * **身份要在这里取，不在调用方当实参取。**
     *
     * 当实参就是在这个 try **之外**求值：`lstatSync` 的 `throwIfNoEntry: false`
     * 只吞 ENOENT，而这一步会撞上的恰恰不是 ENOENT——`mv uploads stash &&
     * ln -s uploads uploads` 给的是 ELOOP，换成普通文件是 ENOTDIR，chmod 掉是
     * EACCES。裸抛的后果有两个，第二个更要紧：一句英文 errno 加绝对路径原样上屏，
     * **以及整个 `confirmLanded` 根本没被进入**——containment 复验与收拾全跳过。
     *
     * 取身份必须排在两次 `resolveRealPath` **之前**：它问的是"我刚写出去的是哪一份"，
     * 晚一步就可能问到别人头上。
     */
    written = identityOf(target);
    root = resolveRealPath(workspaceRoot, resolver);
    landed = resolveRealPath(target, resolver);
  } catch (cause) {
    throw escaped(cause);
  }
  if (containsPath(root, landed)) {
    return;
  }
  await discardEscaped(landed, written);
  throw escaped(undefined);
}

/** 一份文件的身份。名字在竞态下靠不住，inode 靠得住。 */
interface FileIdentity {
  readonly dev: number;
  readonly ino: number;
}

/**
 * 一份文件的身份。**取不到就 `undefined`**——那是「认不出、不动手」的既定取值。
 *
 * 连同非 ENOENT 的失败一起咽掉（`throwIfNoEntry: false` 只吞 ENOENT）：这个函数的
 * 两个调用点都处在"已经写完了、正在收拾"的位置，它自己的失败不该盖过上层要说的话。
 *
 * **这道 try/catch 杀不死**：拆掉它，`upload-race` 与 `workspace-upload` 两组共 30 条
 * 一条都不红。原因是两个调用点本来就都在外层 try 里，非 ENOENT 的失败照样被接住，
 * 这一层只省掉一次向上抛的往返。按本仓「杀不死要如实说」的规矩记在这里——它是**冗余**，
 * 不是一处无人守卫的洞，正确的反应也不是给它硬凑一条用例。
 */
function identityOf(target: string): FileIdentity | undefined {
  try {
    const stats = lstatSync(target, { throwIfNoEntry: false });
    return stats === undefined ? undefined : { dev: stats.dev, ino: stats.ino };
  } catch {
    return undefined;
  }
}

/**
 * 把落到工作区外的那一份收掉。**认不出是自己写的就不动手**（理由见上）。
 *
 * 自己失败时**咽掉**：这一步是兜底，它的失败不该变成用户读到的那句话——上层紧接着
 * 抛的 `escaped(...)` 才是。裸抛的后果实测过：`EISDIR: rm returned ... /私有绝对路径`
 * 一路透到界面上，而且把 `escaped(...)` 整个跳过，外面那份文件反而留在盘上。
 */
async function discardEscaped(landed: string, written: FileIdentity | undefined): Promise<void> {
  try {
    const now = identityOf(landed);
    if (written === undefined || now === undefined) {
      return;
    }
    if (now.dev !== written.dev || now.ino !== written.ino) {
      return;
    }
    await rm(landed, { force: true });
  } catch {
    // 见上：兜底自己的失败不改口。
  }
}

/*
 * `uploads/` 已经不是工作区里那个普通文件夹了。三处共用同一句话。
 *
 * **话里不点明"指向了工作区之外"**：走到这里的不止那一种。`mv uploads stash &&
 * ln -s uploads uploads` 这条自指链接给的是 ELOOP，它并不指向工作区外，而同一句话
 * 得同时管住这两种。说一件用户去核对时会发现不成立的事，比说得笼统更糟——他会认定
 * 这条提示本身有问题，然后忽略掉真正要做的那个动作。
 *
 * 下一步的动作两种情形完全一致（去确认它是不是一个普通文件夹），所以话不必分岔。
 */
function escaped(cause: unknown): HostError {
  return new HostError(
    'INVALID_PARAMS',
    `该工作区的 ${DEFAULT_UPLOADS_DIRNAME} 不是一个普通文件夹，附件未上传。` +
      `为避免把文件写到工作区外，本次上传已停止。请在文件管理器中打开该工作区，` +
      `确认其中的 ${DEFAULT_UPLOADS_DIRNAME} 是一个普通文件夹而不是指向别处的链接，然后重试。`,
    cause === undefined ? { rpcCode: -32602 } : { rpcCode: -32602, cause },
  );
}

/** `uploads/` 根本用不了（建不出来、读不动）。`makeUploadsDir` 与 `occupied` 共用。 */
function uploadsUnusable(cause: unknown): HostError {
  return new HostError(
    'INVALID_PARAMS',
    `无法在该工作区中使用 ${DEFAULT_UPLOADS_DIRNAME} 文件夹，附件未上传。` +
      `通常是它已被同名文件或链接占用，或者权限被改过。请在文件管理器中打开该工作区，` +
      `确认 ${DEFAULT_UPLOADS_DIRNAME} 是一个可读写的普通文件夹后重试。`,
    { rpcCode: -32602, cause },
  );
}

/**
 * 这个名字**被占着吗**——注意问的不是"这里有没有一份读得到的文件"。
 *
 * 用 `lstat` 而不是 `existsSync`：后者**跟着符号链接走**，于是一条指向不存在目标
 * 的**断链**在它眼里就是"这个名字空着"。而 `uploads/` 是模型写得进的目录，这条
 * 链接它自己就摆得出来，指向 `~/.ssh/authorized_keys` 之类的位置，再等用户传一份
 * 同名附件——落盘那一步就会顺着链接**写到工作区外面去**。实测过：`existsSync` 对
 * 断链回 `false`，裸 `writeFile` 之后工作区外那个文件带着内容出现了。
 *
 * `lstat` 看的是那一项本身，链接、断链、目录、设备节点一律算"占着"，于是
 * `freshUploadName` 让开，改名成 `报告-2.pdf`。**这才是这个判据本来要答的问题。**
 */
function occupied(target: string): boolean {
  try {
    return lstatSync(target, { throwIfNoEntry: false }) !== undefined;
  } catch (cause) {
    /*
     * `throwIfNoEntry: false` 只吞 ENOENT；EACCES（上级目录没有执行权限）照抛，
     * 而抛出来的是一句英文 errno **带着一条绝对路径**——界面现在会把宿主的消息原样
     * 上屏，于是用户读到的是 `EACCES: permission denied, lstat '/Users/…'`。
     * 那既不合面向用户的措辞规范，也把部署方的目录结构漏了出去（本模块开头那段
     * 讲名字时就写着这条理由）。
     */
    throw uploadsUnusable(cause);
  }
}

/**
 * **把一份本机文件复制进 `<工作区根>/uploads/`。内容不经过渲染层。**
 *
 * ## 为什么要有这一条
 *
 * webview 里的 `File` 说不出自己在盘上的位置，于是附件此前只有 base64 那一条路：
 * 整份内容读进内存 → +33% 编码 → 塞进**一帧** JSON-RPC。一份 200 MB 的文件在那条
 * 路上会让 webview 主线程同步序列化几百 MB 的字符串（`JSON.stringify` 实测按 4–24 MiB
 * 四档线性外推到 200 MiB 是 1.1–1.3 秒，内存 GB 级；量法见 `attachments.ts` 头注释），
 * 界面全无反应，随后进程被系统按内存杀掉、整个壳重启。而收的
 * 那一侧本来就有 32 MB 的单帧上限（`ws.ts`）——那条路在撑死自己之前本来也走不通。
 *
 * 桌面端有原生文件对话框，用户挑的那一下本来就产出一条路径。这一条把它接过来，
 * `copyFile` 走的是内核里的复制（macOS 上还是 `clonefile`），两端谁的内存都不涨。
 *
 * ## 这条 RPC 的能力边界（收的是渲染层给的任意路径）
 *
 * 本模块开头那段讲的是**写**的一侧：名字里可以有 `../`，所以落点只由宿主算。这一条
 * 多出来的是**读**的一侧——渲染层报得出本机任意一条路径，而复制进工作区意味着模型
 * 读得到它。判断如下：
 *
 *  1. **这个边界不是本条新开的，而且现有那条比它宽得多。** `workspace.create`
 *     （`control.ts` 的 `createWorkspaceFrom`）直接收渲染层给的 `root`，一句校验
 *     都没有——把工作区开在 `/` 或 `~/.ssh` 上，模型随后**整棵树**都读得到；
 *     而本条一次只搬**一个**文件。渲染层手上还握着控制面令牌，整张方法表都调得动，
 *     把这一条卡死并不能让攻击者少拿到什么。
 *
 *     （`skill.install-dir` 也收任意路径，但拿它当参照**偏弱**：`installSkills`
 *     要求源里有 SKILL.md 那套布局，够不到"任意文件外泄"。量级在上面那条。）
 *  2. **「只准是用户刚挑的那条」这个限制在本架构里执行不了。** 原生对话框在 Tauri
 *     壳里，挑完的路径经**页面**送过来；sidecar 与壳之间没有旁路通道，无从验证。
 *     真要收紧，正确的做法是让壳持有那条路径、发一张一次性凭据给 sidecar，
 *     而那是一次跨三个包的改动，**不在本次修复范围内**（记在这里，不是忘了）。
 *  3. **能做且值得做的是这一条：只收普通文件。** 目录复制不进一个文件名（macOS 上
 *     的 `.app` 在 POSIX 层就是目录，而原生面板照样让人选中它）；而 `/dev/zero`、
 *     命名管道这类东西一读没有尽头，一次调用就能把磁盘写满——那不是任何用户在文件
 *     对话框里挑得出来的东西，拒掉它不影响任何真实用法。
 *
 *     三类里只有**设备节点**是"没有这道闸就会造成真实破坏"的（另两类没有闸也只是
 *     换个错误码），因此用例专门立了一条守它，且判据落在**谁拒的**上——见
 *     `workspace-upload.test.ts` 的 `refusedBy`。
 *
 * **不设大小上限**：这条路存在的理由正是"与文件多大无关"，而用户是在系统对话框里
 * 亲手挑的这一份——那与他在访达里复制一份文件是同一个决定。
 */
export async function copyUploadTo(
  workspaceRoot: string,
  source: string,
  resolver: PathResolver,
): Promise<{ path: string; bytes: number } | undefined> {
  const stats = await requireRegularFile(source);
  const spot = await reserveUploadPath(workspaceRoot, source, resolver);
  if (spot === undefined) {
    return undefined;
  }
  /*
   * `COPYFILE_EXCL`：与 base64 那条的 `'wx'` 是同一条语义，理由也写在那里——
   * 挑名字与真正落盘之间有一拍空隙，没有它，那一拍的后果是静默覆盖，或者顺着
   * 一条刚被塞进来的符号链接静默写到工作区外面去。
   */
  await copyFile(source, spot.target, constants.COPYFILE_EXCL);
  await confirmLanded(workspaceRoot, spot.target, resolver);
  return { path: `${DEFAULT_UPLOADS_DIRNAME}/${spot.name}`, bytes: stats.size };
}

/**
 * 这条路径指得到一份**普通文件**吗。
 *
 * 两种拒法说的不是同一件事，所以话也不是同一句：指不到东西（文件被挪走了）与
 * 指到的不是文件（挑了个目录、或者一条管道）——用户接下来要做的动作不一样。
 */
async function requireRegularFile(source: string): Promise<{ size: number }> {
  const stats = await stat(source).catch(() => undefined);
  if (stats === undefined) {
    throw new HostError(
      'INVALID_PARAMS',
      `找不到 ${source}，附件未上传。该文件可能已被移动、重命名或删除，请重新选择。`,
      { rpcCode: -32602 },
    );
  }
  if (!stats.isFile()) {
    throw new HostError(
      'INVALID_PARAMS',
      `${source} 不是一份文件，附件未上传。请选择单个文件；若要上传整个文件夹，请先将其压缩为一份压缩包。`,
      { rpcCode: -32602 },
    );
  }
  return stats;
}

/**
 * 控制面那一档：按工作区标识找到根，落盘，把相对路径回给客户端。
 *
 * **写成自由函数而不是 `ToposHost` 的方法**：那个类顶着单文件 500 行的上限，
 * 而"上传落在哪"本来就属于本模块——名字的规矩与写入的位置是同一件事的两半。
 * 类只提供 `workspaceOf` 这一个它独有的东西，其余都在这里。
 */
export async function saveUploadFor(
  host: Pick<ToposHost, 'workspaceOf' | 'process'>,
  workspaceId: string,
  name: string,
  base64Bytes: string,
): Promise<{ path: string; bytes: number }> {
  const workspace = await host.workspaceOf(workspaceId);
  const saved = await saveUploadTo(
    workspace.scope.root,
    name,
    base64Bytes,
    host.process.pathResolver,
  );
  return saved ?? failUnnamable();
}

/**
 * 控制面那一档的**走路径**版本：客户端交一条本机绝对路径，宿主自己去读。
 *
 * 与上面那条并存而不是替掉它：`workspace.upload` 是**网页里唯一走得通的那条**
 * （webview 的 `File` 说不出自己在盘上的位置）。有原生对话框时走这一条，没有时
 * 退回那一条——与 `skill.install-dir` / `skill.install-archive` 完全同构。
 */
export async function copyUploadFor(
  host: Pick<ToposHost, 'workspaceOf' | 'process'>,
  workspaceId: string,
  source: string,
): Promise<{ path: string; bytes: number }> {
  const workspace = await host.workspaceOf(workspaceId);
  const saved = await copyUploadTo(workspace.scope.root, source, host.process.pathResolver);
  return saved ?? failUnnamable();
}

/** 名字剥完为空：那是一次落不了盘的上传，两条路给同一句话。 */
function failUnnamable(): never {
  throw new HostError(
    'INVALID_PARAMS',
    '该文件名无法在本机保存，附件未上传。请重命名后重新选择。',
    { rpcCode: -32602 },
  );
}
