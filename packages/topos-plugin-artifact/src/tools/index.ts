/**
 * 产物四件套与协作页面读写工具。
 *
 * **刻意不在 core 的默认工具表里**，与 `ask_user` 同一先例：它们各要一份工作区级的
 * 资料库或一个由装配决定的落点，而那要到组合根的工作区层才装配得出来。本表只是让
 * 「装了哪几个」有个可断言的说法，装配在 `runtime.ts` 的 `artifactToolExtension()`。
 *
 * `artifact_draft` 与 `artifact_publish` 是**一对**：模型手里因此有「中间过程」与
 * 「最终交付」两个动作，两者都不必知道路径。少了前一个，模型的中间文件又得自己想
 * 位置——而那正是这次要治的病。
 */
export const ARTIFACT_TOOL_NAMES = [
  'artifact_draft',
  'artifact_publish',
  'artifact_search',
  'artifact_read',
  'collab_page_read',
  'collab_page_edit',
  'collab_file_search',
  'collab_file_read',
  'collab_file_write',
] as const;

export type ArtifactToolName = (typeof ARTIFACT_TOOL_NAMES)[number];

/*
 * `artifact-write.ts` 的 `landArtifactFile` / `landingSchemaProperties` **刻意不从这里转出**：
 * 它们是两个工具共用的内部件，包外零消费者。转出去就是给公开面加两个没人用的符号，
 * 而公开面上的每一个符号此后都是契约（`tdd-workflow.md` 的 Wire 自检抓的正是这类）。
 */
export type { ArtifactDraftToolOptions } from './artifact-draft.js';
export { ARTIFACT_DRAFT_TOOL_NAME, createArtifactDraftTool } from './artifact-draft.js';
export type { ArtifactPublishToolOptions } from './artifact-publish.js';
export { ARTIFACT_PUBLISH_TOOL_NAME, createArtifactPublishTool } from './artifact-publish.js';
export type { ArtifactSearchToolOptions } from './artifact-search.js';
export { ARTIFACT_SEARCH_TOOL_NAME, createArtifactSearchTool } from './artifact-search.js';
export type { ArtifactReadToolOptions } from './artifact-read.js';
export { ARTIFACT_READ_TOOL_NAME, createArtifactReadTool } from './artifact-read.js';
export { createCollabPageTools } from './collab-page.js';
export { createCollabFileTools } from './collab-file.js';
