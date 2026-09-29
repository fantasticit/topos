import 'antd/dist/reset.css';
import { ComposerAnswer } from '@/features/conversation/ui/requests/ComposerAnswer';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer';
import { initialState } from '@/app/composition/app-state';
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { buildWikiSnapshot } from '@topos/plugin-wiki/browser';
import { WikiPane } from '@topos/plugin-wiki/surface/ui/WikiPane.js';
import { LibraryPane } from '@/features/library/ui/AppLibrary';
import { InlineFilePreview } from '@/features/conversation/ui/transcript/InlineFilePreview';
import type { LibraryRow } from '@/platform/host/contracts/artifact-listings';
import { antdTheme } from '@/shared/theme/antd-theme';
import { ImageLightbox } from '@/shared/ui/ImageLightbox';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/ui/markdown.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;
const diagram = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="260"><rect width="720" height="260" fill="white"/><rect x="50" y="65" width="240" height="130" rx="8" fill="#e7eef7"/><rect x="430" y="65" width="240" height="130" rx="8" fill="#e7eef7"/><path d="M290 130H430" stroke="#536a85" stroke-width="3"/><text x="100" y="140" font-size="24">Input</text><text x="480" y="140" font-size="24">Output</text></svg>`;
const image = `data:image/svg+xml;base64,${btoa(diagram)}`;
const previewShape = query.get('shape') === 'tall' ? [600, 2400] : [2400, 600];
const previewDiagram = `<svg xmlns="http://www.w3.org/2000/svg" width="${String(previewShape[0])}" height="${String(previewShape[1])}"><rect width="100%" height="100%" fill="white"/><path d="M0 0L${String(previewShape[0])} ${String(previewShape[1])}M${String(previewShape[0])} 0L0 ${String(previewShape[1])}" stroke="black" stroke-width="24"/></svg>`;
const previewImage = `data:image/svg+xml;base64,${btoa(previewDiagram)}`;
/**
 * 一张**一定比正文列宽**的表。
 *
 * 判据是"表自己横向滚，而不是把整篇正文推宽"，而那要求这张表真的装不下。此前它是
 * 四列、靠两段不折行的行内代码撑出宽度——而知识库的正文列在本轮改宽之后，那点宽度
 * 塞得进去了，于是那条断言开始报「0 不大于 0」：**不是行为坏了，是这张表不够宽了**。
 * 现在用六列不折行的长代码把宽度钉死，两档窗口宽度下都溢出。
 */
const wideTable = [
  '| 包 | 说明 | 依赖 | 入口 | 产物 | 状态 |',
  '| --- | --- | --- | --- | --- | --- |',
  [
    '',
    '`@scope/very-long-package-name`',
    '较长说明'.repeat(20),
    '`@scope/dependency-with-long-name`',
    '`packages/very-long-entry-point/index.ts`',
    '`dist/very-long-artifact-bundle.js`',
    'available',
    '',
  ].join(' | '),
].join('\n');

const markdown =
  `# 富内容阅读\n\n\`\`\`ts\nimport { Service, type Context } from "framework";\n` +
  `const value = "${'long-code-'.repeat(
    35,
  )}";\nconsole.log(value);\n\`\`\`\n\n${wideTable}\n\n![流程图](${
    location.origin
  }/test/wiki-image.svg)\n\n![本地图片](../raw/local.svg)`;
const snapshot = buildWikiSnapshot([
  { path: 'gen/index.md', text: markdown },
  { path: 'raw/local.svg', text: null },
  ...(query.get('surface') === 'navigation'
    ? [
        { path: 'gen/lifecycle.md', text: '# 插件生命周期与安全卸载机制\n\n正文' },
        { path: 'SCHEMA.md', text: '# 知识库约定\n\n正文' },
        { path: 'gen/log.md', text: '# 维护记录\n\n正文' },
      ]
    : []),
]);
/*
 * 两份预览文档共用的图示。**里面那个 `<foreignObject>` 不是装饰**：量文档固有宽度要
 * 逐元素取 `offset*`，而 `<svg>` 及其后代没有这一套（`offsetLeft` 与 `offsetParent`
 * 都是 `undefined`），上溯若照着 `!== null` 往上走会抛 `TypeError`；`<foreignObject>`
 * 里的 HTML 元素则自己有 `offsetLeft`、`offsetParent` 却是那个 `foreignObject`，
 * 上溯若改成宽松判空就会多走一跳得到 `NaN`，不抛错但同样不缩放。两种失败形态各有
 * 用例守着，删掉这一段两边都测不到。
 */
const markSvg =
  '<svg class="mark" viewBox="0 0 96 96"><circle cx="48" cy="48" r="40" fill="#c7000b"/><foreignObject x="0" y="0" width="96" height="96"><div>label</div></foreignObject></svg>';
/*
 * 资料库预览用的文档。性质与下面那份报告同一套，另外保留 `h1` 与那段越权脚本——同一份
 * 内容还承担着「HTML 在 iframe 渲染、脚本不得越权」那条用例的判据。
 */
const libraryDocument = `<!doctype html><html><head><style>body{margin:0;padding:0}h1{font-size:32px}article{width:1280px;height:720px;background:lightgray}.mark{display:block;width:96px;height:96px}#scrollbar-override.scrollbar-override,#stylesheet-scrollbar.stylesheet-override{scrollbar-width:auto!important}#scrollbar-override.scrollbar-override::-webkit-scrollbar,#stylesheet-scrollbar.stylesheet-override::-webkit-scrollbar{display:block!important;width:16px!important}</style></head><body><article><h1>HTML preview</h1><p data-script-state="pending">Rendered document</p>${markSvg}<div id="scrollbar-override" class="scrollbar-override" style="width:120px;height:80px;overflow:auto;scrollbar-width:auto!important"><div style="height:240px"></div></div><div id="stylesheet-scrollbar" class="stylesheet-override" style="width:120px;height:80px;overflow:auto"><div style="height:240px"></div></div></article><script>document.querySelector('[data-script-state]').dataset.scriptState='executed';parent.document.body.dataset.escaped="yes"</script></body></html>`;
/*
 * 内嵌预览用的固定版面报告：**固定宽 1280 的版面**（「适应宽度」量的就是它），加上
 * 上面那个共用图示。两样都在，这份 fixture 才守得住那三个缺陷。
 */
const fixedCanvasReport = `<!doctype html><html><head><style>body{margin:0;background:#e8e8e6}header{max-width:1320px;margin:0 auto;padding:44px 24px 10px}.wrap{max-width:1320px;margin:0 auto;padding:26px 24px 0}.slide{position:relative;width:1280px;height:720px;overflow:hidden;margin:0 0 26px;transform-origin:top left;scale:var(--s,1)}.canvas{position:absolute;inset:0}.title{position:absolute;left:72px;top:244px;width:900px;font-size:46px}.mark{position:absolute;left:72px;top:96px;width:96px;height:96px}</style></head><body><header>Fixed canvas report</header><div class="wrap"><figure class="slide" data-fixed-canvas><div class="canvas">${markSvg}<div class="title">Fixed-width industry report</div></div></figure></div></body></html>`;
/** 输入坞那两档（普通输入、提问）共用的模型表。 */
const composerModels = [
  {
    id: 'main',
    channelId: 'channel',
    displayName: 'deepseek-v4-flash',
    channelDisplayName: '示例渠道',
    remoteModelId: 'model',
    purpose: 'chat',
    inputModalities: ['text'],
    outputModalities: ['text'],
    defaults: { purpose: 'chat' },
    references: [],
  },
] as const;
/*
 * 模型问用户拿确认时的长提问。截图那一幕就是这个形状：十几页大纲一次摊开，用户点了
 * 「展开全文」之后，整块把输入框和提交按钮一起顶出视口，而且**没有任何地方能滚**。
 */
const askPrompt = [
  '按你选的 C 档（文化专题演讲），我拟了 16 页大纲。你过一遍，确认或告诉我要改哪几页——确认之前我不动手做页面。',
  ...Array.from(
    { length: 16 },
    (_unused, index) =>
      `${index + 1}. 标题：第 ${index + 1} 页的标题写在这里\n   内容：${'这一页要讲的内容说明。'.repeat(
        4,
      )}`,
  ),
].join('\n\n');
const files: LibraryRow[] = ['picture.svg', 'page.html'].map((name, index) => ({
  id: String(index),
  name,
  workspaceId: 'one',
  sessionId: 's1',
  kind: index === 0 ? 'image' : 'document',
  status: 'available',
  bytes: 1600,
  createdAt: 1700000000000,
  mediaType: index === 0 ? 'image/svg+xml' : 'text/html',
  digest: String(index),
}));
createRoot(document.getElementById('root')!).render(
  <ConfigProvider locale={zhCN} theme={antdTheme(scheme)}>
    <main
      style={{
        height: '100vh',
        padding: 24,
        boxSizing: 'border-box',
        background: 'hsl(var(--background))',
        color: 'hsl(var(--foreground))',
      }}
    >
      {query.get('surface') === 'ask' ? (
        /*
         * **接进真实输入坞，不要单独挂在空白页里。** 提问区下面还有工具栏，而输入坞的
         * `overflow` 是 `visible`——单独挂着量不出「控件压在工具栏上」这一档失败，
         * 只量得出「控件掉出视口」。两种失败用户都答不了题。
         */
        <AppComposer
          placement="transcript"
          workspaceId="one"
          workspaces={[{ id: 'one', name: '示例工作区' }]}
          sandboxMode={initialState().sandboxMode}
          dispatch={() => undefined}
          onUpload={async (file) => ({ path: `uploads/${file.name}` })}
          onSend={() => undefined}
          currentModelId="main"
          models={composerModels}
          pending={{
            id: 'ask-fixture',
            request: { type: 'input', prompt: askPrompt, multiline: true },
          }}
          onAnswer={() => {
            document.body.dataset.answered = 'true';
          }}
        />
      ) : null}
      {query.get('surface') === 'approval' ? (
        <ComposerAnswer
          pending={{
            id: 'approval-fixture',
            request: {
              type: 'permission',
              toolName: 'Bash',
              command: Array.from({ length: 100 }, () => 'printf approval').join(' && '),
              target: {
                kind: 'command',
                shell: 'bash',
                cwd: '/workspace/project',
                sandboxMode: 'danger-full-access',
                commandHash: 'a'.repeat(64),
              },
              violation: {
                kind: 'command.exact',
                shell: 'bash',
                cwd: '/workspace/project',
                sandboxMode: 'danger-full-access',
                command: 'printf approval',
              },
              candidates: [
                { id: 'allow', action: 'allow', scope: 'call' },
                { id: 'deny', action: 'deny', scope: 'call' },
              ],
            },
          }}
          onAnswer={(answer) => {
            if (answer.type === 'permission') {
              document.body.dataset.approval = answer.decision;
            }
          }}
        />
      ) : null}
      {query.get('surface') === 'composer' ? (
        <AppComposer
          placement="transcript"
          workspaceId="one"
          workspaces={[{ id: 'one', name: '示例工作区' }]}
          sandboxMode={initialState().sandboxMode}
          dispatch={() => undefined}
          onUpload={async (file) => ({ path: `uploads/${file.name}` })}
          onSend={() => {
            document.body.dataset.sent = 'true';
          }}
          currentModelId="main"
          models={composerModels}
        />
      ) : null}
      {query.get('surface') === 'library' || query.get('surface') === 'library-hosted' ? (
        <LibraryPane
          items={files}
          onReveal={async () => undefined}
          onDelete={async () => undefined}
          onRetrieve={async (id) =>
            id === '0'
              ? { mediaType: 'image/svg+xml', bytes: btoa(diagram) }
              : {
                  mediaType: 'text/html',
                  bytes: btoa(libraryDocument),
                  ...(query.get('surface') === 'library-hosted'
                    ? { htmlPreviewUrl: `${location.origin}/html-preview/browser-token` }
                    : {}),
                }
          }
        />
      ) : null}
      {query.get('surface') === 'inline-html' ? (
        <div style={{ width: 900 }}>
          <InlineFilePreview
            artifactId="inline-html"
            name="preview.html"
            bytes={1600}
            onRetrieve={async () => ({
              mediaType: 'text/html',
              bytes: btoa(fixedCanvasReport),
            })}
          />
        </div>
      ) : null}
      {query.get('surface') === 'image-fit' ? (
        <ImageLightbox
          items={[{ id: 'preview', name: '不同尺寸图片', src: previewImage }]}
          index={0}
          onIndex={() => undefined}
          onClose={() => undefined}
        />
      ) : null}
      {query.get('surface') !== 'composer' &&
      query.get('surface') !== 'ask' &&
      query.get('surface') !== 'library' &&
      query.get('surface') !== 'inline-html' &&
      query.get('surface') !== 'image-fit' &&
      query.get('surface') !== 'approval' ? (
        <WikiPane
          workspaceId="one"
          workspaces={[{ id: 'one', name: '示例工作区' }]}
          onWorkspace={() => undefined}
          onCompose={() => undefined}
          port={{
            snapshot,
            loading: false,
            error: undefined,
            refresh: () => undefined,
            image: async () => image,
            remove: async () => undefined,
          }}
        />
      ) : null}
    </main>
  </ConfigProvider>,
);
