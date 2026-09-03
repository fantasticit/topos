export class HostError extends Error {
  readonly code: string;
  readonly httpStatus: number;
  readonly rpcCode: number;
  readonly details: Readonly<Record<string, unknown>>;

  constructor(
    code: string,
    message: string,
    options: {
      httpStatus?: number;
      rpcCode?: number;
      cause?: unknown;
      details?: Readonly<Record<string, unknown>>;
    } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'HostError';
    this.code = code;
    this.httpStatus = options.httpStatus ?? 400;
    this.rpcCode = options.rpcCode ?? -32000;
    this.details = options.details ?? {};
  }
}

export function isHostError(value: unknown): value is HostError {
  return value instanceof HostError;
}

/**
 * 「还没选工作区」这一句**只许有一处**。
 *
 * 此前它在六个文件里各抄了一遍，逐字相同——而那份逐字相同的原文一句话里用了三个词
 * 指同一件事（工作区 / 空间 / 工作空间）。抄六遍的东西不会被改六遍，所以这里收成
 * 一个函数：改措辞只需改这一处，六个调用点自动跟上。
 *
 * 用词以界面上的名字为准：侧边栏那一栏叫「工作区」，新建入口是它右侧的加号
 * （`AppSidebar.tsx`）。术语的裁决写在 `rules/user-facing-copy.md` 的术语表里。
 */
export function failWorkspace(): never {
  throw new HostError(
    'NO_WORKSPACE',
    '尚未选择工作区，无法继续。请在左侧的「工作区」中选择一个，或点击该栏右侧的加号新建一个。',
  );
}
