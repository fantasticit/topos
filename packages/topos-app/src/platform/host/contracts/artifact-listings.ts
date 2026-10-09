export interface LibraryRow {
  readonly canDeleteFile?: boolean;
  readonly id: string;
  /**
   * 这件产物来自哪个工作空间。**只有跨空间那一档才有**——单空间那一档里所有行都
   * 来自同一个地方，带上它是噪声。
   */
  readonly workspaceId?: string | undefined;
  readonly name: string;
  readonly kind: string;
  readonly status: string;
  readonly bytes: number;
  readonly createdAt: number;
  readonly mediaType: string;
  readonly sessionId: string;
  /** 产生这件产物的运行。历史回放据此把文件放回对应的助手轮次。 */
  readonly runId?: string | undefined;
  /**
   * 内容摘要。**用来折叠同一份字节的重复行**（`library-dedupe.ts`）——那两条的
   * 名字恰恰不同，按名字什么都抓不到。老宿主不回传它，因此是可缺省的。
   */
  readonly digest?: string | undefined;
  /**
   * 交付目录里那个文件还在不在。**三态，`undefined` 是其中一态**：老宿主不回这个
   * 字段，捞回来的残骸也说不出落点——那时什么都别说，别把"答不上来"显示成"没了"。
   *
   * 它与 `status` 是两件不同的事，别合并：`status` 说的是**资料库里那份内容**还在不在
   * （墓碑 = 已清理），这一位说的是**用户手上那个文件**还在不在。删掉 `out/` 只动后者，
   * 而那正是实测报的 bug——页面此前对此一个字都不说。
   */
  readonly delivered?: boolean | undefined;
}

/** 缩略图三档答复的形状住在通用契约里（硬切 C3b）；资料库这一侧沿用旧名。 */
export type { FileThumbnail as ArtifactThumbnail } from './file-thumbnail.js';
