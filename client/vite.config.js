import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

/*
 * v1.61.3 — Die Version kommt aus package.json, nicht aus der Hand.
 *
 * In der Fußzeile stand v1.37.0, während die Anwendung bei v1.61 war:
 * vierundzwanzig Releases Rückstand. Die Zahl lag in einer eigenen
 * Datei, die bei jedem Release mitgepflegt werden wollte, und genau das
 * passiert auf Dauer nicht. Eine Angabe, die an zwei Stellen gepflegt
 * werden muss, ist an einer davon falsch.
 *
 * Jetzt liest der Bauvorgang sie aus package.json, die ohnehin beim
 * Release angehoben wird. Vergessen lässt sie sich damit nicht mehr.
 */
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(`v${pkg.version}`),
  },
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3001' },
  },
});
