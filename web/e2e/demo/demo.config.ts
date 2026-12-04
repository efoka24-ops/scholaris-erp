import { defineConfig, devices } from '@playwright/test';

/**
 * Vidéos de démonstration du site public de TRU GROUP (DEMO-VIDEO) : une vidéo de 45 à 60 s par application et par profil,
 * tournée sur la pile réelle locale (../specs/stack.ts) avec des données fictives. Hors de la suite e2e normale.
 *
 *   cd web && npx vite build --outDir e2e/.dist
 *   cd e2e && DEMO_FFMPEG=<chemin ffmpeg> DEMO_OUT=<dossier des livrables> node_modules/.bin/playwright test -c demo/demo.config.ts [fichier]
 *   node demo/build-manifest.mjs   (manifest.json et LISEZMOI.txt)
 *
 * Voir demo-kit.ts : curseur, surbrillance, sous-titres incrustés, cartons, coupe des temps de chargement, encodage MP4.
 */
// DEMO_PORT : port du front construit ; lancer soi-même « npx vite preview » sur ce port évite qu'un tournage arrête le serveur d'un autre.
const PORT = Number(process.env.DEMO_PORT ?? 4369);

export default defineConfig({
  testDir: '.',
  testMatch: /\.demo\.ts$/,
  outputDir: '../test-results/demo',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 3_600_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    serviceWorkers: 'block',
    testIdAttribute: 'data-test',
    locale: 'fr-FR',
    timezoneId: 'Africa/Douala',
    actionTimeout: 45_000,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
  projects: [{ name: 'demo-720p', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 720 } } }],
  webServer: {
    command: `npx vite preview --outDir e2e/.dist --port ${PORT} --strictPort --host 127.0.0.1`,
    cwd: '../..',
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
