/**
 * 一张**部署方口径**的边界表：写/读工作区之外一律需要人过目。
 *
 * ## 为什么它长在测试里，而不是长在 `src/` 里
 *
 * `@topos/core` 的 design D7 明写库不自带默认边界表，命令行同样不替部署方猜一张。
 * 两条加起来的后果很具体：**审批这条链在本宿主上永远不会被真的走一遍**——
 * 而审批恰恰是协议里最难事后修改的部分（改它要同时动应答帧、裁决枚举、
 * 每个宿主的按键处理）。
 *
 * 所以这份表存在的唯一目的是**把那条链真的走通**：它是一个部署方会写的东西的
 * 最小样本，供默认套件与真端点冒烟共用同一份——两边验的必须是同一张表，
 * 否则"真端点上走通了"证明不了"默认套件里跑的那条路"。
 *
 * ## 判据
 *
 * 扫入参里出现的每一个绝对路径：只要有一个落在工作区文件根之外，就要人过目。
 * 覆盖 `Read` / `Write` / `Edit` 的 `path` 字段，也覆盖 `Bash` 命令行里写死的路径——
 * 后者才是真实部署里最常见的越界形态。
 *
 * `enforcedBy: 'policy'`：这是**我们的规则推断出来的**越界，不是内核事实上拦下的。
 * 谎报成 `kernel` 会让界面以为"问了也没用"，从而放弃询问用户。
 */
import path from 'node:path';

import type { AccessMode, BoundaryGuard, BoundaryViolation } from '@topos/core';

/** 只读的工具名。其余一律按写处置——拿不准时往严的那边倒。 */
const READ_ONLY_TOOLS = new Set(['Read', 'Glob', 'Grep', 'Bash']);

/**
 * 绝对路径的粗略形状。**宁可多认几个**：多问一次好过漏拦一次。
 *
 * 前面那个否定回顾不是可有可无的：少了它，`./inside.txt` 里的 `/inside.txt`
 * 会被当成一条绝对路径，于是每一条相对路径命令都要弹一次审批——
 * 而"把用户淹在弹窗里"正是一张糟糕的边界表的第一种死法。
 */
const ABSOLUTE_PATH = /(?<![A-Za-z0-9._\-/])\/[A-Za-z0-9._\-/]+/g;

function isInside(target: string, root: string): boolean {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** 把入参里所有字符串摊平。工具入参的形状由工具自定，这里不假设任何字段名。 */
function stringsIn(value: unknown, depth = 0): readonly string[] {
  if (typeof value === 'string') {
    return [value];
  }
  if (depth > 4 || value === null || typeof value !== 'object') {
    return [];
  }
  return Object.values(value as Record<string, unknown>).flatMap((each) =>
    stringsIn(each, depth + 1),
  );
}

/** 入参里第一个落在工作区之外的绝对路径。没有就是没越界。 */
export function firstOutsidePath(input: unknown, filesRoot: string): string | undefined {
  for (const text of stringsIn(input)) {
    const candidates = path.isAbsolute(text) ? [text] : (text.match(ABSOLUTE_PATH) ?? []);
    for (const match of candidates) {
      const resolved = path.resolve(match);
      if (!isInside(resolved, filesRoot)) {
        return resolved;
      }
    }
  }
  return undefined;
}

/**
 * 「工作区之外一律需要审批」。
 *
 * 返回 `undefined` 即本次调用没有穿越任何需要人过目的边界——这是绝大多数调用的
 * 结局，也是这张表**不会把用户淹在弹窗里**的原因。
 */
export function outsideWorkspaceGuard(filesRoot: string): BoundaryGuard {
  const root = path.resolve(filesRoot);
  return (subject): BoundaryViolation | undefined => {
    const outside = firstOutsidePath(subject.input, root);
    if (outside === undefined) {
      return undefined;
    }
    const access: AccessMode = READ_ONLY_TOOLS.has(subject.toolName) ? 'read' : 'write';
    return {
      kind: 'path.outside',
      path: outside,
      workspaceRoot: root,
      access,
      // 我们**推断**它越界，不是内核拦下的。谎报成 kernel 会让界面以为问也没用。
      enforcedBy: 'policy',
    };
  };
}
