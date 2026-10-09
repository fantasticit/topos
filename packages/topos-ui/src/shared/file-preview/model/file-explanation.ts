/**
 * 一份文件为什么打不开。三种结局在 `data-explain-kind` 上分得开——它们的后续处置完全不同：
 * 可用的能取回，已移除的只剩记录，不存在的说明标识本身就错了。文字全由文件来源给。
 */
export interface FileExplanation {
  readonly id: string;
  readonly kind: 'available' | 'removed' | 'missing';
  readonly text: string;
  readonly name?: string | undefined;
}
