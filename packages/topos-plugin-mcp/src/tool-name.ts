import { createHash } from 'node:crypto';

const SIMPLE_TOOL_NAME = /^[A-Za-z0-9_-]+$/;
const MAX_TOOL_NAME_LENGTH = 64;
const DIGEST_LENGTH = 12;

export function exposedToolName(serverId: string, remoteName: string): string {
  const prefix = `mcp__${serverId}__`;
  if (
    SIMPLE_TOOL_NAME.test(remoteName) &&
    `${prefix}${remoteName}`.length <= MAX_TOOL_NAME_LENGTH
  ) {
    return `${prefix}${remoteName}`;
  }
  const digest = createHash('sha256')
    .update(remoteName, 'utf8')
    .digest('hex')
    .slice(0, DIGEST_LENGTH);
  const normalized = normalizedStem(remoteName);
  const stemLength = Math.max(1, MAX_TOOL_NAME_LENGTH - prefix.length - digest.length - 1);
  return `${prefix}${normalized.slice(0, stemLength)}_${digest}`;
}

function normalizedStem(remoteName: string): string {
  const normalized = remoteName
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '');
  return normalized === '' ? 'tool' : normalized;
}
