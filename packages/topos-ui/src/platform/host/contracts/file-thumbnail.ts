/**
 * 一份文件缩略图的三档答复。**契约放在这里，不在界面里**：写它的是宿主（经文件的 owner），
 * 读它的有数据层与界面两处，而两处都不该去对方那儿取这个形状。
 *
 * `unavailable` 与 `none` **不许合成一档**：前者是"接了提供方，但这一张出不来"，
 * 后者是"这套装配就没接"。合成之后，一个从来就没有缩略图能力的宿主会让界面对每一张图
 * 说"这张图出了问题"。这与 `PREVIEW_DEGRADE_REASONS` 分三档是同一条理由。
 */
export type FileThumbnail =
  | { readonly state: 'ready'; readonly mediaType: string; readonly bytes: string }
  | { readonly state: 'unavailable' }
  | { readonly state: 'none' };
