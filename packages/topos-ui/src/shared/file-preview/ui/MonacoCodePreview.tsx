import { useEffect, useRef } from 'react';
import * as monaco from 'monaco-editor';
import CssWorker from 'monaco-editor/language/css/css.worker?worker';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import HtmlWorker from 'monaco-editor/language/html/html.worker?worker';
import JsonWorker from 'monaco-editor/language/json/json.worker?worker';
import TypeScriptWorker from 'monaco-editor/language/typescript/ts.worker?worker';

import { languageForPreview } from '../model/monaco-preview-language.js';
import { observeCodeTypography } from '../../theme/code-typography.js';
import { useColorScheme } from '../../theme/use-scheme.js';
import styles from './monaco-code-preview.module.css';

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

export default function MonacoCodePreview(props: { name: string; text: string }) {
  const container = useRef<HTMLDivElement>(null);
  const instance = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const model = useRef<monaco.editor.ITextModel | null>(null);
  const previousName = useRef(props.name);
  const scheme = useColorScheme();

  useEffect(() => {
    if (!container.current) {
      return;
    }
    const language = languageForPreview(props.name, monaco.languages.getLanguages());
    const createdModel = monaco.editor.createModel(props.text, language);
    const createdEditor = monaco.editor.create(container.current, {
      model: createdModel,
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
      theme: scheme === 'dark' ? 'vs-dark' : 'vs',
      scrollbar: { vertical: 'hidden', horizontal: 'hidden' },
    });
    const stopTypography = observeCodeTypography(createdEditor);
    instance.current = createdEditor;
    model.current = createdModel;
    return () => {
      stopTypography();
      createdEditor.dispose();
      createdModel.dispose();
      instance.current = null;
      model.current = null;
    };
    // 编辑器只创建一次（依赖刻意为空）；内容、文件名和主题由下面的 effect 原位更新。
  }, []);

  useEffect(() => {
    const active = model.current;
    if (!active) {
      return;
    }
    const language = languageForPreview(props.name, monaco.languages.getLanguages());
    if (active.getLanguageId() !== language) {
      monaco.editor.setModelLanguage(active, language);
    }
    if (active.getValue() !== props.text) {
      active.setValue(props.text);
    }
    if (previousName.current !== props.name) {
      instance.current?.setScrollTop(0);
    }
    previousName.current = props.name;
  }, [props.name, props.text]);

  useEffect(() => {
    monaco.editor.setTheme(scheme === 'dark' ? 'vs-dark' : 'vs');
  }, [scheme]);

  return <div ref={container} className={styles.editor} data-monaco-preview="true" />;
}
