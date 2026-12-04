import { type Browser, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { expect, isoDate, selectContaining, type Account, type Stack } from '../specs/stack';
import { startStack } from '../specs/stack';
import { Demo, film, loginState, rename, restore, shoot, snapshot, suite, workPage, type DemoSpec, type StorageState } from './demo-kit';

/**
 * Vidéos de démonstration du PRIMAIRE PRIVÉ : vue d'ensemble, directeur, secrétariat et comptabilité, maître, parent (téléphone).
 * Semis « primarySchool » (CM2 A), élèves supplémentaires par l'API, puis préparation à l'écran (non filmée) reprise du guide
 * (guide/primaire-prive.guide.ts). Deux instantanés : « ready » (feuille remplie, avant verrouillage) et « published »
 * (conseil validé, bulletins émis et publiés aux familles).
 */
const APP = { app: 'primaire', appLabel: 'École primaire' };
const SCHOOL = 'École primaire bilingue La Colombe';
const Y = Number(isoDate().slice(0, 4)) - (Number(isoDate().slice(5, 7)) < 8 ? 1 : 0);

interface PrimarySchool {
  logins: Record<string, [string, string]>;
  establishment: string;
  year: string;
  people: Record<string, string>;
  pupils: string[];
  reference: string;
}

async function setup(browser: Browser, base: string): Promise<{ stack: Stack; ctx: PrimarySchool; states: Record<string, StorageState> }> {
  const stack = await startStack({ workers: 6 });
  const ctx = await stack.seed<PrimarySchool>('primarySchool');
  rename(stack, [['École primaire privée fictive de Recette', SCHOOL], ['Fictive-Promotrice', 'Ngo Nlend'], ['Fictif-Directeur', 'Tchinda'], ['Fictif-Maitre', 'Ewane'],
    ['Fictive-Parent', 'Mbassi'], ['Fictive-CM2', 'Mbassi'], ['Fictif-CM2', 'Ndongo'], ['Parent de Bello', 'Joseph'], ['Parent de Chantal', 'Hélène'], ['Parent de Amina', 'Pauline']]);
  const [adminLogin, adminPassword] = ctx.logins.admin!;
  const admin: Account = { login: adminLogin, password: adminPassword, token: (await stack.login(adminLogin, adminPassword)).token };
  const est = ctx.establishment;
  for (const [key, first, last, role] of [['secretary', 'Florence', 'Atangana', 'primary_secretaire'], ['accountant', 'Prosper', 'Kamdem', 'comptable'], ['cashier', 'Clarisse', 'Moukoko', 'caissier']] as const) {
    const acc = await stack.user(admin, est, first, last, role);
    ctx.logins[key] = [acc.login, acc.password];
  }
  // Élèves supplémentaires de CM2 A (fiche, parent, inscription validée), comme le ferait le secrétariat.
  const opts = { token: admin.token, establishment: est };
  const classes = await stack.api('GET', '/structures?per_page=100', undefined, opts);
  const cm2 = String((classes.data as Array<{ id: string; name: string }>).find((c) => c.name === 'CM2 A')!.id);
  for (const [first, last, gender, parent] of [['Kevin', 'Tsala', 'male', 'Bernadette'], ['Mariam', 'Oumarou', 'female', 'Hadidja'], ['Esther', 'Mballa', 'female', 'Rigobert'], ['Rodrigue', 'Fotso', 'male', 'Martine'], ['Nafissa', 'Djibril', 'female', 'Ali']] as const) {
    const person = (await stack.api('POST', '/people', { first_name: first, last_name: last, birth_date: `${Y - 10}-0${(first.length % 9) + 1}-1${last.length % 9}`, gender }, { ...opts, expect: 201 })).data.id;
    const guardian = (await stack.api('POST', '/people', { first_name: parent, last_name: last, phone: stack.phone() }, { ...opts, expect: 201 })).data.id;
    await stack.api('POST', `/people/${person}/relations`, { related_person_id: guardian, kind: 'parent' }, opts);
    const enrollment = (await stack.api('POST', '/enrollments', { person_id: person, structure_id: cm2, academic_year_id: ctx.year }, { ...opts, expect: 201 })).data.id;
    await stack.api('POST', `/enrollments/${enrollment}/validate`, {}, opts);
  }
  // Frais (comptable) : scolarité en trois tranches, cantine, référence de paiement de la famille Mbassi, factures.
  const accountant = await stack.login(...ctx.logins.accountant!);
  const acc = { token: accountant.token, establishment: est };
  const item = await stack.api('POST', '/fee-items', { kind: 'tuition', name: 'Scolarité CM2', amount_xaf: 120000 }, { ...acc, expect: 201 });
  await stack.api('POST', '/fee-schedules', {
    fee_item_id: item.data.id, academic_year_id: ctx.year, amount_xaf: 120000,
    terms: [{ due_on: `${Y}-10-15`, amount: 40000 }, { due_on: `${Y + 1}-01-15`, amount: 40000 }, { due_on: `${Y + 1}-04-15`, amount: 40000 }],
  }, { ...acc, expect: 201 });
  await stack.api('POST', '/fee-items', { kind: 'other', code: 'cantine', name: 'Cantine', amount_xaf: 15000 }, { ...acc, expect: 201 });
  ctx.reference = String((await stack.api('POST', '/payment-references', { guarantor_id: ctx.people.parent }, { ...acc, expect: 201 })).data.reference);
  const enr = await stack.api('GET', '/enrollments?filter[status]=active&per_page=50', undefined, acc);
  for (const e of enr.data ?? []) await stack.api('POST', '/invoices', { enrollment_id: e.id }, acc).catch(() => undefined);

  // Direction : réglages recommandés, niveau d'examen, référentiel (deux domaines, quatre compétences).
  let page = await workPage(browser, stack, base, ...ctx.logins.director!);
  await page.goto('/primaire');
  const start = page.getByRole('region', { name: 'Démarrage' });
  const apply = start.getByRole('button', { name: 'Appliquer les réglages recommandés' });
  await expect(start.getByText('Votre école est prête').or(apply)).toBeVisible();
  if (await apply.isVisible()) await apply.click();
  await expect(start.getByText('Votre école est prête')).toBeVisible();
  await page.goto('/primaire/niveaux');
  const exam = page.getByRole('listitem').filter({ hasText: 'CM2' }).getByRole('checkbox', { name: /niveau d’examen/i });
  if (!(await exam.isChecked())) await exam.check();
  await page.goto('/primaire/referentiel');
  for (const [code, label, comps] of [['LANG', 'Langue et communication', [['LANG-1', 'Lire un texte court'], ['LANG-2', 'Écrire une phrase simple']]], ['MATH', 'Mathématiques', [['MATH-1', 'Calculer avec les quatre opérations'], ['MATH-2', 'Résoudre un problème simple']]]] as const) {
    await page.locator('#dm-code').fill(code);
    await page.locator('#dm-fr').fill(label);
    await page.getByRole('button', { name: 'Ajouter le domaine' }).click();
    await expect(page.locator('#cp-dom option').filter({ hasText: label })).toHaveCount(1);
    await selectContaining(page.locator('#rf-level'), 'CM2');
    for (const [c, l] of comps) {
      await page.locator('#cp-code').fill(c);
      await page.locator('#cp-fr').fill(l);
      await selectContaining(page.locator('#cp-dom'), label);
      await page.getByRole('button', { name: 'Ajouter la compétence' }).click();
      await expect(page.getByText(l)).toBeVisible();
    }
  }
  await page.context().close();

  // Maître : feuille de compétences importée (modèle CSV), conduite, cahier de liaison publié.
  page = await workPage(browser, stack, base, ...ctx.logins.teacher!);
  await page.goto('/primaire/competences');
  await selectContaining(page.locator('#sh-class'), 'CM2 A');
  await selectContaining(page.locator('#sh-period'), 'Trimestre 1');
  const panel = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Importer la feuille (fichier CSV)' }) });
  const [download] = await Promise.all([page.waitForEvent('download'), panel.getByRole('button', { name: 'Télécharger le modèle' }).click()]);
  const template = readFileSync((await download.path())!, 'utf8').replace(/^\s+/, '');
  const [header, ...rows] = template.split(/\r?\n/).filter((l) => l.trim() !== '');
  const columns = header!.split(';');
  const levels = ['acquired', 'acquired', 'in_progress', 'acquired', 'not_acquired', 'acquired', 'in_progress'];
  const filled = [header!, ...rows.map((r, ri) => {
    const cells = r.split(';');
    return columns.map((_, i) => (i < 2 ? cells[i] ?? '' : levels[(ri + i) % levels.length])).join(';');
  })].join('\r\n');
  await panel.locator('input[type="file"]').setInputFiles({ name: 'feuille-cm2.csv', mimeType: 'text/csv', buffer: Buffer.from(filled, 'utf8') });
  await panel.getByRole('button', { name: 'Importer' }).click();
  await expect.poll(() => page.getByRole('button', { name: 'Acquis', pressed: true }).count(), { timeout: 60_000 }).toBeGreaterThanOrEqual(6);
  await page.goto('/primaire/cahier');
  await selectContaining(page.locator('#jr-class'), 'CM2 A');
  await page.locator('#jr-kind').selectOption({ label: 'Devoir' });
  await page.locator('#jr-date').fill(isoDate());
  await page.locator('#jr-title').fill('Lecture : « Le lièvre et la tortue »');
  await page.locator('#jr-body').fill('Lire le texte page 24 et répondre aux trois questions.');
  await page.getByRole('button', { name: 'Enregistrer en brouillon' }).click();
  await page.getByRole('button', { name: 'Publier aux familles' }).first().click();
  await expect(page.getByText('Publiée').first()).toBeVisible();
  await page.context().close();

  const states: Record<string, StorageState> = {};
  for (const who of ['admin', 'director', 'teacher', 'parent', 'secretary', 'accountant', 'cashier']) states[who] = await loginState(browser, stack, base, ...ctx.logins[who]!);
  snapshot(stack, 'ready');

  // Direction : feuille verrouillée et publiée, conseil validé, bulletins émis et publiés (instantané « published »).
  page = await workPage(browser, stack, base, ...ctx.logins.director!);
  await lockAndPublish(page);
  await page.goto('/primaire/conseils');
  await selectContaining(page.locator('#co-class'), 'CM2 A');
  await selectContaining(page.locator('#co-term'), 'Trimestre 1');
  await page.getByRole('button', { name: 'Ouvrir le conseil' }).click();
  await expect(page.getByRole('heading', { name: /CM2 A ·/ })).toBeVisible();
  await page.getByRole('button', { name: 'Valider le conseil' }).click();
  await expect(page.getByText('Validé').first()).toBeVisible();
  await page.goto('/primaire/bulletins');
  await page.getByRole('button', { name: 'Émettre les bulletins' }).click();
  await expect(page.getByText(/\d+ émis/)).toBeVisible({ timeout: 180_000 });
  await page.getByRole('button', { name: /Publier aux familles \(\d+\)/ }).click();
  await expect(page.getByText(/\d+ publié\(s\)/)).toBeVisible();
  await page.context().close();
  snapshot(stack, 'published');
  return { stack, ctx, states };
}

async function lockAndPublish(page: Page): Promise<void> {
  await page.goto('/primaire/competences');
  await selectContaining(page.locator('#sh-class'), 'CM2 A');
  await selectContaining(page.locator('#sh-period'), 'Trimestre 1');
  await page.getByRole('button', { name: 'Verrouiller la feuille' }).click();
  await expect(page.getByText('Verrouillée')).toBeVisible();
  await page.getByRole('button', { name: 'Publier aux familles' }).click();
  await expect(page.getByText('Publiée aux familles')).toBeVisible();
}

const S = suite<PrimarySchool>(APP.app, setup);
const spec = (profil: string, profilLabel: string, titre: string, description: string, ordre: number, phone = false): DemoSpec => ({ ...APP, profil, profilLabel, titre, description, ordre, phone });
const start = (browser: Browser, s: DemoSpec, who: string, path: string, snap: 'ready' | 'published' = 'ready'): Promise<Demo> => {
  const p = S.p();
  restore(p.stack, snap);
  return Demo.start(browser, p.stack, S.base(), s, p.states[who]!, path);
};

film(APP.app, 'directeur', async (browser) => {
  const s = spec('directeur', 'Directeur (privé)', 'Pilotage de l’école et bulletins', 'Le directeur suit son école, verrouille les feuilles de compétences, conduit le conseil et publie les bulletins aux familles.', 302);
  await shoot(() => start(browser, s, 'director', '/primaire'), async (d) => {
    const a = d.app;
    await d.intro();
    await d.say('L’accueil du directeur : son école en un coup d’œil.');
    await d.scroll(300, 1200);
    await d.go('/primaire/tableau-de-bord');
    await d.say('Le tableau de bord : effectifs, présences, frais et résultats.');
    d.poster();
    await d.scroll(350, 1500);
    await d.go('/primaire/competences');
    await d.say('Les maîtres évaluent par compétences ; le directeur verrouille.');
    await d.select(a.locator('#sh-class'), 'CM2 A');
    await d.select(a.locator('#sh-period'), 'Trimestre 1');
    await d.settle();
    await d.click(a.getByRole('button', { name: 'Verrouiller la feuille' }), { load: true });
    await d.click(a.getByRole('button', { name: 'Publier aux familles' }), { load: true });
    await d.go('/primaire/conseils');
    await d.say('Il conduit le conseil de classe du trimestre…');
    await d.select(a.locator('#co-class'), 'CM2 A');
    await d.select(a.locator('#co-term'), 'Trimestre 1');
    await d.click(a.getByRole('button', { name: 'Ouvrir le conseil' }), { load: true });
    await d.scroll(400, 1200);
    await d.click(a.getByRole('button', { name: 'Valider le conseil' }), { load: true });
    await d.go('/primaire/bulletins');
    await d.say('… puis émet les bulletins, publiés aux familles.');
    await d.click(a.getByRole('button', { name: 'Émettre les bulletins' }), { ready: a.getByText(/\d+ émis/) });
    await d.click(a.getByRole('button', { name: /Publier aux familles \(\d+\)/ }), { load: true });
    await d.wait(1500);
  });
});

film(APP.app, 'secretariat', async (browser) => {
  const s = spec('secretariat', 'Secrétariat et comptabilité', 'Inscriptions, factures et caisse', 'Le secrétariat inscrit un élève avec son garant financier, émet la facture, et la caisse encaisse avec la référence de paiement de la famille.', 303);
  await shoot(() => start(browser, s, 'secretary', '/inscription', 'published'), async (d) => {
    const a = d.app;
    await d.intro();
    await d.say('Le secrétariat inscrit un nouvel élève, étape par étape.');
    await d.type(a.locator('#en-last'), 'Nkodo', 50);
    await d.type(a.locator('#en-first'), 'Ange', 50);
    await a.locator('#en-birth').fill(`${Y - 10}-03-14`);
    await a.locator('#en-place').fill('Yaoundé');
    await a.locator('#en-gender').selectOption({ index: 1 });
    await a.locator('#en-nat').fill('Camerounaise');
    await d.click(a.getByRole('button', { name: /Continuer : parents/ }));
    await d.say('Le parent est enregistré comme garant financier.');
    await d.type(a.locator('#rl-last'), 'Nkodo', 40);
    await d.type(a.locator('#rl-first'), 'Emmanuel', 40);
    await a.locator('#rl-phone').fill('+237 699 70 45 21');
    await d.select(a.locator('#rl-kind'), 'Garant financier');
    await d.click(a.getByRole('button', { name: 'Ajouter cette personne' }), { load: true });
    await d.click(a.getByRole('button', { name: /Continuer : filière/ }));
    await a.locator('#tr-year').selectOption({ index: 1 });
    await d.select(a.locator('#tr-structure'), 'CM2 A');
    await d.click(a.getByRole('button', { name: /Continuer : pièces/ }));
    await d.click(a.getByRole('button', { name: /Continuer : frais/ }));
    await d.click(a.getByRole('button', { name: /Valider l'inscription|Valider sans paiement/ }), { load: true });
    await d.say('Inscription validée : l’élève est dans sa classe.', 2600);
    await d.as(S.p().states.cashier!, '/facturation');
    await d.say('À la caisse, la famille donne sa référence de paiement.');
    await d.click(a.getByRole('tab', { name: 'Caisse' }).or(a.getByRole('button', { name: 'Caisse', exact: true })).first(), { load: true });
    const float = a.getByLabel('Fonds de caisse');
    if (await float.isVisible().catch(() => false)) await d.type(float, '20000', 60);
    await d.click(a.getByRole('button', { name: 'Ouvrir la caisse' }), { load: true });
    await d.type(a.getByLabel('Référence de paiement famille'), S.p().ctx.reference, 70);
    await d.type(a.getByLabel('Montant en FCFA'), '40000', 70);
    d.poster();
    await d.click(a.getByRole('button', { name: 'Encaisser et émettre le reçu' }), { load: true });
    await d.say('Le reçu numéroté est émis ; le parent est prévenu.', 2800);
    await d.scroll(300, 1200);
  });
});

film(APP.app, 'maitre', async (browser) => {
  const s = spec('maitre', 'Maître / enseignant', 'Appel, compétences et cahier de liaison', 'Le maître fait l’appel, évalue ses élèves par compétences et écrit aux familles dans le cahier de liaison.', 304);
  await shoot(() => start(browser, s, 'teacher', '/primaire'), async (d) => {
    const a = d.app;
    await d.intro();
    await d.say('L’espace du maître : sa classe et ses tâches du jour.');
    await d.wait(1500);
    await d.go('/primaire/appel');
    await d.say('L’appel du matin, même sans réseau.');
    await d.click(a.getByRole('button', { name: 'Tous présents' }));
    await d.click(a.getByRole('group', { name: /Kevin/ }).getByRole('button', { name: 'A' }));
    await d.click(a.getByRole('button', { name: /Valider l’appel/ }), { load: true });
    await d.go('/primaire/competences');
    await d.say('Il évalue par compétences : acquis, en cours, non acquis.');
    await d.select(a.locator('#sh-class'), 'CM2 A');
    await d.select(a.locator('#sh-period'), 'Trimestre 1');
    await d.settle();
    await d.scroll(420, 900);
    const cards = a.locator('section, article').filter({ has: a.getByRole('button', { name: 'En cours d’acquisition' }) });
    await d.click(cards.nth(1).getByRole('button', { name: 'En cours d’acquisition' }).first());
    await d.click(cards.nth(2).getByRole('button', { name: 'Acquis', exact: true }).first());
    d.poster();
    await d.click(a.getByRole('button', { name: /Envoyer la saisie/ }), { load: true });
    await d.go('/primaire/cahier');
    await d.say('Le cahier de liaison : devoirs et messages aux familles.');
    await d.select(a.locator('#jr-class'), 'CM2 A');
    await a.locator('#jr-kind').selectOption({ label: 'Devoir' });
    await a.locator('#jr-date').fill(isoDate());
    await d.type(a.locator('#jr-title'), 'Calcul : tables de multiplication', 35);
    await a.locator('#jr-body').fill('Revoir les tables de 6, 7 et 8 pour jeudi.');
    await d.click(a.getByRole('button', { name: 'Enregistrer en brouillon' }), { load: true });
    await d.click(a.getByRole('button', { name: 'Publier aux familles' }).first(), { load: true });
    await d.say('Publié : les parents le lisent sur leur téléphone.', 2800);
  });
});

film(APP.app, 'parent', async (browser) => {
  const s = spec('parent', 'Parent', 'Le portail famille sur téléphone', 'Le parent consulte le bulletin, le cahier de liaison et les frais de son enfant depuis son téléphone.', 305, true);
  await shoot(() => start(browser, s, 'parent', '/primaire/famille', 'published'), async (d) => {
    const a = d.app;
    await d.intro();
    await d.say('Le parent retrouve son enfant sur son téléphone.');
    await d.wait(1200);
    await d.say('Le bulletin du trimestre, dès sa publication.');
    await d.click(a.getByRole('button', { name: /Bulletin trimestriel · Trimestre 1/ }).first(), { load: true });
    d.poster();
    await d.scroll(500, 1600);
    await d.scroll(500, 1600);
    await d.go('/portail/famille');
    await d.say('Le portail famille : frais, échéances et messages.');
    await d.scroll(400, 1600);
    await d.scroll(400, 1600);
    await d.say('Tout ce qui concerne l’école, au même endroit.', 3000);
  });
});

film(APP.app, 'vue-ensemble', async (browser) => {
  const s = spec('vue-ensemble', 'Vue d’ensemble', 'L’école primaire privée dans une seule application', 'Inscriptions, appel, compétences, bulletins, caisse et portail des parents : l’école primaire en une minute.', 301);
  await shoot(() => start(browser, s, 'director', '/primaire', 'published'), async (d) => {
    const a = d.app;
    const st = S.p().states;
    await d.intro();
    await d.say('Une application pour toute l’école primaire.');
    await d.scroll(300, 1500);
    await d.as(st.teacher!, '/primaire/competences');
    await d.say('Le maître évalue ses élèves par compétences.');
    await d.select(a.locator('#sh-class'), 'CM2 A');
    await d.select(a.locator('#sh-period'), 'Trimestre 1');
    await d.settle();
    await d.scroll(400, 1500);
    await d.as(st.director!, '/primaire/bulletins');
    await d.say('Le directeur émet et publie les bulletins.');
    await d.click(a.getByRole('button', { name: 'Voir' }).first(), { load: true });
    d.poster();
    await d.scroll(400, 1500);
    await d.as(st.cashier!, '/facturation');
    await d.say('La caisse encaisse et remet un reçu numéroté.');
    await d.wait(2000);
    await d.as(st.parent!, '/primaire/famille');
    await d.say('Les parents suivent tout depuis leur téléphone.');
    await d.scroll(300, 1500);
    await d.as(st.director!, '/primaire/tableau-de-bord');
    await d.say('Et la direction pilote avec son tableau de bord.');
    await d.wait(2500);
  });
});
