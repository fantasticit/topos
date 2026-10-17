/**
 * 清单里的一条扩展能力 / 专家：名字 + 一句话适用时机。
 *
 * **描述可能没有**——工作区里躺着用户手写的、没有 frontmatter 的扩展能力，抠不出描述
 * 不等于它不存在。缺了描述照常显示这一条，只是少一行字。
 */
export interface AssetAvatarRef {
  readonly workspaceId: string;
  readonly name: string;
  readonly path: string;
  readonly revision: string;
}

export interface ListedAsset {
  readonly name: string;
  readonly description?: string | undefined;
  readonly origin?: 'user' | 'workspace' | undefined;
  readonly removable?: true | undefined;
  readonly preset?: true | undefined;
  readonly avatar?: AssetAvatarRef | undefined;
  /**
   * 给人看的称呼（内置专家那批是**人名**，如「寇豆码」）与职业。
   *
   * **两栏都是后台报上来的**（`expert.list` 走 `expertDisplayOf`），界面不自己造：
   * 它们写在专家卡自己的 JSON 里，而这一侧连那份文件都读不到。
   *
   * 扩展能力的展示名来自随附元数据；缺席时仍以标识显示。
   */
  readonly displayName?: string | undefined;
  readonly profession?: string | undefined;
}
