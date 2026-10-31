import { codeOf, messageOf } from '@/shared/lib/report-error.js';

/**
 * 右栏预览失败时显示什么。
 *
 * 文件不存在（`WORKSPACE_BROWSER_NOT_FOUND`）按 UX-03 给三段式，文字由界面按错误码给出、带上
 * 用户点的那个工作区相对路径——宿主那一侧的原文不再出现在界面上（design.md D6）。
 * 其余失败沿用宿主给的一句话：那些消息本来就是写给用户的（`workspace-browser.ts`）。
 */
export interface PreviewFailure {
  readonly what: string;
  readonly why?: string;
  readonly next?: string;
}

export function previewFailureOf(error: unknown, path: string): PreviewFailure {
  if (codeOf(error) === 'WORKSPACE_BROWSER_NOT_FOUND') {
    return {
      what: `未找到文件 ${path}`,
      why: '它可能已被移动、重命名或删除。',
      next: '请在左侧目录中查找该文件；若刚刚生成，可刷新目录后重试。',
    };
  }
  return { what: browserFailureMessageOf(error) };
}

/** 目录树与预览区共用的一句话：宿主给的话照用，宿主没话可说时给一句通用的。 */
export function browserFailureMessageOf(error: unknown): string {
  return (error instanceof Error && messageOf(error)) || '读取失败，请重试。';
}
