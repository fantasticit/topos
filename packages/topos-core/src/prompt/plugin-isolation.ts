import type { AssembledPrompt } from './assemble.js';
import { assemblePrompt } from './assemble.js';
import type { PromptSectionOverride } from './override.js';
import type { PromptContext, PromptSection } from './section.js';
import { PromptError } from './section.js';
import type { PromptDirectory } from './watch.js';

export interface PluginPromptIssue {
  readonly owner: string;
  readonly phase: 'load' | 'assemble';
  readonly code: string;
  readonly sources: readonly string[];
  readonly message: string;
}

export interface PromptBatch {
  readonly owner?: string;
  readonly sources: readonly string[];
  readonly sections: readonly PromptSection[];
}

export interface PromptSnapshot {
  readonly batches: readonly PromptBatch[];
  readonly issues: readonly PluginPromptIssue[];
}

export interface SourceAssembledPrompt extends AssembledPrompt {
  /** 内置来源始终返回；可选以兼容宿主既有 PromptSource 实现。 */
  readonly issues?: readonly PluginPromptIssue[];
}

function issueOf(
  owner: string,
  sources: readonly string[],
  phase: PluginPromptIssue['phase'],
  error: unknown,
): PluginPromptIssue {
  return {
    owner,
    sources,
    phase,
    code: error instanceof PromptError ? error.code : 'PLUGIN_PROMPT_FAILED',
    message: error instanceof Error ? error.message : String(error),
  };
}

/** 一个 owner 的多个目录共享提交边界；核心与宿主来源不进入容错分支。 */
export async function loadPromptBatches(
  dirs: readonly PromptDirectory[],
  load: (entry: PromptDirectory) => Promise<readonly PromptSection[]>,
  isolate: boolean,
): Promise<PromptSnapshot> {
  const grouped = new Map<string | undefined, PromptDirectory[]>();
  for (const entry of dirs) {
    const owner = isolate && entry.origin.kind === 'plugin' ? entry.origin.plugin : undefined;
    const entries = grouped.get(owner) ?? [];
    entries.push(entry);
    grouped.set(owner, entries);
  }
  const batches: PromptBatch[] = [];
  const issues: PluginPromptIssue[] = [];
  for (const [owner, entries] of grouped) {
    const sources = entries.map(({ dir }) => dir);
    try {
      const sections = (await Promise.all(entries.map(load))).flat();
      batches.push({ ...(owner === undefined ? {} : { owner }), sources, sections });
    } catch (error) {
      if (owner === undefined) {
        throw error;
      }
      issues.push(issueOf(owner, sources, 'load', error));
    }
  }
  return { batches, issues };
}

export function assemblePromptBatches(
  snapshot: PromptSnapshot,
  registered: readonly PromptSection[],
  context: PromptContext,
  overrides: readonly PromptSectionOverride[],
): SourceAssembledPrompt {
  const issues = [...snapshot.issues];
  const counts = new Map<string, number>();
  for (const section of [...snapshot.batches.flatMap(({ sections }) => sections), ...registered]) {
    counts.set(section.id, (counts.get(section.id) ?? 0) + 1);
  }
  const sections = [...registered];
  for (const batch of snapshot.batches) {
    if (batch.owner === undefined) {
      sections.push(...batch.sections);
      continue;
    }
    try {
      sections.push(...preparePluginBatch(batch, counts, context));
    } catch (error) {
      issues.push(issueOf(batch.owner, batch.sources, 'assemble', error));
    }
  }
  return { ...assemblePrompt(sections, context, overrides), issues };
}

/** 条件与插值只求值一次；整批成功后才把本轮不可变正文交给最终装配器。 */
function preparePluginBatch(
  batch: PromptBatch,
  counts: ReadonlyMap<string, number>,
  context: PromptContext,
): readonly PromptSection[] {
  const conflict = batch.sections.find(({ id }) => (counts.get(id) ?? 0) > 1);
  if (conflict !== undefined) {
    throw new PromptError('DUPLICATE_SECTION_ID', `提示词节 id 冲突：${conflict.id}`, {
      id: conflict.id,
      source: conflict.source,
    });
  }
  const prepared: PromptSection[] = [];
  for (const section of batch.sections) {
    if (section.when !== undefined && !section.when(context)) {
      continue;
    }
    const text = section.render(context.vars ?? {});
    prepared.push({
      id: section.id,
      order: section.order,
      source: section.source,
      render: () => text,
    });
  }
  return prepared;
}
