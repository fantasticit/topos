/**
 * `artifact_publish`：把一份内容交付出去（design D6）。
 *
 * **模型给名字与内容，落点由工具决定**：内容落进约定交付目录，同时进工作区资料库
 * （界面据此展示，跨会话检索得到）。它不知道、也不需要知道那个目录叫什么。
 *
 * ## 契约改过一次，理由写在这里
 *
 * 旧契约收的是一个**已经存在的工作区路径**（`{ path }`），于是交付是两步：先自己
 * `Write` 到某处，再指着它发布。实测的失败是第一步——「经常写错文件或者漏写文件」。
 * 提示词里那句「最终交付物写进 `out/`」治不了它，因为那句话本身就是**要模型记住的
 * 路径约定**。新契约把落点整个从模型手里拿走，提示词里因此一个目录名都不必出现。
 *
 * **约定输出目录的轮次末收录仍在**，但它从"两条互补的路"之一降级成**兜底网**：
 * 模型拿别的工具（`Bash` 生成图表、`Write`）往交付目录里落了东西时，那条路仍把它
 * 收进资料库。两条路按内容摘要天然合流——本工具落盘之后立刻发布，收录器在轮次末
 * 扫到同一份字节，查得到就跳过，不会并排多出一条（`artifact/collect.ts` 那条判据）。
 *
 * 发布本身**不需要审批**——产出交付物是任务的正常部分。需要审批的是把产物写到
 * 工作区之外，那是跨越边界（design D11）。
 */
import type { ArtifactLibrary } from '../library/library.js';
import type { ArtifactEntry } from '../library/records.js';
import { isArtifactError } from '../artifact/types.js';
import { digestOf } from '../artifact/digest.js';

import {
  createAppendLedger,
  landOrReadArtifactFile,
  landingSchemaProperties,
  readArtifactSource,
  sourcePathSchemaProperty,
  type ArtifactNaming,
} from './artifact-write.js';

import { messageOf } from '@topos/core/tool-guard';
import type { Tool, ToolContext, ToolInputSchema, ToolResult } from '@topos/core';
import { fieldOf, stringField, toolFailure } from '@topos/core/extension';

export const ARTIFACT_PUBLISH_TOOL_NAME = 'artifact_publish';

const SCHEMA: ToolInputSchema = {
  properties: {
    ...landingSchemaProperties('交付物'),
    ...sourcePathSchemaProperty(),
    description: { description: '这份交付物是什么，供人在资料库里辨认。', type: 'string' },
    labels: {
      description: '标签，供后续检索收窄范围。',
      items: { type: 'string' },
      type: 'array',
    },
    supersedes: {
      description: '本产物取代了哪一个既有产物的标识（版本链只认显式声明）。',
      type: 'string',
    },
  },
  /*
   * **`contents` 不在必填里**，因为不给它是一个有意义的动作：「这份东西已经写完了，
   * 交付它」。分段写完最后一段之后走的就是这条路——它读回盘上那份完整的内容进资料库。
   * 把 `contents` 留在必填里的话，收尾就只能靠再发一遍全文，而那正是分段要避开的事。
   */
  required: ['name'],
  type: 'object',
};

function labelsOf(input: unknown): readonly string[] | undefined {
  const raw = fieldOf(input, 'labels');
  if (!Array.isArray(raw)) {
    return undefined;
  }
  return raw.filter((item): item is string => typeof item === 'string');
}

/**
 * 「这份内容发过没有」。
 *
 * **判据与约定输出目录的收录逐字相同**（`artifact/collect.ts`）：只问摘要，不问名字、
 * 不问是谁发的。理由也一样——资料库是内容寻址的，同样的内容天然同一个对象；
 * 而交付目录与资料库都是**工作区级**的，"是不是我这个会话发的"根本不是这个问题的
 * 作用域。此前这条判据只接在目录收录那一条路上，显式发布这条路完全没接：于是
 * 同一份内容发两次、或先被目录收录再被显式发布，资料库里就并排躺着两条一模一样的
 * 条目——实测「out 里只有 4 份文件，资料库里显示了 6 份」的另一半来源。
 *
 * **已清理的墓碑不算数**：内容真的没了，重新发布是对的，不是重复。这一条**由调用点的
 * 查询保证**（`includeCleaned: false`），这里不再判一遍——判两遍的那一遍是死代码，
 * 改坏它没有任何用例会红，而那正是最容易在下一次重构里被当成"有人在守着"的东西。
 */
function duplicateOf(entries: readonly ArtifactEntry[], digest: string): ArtifactEntry | undefined {
  return entries.find((entry) => entry.artifact.digest === digest);
}

/**
 * 同名的最新一环——**只提示，不自动串链**。
 *
 * 取代关系是声明的不是推断的（design D4：宁可多列，不可错并），因此这里绝不替模型
 * 填 `supersedes`。但把"资料库里已经有一个同名产物"这件事咽下去同样不对：模型不知道
 * 有旧版可取代，就只会再发一条并排的新条目。说出来，让它自己决定。
 */
function sameNameHead(entries: readonly ArtifactEntry[], name: string): ArtifactEntry | undefined {
  return entries.find((entry) => !entry.superseded && entry.artifact.name === name);
}

/**
 * 追加了一段之后回给模型的那句话。
 *
 * 三件事一件都不能少：**落在哪儿**（它可能要拿别的工具去读）、**累计多少字节**
 * （它据此判断还该不该继续切段），以及**怎么收尾**。少了最后一句，模型写完最后一段
 * 就停在那儿了——盘上躺着一份完整的文件，资料库里什么都没有，而用户是去资料库里
 * 找交付物的。这一句是那条路上唯一的路标。
 */
function appendedText(at: string, written: number, total: number): string {
  return (
    `已追加 ${written} 字节到 ${at}，当前累计 ${total} 字节。这一段还没有进资料库——` +
    '分段写的东西要整份写完才算数。还有内容就继续用同一个 name 带 append 往下写；' +
    '写完了就再调用一次本工具，同样的 name、这一次不给 contents，它会把盘上这一份完整地交付出去。'
  );
}

/**
 * 名字那一格的回话，**只在有事发生时才出声**。
 *
 * 三种情形，说的话必须各不相同——**这一句是那次交付事故里唯一缺席的东西**，
 * 静默成功让调用方在当场拿不到任何信号，错误一直拖到用户点开预览才暴露。
 *
 *  1. **补上了**：落点因此与它给的名字不同，它可能要拿这个路径去读、去引用；
 *  2. **名字看不出格式，但内容看得出**（`方案 v2.1` 加一张 PNG）：界面按类型照样
 *     预览得了，落下的隐患只在文件名上——用户存下来那份没有后缀；
 *  3. **两边都看不出**：这才是"未知类型、预览不了"。
 *
 * 2 与 3 分开说不是讲究措辞。合成一句的话，情形 2 收到的是「格式无法判定、预览不了」
 * ——**假的**，而同一句回执前半段刚报过 `image`。一条自相矛盾的提醒会被当成噪音，
 * 那正是这条提醒最不该有的下场。
 *
 * **正常交付不许被它打扰**：名字带着扩展名时这里返回空串。
 */
function namingNote(naming: ArtifactNaming, name: string): string {
  if (naming.added !== undefined) {
    return `你给的名字没带扩展名，已按内容的格式补成 ${name}——后续要引用它，用这个名字。`;
  }
  if (!naming.missing) {
    return '';
  }
  if (naming.detected !== undefined) {
    return (
      `注意：${name} 的结尾不是可识别的扩展名，它按这个名字原样落盘了。` +
      `内容的格式已按字节判定为 ${naming.detected}，界面据此仍然展示得了；` +
      '但文件名上没有后缀，用户把它存到自己电脑上之后可能打不开。' +
      '要稳妥的话，带上扩展名重新交付一次。'
    );
  }
  return (
    `注意：${name} 的结尾不是可识别的扩展名，格式也无法从内容判定，它按这个名字原样落盘了。` +
    '界面据扩展名决定怎么展示，这样的产物只能列成一个未知类型的文件、预览不了，' +
    '用户下载之后也未必打得开。要修的话，带上扩展名重新交付一次。'
  );
}

interface PublishedInRun {
  readonly id: string;
  readonly digest: string;
  readonly name: string;
}

interface PublishAttempt {
  readonly requestedName: string | undefined;
  readonly explicitSupersedes: string | undefined;
  readonly carriesContent: boolean;
  readonly sourceContent?: Uint8Array | undefined;
}

/** 同一轮同名二次发布的歧义必须在写盘前拒绝，否则第一段会先被覆盖。 */
async function publishAttemptOf(
  input: unknown,
  context: ToolContext,
  published: ReadonlyMap<string, PublishedInRun>,
): Promise<PublishAttempt | { readonly result: ToolResult }> {
  const requestedName = stringField(input, 'name');
  const explicitSupersedes = stringField(input, 'supersedes');
  const rawContents = stringField(input, 'contents');
  const source = stringField(input, 'path');
  const carriesContent = rawContents !== undefined || source !== undefined;
  const alreadyPublished = requestedName === undefined ? undefined : published.get(requestedName);
  let sourceContent: Uint8Array | undefined;
  if (alreadyPublished !== undefined && rawContents === undefined && source !== undefined) {
    const read = await readArtifactSource(context, source);
    if ('result' in read) {
      return read;
    }
    sourceContent = read.content;
  }
  const repeatedContent =
    rawContents === undefined ? sourceContent : new TextEncoder().encode(rawContents);
  const repeatedDigest =
    repeatedContent === undefined ? undefined : await digestOf(repeatedContent);
  const ambiguous =
    alreadyPublished !== undefined &&
    carriesContent &&
    fieldOf(input, 'append') !== true &&
    explicitSupersedes === undefined &&
    repeatedDigest !== alreadyPublished.digest;
  if (!ambiguous || requestedName === undefined || alreadyPublished === undefined) {
    return { requestedName, explicitSupersedes, carriesContent, sourceContent };
  }
  return {
    result: toolFailure(
      'invalid-input',
      `${requestedName} 已在本次运行中交付过（资料库条目 ${alreadyPublished.id}）。` +
        '本次没有覆盖磁盘，也没有新建资料库条目。' +
        `如果这次给的是后续内容，请改用 name: ${alreadyPublished.name} 原样重试并加 append: true，` +
        '写完后再只给同一个 name 收尾；' +
        `如果这次给的是完整新版本，请原样重试并加 supersedes: ${alreadyPublished.id}。`,
    ),
  };
}

/**
 * 发布调用必须覆盖完整的“判歧义 → 落盘 → 入库”事务。
 *
 * 这里刻意串行整件工具，而不按模型给的 name 分桶：`a\\b.md` 与 `a/b.md` 会归一成
 * 同一个名字，无后缀名还可能在识别内容后补成另一个调用写下的名字。锁原始字符串会让
 * 这两类别名绕过同名保护；落盘前再推导最终名又会重复一遍路径与格式判定。
 */
async function serialPublish<T>(
  pending: Map<string, Promise<void>>,
  action: () => Promise<T>,
): Promise<T> {
  const name = ARTIFACT_PUBLISH_TOOL_NAME;
  const previous = pending.get(name) ?? Promise.resolve();
  let release = (): void => undefined;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queued = previous.catch(() => undefined).then(() => current);
  pending.set(name, queued);
  await previous.catch(() => undefined);
  try {
    return await action();
  } finally {
    release();
    if (pending.get(name) === queued) {
      pending.delete(name);
    }
  }
}

function rememberPublished(
  published: Map<string, PublishedInRun>,
  actualName: string,
  requestedName: string | undefined,
  record: PublishedInRun,
): void {
  published.set(actualName, record);
  if (requestedName !== undefined) {
    published.set(requestedName, record);
  }
}

export interface ArtifactPublishToolOptions {
  readonly library: ArtifactLibrary;
  /** 本次运行的溯源。**由装配点注入**：工具不认识会话，也不该认识。 */
  readonly origin: { readonly sessionId: string; readonly runId: string };
  /** 交付目录名（相对工作区根）。**由装配点给**：工具不认识部署约定。 */
  readonly dir: string;
  readonly workItemId?: string | undefined;
}

const DESCRIPTION =
  '交付一份成果：给名字，再告诉它内容从哪儿来，工具把内容写进工作区的交付目录、' +
  '同时存进工作区资料库。你不需要知道那个目录在哪——落点由运行时决定，' +
  '回话会告诉你它最终在哪儿。' +
  '内容有三种来法：在你手上就用 contents；**已经是盘上一个文件就用 path**' +
  '（命令跑出来的图表、上一步写下的稿子，不必读出来再发一遍）；' +
  '一次说不完就分段——同一个 name 连着调用几次、每次带 append，' +
  '最后再调用一次只给 name、不给 contents，那一次才交付出去。' +
  '产物是快照：发布之后原文件再改再删都不影响它，后续会话也能检索并取回。' +
  '**交付出去的东西会当场出现在这次对话里**：用户不必去别处找，' +
  '图片、报告这类要给人看的产出，交付即是交付到他眼前。' +
  '中间过程的东西请用 artifact_draft，别发到这里来。';

/*
 * `published` 记同一次运行已经发布过的名字。它不是资料库索引的替身，只守一种高风险
 * 歧义：模型先把长文第一段当成完整成果发布，随后又用同名覆盖第二段。旧行为会同时覆盖
 * 磁盘并生成第二条资料库记录，两份都不完整；这里必须在第二次写盘之前交还语义选择。
 */
export function createArtifactPublishTool(options: ArtifactPublishToolOptions): Tool {
  /*
   * **一次装配一张**：作用域天然就是"本次运行"，不需要谁去清空它。见 `AppendLedger`。
   * 与草稿那件工具**各记各的**——两者落在不同目录，同名不是同一份东西。
   */
  const appends = createAppendLedger();
  const published = new Map<string, PublishedInRun>();
  const pending = new Map<string, Promise<void>>();
  return {
    description: DESCRIPTION,
    inputSchema: SCHEMA,
    kind: 'write',
    name: ARTIFACT_PUBLISH_TOOL_NAME,
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      return serialPublish(pending, async () => {
        const attempt = await publishAttemptOf(input, context, published);
        if ('result' in attempt) {
          return attempt.result;
        }
        const { requestedName, explicitSupersedes, carriesContent, sourceContent } = attempt;
        /*
         * **先落盘，再进库。**
         *
         * 反过来的话，进库成功而落盘失败会留下一条"资料库里有、交付目录里没有"的产物——
         * 而用户找东西是去目录里找的。这个顺序下最坏的情况是落了盘没进库，而那一种有
         * 兜底网：轮次末的收录器会扫到它（只是丢掉描述与标签），且本次调用如实报了失败。
         */
        const landed = await landOrReadArtifactFile(
          context,
          options.dir,
          input,
          appends,
          sourceContent,
        );
        if (landed.kind === 'rejected') {
          return landed.result;
        }
        const { at, name, content, naming } = landed.file;
        if (landed.file.appended) {
          return { ok: true, output: appendedText(at, landed.file.written, content.byteLength) };
        }
        const description = stringField(input, 'description');
        const supersedes =
          explicitSupersedes ??
          (carriesContent
            ? undefined
            : (published.get(name) ?? published.get(requestedName ?? ''))?.id);
        const labels = labelsOf(input);

        try {
          /*
           * **发之前先搜，由工具自己做。** 写成一句提示词的话，模型忘了就没了，
           * 而且事后分不清是它没遵守还是机制坏了。这里查一遍是一次顺序读元数据，
           * 与资料库每次查询都重放索引同一个量级。
           *
           * 显式给了 `supersedes` 时**不查**：那是一次显式的版本决定（新一环内容与
           * 旧环相同也可能是刻意的，比如改的是描述与标签），替它跳过就是把决定吃掉。
           */
          const known = await options.library.search({
            includeHistory: true,
            includeCleaned: false,
          });
          const duplicate =
            supersedes === undefined ? duplicateOf(known, await digestOf(content)) : undefined;
          if (duplicate !== undefined) {
            /*
             * **说出"跳过"**：那句话是事后能从会话日志里查到的证据，
             * 也是模型判断该不该改名重发的唯一依据。
             *
             * 注意文件**照样已经落盘**了：内容逐字节相同，重写一遍是幂等的，而用户可能
             * 早就把交付目录里那份删掉了——"库里有"不等于"他手上有"。
             */
            const record = {
              id: duplicate.artifact.id,
              digest: duplicate.artifact.digest,
              name,
            };
            rememberPublished(published, name, requestedName, record);
            return {
              ok: true,
              output:
                `已写入 ${at}；资料库跳过（已有相同产物）：${duplicate.artifact.id}` +
                `（${duplicate.artifact.name}）的内容与本次逐字节相同，未新建条目。` +
                '要发布的是新版本的话，先改内容；' +
                `要声明取代关系的话，带上 supersedes=${duplicate.artifact.id} 再发一次。` +
                `${namingNote(naming, name)}`,
            };
          }
          const artifact = await options.library.publish({
            content,
            name,
            origin: {
              sessionId: options.origin.sessionId,
              runId: options.origin.runId,
              tool: ARTIFACT_PUBLISH_TOOL_NAME,
              via: 'publish',
              ...(options.workItemId === undefined ? {} : { workItemId: options.workItemId }),
            },
            ...(description === undefined ? {} : { description }),
            ...(supersedes === undefined ? {} : { supersedes }),
            ...(labels === undefined ? {} : { labels }),
          });
          const record = { id: artifact.id, digest: artifact.digest, name };
          rememberPublished(published, name, requestedName, record);
          const previous = supersedes === undefined ? sameNameHead(known, name) : undefined;
          return {
            ok: true,
            output:
              `已交付 ${at}（${artifact.bytes} 字节，${artifact.kind}），` +
              `资料库条目 ${artifact.id}。` +
              `${artifact.supersedes === undefined ? '' : `它取代了 ${artifact.supersedes}。`}` +
              '内容已快照，后续对那个文件的修改不再影响资料库里这一份。' +
              `${
                previous === undefined
                  ? ''
                  : `注意：资料库里还有一个同名产物 ${previous.artifact.id}，两条会并排列出；` +
                    '这一份若是它的新版本，请带 supersedes 重新发布。'
              }${namingNote(naming, name)}`,
          };
        } catch (error) {
          // 产物层的错误（取代目标不存在、名称非法）是模型改得对的一类，如实回给它。
          const code = isArtifactError(error) ? 'invalid-input' : 'read-failed';
          return toolFailure(code, `已写入 ${at}，但存进资料库失败：${messageOf(error)}`);
        }
      });
    },
  };
}
