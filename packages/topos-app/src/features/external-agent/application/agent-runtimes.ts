/**
 * **「Agent 运行时」那一档的档案 → 创建 Agent 时那张运行时表的候选。**
 *
 * ## 这里就是「两个插件的组合」发生的地方
 *
 * 运行时那份配置住在 `@topos/plugin-external-agent`（`topos.external-agent` 命名空间），
 * 创建 Agent 那张表住在 `@topos/plugin-team`。**组合发生在组合根，不发生在插件之间**
 * ——CLAUDE.md 只认三条横向依赖，`team → external-agent` 不在其中，加一条依赖会让
 * 「团队」从此认得外部 Agent 的全部形状。裁决与样板见
 * `openspec/changes/topos-agent-runtime/design.md` D3（样板取自 `preview.seam`）。
 *
 * ## 为什么必须有这一步
 *
 * 此前那张表来自「智能体」页自己扫的一遍本机（`PATH`、`~/.nvm`、macOS 上的
 * ChatGPT.app，逐个 `--version`）。于是用户在运行时那一档配好的程序路径与模型，
 * 创建 Agent 时**一个字都用不上**：两边各扫一次、各存一份，而屏幕上没有一处说得出
 * 哪份作数。
 */
import { useCallback, useEffect, useState } from 'react';
import type { AgentRuntimeOption } from '@topos/ui/surface.js';

import type { ExternalAgentPort, ExternalProfile } from '../model/types.js';

/**
 * **停用的不进候选**：用户在那一档上关掉它，意思就是"这台机器上先别用它"。摆在候选里
 * 的话，建出来的 Agent 一派活就失败，而屏幕上没有一处说得出为什么。
 *
 * **没配模型就不给这个键**：下游据"有没有它"决定要不要给命令行传参，一个空串会被传成
 * `--model ""`，命令行当场报错。
 */
export function agentRuntimeOptionsOf(
  profiles: readonly ExternalProfile[],
): readonly AgentRuntimeOption[] {
  return profiles
    .filter((profile) => profile.enabled)
    .map((profile) => ({
      id: profile.id,
      name: profile.name,
      provider: profile.provider,
      command: profile.command,
      ...(profile.model === undefined || profile.model === '' ? {} : { model: profile.model }),
    }));
}

/**
 * 读一次那一档的配置，映射成运行时候选。
 *
 * **读不动就当一个都没有**，不抛：那张表少了本机那一组仍然做得成事（内置与已存的远程
 * 照常可选），而表单上那行说明会指向运行时那一档。**宿主给不出端口时交 `undefined`**，
 * 界面据"给没给"决定怎么说——那与"配置读失败"是两件事。
 */
export function useAgentRuntimes(
  port: ExternalAgentPort | undefined,
): readonly AgentRuntimeOption[] | undefined {
  const [options, setOptions] = useState<readonly AgentRuntimeOption[]>([]);
  const load = useCallback(() => {
    if (port === undefined) {
      return undefined;
    }
    let alive = true;
    void port
      .list()
      .then((catalog) => {
        if (alive) {
          setOptions(agentRuntimeOptionsOf(catalog.profiles));
        }
      })
      .catch(() => {
        if (alive) {
          setOptions([]);
        }
      });
    return () => {
      alive = false;
    };
  }, [port]);
  useEffect(load, [load]);
  return port === undefined ? undefined : options;
}
