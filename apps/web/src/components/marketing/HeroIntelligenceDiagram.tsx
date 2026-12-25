import { useState } from 'react';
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

interface DiagramNode {
  id: string;
  label: string;
  icon: LucideIcon;
  angleDeg: number;
}

const SIZE = 600;
const CX = 300;
const CY = 300;
const INNER_RING_R = 90;
const OUTER_RING_R = 134;
const ORBIT_R = 236;
const CARD_W = 88;
const CARD_H = 66;

// 12 nodes placed on a true mathematical circle (every 30°, symmetric top/bottom/left/right)
const NODES: DiagramNode[] = [
  // Top arc — AI Lead Capture
  { id: 'email-agent', label: 'AI Email Agent', icon: Mail, angleDeg: -135 },
  { id: 'unified-inbox', label: 'Unified Inbox', icon: Inbox, angleDeg: -105 },
  { id: 'intent-ai', label: 'Intent Classifier', icon: Sparkles, angleDeg: -75 },
  { id: 'whatsapp-sms', label: 'WhatsApp & SMS', icon: MessageSquare, angleDeg: -45 },

  // Right side — Agents & Governance
  { id: 'sales-agents', label: '7 Sales Agents', icon: Bot, angleDeg: -15 },
  { id: 'approvals', label: 'Human Approvals', icon: ShieldCheck, angleDeg: 15 },

  // Bottom arc — AI Growth Automations
  { id: 'booking', label: 'Meeting Booking', icon: Calendar, angleDeg: 45 },
  { id: 'analytics', label: 'Revenue Analytics', icon: BarChart3, angleDeg: 75 },
  { id: 'workflows', label: 'Follow-Up Flows', icon: Workflow, angleDeg: 105 },
  { id: 'smart-alerts', label: 'Smart Alerts', icon: Bell, angleDeg: 135 },

  // Left side — Core CRM & Scheduling
  { id: 'ai-calendar', label: 'AI Calendar', icon: CalendarCheck, angleDeg: 165 },
  { id: 'ai-crm', label: 'AI CRM Sync', icon: Database, angleDeg: 195 },
];

function getNodeGeometry(node: DiagramNode) {
  const rad = (node.angleDeg * Math.PI) / 180;
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);

  const x = CX + ux * ORBIT_R;
  const y = CY + uy * ORBIT_R;

  const startX = CX + ux * OUTER_RING_R;
  const startY = CY + uy * OUTER_RING_R;

  const halfW = CARD_W / 2 + 9;
  const halfH = CARD_H / 2 + 9;
  const tx = Math.abs(ux) > 1e-6 ? halfW / Math.abs(ux) : Infinity;
  const ty = Math.abs(uy) > 1e-6 ? halfH / Math.abs(uy) : Infinity;
  const margin = Math.min(tx, ty);
  const endDist = Math.max(OUTER_RING_R + 14, ORBIT_R - margin);

  const endX = CX + ux * endDist;
  const endY = CY + uy * endDist;

  return { x, y, startX, startY, endX, endY };
}

export function HeroIntelligenceDiagram() {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  return (
    <div className="w-full max-w-[500px] lg:max-w-[min(500px,calc(100vh-14.5rem))] select-none">
      {/* Desktop & Tablet: True 360° Circular Orbital Diagram */}
      <div className="hidden sm:block relative w-full aspect-square">
        {/* Background SVG layer: rings, curved labels, dashed spokes, endpoint dots */}
        <svg
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          className="absolute inset-0 w-full h-full overflow-visible"
          role="img"
          aria-label="Neqtra AI Intelligence Layer connecting AI Lead Capture channels, CRM, approvals, and AI Growth Automations"
        >
          <defs>
            <radialGradient id="neqtraHubHalo" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#39C95A" stopOpacity="0.16" />
              <stop offset="55%" stopColor="#2EB34D" stopOpacity="0.06" />
              <stop offset="100%" stopColor="#F8F9FB" stopOpacity="0" />
            </radialGradient>

            <linearGradient id="neqtraOuterRing" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#FFFFFF" />
              <stop offset="60%" stopColor="#F6FBF9" />
              <stop offset="100%" stopColor="#EFFAF1" />
            </linearGradient>

            <linearGradient id="neqtraInnerRing" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#FFFFFF" />
              <stop offset="100%" stopColor="#F4FBF8" />
            </linearGradient>

            <filter id="neqtraRingShadow" x="-25%" y="-25%" width="150%" height="150%">
              <feDropShadow dx="0" dy="10" stdDeviation="16" floodColor="#171717" floodOpacity="0.08" />
            </filter>

            <filter id="neqtraHubShadow" x="-35%" y="-35%" width="170%" height="170%">
              <feDropShadow dx="0" dy="6" stdDeviation="12" floodColor="#171717" floodOpacity="0.10" />
            </filter>

            {/* Curved text paths centered cleanly within each ring band */}
            <path
              id="neqtra-arc-intelligence"
              d="M 236.25 282.92 A 66 66 0 0 1 363.75 282.92"
              fill="none"
            />
            <path
              id="neqtra-arc-lead-capture"
              d="M 200.31 253.51 A 110 110 0 0 1 399.69 253.51"
              fill="none"
            />
            <path
              id="neqtra-arc-growth-automations"
              d="M 193.96 349.45 A 117 117 0 0 0 406.04 349.45"
              fill="none"
            />
          </defs>

          {/* Soft ambient glow */}
          <circle cx={CX} cy={CY} r={220} fill="url(#neqtraHubHalo)" />

          {/* Subtle outer circular orbit guide ring */}
          <circle
            cx={CX}
            cy={CY}
            r={ORBIT_R}
            fill="none"
            stroke="#CBD5E1"
            strokeOpacity="0.55"
            strokeWidth="1"
            strokeDasharray="4 6"
          />

          {/* Dashed radial spokes + endpoint dots */}
          {NODES.map((node) => {
            const { startX, startY, endX, endY } = getNodeGeometry(node);
            const isHovered = hoveredId === node.id;

            return (
              <g key={`spoke-${node.id}`}>
                <line
                  x1={startX}
                  y1={startY}
                  x2={endX}
                  y2={endY}
                  stroke={isHovered ? '#2EB34D' : '#94A3B8'}
                  strokeOpacity={isHovered ? 0.95 : 0.6}
                  strokeWidth={isHovered ? 1.75 : 1.2}
                  strokeDasharray="3 3.5"
                />
                {isHovered && (
                  <circle cx={endX} cy={endY} r={7.5} fill="#39C95A" fillOpacity="0.2" />
                )}
                <circle cx={endX} cy={endY} r={isHovered ? 4 : 3.2} fill="#39C95A" />
              </g>
            );
          })}

          {/* Outer concentric ring */}
          <circle
            cx={CX}
            cy={CY}
            r={OUTER_RING_R}
            fill="url(#neqtraOuterRing)"
            stroke="#C8EED0"
            strokeWidth="1.25"
            filter="url(#neqtraRingShadow)"
          />

          {/* Inner concentric ring */}
          <circle
            cx={CX}
            cy={CY}
            r={INNER_RING_R}
            fill="url(#neqtraInnerRing)"
            stroke="#E2E8F0"
            strokeWidth="1.25"
          />

          {/* Curved ring labels — unobstructed */}
          <text
            fill="#171717"
            fontSize="9.2"
            fontWeight="700"
            letterSpacing="1.6"
            className="font-display"
          >
            <textPath href="#neqtra-arc-intelligence" startOffset="50%" textAnchor="middle">
              INTELLIGENCE LAYER
            </textPath>
          </text>

          <text
            fill="#269641"
            fontSize="10"
            fontWeight="700"
            letterSpacing="1.8"
            className="font-display"
          >
            <textPath href="#neqtra-arc-lead-capture" startOffset="50%" textAnchor="middle">
              AI LEAD CAPTURE
            </textPath>
          </text>

          <text
            fill="#269641"
            fontSize="10"
            fontWeight="700"
            letterSpacing="1.5"
            className="font-display"
          >
            <textPath href="#neqtra-arc-growth-automations" startOffset="50%" textAnchor="middle">
              AI GROWTH AUTOMATIONS
            </textPath>
          </text>

          {/* Center white hub */}
          <circle
            cx={CX}
            cy={CY}
            r={46}
            fill="#FFFFFF"
            stroke="#E2E8F0"
            strokeWidth="1.25"
            filter="url(#neqtraHubShadow)"
          />
        </svg>

        {/* Center Brand Hub (Neqtra AI icon mark aligned to exact center) */}
        <div
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex items-center justify-center pointer-events-none"
          aria-hidden="true"
        >
          <img
            src="/neqtra-mark.png"
            alt=""
            className="h-11 w-auto object-contain animate-neqtra-flip"
          />
        </div>

        {/* Floating HTML feature cards positioned on the exact 360° circle */}
        {NODES.map((node) => {
          const Icon = node.icon;
          const { x, y } = getNodeGeometry(node);
          const isHovered = hoveredId === node.id;

          return (
            <div
              key={node.id}
              style={{
                left: `${(x / SIZE) * 100}%`,
                top: `${(y / SIZE) * 100}%`,
                width: `${(CARD_W / SIZE) * 100}%`,
              }}
              onMouseEnter={() => setHoveredId(node.id)}
              onMouseLeave={() => setHoveredId(null)}
              className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-white px-2 py-2 flex flex-col items-center justify-center text-center border transition-all duration-200 cursor-default ${
                isHovered
                  ? 'border-[#39C95A] shadow-[0_10px_24px_rgba(57,201,90,0.18)] -translate-y-[54%] z-10'
                  : 'border-[#E2E8F0] shadow-[0_6px_18px_rgba(15,23,42,0.06)]'
              }`}
            >
              <div
                className={`h-7 w-7 rounded-xl flex items-center justify-center mb-1.5 transition-colors ${
                  isHovered
                    ? 'bg-[#2EB34D] text-white'
                    : 'bg-[#EFFAF1] text-[#2EB34D]'
                }`}
              >
                <Icon className="h-4 w-4" strokeWidth={2.1} />
              </div>
              <span className="text-[10px] leading-[1.2] font-semibold text-[#171717] tracking-[-0.01em]">
                {node.label}
              </span>
            </div>
          );
        })}
      </div>

      {/* Mobile fallback: crisp centered hub + 2-column capability cards */}
      <div className="sm:hidden rounded-2xl border border-[#E2E8F0] bg-white/90 p-5 shadow-sm">
        <div className="flex flex-col items-center text-center mb-5">
          <div className="h-12 w-12 rounded-2xl bg-white border border-[#E2E8F0] shadow-sm flex items-center justify-center mb-2.5 p-2">
            <img
              src="/neqtra-mark.png"
              alt="Neqtra AI"
              className="h-7 w-auto object-contain animate-neqtra-flip"
            />
          </div>
          <p className="text-[10px] font-display font-bold uppercase tracking-[0.16em] text-[#269641]">
            Intelligence Layer
          </p>
          <p className="text-xs text-[#64748B] mt-0.5">
            AI Lead Capture &amp; Growth Automations
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          {NODES.map((node) => {
            const Icon = node.icon;
            return (
              <div
                key={node.id}
                className="flex items-center gap-2.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2.5 shadow-[0_2px_8px_rgba(15,23,42,0.04)]"
              >
                <div className="h-7 w-7 shrink-0 rounded-lg flex items-center justify-center bg-[#EFFAF1] text-[#2EB34D]">
                  <Icon className="h-3.5 w-3.5" strokeWidth={2.1} />
                </div>
                <span className="text-[11px] font-semibold text-[#171717] leading-tight">
                  {node.label}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
