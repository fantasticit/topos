// command-tool-name: 非数据用法 — 仅输出展示层规范名称；实际 shell 由 Antigravity 执行，不选择本机命令工具。
/** 原生观察保持不变；通用投影只把语义字段用于摘要，原始参数放在证据对象内。 */
const TOOLS: Readonly<Record<string, readonly [string, string, readonly string[]]>> = {
  run_command: ['Bash', 'CommandLine', ['command']],
  write_to_file: ['Write', 'TargetFile', ['path', 'file_path']],
  replace_file_content: ['Edit', 'TargetFile', ['path', 'file_path']],
  multi_replace_file_content: ['Edit', 'TargetFile', ['path', 'file_path']],
  view_file: ['Read', 'AbsolutePath', ['path', 'file_path']],
  grep_search: ['Grep', 'Query', ['pattern']],
  code_search: ['Grep', 'Query', ['query', 'pattern']],
  find_by_name: ['Glob', 'Pattern', ['pattern']],
  list_dir: ['Glob', 'DirectoryPath', ['path']],
};

export function antigravityTool(name: string, parameters: Readonly<Record<string, unknown>>) {
  const mapping = Object.hasOwn(TOOLS, name) ? TOOLS[name] : undefined;
  if (!mapping) {
    return { name, input: parameters };
  }
  const [canonical, source, keys] = mapping;
  const value = parameters[source];
  const input: Record<string, unknown> = { providerInput: parameters };
  if (typeof value === 'string' && value.trim() !== '') {
    for (const key of keys) {
      input[key] = value;
    }
  }
  return { name: canonical, input };
}
