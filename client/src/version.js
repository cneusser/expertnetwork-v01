/**
 * Die Version der Anwendung, wie sie in der Fußzeile steht.
 *
 * v1.61.3: Nicht mehr von Hand gepflegt. `__APP_VERSION__` setzt der
 * Bauvorgang aus client/package.json (siehe vite.config.js). Hier stand
 * zuvor eine Konstante, die bei v1.37.0 stehengeblieben war, während die
 * Anwendung bei v1.61 lief — eine Angabe, die an zwei Stellen gepflegt
 * werden muss, ist an einer davon falsch.
 *
 * Der Rückfall greift nur, wenn jemand eine Datei dieses Projekts außerhalb
 * von Vite lädt, etwa in einem Test ohne Bauvorgang. Im Browser steht dort
 * immer die echte Zahl.
 */
export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'v0.0.0';
