import { useState } from 'react';
import { motion, useMotionValue, useReducedMotion, useSpring } from 'framer-motion';
import {
  BarChart3,
  Bell,
  Bot,
  Calendar,
  CalendarCheck,
  Database,
  Inbox,
  Mail,
  MessageSquare,
  ShieldCheck,
  Sparkles,
  Workflow,
  type LucideIcon,
} from 'lucide-react';

type Side = 'capture' | 'agents' | 'crm' | 'growth';
interface BoardNode {
  id: string;
  label: string;
  icon: LucideIcon;
  side: Side;
  /** Place along its edge of the board. */
  at: number;
}

const NODES: BoardNode[] = [
  { id: 'email-agent', label: 'AI Email Agent', icon: Mail, side: 'capture', at: 3 },
  { id: 'unified-inbox', label: 'Unified Inbox', icon: Inbox, side: 'capture', at: 1 },
  { id: 'intent-ai', label: 'Intent Classifier', icon: Sparkles, side: 'capture', at: -1 },
  { id: 'whatsapp-sms', label: 'WhatsApp & SMS', icon: MessageSquare, side: 'capture', at: -3 },
  { id: 'sales-agents', label: '7 Sales Agents', icon: Bot, side: 'agents', at: -1 },
  { id: 'approvals', label: 'Human Approvals', icon: ShieldCheck, side: 'agents', at: 1 },
  { id: 'booking', label: 'Meeting Booking', icon: Calendar, side: 'growth', at: -3 },
  { id: 'analytics', label: 'Revenue Analytics', icon: BarChart3, side: 'growth', at: -1 },
  { id: 'workflows', label: 'Follow-Up Flows', icon: Workflow, side: 'growth', at: 1 },
  { id: 'smart-alerts', label: 'Smart Alerts', icon: Bell, side: 'growth', at: 3 },
  { id: 'ai-calendar', label: 'AI Calendar', icon: CalendarCheck, side: 'crm', at: 1 },
  { id: 'ai-crm', label: 'AI CRM Sync', icon: Database, side: 'crm', at: -1 },
];

const COLOR: Record<Side, string> = { capture: '#39C95A', agents: '#6D7AFF', crm: '#FF6B5E', growth: '#FFB454' };

const UNIT = 44;
const W = 900;
const H = 620;
/** A place on the board (x to the lower right, y to the lower left, z up) as a point in the drawing. */
const iso = (x: number, y: number, z = 0): [number, number] => [
  W / 2 + (x - y) * UNIT * 0.866,
  300 + (x + y) * UNIT * 0.5 - z,
];
const points = (...list: [number, number][]) => list.map((p) => p.map((n) => n.toFixed(1)).join(',')).join(' ');
const place = (n: BoardNode): [number, number] =>
  n.side === 'capture' ? [-4, n.at] : n.side === 'growth' ? [4, n.at] : n.side === 'agents' ? [n.at, -4] : [n.at, 4];

/** Along the lines of the board, from the block to the middle. */
function route(n: BoardNode): string {
  const [x, y] = place(n);
  const across = n.side === 'capture' || n.side === 'growth';
  const stops: [number, number][] = across
    ? [[x, y], [x / 2, y], [x / 2, 0], [0, 0]]
    : [[x, y], [x, y / 2], [0, y / 2], [0, 0]];
  // Work goes in from the channels and out to the automations
  if (n.side === 'growth' || n.side === 'agents') stops.reverse();
  return `M${stops.map(([a, b]) => iso(a, b).map((v) => v.toFixed(1)).join(' ')).join('L')}`;
}

function Box({ x, y, half, z = 0, tall, top, left, right, stroke }: {
  x: number; y: number; half: number; z?: number; tall: number; top: string; left: string; right: string; stroke: string;
}) {
  const [a, b, c, d] = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [x + i * half, y + j * half] as const);
  const up = z + tall;
  return (
    <g stroke={stroke} strokeWidth="1" strokeLinejoin="round">
      <polygon points={points(iso(...d, up), iso(...c, up), iso(...c, z), iso(...d, z))} fill={left} />
      <polygon points={points(iso(...c, up), iso(...b, up), iso(...b, z), iso(...c, z))} fill={right} />
      <polygon points={points(iso(...a, up), iso(...b, up), iso(...c, up), iso(...d, up))} fill={top} />
    </g>
  );
}

/** Lies flat on the board, along the edge that rises to the right. */
function GroundText({ x, y, children }: { x: number; y: number; children: string }) {
  const [e, f] = iso(x, y);
  return (
    <text
      transform={`matrix(0.866 -0.5 0.866 0.5 ${e} ${f})`}
      textAnchor="middle"
      fontSize="15"
      fontWeight="600"
      letterSpacing="1.2"
      fill="#DDE2FA"
      className="font-display"
    >
      {children}
    </text>
  );
}

export function HeroIntelligenceDiagram() {
  const [active, setActive] = useState<string | null>(null);
  const reduce = useReducedMotion();
  const x = useSpring(useMotionValue(0), { stiffness: 60, damping: 18 });
  const y = useSpring(useMotionValue(0), { stiffness: 60, damping: 18 });
  const [hubX, hubY] = iso(0, 0, 22);

  return (
    <div className="w-full select-none">
      <motion.svg
        viewBox={`0 0 ${W} ${H}`}
        style={reduce ? undefined : { x, y }}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          x.set(((e.clientX - box.left) / box.width - 0.5) * -16);
          y.set(((e.clientY - box.top) / box.height - 0.5) * -12);
        }}
        onPointerLeave={() => {
          x.set(0);
          y.set(0);
          setActive(null);
        }}
        className="hero-board block w-full h-auto overflow-visible"
        role="img"
        aria-label="Neqtra AI Intelligence Layer connecting AI Lead Capture channels, CRM, approvals, and AI Growth Automations"
      >
        <defs>
          <linearGradient id="board-top" x1="0" y1="0" x2="0.3" y2="1">
            <stop offset="0" stopColor="#141A3A" />
            <stop offset="1" stopColor="#080B1C" />
          </linearGradient>
          <linearGradient id="board-side" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#2B36B8" />
            <stop offset="1" stopColor="#1A2070" />
          </linearGradient>
          <linearGradient id="hub-side" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#39C95A" />
            <stop offset="0.5" stopColor="#6D7AFF" />
            <stop offset="1" stopColor="#FF6B5E" />
          </linearGradient>
          <radialGradient id="hub-glow">
            <stop offset="0" stopColor="#6D7AFF" stopOpacity="0.55" />
            <stop offset="1" stopColor="#6D7AFF" stopOpacity="0" />
          </radialGradient>
        </defs>

        <Box x={0} y={0} half={5.2} z={-20} tall={20} top="url(#board-top)" left="url(#board-side)" right="#141A5C" stroke="#2A3480" />
        <g stroke="#3A47A8" strokeOpacity="0.4" strokeWidth="1">
          {Array.from({ length: 11 }, (_, i) => i - 5).map((i) => (
            <g key={i}>
              <line {...lineBetween([i, -5.2], [i, 5.2])} />
              <line {...lineBetween([-5.2, i], [5.2, i])} />
            </g>
          ))}
        </g>

        {/* The two platforms */}
        <polygon points={points(iso(-4.75, -4.1), iso(-3.25, -4.1), iso(-3.25, 4.1), iso(-4.75, 4.1))} fill="#39C95A" fillOpacity="0.16" stroke="#39C95A" strokeOpacity="0.55" />
        <polygon points={points(iso(3.25, -4.1), iso(4.75, -4.1), iso(4.75, 4.1), iso(3.25, 4.1))} fill="#FFB454" fillOpacity="0.13" stroke="#FFB454" strokeOpacity="0.5" />
        <GroundText x={-2.5} y={0}>AI LEAD CAPTURE</GroundText>
        <GroundText x={2.5} y={-2.6}>AI GROWTH AUTOMATIONS</GroundText>

        {/* Lines, and the work that travels over them */}
        {NODES.map((n, i) => {
          const on = active === n.id;
          return (
            <g key={n.id}>
              <path
                d={route(n)}
                fill="none"
                stroke={COLOR[n.side]}
                strokeWidth={on ? 2.5 : 1.4}
                strokeOpacity={on ? 1 : active ? 0.18 : 0.5}
                strokeDasharray={on ? undefined : '3 5'}
                className="transition-[stroke-opacity] duration-300"
              />
              {!reduce &&
                [0, 1].map((k) => (
                  <polygon key={k} points="0,-4 7,0 0,4 -7,0" fill={COLOR[n.side]} opacity={active && !on ? 0.2 : 1}>
                    <animateMotion
                      dur={`${3.6 + (i % 4) * 0.7}s`}
                      begin={`${-(i * 0.83 + k * 1.9)}s`}
                      repeatCount="indefinite"
                      path={route(n)}
                    />
                  </polygon>
                ))}
            </g>
          );
        })}

        {/* Far blocks first, so that near ones stand in front */}
        {[...NODES, null]
          .sort((a, b) => depth(a) - depth(b))
          .map((n, i) => {
            if (!n) {
              return (
                <g key="hub">
                  <circle cx={hubX} cy={hubY} r="120" fill="url(#hub-glow)" className="hero-hub-glow" />
                  <Box x={0} y={0} half={1.15} tall={22} top="#0B0F26" left="url(#hub-side)" right="#3541C9" stroke="#8791FF" />
                  <g className="hero-hub-mark">
                    <image href="/neqtra-mark.png" x={hubX - 31} y={hubY - 52} width="62" height="51" style={{ filter: 'brightness(1.75) saturate(1.15)' }} />
                  </g>
                  <text x={hubX} y={hubY + 94} textAnchor="middle" fontSize="13" fontWeight="600" letterSpacing="1" fill="#F1F3FC" className="font-display">
                    INTELLIGENCE LAYER
                  </text>
                </g>
              );
            }
            const [bx, by] = place(n);
            const [cx, cy] = iso(bx, by, 30);
            const on = active === n.id;
            const outward = n.side === 'capture' || n.side === 'crm' ? -1 : 1;
            const Icon = n.icon;
            return (
              <g key={n.id} className="hero-block" style={{ animationDelay: `${0.15 + i * 0.06}s` }} onPointerEnter={() => setActive(n.id)}>
                <g style={{ transform: on ? 'translateY(-10px)' : 'none', transition: 'transform 320ms cubic-bezier(0.22,1,0.36,1)' }}>
                  <Box x={bx} y={by} half={0.62} tall={30} top={on ? '#1D2550' : '#10152F'} left={COLOR[n.side]} right={`${COLOR[n.side]}99`} stroke={on ? '#FFFFFF' : '#2D376E'} />
                  <Icon x={cx - 12} y={cy - 12} width={24} height={24} color="#FFFFFF" strokeWidth={1.9} />
                </g>
                <text
                  x={cx + outward * 50}
                  y={cy + (n.side === 'capture' || n.side === 'agents' ? -8 : 34)}
                  textAnchor={outward < 0 ? 'end' : 'start'}
                  fontSize="16"
                  fontWeight="500"
                  fill={on ? '#FFFFFF' : '#C6CDEB'}
                  className="hidden sm:block transition-colors"
                >
                  {n.label}
                </text>
              </g>
            );
          })}
      </motion.svg>

      {/* Phones: the names don't fit on the board */}
      <ul className="sm:hidden mt-4 grid grid-cols-2 gap-2">
        {NODES.map((n) => {
          const Icon = n.icon;
          return (
            <li key={n.id} className="flex items-center gap-2.5 rounded-xl border border-line bg-surface/70 px-3 py-2.5 text-xs font-medium text-ink">
              <Icon className="h-4 w-4 shrink-0" style={{ color: COLOR[n.side] }} aria-hidden="true" />
              {n.label}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function depth(n: BoardNode | null): number {
  if (!n) return 0.5;
  const [x, y] = place(n);
  return x + y;
}

function lineBetween(from: [number, number], to: [number, number]) {
  const [x1, y1] = iso(...from);
  const [x2, y2] = iso(...to);
  return { x1, y1, x2, y2 };
}
