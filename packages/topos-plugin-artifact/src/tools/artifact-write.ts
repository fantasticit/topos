/**
 * **落点这一半，两个工具共用的那一条实现。**
 *
 * `artifact_publish` 与 `artifact_draft` 的差别只有两点：落在哪个目录、进不进资料库。
 * 「落在哪个目录」这件事本身——校验名字、拼路径、过工作区边界、写字节、登记读过——
 * 一个字都不该写两遍。本仓反复吃亏于「同一件事两份实现然后漂移」，而这里漂移的
 * 表现最难发现：其中一个工具悄悄绕过边界判定自己拼路径，只测另一个的用例照样全绿。
 *
 * ## 为什么模型给的是名字而不是路径
 *
 * 旧契约收的是一个**已经存在的工作区路径**，交付因此是两步：先自己 `Write` 到某处，
 * 再指着它发布。第一步就是错的来源——实测「经常写错文件或者漏写文件」。提示词里那句
 * 「最终交付物写进 `out/`」治不了它：那正是**要模型自己记住的路径约定**。
 *
 * 新契约把落点从模型手里整个拿走：它只说「这份东西叫什么、内容是什么」，
 * 往哪儿写由装配决定（`ArtifactRuntimeConfig.outputDir` 改的是装配，不是模型要学的东西）。
 *
 * ## 名字仍然要过两道
 *
 * ## 扩展名不补，但那句话要说出口
 *
 * 实测里模型写入 `book_summary`、随后按 `book_summary.md` 去读，找不到。**原样落盘是对的**
 * ——猜调用方意图是这一层最不该做的事。缺的只是那句话：原说明举的例子带扩展名，
 * 而一个举例只示范了正确形态，排除不掉错误形态。
 *
 * `assertArtifactName` 管**词法**（不能是绝对路径、不能含 `..` 与空段），
 * `guardWritePath` 管**文件系统语义**（realpath 之后仍落在本次运行的可写根内，因此指向
 * 外面的软链同样被拒）。两道都要：前者拦得住 `../../x`，拦不住一条指向工作区外的软链；
 * 后者反过来。少任何一道，「名字」就成了一条可以逃出去的路径。
 */
import { ArtifactError, assertArtifactName } from '../artifact/types.js';

import { guardWritePath, messageOf } from '@topos/core/tool-guard';
import type { ToolContext, ToolInputSchema, ToolResult } from '@topos/core';
import { stringField, toolFailure } from '@topos/core/extension';

/** 两个工具共用的那两个入参。**没有 path**——落点不是模型的事。 */
export function landingSchemaProperties(what: string): ToolInputSchema['properties'] {
  return {
    contents: { description: `${what}的完整内容。`, type: 'string' },
    name: {
      description:
        `${what}的名称，可含 / 表示层级（如 report/2024/q1.csv）。不是路径，别带 ..。` +
        '扩展名要自己写全，系统按给的名字原样落盘、不会替你补。',
      type: 'string',
    },
  };
}

export interface LandedFile {
  /** 落盘后的绝对路径。 */
  readonly path: string;
  /** 相对工作区根的落点，形如 `out/report.md`。**回话里给的是它**，不是绝对路径。 */
  readonly at: string;
  /** 规范化后的名称（`\` 已换成 `/`）。产物记录里存的就是它。 */
  readonly name: string;
  readonly content: Uint8Array;
}

export type LandingOutcome =
  | { readonly kind: 'landed'; readonly file: LandedFile }
  | { readonly kind: 'rejected'; readonly result: ToolResult };

/**
 * 把一份内容落进工作区里的某个约定目录。
 *
 * **先校验再落盘**：一次名字非法的调用不该在盘上留下半个文件，也不该建出目录来。
 */
export async function landArtifactFile(
  context: ToolContext,
  dir: string,
  input: unknown,
): Promise<LandingOutcome> {
  const contents = stringField(input, 'contents');
  if (contents === undefined) {
    return {
      kind: 'rejected',
      result: toolFailure('invalid-input', 'contents 必须是字符串（这份东西的完整内容）。'),
    };
  }
  let name: string;
  try {
    name = assertArtifactName(stringField(input, 'name'));
  } catch (error) {
    const reason = error instanceof ArtifactError ? error.message : messageOf(error);
    return {
      kind: 'rejected',
      result: toolFailure(
        'invalid-input',
        `${reason}。name 是这份东西的名称，不是路径——落在哪个目录由运行时决定，你不必也不能指定。`,
      ),
    };
  }
  const at = `${dir}/${name}`;
  const guarded = guardWritePath(context, at);
  if (guarded.kind === 'rejected') {
    return { kind: 'rejected', result: guarded.result };
  }
  const content = new TextEncoder().encode(contents);
  try {
    await context.fs.writeBytes(guarded.path, content);
  } catch (error) {
    return {
      kind: 'rejected',
      result: toolFailure('write-failed', `写入失败：${messageOf(error)}`),
    };
  }
  // 刚写出去的文件当然是"已经知道内容"的：登记它，后续 `Edit` / `Write` 覆盖不必再读一遍。
  context.ledger.markRead(guarded.path);
  return { kind: 'landed', file: { path: guarded.path, at, name, content } };
}
