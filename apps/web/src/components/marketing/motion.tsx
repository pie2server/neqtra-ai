import { useEffect, useRef, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';

export const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

/** Brings a block in once, when it is first scrolled into view. */
export function Reveal({ children, delay = 0, className }: { children: ReactNode; delay?: number; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial={reduce ? false : { opacity: 0, y: 22 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '0px 0px -12% 0px' }}
      transition={{ duration: 0.7, delay, ease: EASE }}
    >
      {children}
    </motion.div>
  );
}

const DUST = ['#4C5BFF', '#39C95A', '#8C95B8', '#FFB454', '#FF6B5E'];

/** Small squares and dashes that drift upwards behind the hero. Stands still when it can't be seen. */
export function PixelDust({ className }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduce = useReducedMotion();
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let frame = 0;
    let bits: { x: number; y: number; w: number; h: number; speed: number; color: string; phase: number }[] = [];
    const draw = (now: number) => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const b of bits) {
        const y = (((b.y - (now / 1000) * b.speed) % canvas.height) + canvas.height) % canvas.height;
        ctx.globalAlpha = 0.18 + 0.32 * (0.5 + 0.5 * Math.sin(now / 1400 + b.phase));
        ctx.fillStyle = b.color;
        ctx.fillRect(b.x, y, b.w, b.h);
      }
    };
    const loop = (now: number) => {
      draw(now);
      frame = requestAnimationFrame(loop);
    };
    const size = new ResizeObserver(() => {
      canvas.width = canvas.clientWidth;
      canvas.height = canvas.clientHeight;
      bits = Array.from({ length: Math.round((canvas.width * canvas.height) / 14_000) }, (_, i) => {
        const dash = i % 4 === 0;
        return {
          x: Math.random() * canvas.width,
          y: Math.random() * canvas.height,
          w: dash ? 12 + Math.random() * 14 : 3,
          h: dash ? 1.5 : 3,
          speed: 4 + Math.random() * 12,
          color: DUST[i % DUST.length],
          phase: Math.random() * 6,
        };
      });
      if (reduce) draw(0);
    });
    size.observe(canvas);
    const seen = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame);
      if (entry.isIntersecting && !reduce) frame = requestAnimationFrame(loop);
    });
    seen.observe(canvas);
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      seen.disconnect();
    };
  }, [reduce]);
  return <canvas ref={ref} aria-hidden="true" className={className} />;
}

/** The same grid and drifting pixels behind the dashboard and the admin area. Only in Night. */
export function DashboardBackdrop() {
  useEffect(() => {
    document.addEventListener('pointermove', lightPanel);
    return () => document.removeEventListener('pointermove', lightPanel);
  }, []);
  return (
    <div aria-hidden="true" className="dash-backdrop fixed inset-0 -z-10 pointer-events-none">
      <div className="site-floor absolute inset-0" />
      <PixelDust className="absolute inset-0 h-full w-full opacity-70" />
    </div>
  );
}

const PANELS = '.panel, .cb-pane, .cb-tile, .border.bg-surface';

/** Cards light up along their edge, where the cursor is. */
export function lightPanel(event: PointerEvent | React.PointerEvent) {
  if (!(event.target instanceof Element)) return;
  let panel = event.target.closest<HTMLElement>(PANELS);
  while (panel) {
    const box = panel.getBoundingClientRect();
    panel.style.setProperty('--mx', `${event.clientX - box.left}px`);
    panel.style.setProperty('--my', `${event.clientY - box.top}px`);
    panel = panel.parentElement?.closest<HTMLElement>(PANELS) ?? null;
  }
}
