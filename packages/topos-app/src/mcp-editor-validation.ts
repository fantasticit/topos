import { type McpSecretDraft, validateSecretDrafts } from './mcp-secret-editor.js';

export type McpEditorField = 'id' | 'name' | 'command' | 'cwd' | 'url' | 'secrets' | 'trust';
export type McpEditorErrors = Readonly<Partial<Record<McpEditorField, string>>>;

interface McpEditorValue {
  readonly existing?: { readonly transport: 'stdio' | 'streamable-http' } | undefined;
  readonly id: string;
  readonly name: string;
  readonly transport: 'stdio' | 'streamable-http';
  readonly command: string;
  readonly cwd: string;
  readonly url: string;
  readonly allowInsecureHttp: boolean;
  readonly secrets: readonly McpSecretDraft[];
}

export function validateMcpEditor(value: McpEditorValue): McpEditorErrors {
  const errors: Partial<Record<McpEditorField, string>> = {};
  const id = value.id.trim();
  if (id === '') {
    errors.id = '请输入服务器 ID。';
  } else if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(id)) {
    errors.id = '服务器 ID 只能包含小写字母、数字和单个连字符。';
  }
  if (value.name.trim() === '') {
    errors.name = '请输入用于识别此服务器的显示名。';
  }
  if (value.transport === 'stdio') {
    validateStdio(value, errors);
  } else {
    validateHttp(value, errors);
  }
  const secretError = validateSecretDrafts(value.secrets);
  if (secretError !== undefined) {
    errors.secrets = secretError;
  }
  return errors;
}

function validateStdio(
  value: McpEditorValue,
  errors: Partial<Record<McpEditorField, string>>,
): void {
  if (value.command.trim() === '') {
    errors.command = '请输入要启动的命令。';
  }
  const cwd = value.cwd.trim();
  if (cwd !== '' && !/^(?:[A-Za-z]:[\\/]|\\\\|\/)/u.test(cwd)) {
    errors.cwd = '自定义工作目录必须使用绝对路径。';
  }
}

function validateHttp(
  value: McpEditorValue,
  errors: Partial<Record<McpEditorField, string>>,
): void {
  if (value.url.trim() === '' && value.existing?.transport === 'streamable-http') {
    return;
  }
  let url: URL;
  try {
    url = new URL(value.url.trim());
  } catch {
    errors.url = '请输入完整的 HTTP 或 HTTPS 地址。';
    return;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    errors.url = '连接地址只能使用 HTTP 或 HTTPS。';
    return;
  }
  if (url.protocol === 'http:' && !isLoopback(url.hostname) && !value.allowInsecureHttp) {
    errors.url = '非本机明文 HTTP 需要先启用对应的风险确认。';
  }
}

function isLoopback(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '::1' ||
    hostname === '[::1]' ||
    /^127(?:\.\d{1,3}){3}$/u.test(hostname)
  );
}
