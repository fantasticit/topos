import { createCodePlugin } from '@streamdown/code';
import { useEffect, useRef } from 'react';
import { Button } from 'antd';
import { Streamdown, defaultRehypePlugins } from 'streamdown';
import {
  resolveWikiLink,
  wikiMarkdown,
  type WikiPage,
  type WikiSnapshot,
} from '@topos/plugin-wiki/browser';
import { MarkdownLink } from '@/shared/ui/MentionText.js';
import styles from './wiki-pane.module.css';

const CODE_PLUGIN = createCodePlugin({ themes: ['github-light', 'github-dark'] });

// 保留 HTML 清洗；相对路径由知识库自己解析，不交给缺少工作区源地址的 harden。
const REHYPE_PLUGINS = Object.entries(defaultRehypePlugins)
  .filter(([name]) => name !== 'harden')
  .map(([, plugin]) => plugin);

export function WikiArticle(props: {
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
      props.onMissing(href);
    } else {
      props.onSelect(target + (href.includes('#') ? href.slice(href.indexOf('#')) : ''));
    }
  };
  const isMarkdown = /\.(?:md|markdown)$/i.test(props.page.path);
  return (
    <article
      ref={article}
      className={styles.article}
      key={props.page.path}
      data-md={isMarkdown ? 'true' : undefined}
    >
      {props.page.text === null ? (
        <>
          <h1>{props.page.title}</h1>
          <p>这份原始资料暂不支持文本预览。可在工作区目录中打开，或请 AI 阅读并解释。</p>
        </>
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
          controls={false}
          lineNumbers={false}
          plugins={{ code: CODE_PLUGIN }}
          rehypePlugins={REHYPE_PLUGINS}
          components={{
            img: ({ src, alt }) =>
              typeof src === 'string' && /^https?:/i.test(src) ? (
                <MarkdownLink href={src}>{alt || '查看图片来源'}</MarkdownLink>
              ) : (
                <Button type="link" onClick={() => openLocal(typeof src === 'string' ? src : '')}>
                  查看图片资料：{alt || '未命名图片'}
                </Button>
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
