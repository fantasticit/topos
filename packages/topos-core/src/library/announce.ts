/**
 * 发布宣告：**协议上那两个产物事件的唯一发出点**（design D8）。
 *
 * `artifact.published` 与 `artifact.superseded` 的投影函数早就写好了（`artifact/view.ts`），
 * 编解码往返也测过——但在此之前**没有任何生产路径会发出它们**。一个只在测试里
 * 出现过的事件，和没有这个事件的区别只在文档上：宿主界面里"这次跑出了什么"
 * 仍然只能等运行结束后去翻资料库。
 *
 * 做成资料库的**装饰器**，而不是在收录与显式发布两条路径上各发一次，判据只有一条：
 * **两条路都必然经过 `publish`**。装在那里，就不存在"将来加了第三条产生路径却忘了发"
 * 这种漏法——新路径要么经过发布，要么根本造不出产物。
 *
 * 预览是**可选的一环**：接了就把摘要一并带上线，没接就只发元数据。
 * 后者不是缺陷（design D9：降级形态是可用状态），因此这里既不报错也不留痕。
 */
import { artifactPublishedEvent, artifactSupersededEvent } from '../artifact/view.js';
import type { Artifact } from '../artifact/types.js';
import type { PublishArtifactInput } from '../artifact/publish.js';
import type { ArtifactPreviewInput } from '../artifact/view.js';
import type { PreviewSeam } from '../preview/seam.js';
import type { ArtifactPublishedEvent, ArtifactSupersededEvent } from '../protocol/events.js';

import type { ArtifactLibrary } from './library.js';

/**
 * 事件出口。
 *
 * 刻意只收这两种事件，而不是整个 `AgentEventSink`：本模块发不出别的东西，
 * 把出口写宽等于允许它将来悄悄发点别的。宿主那个更宽的 sink 照样传得进来
 * （接受更宽入参的函数可以顶替接受更窄入参的位置）。
 */
export type ArtifactAnnouncer = (event: ArtifactPublishedEvent | ArtifactSupersededEvent) => void;

export interface AnnouncePublicationsOptions {
  readonly library: ArtifactLibrary;
  readonly emit: ArtifactAnnouncer;
  /** 预览接缝。不给即事件不带摘要——**降级形态是可用状态**。 */
  readonly preview?: PreviewSeam | undefined;
}

/** 取一份摘要。接缝承诺永不抛异常，因此这里没有失败分支要处理。 */
async function previewOf(
  seam: PreviewSeam | undefined,
  artifact: Artifact,
): Promise<ArtifactPreviewInput | undefined> {
  if (seam === undefined) {
    return undefined;
  }
  return (await seam.preview(artifact)).preview;
}

/**
 * 给资料库套上宣告。
 *
 * 只换掉 `publish` 一个方法，其余原样透传：装饰器不该顺手改变检索、取回与清理的行为，
 * 那会让"接不接宣告"变成一个影响面不明的开关。
 *
 * **先发布后宣告**：宣告失败也不能让一件已经落库的产物看起来像没发布成功；
 * 反过来的顺序则会宣告一件可能根本没写进去的东西。
 *
 * **发布事件排在取代事件之前**：取代只发两个标识，接收方得先从发布事件里
 * 认识新的那一件，否则它拿到的是一条指向未知对象的边。
 */
export function announcePublications(options: AnnouncePublicationsOptions): ArtifactLibrary {
  const { library, emit, preview } = options;

  return Object.freeze({
    ...library,

    async publish(input: PublishArtifactInput): Promise<Artifact> {
      const artifact = await library.publish(input);
      const summary = await previewOf(preview, artifact);
      emit(artifactPublishedEvent(artifact, summary));
      if (artifact.supersedes !== undefined) {
        emit(artifactSupersededEvent(artifact.supersedes, artifact.id));
      }
      return artifact;
    },
  });
}
