/** 仅供图册组合：内容由预览入口提供，不登记产品路由或调用运行能力。 */
export interface PreviewAction {
  label: string;
  primary?: boolean;
  danger?: boolean;
  disabled?: boolean;
  dialog?: string;
}
export interface PreviewDialog {
  title: string;
  width?: number;
  blocks: PreviewBlock[];
  submit?: string;
}
export interface PreviewBlock {
  fill?: boolean;
  kind: 'group' | 'field' | 'code' | 'diff' | 'table' | 'tabs' | 'text' | 'notice';
  title?: string;
  description?: string;
  blocks?: PreviewBlock[];
  name?: string;
  control?: 'input' | 'textarea' | 'select' | 'switch' | 'segment';
  value?: string | boolean;
  options?: string[];
  rows?: number;
  body?: string;
  before?: string;
  after?: string;
  columns?: string[];
  records?: string[][];
  items?: { title: string; blocks: PreviewBlock[] }[];
  actions?: PreviewAction[];
  when?: { name: string; value: string | boolean };
}
export interface PreviewScene {
  id: string;
  title: string;
  placement: 'task' | 'page' | 'settings';
  description: string;
  icon?: string;
  fill?: boolean;
  previewLabel?: string;
  paneWidth?: number;
  blocks: PreviewBlock[];
  actions?: PreviewAction[];
  entries?: { title: string; description: string; blocks: PreviewBlock[] }[];
  dialog?: string;
  dialogs?: Record<string, PreviewDialog>;
  empty?: { title: string; description: string; action?: PreviewAction };
  unavailable?: string;
}
export type PreviewState = 'ready' | 'empty' | 'loading' | 'error' | 'unconnected';
