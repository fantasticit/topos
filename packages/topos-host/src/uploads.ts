import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { DEFAULT_UPLOADS_DIRNAME } from '@topos/core/protocol';

import { HostError } from './errors.js';
import type { ToposHost } from './host.js';

/**
 * 用户上传的文件**叫什么名字**。
 *
 * 名字来自渲染层——也就是用户在文件选择器里挑的那个，里面可以有 `../`、可以有
 * 分隔符、可以是绝对路径。照单全收等于把「往工作区外任意位置写文件」这个能力
 * 交给渲染层，而它只该说得出「这份东西叫什么」。
 *
 * 因此只留**最后一段**（`path.basename` 两种分隔符都剥），再把剩下的危险字符换掉。
 * 剥完为空就是一次落不了盘的上传，交给调用方拒绝。
 */
export function uploadNameOf(raw: string): string | undefined {
  // Windows 的反斜杠在 POSIX 的 basename 眼里是普通字符，先统一。
  const flattened = raw.replaceAll('\\', '/');
  const base = path.posix.basename(flattened).trim();
  if (base === '' || base === '.' || base === '..') {
    return undefined;
  }
  /*
   * 分隔符已经没了；剩下的是控制字符与两个平台都不待见的那几个。
   *
   * 控制字符**逐个判码点**而不写进正则：`no-control-regex` 拦的正是"正则里藏着
   * 看不见的字节"，那条规矩是对的——显式比较读得出来，也测得到。
   */
  const safe = [...base]
    .map((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      return code < 0x20 || code === 0x7f || UNSAFE_NAME_CHARS.includes(ch) ? '_' : ch;
    })
    .join('');
  return safe === '' ? undefined : safe;
}

/**
 * 换成 `_` 的那些字符。
 *
 * 前七个（`<>:"|?*`）是两个平台都不待见的文件名字符。**后两个花括号是为了别的事**：
 * 界面把一份工作区文件塞进消息时用的是 mention 文法 `@file{标识|名字}`，而
 * `topos-app/src/mention.ts` 的 `sanitizeMentionPart` 会把标识里的 `{` `}` `|`
 * **剥掉**——那是删字符，不是转义。
 *
 * 于是一份叫 `设计稿{终版}.png` 的上传，落盘时原样保留花括号，进消息时却变成
 * `uploads/设计稿终版.png`：**一条盘上并不存在的路径**，模型读它拿到 ENOENT。而这个
 * 名字不是用户起的，是本函数留下来的——他没有任何办法自己发现，也没有一处会报错。
 *
 * `|` 本来就在表里，所以这条从来只对花括号成立；补上它们之后，**这条上传路径从此永远
 * 产得出引用得了的名字**。手动放进 `uploads/` 的文件不经过这里，那一半由界面挡
 * （`topos-app/src/workspace-files.ts` 的 `isReferenceableId`，它会连同原因一起说出口）。
 */
const UNSAFE_NAME_CHARS = '<>:"|?*{}';

/**
 * 同名时换一个名字。**不覆盖**：再传一次同名文件是"又给了一份"，不是"换掉刚才那份"，
 * 而覆盖掉的可能正是模型这一轮正在读的东西。
 *
 * 后缀加在扩展名之前（`图-2.png` 而不是 `图.png-2`）：扩展名决定别人怎么打开它。
 */
export function freshUploadName(name: string, taken: (candidate: string) => boolean): string {
  if (!taken(name)) {
    return name;
  }
  const ext = path.extname(name);
  const stem = ext === '' ? name : name.slice(0, -ext.length);
  for (let index = 2; index < 1_000; index += 1) {
    const candidate = `${stem}-${String(index)}${ext}`;
    if (!taken(candidate)) {
      return candidate;
    }
  }
  // 一千个同名文件之后不再猜：这时候用户遇到的是别的问题。
  throw new Error(`同名文件过多，无法为 ${name} 生成新的文件名。请重命名后重新上传。`);
}

/**
 * 真的把一份上传落到 `<工作区根>/uploads/` 下。
 *
 * 起名与落盘住在一起：名字的规矩（剥路径、换危险字符、同名不覆盖）与"写在哪"是
 * 同一件事的两半，拆到两个文件里，改了一半的人不会看见另一半。
 *
 * 名字剥完为空就返回 `undefined`——那是一次落不了盘的上传，由调用方决定怎么回话
 * （宿主要的是一个带 RPC 码的错误，而本模块不认识控制面）。
 */
export async function saveUploadTo(
  workspaceRoot: string,
  name: string,
  base64Bytes: string,
): Promise<{ path: string; bytes: number } | undefined> {
  const safe = uploadNameOf(name);
  if (safe === undefined) {
    return undefined;
  }
  const dir = path.join(workspaceRoot, DEFAULT_UPLOADS_DIRNAME);
  await mkdir(dir, { recursive: true });
  const chosen = freshUploadName(safe, (candidate) => existsSync(path.join(dir, candidate)));
  const bytes = Buffer.from(base64Bytes, 'base64');
  await writeFile(path.join(dir, chosen), bytes);
  return { path: `${DEFAULT_UPLOADS_DIRNAME}/${chosen}`, bytes: bytes.byteLength };
}

/**
 * 控制面那一档：按工作区标识找到根，落盘，把相对路径回给客户端。
 *
 * **写成自由函数而不是 `ToposHost` 的方法**：那个类顶着单文件 500 行的上限，
 * 而"上传落在哪"本来就属于本模块——名字的规矩与写入的位置是同一件事的两半。
 * 类只提供 `workspaceOf` 这一个它独有的东西，其余都在这里。
 */
export async function saveUploadFor(
  host: Pick<ToposHost, 'workspaceOf'>,
  workspaceId: string,
  name: string,
  base64Bytes: string,
): Promise<{ path: string; bytes: number }> {
  const workspace = await host.workspaceOf(workspaceId);
  const saved = await saveUploadTo(workspace.scope.root, name, base64Bytes);
  if (saved === undefined) {
    throw new HostError(
      'INVALID_PARAMS',
      '该文件名无法在本机保存，附件未上传。请重命名后重新选择。',
      { rpcCode: -32602 },
    );
  }
  return saved;
}
