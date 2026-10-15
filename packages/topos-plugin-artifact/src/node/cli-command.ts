import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { openWorkspaceContext } from '@topos/core';
import {
  cliCommandContribution,
  type PluginCliCommandContext,
  type PluginCliCommandContribution,
} from '@topos/plugin-node-api';

import { searchUserArtifacts } from '../user-library.js';
import { artifactLibraryFor } from '../runtime.js';
import { explainLookup } from '../library/tombstone.js';
import type { ArtifactEntry } from '../library/records.js';
import type { ArtifactQuery } from '../library/search.js';
import {
  artifactDetail,
  artifactLine,
  EMPTY_LIST_HINT,
  EMPTY_SEARCH_HINT,
  userArtifactLine,
} from '../cli-format.js';

const EXIT_CODES = { OK: 0, USAGE: 2 } as const;

interface ArtifactFilter {
  readonly runId?: string;
  readonly artifactKind?: string;
  readonly label?: string;
  readonly history: boolean;
}

type ArtifactInput =
  | { readonly action: 'list'; readonly filter: ArtifactFilter }
  | { readonly action: 'show'; readonly id: string }
  | { readonly action: 'get'; readonly id: string; readonly out?: string };

type ParseResult<T> = { readonly input: T } | { readonly error: string };

function valueAt(argv: readonly string[], index: number): string | undefined {
  const value = argv[index];
  return value === undefined || value.startsWith('-') ? undefined : value;
}

function parseArtifactList(argv: readonly string[]): ParseResult<ArtifactInput> {
  const filter: Record<string, string | boolean | undefined> = { history: false };
  const fields: Readonly<Record<string, string>> = {
    '--run': 'runId',
    '--kind': 'artifactKind',
    '--label': 'label',
  };
  for (let index = 0; index < argv.length;) {
    const token = argv[index] ?? '';
    if (token === '--history') {
      filter.history = true;
      index += 1;
      continue;
    }
    const field = fields[token];
    if (field === undefined) {
      return { error: `未知参数：${token}` };
    }
    const value = valueAt(argv, index + 1);
    if (value === undefined) {
      return { error: `${token} 需要一个值` };
    }
    filter[field] = value;
    index += 2;
  }
  return { input: { action: 'list', filter: filter as unknown as ArtifactFilter } };
}

function parseArtifactTarget(
  action: 'show' | 'get',
  argv: readonly string[],
): ParseResult<ArtifactInput> {
  const id = valueAt(argv, 0);
  if (id === undefined) {
    return { error: `artifact ${action} 需要一个产物标识` };
  }
  if (action === 'show') {
    return argv.length === 1 ? { input: { action, id } } : { error: `未知参数：${argv[1]}` };
  }
  if (argv.length === 1) {
    return { input: { action, id } };
  }
  const token = argv[1];
  const out = valueAt(argv, 2);
  if ((token !== '-o' && token !== '--out') || out === undefined || argv.length !== 3) {
    return {
      error: token === '-o' || token === '--out' ? `${token} 需要一个目录` : `未知参数：${token}`,
    };
  }
  return { input: { action, id, out } };
}

export function parseArtifactCommand(argv: readonly string[]): ParseResult<ArtifactInput> {
  const action = argv[0];
  if (action === 'list') {
    return parseArtifactList(argv.slice(1));
  }
  if (action === 'show' || action === 'get') {
    return parseArtifactTarget(action, argv.slice(1));
  }
  return { error: `artifact 只有 list / show / get 三个子命令，收到：${action ?? '（空）'}` };
}

export function parseLibraryCommand(
  argv: readonly string[],
): ParseResult<{ readonly search?: string; readonly all: boolean }> {
  let search: string | undefined;
  let all = false;
  for (let index = 0; index < argv.length;) {
    const token = argv[index] ?? '';
    if (token === '--all') {
      all = true;
      index += 1;
      continue;
    }
    if (token !== '--search') {
      return { error: `未知参数：${token}` };
    }
    search = valueAt(argv, index + 1);
    if (search === undefined) {
      return { error: '--search 需要一个检索词' };
    }
    index += 2;
  }
  return { input: { ...(search === undefined ? {} : { search }), all } };
}

function print(
  entries: readonly ArtifactEntry[],
  context: PluginCliCommandContext,
  empty: string,
): number {
  if (entries.length === 0) {
    context.io.out(empty);
  } else {
    entries.forEach((entry) => context.io.out(artifactLine(entry)));
  }
  return EXIT_CODES.OK;
}

async function withWorkspace<T>(
  context: PluginCliCommandContext,
  run: (workspace: Awaited<ReturnType<typeof openWorkspaceContext>>) => Promise<T>,
): Promise<T> {
  const workspace = await openWorkspaceContext(context.runtime, {
    userId: context.userId,
    workspaceId: context.workspaceId,
    createIfMissing: false,
  });
  try {
    return await run(workspace);
  } finally {
    workspace.dispose();
  }
}

function queryOf(filter: ArtifactFilter): ArtifactQuery {
  return {
    includeCleaned: true,
    includeHistory: filter.history,
    ...(filter.runId === undefined ? {} : { runId: filter.runId }),
    ...(filter.artifactKind === undefined
      ? {}
      : { kind: filter.artifactKind as ArtifactQuery['kind'] }),
    ...(filter.label === undefined ? {} : { labels: [filter.label] }),
  };
}

async function executeArtifact(context: PluginCliCommandContext): Promise<number> {
  const parsed = parseArtifactCommand(context.argv);
  if ('error' in parsed) {
    context.io.err(parsed.error);
    return EXIT_CODES.USAGE;
  }
  return withWorkspace(context, async (workspace) => {
    const library = artifactLibraryFor(workspace);
    if (parsed.input.action === 'list') {
      return print(await library.search(queryOf(parsed.input.filter)), context, EMPTY_LIST_HINT);
    }
    const lookup = await library.get(parsed.input.id);
    if (lookup.kind !== 'available' && parsed.input.action === 'get') {
      context.io.err(explainLookup(lookup));
      return EXIT_CODES.USAGE;
    }
    if (lookup.kind === 'missing') {
      context.io.err(explainLookup(lookup));
      return EXIT_CODES.USAGE;
    }
    if (parsed.input.action === 'show') {
      const excerpt =
        lookup.kind === 'cleaned'
          ? undefined
          : (await context.runtime.preview.preview(lookup.entry.artifact)).preview?.excerpt;
      artifactDetail({
        entry: lookup.entry,
        excerpt,
        cleaned: lookup.kind === 'cleaned' ? explainLookup(lookup) : undefined,
      }).forEach(context.io.out);
      return EXIT_CODES.OK;
    }
    const content = await library.fetch(parsed.input.id);
    const target = path.resolve(parsed.input.out ?? '.', lookup.entry.artifact.name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
    context.io.out(
      `已取回 ${lookup.entry.artifact.name} → ${target}（${content.byteLength} 字节）`,
    );
    return EXIT_CODES.OK;
  });
}

async function executeLibrary(context: PluginCliCommandContext): Promise<number> {
  const parsed = parseLibraryCommand(context.argv);
  if ('error' in parsed) {
    context.io.err(parsed.error);
    return EXIT_CODES.USAGE;
  }
  const query = {
    includeCleaned: true,
    ...(parsed.input.search === undefined ? {} : { text: parsed.input.search }),
  };
  const empty = parsed.input.search === undefined ? EMPTY_LIST_HINT : EMPTY_SEARCH_HINT;
  if (parsed.input.all) {
    const found = await searchUserArtifacts(context.runtime, context.userId, query);
    if (found.length === 0) {
      context.io.out(empty);
    } else {
      found.forEach((entry) => context.io.out(userArtifactLine(entry)));
    }
    return EXIT_CODES.OK;
  }
  return withWorkspace(context, async (workspace) =>
    print(await artifactLibraryFor(workspace).search(query), context, empty),
  );
}

function command(
  execute: (context: PluginCliCommandContext) => Promise<number>,
): PluginCliCommandContribution {
  return cliCommandContribution({
    async execute(context) {
      try {
        return await execute(context);
      } catch (error) {
        context.io.err(error instanceof Error ? error.message : String(error));
        return EXIT_CODES.USAGE;
      }
    },
  });
}

export const artifactCliCommand = command(executeArtifact);
export const libraryCliCommand = command(executeLibrary);
