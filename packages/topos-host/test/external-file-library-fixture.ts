import type { ExternalFileLibrary, ExternalFilePublishInput } from '@topos/plugin-external-agent';
import type { AgentEvent } from '@topos/core/protocol';

/**
 * 合成的入库端口：宿主包不依赖资料库插件，这里只记下宿主交出的是哪份字节、叫什么名字。
 * 真实资料库的版本链、去重与回放由验收包穿真实宿主验证
 * （`topos-plugin-acceptance/test/host/external-file-library-wire.test.ts`）。
 */
export function memoryFileLibrary(): ExternalFileLibrary & {
  readonly published: ExternalFilePublishInput[];
} {
  const published: ExternalFilePublishInput[] = [];
  return {
    published,
    async publish(input) {
      published.push(input);
      const id = `file-${String(published.length)}`;
      const frame: AgentEvent = { type: 'notice', level: 'info', message: `入库 ${input.name}` };
      return { id, frames: [frame] };
    },
    async restoreVersions() {
      return [];
    },
    async fetchReference(input) {
      const hit = published.find((_, index) => `file-${String(index + 1)}` === input.id);
      if (hit === undefined) {
        throw new Error('引用的文件已不可用，请在资料库中确认或重新上传。');
      }
      return { name: hit.name, content: hit.content };
    },
  };
}
