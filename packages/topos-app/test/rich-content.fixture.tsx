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
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/ui/markdown.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;
const diagram = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="260"><rect width="720" height="260" fill="white"/><rect x="50" y="65" width="240" height="130" rx="8" fill="#e7eef7"/><rect x="430" y="65" width="240" height="130" rx="8" fill="#e7eef7"/><path d="M290 130H430" stroke="#536a85" stroke-width="3"/><text x="100" y="140" font-size="24">Input</text><text x="480" y="140" font-size="24">Output</text></svg>`;
const image = `data:image/svg+xml;base64,${btoa(diagram)}`;
const markdown =
  `# 富内容阅读\n\n\`\`\`ts\nimport { Service, type Context } from "framework";\n` +
  `const value = "${'long-code-'.repeat(
    35,
  )}";\nconsole.log(value);\n\`\`\`\n\n| 包 | 说明 | 依赖 | 状态 |\n| --- | --- | --- | --- |\n| \`@scope/very-long-package-name\` | ${'较长说明'.repeat(
    20,
  )} | \`@scope/dependency-with-long-name\` | available |\n\n![流程图](${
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
          onUpload={async (name) => ({ path: `uploads/${name}` })}
          onSend={() => {
            document.body.dataset.sent = 'true';
          }}
          currentModelId="main"
          models={[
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
          ]}
        />
      ) : null}
      {query.get('surface') === 'library' ? (
        <LibraryPane
          items={files}
          onReveal={async () => undefined}
          onDelete={async () => undefined}
          onRetrieve={async (id) =>
            id === '0'
              ? { mediaType: 'image/svg+xml', bytes: btoa(diagram) }
              : {
                  mediaType: 'text/html',
                  bytes: btoa(
                    '<!doctype html><html><head><style>body{margin:0;padding:0}h1{font-size:32px}article{width:1280px;height:720px;background:lightgray}</style></head><body><article><h1>HTML preview</h1><p>Rendered document</p></article><script>parent.document.body.dataset.escaped="yes"</script></body></html>',
                  ),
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
              bytes: btoa(
                '<!doctype html><html><head><style>body{margin:0;background:#e8e8e6}header{max-width:1320px;margin:0 auto;padding:44px 24px 10px}.wrap{max-width:1320px;margin:0 auto;padding:26px 24px 0}.slide{position:relative;width:1280px;height:720px;overflow:hidden;margin:0 0 26px;transform-origin:top left;scale:var(--s,1)}.canvas{position:absolute;inset:0}.title{position:absolute;left:72px;top:244px;width:900px;font-size:46px}</style></head><body><header>Fixed canvas report</header><div class="wrap"><figure class="slide" data-fixed-canvas><div class="canvas"><div class="title">Fixed-width industry report</div></div></figure></div></body></html>',
              ),
            })}
          />
        </div>
      ) : null}
      {query.get('surface') !== 'composer' &&
      query.get('surface') !== 'library' &&
      query.get('surface') !== 'inline-html' &&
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
