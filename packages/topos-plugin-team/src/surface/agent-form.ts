/** 本机发现与自定义表单**共用**的两样：缺省工具面，以及从显示名派生稳定标识。 */
/*
 * command-tool-name: 非数据用法——这里写的是**存进 Agent 档案的白名单**，与八份内置专家
 * 资产逐字同一种写法：本机真正注册的那个名字由解析那一侧对，不由这份数据枚举。
 *
 * **命令工具只列 `Bash`**：
 * `resolveExpertConfig` 的 `registeredNameOf` 负责把它对到本机真正注册的那一个
 * （Windows 上是 `PowerShell`）。两个名字都列，那件能力会在工具表里出现两次。
 * command-tool-name: 非数据用法——这里写的是可移植白名单，只用规范拼法。
 */
export const DEFAULT_TOOLS = ['Read', 'Glob', 'Grep', 'Write', 'Edit', 'Bash'] as const;

export function idOf(name: string): string {
  const ascii = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  if (ascii !== '') {
    return ascii;
  }
  let hash = 0;
  for (const char of name) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) | 0;
  }
  return `agent-${Math.abs(hash).toString(36)}`;
}
