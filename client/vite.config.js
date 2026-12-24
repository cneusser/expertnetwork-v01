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
  /*
   * v1.64.0 — Die Fremdbibliotheken in ein eigenes Stück.
   *
   * React, der Router und die Icons ändern sich alle paar Monate, der
   * eigene Code bei jedem Release. Liegen sie zusammen in einer Datei,
   * wirft jeder Release den gesamten Cache der Besucher weg, auch den
   * Teil, der gleich geblieben ist. Getrennt bleibt das grosse,
   * traege Stueck liegen.
   *
   * Die Seiten selbst teilt Rollup von allein auf, seit jede per
   * `lazy()` eingebunden ist (siehe App.jsx).
   */
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/.test(id)) {
            return 'react';
          }
          return 'vendor';
        },
      },
    },
    // Die Warnschwelle greift jetzt auf einzelne Stuecke statt auf alles.
    chunkSizeWarningLimit: 300,
  },

  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3001' },
  },
});
