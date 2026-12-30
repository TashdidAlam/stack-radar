import { defineConfig, type Plugin } from 'vite'

/** The public link (docs/spec.md, rule 71): static files on GitHub Pages. */
const publicPage = process.env.VITE_PUBLIC === '1'

// GitHub Pages sends none of the headers of nginx.conf, so the rules stand in the page itself.
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'"
const rules: Plugin = {
  name: 'public-page-rules',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' },
    { tag: 'meta', attrs: { name: 'referrer', content: 'no-referrer' }, injectTo: 'head' },
  ],
}

export default defineConfig({
  // Relative addresses, so that the files work under /stack-radar/.
  base: publicPage ? './' : '/',
  plugins: publicPage ? [rules] : [],
  // Browsers that know light-dark(), so the colours of the design are built as written.
  build: { cssTarget: ['chrome123', 'edge123', 'firefox120', 'safari17.5'] },
})
