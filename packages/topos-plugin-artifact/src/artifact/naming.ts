/**
 * **名字与格式对不上时，谁来兜。**
 *
 * 这一层是一次真实交付事故的产物：一张 PNG 以「南京城市文化插画」为名交付出去，字节
 * 完全合法，界面上却只有一个图标——名字没有后缀，媒体类型退成 `application/octet-stream`，
 * 预览无从下手。工具当时**已经认出那是 image/png** 却照样静默放行，错误直到用户点开
 * 才暴露。事故复盘里那句话是准的：调用方的自律降得了概率，降不到零；能在错误发生的
 * 那一刻兜住的只有工具。
 *
 * 两件事，分别对应两个函数：
 *
 *  - **`inferMediaType`：这份东西是什么。** 名字答不出来时由字节答。它对**所有**入库路径
 *    生效（显式发布、约定目录收录），因此哪怕名字不动，界面也预览得了。
 *  - **`completeArtifactName`：它该叫什么。** 只在名字**没有**扩展名、而格式是**已知事实**
 *    时补上一段。
 *
 * ## 与「原样落盘、不猜意图」那条裁决的关系
 *
 * 那条裁决（`artifact-write.ts` 文件头、`openspec/changes/topos-long-run-survival`）守的是
 * **调用方声明了扩展名**的情形：名字里写着 `.txt`，内容看着像 PNG，也不许改——声明是
 * 显式的，推断没有资格推翻它。这里补的是**根本没有声明**的那一格，且只用两种事实：
 * 来源文件的后缀（别处写下的显式声明）、内容的魔数（字节自己说的）。两者都答不上来
 * 就不补——**猜仍然是禁止的**，那一格改由回执把话说出口。
 *
 * ## 顺序：来源的后缀在魔数前面
 *
 * `.svg`、`.csv`、`.md` 都没有魔数，只有来源说得出；而两者真撞上时（一个 `.jpeg` 文件里
 * 装着 PNG 字节），来源是人写下的声明，这一层没资格推翻它。
 */
import { DEFAULT_MEDIA_TYPE, extensionOf, mediaTypeOf } from './media.js';
import { sniffFormat } from './sniff.js';

/**
 * 媒体类型：**认得出的后缀优先，其余交给字节**。
 *
 * 名字赢的前提是**它说得出一个我们认得的类型**：一份叫 `插画.txt` 的 PNG 仍然是
 * `text/plain`——那个后缀在表里，是人写下的声明，这一层没资格推翻它。
 *
 * 后缀缺席、或者**不在表里**（`.bin`、`.dat` 这些）时才轮到字节说话。这两种情形
 * 在 `mediaTypeOf` 眼里是同一个答案（`DEFAULT_MEDIA_TYPE`），因此一份叫 `x.bin` 的
 * PNG 得到的是 `image/png` 而不是 `.bin` 对应的类型——**这是有意的**：认不出的后缀
 * 本来就没说出任何类型，此时字节是唯一的信息来源。
 */
export function inferMediaType(name: string, content: Uint8Array): string {
  const named = mediaTypeOf(name);
  if (named !== DEFAULT_MEDIA_TYPE) {
    return named;
  }
  return sniffFormat(content)?.mediaType ?? DEFAULT_MEDIA_TYPE;
}

/**
 * 补名的结果。`added` 缺席即「一个字没动」——**它同时是回执要不要说话的判据**。
 */
export interface CompletedArtifactName {
  readonly name: string;
  /** 补上去的那一段（不含点）。 */
  readonly added?: string;
}

/**
 * 「点后面那一段像不像扩展名」。
 *
 * 名字与来源路径都是**不可信输入**：`方案 v2.1`、`报告 2024.10`、`x.thisisnotanextension`、
 * `archive.tar.gz.bak` 都能让 `extensionOf` 返回一段根本不是扩展名的东西。只收
 * 「短、纯字母数字」这一类——漏判退回按魔数补或不补，误判没有下限。
 */
const PLAUSIBLE_EXTENSION = /^[a-z0-9]{1,8}$/;

/**
 * **纯数字的尾巴按版本号处理**：`方案 v2.1`、`报告 2024.10`、`备份.2024`。
 *
 * 不是说纯数字后缀不存在——man page 的 `.1` / `.7`、Lotus 的 `.123` 都是真扩展名。
 * 这是一条**取舍**：交付物里几乎不会是那几种，而"版本号被当成扩展名"是实测里真实
 * 发生的形态。判错的两个方向代价不对称——把 `topos.1` 判成"看不出格式"只是多说一句
 * 提醒，把 `方案 v2.1` 判成"已经声明过格式"则是整条提醒静默失效。
 */
const HAS_LETTER = /[a-z]/;

function looksLikeExtension(extension: string): boolean {
  return PLAUSIBLE_EXTENSION.test(extension) && HAS_LETTER.test(extension);
}

/**
 * 这个名字看起来**已经声明过格式**了吗。
 *
 * `方案 v2.1` 里的 `1` 不是声明，是版本号的尾巴。这件事有两个消费者，而它们
 * **刻意用了不同的判据**，理由在 {@link completeArtifactName} 上：改名字是不可逆的，
 * 出声是零成本的。
 */
export function hasPlausibleExtension(name: string): boolean {
  return looksLikeExtension(extensionOf(name));
}

function extensionFromSource(sourceName: string | undefined): string | undefined {
  if (sourceName === undefined) {
    return undefined;
  }
  const extension = extensionOf(sourceName);
  return looksLikeExtension(extension) ? extension : undefined;
}

/**
 * 名字没带扩展名时，按已知事实补一段。
 *
 * **名字自己带了扩展名就一个字不动**——那是调用方的声明，见文件头。
 *
 * ## 这里判「有没有点」，而回执那一侧判「像不像扩展名」
 *
 * 两个判据不一样，是刻意的，理由是**代价不对称**：
 *
 *  - 改名字**不可逆**：用户拿到的文件名变了。`方案 v2.1` 后面那个 `1` 到底是版本号
 *    还是扩展名，这一层判不了；判错就把 `方案 v2.1` 改成 `方案 v2.1.png`，而调用方
 *    从没说过要那个名字。**存疑不动**。
 *  - 出声**零成本**：回执多一句「它可能没有扩展名」，最坏是一句多余的话。
 *
 * 所以 `方案 v2.1` + 一张 PNG 的结局是：名字原样落盘，但回执把这件事说出来
 * （`hasPlausibleExtension` 判它为"没有扩展名"），由调用方自己决定要不要重发。
 * 媒体类型那一层同时兜着（`inferMediaType` 按内容认出 `image/png`），因此界面照样
 * 预览得了——这正是两层防线不合并的价值。
 *
 * 都答不出来时同样不动，`added` 缺席。
 */
export function completeArtifactName(
  name: string,
  content: Uint8Array,
  sourceName?: string,
): CompletedArtifactName {
  if (extensionOf(name) !== '') {
    return { name };
  }
  const added = extensionFromSource(sourceName) ?? sniffFormat(content)?.extension;
  if (added === undefined) {
    return { name };
  }
  /*
   * **名字以点收尾时，那个点就是分隔符本身**，不能再加一个。
   *
   * `extensionOf('报告.')` 返回空串（点后面什么都没有），上面那道判定因此认为
   * "没带扩展名"——判得对；接着若当成"名字里没有点"直接拼，落地是 `报告..png`，
   * 而那个名字会原样进资料库、进文件系统、进用户看到的每一处。
   */
  return { name: `${name.endsWith('.') ? name : `${name}.`}${added}`, added };
}
