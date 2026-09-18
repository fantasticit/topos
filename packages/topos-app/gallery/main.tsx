import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { BRAND_NAME } from '@/shared/lib/brand.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import type { ColorScheme } from '@/shared/theme/theme.js';

import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';
import '@/shared/ui/markdown.css';
import 'antd/dist/reset.css';
import './gallery.css';
import type { Section } from './pane.js';
import { cardSections } from './sections-cards.js';
import { panelSections } from './sections-panels.js';
import { rowSections } from './sections-transcript.js';

const SECTIONS: readonly Section[] = [...rowSections(), ...cardSections(), ...panelSections()];

function SectionView(props: { section: Section; scheme: ColorScheme }) {
  const { section } = props;
  return (
    <section className="sec" id={`${props.scheme}-${section.id}`}>
      <div className="secHead">
        <span className="secNo">{section.no}</span>
        <h2 className="secTitle">{section.title}</h2>
      </div>
      <p className="secNote">{section.note}</p>
      {section.stages.map((stage, index) => (
        <div className="stage" key={stage.label ?? String(index)}>
          {stage.label === undefined ? null : <p className="stageLabel">{stage.label}</p>}
          {stage.node}
        </div>
      ))}
    </section>
  );
}

function Scheme(props: { scheme: ColorScheme }) {
  const dark = props.scheme === 'dark';
  return (
    <div className="scope" data-scheme={props.scheme}>
      <div className="wrap">
        <h1 className="schemeHead">
          {BRAND_NAME}消息卡片总览
          <span>{dark ? '暗色（--scheme dark）' : '亮色（默认皮肤「清晰」）'}</span>
        </h1>
        <nav className="toc">
          {SECTIONS.map((section) => (
            <a key={section.id} href={`#${props.scheme}-${section.id}`}>
              {section.no} {section.title}
            </a>
          ))}
        </nav>
        <ConfigProvider theme={antdTheme(props.scheme)}>
          {SECTIONS.map((section) => (
            <SectionView key={section.id} section={section} scheme={props.scheme} />
          ))}
        </ConfigProvider>
      </div>
    </div>
  );
}

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(
    <>
      <Scheme scheme="light" />
      <Scheme scheme="dark" />
    </>,
  );
}
