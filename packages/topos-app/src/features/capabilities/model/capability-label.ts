const contributedLabels = new Map<string, string>();
export function registerCapabilityLabels(
  rows: readonly { capabilityId: string; title: string }[],
): void {
  for (const row of rows) {
    contributedLabels.set(row.capabilityId, row.title);
  }
}
export function capabilityBlockLabelOf(id: string): string {
  return contributedLabels.get(id) ?? LABELS[id] ?? id;
}

/**
 * 给人看的名字。**认不出的原样显示标识**（与工具名同一条纪律）：将来多一块时，
 * 一个陌生的英文词比一行被吞掉的能力强——后者会让用户以为这台机器上没有它。
 */
const LABELS: Readonly<Record<string, string>> = {
  work: '工作项',
  subagent: '子代理',
  team: '团队',
  workflow: '流程',
  memory: '记忆',
  context: '上下文',
  artifact: '产物',
  skill: '技能',
  'app-theme': '外观',
  'image-understanding': '图像理解',
  'image-generation': '图像生成',
  mcp: 'MCP',
  'external-agent': 'Agent 运行时',
  connectors: '助理通道',
  'desktop-pet': '桌面宠物',
  trajectory: '轨迹',
};
