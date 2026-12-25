import { useEffect, useLayoutEffect, useState } from 'react';
import type { CorbelPalette } from '../components/charts/CorbelCharts';

export interface ShellPaletteTokens {
  bg: string;
  border: string;
  divider: string;
  activeBg: string;
  activeText: string;
  activeIcon: string;
  hoverBg: string;
  accentSoft: string;
  accentText: string;
  text: string;
  muted: string;
  tooltipBg: string;
  tooltipDot: string;
  bannerBg: string;
  logoFilter: string;
}

// The new name lets everyone start in Night once, whatever they had picked before the redesign.
export const CORBEL_PALETTE_STORAGE_KEY = 'neqtra_palette';

export const CORBEL_SHELL_THEMES: Record<CorbelPalette, ShellPaletteTokens> = {
  night: {
    bg: 'linear-gradient(180deg, rgba(12,16,36,0.94) 0%, rgba(8,11,26,0.94) 100%)',
    border: '#1f2747',
    divider: 'rgba(146,155,189,0.14)',
    activeBg: '#4c5bff',
    activeText: '#ffffff',
    activeIcon: '#ffffff',
    hoverBg: 'rgba(146,155,189,0.12)',
    accentSoft: '#1b2250',
    accentText: '#b4bcff',
    text: '#f1f3fc',
    muted: '#929bbd',
    tooltipBg: '#252d50',
    tooltipDot: '#39c95a',
    bannerBg: 'radial-gradient(90% 160% at 100% 0%, rgba(76,91,255,0.55) 0%, transparent 60%), linear-gradient(135deg, #141a3d 0%, #0b0f24 100%)',
    logoFilter: 'invert(1) hue-rotate(180deg) saturate(1.15)',
  },
  pastel: {
    bg: 'linear-gradient(180deg, rgba(244,248,252,0.96) 0%, rgba(241,248,245,0.96) 55%, rgba(249,243,242,0.96) 100%)',
    border: 'rgba(20,32,42,0.09)',
    divider: 'rgba(20,32,42,0.07)',
    activeBg: '#14202a',
    activeText: '#f3f7f8',
    activeIcon: '#a7e1ca',
    hoverBg: 'rgba(20,32,42,0.055)',
    accentSoft: '#d6e8f5',
    accentText: '#1d5578',
    text: '#14202a',
    muted: '#4c5a65',
    tooltipBg: '#14202a',
    tooltipDot: '#a7e1ca',
    bannerBg: 'linear-gradient(135deg, #1f4d6a 0%, #16374d 68%, #1d4a44 100%)',
    logoFilter: 'hue-rotate(32deg) saturate(0.95) brightness(1.02)',
  },
  sage: {
    bg: 'linear-gradient(180deg, rgba(241,246,241,0.97) 0%, rgba(246,245,235,0.96) 55%, rgba(235,244,239,0.97) 100%)',
    border: 'rgba(35,74,58,0.12)',
    divider: 'rgba(35,74,58,0.08)',
    activeBg: '#234a3a',
    activeText: '#f3f7f5',
    activeIcon: '#bfe0c4',
    hoverBg: 'rgba(35,74,58,0.065)',
    accentSoft: '#dcede3',
    accentText: '#245640',
    text: '#162b22',
    muted: '#445e53',
    tooltipBg: '#234a3a',
    tooltipDot: '#bfe0c4',
    bannerBg: 'linear-gradient(135deg, #234a3a 0%, #1a372b 68%, #2e5940 100%)',
    logoFilter: 'hue-rotate(-14deg) saturate(0.68) brightness(0.92)',
  },
  ocean: {
    bg: 'linear-gradient(180deg, rgba(236,244,250,0.97) 0%, rgba(235,246,247,0.96) 100%)',
    border: 'rgba(23,63,95,0.12)',
    divider: 'rgba(23,63,95,0.08)',
    activeBg: '#173f5f',
    activeText: '#f2f7fb',
    activeIcon: '#9fcbef',
    hoverBg: 'rgba(23,63,95,0.065)',
    accentSoft: '#d6e9f8',
    accentText: '#173f5f',
    text: '#122a3d',
    muted: '#455e72',
    tooltipBg: '#173f5f',
    tooltipDot: '#9fcbef',
    bannerBg: 'linear-gradient(135deg, #173f5f 0%, #102d44 68%, #18516b 100%)',
    logoFilter: 'hue-rotate(50deg) saturate(1.1) brightness(0.88)',
  },
  mono: {
    bg: 'linear-gradient(180deg, #f7f7f5 0%, #f3f3f1 100%)',
    border: 'rgba(18,18,18,0.1)',
    divider: 'rgba(18,18,18,0.075)',
    activeBg: '#121212',
    activeText: '#f6f6f4',
    activeIcon: '#e2e2de',
    hoverBg: 'rgba(18,18,18,0.06)',
    accentSoft: '#e4e4e1',
    accentText: '#121212',
    text: '#121212',
    muted: '#4f4f4c',
    tooltipBg: '#121212',
    tooltipDot: '#e2e2de',
    bannerBg: 'linear-gradient(135deg, #1c1c1b 0%, #0f0f0f 70%, #2a2a28 100%)',
    logoFilter: 'grayscale(1) contrast(1.45) brightness(0.65)',
  },
};

export function readStoredCorbelPalette(): CorbelPalette {
  try {
    const raw = localStorage.getItem(CORBEL_PALETTE_STORAGE_KEY);
    if (raw && raw in CORBEL_SHELL_THEMES) return raw as CorbelPalette;
  } catch {
    // ignore storage errors
  }
  return 'night';
}

export function setStoredCorbelPalette(next: CorbelPalette): void {
  try {
    localStorage.setItem(CORBEL_PALETTE_STORAGE_KEY, next);
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent('neqtra-palette-change', { detail: next }));
}

export function useCorbelPalette(): [CorbelPalette, (next: CorbelPalette) => void] {
  const [palette, setPaletteState] = useState<CorbelPalette>(() => readStoredCorbelPalette());

  useEffect(() => {
    const sync = (event?: Event) => {
      const detail = (event as CustomEvent<CorbelPalette> | undefined)?.detail;
      if (detail && detail in CORBEL_SHELL_THEMES) {
        setPaletteState(detail);
      } else {
        setPaletteState(readStoredCorbelPalette());
      }
    };
    window.addEventListener('neqtra-palette-change', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('neqtra-palette-change', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const update = (next: CorbelPalette) => {
    setPaletteState(next);
    setStoredCorbelPalette(next);
  };

  return [palette, update];
}

/** The website is always in Night. The dashboard and the admin area are when that palette is chosen. */
export function useNightLook(pathname: string): { night: boolean; dashboard: boolean } {
  const [palette] = useCorbelPalette();
  const dashboard = /^\/(app|admin)(\/|$)/.test(pathname);
  const night = palette === 'night' || !dashboard;
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('night', night);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', night ? '#060814' : '#ffffff');
  }, [night]);
  return { night, dashboard };
}
