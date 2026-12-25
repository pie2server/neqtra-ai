import plugin from 'tailwindcss/plugin';
import palette from 'tailwindcss/colors';

const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

/** Colours by their job. The first value is the light look, the second the Night look. */
const TOKENS = {
  page: ['#F8F9FB', '#060814'],
  surface: ['#FFFFFF', '#0E1226'],
  well: ['#F8F9FB', '#0A0E1F'],
  well2: ['#F3F4F6', '#181E3A'],
  well3: ['#E5E7EB', '#252D50'],
  ink: ['#111827', '#F1F3FC'],
  ink2: ['#4B5563', '#BCC3DE'],
  ink3: ['#6B7280', '#929BBD'],
  ink4: ['#9CA3AF', '#7F88AD'],
  line: ['#E5E7EB', '#1F2747'],
  line2: ['#D1D5DB', '#333D68'],
  strong: ['#111827', '#4C5BFF'],
  strong2: ['#1F2937', '#6270FF'],
};

/** In Night, tints get dark and coloured text gets light. Solid colours (300 to 500) stay as they are. */
const HUES = {
  slate: palette.slate,
  gray: palette.gray,
  zinc: palette.zinc,
  emerald: palette.emerald,
  amber: palette.amber,
  orange: palette.orange,
  red: palette.red,
  rose: palette.rose,
  blue: palette.blue,
  sky: palette.sky,
  violet: palette.violet,
  purple: palette.purple,
  teal: palette.teal,
  leaf: { 50: '#EFFAF1', 200: '#C8EED0', 400: '#5FDD7D', 300: '#9BEDB0', 500: '#39C95A', 600: '#2EB34D', 700: '#17823E' },
};
const TINT = { 50: 0.1, 100: 0.17, 200: 0.3 };
const TEXT = { 600: 400, 700: 300, 800: 200, 900: 200, 950: 100 };
const light = {};
const night = {};
for (const [name, [day, dark]] of Object.entries(TOKENS)) {
  light[`--${name}`] = channels(day).join(' ');
  night[`--${name}`] = channels(dark).join(' ');
}
const tints = {};
const texts = {};
for (const [hue, shades] of Object.entries(HUES)) {
  tints[hue] = {};
  texts[hue] = {};
  for (const [shade, mix] of Object.entries(TINT)) {
    if (!shades[shade]) continue;
    const base = channels('#0E1226');
    light[`--${hue}-${shade}`] = channels(shades[shade]).join(' ');
    night[`--${hue}-${shade}`] = channels(shades[500]).map((c, i) => Math.round(base[i] + (c - base[i]) * mix)).join(' ');
    tints[hue][shade] = token(`${hue}-${shade}`);
  }
  for (const [shade, brighter] of Object.entries(TEXT)) {
    if (!shades[shade]) continue;
    light[`--${hue}-${shade}`] = channels(shades[shade]).join(' ');
    night[`--${hue}-${shade}`] = channels(shades[brighter] ?? shades[300]).join(' ');
    texts[hue][shade] = token(`${hue}-${shade}`);
  }
}

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Geist', 'system-ui', '-apple-system', 'sans-serif'],
        marketing: ['"Funnel Display"', 'Geist', 'system-ui', 'sans-serif'],
        display: ['"Funnel Display"', 'Geist', 'system-ui', 'sans-serif'],
        serif: ['Newsreader', 'Georgia', 'serif'],
        editorial: ['Gloock', 'Newsreader', 'Georgia', 'serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        ...Object.fromEntries(Object.keys(TOKENS).map((name) => [name, token(name)])),
        leaf: HUES.leaf,
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        card: 'hsl(var(--card))',
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))',
        },
        secondary: 'hsl(var(--secondary))',
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          bright: 'hsl(var(--accent-bright))',
        },
        destructive: 'hsl(var(--destructive))',
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        sidebar: {
          DEFAULT: 'hsl(var(--sidebar-background))',
          border: 'hsl(var(--sidebar-border))',
          accent: 'hsl(var(--sidebar-accent))',
        },
      },
      backgroundColor: tints,
      gradientColorStops: tints,
      borderColor: tints,
      divideColor: tints,
      textColor: texts,
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },
      boxShadow: {
        card: '0 1px 2px rgba(17, 24, 39, 0.04), 0 1px 1px rgba(17, 24, 39, 0.02)',
        elevated: '0 10px 25px -5px rgba(17, 24, 39, 0.08), 0 4px 10px -6px rgba(17, 24, 39, 0.04)',
        glow: '0 0 30px rgba(0, 0, 0, 0.08)',
      },
      keyframes: {
        'nav-pop': {
          '0%': { transform: 'scale(1)' },
          '50%': { transform: 'scale(1.12) translateY(-1px)' },
          '100%': { transform: 'scale(1)' },
        },
        'fade-in': {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        'scale-in': {
          from: { opacity: '0', transform: 'scale(0.97)' },
          to: { opacity: '1', transform: 'scale(1)' },
        },
        'slide-in-right': {
          from: { transform: 'translateX(100%)' },
          to: { transform: 'translateX(0)' },
        },
      },
      animation: {
        'nav-pop': 'nav-pop 220ms ease-out',
        'fade-in': 'fade-in 150ms ease-out',
        'scale-in': 'scale-in 160ms ease-out',
        'slide-in-right': 'slide-in-right 200ms cubic-bezier(0.16, 1, 0.3, 1)',
      },
    },
  },
  plugins: [plugin(({ addBase }) => addBase({ ':root': light, 'html.night': { ...night, colorScheme: 'dark' } }))],
};
