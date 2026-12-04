import { test, type Browser, type BrowserContext, type Frame, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, Stack } from '../specs/stack';

/**
 * Boîte à outils des vidéos de démonstration (DEMO-VIDEO) : enregistrement Playwright en 1280×720, curseur animé, surbrillance
 * de l'élément touché, sous-titres incrustés (et fichier .vtt identique), cartons d'ouverture et de fin aux couleurs SCHOLARIS,
 * coupe des temps de chargement (« hors antenne »), encodage MP4 H.264 sans audio, image d'aperçu et planche de contrôle.
 *
 * Variables d'environnement :
 *   DEMO_FFMPEG, DEMO_FFPROBE  chemins des exécutables (ffmpeg-static, ffprobe-static installés hors du dépôt) ;
 *   DEMO_OUT                   dossier des livrables (<application>/<profil>.mp4|.jpg|.vtt) ;
 *   DEMO_WORK                  dossier de travail (vidéos brutes, métadonnées, planches de contrôle).
 */
const here = dirname(fileURLToPath(import.meta.url));
export const OUT = process.env.DEMO_OUT ?? join(here, '..', 'test-results', 'demo-out');
export const WORK = process.env.DEMO_WORK ?? join(tmpdir(), 'scholaris-demos-work');
const FFMPEG = process.env.DEMO_FFMPEG ?? 'ffmpeg';
const FFPROBE = process.env.DEMO_FFPROBE ?? 'ffprobe';
const PHP = process.env.E2E_PHP ?? 'php';
const ROOT = join(here, '..', '..', '..');

export const CONTACT = 'Démo gratuite : TRU GROUP · tru.partners@trugroup.cm · (+237) 678 75 89 76';

export interface DemoSpec {
  app: string;
  appLabel: string;
  profil: string;
  profilLabel: string;
  titre: string;
  description: string;
  ordre: number;
  /** Profil vu au téléphone : l'application tourne dans un cadre de 390×844 centré dans l'image 1280×720. */
  phone?: boolean;
}

export type StorageState = Awaited<ReturnType<BrowserContext['storageState']>>;

// ---------------------------------------------------------------------------------------------------------------------------
// Données : noms crédibles (fictifs) à la place des noms techniques des semis
// ---------------------------------------------------------------------------------------------------------------------------

/** Remplace des chaînes dans toute la base jetable de la pile (voir rename.php). */
export function rename(stack: Stack, pairs: Array<[string, string]>): void {
  const file = join(WORK, `rename-${process.pid}-${Date.now()}.json`);
  mkdirSync(WORK, { recursive: true });
  writeFileSync(file, JSON.stringify(pairs));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const env = (stack as any).env as NodeJS.ProcessEnv;
  execFileSync(PHP, [join(here, 'rename.php'), file], { cwd: ROOT, env, encoding: 'utf8' });
  rmSync(file, { force: true });
}

// ---------------------------------------------------------------------------------------------------------------------------
// Pile préparée : instantané de la base (chaque vidéo repart du même état) et pile gardée entre deux tournages
// ---------------------------------------------------------------------------------------------------------------------------

export interface Prepared<C> {
  stack: Stack;
  ctx: C;
  states: Record<string, StorageState>;
  /** Vrai si la pile appartient à un autre processus (DEMO_HOLD) : ne pas l'arrêter. */
  attached: boolean;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const priv = (stack: Stack): any => stack as any;

/** Instantané de la base de la pile (journal WAL reversé dans le fichier). */
export function snapshot(stack: Stack, name = 'ready'): void {
  stack.tool('sql', 'PRAGMA wal_checkpoint(TRUNCATE)');
  copyFileSync(join(stack.dir, 'scholaris.sqlite'), join(stack.dir, `snapshot-${name}.sqlite`));
}

/** Remet la base dans l'état de l'instantané (entre deux vidéos, quand aucune requête n'est en cours). */
export function restore(stack: Stack, name = 'ready'): void {
  const db = join(stack.dir, 'scholaris.sqlite');
  try {
    stack.tool('sql', 'PRAGMA wal_checkpoint(TRUNCATE)');
  } catch {
    // Base occupée un instant : la copie ci-dessous suffit.
  }
  for (let i = 0; ; i++) {
    try {
      for (const ext of ['-wal', '-shm']) rmSync(db + ext, { force: true });
      copyFileSync(join(stack.dir, `snapshot-${name}.sqlite`), db);
      return;
    } catch (e) {
      if (i > 20) throw e;
      execFileSync(PHP, ['-r', 'usleep(300000);']);
    }
  }
}

/**
 * Pile prête pour une application : reprise d'une pile gardée par un autre processus (DEMO_HOLD, voir `hold`) si elle répond,
 * sinon préparation complète (`setup`) puis instantané.
 */
export async function prepare<C>(app: string, setup: () => Promise<{ stack: Stack; ctx: C; states: Record<string, StorageState> }>): Promise<Prepared<C>> {
  const file = join(WORK, `keep-${app}.json`);
  if (process.env.DEMO_HOLD !== app && existsSync(file)) {
    const kept = JSON.parse(readFileSync(file, 'utf8')) as { workers: string[]; dir: string; env: NodeJS.ProcessEnv; ctx: C; states: Record<string, StorageState> };
    const alive = await fetch(kept.workers[0] + '/api/v1/health').then((r) => r.status < 500, () => false);
    if (alive) return { stack: new Stack(kept.workers, kept.dir, kept.env, []), ctx: kept.ctx, states: kept.states, attached: true };
  }
  const made = await setup();
  snapshot(made.stack, 'base');
  return { ...made, attached: false };
}

/** Garde la pile ouverte pour les tournages suivants jusqu'à l'apparition de keep-<app>.stop (au plus 6 h). */
export async function hold<C>(app: string, p: Prepared<C>): Promise<void> {
  const file = join(WORK, `keep-${app}.json`);
  const stop = join(WORK, `keep-${app}.stop`);
  rmSync(stop, { force: true });
  writeFileSync(file, JSON.stringify({ workers: priv(p.stack).workers, dir: p.stack.dir, env: priv(p.stack).env, ctx: p.ctx, states: p.states }));
  console.log(`PILE GARDÉE ${app} : ${file}`);
  const end = Date.now() + 6 * 3_600_000;
  while (Date.now() < end && !existsSync(stop)) await new Promise((r) => setTimeout(r, 2000));
  rmSync(file, { force: true });
  rmSync(stop, { force: true });
}

/**
 * Déclare la préparation d'une application (beforeAll), l'instantané remis avant chaque vidéo, l'arrêt de la pile et le test
 * « garder la pile » (DEMO_HOLD=<app>). Renvoie un accès à la pile préparée et à l'adresse du front.
 */
export function suite<C>(app: string, setup: (browser: Browser, base: string) => Promise<{ stack: Stack; ctx: C; states: Record<string, StorageState> }>): { p: () => Prepared<C>; base: () => string } {
  let prepared: Prepared<C> | null = null;
  let base = '';
  test.beforeAll(async ({ browser }, info) => {
    test.setTimeout(3_600_000);
    base = String(info.project.use.baseURL);
    try {
      prepared = await prepare<C>(app, () => setup(browser, base));
    } catch (e) {
      // Captures des pages de préparation ouvertes au moment de l'échec (diagnostic).
      mkdirSync(join(WORK, 'fail'), { recursive: true });
      let i = 0;
      for (const c of browser.contexts()) for (const pg of c.pages()) await pg.screenshot({ path: join(WORK, 'fail', `setup-${app}-${++i}.png`), fullPage: true }).catch(() => undefined);
      throw e;
    }
  });
  test.beforeEach(() => {
    if (prepared && process.env.DEMO_HOLD !== app) restore(prepared.stack, 'base');
  });
  test.afterAll(async () => {
    if (prepared && !prepared.attached) await prepared.stack.stop();
  });
  test('garder la pile', async () => {
    test.skip(process.env.DEMO_HOLD !== app, 'seulement avec DEMO_HOLD');
    test.setTimeout(7 * 3_600_000);
    await hold(app, prepared!);
  });
  return { p: () => prepared!, base: () => base };
}

/** Tournage d'un profil (ignoré pendant que la pile est gardée par DEMO_HOLD). */
export function film(app: string, title: string, fn: (browser: Browser) => Promise<void>): void {
  test(title, async ({ browser }) => {
    test.skip(process.env.DEMO_HOLD === app, 'pile gardée');
    test.setTimeout(900_000);
    await fn(browser);
  });
}

/**
 * Rôle « Super administrateur » choisi dans le sélecteur Rôle : depuis ROLE-DEFAUT, l'administrateur du client ouvre
 * l'établissement avec le rôle de direction de l'application, qui n'ouvre pas les écrans d'administration.
 */
export async function superAdmin(page: Page): Promise<void> {
  const role = page.getByRole('combobox', { name: 'Rôle' });
  if (!(await role.count())) return;
  const option = role.locator('option', { hasText: 'Super administrateur' });
  if (!(await option.count())) return;
  await role.selectOption((await option.first().getAttribute('value')) ?? 'super_admin');
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.waitForTimeout(800);
}

/** Semis propre aux démonstrations (demo-seed.php) : contexte JSON (identifiants fictifs, ressources). */
export function demoSeed<T>(stack: Stack, scenario: string): T {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const env = (stack as any).env as NodeJS.ProcessEnv;
  const out = execFileSync(PHP, ['-d', 'memory_limit=1G', join(here, 'demo-seed.php'), scenario], { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 1_200_000 });
  return JSON.parse(out.trim().split('\n').pop()!) as T;
}

/** Page de préparation (non filmée), connectée par l'écran réel : sert à semer à l'écran ce que l'API ne fait pas simplement. */
export async function workPage(browser: Browser, stack: Stack, baseURL: string, login: string, password: string): Promise<Page> {
  const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 }, locale: 'fr-FR', timezoneId: 'Africa/Douala', serviceWorkers: 'block' });
  await stack.attach(context);
  const page = await context.newPage();
  await uiLogin(page, login, password);
  return page;
}

async function uiLogin(page: Page, login: string, password: string): Promise<void> {
  const field = page.getByLabel(/^(E-mail ou téléphone|Numéro de téléphone ou e-mail)$/);
  for (let attempt = 0; ; attempt++) {
    await page.goto('/connexion').catch(() => undefined);
    if (await field.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true, () => false)) break;
    if (attempt >= 3) throw new Error('écran de connexion indisponible');
  }
  // La pile locale chargée peut refuser un appel (« réseau indisponible ») : la personne se reconnecte, trois essais au plus.
  for (let attempt = 0; ; attempt++) {
    await field.fill(login);
    await page.getByLabel('Mot de passe', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Se connecter' }).click();
    if (await expect(page).not.toHaveURL(/\/connexion/, { timeout: 30_000 }).then(() => true, () => false)) break;
    if (attempt >= 2) await expect(page).not.toHaveURL(/\/connexion/);
    await page.goto('/connexion').catch(() => undefined);
    await field.waitFor({ state: 'visible', timeout: 15_000 }).catch(() => undefined);
  }
  await page.waitForLoadState('networkidle').catch(() => undefined);
}

/** Connexion par l'écran réel dans un contexte non filmé ; renvoie l'état (cookie de session) pour le contexte filmé. */
export async function loginState(browser: Browser, stack: Stack, baseURL: string, login: string, password: string, after?: (page: Page) => Promise<void>): Promise<StorageState> {
  const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 720 }, locale: 'fr-FR', timezoneId: 'Africa/Douala', serviceWorkers: 'block' });
  await stack.attach(context);
  const page = await context.newPage();
  await uiLogin(page, login, password);
  if (after) await after(page);
  const state = await context.storageState();
  await context.close();
  return state;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Calque injecté dans la page filmée (curseur, surbrillance, sous-titre, cartons)
// ---------------------------------------------------------------------------------------------------------------------------

const OVERLAY_CSS = `      #demo-ov, #demo-ov * { pointer-events: none !important; box-sizing: border-box; }
      #demo-ov { position: fixed; inset: 0; z-index: 2147483600; font-family: 'Archivo', Helvetica, Arial, sans-serif; }
      #demo-cursor { position: absolute; left: 0; top: 0; width: 26px; height: 26px; transform: translate(640px, 400px);
        transition: transform .7s cubic-bezier(.45,.05,.25,1); z-index: 5; }
      #demo-cursor svg { filter: drop-shadow(0 2px 3px rgba(0,0,0,.45)); }
      #demo-cursor.touch svg { display: none; }
      #demo-cursor.touch::before { content: ''; position: absolute; left: -16px; top: -16px; width: 32px; height: 32px; border-radius: 50%;
        background: rgba(242,107,29,.35); border: 2px solid rgba(242,107,29,.95); }
      #demo-pulse { position: absolute; width: 18px; height: 18px; border-radius: 50%; border: 3px solid #F26B1D; opacity: 0; z-index: 4; }
      #demo-pulse.go { animation: demo-pulse .55s ease-out; }
      @keyframes demo-pulse { from { opacity: 1; transform: scale(.6); } to { opacity: 0; transform: scale(3.2); } }
      #demo-ring { position: absolute; border: 3px solid #F26B1D; border-radius: 4px; box-shadow: 0 0 0 5px rgba(242,107,29,.22);
        opacity: 0; transition: opacity .25s, left .35s, top .35s, width .35s, height .35s; z-index: 3; }
      #demo-cap { position: absolute; left: 50%; bottom: 22px; transform: translateX(-50%); max-width: 1040px; width: max-content;
        background: rgba(0,0,0,.88); color: #fff; font-size: 25px; font-weight: 600; line-height: 1.3; padding: 13px 26px 14px 22px;
        border-left: 7px solid #F26B1D; opacity: 0; transition: opacity .3s; text-align: left; z-index: 2; }
      #demo-cap.on { opacity: 1; }
      #demo-card { position: absolute; inset: 0; background: #000; color: #fff; display: flex; flex-direction: column; justify-content: center;
        padding: 0 120px; opacity: 0; transition: opacity .35s; z-index: 10; }
      #demo-card.on { opacity: 1; }
      #demo-card.instant { transition: none; }
      #demo-card .brand { display: flex; align-items: center; gap: 18px; font-size: 30px; font-weight: 800; letter-spacing: .14em; }
      #demo-card .logo { width: 54px; height: 54px; background: #F26B1D; color: #000; display: grid; place-items: center; font-size: 32px; letter-spacing: 0; }
      #demo-card .app { margin-top: 46px; font-size: 64px; font-weight: 800; line-height: 1.05; }
      #demo-card .who { margin-top: 14px; font-size: 40px; font-weight: 600; color: #F26B1D; }
      #demo-card .sub { margin-top: 26px; font-size: 24px; color: #bdbdbd; max-width: 980px; }
      #demo-card .bar { width: 120px; height: 8px; background: #F26B1D; margin-top: 40px; }
      #demo-card .free { font-size: 34px; font-weight: 700; color: #F26B1D; margin-top: 40px; }
      #demo-card .tru { font-size: 76px; font-weight: 800; margin-top: 10px; letter-spacing: .02em; }
      #demo-card .line { font-size: 34px; margin-top: 18px; color: #fff; }
      #demo-card .foot { position: absolute; left: 120px; bottom: 44px; font-size: 18px; color: #8a8a8a; }
`;

const OVERLAY = String.raw`
(() => {
  if (window.top !== window) return;
  const install = () => {
    if (document.getElementById('demo-ov')) return;
    const css = document.createElement('style');
    css.textContent = ${JSON.stringify(OVERLAY_CSS)};
    const root = document.createElement('div');
    root.id = 'demo-ov';
    root.innerHTML = '<div id="demo-card"></div><div id="demo-cap"></div><div id="demo-ring"></div><div id="demo-pulse"></div>' +
      '<div id="demo-cursor"><svg width="26" height="26" viewBox="0 0 26 26"><path d="M3 2 L3 21 L8.2 16.2 L11.6 24 L15 22.5 L11.7 14.9 L18.6 14.9 Z" fill="#fff" stroke="#000" stroke-width="1.6" stroke-linejoin="round"/></svg></div>';
    (document.head || document.documentElement).appendChild(css);
    document.documentElement.appendChild(root);
  };
  const $ = (id) => { install(); return document.getElementById(id); };
  window.__demo = {
    install,
    caption(text) {
      const side = document.getElementById('demo-side-cap');
      if (side) { side.classList.remove('on'); setTimeout(() => { side.textContent = text || ''; if (text) side.classList.add('on'); }, text ? 180 : 0); return; }
      const cap = $('demo-cap');
      if (!text) { cap.classList.remove('on'); return; }
      cap.textContent = text; cap.classList.add('on');
    },
    cursor(x, y, touch) { const c = $('demo-cursor'); c.classList.toggle('touch', !!touch); c.style.transform = 'translate(' + x + 'px,' + y + 'px)'; },
    pulse(x, y) { const p = $('demo-pulse'); p.style.left = (x - 9) + 'px'; p.style.top = (y - 9) + 'px'; p.classList.remove('go'); void p.offsetWidth; p.classList.add('go'); },
    ring(r) { const g = $('demo-ring'); if (!r) { g.style.opacity = '0'; return; }
      g.style.left = (r.x - 6) + 'px'; g.style.top = (r.y - 6) + 'px'; g.style.width = (r.width + 12) + 'px'; g.style.height = (r.height + 12) + 'px'; g.style.opacity = '1'; },
    card(html, instant) { const c = $('demo-card'); c.classList.toggle('instant', !!instant); if (html) { c.innerHTML = html; c.classList.add('on'); } else c.classList.remove('on'); },
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install); else install();
})();
`;

/** Page hôte du format téléphone : titre et sous-titre à gauche, téléphone (390×844 à l'échelle 0,8) à droite. */
function phoneHost(spec: DemoSpec, src: string): string {
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>SCHOLARIS</title>
<link href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;600;700;800&display=swap" rel="stylesheet">
<style>
  html, body { margin: 0; height: 100%; background: #f4f4f1; font-family: 'Archivo', Helvetica, Arial, sans-serif; overflow: hidden; }
  #demo-phone-layout { position: absolute; inset: 0; display: flex; align-items: center; }
  .side { width: 660px; padding: 0 40px 0 90px; }
  .brand { display: flex; align-items: center; gap: 14px; font-weight: 800; letter-spacing: .14em; font-size: 22px; }
  .logo { width: 40px; height: 40px; background: #F26B1D; display: grid; place-items: center; font-size: 24px; letter-spacing: 0; }
  .ttl { font-size: 46px; font-weight: 800; margin-top: 30px; line-height: 1.05; }
  .who { font-size: 30px; font-weight: 600; color: #b34700; margin-top: 8px; }
  #demo-side-cap { margin-top: 44px; min-height: 150px; font-size: 32px; font-weight: 600; line-height: 1.3; border-left: 8px solid #F26B1D;
    padding: 6px 0 6px 24px; opacity: 0; transition: opacity .25s; }
  #demo-side-cap.on { opacity: 1; }
  .phone { margin-left: 70px; width: 336px; height: 699px; background: #000; border-radius: 34px; padding: 12px; box-shadow: 0 18px 40px rgba(0,0,0,.25); }
  .screen { width: 312px; height: 675px; overflow: hidden; border-radius: 22px; background: #fff; }
  iframe { width: 390px; height: 844px; border: 0; transform: scale(.8); transform-origin: 0 0; background: #fff; }
</style></head><body><div id="demo-phone-layout">
  <div class="side"><div class="brand"><span class="logo">S</span>SCHOLARIS</div>
    <div class="ttl">${spec.appLabel}</div><div class="who">${spec.profilLabel}</div><div id="demo-side-cap"></div></div>
  <div class="phone"><div class="screen"><iframe name="app" src="${src}"></iframe></div></div>
</div></body></html>`;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Tournage
// ---------------------------------------------------------------------------------------------------------------------------

type Target = Locator;

export class Demo {
  private t0 = 0;
  private intervals: Array<[number, number]> = [];
  private airStart: number | null = null;
  private cues: Array<{ start: number; end: number; text: string }> = [];
  private caption = '';
  private cueStart = 0;
  private minCue = 3000;
  private posterAt: number | null = null;
  private inflight = 0;
  private lastNet = Date.now();
  private cursor = { x: 640, y: 420 };
  context!: BrowserContext;
  page!: Page;
  /** Cadre de l'application : la page elle-même (ordinateur) ou l'iframe du téléphone. */
  app!: Frame;

  private constructor(readonly spec: DemoSpec) {}

  static async start(browser: Browser, stack: Stack, baseURL: string, spec: DemoSpec, state: StorageState, startPath: string): Promise<Demo> {
    const d = new Demo(spec);
    const raw = join(WORK, 'raw');
    mkdirSync(raw, { recursive: true });
    d.t0 = Date.now();
    d.context = await browser.newContext({
      baseURL, viewport: { width: 1280, height: 720 }, recordVideo: { dir: raw, size: { width: 1280, height: 720 } }, storageState: state,
      locale: 'fr-FR', timezoneId: 'Africa/Douala', serviceWorkers: 'block', deviceScaleFactor: 1, hasTouch: !!spec.phone,
    });
    await stack.attach(d.context);
    await d.context.addInitScript(OVERLAY);
    d.page = await d.context.newPage();
    d.page.on('request', (r) => { if (r.url().includes('/api/v1/')) { d.inflight++; d.lastNet = Date.now(); } });
    const done = (r: { url(): string }) => { if (r.url().includes('/api/v1/')) { d.inflight = Math.max(0, d.inflight - 1); d.lastNet = Date.now(); } };
    d.page.on('requestfinished', done);
    d.page.on('requestfailed', done);
    if (spec.phone) {
      await d.page.route('**/__demo/telephone.html', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: phoneHost(spec, startPath) }));
      await d.page.goto('/__demo/telephone.html');
      await expect.poll(() => !!d.page.frame({ name: 'app' })?.url().includes(startPath.split('?')[0]!)).toBe(true);
      d.app = d.page.frame({ name: 'app' })!;
    } else {
      d.app = d.page.mainFrame();
      await d.load(startPath);
    }
    await d.settle();
    await d.sync();
    return d;
  }

  private syncAt = -1;

  /**
   * Repère de synchronisation : un aplat vert pur pendant 0,8 s, hors antenne. L'encodage cherche sa première image dans la
   * vidéo brute pour caler l'horloge du tournage sur celle de la vidéo (la vidéo démarre un peu après le contexte).
   */
  private async sync(): Promise<void> {
    await this.restore();
    await this.page.evaluate(() => {
      const el = document.createElement('div');
      el.id = 'demo-sync';
      el.style.cssText = 'position:fixed;inset:0;background:#00ff00;z-index:2147483647';
      document.documentElement.appendChild(el);
    });
    await this.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    this.syncAt = this.now();
    await this.page.waitForTimeout(800);
    await this.page.evaluate(() => document.getElementById('demo-sync')?.remove());
    await this.page.waitForTimeout(300);
  }

  /** Temps (s) de la première image verte de la vidéo brute, ou null. */
  private findSync(webm: string): number | null {
    let out = '';
    try {
      out = execFileSync(FFMPEG, ['-v', 'error', '-t', '60', '-i', webm, '-vf', 'crop=16:16:632:352,signalstats,metadata=print:file=-', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    } catch (e) {
      out = String((e as { stdout?: string }).stdout ?? '');
    }
    let t: number | null = null;
    let u = 999;
    let v = 999;
    for (const line of out.split(/\r?\n/)) {
      const f = /pts_time:([\d.]+)/.exec(line);
      if (f) {
        if (t !== null && u < 80 && v < 80) return t;
        t = Number(f[1]);
        u = v = 999;
        continue;
      }
      const m = /lavfi\.signalstats\.(UAVG|VAVG)=([\d.]+)/.exec(line);
      if (m) {
        if (m[1] === 'UAVG') u = Number(m[2]);
        else v = Number(m[2]);
      }
    }
    return t !== null && u < 80 && v < 80 ? t : null;
  }

  private now(): number {
    return Date.now() - this.t0;
  }

  /** Temps « à l'antenne » écoulé (ms) : somme des segments conservés. */
  air(): number {
    let t = this.intervals.reduce((s, [a, b]) => s + (b - a), 0);
    if (this.airStart !== null) t += this.now() - this.airStart;
    return t;
  }

  private onAir(): void {
    if (this.airStart === null) this.airStart = this.now();
  }

  private offAirNow(): void {
    if (this.airStart !== null) {
      this.intervals.push([this.airStart, this.now()]);
      this.airStart = null;
    }
  }

  async wait(ms: number): Promise<void> {
    await this.page.waitForTimeout(ms);
  }

  /** Réseau calme (aucun appel /api/v1 en cours depuis 600 ms) et aucun indicateur de chargement visible. */
  async settle(timeout = 40_000): Promise<void> {
    const end = Date.now() + timeout;
    await this.app.waitForLoadState('domcontentloaded').catch(() => undefined);
    while (Date.now() < end) {
      if (this.inflight === 0 && Date.now() - this.lastNet > 600) {
        const busy = await this.app.locator('[aria-busy="true"]:visible, .spinner:visible').count().catch(() => 0);
        const loading = await this.app.getByText(/^Chargement( en cours)?…?$/).filter({ visible: true }).count().catch(() => 0);
        if (busy === 0 && loading === 0) break;
      }
      await this.page.waitForTimeout(150);
    }
    await this.page.waitForTimeout(250);
  }

  /** Coupe : ce qui se passe pendant `fn` (chargements, navigation) n'apparaît pas dans la vidéo. */
  async offAir(fn: () => Promise<void>): Promise<void> {
    // Le sous-titre en cours reste d'abord affiché sa durée minimale sur l'écran qu'il commente.
    if (this.caption && this.airStart !== null) {
      const shown = this.air() - this.cueStart;
      if (shown < this.minCue) await this.page.waitForTimeout(this.minCue - shown);
    }
    this.offAirNow();
    await fn();
    await this.restore();
    await this.page.waitForTimeout(350);
    this.onAir();
  }

  /** Réapplique le calque après un chargement complet de la page filmée (sous-titre courant, curseur). */
  private async restore(): Promise<void> {
    await this.page.evaluate(([text, x, y, touch]) => {
      const w = window as unknown as { __demo?: { install(): void; caption(t: string): void; cursor(x: number, y: number, t: boolean): void; ring(r: null): void } };
      w.__demo?.install();
      w.__demo?.caption(String(text));
      w.__demo?.cursor(Number(x), Number(y), Boolean(touch));
      w.__demo?.ring(null);
    }, [this.caption, this.cursor.x, this.cursor.y, !!this.spec.phone] as const).catch(() => undefined);
  }

  /**
   * Ouvre un écran et attend qu'il soit prêt ; si la pile locale, chargée, répond « réseau indisponible » ou une erreur interne,
   * l'écran est rechargé (trois essais), comme le ferait la personne.
   */
  private async load(path: string, ready?: Locator): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      await this.app.goto(path);
      const ok = ready ? await ready.waitFor({ state: 'visible', timeout: 45_000 }).then(() => true, () => false) : true;
      await this.settle();
      const broken = await this.app.getByText(/Le réseau est indisponible|Une erreur interne est survenue/).count().catch(() => 0);
      if (ok && broken === 0) return;
      if (attempt >= 3) throw new Error('écran indisponible : ' + path);
      await this.page.waitForTimeout(2000);
    }
  }

  /** Va à un écran hors antenne (coupe franche) et attend qu'il soit chargé. */
  async go(path: string, ready?: Locator): Promise<void> {
    await this.offAir(() => this.load(path, ready));
  }

  /** Change de personne connectée (cookie de session d'un autre profil), hors antenne, puis ouvre `path`. */
  async as(state: StorageState, path: string, ready?: Locator): Promise<void> {
    await this.offAir(async () => {
      await this.context.clearCookies();
      await this.context.addCookies(state.cookies);
      await this.load(path, ready);
    });
  }

  private card(html: string | null, instant = false): Promise<void> {
    return this.page.evaluate(([h, i]) => (window as unknown as { __demo: { card(h: string | null, i: boolean): void } }).__demo.card(h as string | null, i as boolean), [html, instant] as const);
  }

  /** Carton d'ouverture (environ 2,8 s) : « SCHOLARIS · Application · Profil ». */
  async intro(): Promise<void> {
    await this.restore();
    const s = this.spec;
    await this.card(`<div class="brand"><span class="logo">S</span>SCHOLARIS</div><div class="app">${s.appLabel}</div><div class="who">${s.profilLabel}</div><div class="sub">${s.titre}</div><div class="bar"></div>`, true);
    await this.page.waitForTimeout(500);
    this.onAir();
    await this.page.waitForTimeout(2400);
    await this.card(null);
    await this.page.waitForTimeout(400);
  }

  /** Sous-titre : une idée à la fois ; le précédent reste affiché au moins 3 s à l'antenne. */
  async say(text: string, minMs = 3600): Promise<void> {
    await this.closeCue();
    this.caption = text;
    this.cueStart = this.air();
    this.minCue = minMs;
    await this.page.evaluate((t) => (window as unknown as { __demo: { caption(t: string): void } }).__demo.caption(t), text);
    await this.page.waitForTimeout(700);
  }

  private async closeCue(): Promise<void> {
    if (!this.caption) return;
    const shown = this.air() - this.cueStart;
    if (shown < this.minCue) await this.page.waitForTimeout(this.minCue - shown);
    this.cues.push({ start: this.cueStart, end: this.air(), text: this.caption });
    this.caption = '';
  }

  /** Marque l'image d'aperçu (poster) à cet instant. */
  poster(): void {
    this.posterAt = this.air();
  }

  /** Attend hors antenne qu'un élément soit visible (écran encore en chargement). */
  private async ready(target: Target): Promise<void> {
    if (await target.isVisible().catch(() => false)) return;
    await this.offAir(async () => {
      await target.waitFor({ state: 'visible', timeout: 60_000 });
      await this.settle();
    });
  }

  /** Coupe le chargement déclenché par un geste (liste rechargée après un choix, etc.). */
  private async calm(): Promise<void> {
    await this.page.waitForTimeout(350);
    if (this.inflight > 0) await this.offAir(() => this.settle());
  }

  private async moveTo(target: Target, opts: { ring?: boolean } = {}): Promise<{ x: number; y: number }> {
    await this.ready(target);
    await target.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight;
      if (r.top < 70 || r.bottom > vh - 110) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
    await this.page.waitForTimeout(500);
    const box = (await target.boundingBox())!;
    const x = Math.round(box.x + Math.min(box.width / 2, 60));
    const y = Math.round(box.y + box.height / 2);
    this.cursor = { x, y };
    await this.page.evaluate(([x, y, t, r]) => {
      const d = (window as unknown as { __demo: { cursor(x: number, y: number, t: boolean): void; ring(r: unknown): void } }).__demo;
      d.cursor(Number(x), Number(y), Boolean(t));
      d.ring(r);
    }, [x, y, !!this.spec.phone, opts.ring === false ? null : { x: box.x, y: box.y, width: Math.min(box.width, 1240), height: box.height }] as const);
    await this.page.waitForTimeout(800);
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
  }

  private async pulse(): Promise<void> {
    await this.page.evaluate(([x, y]) => (window as unknown as { __demo: { pulse(x: number, y: number): void } }).__demo.pulse(Number(x), Number(y)), [this.cursor.x, this.cursor.y] as const);
  }

  private async unring(): Promise<void> {
    await this.page.evaluate(() => (window as unknown as { __demo: { ring(r: null): void } }).__demo.ring(null)).catch(() => undefined);
  }

  /** Montre un élément (curseur et cadre orange) sans cliquer. */
  async point(target: Target, holdMs = 1200): Promise<void> {
    await this.moveTo(target);
    await this.page.waitForTimeout(holdMs);
    await this.unring();
  }

  /**
   * Clic humain : déplacement du curseur, cadre orange, impulsion, clic. `load` : ce qui suit le clic (chargement) est coupé
   * jusqu'à ce que l'écran soit prêt (`ready` s'il est donné).
   */
  async click(target: Target, opts: { load?: boolean; ready?: Locator; force?: boolean } = {}): Promise<void> {
    await this.moveTo(target);
    await this.pulse();
    await target.click({ force: opts.force });
    await this.page.waitForTimeout(250);
    await this.unring();
    if (opts.load || opts.ready) {
      await this.offAir(async () => {
        if (opts.ready) await opts.ready.waitFor({ state: 'visible', timeout: 60_000 });
        await this.settle();
      });
    } else {
      await this.calm();
      await this.page.waitForTimeout(300);
    }
  }

  /** Saisie lisible, caractère par caractère. */
  async type(target: Target, text: string, delay = 55): Promise<void> {
    await this.moveTo(target);
    await this.pulse();
    await target.click();
    await target.fill('');
    await target.pressSequentially(text, { delay });
    await this.page.waitForTimeout(300);
    await this.unring();
  }

  /** Choix dans une liste déroulante (par libellé, ou première option contenant le texte). */
  async select(target: Target, label: string | RegExp): Promise<void> {
    await this.moveTo(target);
    await this.pulse();
    const option = target.locator('option').filter({ hasText: label }).first();
    if ((await option.count()) === 0) {
      await this.offAir(async () => {
        await option.waitFor({ state: 'attached', timeout: 60_000 });
        await this.settle();
      });
    }
    const value = (await option.getAttribute('value')) ?? (await option.textContent()) ?? '';
    await target.selectOption(value);
    await this.calm();
    await this.page.waitForTimeout(400);
    await this.unring();
  }

  /** Choix par position dans une liste déroulante (1 = première option après l'invite). */
  async selectIndex(target: Target, index: number): Promise<void> {
    await this.moveTo(target);
    if ((await target.locator('option').count()) <= index) {
      await this.offAir(async () => {
        await expect(target.locator('option')).not.toHaveCount(index, { timeout: 60_000 });
        await this.settle();
      });
    }
    await this.pulse();
    await target.selectOption({ index });
    await this.calm();
    await this.page.waitForTimeout(400);
    await this.unring();
  }

  /** Défilement doux de l'écran de l'application. */
  async scroll(dy: number, ms = 1200): Promise<void> {
    await this.app.evaluate((d) => {
      const el = document.scrollingElement ?? document.documentElement;
      el.scrollBy({ top: d, behavior: 'smooth' });
    }, dy);
    await this.page.waitForTimeout(ms);
  }

  /** Fin : complète jusqu'à 45 s au besoin, carton de fin de 3,5 s, puis encodage. */
  async outro(): Promise<void> {
    const minBeforeCard = 42_000;
    if (this.air() < minBeforeCard) {
      // Complément de durée : l'écran défile doucement plutôt que de rester figé.
      const left = minBeforeCard - this.air();
      if (left > 3000) await this.scroll(Math.min(500, left / 12), 1500).catch(() => undefined);
      if (this.air() < minBeforeCard) await this.page.waitForTimeout(minBeforeCard - this.air());
    }
    await this.closeCue();
    await this.page.evaluate(() => (window as unknown as { __demo: { caption(t: string): void } }).__demo.caption(''));
    await this.card(`<div class="brand"><span class="logo">S</span>SCHOLARIS</div><div class="free">Démo gratuite</div><div class="tru">TRU GROUP</div><div class="line">tru.partners@trugroup.cm</div><div class="line">(+237) 678 75 89 76</div><div class="foot">Données de démonstration fictives</div>`);
    await this.page.waitForTimeout(3600);
    this.cues.push({ start: this.air() - 3300, end: this.air(), text: CONTACT });
    this.offAirNow();
    const closedAt = this.now();
    const video = this.page.video()!;
    await this.context.close();
    const webm = await video.path();
    await this.encode(webm, closedAt);
  }

  private async encode(webm: string, closedAt: number): Promise<void> {
    const s = this.spec;
    const raw = Number(execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', webm], { encoding: 'utf8' }).trim());
    // Décalage entre l'horloge du tournage et la vidéo : repère vert si trouvé, sinon estimation par la durée.
    const green = this.findSync(webm);
    const delta = green !== null ? this.syncAt - green * 1000 : Math.max(0, closedAt - raw * 1000);
    console.log(`synchro ${s.app}/${s.profil} : repère ${green === null ? 'absent' : green.toFixed(2) + ' s'}, décalage ${Math.round(delta)} ms (estimation par la durée ${Math.round(closedAt - raw * 1000)} ms)`);
    const total = this.intervals.reduce((t, [a, b]) => t + (b - a), 0);
    const speed = total > 59_500 ? total / 58_500 : 1;
    if (speed > 1.2) console.log(`ATTENTION ${s.app}/${s.profil} : accélération ${speed.toFixed(2)} (scénario trop long)`);
    const sel = this.intervals.map(([a, b]) => `between(t,${((a - delta) / 1000).toFixed(3)},${((b - delta) / 1000).toFixed(3)})`).join('+');
    const dir = join(OUT, s.app);
    mkdirSync(dir, { recursive: true });
    const mp4 = join(dir, `${s.profil}.mp4`);
    const vf = `fps=25,select='${sel}',setpts=N/(25*${speed.toFixed(4)})/TB`;
    let crf = 24;
    for (;;) {
      execFileSync(FFMPEG, ['-y', '-v', 'error', '-i', webm, '-vf', vf, '-r', '25', '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4]);
      if (statSync(mp4).size <= 5.8 * 1024 * 1024 || crf >= 36) break;
      crf += 4;
    }
    rmSync(webm, { force: true });
    const duration = Number(execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp4], { encoding: 'utf8' }).trim());
    // Sous-titres (même texte que l'incrustation), au temps de la vidéo finale.
    const ts = (ms: number): string => {
      const v = Math.max(0, ms / speed);
      const h = Math.floor(v / 3_600_000);
      const m = Math.floor((v % 3_600_000) / 60_000);
      const sec = Math.floor((v % 60_000) / 1000);
      const milli = Math.floor(v % 1000);
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(milli).padStart(3, '0')}`;
    };
    const vtt = ['WEBVTT', '', ...this.cues.flatMap((c, i) => [String(i + 1), `${ts(c.start)} --> ${ts(Math.min(c.end, total))}`, c.text, ''])].join('\n');
    writeFileSync(join(dir, `${s.profil}.vtt`), vtt, 'utf8');
    const posterT = Math.min(duration - 5, Math.max(4, (this.posterAt ?? total * 0.4) / 1000 / speed));
    execFileSync(FFMPEG, ['-y', '-v', 'error', '-ss', posterT.toFixed(2), '-i', mp4, '-frames:v', '1', '-q:v', '3', join(dir, `${s.profil}.jpg`)]);
    // Planche de contrôle (une image toutes les 3 s) et métadonnées pour le manifeste.
    const check = join(WORK, 'check');
    mkdirSync(check, { recursive: true });
    execFileSync(FFMPEG, ['-y', '-v', 'error', '-i', mp4, '-vf', 'fps=1/3,scale=426:-1,tile=4x5', '-frames:v', '1', join(check, `${s.app}-${s.profil}.jpg`)]);
    const meta = join(WORK, 'meta');
    mkdirSync(meta, { recursive: true });
    writeFileSync(join(meta, `${s.app}-${s.profil}.json`), JSON.stringify({
      application: s.app, application_label: s.appLabel, profil: s.profil, profil_label: s.profilLabel, titre: s.titre, description: s.description,
      duree_s: Math.round(duration * 10) / 10, fichier: `${s.app}/${s.profil}.mp4`, poster: `${s.app}/${s.profil}.jpg`, sous_titres: `${s.app}/${s.profil}.vtt`, ordre: s.ordre,
      taille_octets: statSync(mp4).size, acceleration: Math.round(speed * 100) / 100,
    }, null, 2));
    console.log(`VIDÉO ${s.app}/${s.profil} : ${duration.toFixed(1)} s, ${(statSync(mp4).size / 1048576).toFixed(2)} Mo, accélération ${speed.toFixed(2)}`);
  }

  /** Abandon propre (échec du scénario) : la vidéo brute est supprimée. */
  async abort(): Promise<void> {
    const video = this.page?.video();
    await this.context?.close().catch(() => undefined);
    const p = await video?.path().catch(() => null);
    if (p && existsSync(p)) rmSync(p, { force: true });
  }
}

/** Exécute un tournage ; en cas d'échec, la vidéo brute est supprimée et l'erreur remonte. */
export async function shoot(make: () => Promise<Demo>, scenario: (d: Demo) => Promise<void>): Promise<void> {
  const d = await make();
  try {
    await scenario(d);
    await d.outro();
  } catch (e) {
    mkdirSync(join(WORK, 'fail'), { recursive: true });
    await d.page.screenshot({ path: join(WORK, 'fail', `${d.spec.app}-${d.spec.profil}.png`) }).catch(() => undefined);
    await d.abort();
    throw e;
  }
}
