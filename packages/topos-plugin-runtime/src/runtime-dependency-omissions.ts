/**
 * **永不随包的传递依赖**：插件清单 `topos.runtimeDependencyOmissions` 列出的包名，铺运行时依赖时
 * 整枝跳过——不解析、不复制、不进目标平台变体的裁决（所以也不会因此判为「目标变体未安装」）。
 *
 * 用于某个依赖按平台可选地带着体积巨大、或按边界不该随包分发的程序本体，而插件在运行时改用
 * 用户本机已有的那一份。名单只能列出这个插件运行时依赖闭包里确实遇到的包名；别的插件的闭包
 * 也遇到同一个名字却没有声明省略时整次拒绝——省略只对声明它的插件成立，不能顺带剪掉别人的依赖。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

/** 读一个工作区包声明的省略名单；没声明即空。形状不对当场抛。 */
export async function runtimeDependencyOmissionsOf(
  packageRoot: string,
): Promise<ReadonlySet<string>> {
  const manifestPath = path.join(packageRoot, 'package.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
    readonly topos?: { readonly runtimeDependencyOmissions?: unknown } | undefined;
  };
  const raw = manifest.topos?.runtimeDependencyOmissions;
  if (raw === undefined) {
    return new Set();
  }
  if (
    !Array.isArray(raw) ||
    raw.some((name) => typeof name !== 'string' || name.trim() === '') ||
    new Set(raw).size !== raw.length
  ) {
    throw new TypeError(
      `${manifestPath} 的 topos.runtimeDependencyOmissions 必须是不重复的包名数组。`,
    );
  }
  return new Set(raw as string[]);
}

/** 一次铺设里每个工作区包的根、省略名单，以及依赖图上被省略剪掉的边。 */
export interface OmissionAudit {
  readonly owner: string;
  readonly omissions: ReadonlySet<string>;
  /** 这个工作区包直接依赖（已解析进图）的包根。 */
  readonly roots: readonly string[];
  /** 这个工作区包自己的依赖里被省略剪掉的名字。 */
  readonly omittedAtRoot: readonly string[];
}

/**
 * 铺设后核对：每个包声明的省略名都要在它自己的闭包里遇到过；闭包里遇到被省略的名字、自己却没
 * 声明的包，整次拒绝。`graph` 是包根到子包根的边，`omittedEdges` 是包根上被省略剪掉的名字。
 */
export function assertRuntimeDependencyOmissions(
  audits: readonly OmissionAudit[],
  graph: ReadonlyMap<string, readonly { readonly source: string }[]>,
  omittedEdges: ReadonlyMap<string, readonly string[]>,
): void {
  for (const audit of audits) {
    const seen = new Set(audit.omittedAtRoot);
    const visited = new Set<string>();
    const pending = [...audit.roots];
    for (let source = pending.pop(); source !== undefined; source = pending.pop()) {
      if (visited.has(source)) {
        continue;
      }
      visited.add(source);
      for (const name of omittedEdges.get(source) ?? []) {
        seen.add(name);
      }
      pending.push(...(graph.get(source) ?? []).map((child) => child.source));
    }
    const unknown = [...audit.omissions].filter((name) => !seen.has(name));
    if (unknown.length > 0) {
      throw new Error(
        `${audit.owner} 的 topos.runtimeDependencyOmissions 列了不在其运行时依赖闭包里的包：${unknown.join('、')}。`,
      );
    }
    const undeclared = [...seen].filter((name) => !audit.omissions.has(name));
    if (undeclared.length > 0) {
      throw new Error(
        `${audit.owner} 的运行时依赖闭包需要 ${undeclared.join('、')}，但它被别的插件声明为不随包；` +
          '省略只对声明它的插件成立。',
      );
    }
  }
}
