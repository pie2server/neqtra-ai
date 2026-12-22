import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  animate,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  useTransform,
} from 'framer-motion';
import { Check } from 'lucide-react';

export type CorbelPalette = 'pastel' | 'sage' | 'ocean' | 'mono';

export const CORBEL_PALETTES: Array<{ id: CorbelPalette; label: string; swatches: [string, string, string, string] }> = [
  { id: 'pastel', label: 'Pastel', swatches: ['#a9d2f1', '#a7e1ca', '#f1e08f', '#f6b4a3'] },
  { id: 'sage', label: 'Sage', swatches: ['#234a3a', '#bfe0c4', '#ece2a8', '#e9c9a7'] },
  { id: 'ocean', label: 'Ocean', swatches: ['#173f5f', '#9fcbef', '#9fdce0', '#8fc6d6'] },
  { id: 'mono', label: 'Mono', swatches: ['#121212', '#ffffff', '#e2e2de', '#a6a6a1'] },
];

const EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];
const IN_OUT: [number, number, number, number] = [0.65, 0, 0.35, 1];
const BACK: [number, number, number, number] = [0.22, 1, 0.36, 1];

const fillY = (v: number, max: number) => (max <= 0 ? 100 : (1 - Math.min(1, Math.max(0, v / max))) * 100);

export function CorbelCount({
  value,
  format = (n) => Math.round(n).toLocaleString('en-US'),
  duration = 1.0,
  delay = 0,
  className,
}: {
  value: number;
  format?: (n: number) => string;
  duration?: number;
  delay?: number;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(0);
  const text = useTransform(mv, (v) => format(v));

  useEffect(() => {
    if (reduce) {
      mv.set(value);
      return;
    }
    const ctrl = animate(mv, value, { duration, delay, ease: [0.33, 1, 0.68, 1] });
    return () => ctrl.stop();
  }, [value, duration, delay, reduce, mv]);

  return <motion.span className={className}>{text}</motion.span>;
}

export function CorbelSegmented<T extends string>({
  items,
  value,
  onChange,
  label,
  small = false,
}: {
  items: Array<{ id: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
  label: string;
  small?: boolean;
}) {
  const activeIdx = Math.max(0, items.findIndex((x) => x.id === value));
  return (
    <div
      role="tablist"
      aria-label={label}
      className="relative inline-grid auto-cols-fr grid-flow-col rounded-full p-[3px]"
      style={{ background: 'var(--cb-well)' }}
    >
      <span
        className="pointer-events-none absolute inset-y-[3px] left-[3px]"
        style={{ width: `calc((100% - 6px) / ${items.length})` }}
        aria-hidden="true"
      >
        <motion.span
          className="block h-full rounded-full bg-white shadow-[0_2px_8px_rgba(20,40,56,0.12)]"
          initial={false}
          animate={{ x: `${activeIdx * 100}%` }}
          transition={{ duration: 0.45, ease: EXPO }}
        />
      </span>
      {items.map((item) => {
        const on = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(item.id)}
            className={`relative z-[1] whitespace-nowrap rounded-full font-semibold transition-colors ${
              small ? 'h-7 px-2.5 text-[11.5px]' : 'h-8 px-3.5 text-xs'
            }`}
            style={{ color: on ? 'var(--cb-text)' : 'var(--cb-muted)' }}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

export function CorbelPaletteSwitcher({
  value,
  onChange,
}: {
  value: CorbelPalette;
  onChange: (p: CorbelPalette) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Dashboard color palette"
      className="inline-flex items-center gap-1 rounded-full p-1 border border-[var(--cb-line)] bg-white/80 backdrop-blur"
    >
      {CORBEL_PALETTES.map((p) => {
        const on = p.id === value;
        return (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={on}
            title={`${p.label} palette`}
            onClick={() => onChange(p.id)}
            className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-semibold transition-all ${
              on
                ? 'bg-[var(--cb-pill)] text-[var(--cb-on-pill)] shadow-sm'
                : 'text-[#4c5a65] hover:bg-black/5'
            }`}
          >
            <span
              className="grid h-3.5 w-3.5 grid-cols-2 overflow-hidden rounded-full ring-1 ring-black/10 shrink-0"
              aria-hidden="true"
            >
              {p.swatches.map((hex) => (
                <i key={hex} style={{ background: hex }} />
              ))}
            </span>
            <span className="hidden sm:inline">{p.label}</span>
            {on && <Check className="h-3 w-3 hidden md:inline" />}
          </button>
        );
      })}
    </div>
  );
}

export function CorbelMiniBars({ values, delay = 0.2 }: { values: number[]; delay?: number }) {
  const safe = values.length ? values : [0, 0, 0];
  const max = Math.max(1, ...safe);
  return (
    <span className="flex h-[40px] items-stretch gap-[5px]" aria-hidden="true">
      {safe.map((v, i) => (
        <span
          key={i}
          className="relative w-[12px] overflow-hidden rounded-[5px]"
          style={{ background: 'var(--cb-well)' }}
        >
          <motion.span
            className="absolute inset-0 rounded-[5px]"
            style={{ background: i === safe.length - 1 ? 'var(--cb-primary)' : 'var(--cb-c2)' }}
            initial={{ y: '100%' }}
            animate={{ y: `${fillY(v, max)}%` }}
            transition={{ duration: 0.9, ease: EXPO, delay: delay + i * 0.07 }}
          />
        </span>
      ))}
    </span>
  );
}

export function CorbelSpark({ values, delay = 0.2 }: { values: number[]; delay?: number }) {
  const id = useId().replace(/:/g, '');
  const pts = values.length >= 2 ? values : [0, 1];
  const lo = Math.min(...pts);
  const hi = Math.max(...pts);
  const span = Math.max(1, hi - lo);
  const xy = pts.map(
    (v, i) => [4 + i * (76 / Math.max(1, pts.length - 1)), 34 - ((v - lo) / span) * 26] as const
  );
  const line = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const end = xy[xy.length - 1] ?? [80, 20];

  return (
    <svg viewBox="0 0 84 40" className="h-10 w-[84px] overflow-visible" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}sg`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--cb-c1)', stopOpacity: 0.3 }} />
          <stop offset="1" style={{ stopColor: 'var(--cb-c1)', stopOpacity: 0 }} />
        </linearGradient>
      </defs>
      <motion.path
        d={`${line} L80 40 L4 40 Z`}
        fill={`url(#${id}sg)`}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.7, delay: delay + 0.4 }}
      />
      <motion.path
        d={line}
        pathLength={1}
        strokeDasharray="1 1"
        fill="none"
        stroke="var(--cb-c1)"
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={{ strokeDashoffset: 1 }}
        animate={{ strokeDashoffset: 0 }}
        transition={{ duration: 1.1, ease: IN_OUT, delay }}
      />
      <motion.circle
        cx={end[0]}
        cy={end[1]}
        r={3.2}
        fill="var(--cb-surface)"
        stroke="var(--cb-c1)"
        strokeWidth={2.2}
        initial={{ scale: 0 }}
        animate={{ scale: 1 }}
        transition={{ duration: 0.45, ease: BACK, delay: delay + 0.9 }}
      />
    </svg>
  );
}

export function CorbelMiniRing({ share, delay = 0.2 }: { share: number; delay?: number }) {
  const clamped = Math.min(1, Math.max(0, share));
  return (
    <span className="relative h-[46px] w-[46px] shrink-0" aria-hidden="true">
      <svg viewBox="0 0 44 44" className="h-full w-full -rotate-90">
        <circle cx="22" cy="22" r="17" fill="none" strokeWidth={5} stroke="var(--cb-well)" />
        <motion.circle
          cx="22"
          cy="22"
          r="17"
          pathLength={1}
          strokeDasharray="1 1"
          fill="none"
          strokeWidth={5}
          stroke="var(--cb-c3)"
          strokeLinecap="round"
          initial={{ strokeDashoffset: 1 }}
          animate={{ strokeDashoffset: 1 - clamped }}
          transition={{ duration: 1.2, ease: IN_OUT, delay }}
        />
      </svg>
      <b className="absolute inset-0 grid place-items-center text-[10.5px] font-bold">
        <CorbelCount value={clamped * 100} format={(n) => `${Math.round(n)}%`} duration={1.1} delay={delay} />
      </b>
    </span>
  );
}

export function CorbelEqualiser({ values, delay = 0.2 }: { values: number[]; delay?: number }) {
  const safe = values.length ? values : [0.2, 0.35, 0.3, 0.5, 0.4, 0.65, 0.55, 0.8];
  const max = Math.max(0.01, ...safe);
  return (
    <span className="flex h-[40px] items-stretch gap-[3px]" aria-hidden="true">
      {safe.map((v, i) => (
        <span
          key={i}
          className="relative w-[5px] overflow-hidden rounded-[3px]"
          style={{ background: 'var(--cb-well)' }}
        >
          <motion.span
            className="absolute inset-0 rounded-[3px]"
            style={{ background: i === safe.length - 1 ? 'var(--cb-primary)' : 'var(--cb-c2)' }}
            initial={{ y: '100%' }}
            animate={{ y: `${fillY(v, max)}%` }}
            transition={{ duration: 0.85, ease: EXPO, delay: delay + i * 0.04 }}
          />
        </span>
      ))}
    </span>
  );
}

const GAUGE_TICKS = 31;
const GAUGE_ARC = 'M30 125 A90 90 0 0 1 210 125';
const GAUGE_TICK_LINES = Array.from({ length: GAUGE_TICKS }, (_, i) => {
  const a = Math.PI - (i / (GAUGE_TICKS - 1)) * Math.PI;
  const r1 = 104;
  const r2 = i % 5 === 0 ? 113 : 109;
  return {
    x1: 120 + r1 * Math.cos(a),
    y1: 125 - r1 * Math.sin(a),
    x2: 120 + r2 * Math.cos(a),
    y2: 125 - r2 * Math.sin(a),
  };
});

/** Signature Corbel 31-tick semicircle gauge driven by a single motion value. */
export function CorbelGauge({
  score,
  label = 'Health score',
  caption = 'of 100 points',
}: {
  score: number;
  label?: string;
  caption?: string;
}) {
  const id = useId().replace(/:/g, '');
  const reduce = useReducedMotion();
  const clamped = Math.min(100, Math.max(0, Math.round(score)));
  const mv = useMotionValue(0);

  useEffect(() => {
    if (reduce) {
      mv.set(clamped);
      return;
    }
    const ctrl = animate(mv, clamped, { duration: 1.4, delay: 0.25, ease: IN_OUT });
    return () => ctrl.stop();
  }, [clamped, reduce, mv]);

  const len = useTransform(mv, (x) => x / 100);
  const kx = useTransform(mv, (x) => 120 + 90 * Math.cos(Math.PI - (x / 100) * Math.PI));
  const ky = useTransform(mv, (x) => 125 - 90 * Math.sin(Math.PI - (x / 100) * Math.PI));
  const txt = useTransform(mv, (x) => String(Math.round(x)));
  const [lit, setLit] = useState(-1);

  useMotionValueEvent(mv, 'change', (x) => {
    const n = x > 0.5 ? Math.round((x / 100) * (GAUGE_TICKS - 1)) : -1;
    setLit((prev) => (prev === n ? prev : n));
  });

  return (
    <div className="relative mx-auto w-full max-w-[270px]">
      <svg
        viewBox="0 0 240 136"
        className="block h-auto w-full overflow-visible"
        role="img"
        aria-label={`${label} ${clamped} of 100`}
      >
        <defs>
          <linearGradient id={`${id}gg`} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" style={{ stopColor: 'var(--cb-c2)' }} />
            <stop offset=".55" style={{ stopColor: 'var(--cb-c1)' }} />
            <stop offset="1" style={{ stopColor: 'var(--cb-c4)' }} />
          </linearGradient>
        </defs>
        <g>
          {GAUGE_TICK_LINES.map((t, i) => (
            <line
              key={i}
              x1={t.x1}
              y1={t.y1}
              x2={t.x2}
              y2={t.y2}
              stroke="var(--cb-primary)"
              strokeWidth={2}
              strokeLinecap="round"
              style={{ opacity: i <= lit ? 0.9 : 0.16, transition: 'opacity .25s' }}
            />
          ))}
        </g>
        <path d={GAUGE_ARC} fill="none" stroke="var(--cb-well)" strokeWidth={16} strokeLinecap="round" />
        <motion.path
          d={GAUGE_ARC}
          fill="none"
          stroke={`url(#${id}gg)`}
          strokeWidth={16}
          strokeLinecap="round"
          style={{ pathLength: len }}
        />
        <motion.circle r={10} cx={kx} cy={ky} fill="var(--cb-surface)" stroke="var(--cb-primary)" strokeWidth={3} />
        <motion.circle r={4} cx={kx} cy={ky} fill="var(--cb-primary)" />
      </svg>
      <div className="absolute inset-x-0 bottom-0 grid justify-items-center gap-0.5">
        <motion.b className="text-[36px] font-bold leading-none tracking-[-0.035em]">{txt}</motion.b>
        <small className="text-[11.5px] opacity-70">{caption}</small>
      </div>
    </div>
  );
}

export interface ActivityDatum {
  label: string;
  fullLabel: string;
  primary: number;
  leads: number;
  aiReplies: number;
  meetings: number;
}

/** Signature Corbel hatched vertical bar chart with travelling lens highlight & floating tooltip. */
export function CorbelHatchedBarChart({ data }: { data: ActivityDatum[] }) {
  const safeData = useMemo(
    () => (data.length > 0 ? data.slice(-14) : []),
    [data]
  );
  const [pinned, setPinned] = useState(() => Math.max(0, safeData.length - 1));
  const [shown, setShown] = useState(() => Math.max(0, safeData.length - 1));
  const plotRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const last = Math.max(0, safeData.length - 1);
    setPinned(last);
    setShown(last);
  }, [safeData.length]);

  if (safeData.length === 0) {
    return (
      <div className="h-[230px] flex items-center justify-center text-xs text-[#64748b]">
        No daily activity recorded in this window yet.
      </div>
    );
  }

  const maxRaw = Math.max(...safeData.map((d) => d.primary), 1);
  const max = Math.ceil(maxRaw / 4) * 4 || 4;
  const avg = safeData.reduce((acc, d) => acc + d.primary, 0) / safeData.length;
  const active = safeData[shown] ?? safeData[safeData.length - 1];
  const barHeightPct = (v: number) => fillY(v, max);
  const plotHeightPx = 224;
  const activeTopPx = (plotHeightPx * barHeightPct(active.primary)) / 100;
  const tipTopPx = Math.max(-8, activeTopPx - 96);
  const colPct = 100 / safeData.length;

  const nearestIdx = (clientX: number) => {
    const box = plotRef.current?.getBoundingClientRect();
    if (!box || box.width === 0) return shown;
    return Math.max(0, Math.min(safeData.length - 1, Math.floor(((clientX - box.left) / box.width) * safeData.length)));
  };

  return (
    <div className="relative pb-7 pt-2">
      <div className="relative h-[224px]">
        {/* Y-axis dashed grid */}
        <div className="absolute inset-0 flex flex-col justify-between" aria-hidden="true">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="relative h-0 pl-9">
              <div className="border-t border-dashed border-[var(--cb-line-2)]" />
              <span className="absolute left-0 -top-2 w-7 text-right text-[10.5px] text-[var(--cb-faint)]">
                {Math.round(max * (1 - i / 4))}
              </span>
            </div>
          ))}
        </div>

        {/* Dashed average line */}
        <motion.div
          className="pointer-events-none absolute left-9 right-0 top-0 z-[2] h-0 border-t-[1.5px] border-dashed"
          style={{ borderColor: 'var(--cb-c3)' }}
          initial={{ opacity: 0, y: plotHeightPx }}
          animate={{ opacity: 1, y: plotHeightPx * (1 - avg / max) }}
          transition={{ duration: 0.9, ease: EXPO }}
          aria-hidden="true"
        >
          <span
            className="absolute -top-[20px] right-0 rounded-md px-1.5 py-[1px] text-[10.5px] font-semibold"
            style={{ background: 'var(--cb-sea-soft)', color: 'var(--cb-sea)' }}
          >
            avg {avg.toFixed(1)}
          </span>
        </motion.div>

        {/* Interactive bars column grid */}
        <div
          ref={plotRef}
          className="absolute inset-y-0 left-9 right-0 flex"
          onPointerMove={(e) => {
            if (e.pointerType === 'mouse') {
              const idx = nearestIdx(e.clientX);
              if (idx !== shown) setShown(idx);
            }
          }}
          onPointerLeave={() => setShown(pinned)}
          onClick={(e) => {
            const idx = nearestIdx(e.clientX);
            setPinned(idx);
            setShown(idx);
          }}
        >
          {/* Travelling highlighted lens bar */}
          <motion.div
            className="pointer-events-none absolute inset-y-0 left-0 z-[1] flex justify-center"
            style={{ width: `${colPct}%` }}
            initial={false}
            animate={{ x: `${shown * 100}%` }}
            transition={{ duration: 0.45, ease: EXPO }}
            aria-hidden="true"
          >
            <span className="relative h-full w-[min(28px,68%)] overflow-hidden rounded-full">
              <motion.span
                className="cb-lens absolute inset-0 rounded-full"
                initial={false}
                animate={{ y: `${barHeightPct(active.primary)}%` }}
                transition={{ duration: 0.5, ease: EXPO }}
              >
                <span className="absolute left-1/2 top-[6px] -ml-[4px] h-2 w-2 rounded-full bg-white shadow-[0_0_0_3px_rgba(255,255,255,0.3)]" />
              </motion.span>
            </span>
          </motion.div>

          {safeData.map((d, i) => (
            <button
              key={d.fullLabel}
              type="button"
              onFocus={() => setShown(i)}
              onBlur={() => setShown(pinned)}
              aria-label={`${d.fullLabel}: ${d.leads} leads, ${d.aiReplies} AI replies, ${d.meetings} meetings`}
              className="relative flex h-full flex-1 justify-center rounded-lg focus-visible:outline focus-visible:outline-2"
            >
              <span className="relative h-full w-[min(28px,68%)] overflow-hidden rounded-full">
                <motion.span
                  className="cb-hatch absolute inset-0 rounded-full"
                  initial={{ y: '100%' }}
                  animate={{ y: `${barHeightPct(d.primary)}%` }}
                  transition={{ duration: 0.85, ease: EXPO, delay: i * 0.03 }}
                />
              </span>
              <span
                className={`absolute -bottom-6 text-[10px] whitespace-nowrap transition-colors ${
                  i === shown ? 'font-bold text-[var(--cb-text)]' : 'text-[var(--cb-faint)]'
                }`}
              >
                {d.label}
              </span>
            </button>
          ))}

          {/* Floating dark tooltip anchored to active lens */}
          <motion.div
            className="pointer-events-none absolute left-0 top-0 z-[3]"
            style={{ width: `${colPct}%` }}
            initial={false}
            animate={{ x: `${shown * 100}%`, y: tipTopPx }}
            transition={{ duration: 0.45, ease: EXPO }}
            aria-hidden="true"
          >
            <motion.div
              className="cb-tip absolute left-1/2 top-0 min-w-[148px] rounded-xl px-3 py-2 text-[11.5px]"
              initial={false}
              animate={{ x: `-${12 + (shown / Math.max(1, safeData.length - 1)) * 76}%` }}
              transition={{ duration: 0.45, ease: EXPO }}
            >
              <p className="mb-1 font-semibold">{active.fullLabel}</p>
              <dl className="space-y-0.5 text-[11px]">
                <div className="flex justify-between gap-4">
                  <dt className="opacity-70">Leads</dt>
                  <dd className="font-semibold">{active.leads}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="opacity-70">AI Replies</dt>
                  <dd className="font-semibold">{active.aiReplies}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="opacity-70">Meetings</dt>
                  <dd className="font-semibold text-[#5ee6b4]">{active.meetings}</dd>
                </div>
              </dl>
            </motion.div>
          </motion.div>
        </div>
      </div>
    </div>
  );
}

/** Interactive Corbel segmented donut chart with live hover legend & center readout. */
export function CorbelDonut({
  parts,
  emptyLabel = 'No replies yet',
}: {
  parts: Array<{ label: string; value: number; colorVar: string }>;
  emptyLabel?: string;
}) {
  const [focus, setFocus] = useState(-1);
  const total = parts.reduce((acc, p) => acc + p.value, 0);

  if (total === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-8 text-xs text-[var(--cb-faint)]">
        <div className="h-28 w-28 rounded-full border-[14px] border-[var(--cb-well)] mb-3" />
        <span>{emptyLabel}</span>
      </div>
    );
  }

  let acc = 0;
  const GAP = 1.6;
  const segs = parts.map((p) => {
    const start = acc;
    const len = (p.value / total) * 100;
    acc += len;
    return { ...p, start, len };
  });

  const biggestIdx = parts.reduce((best, p, i) => (p.value > parts[best].value ? i : best), 0);
  const activeIdx = focus >= 0 ? focus : biggestIdx;
  const active = parts[activeIdx];

  return (
    <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_156px] items-center gap-4">
      <ul className="space-y-1">
        {segs.map((seg, i) => (
          <li key={seg.label}>
            <button
              type="button"
              onPointerEnter={() => setFocus(i)}
              onPointerLeave={() => setFocus(-1)}
              onFocus={() => setFocus(i)}
              onBlur={() => setFocus(-1)}
              onClick={() => setFocus((f) => (f === i ? -1 : i))}
              className={`-ml-2 flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-xs transition-all hover:bg-black/5 ${
                focus >= 0 && focus !== i ? 'opacity-40' : ''
              }`}
            >
              <i
                className="h-2.5 w-2.5 rounded-[3px] shrink-0"
                style={{ background: seg.colorVar }}
              />
              <span className="flex-1 text-left text-[var(--cb-muted)] truncate">{seg.label}</span>
              <b className="font-semibold text-[var(--cb-text)] tabular-nums">{seg.value}</b>
            </button>
          </li>
        ))}
      </ul>

      <div className="relative mx-auto aspect-square w-[156px]">
        <svg viewBox="0 0 160 160" className="block h-full w-full overflow-visible">
          <circle cx="80" cy="80" r="62" fill="none" stroke="var(--cb-well)" strokeWidth={19} />
          {segs.map((s, i) =>
            s.value > 0 ? (
              <motion.circle
                key={s.label}
                cx="80"
                cy="80"
                r="62"
                pathLength={1}
                strokeDasharray="1 1"
                fill="none"
                strokeWidth={19}
                stroke={s.colorVar}
                className="cursor-pointer"
                onPointerEnter={() => setFocus(i)}
                onPointerLeave={() => setFocus(-1)}
                initial={{ strokeDashoffset: 1, rotate: -90 }}
                animate={{
                  strokeDashoffset: 1 - Math.max(0, s.len - GAP) / 100,
                  rotate: -90 + (s.start + GAP / 2) * 3.6,
                  opacity: focus < 0 || focus === i ? 1 : 0.3,
                  scale: focus === i ? 1.05 : 1,
                }}
                transition={{ duration: 0.9, ease: IN_OUT }}
                style={{ originX: '50%', originY: '50%' }}
              />
            ) : null
          )}
        </svg>
        <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
          <b className="text-2xl font-bold leading-none tracking-[-0.03em]">
            {Math.round((active.value / total) * 100)}%
          </b>
          <small className="text-[10.5px] text-[var(--cb-faint)] mt-0.5 truncate max-w-[90px]">
            {active.label}
          </small>
        </div>
      </div>
    </div>
  );
}
