/**
 * 渲染失败的类别。消息是给模型转述、给用户看的（三段式由工具那一层补齐下一步），
 * 类别给调用方分支用——预览那一侧要分得清「LibreOffice 不可用」与「这个文件转不了」。
 */
export type DocumentRenderErrorCode =
  | 'unsupported-format'
  | 'unavailable'
  | 'too-large'
  | 'cannot-run'
  | 'timeout'
  | 'conversion-failed'
  | 'invalid-pdf';

export class DocumentRenderError extends Error {
  readonly code: DocumentRenderErrorCode;

  constructor(code: DocumentRenderErrorCode, message: string) {
    super(message);
    this.name = 'DocumentRenderError';
    this.code = code;
  }
}
