import { useEffect, useRef } from 'react';
import * as monaco from 'monaco-editor';
import CssWorker from 'monaco-editor/language/css/css.worker?worker';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import HtmlWorker from 'monaco-editor/language/html/html.worker?worker';
import JsonWorker from 'monaco-editor/language/json/json.worker?worker';
import TypeScriptWorker from 'monaco-editor/language/typescript/ts.worker?worker';

import { observeCodeTypography } from '@topos/ui/shared/theme/code-typography.js';
import { useColorScheme } from '@topos/ui/shared/theme/use-scheme.js';

import styles from './code-preview.module.css';

globalThis.MonacoEnvironment = {
  getWorker(_workerId, label) {
    if (label === 'json') {
      return new JsonWorker();
    }
    if (label === 'css' || label === 'scss' || label === 'less') {
      return new CssWorker();
    }
    if (label === 'html' || label === 'handlebars' || label === 'razor') {
      return new HtmlWorker();
    }
    if (label === 'typescript' || label === 'javascript') {
      return new TypeScriptWorker();
    }
    return new EditorWorker();
  },
};

function languageOf(name: string): string {
  const leaf = name.replaceAll('\\', '/').split('/').at(-1)?.toLowerCase() ?? '';
  const exact = monaco.languages
    .getLanguages()
    .find((language) => language.filenames?.some((filename) => filename.toLowerCase() === leaf));
  if (exact !== undefined) {
    return exact.id;
  }
  return (
    monaco.languages
      .getLanguages()
      .flatMap((language) =>
        (language.extensions ?? []).map((suffix) => ({ id: language.id, suffix })),
      )
      .filter(({ suffix }) => leaf.endsWith(suffix.toLowerCase()))
      .sort((left, right) => right.suffix.length - left.suffix.length)[0]?.id ?? 'plaintext'
  );
}

export default function MonacoCodePreview(props: { readonly name: string; readonly text: string }) {
  const container = useRef<HTMLDivElement>(null);
  const scheme = useColorScheme();
  const schemeRef = useRef(scheme);
  schemeRef.current = scheme;

  useEffect(() => {
    if (container.current === null) {
      return;
    }
    const model = monaco.editor.createModel(props.text, languageOf(props.name));
    const editor = monaco.editor.create(container.current, {
      model,
      readOnly: true,
      renderValidationDecorations: 'off',
      automaticLayout: true,
      lineNumbers: 'on',
      minimap: { enabled: false },
      overviewRulerLanes: 0,
      folding: false,
      glyphMargin: false,
      scrollBeyondLastLine: false,
      wordWrap: 'on',
      theme: schemeRef.current === 'dark' ? 'vs-dark' : 'vs',
      scrollbar: { vertical: 'hidden', horizontal: 'hidden' },
    });
    const stopTypography = observeCodeTypography(editor);
    return () => {
      stopTypography();
      editor.dispose();
      model.dispose();
    };
  }, [props.name, props.text]);

  /* 明暗跟应用走、不跟系统；编辑器主题是全局的，随应用切换即时更新。 */
  useEffect(() => {
    monaco.editor.setTheme(scheme === 'dark' ? 'vs-dark' : 'vs');
  }, [scheme]);

  return <div ref={container} className={styles.editor} data-monaco-preview="true" />;
}
