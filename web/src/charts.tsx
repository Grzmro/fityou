import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

type V = number | null;
export interface Series {
  name: string;
  color: string;
  values: V[];
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(240, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

function niceTicks(lo: number, hi: number, count = 4, clock = false): number[] {
  const raw = (hi - lo || 1) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  // Tempo dzieli się równo co 15 czy 30 sekund, a nie co 50.
  const step = (clock ? [1, 2, 5, 10, 15, 30, 60, 120, 300, 600] : [1, 2, 2.5, 5, 10].map((m) => m * mag)).find((s) => s >= raw) ?? 1200;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

interface Common {
  labels: string[];
  height?: number;
  format: (v: number) => string;
  title?: string;
  xTicks?: number;
}

function TableView({ labels, series, format }: { labels: string[]; series: Series[]; format: (v: number) => string }) {
  const [open, setOpen] = useState(false);
  const step = Math.max(1, Math.ceil(labels.length / 60));
  return (
    <details className="tv" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Pokaż jako tabelę</summary>
      {open && <div className="table"><table><thead><tr><th /> {series.map((s) => <th key={s.name} className="r">{s.name}</th>)}</tr></thead>
        <tbody>{labels.map((l, i) => (i % step ? null : <tr key={i}><td>{l}</td>{series.map((s) => <td key={s.name} className="r">{s.values[i] == null ? '—' : format(s.values[i])}</td>)}</tr>))}</tbody></table></div>}
    </details>
  );
}

function useHover(count: number, x0: number, plot: number) {
  const [at, setAt] = useState<number | null>(null);
  const clampIndex = (i: number) => Math.min(count - 1, Math.max(0, i));
  return {
    at: at != null && at < count ? at : null,
    handlers: {
      onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
        const x = e.clientX - e.currentTarget.getBoundingClientRect().left - x0;
        setAt(clampIndex(Math.round((x / plot) * (count - 1))));
      },
      onPointerLeave: () => setAt(null),
      onBlur: () => setAt(null),
      onKeyDown: (e: KeyboardEvent) => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
        if (!step) return;
        e.preventDefault();
        setAt((i) => clampIndex((i ?? count - 1) + step * Math.max(1, Math.round(count / 60))));
      },
    },
  };
}

const Tip = ({ x, width, children }: { x: number; width: number; children: React.ReactNode }) => (
  <div className="tip" style={x > width / 2 ? { right: width - x + 12 } : { left: x + 12 }}>{children}</div>
);

export function LineChart({ labels, series, height = 220, format, title, area, refs = [], invert, clock, floor, xTicks = 6 }: Common & {
  series: Series[];
  area?: boolean;
  refs?: { value: number; label: string }[];
  invert?: boolean;
  clock?: boolean;
  floor?: number;
}) {
  const [ref, width] = useWidth();
  const id = useId();
  const left = 46;
  const top = 12;
  const bottom = 24;
  const plot = Math.max(10, width - left - 10);
  const { at, handlers } = useHover(labels.length, left, plot);
  const all = [...series.flatMap((s) => s.values), ...refs.map((r) => r.value)].filter((v): v is number => v != null);
  if (!all.length) return null;
  let lo = Math.min(...all);
  let hi = Math.max(...all);
  const pad = (hi - lo || 1) * 0.08;
  lo = floor != null ? Math.min(floor, lo) : lo - pad;
  hi += pad;
  const h = height - top - bottom;
  const x = (i: number) => left + (labels.length > 1 ? (i / (labels.length - 1)) * plot : plot / 2);
  const y = (v: number) => top + (invert ? (v - lo) / (hi - lo) : 1 - (v - lo) / (hi - lo)) * h;
  const path = (values: V[]) => {
    let d = '';
    let pen = false;
    values.forEach((v, i) => {
      if (v == null) return void (pen = false);
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const tickStep = Math.max(1, Math.ceil(labels.length / Math.min(xTicks, Math.floor(plot / 70))));
  return (
    <figure>
      {title && <figcaption className="chart-title">{title}</figcaption>}
      {series.length > 1 && <div className="legend">{series.map((s) => <span key={s.name}><i className="key" style={{ background: s.color }} />{s.name}</span>)}</div>}
      <div className="chart" ref={ref} tabIndex={0} role="img" aria-label={`${title ?? 'Wykres'}: ${series.map((s) => s.name).join(', ')}. Strzałki przesuwają odczyt.`} {...handlers}>
        <svg height={height} viewBox={`0 0 ${width} ${height}`}>
          {niceTicks(lo, hi, 4, clock).map((t) => <g key={t}><line x1={left} x2={left + plot} y1={y(t)} y2={y(t)} stroke="var(--line)" /><text x={left - 8} y={y(t) + 4} textAnchor="end">{format(t)}</text></g>)}
          {labels.map((l, i) => (i % tickStep === 0 && labels.length - 1 - i >= tickStep / 2 ? <text key={i} x={x(i)} y={height - 6} textAnchor={i ? 'middle' : 'start'}>{l}</text> : null))}
          {refs.map((r) => <g key={r.label}><line x1={left} x2={left + plot} y1={y(r.value)} y2={y(r.value)} stroke="var(--ink-2)" strokeWidth={1.5} strokeDasharray="6 4" /><text x={left + plot} y={y(r.value) - 6} textAnchor="end">{r.label}</text></g>)}
          {area && series[0] && <><defs><clipPath id={id}><rect x={left} y={top} width={plot} height={h} /></clipPath></defs><path clipPath={`url(#${id})`} d={`${path(series[0].values.map((v) => v ?? lo))}L${x(labels.length - 1)} ${top + h}L${x(0)} ${top + h}Z`} fill={series[0].color} opacity={0.1} /></>}
          {series.map((s) => <path key={s.name} d={path(s.values)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
          {at != null && <line x1={x(at)} x2={x(at)} y1={top} y2={top + h} stroke="var(--axis)" />}
          {at != null && series.map((s) => (s.values[at] == null ? null : <circle key={s.name} cx={x(at)} cy={y(s.values[at])} r={4.5} fill={s.color} stroke="var(--bg)" strokeWidth={2} />))}
        </svg>
        {at != null && <Tip x={x(at)} width={width}><b>{labels[at]}</b>{series.map((s) => <div key={s.name}><i className="key" style={{ background: s.color }} />{series.length > 1 ? `${s.name} ` : ''}{s.values[at] == null ? '—' : format(s.values[at])}</div>)}</Tip>}
      </div>
      <TableView labels={labels} series={series} format={format} />
    </figure>
  );
}

/** Słupki; przy kilku seriach układane jedna na drugiej. Wartości ujemne rosną w dół od zera. */
export function BarChart({ labels, series, height = 180, format, title, xTicks = 8 }: Common & { series: Series[] }) {
  const [ref, width] = useWidth();
  const left = 46;
  const top = 12;
  const bottom = 24;
  const n = labels.length;
  const plot = Math.max(10, width - left - 10);
  const band = plot / Math.max(1, n);
  const { at, handlers } = useHover(n, left + band / 2, Math.max(1, plot - band));
  const totals = labels.map((_, i) => series.reduce((a, s) => a + (s.values[i] ?? 0), 0));
  const hi = Math.max(1, ...totals) * 1.08;
  const lo = Math.min(0, ...totals) * 1.08;
  const h = height - top - bottom;
  const y = (v: number) => top + (1 - (v - lo) / (hi - lo)) * h;
  const w = Math.max(1, Math.min(24, band - 2));
  const every = Math.max(1, Math.ceil(n / Math.min(xTicks, Math.floor(plot / 60))));
  const bar = (cx: number, from: number, to: number, round: boolean) => {
    const y0 = y(from);
    const y1 = y(to);
    const r = round ? Math.min(4, w / 2, Math.abs(y0 - y1)) : 0;
    const s = to >= from ? 1 : -1;
    const a = cx - w / 2;
    return `M${a} ${y0}L${a} ${y1 + s * r}Q${a} ${y1} ${a + r} ${y1}L${a + w - r} ${y1}Q${a + w} ${y1} ${a + w} ${y1 + s * r}L${a + w} ${y0}Z`;
  };
  return (
    <figure>
      {title && <figcaption className="chart-title">{title}</figcaption>}
      {series.length > 1 && <div className="legend">{series.map((s) => <span key={s.name}><i className="key sq" style={{ background: s.color }} />{s.name}</span>)}</div>}
      <div className="chart" ref={ref} tabIndex={0} role="img" aria-label={`${title ?? 'Wykres słupkowy'}. Strzałki przesuwają odczyt.`} {...handlers}>
        <svg height={height} viewBox={`0 0 ${width} ${height}`}>
          {niceTicks(lo, hi, 3).map((t) => <g key={t}><line x1={left} x2={left + plot} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'var(--axis)' : 'var(--line)'} /><text x={left - 8} y={y(t) + 4} textAnchor="end">{format(t)}</text></g>)}
          {labels.map((l, i) => {
            const cx = left + band * (i + 0.5);
            let acc = 0;
            const shown = series.filter((s) => s.values[i]);
            return (
              <g key={i} opacity={at == null || at === i ? 1 : 0.55}>
                {shown.map((s, k) => {
                  const from = acc;
                  acc += s.values[i]!;
                  const gap = k > 0 && Math.abs(y(from) - y(acc)) > 3 ? (2 * (hi - lo)) / h : 0;
                  return <path key={s.name} d={bar(cx, from + gap, acc, k === shown.length - 1)} fill={s.color} />;
                })}
                {i % every === 0 && <text x={cx} y={height - 6} textAnchor="middle">{l}</text>}
              </g>
            );
          })}
        </svg>
        {at != null && <Tip x={left + band * (at + 0.5)} width={width}><b>{labels[at]}</b>{series.map((s) => <div key={s.name}><i className="key sq" style={{ background: s.color }} />{series.length > 1 ? `${s.name} ` : ''}{format(s.values[at] ?? 0)}</div>)}</Tip>}
      </div>
      <TableView labels={labels} series={series} format={format} />
    </figure>
  );
}

export function RouteSketch({ points }: { points: [number, number][] }) {
  if (points.length < 10) return null;
  const k = Math.cos((points[0][0] * Math.PI) / 180);
  const xs = points.map((p) => p[1] * k);
  const ys = points.map((p) => -p[0]);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  const size = Math.max(Math.max(...xs) - x0, Math.max(...ys) - y0) || 1;
  const at = (i: number) => [8 + ((xs[i] - x0) / size) * 184, 8 + ((ys[i] - y0) / size) * 184];
  const [sx, sy] = at(0);
  return (
    <svg viewBox="0 0 200 200" style={{ width: '100%', maxWidth: 280 }} role="img" aria-label="Kształt trasy">
      <path d={points.map((_, i) => `${i ? 'L' : 'M'}${at(i).map((v) => v.toFixed(1)).join(' ')}`).join('')} fill="none" stroke="var(--s1)" strokeWidth={2} strokeLinejoin="round" />
      <circle cx={sx} cy={sy} r={4.5} fill="var(--ink)" stroke="var(--bg)" strokeWidth={2} />
    </svg>
  );
}
