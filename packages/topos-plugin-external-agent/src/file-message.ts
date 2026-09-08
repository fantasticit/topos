/** 本地文件链接由文件卡片承接；不扩大 Markdown 对任意文件地址的访问权限。 */
export function externalFileMessage(text: string): string {
  return text.replace(
    /\[([^\]\n]+)\]\((?:file:\/\/\/|[a-zA-Z]:[\\/]|\/[a-zA-Z]:\/)[^\n)]*\)/gu,
    '$1',
  );
}
