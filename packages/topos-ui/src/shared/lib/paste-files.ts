/**
 * **从一次粘贴（或拖放）里把文件挑出来。** 纯函数，不认识上传怎么发生。
 *
 * ## 三条判断，每条都对应一种坏法
 *
 *  1. **有富文本就不算文件粘贴。** 从别处复制一段富文本时，剪贴板里常常**同时**带着
 *     `text/html`（或 `text/rtf`）与一张渲染快照（Word、办公套件、网页都这样）。只看
 *     `files.length > 0` 的话，用户粘一段字会平白上传一张图，而他要的那段字反而没进去。
 *     **只有纯文本不算**：从访达复制文件时，WebKit 给的是文件本身加一段 `text/plain`
 *     （文件名）。按"有文本就当文本"判，用户粘进来的是一行文件名而不是附件。
 *  2. **截图没有文件名。** 系统截图剪贴板里那个 `File` 的 `name` 常常是空串或
 *     `image.png` 这种占位。落进工作区必须有个**能认出来的名字**，否则 `uploads/`
 *     里很快堆满同名文件、彼此覆盖。所以这里补一个带时间的名字。
 *  3. **目录拖不进来。** 拖一个文件夹时 `DataTransferItem` 也在 `files` 里，但它的
 *     `type` 是空、`size` 是 0，读出来是一段空字节。**宁可不接**——上传一个空文件比
 *     报错更难查。
 *
 * ## 为什么与 `ComposerAttach` 共用下游
 *
 * 挑出来之后走的是同一条 `uploadAsMention`：粘贴不是第四种附件来源，它就是"用户给了
 * 一份文件"。另造一条的代价是上传失败、插 chip、清理三处各写一遍。
 */

/** 剪贴板里那点东西，抽成本模块认得的形状（`DataTransfer` 在 jsdom 里造不出来）。 */
export interface ClipboardLike {
  readonly files?: ArrayLike<File> | undefined;
  /** 按格式取剪贴板里的文本。有 `text/html` 或 `text/rtf` 即这是一次富文本粘贴（判据 1）。 */
  getData?: ((format: string) => string) | undefined;
}

/** 带着这些格式的粘贴是一段富文本，附带的文件只是它的渲染快照（判据 1）。 */
const RICH_TEXT_FORMATS = ['text/html', 'text/rtf'] as const;

/** 截图这类无名文件的落名前缀。带上时刻，`uploads/` 里才不会互相覆盖。 */
const PASTED_PREFIX = 'pasted';

/** 媒体类型 → 扩展名。只覆盖粘贴板里真会出现的那几种。 */
const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/svg+xml': '.svg',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
};

/**
 * 这次粘贴该上传哪些文件。**返回空数组即"当普通粘贴处理"**，调用方据此决定拦不拦。
 *
 * `now` 由调用方给：无名文件的落名里带时刻，而一个读时钟的纯函数没法稳定地测。
 */
export function filesFromClipboard(data: ClipboardLike, now: number): readonly File[] {
  const rich = RICH_TEXT_FORMATS.some((format) => (data.getData?.(format) ?? '') !== '');
  if (rich) {
    return [];
  }
  const files = Array.from(data.files ?? []);
  return files.filter(usable).map((file, index) => named(file, now, index));
}

/**
 * 拖进来的文件。与粘贴**共用同一条挑选规则，但不看文本**——拖一段选中的文字进来时
 * `files` 本来就是空的，而拖文件时浏览器也会顺带给一个 `text/plain`（文件名），
 * 按粘贴那条规则判会把每一次拖放都当成文本。
 */
export function filesFromDrop(data: ClipboardLike, now: number): readonly File[] {
  return Array.from(data.files ?? [])
    .filter(usable)
    .map((file, index) => named(file, now, index));
}

/**
 * 这份东西值得上传吗。
 *
 * **空字节一律不接**：拖一个目录进来时它也在 `files` 里（`size` 为 0、`type` 为空），
 * 而上传一个空文件比当场不接更难查——模型会拿到一条指向空文件的路径。
 */
function usable(file: File): boolean {
  return file.size > 0;
}

/**
 * 给无名文件补一个名字。
 *
 * 判据是**名字里有没有扩展名**，不是名字空不空：Chrome 给系统截图的 `name` 是
 * `image.png`（有扩展名，留着即可），而 Safari 给的是空串。一次粘多张时用序号区分，
 * 否则同一毫秒里的两张会重名。
 */
function named(file: File, now: number, index: number): File {
  const name = file.name.trim();
  if (name !== '' && name.includes('.')) {
    return file;
  }
  const extension = EXTENSIONS[file.type] ?? '';
  const suffix = index === 0 ? '' : `-${String(index + 1)}`;
  return new File([file], `${PASTED_PREFIX}-${String(now)}${suffix}${extension}`, {
    type: file.type,
  });
}
