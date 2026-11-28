/** @type {import('tailwindcss').Config} */

// Semantic tokens and palette scales resolve to CSS variables so one class works in both themes.
// Tokens: src/index.css. Palette: src/styles/palette.css.
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`;
const scale = (family) =>
  Object.fromEntries(
    ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'].map((s) => [s, v(`c-${family}-${s}`)])
  );

export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        studio: {
          bg: v('bg'),
          panel: v('panel'),
          card: v('card'),
          border: v('border'),
          'border-subtle': v('border-subtle'),
          text: v('text'),
          muted: v('muted'),
          strong: v('strong'),
          accent: v('accent'),
          'accent-hover': v('accent-hover'),
          'accent-fg': v('accent-fg'),
          'accent-light': v('accent-fg'),
          'accent-muted': 'rgb(var(--accent) / 0.14)',
          citation: v('accent'),
        },
        amber: scale('amber'),
        emerald: scale('emerald'),
        red: scale('red'),
        rose: scale('rose'),
        blue: scale('blue'),
        purple: scale('purple'),
        slate: scale('slate'),
        gray: scale('gray'),
      },
      fontSize: {
        '2xs': ['10px', '14px'],
      },
      boxShadow: {
        pop: '0 8px 30px rgb(0 0 0 / 0.18), 0 1px 3px rgb(0 0 0 / 0.12)',
      },
    },
  },
  plugins: [],
};
