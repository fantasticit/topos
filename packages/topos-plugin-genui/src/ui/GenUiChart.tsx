import { useId } from 'react';
import type { GenUiNode } from '../types.js';

type Chart = Extract<GenUiNode, { type: 'chart' }>;

export function GenUiChart({ node }: { node: Chart }) {
  const id = useId();
  const scale = Math.max(...node.data.map((item) => Math.abs(item.value)), Number.MIN_VALUE);
  const normalized = node.data.map((item) => item.value / scale);
  return (
    <figure className="genui-chart">
      <figcaption id={id}>{node.title ?? '数据图表'}</figcaption>
      <svg viewBox="0 0 320 160" role="img" aria-labelledby={id}>
        {node.kind === 'donut' ? (
          <Donut values={normalized} data={node.data} />
        ) : (
          <Cartesian values={normalized} data={node.data} kind={node.kind} />
        )}
      </svg>
      <div className="genui-table-scroll">
        <table aria-label="图表数据">
          <thead>
            <tr>
              <th scope="col">项目</th>
              <th scope="col">数值</th>
            </tr>
          </thead>
          <tbody>
            {node.data.map((item, index) => (
              <tr key={index}>
                <td>{item.label}</td>
                <td>{item.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

function Cartesian({
  values,
  data,
  kind,
}: {
  values: number[];
  data: Chart['data'];
  kind: 'bars' | 'line';
}) {
  const minimum = Math.min(0, ...values);
  const maximum = Math.max(0, ...values);
  const span = maximum - minimum || 1;
  const y = (value: number) => 140 - ((value - minimum) / span) * 120;
  const width = 280 / values.length;
  const x = (index: number) => 20 + width * (index + 0.5);
  return (
    <g>
      <line className="genui-chart-axis" x1={20} x2={300} y1={y(0)} y2={y(0)} />
      {kind === 'line' && (
        <polyline
          className="genui-chart-line"
          points={values.map((value, index) => `${x(index)},${y(value)}`).join(' ')}
        />
      )}
      {values.map((value, index) => {
        const title = (
          <title>
            {data[index]!.label}: {data[index]!.value}
          </title>
        );
        if (kind === 'line') {
          return (
            <circle className="genui-chart-mark" key={index} cx={x(index)} cy={y(value)} r={3}>
              {title}
            </circle>
          );
        }
        return (
          <rect
            className="genui-chart-mark"
            key={index}
            x={x(index) - width * 0.35}
            y={Math.min(y(value), y(0))}
            width={width * 0.7}
            height={Math.abs(y(value) - y(0))}
          >
            {title}
          </rect>
        );
      })}
    </g>
  );
}

function Donut({ values, data }: { values: number[]; data: Chart['data'] }) {
  const total = values.reduce((sum, value) => sum + value, 0);
  let offset = 0;
  return (
    <g transform="rotate(-90 160 80)">
      <circle className="genui-chart-ring" cx={160} cy={80} r={50} />
      {values.map((value, index) => {
        const fraction = total === 0 ? 0 : value / total;
        const length = fraction * 100;
        const start = offset;
        offset += length;
        return (
          <circle
            className={`genui-chart-segment genui-chart-tone-${index % 5}`}
            key={index}
            cx={160}
            cy={80}
            r={50}
            pathLength={100}
            strokeDasharray={`${length} ${100 - length}`}
            strokeDashoffset={-start}
          >
            <title>
              {data[index]!.label}: {data[index]!.value}
            </title>
          </circle>
        );
      })}
    </g>
  );
}
