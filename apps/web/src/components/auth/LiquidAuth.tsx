import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { DROP_COUNT, DURATION, droplet, newTextOpacity, oldTextOpacity, shapes, travel, type Stage } from './liquidMotion';
import './liquid-auth.css';

export type AuthMode = 'login' | 'register';

const PHONE_PANEL = 208;
const WIDE = '(min-width: 700px)';
const FLOW_LINES = [0.07, 0.15, 0.225, 0.315, 0.405, 0.53, 0.62, 0.71, 0.8, 0.89];

const WELCOME: Record<AuthMode, { title: [string, string]; text: string }> = {
  login: { title: ['Good to', 'see you.'], text: 'Great work starts here.' },
  register: { title: ['Hello,', 'friend.'], text: 'Your ideas start here.' },
};

const mix = (a: number, b: number, k: number) => a + (b - a) * k;

interface LiquidAuthProps {
  mode: AuthMode;
  login: ReactNode;
  register: ReactNode;
}

/**
 * Sign-in and sign-up on one card. A liquid surface covers one form and uncovers the other.
 * Both forms stay mounted, so switching back and forth keeps what was typed.
 */
export function LiquidAuth({ mode, login, register }: LiquidAuthProps) {
  const id = useId().replace(/:/g, '');
  const card = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const forms = { login: useRef<HTMLDivElement>(null), register: useRef<HTMLDivElement>(null) };
  const texts = { login: useRef<HTMLDivElement>(null), register: useRef<HTMLDivElement>(null) };
  /** Where the surface is: resting at `base`, or `time` seconds on its way to the other side. */
  const motion = useRef({ base: mode, target: mode, time: 0, frame: 0 });
  const draw = useRef<() => void>(() => undefined);

  draw.current = () => {
    const { base, target, time } = motion.current;
    const box = card.current!;
    const other: AuthMode = base === 'login' ? 'register' : 'login';
    const stacked = !window.matchMedia(WIDE).matches;
    const width = box.clientWidth;
    const progress = travel(time);
    const formHeight = (m: AuthMode) => forms[m].current!.firstElementChild!.getBoundingClientRect().height;

    // Tall enough for the form, also when it shows errors
    const height = Math.round(
      stacked
        ? PHONE_PANEL + mix(formHeight(base), formHeight(other), progress)
        : Math.max(width / 1.178, formHeight('login'), formHeight('register'))
    );
    box.style.height = `${height}px`;

    const stage: Stage = { width, height, stacked, panel: PHONE_PANEL, mirrored: base === 'register' };
    const s = shapes(stage, time);
    const root = svg.current!;
    const part = <T extends Element = SVGElement>(name: string) => [...root.querySelectorAll<T>(`[data-part="${name}"]`)];
    const set = (el: Element, attrs: Record<string, string | number>) =>
      Object.entries(attrs).forEach(([key, value]) => el.setAttribute(key, String(value)));

    root.setAttribute('viewBox', `0 0 ${width} ${height}`);
    part('surface').forEach((el) => set(el, { d: s.surface }));
    part('lead').forEach((el) => set(el, { d: s.leadLine }));
    part('trail').forEach((el) => set(el, { d: s.trailLine }));

    // Spheres: 0 is the sign-in side and 1 the sign-up side
    const side = base === 'login' ? progress : 1 - progress;
    const radius = stacked ? 66 : width * 0.134;
    const x = stacked ? width - radius - 30 : mix(0.236, 0.764, side) * width;
    const y = stacked ? mix(PHONE_PANEL - 44, height - 48, side) : height * 0.846;
    const swell = 1 + 0.05 * Math.sin(Math.PI * progress);
    const small = stacked ? [-radius * 1.12, radius * 1.12] : [-0.158 * width, 0.158 * width];
    const smallY = stacked ? y + radius * 0.52 : height * 0.968;
    set(part('sphere')[0], { transform: `translate(${x} ${y}) scale(${(radius / 100) * swell})` });
    part('small').forEach((el, i) =>
      set(el, { transform: `translate(${x + small[i] * swell} ${smallY}) scale(${radius / 200})` })
    );
    // The light always comes from the form's side
    root.querySelectorAll('radialGradient[data-light]').forEach((el) => set(el, { fx: mix(0.66, 0.34, side), cx: mix(0.58, 0.42, side) }));

    part('flow').forEach((el, i) => {
      const sway = (v: number) =>
        (FLOW_LINES[i] + 0.022 * Math.sin(v * 5.4 + i * 1.7 + progress * 5) + 0.05 * Math.sin(Math.PI * progress) * Math.sin(v * 3 + i));
      let d = '';
      for (let k = 0; k <= 12; k += 1) {
        const v = k / 12;
        d += `${k ? 'L' : 'M'}${(sway(v) * width).toFixed(1)} ${(v * height).toFixed(1)}`;
      }
      set(el, { d });
    });
    part('drop').forEach((el, i) => {
      const drop = time > 0 ? droplet(stage, i, time) : null;
      set(el, drop ? { rx: drop.rx, ry: drop.ry, transform: `translate(${drop.x} ${drop.y}) rotate(${drop.tilt})` } : { rx: 0, ry: 0 });
    });

    // Each form shows only where the surface is not
    const moving = time > 0;
    for (const m of ['login', 'register'] as const) {
      const form = forms[m].current!;
      form.style.clipPath = moving ? `path('${m === base ? s.ahead : s.behind}')` : '';
      form.style.visibility = moving || m === base ? 'visible' : 'hidden';
      form.toggleAttribute('inert', m !== target);
      texts[m].current!.style.opacity = String(m === base ? oldTextOpacity(time) : newTextOpacity(time));
    }
  };

  useLayoutEffect(() => {
    const redraw = () => draw.current();
    redraw();
    const observer = new ResizeObserver(redraw);
    observer.observe(card.current!);
    [forms.login, forms.register].forEach((f) => observer.observe(f.current!.firstElementChild!));
    const m = motion.current;
    return () => {
      observer.disconnect();
      cancelAnimationFrame(m.frame);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refs only
  }, []);

  useEffect(() => {
    const m = motion.current;
    if (m.target === mode) return;
    m.target = mode;
    cancelAnimationFrame(m.frame);

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      m.base = mode;
      m.time = 0;
      draw.current();
    } else {
      let last = performance.now();
      const step = (now: number) => {
        const dt = Math.min(0.05, Math.max(0, now - last) / 1000);
        last = now;
        // Switching back half-way runs the same motion backwards, without a jump
        m.time += m.target === m.base ? -dt * 1.4 : dt;
        if (m.time >= DURATION) {
          m.base = m.target;
          m.time = 0;
        }
        m.time = Math.max(0, m.time);
        draw.current();
        if (m.time > 0) m.frame = requestAnimationFrame(step);
      };
      m.time = Math.max(m.time, 0.001);
      draw.current();
      m.frame = requestAnimationFrame(step);
    }

    // The link that was just used is now under the surface: move on to the new form
    forms[mode].current!.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
    if (card.current!.getBoundingClientRect().top < 0) {
      card.current!.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refs only
  }, [mode]);

  const sphere = (part: string) => (
    <g key={part} data-part={part}>
      <circle r="116" cy="14" fill={`url(#${id}-shade)`} />
      <circle r="100" fill={`url(#${id}-ball)`} />
      <circle r="100" fill={`url(#${id}-rim)`} />
      <circle r="100" fill={`url(#${id}-shine)`} />
    </g>
  );

  return (
    <div className="liquid-auth">
      <div className="la-page">
        <header className="la-header">
          <div className="la-brand">
            <Link to="/">
              <img src="/neqtra-logo.png" alt="Neqtra AI, back to home" />
            </Link>
            <span className="la-pill">@neqtra</span>
          </div>
          <h1>Liquid sign-in.</h1>
          <p>A little motion changes everything.</p>
        </header>

        <div className="la-card-shadow">
          <div ref={card} className="la-card">
            {(['login', 'register'] as const).map((m) => (
              <div key={m} ref={forms[m]} className={`la-form la-form-${m}`} style={m === mode ? undefined : { visibility: 'hidden' }}>
                <div className="la-form-inner">{m === 'login' ? login : register}</div>
              </div>
            ))}

            <svg ref={svg} className="la-liquid" aria-hidden="true" focusable="false">
              <defs>
                <clipPath id={`${id}-clip`}>
                  <path data-part="surface" />
                </clipPath>
                <linearGradient id={`${id}-lime`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#7683ff" />
                  <stop offset=".28" stopColor="#5564ff" />
                  <stop offset=".7" stopColor="#4c5bff" />
                  <stop offset="1" stopColor="#2b37c4" />
                </linearGradient>
                <radialGradient id={`${id}-ball`} data-light cx=".58" cy=".42" r=".66" fx=".66" fy=".32">
                  <stop offset="0" stopColor="#a3acff" />
                  <stop offset=".22" stopColor="#7f8bff" />
                  <stop offset=".62" stopColor="#5a68ff" />
                  <stop offset=".88" stopColor="#4250ea" />
                  <stop offset="1" stopColor="#3542cf" />
                </radialGradient>
                <radialGradient id={`${id}-rim`}>
                  <stop offset=".86" stopColor="#131a70" stopOpacity="0" />
                  <stop offset=".97" stopColor="#131a70" stopOpacity=".13" />
                  <stop offset="1" stopColor="#131a70" stopOpacity=".06" />
                </radialGradient>
                <radialGradient id={`${id}-shine`} data-light cx=".6" cy=".32" r=".24" fx=".66" fy=".32" gradientUnits="objectBoundingBox">
                  <stop offset="0" stopColor="#e3e6ff" stopOpacity=".8" />
                  <stop offset=".4" stopColor="#c5cbff" stopOpacity=".36" />
                  <stop offset="1" stopColor="#c5cbff" stopOpacity="0" />
                </radialGradient>
                <radialGradient id={`${id}-shade`}>
                  <stop offset=".7" stopColor="#0d1250" stopOpacity=".17" />
                  <stop offset="1" stopColor="#0d1250" stopOpacity="0" />
                </radialGradient>
                <linearGradient id={`${id}-drop`} x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stopColor="#8b96ff" />
                  <stop offset="1" stopColor="#3542cf" />
                </linearGradient>
              </defs>

              <g fill="none" strokeLinecap="round">
                {(['lead', 'trail'] as const).map((edge) => (
                  <g key={edge}>
                    <path data-part={edge} stroke="#39c95a" strokeWidth="9" strokeOpacity=".75" />
                    <path data-part={edge} stroke="#0e1226" strokeWidth="6" />
                  </g>
                ))}
              </g>
              {Array.from({ length: DROP_COUNT }, (_, i) => (
                <ellipse key={i} data-part="drop" fill={`url(#${id}-drop)`} />
              ))}
              <path data-part="surface" fill={`url(#${id}-lime)`} />
              <g clipPath={`url(#${id}-clip)`}>
                <g fill="none" strokeWidth="1.3">
                  {FLOW_LINES.map((at, i) => (
                    <path key={at} data-part="flow" stroke={i % 2 ? '#2530a8' : '#aab3ff'} strokeOpacity={i % 2 ? 0.38 : 0.6} />
                  ))}
                </g>
                {sphere('sphere')}
                <g opacity=".9">
                  {[0, 1].map((i) => (
                    <g key={i}>{sphere('small')}</g>
                  ))}
                </g>
              </g>
            </svg>

            {(['login', 'register'] as const).map((m) => (
              <div key={m} ref={texts[m]} className={`la-welcome la-welcome-${m}`} aria-hidden={m !== mode}>
                <img src="/neqtra-logo.png" alt="" />
                <p className="la-welcome-title">
                  {WELCOME[m].title[0]}
                  <br />
                  {WELCOME[m].title[1]}
                </p>
                <p className="la-welcome-text">{WELCOME[m].text}</p>
                <hr />
              </div>
            ))}
          </div>
        </div>

        <nav className="la-legal" aria-label="Legal">
          <Link to="/privacy">Privacy</Link>
          <Link to="/terms">Terms</Link>
        </nav>
      </div>
    </div>
  );
}
