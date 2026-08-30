/**
 * 预览面的词汇表（`topos-artifacts` design D9）。
 *
 * 一条贯穿本模块的定义，写在最前面因为它最容易被实现偏：
 * **降级形态是可用状态，不是缺陷。** 没有匹配的提供方时，界面按"类型 + 名称 + 大小"
 * 呈现——这已经足够让人认出那是什么、要不要取回来。因此本模块的返回值在结构上
 * 就没有失败分支：`descriptor` 永远有值，`preview` 只是多出来的那一份。
 *
 * 反过来说，若接缝能报错，界面就必须为"预览挂了"另写一条路径，而那条路径上
 * 除了一句道歉什么都显示不出来——名称和大小明明一直都在。
 */
import type { BlobLocator } from '../store/types.js';

/**
 * 要被预览的那一件东西。**本地端口，不是从交付面引过来的类型**（`CollectorLibrary`
 * 是同一条先例）。
 *
 * 这五个字段此前直接写成 `Artifact`，于是 `src/preview/**` 反向依赖 `src/artifact/**`。
 * 交付面搬进 `@topos/plugin-artifact` 之后那三行会变成 bare import，而
 * `test/preview/dependency-audit.test.ts` 断言本目录**一个非相对 import 都没有**
 * （"连 `node:` 内置都不碰"）——预览是 proposal 点名的"做对了的样板"，
 * 不该被交付面拖走。
 *
 * `kind` 因此从 `ArtifactKind` 放宽成 `string`，而这不是一次降级：协议上那个字段
 * （`ArtifactView.kind`）本来就是 `string`，理由写在它自己的注释里——**取值集合归
 * 产生它的那一块所有，接收方认不出显示个通用图标即可**。预览接缝在这件事上正是
 * 接收方：它拿 `kind` 只做一件事，原样放进降级形态里交给界面。
 */
export interface PreviewSubject {
  /** 粗分类。**不透明字符串**：谁在扩充这个集合是交付面的事，不是预览的事。 */
  readonly kind: string;
  readonly mediaType: string;
  readonly name: string;
  readonly bytes: number;
  /** 内容摘要；提供方缓存派生结果时使用，不得从定位符反推。 */
  readonly digest: string;
  /** 不透明定位符。 */
  readonly locator: BlobLocator;
}

/** 取内容用的对象库。同样按消费者需要裁剪，不引整份 `BlobStore`。 */
export interface PreviewBlobReader {
  get(locator: BlobLocator): Promise<Uint8Array>;
  put?(content: Uint8Array): Promise<{ readonly locator: BlobLocator; readonly bytes: number }>;
}

export interface PreviewResource {
  /** 派生内容的不透明定位符，宿主负责授权取回。 */
  readonly locator: BlobLocator;
  readonly mediaType: string;
}

/**
 * 提供方产出的摘要。三项都可缺——一个只会做缩略图的提供方不该被逼着编个摘录出来。
 *
 * 刻意只有这三项：它们是**呈现无关**的（一段文本、一个定位符、一个计数），
 * 换一套界面不用改协议。多加一项"渲染好的 HTML"之类，核心就得认识渲染结果了。
 */
export interface ArtifactPreview {
  /** 缩略图的不透明定位符。**不是地址**：转成本端可用形式是宿主的职责。 */
  readonly thumbnail?: BlobLocator | undefined;
  /** 文本摘录。 */
  readonly excerpt?: string | undefined;
  /** 页数一类的计数，供界面显示"共 N 页"。 */
  readonly pages?: number | undefined;
  /** 可直接展示的原文件或派生资源。 */
  readonly resource?: PreviewResource | undefined;
}

/**
 * 降级形态：**没有任何提供方时界面据以呈现的那一份**。
 *
 * 四项都来自产物元数据本身，不需要读一个字节的内容，因此它永远拿得到——
 * 这正是它能当作降级形态的原因。
 */
export interface PreviewDescriptor {
  /** 粗分类，界面据它选图标。**不透明字符串**，理由见 `PreviewSubject.kind`。 */
  readonly kind: string;
  readonly mediaType: string;
  readonly name: string;
  readonly bytes: number;
}

/**
 * 为什么只有降级形态。
 *
 * 三档分开是有意的：`no-provider` 说的是"这套装配就没接能处理它的提供方"（正常），
 * 后两档说的是"接了，但它没给出东西"（可能是缺陷）。合成一档，运维就无从判断
 * 该去接一个提供方，还是去修一个已经接上的。
 */
export const PREVIEW_DEGRADE_REASONS = [
  'no-provider',
  'provider-failed',
  'provider-empty',
] as const;
export type PreviewDegradeReason = (typeof PREVIEW_DEGRADE_REASONS)[number];

/** 提供方拿到的输入。**核心只说"这是什么、去哪儿取"，不带任何格式知识。** */
export interface PreviewInput {
  readonly locator: BlobLocator;
  readonly mediaType: string;
  readonly bytes: number;
  readonly name: string;
  readonly digest: string;
  /**
   * 按需取内容。**不预读**：多数提供方只看文件头，把一份几百兆的产物整个读进内存
   * 才发现用不上，是白花的钱。没装对象库时本方法拒绝——而不是给一份空内容，
   * 那会让提供方产出一个"看着成功"的空摘要。
   */
  read(): Promise<Uint8Array>;
  /** 把派生内容写回同一对象库，返回不透明定位符。 */
  write(content: Uint8Array): Promise<BlobLocator>;
}

/**
 * 预览提供方。**核心一个都不自带**，唯一的例外是文本摘录——它不需要格式知识。
 *
 * `supports` 与 `generate` 分开，是为了让"选不出提供方"在读任何内容之前就能定下来。
 */
export interface PreviewProvider {
  /** 提供方名称，出现在结果里供运维定位是谁产出的。 */
  readonly name: string;
  /** 声明能处理的媒体类型或文件名。**不读内容**——嗅探是提供方自己的事。 */
  supports(mediaType: string, name?: string): boolean;
  generate(input: PreviewInput): Promise<ArtifactPreview>;
}

/** 一次预览的结果。没有失败分支：`descriptor` 永远有值。 */
export interface PreviewOutcome {
  readonly descriptor: PreviewDescriptor;
  /** 提供方产出的摘要；降级时缺省。 */
  readonly preview?: ArtifactPreview | undefined;
  /** 产出它的提供方名；无人处理时缺省。 */
  readonly provider?: string | undefined;
  /** 为什么只有降级形态；有 `preview` 时缺省。 */
  readonly degraded?: PreviewDegradeReason | undefined;
  /** 提供方失败时的原因文本，供留痕。**界面不该拿它当正文显示。** */
  readonly failure?: string | undefined;
}
