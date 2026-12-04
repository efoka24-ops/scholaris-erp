import { type Browser, type Page } from '@playwright/test';
import { expect, isoDate, selectContaining, startStack, type Stack } from '../specs/stack';
import { Demo, film, loginState, rename, shoot, suite, workPage, type DemoSpec, type StorageState } from './demo-kit';

/**
 * Vidéos de démonstration de la MATERNELLE PRIVÉE : vue d'ensemble, directrice, éducatrice, parent (téléphone).
 * Semis « nurseryStaff » puis préparation à l'écran (non filmée) : deux sections, sept enfants fictifs, personnes autorisées,
 * compte parent, carnets de suivi, cahier de vie. Noms et école inventés.
 */
const APP = { app: 'maternelle', appLabel: 'Maternelle' };
const Y = Number(isoDate().slice(0, 4));
const MS = 'Moyenne section Les Papillons';
const PS = 'Petite section Les Abeilles';

interface Nursery {
  establishment: string;
  logins: Record<string, [string, string]>;
}

let stack: Stack;
let ctx: Nursery;
let base = '';
const states: Record<string, StorageState> = {};

const children: Array<[string, string, 'female' | 'male', string, string, string]> = [
  ['Nadège', 'Ngo Bassa', 'female', MS, 'Mireille', 'Ngo Bassa'],
  ['Ethan', 'Tchoupo', 'male', MS, 'Serge', 'Tchoupo'],
  ['Fadimatou', 'Abba', 'female', MS, 'Moussa', 'Abba'],
  ['Lionel', 'Mbarga', 'male', MS, 'Christine', 'Mbarga'],
  ['Grâce', 'Fotso', 'female', MS, 'Hélène', 'Fotso'],
  ['Ibrahim', 'Saïdou', 'male', PS, 'Aminatou', 'Saïdou'],
  ['Kelly', 'Essomba', 'female', PS, 'Joseph', 'Essomba'],
];
const phones: Record<string, string> = {};

async function pick(page: Page, section: string, child?: string): Promise<void> {
  await page.getByLabel('Section', { exact: true }).selectOption({ label: section });
  if (child) {
    const c = page.getByLabel('Enfant', { exact: true });
    await expect(c.locator('option', { hasText: child })).toHaveCount(1);
    await selectContaining(c, child);
  }
}

async function setup(browser: Browser, b: string): Promise<{ stack: Stack; ctx: Nursery; states: Record<string, StorageState> }> {
  base = b;
  stack = await startStack({ workers: 6 });
  ctx = await stack.seed<Nursery>('nurseryStaff');
  rename(stack, [['École fictive nursery', 'École maternelle Les Colibris'], ['Fictive-Directrice', 'Mbida'], ['Hadja', 'Célestine'], ['Fictive-Secretaire', 'Bello'], ['Fictive-Educatrice', 'Oumarou']]);
  const admin = await stack.login(...ctx.logins.admin!);
  const dir = await workPage(browser, stack, base, ...ctx.logins.director!);
  for (const [label, cap] of [[MS, '25'], [PS, '20']] as const) {
    await dir.goto('/maternelle-privee/sections');
    await dir.getByLabel('Nom de la section').fill(label);
    await dir.getByLabel('Effectif maximal (facultatif)').fill(cap);
    await dir.getByRole('button', { name: 'Créer la section' }).click();
    await expect(dir.getByText(label).first()).toBeVisible();
  }
  const dtoken = (await stack.login(...ctx.logins.director!)).token;
  const sections = (await stack.api('GET', '/nursery/sections', undefined, { token: dtoken, establishment: ctx.establishment })).data as Array<{ id: string; label: string }>;
  for (const s of sections) {
    await stack.api('POST', '/authorizations', { structure_id: s.id, reference: `ARR-MINEDUB-${s.label.length}-2019`, authority: 'MINEDUB', valid_from: `${Y - 1}-01-01`, valid_to: `${Y + 3}-12-31` }, { token: admin.token, establishment: ctx.establishment, expect: 201 });
  }
  const desk = await workPage(browser, stack, base, ...ctx.logins.secretary!);
  for (const [first, last, gender, section, pf, pl] of children) {
    phones[first] = stack.phone();
    await desk.goto('/maternelle-privee/inscription');
    await desk.locator('#en-first').fill(first);
    await desk.locator('#en-last').fill(last);
    await desk.getByLabel('Date de naissance').fill(`${Y - (section === MS ? 4 : 3)}-0${(first.length % 8) + 1}-1${first.length % 9}`);
    await desk.getByLabel('Sexe').selectOption(gender);
    await desk.getByLabel('Section', { exact: true }).selectOption({ label: section });
    await desk.locator('#en-pf').fill(pf);
    await desk.locator('#en-pl').fill(pl);
    await desk.getByLabel('Téléphone').fill(phones[first]!);
    if (first !== 'Lionel') await desk.locator('input[type=checkbox]').first().check().catch(() => undefined);
    await desk.getByRole('button', { name: 'Inscrire l’enfant' }).click();
    await expect(desk.getByText('Enfant inscrit.')).toBeVisible();
  }
  // Personnes autorisées (en plus des parents) ajoutées par la directrice.
  for (const [child, name, rel] of [['Nadège', 'Mireille Ngo Bassa', 'Mère'], ['Ethan', 'Serge Tchoupo', 'Père'], ['Lionel', 'Christine Mbarga', 'Mère'], ['Lionel', 'Paul Mbarga', 'Grand-père'], ['Grâce', 'Hélène Fotso', 'Mère'], ['Fadimatou', 'Moussa Abba', 'Père']] as const) {
    await dir.goto('/maternelle-privee/autorises');
    await pick(dir, MS, child);
    await dir.waitForTimeout(800);
    if (await dir.getByText(name).count()) continue;
    await dir.getByLabel('Nom de la personne').fill(name);
    await dir.getByLabel('Lien avec l’enfant').fill(rel);
    await dir.getByLabel('Téléphone').fill(stack.phone());
    await dir.getByRole('button', { name: 'Ajouter', exact: true }).click();
    await expect(dir.getByText(name).first()).toBeVisible();
  }
  // Compte parent de Mireille (personne créée à l'inscription de Nadège).
  const rows = stack.tool<Array<{ id: string }>>('sql', 'SELECT id FROM people WHERE first_name = ? AND last_name = ?', 'Mireille', 'Ngo Bassa');
  const parent = await stack.user({ login: ctx.logins.admin![0], password: ctx.logins.admin![1], token: admin.token }, ctx.establishment, 'Mireille', 'Ngo Bassa', 'parent', rows[0]!.id);
  ctx.logins.parent = [parent.login, parent.password];

  // Carnets : Nadège (publié) et Lionel (soumis, publié à l'écran par la directrice).
  const edu = await workPage(browser, stack, base, ...ctx.logins.educator!);
  for (const [child, text] of [['Nadège', 'Nadège participe avec plaisir aux ateliers. Elle reconnaît les couleurs et compte jusqu’à dix. Elle aime raconter ses histoires au groupe.'], ['Lionel', 'Lionel a gagné en confiance ce trimestre. Il range son matériel seul et aide volontiers ses camarades.']] as const) {
    await edu.goto('/maternelle-privee/carnets');
    await pick(edu, MS, child);
    await edu.getByRole('button', { name: 'Préparer un carnet' }).click();
    const row = edu.locator('ul.list > li').filter({ hasText: child });
    await row.getByRole('button', { name: 'Ouvrir' }).click();
    await edu.getByLabel('Synthèse du trimestre').fill(text);
    await edu.getByRole('button', { name: 'Enregistrer' }).click();
    await edu.waitForTimeout(1000);
    await row.getByRole('button', { name: 'Soumettre' }).click();
    await expect(row.getByRole('button', { name: 'Soumettre' })).toHaveCount(0);
  }
  await dir.goto('/maternelle-privee/carnets');
  await dir.getByLabel('Section', { exact: true }).selectOption({ label: MS });
  const nad = dir.locator('ul.list > li').filter({ hasText: 'Nadège' });
  await nad.getByRole('button', { name: 'Valider' }).click();
  await nad.getByRole('button', { name: 'Publier aux parents' }).click();
  await expect(nad.getByRole('button', { name: 'Document (FR)' })).toBeVisible();
  // Cahier de vie : une publication de la veille.
  await edu.goto('/maternelle-privee/cahier-de-vie');
  await edu.getByLabel('Section', { exact: true }).selectOption({ label: MS });
  await edu.locator('#lf-title').fill('Chansons et comptines de la semaine');
  await edu.locator('#lf-body').fill('Les Papillons ont appris « Une souris verte » et une comptine en ewondo. Merci aux parents venus chanter avec nous !');
  await edu.getByRole('button', { name: 'Créer la publication' }).click();
  await edu.getByRole('button', { name: 'Publier', exact: true }).first().click();
  await edu.waitForTimeout(1500);
  for (const p of [dir, desk, edu]) await p.context().close();

  for (const who of ['admin', 'director', 'secretary', 'educator', 'parent']) states[who] = await loginState(browser, stack, base, ...ctx.logins[who]!);
  return { stack, ctx, states };
}

async function pickChildIfAny(page: Page, child: string): Promise<void> {
  const c = page.getByLabel('Enfant', { exact: true });
  if (await c.count()) await selectContaining(c, child);
}

const S = suite<Nursery>(APP.app, setup);
const start = (browser: Browser, s: DemoSpec, who: string, path: string): Promise<Demo> => {
  const p = S.p();
  stack = p.stack;
  ctx = p.ctx;
  return Demo.start(browser, p.stack, S.base(), s, p.states[who]!, path);
};
const spec = (profil: string, profilLabel: string, titre: string, description: string, ordre: number, phone = false): DemoSpec => ({ ...APP, profil, profilLabel, titre, description, ordre, phone });
const card = (d: Demo, child: RegExp) => d.app.locator('section.card').filter({ has: d.app.getByRole('heading', { name: child }) });

film(APP.app, 'educatrice', async (browser) => {
  const s = spec('educatrice', 'Éducatrice', 'Appel, cahier de vie et sortie sécurisée', 'L’éducatrice fait l’appel, raconte la journée dans le cahier de vie et ne remet chaque enfant qu’à une personne autorisée.', 403);
  await shoot(() => start(browser, s, 'educator', '/maternelle-privee/appel'), async (d) => {
    const a = d.app;
    await d.intro();
    await d.say('Chaque matin, l’éducatrice fait l’appel de sa section.');
    await d.select(a.getByLabel('Section', { exact: true }), MS);
    await d.settle();
    await d.say('Tous présents par défaut : un appui marque un enfant absent.');
    await d.click(a.getByRole('button', { name: /Ethan.*Présent/ }));
    await d.wait(500);
    await d.click(a.getByRole('button', { name: /Valider l’appel/ }), { load: true });
    await expect(a.getByText(/Appel enregistré/)).toBeVisible();
    await d.say('L’appel est enregistré : présents, retards et absents du jour.', 2600);
    d.poster();
    await d.go('/maternelle-privee/cahier-de-vie');
    await d.say('Le cahier de vie raconte la journée aux familles.');
    await d.select(a.getByLabel('Section', { exact: true }), MS);
    await d.settle();
    await d.type(a.locator('#lf-title'), 'Atelier peinture : les fruits du marché', 30);
    await a.locator('#lf-body').fill('Mangues, avocats, piments : les Papillons ont peint les fruits du marché.');
    await d.click(a.getByRole('button', { name: 'Créer la publication' }), { load: true });
    await d.click(a.getByRole('button', { name: 'Publier', exact: true }).first(), { load: true });
    await d.go('/maternelle-privee/sortie');
    await d.say('À la sortie, l’enfant n’est remis qu’à une personne autorisée.');
    await d.select(a.getByLabel('Section', { exact: true }), MS);
    await d.settle();
    const nadege = card(d, /Nadège/);
    await d.point(nadege.locator('strong', { hasText: 'Mireille Ngo Bassa' }), 700);
    await d.click(nadege.getByRole('button', { name: /Remettre à Mireille/ }), { load: true });
    await d.scroll(-2000, 500);
    await d.say('La remise est enregistrée, visible aussitôt par la direction.', 2600);
    await d.say('Personne inconnue ? Refus, et les parents sont alertés aussitôt.');
    const lionel = card(d, /Lionel/);
    await d.click(lionel.getByRole('button', { name: 'Personne non listée' }));
    await d.type(lionel.getByLabel(/Nom donné par la personne/), 'Inconnu', 60);
    await d.click(lionel.getByRole('button', { name: 'Refuser et alerter' }), { load: true });
    await d.scroll(-2000, 500);
    await d.wait(1500);
  });
});

film(APP.app, 'directrice', async (browser) => {
  const s = spec('directrice', 'Directrice', 'Pilotage de l’école maternelle', 'La directrice suit les effectifs du jour, valide les carnets de suivi et gère les personnes autorisées à récupérer les enfants.', 402);
  await shoot(() => start(browser, s, 'director', '/maternelle-privee'), async (d) => {
    const a = d.app;
    await d.intro();
    await d.say('L’accueil de la directrice : sections, effectifs et raccourcis.');
    await d.point(a.getByRole('heading', { name: 'Sections' }), 900);
    await d.scroll(250, 900);
    await d.say('Le tableau de bord du jour : présents, absents, impayés.');
    await d.click(a.getByRole('link', { name: /Tableau de bord/ }).first(), { load: true });
    d.poster();
    await d.wait(1800);
    await d.go('/maternelle-privee/carnets');
    await d.say('Carnets de suivi : rédigés par l’éducatrice, validés ici.');
    await d.select(a.getByLabel('Section', { exact: true }), MS);
    await d.settle();
    const lionel = a.locator('ul.list > li').filter({ hasText: 'Lionel' });
    await d.click(lionel.getByRole('button', { name: 'Ouvrir' }), { load: true });
    await d.wait(1200);
    await d.click(lionel.getByRole('button', { name: 'Valider' }), { load: true });
    await d.say('Un clic, et le carnet est publié aux parents.', 2600);
    await d.click(lionel.getByRole('button', { name: 'Publier aux parents' }), { load: true });
    await d.wait(1200);
    await d.go('/maternelle-privee/autorises');
    await d.say('Qui peut récupérer chaque enfant : la directrice tient la liste.');
    await d.select(a.getByLabel('Section', { exact: true }), MS);
    await d.settle();
    await d.select(a.getByLabel('Enfant', { exact: true }), 'Fadimatou');
    await d.settle();
    await d.type(a.getByLabel('Nom de la personne'), 'Halimatou Abba', 45);
    await d.type(a.getByLabel('Lien avec l’enfant'), 'Grand-mère', 45);
    await a.getByLabel('Téléphone').fill('+237 699 71 24 58');
    await d.click(a.getByRole('button', { name: 'Ajouter', exact: true }), { load: true });
    await d.say('Le registre garde la trace des arrivées, sorties et refus.');
    await d.go('/maternelle-privee/registre');
    await d.wait(2500);
  });
});

film(APP.app, 'parent', async (browser) => {
  const s = spec('parent', 'Parent', 'L’espace famille sur téléphone', 'Le parent choisit qui récupère son enfant, lit le carnet de suivi et le cahier de vie depuis son téléphone.', 404, true);
  await shoot(() => start(browser, s, 'parent', '/maternelle-privee/famille'), async (d) => {
    const a = d.app;
    await d.intro();
    await d.say('Le parent suit son enfant depuis son téléphone.');
    await d.select(a.locator('#fa-child'), 'Nadège');
    await d.settle();
    d.poster();
    await d.say('Il décide qui peut venir chercher son enfant.');
    await d.point(a.getByRole('heading', { name: 'Qui peut récupérer mon enfant' }), 800);
    await d.type(a.locator('#fa-name'), 'Pauline Ngo Bassa', 45);
    await d.type(a.locator('#fa-rel'), 'Tante', 50);
    await d.select(a.locator('#fa-type'), 'Un jour seulement');
    await d.click(a.getByRole('button', { name: 'Ajouter', exact: true }), { load: true });
    await d.scroll(-3000, 400);
    await d.say('Personne ajoutée : elle pourra venir chercher l’enfant ce jour-là.', 2800);
    await d.point(a.getByRole('status').first(), 1200);
    await d.say('Il signale les allergies, visibles de la section et de la cantine.');
    await d.point(a.locator('#fa-allergy'), 1500);
    await d.say('Il lit le carnet de suivi publié par l’école.');
    await d.point(a.getByRole('heading', { name: 'Carnets de suivi' }), 2200);
    await d.say('Et le cahier de vie de la section, jour après jour.');
    await d.point(a.getByRole('heading', { name: 'Cahier de vie' }), 2500);
  });
});

film(APP.app, 'vue-ensemble', async (browser) => {
  const s = spec('vue-ensemble', 'Vue d’ensemble', 'Toute l’école maternelle dans une seule application', 'Inscriptions, appel, sortie sécurisée, espace des parents et tableau de bord : la maternelle privée en une minute.', 401);
  await shoot(() => start(browser, s, 'director', '/maternelle-privee'), async (d) => {
    const a = d.app;
    const st = S.p().states;
    await d.intro();
    await d.say('Une application pour toute l’école maternelle.');
    await d.scroll(300, 1500);
    await d.as(st.secretary!, '/maternelle-privee/inscription');
    await d.say('Le secrétariat inscrit l’enfant et son parent en une page.');
    await d.type(a.locator('#en-first'), 'Yannick', 50);
    await d.type(a.locator('#en-last'), 'Ondoa', 50);
    await a.getByLabel('Date de naissance').fill(`${Y - 4}-05-21`);
    await a.getByLabel('Sexe').selectOption('male');
    await d.select(a.getByLabel('Section', { exact: true }), MS);
    await a.locator('#en-pf').fill('Brigitte');
    await a.locator('#en-pl').fill('Ondoa');
    await a.locator('#en-pp').fill('+237 699 70 31 12');
    await d.click(a.getByRole('button', { name: 'Inscrire l’enfant' }), { load: true });
    await d.scroll(-2000, 400);
    await d.as(st.educator!, '/maternelle-privee/appel');
    await d.say('L’éducatrice fait l’appel en quelques secondes.');
    await d.select(a.getByLabel('Section', { exact: true }), MS);
    await d.settle();
    await d.click(a.getByRole('button', { name: /Grâce.*Présent/ }));
    await d.click(a.getByRole('button', { name: /Valider l’appel/ }), { load: true });
    await d.go('/maternelle-privee/sortie');
    await d.say('Sortie sécurisée : l’enfant n’est remis qu’à une personne autorisée.');
    await d.select(a.getByLabel('Section', { exact: true }), MS);
    await d.settle();
    await d.click(card(d, /Ethan/).getByRole('button', { name: /Remettre à Serge/ }), { load: true });
    await d.scroll(-2000, 300);
    await d.as(st.parent!, '/maternelle-privee/famille');
    await d.say('Les parents suivent tout : autorisés, carnets, cahier de vie.');
    await d.select(a.locator('#fa-child'), 'Nadège');
    await d.settle();
    await d.scroll(500, 1600);
    await d.as(st.director!, '/maternelle-privee/tableau-de-bord');
    await d.say('La directrice pilote avec le tableau de bord du jour.');
    d.poster();
    await d.wait(2500);
  });
});