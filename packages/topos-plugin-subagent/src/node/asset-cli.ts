import type { PluginCliCommand, PluginCliCommandContext, PluginCliWorkspace } from '@topos/core';

export interface AssetCliSource {
  names(): Promise<readonly string[]>;
  read(name: string): Promise<string | null>;
  diagnostics?(): Promise<readonly string[]>;
  readonly emptyHint: string;
}

/** 同形只读资产命令的通用语法，具体来源与诊断由各插件提供。 */
export function assetCliCommand(
  name: string,
  label: string,
  source: (opened: PluginCliWorkspace) => AssetCliSource,
): PluginCliCommand {
  return {
    name,
    summary: `查看${label}`,
    help: [
      { kind: 'command', args: 'list', description: `列出可用${label}。` },
      { kind: 'command', args: 'show <名>', description: `查看指定${label}的内容。` },
    ],
    run: (context) => runAssetCli(name, label, source, context),
  };
}

async function runAssetCli(
  name: string,
  label: string,
  sourceFor: (opened: PluginCliWorkspace) => AssetCliSource,
  context: PluginCliCommandContext,
): Promise<number> {
  const error = invalidArgs(name, context.argv);
  if (error !== undefined) {
    context.io.err(error);
    return 2;
  }
  const [action, target] = context.argv;
  let opened: PluginCliWorkspace | undefined;
  try {
    if (context.services.openWorkspace === undefined) {
      throw new Error('当前宿主没有提供工作区打开服务。');
    }
    opened = await context.services.openWorkspace({ createIfMissing: true });
    const source = sourceFor(opened);
    const names = [...(await source.names())].sort();
    if (action === 'list') {
      if (names.length === 0) {
        context.io.out(source.emptyHint);
      } else {
        for (const one of names) {
          context.io.out(one);
        }
      }
      for (const line of (await source.diagnostics?.()) ?? []) {
        context.io.err(line);
      }
      return 0;
    }
    const body = await source.read(target ?? '');
    if (body === null) {
      context.io.err(
        `没有名为 ${target} 的${label}；可选：${names.length === 0 ? '（一个都没有登记）' : names.join(' / ')}。`,
      );
      return 2;
    }
    context.io.out(body.replace(/\r?\n$/u, ''));
    return 0;
  } catch (error) {
    context.io.err(error instanceof Error ? error.message : String(error));
    return 2;
  } finally {
    await opened?.dispose();
  }
}

function invalidArgs(name: string, argv: readonly string[]): string | undefined {
  const [action, target] = argv;
  if (action !== 'list' && action !== 'show') {
    return `${name} 只有 list / show 两个子命令，收到：${action ?? '（空）'}`;
  }
  if (action === 'list' && target !== undefined) {
    return `未知参数：${target}`;
  }
  if (argv.length > 2) {
    return `未知参数：${argv[2]}`;
  }
  if (action === 'show' && (target === undefined || target.startsWith('-'))) {
    return `${name} show 需要一个名字`;
  }
  return undefined;
}
