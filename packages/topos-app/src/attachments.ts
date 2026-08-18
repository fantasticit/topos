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
  return { kind: 'file', id: saved.path, label: file.name };
}
