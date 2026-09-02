import type { Mention } from './mention.js';

/** 宿主落盘之后回的东西：一条**工作区内的相对路径**。 */
export interface UploadedFile {
  readonly path: string;
}

/** 把一份文件交给宿主。给不出即没有这条能力——界面据此决定摆不摆按钮。 */
export type UploadFile = (name: string, base64Bytes: string) => Promise<UploadedFile | undefined>;

/**
 * 文件内容 → base64。
 *
 * 控制面是 JSON-RPC，塞不下裸字节；base64 是两端都不必再商量的那一种表示。
 * `readAsDataURL` 会带一段 `data:<mime>;base64,` 前缀，这里剥掉——宿主要的是内容，
 * 不是一个自称类型的信封（类型由文件名与它自己的探测说了算）。
 */
export function readFileBase64(file: File): Promise<string | undefined> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const value = typeof reader.result === 'string' ? reader.result : '';
      const comma = value.indexOf(',');
      resolve(comma === -1 ? undefined : value.slice(comma + 1));
    };
    reader.onerror = () => resolve(undefined);
    reader.readAsDataURL(file);
  });
}

/**
 * 上传一份文件，成了就给出该插进消息的那个 mention。
 *
 * **复用 `file` 这一类**：附件不是第四种东西，它就是工作区里的一份文件，只不过来路
 * 是用户。另造一类的代价是提交、历史 hydrate、投影三处都要各认一遍。
 *
 * 失败就返回 `undefined`，不插 chip——插了就是在消息里说一份并不存在的文件，
 * 而模型会照着那条路径去读，然后拿到一个它无从解释的错误。
 */
export async function uploadAsMention(
  file: File,
  upload: UploadFile,
): Promise<Mention | undefined> {
  const bytes = await readFileBase64(file);
  if (bytes === undefined) {
    return undefined;
  }
  const saved = await upload(file.name, bytes).catch(() => undefined);
  if (saved === undefined || saved.path === '') {
    return undefined;
  }
  return { kind: 'file', id: saved.path, label: savedNameOf(saved.path) };
}

/**
 * 芯片上写哪个名字：**宿主真正落盘的那个，不是用户挑的那个。**
 *
 * 两者会不一样，而且是宿主有意为之：同名不覆盖会加后缀（`报告-2.md`），文件名里两个
 * 平台不待见的字符会被换成 `_`（`uploads.ts` 的 `uploadNameOf`）。
 *
 * 用原名当标签的后果是**用户在三处看到三个名字，一个正确的都没有**：芯片上是他挑的
 * 那个、消息里是被 mention 文法剥过的那个、盘上是宿主改过的那个。他下次打开 `@`
 * 会看到一个自己没起过的名字，而中间没有任何一处说过发生了什么。
 *
 * 取 `saved.path` 的最后一段就三处一致了——**它也正是 `@` 选择器里那一行显示的名字**
 * （宿主的 `workspace-files.ts` 回的 `name` 就是这一段）。
 */
function savedNameOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? path : path.slice(slash + 1);
}
