/**
 * **压缩包的后缀表与缺省技能名**——两端共享的那一份判定。
 *
 * 为什么在协议层而不是留在 `node/skill-archive.ts` 里：界面上「上传压缩包装成技能」
 * 要在把几十 MB 的 base64 发出去**之前**说清「这个后缀我不认」，还要预览「它会装成
 * 什么名字」。而 `node/skill-archive.ts` 引 `node:zlib`，塞进 webview 的打包时
 * rollup 当场报 `"inflateRawSync" is not exported by "__vite-browser-external"`
 * ——那是实测出来的，不是推测。
 *
 * 于是只有两条路：界面自己再抄一份后缀表，或者把这两个**纯字符串**判定挪到界面
 * 引得到的地方。抄一份的下场与本目录 `paths.ts` 开头那句一字不差——**不报错**：
 * 界面预览 `charts`、盘上装出来叫别的；或者界面放行了一个解压侧当场拒绝的后缀，
 * 用户等完一次上传才看到失败。
 *
 * 解压那一侧（`node/skill-archive.ts`）转出本模块的同一个引用，不是复制。
 *
 * 本模块**不引 `node:path`**：`path.basename` 在 POSIX 上不认反斜杠，而这里要处理的
 * 恰好是从 Windows 传过来的那种名字；何况协议子模块整体禁 `node:*`（有扫描用例守着）。
 */

/**
 * 认得出来的后缀。**这张表只有一份**，界面靠它把「支持哪几种」原样说给用户，
 * 解压那一侧靠它决定认不认——两处各写一遍，就会出现「界面放行、解压拒绝」。
 */
export const ARCHIVE_SUFFIXES = ['.zip', '.tar.gz', '.tgz', '.tar'] as const;

/** 这个文件名看着是不是压缩包。**按扩展名判**：真正的判据是解析时的魔数。 */
export function isArchiveFile(file: string): boolean {
  const lower = file.toLowerCase();
  return ARCHIVE_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

/**
 * 只留路径的最后一段。**两种分隔符都剥**：从 Windows 传过来的名字带反斜杠，
 * 而 POSIX 的 `path.basename` 眼里那只是个普通字符——不剥的话技能会装成
 * `C:\Users\me\charts` 这么个名字，随后被 `isSafePathSegment` 拒掉，
 * 而用户看到的只是一句「技能名不合法」。
 */
function lastSegment(file: string): string {
  const flattened = file.replaceAll('\\', '/');
  const cut = flattened.lastIndexOf('/');
  return cut === -1 ? flattened : flattened.slice(cut + 1);
}

/**
 * 去掉压缩包扩展名，得到一个可以当技能名用的基名。
 *
 * 存在的理由：包里若把 `SKILL.md` 放在**顶层**，技能名此前会取到解压用的临时目录名
 * （`topos-skill-XXXXXX`）——用户上传 `charts.tar.gz`，装出来叫一串随机字符。
 *
 * 不是压缩包就原样给回最后一段；该不该用这个名字由调用方判（界面先问过
 * `isArchiveFile` 才会走到这里）。
 */
export function archiveBaseName(file: string): string {
  const base = lastSegment(file);
  const lower = base.toLowerCase();
  const suffix = ARCHIVE_SUFFIXES.find((one) => lower.endsWith(one));
  return suffix === undefined ? base : base.slice(0, base.length - suffix.length);
}
