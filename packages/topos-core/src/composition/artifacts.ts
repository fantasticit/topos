/**
 * 组合根 · 产物的宣告接线。
 *
 * 产物只有两条产生路径——约定输出目录的轮次末收录（`agent.ts`）与显式发布工具
 * （`tools.ts`）——而它们都要把结果发上协议。接线写在这一个文件里，两处共用，
 * 是为了不出现"一条路发了、另一条忘了发"的形态：那种漏法在界面上表现为
 * "有时候能看见产出、有时候看不见"，而它取决于模型这次选了哪条路。
 *
 * 宿主没接事件出口时**原样返回资料库**，不套装饰器：套上去只会为每次发布
 * 白算一遍预览，而那要把内容整个读一遍。
 */
import { announcePublications } from '../library/announce.js';
import type { ArtifactLibrary } from '../library/library.js';
import type { AgentEventSink } from '../loop/types.js';

import type { RunContext } from './run.js';

export function announcedArtifacts(
  run: RunContext,
  events: AgentEventSink | undefined,
): ArtifactLibrary {
  const workspace = run.session.workspace;
  if (events === undefined) {
    return workspace.artifacts;
  }
  return announcePublications({
    library: workspace.artifacts,
    emit: events,
    // 预览接缝在进程层：接没接提供方由部署方决定，这里只管把它递过去。
    preview: workspace.process.preview,
  });
}
