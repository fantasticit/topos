import { createCodePlugin } from '@streamdown/code';
import { useEffect, useRef } from 'react';
import { WikiImage } from './WikiImage.js';
import media from './wiki-media.module.css';
import { Streamdown, defaultRehypePlugins } from 'streamdown';
import {
  resolveWikiLink,
  wikiMarkdown,
  type WikiPage,
  type WikiSnapshot,
} from '@topos/plugin-wiki/browser';
import { MarkdownLink } from '@topos/ui/shared/ui/MentionText.js';
import styles from './wiki-pane.module.css';

const CODE_PLUGIN = createCodePlugin({ themes: ['github-light', 'github-dark'] });

// 保留 HTML 清洗；相对路径由知识库自己解析，不交给缺少工作区源地址的 harden。
const REHYPE_PLUGINS = Object.entries(defaultRehypePlugins)
  .filter(([name]) => name !== 'harden')
  .map(([, plugin]) => plugin);

/**
 * 把链接里的 percent 编码还原成人读得懂的样子，给提示用。
 *
 * Markdown 渲染出来的 `href` 是编码过的（`[[还没建出来的一页]]` 变成
 * `%E8%BF%98...`），直接拿去拼提示，用户看到的就是一串百分号。解不开时
 * 原样退回——提示里出现原始 href 也比抛错强。
 */
function readable(href: string): string {
  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
}

export function WikiArticle(props: {
  image?: ((path: string) => Promise<string>) | undefined;
  page: WikiPage;
  fragment: string;
  navigationRevision: number;
  snapshot: WikiSnapshot;
  onSelect: (path: string) => void;
  onMissing: (target: string) => void;
}) {
  const paths = props.snapshot.pages.map((page) => page.path);
  const article = useRef<HTMLElement>(null);
  useEffect(() => {
    if (props.fragment === '') {
      return;
    }
    let fragment: string;
    try {
      fragment = decodeURIComponent(props.fragment).toLowerCase();
    } catch {
      return;
    }
    const headings = article.current?.querySelectorAll('h1,h2,h3,h4,h5,h6') ?? [];
    const heading = [...headings].find((item) => {
      const text = (item.textContent ?? '').toLowerCase();
      return text === fragment || text.replace(/\s+/g, '-') === fragment;
    });
    heading?.scrollIntoView?.({ block: 'start' });
  }, [props.page.path, props.fragment, props.navigationRevision]);
  const openLocal = (href: string) => {
    const target = resolveWikiLink(href, props.page.path, paths);
    if (target === null) {
      props.onMissing(readable(href));
    } else {
      props.onSelect(target + (href.includes('#') ? href.slice(href.indexOf('#')) : ''));
    }
  };
  const isImage = /\.(?:png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(props.page.path);
  const isMarkdown = /\.(?:md|markdown)$/i.test(props.page.path);
  return (
    <article
      ref={article}
      className={`${styles.article} ${media.article}`}
      key={props.page.path}
      data-selectable
      data-md={isMarkdown ? 'true' : undefined}
    >
      {props.page.text === null && !isImage ? (
        <>
          <h1>{props.page.title}</h1>
          <p>这份原始资料暂不支持文本预览。可在工作区目录中打开，或请 AI 阅读并解释。</p>
        </>
      ) : null}
      {props.page.text === null && isImage ? (
        <WikiImage
          src={props.page.path}
          alt={props.page.title}
          from={props.page.path}
          paths={paths}
          image={props.image}
          onLocal={openLocal}
        />
      ) : null}
      {props.page.text !== null && !isMarkdown ? (
        <>
          <h1>{props.page.title}</h1>
          <pre className={styles.sourceText}>{props.page.text}</pre>
        </>
      ) : null}
      {props.page.text !== null && isMarkdown ? (
        <Streamdown
          mode="static"
          className="markdown-flow"
          controls={{ code: { copy: true, download: false }, table: false, mermaid: false }}
          translations={{ copyCode: '复制代码' } as never}
          lineNumbers={false}
          plugins={{ code: CODE_PLUGIN }}
          rehypePlugins={REHYPE_PLUGINS}
          components={{
            img: ({ src, alt }) => (
              <WikiImage
                key={typeof src === 'string' ? src : ''}
                src={typeof src === 'string' ? src : ''}
                alt={alt ?? ''}
                from={props.page.path}
                paths={paths}
                image={props.image}
                onLocal={openLocal}
              />
            ),
            a: ({ href, children, ...rest }) => {
              if (href !== undefined && /^[a-z][a-z\d+.-]*:/i.test(href)) {
                return (
                  <MarkdownLink href={href} {...rest}>
                    {children}
                  </MarkdownLink>
                );
              }
              return (
                <a
                  href={href}
                  onClick={(event) => {
                    event.preventDefault();
                    openLocal(href ?? '');
                  }}
                >
                  {children}
                </a>
              );
            },
          }}
        >
          {wikiMarkdown(props.page.text)}
        </Streamdown>
      ) : null}
    </article>
  );
}
