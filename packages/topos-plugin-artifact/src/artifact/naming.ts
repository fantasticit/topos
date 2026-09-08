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
 * 媒体类型：**名字优先，内容兜底**。
 *
 * 名字赢是有理由的：一份被刻意命名为 `.bin` 的 PNG，调用方要的就是 `.bin`。
 * 只有名字答不出来（后缀缺席，或者后缀根本不在表里）时才轮到字节说话。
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
 * 来源后缀的采信范围。
 *
 * 来源路径是**不可信输入**：`报告 v1.2 终稿`、`x.thisisnotanextension`、`archive.tar.gz.bak`
 * 这些都能让 `extensionOf` 返回一段不是扩展名的东西，接到名字后面只会造出一个更难看懂的
 * 名字。只收「短、纯字母数字」这一类——漏采信退回按魔数补或不补，误采信没有下限。
 */
const PLAUSIBLE_EXTENSION = /^[a-z0-9]{1,8}$/;

function extensionFromSource(sourceName: string | undefined): string | undefined {
  if (sourceName === undefined) {
    return undefined;
  }
  const extension = extensionOf(sourceName);
  return PLAUSIBLE_EXTENSION.test(extension) ? extension : undefined;
}

/**
 * 名字没带扩展名时，按已知事实补一段。
 *
 * **名字自己带了扩展名就一个字不动**——那是调用方的声明，见文件头。
 * 都答不出来时同样不动，`added` 缺席，由调用方在回执里把「这份东西没有扩展名」说出口。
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
  return added === undefined ? { name } : { name: `${name}.${added}`, added };
}
