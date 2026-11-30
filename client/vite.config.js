import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The whole layout follows the text size (A / A+ / A++, src/textSize.jsx), like the browser's own zoom.
// styles.css is written in px; at build time:
// - every px length of 2px or more becomes rem (N / 16), so spacing, widths, the side menu and icons grow
//   with the text (1px hairlines stay 1px);
// - each `@media (min/max-width: Npx)` becomes a container query on #root in em (N / 16). #root's
//   font-size is the page's base size, so at A++ (130%) a 1366px screen lays out like a 1050px one and
//   grids drop to fewer columns.
// At normal size (16px base) nothing changes. Rules that style html, body, :root or #root themselves stay
// media queries (a container cannot query itself or its ancestors).
const WIDTH = /\((min|max)-width:\s*(\d+(?:\.\d+)?)px\)/gi;
const ONLY_WIDTHS = /^\s*\((?:min|max)-width:\s*[\d.]+px\)(?:\s+and\s+\((?:min|max)-width:\s*[\d.]+px\))*\s*$/i;
const OUTSIDE_APP = /^(html|body|:root|#root)(\[[^\]]*\])?$/;
const PX = /(^|[^\w.-])(\d*\.?\d+)px\b/g;

function breakpointsFollowTextSize() {
  return {
    postcssPlugin: 'breakpoints-follow-text-size',
    Declaration(decl) {
      if (!decl.value.includes('px')) return;
      decl.value = decl.value.replace(PX, (m, pre, n) => (Number(n) < 2 ? m : `${pre}${Number(n) / 16}rem`));
    },
    AtRule: {
      media(at) {
        if (!ONLY_WIDTHS.test(at.params)) return;
        let outside = false;
        at.walkRules((rule) => {
          if (rule.selectors.some((s) => OUTSIDE_APP.test(s.trim()))) outside = true;
        });
        if (outside) return;
        at.name = 'container';
        at.params = `app ${at.params.replace(WIDTH, (_, side, px) => `(${side}-width: ${Number(px) / 16}em)`)}`;
      },
    },
  };
}
breakpointsFollowTextSize.postcss = true;

export default defineConfig({
  plugins: [react()],
  css: { postcss: { plugins: [breakpointsFollowTextSize()] } },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': 'http://127.0.0.1:4100',
    },
  },
});
