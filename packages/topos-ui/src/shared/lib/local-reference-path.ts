/**
 * 一条本地引用里指向文件的那一段：去掉查询串与锚点（topos-workspace-file-links，design.md D3 第 1 步）。
 *
 * 本期只打开文件，不支持行号锚点。渲染时取文件名、判是不是图片，与工作区判定都按这一段——只此一处，
 * 免得三处各剥一遍、哪天剥法不一致。
 */
export function localReferencePathOf(raw: string): string {
  return raw.split(/[?#]/)[0] ?? '';
}
