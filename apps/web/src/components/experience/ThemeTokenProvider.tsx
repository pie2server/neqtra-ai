import React, { useMemo } from 'react';
import {
  DEFAULT_BRAND_TOKENS,
  HEX_COLOR_RE,
  type BrandTokensConfig,
} from '@neqtra/types';

function hexToHslTriplet(hex: string): string | null {
  if (!HEX_COLOR_RE.test(hex)) return null;
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }
  return `${Math.round(h * 360)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`;
}

export function buildSafeThemeCssVars(tokens: BrandTokensConfig | undefined): React.CSSProperties {
  const t = tokens ?? DEFAULT_BRAND_TOKENS;
  const vars: Record<string, string> = {};
  const setHsl = (cssName: string, hex: string) => {
    const hsl = hexToHslTriplet(hex);
    if (hsl) vars[cssName] = hsl;
  };
  setHsl('--background', t.colors.background);
  setHsl('--foreground', t.colors.foreground);
  setHsl('--card', t.colors.card);
  setHsl('--primary', t.colors.primary);
  setHsl('--primary-foreground', t.colors.primaryForeground);
  setHsl('--accent', t.colors.accent);
  setHsl('--accent-bright', t.colors.accentBright);
  setHsl('--sidebar-background', t.colors.sidebarBackground);
  setHsl('--border', t.colors.border);
  setHsl('--muted-foreground', t.colors.mutedForeground);
  vars['--radius'] = `${Math.min(Math.max(Number(t.radiusPx) || 8, 0), 24)}px`;
  vars['--neqtra-brand-accent'] = t.colors.accent;
  vars['--neqtra-brand-primary'] = t.colors.primary;
  vars['--neqtra-sidebar-bg'] = t.colors.sidebarBackground;
  vars['fontFamily'] = `'${t.bodyFont}', system-ui, -apple-system, sans-serif`;
  return vars as React.CSSProperties;
}

export function ThemeTokenScope({
  tokens,
  className,
  children,
}: {
  tokens?: BrandTokensConfig;
  className?: string;
  children: React.ReactNode;
}) {
  // Until a brand is set up in the admin area, the app keeps its own look
  const style = useMemo(
    () =>
      tokens && JSON.stringify(tokens) !== JSON.stringify(DEFAULT_BRAND_TOKENS)
        ? buildSafeThemeCssVars(tokens)
        : undefined,
    [tokens]
  );
  return (
    <div style={style} className={className}>
      {children}
    </div>
  );
}
