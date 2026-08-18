import type { AgentTone } from './agent-identity.js';

/**
 * 插件权限的**中文名与风险档**。
 *
 * 这一屏是一次授权：用户点「启用」之前，唯一能据以判断的就是这几个词。把
 * `workspace-read`、`network` 原样摆出来，等于让他读接口——而这里恰恰是最不该
 * 让他猜的地方。
 *
 * **认不出的原样显示**（与工具名同一条纪律）：将来多一档权限时，一个陌生的词
 * 比一个被吞掉的权限强得多——后者会让用户以为自己批的是一份更小的清单。
 */
const CAPABILITIES: Readonly<Record<string, { readonly label: string; readonly tone: AgentTone }>> =
  {
    /*
     * **出网与起子进程是最高的两档。** 数据能离开这台机器、代码能在沙箱之外跑起来，
     * 后果都不可撤销——它们和"读几个文件"不该长得一样。
     */
    network: { label: '出网', tone: 'rose' },
    subprocess: { label: '起子进程', tone: 'rose' },
    'workspace-write': { label: '写工作区文件', tone: 'amber' },
    'workspace-read': { label: '读工作区文件', tone: 'slate' },
    'ask-user': { label: '向你提问', tone: 'slate' },
  };

export function capabilityLabelOf(capability: string): string {
  return CAPABILITIES[capability]?.label ?? capability;
}

/** 认不出的权限走**警示档**，不是中性档：不知道它要什么，就不该让它看起来无害。 */
export function capabilityToneOf(capability: string): AgentTone {
  return CAPABILITIES[capability]?.tone ?? 'amber';
}

/** 这个插件里最重的那一档权限。卡片头上那枚风险标记看它。 */
export function riskToneOf(capabilities: readonly string[]): AgentTone {
  if (capabilities.some((one) => capabilityToneOf(one) === 'rose')) {
    return 'rose';
  }
  if (capabilities.some((one) => capabilityToneOf(one) === 'amber')) {
    return 'amber';
  }
  return 'slate';
}
