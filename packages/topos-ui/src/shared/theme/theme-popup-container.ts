/** 浮层保留所属文档的根主题，不挂到会裁剪内容的滚动区。 */
export function themePopupContainer(trigger?: HTMLElement): HTMLElement {
  return trigger?.ownerDocument.body ?? document.body;
}
