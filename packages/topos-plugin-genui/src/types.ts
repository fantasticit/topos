export type GenUiValue = string | number | boolean;
export type GenUiCell = GenUiValue | null;

export interface GenUiDocument {
  version?: 1;
  title?: string;
  items: GenUiNode[];
}

export type GenUiNode =
  | {
      type: 'row' | 'col' | 'grid' | 'card';
      items: GenUiNode[];
      title?: string;
      gap?: number;
      cols?: number;
    }
  | { type: 'text'; content: string; size?: 'h1' | 'h2' | 'h3' | 'body' | 'muted' | 'caption' }
  | { type: 'badge'; label: string }
  | { type: 'stat'; label: string; value: GenUiValue; delta?: string }
  | { type: 'progress'; label: string; value: number }
  | { type: 'divider' }
  | { type: 'table'; columns: string[]; rows: GenUiCell[][] }
  | {
      type: 'chart';
      kind: 'bars' | 'line' | 'donut';
      data: { label: string; value: number }[];
      title?: string;
    }
  | { type: 'input' | 'textarea'; id: string; label: string; value?: string; placeholder?: string }
  | { type: 'select'; id: string; label: string; options: string[]; value?: string }
  | { type: 'checkbox' | 'switch'; id: string; label: string; checked?: boolean }
  | {
      type: 'slider';
      id: string;
      label: string;
      min: number;
      max: number;
      step?: number;
      value?: number;
    }
  | { type: 'button'; label: string; action?: string }
  | {
      type: 'quiz';
      question: string;
      options: { label: string; correct: boolean; feedback?: string }[];
      explanation?: string;
    }
  | { type: 'tabs'; tabs: { label: string; items: GenUiNode[] }[] }
  | { type: 'accordion'; title: string; items: GenUiNode[] }
  | { type: 'code'; code: string; lang?: string };
