/**
 * **补全扩展名这一族，接在落点上的那一半。**
 *
 * 纯逻辑（「该叫什么」「是什么格式」）在 `artifact/naming.ts`；这里只做把它接到落点上
 * 的那件事——补完之后重新解析路径、把「名字这一格发生了什么」整理成回执要用的形状。
 *
 * **单独一个文件，而不是堆在 `artifact-write.ts` 里**：那份文件已经在守四件事（名字的
 * 两道闸、分段账本、三条来源互斥、读写分开报错），再往里加一族就不是"落点这一半"了。
 */
import { DEFAULT_MEDIA_TYPE } from '../artifact/media.js';
import { completeArtifactName, hasPlausibleExtension, inferMediaType } from '../artifact/naming.js';

import type { ToolContext, ToolResult } from '@topos/core';
import { guardWritePath } from '@topos/core/tool-guard';
import { toolFailure } from '@topos/core/extension';

/**
 * 名字解析出来的落点。
 *
 * **与「写字节」分成两步**，因为有一条路只要落点不要写：`artifact_publish` 收尾时
 * （只给名字、不给内容）要读回盘上那份完整的内容进库。合成一步的话，那条路就只能靠
 * 再写一遍已经在盘上的东西来拿到路径——一次没有任何理由的覆盖，而且它会把并发写进来
 * 的内容盖掉。
 */
export interface ArtifactTarget {
  /** 绝对路径。 */
  readonly path: string;
  /** 相对工作区根的落点，形如 `out/report.md`。**回话里给的是它**，不是绝对路径。 */
  readonly at: string;
  /** 规范化后的名称（`\` 已换成 `/`）。产物记录里存的就是它。 */
  readonly name: string;
}

export type TargetOutcome =
  | { readonly kind: 'target'; readonly target: ArtifactTarget }
  | { readonly kind: 'rejected'; readonly result: ToolResult };

/**
 * 落盘时对名字做过什么。**回执要据它说话**——这一格是那次交付事故的第二道防线。
 *
 * `added` 有值即「名字原本没有扩展名，工具按已知事实补了一段」；`missing` 为真即
 * 「这份东西落在了一个看不出格式的名字上」。后者不是错误，但**必须说出口**：
 * 静默成功是事故的放大器，调用方在当场拿不到任何信号，错误只能等用户点开时才暴露。
 */
export interface ArtifactNaming {
  readonly added?: string;
  readonly missing: boolean;
  /**
   * 名字看不出格式、但**内容看得出**时，认出来的媒体类型。
   *
   * 这一格是为了让回执说真话。`missing` 的意思是「名字看不出格式」，**不是**「格式答
   * 不出来」——`方案 v2.1` 加一张 PNG 两者都成立，而那份产物在界面上是预览得了的。
   * 少了这一格，回执只能笼统地说一句「格式无法判定、预览不了」，而它同一句话里刚报过
   * `image`：自相矛盾的提醒会被当成噪音，那正是这条提醒最不该有的下场。
   */
  readonly detected?: string;
}

/**
 * 名字（**已经过词法校验**）→ 落点。
 *
 * 单独一层，是因为补全扩展名之后要再解析一次：名字变了，路径就变了，而**那道文件系统闸
 * 不许因此少过一遍**。`out/插画` 可写不代表 `out/插画.png` 可写——后者可以是一条指向
 * 工作区之外的软链，而补名恰好把落点从"已经验过的那个"换成了"没验过的那个"。
 */
export function targetAt(context: ToolContext, dir: string, name: string): TargetOutcome {
  const at = `${dir}/${name}`;
  const guarded = guardWritePath(context, at);
  if (guarded.kind === 'rejected') {
    return { kind: 'rejected', result: guarded.result };
  }
  return { kind: 'target', target: { path: guarded.path, at, name } };
}

/**
 * 「这个名字看不出格式」——**判据比补名那一侧宽**。
 *
 * `方案 v2.1` 在补名那一侧算"已经有扩展名了，别动它"（改名不可逆，存疑不动），
 * 在这一侧算"看不出格式"（出声零成本）。整段推导写在 `artifact/naming.ts` 的
 * `completeArtifactName` 上。少了这一格，`方案 v2.1` 这类名字**既不补、也不出声**，
 * 那正是这次要治的病换了个名字形态又回来了。
 */
export function namingOf(name: string, content: Uint8Array, added?: string): ArtifactNaming {
  const missing = !hasPlausibleExtension(name);
  const detected = missing ? inferMediaType(name, content) : DEFAULT_MEDIA_TYPE;
  return {
    ...(added === undefined ? {} : { added }),
    ...(detected === DEFAULT_MEDIA_TYPE ? {} : { detected }),
    missing,
  };
}

export type CompletedOutcome =
  | { readonly kind: 'target'; readonly target: ArtifactTarget; readonly naming: ArtifactNaming }
  | { readonly kind: 'rejected'; readonly result: ToolResult };

/**
 * 补全之后的落点被闸拒了。**必须说清那个名字是工具补出来的**——否则模型收到的是一句
 * 指着 `out/插画.png` 的拒绝，而它给的是 `插画`：它改不动那个 `.png`，因为那不是它写的。
 */
function rejectedAfterCompletion(result: ToolResult, name: string, added: string): ToolResult {
  const reason = typeof result.output === 'string' ? result.output.trim() : '';
  return toolFailure(
    'invalid-input',
    `你给的名字没带扩展名，工具按内容的格式把它补成了 ${name}（.${added}），` +
      `而这个落点过不了边界检查：${reason === '' ? '' : `${reason} `}` +
      '本次没有落盘、也没有交付任何东西。请换一个名字重试，并且自己把扩展名写全。',
  );
}

/**
 * **名字没带扩展名、而格式是已知事实时，把它补上**，随后重新解析落点。
 *
 * 整段理由在 `artifact/naming.ts` 的文件头（那次交付事故的复盘）。这里只说落点这一半：
 * 补名之后**盘上那份也必须叫新名字**——落盘一份、资料库记另一份的话，模型拿回执里的
 * 路径去读会读到不存在的文件，而那正是这条链上最难查的一类错。
 */
export function completeTarget(
  context: ToolContext,
  dir: string,
  target: ArtifactTarget,
  content: Uint8Array,
  sourceName?: string,
): CompletedOutcome {
  const completed = completeArtifactName(target.name, content, sourceName);
  if (completed.added === undefined) {
    return { kind: 'target', target, naming: namingOf(target.name, content) };
  }
  const guarded = targetAt(context, dir, completed.name);
  if (guarded.kind === 'rejected') {
    return {
      kind: 'rejected',
      result: rejectedAfterCompletion(guarded.result, completed.name, completed.added),
    };
  }
  return {
    kind: 'target',
    target: guarded.target,
    naming: namingOf(completed.name, content, completed.added),
  };
}
