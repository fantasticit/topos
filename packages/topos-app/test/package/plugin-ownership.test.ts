import path from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
function filesUnder(root: string): readonly string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

it('App 不携带消息通道插件的组件、控制方法或私有标识', () => {
  const forbidden =
    /@topos\/plugin-assistant-channels|\b(?:ChannelAssistants|ChannelPreferences|useConnectorPort|legacyAssistantId)\b|\b(?:connector\.list|assistant\.(?:local|open|list|remove|save))\b/g;
  const leaks = filesUnder(source).flatMap((file) => {
    const matches = readFileSync(file, 'utf8').match(forbidden);
    return matches === null
      ? []
      : matches.map((match) => `${path.relative(source, file)}: ${match}`);
  });

  expect(leaks).toEqual([]);
});

it('团队黑板调用只认 control 声明，不固定官方插件 owner', () => {
  const file = path.join(
    source,
    'features',
    'conversation',
    'data',
    'activity',
    'board-commands.ts',
  );

  expect(readFileSync(file, 'utf8')).not.toContain('@topos/plugin-team');
});
