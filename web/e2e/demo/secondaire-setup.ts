import type { Browser, Locator, Page } from '@playwright/test';
import { expect, isoDate, selectContaining, startStack, type Json, type Stack } from '../specs/stack';
import { rename, superAdmin, workPage } from './demo-kit';

/**
 * Préparation (non filmée) du lycée de démonstration des vidéos du SECONDAIRE : rejoue à l'écran le parcours du guide
 * (guide/secondaire.guide.ts) avec des noms fictifs crédibles et une classe plus fournie : profil, paramétrage, classes,
 * matières et coefficients, autorisations, trimestre et séquences, inscriptions, référence de paiement famille, affectations,
 * frais et factures, notes de la séquence 1, conseil de classe, bulletins émis et publiés aux familles.
 */
export interface Leg {
  establishment: string;
  year: string;
  name: string;
  logins: Record<string, [string, string]>;
  tokens: Record<string, string>;
  people: Record<string, string>;
}

export const START_YEAR = Number(isoDate().slice(0, 4)) - (Number(isoDate().slice(5, 7)) >= 8 ? 0 : 1);
const WEEKDAY = ((new Date(`${isoDate()}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;

export const SCHOOL = 'Lycée bilingue Les Flamboyants';
/** Élèves de 2nde A (nom, prénom, sexe) ; le premier a pour parent le compte parent du semis. */
export const PUPILS: Array<[string, string, 'F' | 'M']> = [
  ['Djibrilla', 'Issa', 'M'], ['Saïdou', 'Aminatou', 'F'], ['Mbassi', 'Kevin', 'M'], ['Nguema', 'Larissa', 'F'], ['Ali', 'Ousmane', 'M'],
  ['Eyenga', 'Prisca', 'F'], ['Tamba', 'Junior', 'M'], ['Bouba', 'Rachida', 'F'],
];
const MATH = [14, 11.5, 9, 16, 12, 7.5, 13, 15];
const FRAN = [12, 13.5, 10, 14, 9.5, 11, 12.5, 16];

async function selectSeries(select: Locator, code: string): Promise<void> {
  const option = select.locator('option').filter({ hasText: new RegExp(`^${code} · `) }).first();
  await expect(option).toBeAttached();
  await select.selectOption((await option.getAttribute('value')) ?? '');
}

export async function setupSecondary(browser: Browser, base: string): Promise<{ stack: Stack; ctx: Leg }> {
  const stack = await startStack({ workers: 6 });
  const ctx = await stack.seed<Leg>('secondaryLeg');
  rename(stack, [[ctx.name, SCHOOL], ['Fictif-Proviseur', 'Oumarou'], ['Fictive-Scolarite', 'Abdoulaye'], ['Fictif-Censeur', 'Mana'], ['Fictif-Professeur', 'Ekane'],
    ['Fictif-Intendant', 'Nana'], ['Fictive-Parent', 'Djibrilla'], ['Fictif-AdminFonctionnel', 'Yaya'], ['Professeur certifié', 'Professeur certifié (PLEG)']]);
  const admin = { login: ctx.logins.admin![0], password: ctx.logins.admin![1], token: (await stack.login(...ctx.logins.admin!)).token };
  for (const [key, first, last, role] of [['surveillant', 'Jean-Pierre', 'Essama', 'sec_surveillant_general'], ['caissier', 'Halima', 'Garba', 'sec_caissier'], ['pp', 'Martine', 'Ndzana', 'sec_professeur_principal'], ['teacher2', 'Rose', 'Mengue', 'enseignant']] as const) {
    const acc = await stack.user(admin, ctx.establishment, first, last, role);
    ctx.logins[key] = [acc.login, acc.password];
    ctx.tokens[key] = acc.token;
    ctx.people[key] = acc.person_id!;
  }
  await stack.api('POST', '/staff', { person_id: ctx.people.teacher2, kind: 'permanent', grade: 'Professeur certifié (PLEG)' }, { token: admin.token, establishment: ctx.establishment }).catch(() => undefined);
  const api = async (who: string, method: string, path: string, body?: unknown): Promise<Json> => {
    try {
      return await stack.api(method, path, body, { token: ctx.tokens[who], establishment: ctx.establishment });
    } catch (e) {
      if (!String(e).includes('-> 401')) throw e;
      ctx.tokens[who] = (await stack.login(...ctx.logins[who]!)).token;
      return stack.api(method, path, body, { token: ctx.tokens[who], establishment: ctx.establishment });
    }
  };
  const as = (who: string): Promise<Page> => workPage(browser, stack, base, ...ctx.logins[who]!);

  // Profil et paramétrage (chef d'établissement).
  let page = await as('chef');
  await page.goto('/secondaire/profil');
  await expect(page.getByRole('heading', { name: 'Confirmer le profil' })).toBeVisible();
  for (const label of ['Orientation', 'Examens officiels', 'Bibliothèque', 'Infirmerie', 'Cantine et transport']) {
    const box = page.locator('ul.modules li').filter({ has: page.locator('strong', { hasText: new RegExp(`^${label}$`) }) }).locator('input[type=checkbox]');
    if ((await box.count()) && (await box.isEnabled()) && !(await box.isChecked())) await box.check();
  }
  await page.getByRole('button', { name: 'Ouvrir l’application' }).click();
  await expect(page.getByRole('heading', { name: 'Historique du profil' })).toBeVisible();
  await page.goto('/secondaire/parametrage');
  await page.getByRole('button', { name: "Charger les niveaux d'exemple" }).click();
  await expect(page.getByText(/Seconde|2nde/).first()).toBeVisible();
  const tabs = page.getByRole('navigation', { name: 'Paramétrage' });
  await tabs.getByRole('button', { name: 'Séries et spécialités' }).click();
  await selectSeries(page.getByLabel('Série ou spécialité du catalogue'), 'C');
  await page.getByRole('button', { name: 'Ouvrir', exact: true }).click();
  await expect(page.getByText('Enregistré.')).toBeVisible();
  await tabs.getByRole('button', { name: 'Classes' }).click();
  for (const [label, level, series] of [['2nde A', 'Seconde', 'C'], ['2nde C', 'Seconde', 'C'], ['6e A', 'Sixième', '']] as const) {
    await page.getByLabel('Libellé').first().fill(label);
    await selectContaining(page.getByLabel('Niveau'), level);
    if (series) await selectSeries(page.getByLabel(/^Série ou spécialité/), series);
    await page.getByRole('button', { name: /Ajouter|Créer/ }).first().click();
    await expect(page.getByText(label).first()).toBeVisible();
  }
  await tabs.getByRole('button', { name: 'Matières et coefficients' }).click();
  for (const [code, label] of [['MATH', 'Mathématiques'], ['FRAN', 'Français'], ['ANG', 'Anglais']] as const) {
    await page.locator('#sb-code').fill(code);
    await page.locator('#sb-label').fill(label);
    await page.getByRole('button', { name: 'Ajouter la matière' }).click();
    await expect(page.getByText(`${code} · ${label}`)).toBeVisible();
  }
  await selectContaining(page.locator('#cf-level'), 'Seconde');
  await selectContaining(page.locator('#cf-stream'), 'C');
  for (const [subject, coef, hours] of [['Mathématiques', '5', '6'], ['Français', '3', '4'], ['Anglais', '2', '3']] as const) {
    await selectContaining(page.locator('#cf-subject'), subject);
    await page.locator('#cf-coef').fill(coef);
    await page.locator('#cf-hours').fill(hours);
    await page.locator('#cf-reason').fill('Coefficients de l’établissement');
    await page.getByRole('button', { name: 'Enregistrer la version' }).click();
    await expect(page.getByText(new RegExp(`coef\\. ${coef} · ${hours} h/sem\\.`))).toBeVisible();
  }
  await page.goto('/secondaire/notes');
  await page.getByRole('navigation', { name: 'Notes' }).getByRole('button', { name: 'Paramètres' }).click();
  await page.getByRole('button', { name: "Poser le préréglage d'exemple" }).click();
  await expect(page.getByRole('status').filter({ hasText: /Posés/ })).toBeVisible();
  await page.context().close();

  // Autorisations d'ouverture et calendrier (administrateur).
  page = await as('admin');
  await superAdmin(page);
  await page.goto('/administration/autorisations');
  let n = 1;
  for (const cls of ['2nde A', '2nde C', '6e A']) {
    await selectContaining(page.getByLabel('Classe, section ou filière'), cls);
    await page.getByLabel('Autorité').fill('MINESEC');
    await page.getByLabel('Référence de l’acte').fill(`MINESEC/DESG/${START_YEAR}/00${n++}`);
    await page.getByLabel('Valide du').fill(`${START_YEAR}-09-01`);
    await page.getByLabel('Valide jusqu’au').fill(`${START_YEAR + 1}-08-31`);
    await page.getByRole('button', { name: 'Déclarer', exact: true }).click();
    await expect(page.getByText('Autorisation enregistrée.')).toBeVisible();
  }
  await page.goto('/administration/annees');
  const detail = Promise.all([page.waitForResponse((r) => r.url().includes('/periods')), page.waitForResponse((r) => r.url().includes('/closure-check'))]);
  await page.getByRole('button', { name: /Gérer l’année/ }).first().click();
  await detail;
  const periods = page.locator('form[aria-labelledby="p-new"]');
  const addPeriod = async (kind: string, ordinal: number, from: string, to: string, parent?: string): Promise<void> => {
    await periods.locator('#p-kind').selectOption({ label: kind });
    if (parent) await periods.locator('#p-parent').selectOption({ label: parent });
    await periods.locator('#p-ord').fill(String(ordinal));
    await periods.locator('#p-start').fill(from);
    await periods.locator('#p-end').fill(to);
    await periods.getByRole('button', { name: 'Ajouter la période' }).click();
    await expect(periods.locator('#p-start')).toHaveValue('');
  };
  await addPeriod('Trimestre', 1, `${START_YEAR}-09-01`, `${START_YEAR}-12-20`);
  await addPeriod('Séquence', 1, `${START_YEAR}-09-01`, `${START_YEAR}-10-15`, 'Trimestre 1');
  await addPeriod('Séquence', 2, `${START_YEAR}-10-16`, `${START_YEAR}-12-20`, 'Trimestre 1');
  await page.context().close();

  // Inscriptions (scolarité).
  page = await as('scol');
  await page.goto('/secondaire/inscriptions');
  const nav = page.getByRole('navigation', { name: 'Inscriptions' });
  const enrol = async (last: string, first: string, cls: string, age: number, gLast: string, gFirst: string, phone: string, mat: string): Promise<void> => {
    await nav.getByRole('button', { name: 'Inscrire' }).click();
    await page.locator('#en-last').fill(last);
    await page.locator('#en-first').fill(first);
    await page.locator('#en-birth').fill(`${START_YEAR - age}-0${(first.length % 9) + 1}-1${last.length % 9}`);
    await page.locator('#en-class').selectOption({ label: cls });
    const g = page.getByRole('group', { name: /Parent ou tuteur/ });
    await g.getByLabel('Nom', { exact: true }).fill(gLast);
    await g.getByLabel('Prénoms').fill(gFirst);
    await g.getByLabel('Téléphone').fill(phone);
    if (mat) await page.getByLabel(/Matricule national/).fill(mat);
    await page.getByRole('button', { name: 'Inscrire', exact: true }).last().click();
    await expect(page.getByText('Élève inscrit.')).toBeVisible();
  };
  const parentsFirst = ['Aissatou', 'Hawa', 'Jacqueline', 'Clémence', 'Mahamat', 'Béatrice', 'Samuel', 'Zénabou'];
  for (const [i, [last, first]] of PUPILS.entries()) {
    await enrol(last, first, '2nde A', 15, last, parentsFirst[i]!, i === 0 ? ctx.logins.parent![0] : stack.phone(), `LEG-NO-${START_YEAR}-0${100 + i}`);
  }
  for (const [last, first] of [['Hamidou', 'Moussa'], ['Abena', 'Chancelle'], ['Ngah', 'Boris']] as const) await enrol(last, first, '6e A', 11, last, 'Parent', stack.phone(), '');
  for (const [last, first] of [['Fouda', 'Stéphanie'], ['Yaya', 'Abakar']] as const) await enrol(last, first, '2nde C', 15, last, 'Parent', stack.phone(), '');
  await page.context().close();

  // Référence de paiement famille du garant d'Issa.
  const students = (await api('scol', 'GET', '/secondary/enrolment/students')).data as Array<{ person_id: string }>;
  const issa = students.find((s) => JSON.stringify(s).includes('Djibrilla'))!;
  const dossier = (await api('scol', 'GET', `/secondary/enrolment/students/${issa.person_id}`)).data as { financial_guarantors?: Array<{ person_id: string }> };
  for (const g of dossier.financial_guarantors ?? []) await api('caissier', 'POST', '/payment-references', { guarantor_id: g.person_id }).catch(() => api('intendant', 'POST', '/payment-references', { guarantor_id: g.person_id }));
  ctx.people.issa = issa.person_id;

  // Emploi du temps : Mathématiques à Paul Ekane, Français et Anglais à Rose Mengue (censeur).
  page = await as('censeur');
  await page.goto('/secondaire/emploi-du-temps');
  await page.getByRole('navigation', { name: 'Emploi du temps' }).getByRole('button', { name: 'Affectations' }).click();
  for (const [subject, teacher, start, end] of [['Mathématiques', 'Ekane', '07:30', '09:30'], ['Français', 'Mengue', '09:45', '11:45'], ['Anglais', 'Mengue', '12:00', '13:00']] as const) {
    await page.locator('#as-class').selectOption({ label: '2nde A' });
    await selectContaining(page.locator('#as-subject'), subject);
    await selectContaining(page.locator('#as-teacher'), teacher);
    await page.getByRole('button', { name: 'Affecter' }).click();
    await expect(page.locator('#po-as option').filter({ hasText: subject })).toHaveCount(1);
    await selectContaining(page.locator('#po-as'), subject);
    await page.locator('#po-day').selectOption(String(Math.min(WEEKDAY, 6)));
    await page.locator('#po-start').fill(start);
    await page.locator('#po-end').fill(end);
    await page.locator('#po-from').fill(`${START_YEAR}-09-01`);
    await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await page.waitForTimeout(1200);
  }
  await page.context().close();

  // Frais : catalogue APEE (administrateur fonctionnel), frais, échéancier et factures (intendant).
  page = await as('fonctionnel');
  await page.goto('/secondaire/frais');
  for (const [kind, label, max] of [['apee', 'Contribution APEE', '10000']] as const) {
    await page.locator('#sf-e-kind').selectOption(kind);
    await page.locator('#sf-e-label').fill(label);
    await page.locator('#sf-e-max').fill(max);
    await page.locator('#sf-e-basis').fill('Assemblée générale de l’APEE du 14 septembre');
    await page.getByRole('button', { name: 'Ajouter au catalogue' }).click();
    await expect(page.getByRole('listitem').filter({ hasText: label })).toBeVisible();
  }
  await page.context().close();
  page = await as('intendant');
  await page.goto('/secondaire/frais');
  await page.locator('#sf-i-kind').selectOption('apee');
  await page.locator('#sf-i-name').fill('Contribution APEE');
  await page.locator('#sf-i-amount').fill('10000');
  await page.getByRole('button', { name: 'Ajouter le frais' }).click();
  await expect(page.getByText('Frais ajouté.')).toBeVisible();
  await page.locator('#sf-s-item').selectOption({ label: 'Contribution APEE' });
  await page.locator('#sf-s-class').selectOption({ label: '2nde A' });
  await expect(page.locator('#sf-s-amount')).toHaveValue('10000');
  await page.locator('#sf-s-due').fill(`${START_YEAR}-12-15`);
  await page.getByRole('button', { name: 'Créer l’échéancier' }).click();
  await expect(page.getByText('Échéancier créé.')).toBeVisible();
  for (const [last] of PUPILS.slice(0, 6)) {
    await selectContaining(page.locator('#sf-v-student'), last);
    await page.getByRole('button', { name: 'Établir la facture' }).click();
    await expect(page.getByRole('status').filter({ hasText: new RegExp(`Facture établie pour ${last}`) })).toBeVisible();
  }
  await page.context().close();

  // Notes de la séquence 1 (Mathématiques : Paul Ekane ; Français : Rose Mengue), soumises, validées, verrouillées.
  for (const [who, subject, notes] of [['teacher', 'Mathématiques', MATH], ['teacher2', 'Français', FRAN]] as const) {
    page = await as(who);
    await page.goto('/secondaire/notes');
    await page.locator('#secg-class').selectOption({ label: '2nde A' });
    await page.locator('#secg-period').selectOption({ label: 'Séquence 1' });
    await expect(page.locator('#secg-subject')).toBeVisible();
    await selectContaining(page.locator('#secg-subject'), subject).catch(() => undefined);
    await page.locator('#na-title').fill('Devoir surveillé n° 1');
    await page.getByRole('button', { name: 'Créer', exact: true }).click();
    const scores = page.locator('input.score');
    await expect(scores.first()).toBeVisible();
    await scoresFill(page, scores, notes);
    await page.getByRole('button', { name: 'Soumettre au censeur' }).click();
    await expect(page.getByRole('button', { name: 'Soumettre au censeur' })).toHaveCount(0);
    await page.context().close();
  }
  page = await as('censeur');
  await page.goto('/secondaire/notes');
  await page.locator('#secg-class').selectOption({ label: '2nde A' });
  await page.locator('#secg-period').selectOption({ label: 'Séquence 1' });
  // Une matière à la fois : le censeur valide puis verrouille chaque épreuve soumise (Mathématiques, Français).
  for (const subject of ['Mathématiques', 'Français']) {
    if (await page.locator('#secg-subject').count()) await selectContaining(page.locator('#secg-subject'), subject).catch(() => undefined);
    await page.waitForTimeout(2000);
    const v = page.getByRole('button', { name: 'Valider', exact: true });
    if (await v.count()) {
      await v.first().click();
      await page.waitForTimeout(2000);
    }
    const l = page.getByRole('button', { name: 'Verrouiller' });
    await expect(l.first()).toBeVisible({ timeout: 30_000 });
    await l.first().click();
    await expect(page.getByRole('button', { name: 'Publier aux familles' }).first()).toBeVisible({ timeout: 30_000 });
  }
  await page.context().close();

  // Conseil de classe et bulletins (chef : types de bulletin ; censeur : règles, conseil, émission, publication).
  page = await as('chef');
  await page.goto('/secondaire/conseils-de-classe');
  const preset = page.getByRole('button', { name: 'Régler les types de bulletin' });
  await preset.click();
  await expect(preset).toHaveCount(0);
  await page.context().close();
  page = await as('censeur');
  await page.goto('/secondaire/conseils-de-classe');
  await expect(page.getByRole('radio', { name: 'Pour tout le niveau' })).toBeChecked();
  await page.getByRole('button', { name: 'Préparer le brouillon' }).click();
  await expect(page.getByRole('heading', { name: /Classe 2nde A : coefficients propres/ })).toBeVisible();
  await page.getByRole('button', { name: 'Publier les règles' }).click();
  await expect(page.getByText('Règles publiées.')).toBeVisible();
  await page.getByRole('button', { name: 'Ouvrir le conseil' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Djibrilla' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Valider les décisions' }).click();
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Émettre les bulletins' }).click();
  await expect(page.getByRole('heading', { name: 'Bulletins émis' })).toBeVisible({ timeout: 240_000 });
  const publish = page.locator('[data-test="publish-cards"]');
  await expect(publish).toBeVisible({ timeout: 30_000 });
  await publish.click();
  await expect(page.locator('[data-test="publish-summary"]')).toBeVisible({ timeout: 60_000 });
  await page.context().close();
  return { stack, ctx };
}

async function scoresFill(page: Page, scores: Locator, notes: readonly number[]): Promise<void> {
  const count = await scores.count();
  for (let i = 0; i < count; i++) {
    // L'ordre des lignes suit la liste de la classe (alphabétique) : la note est choisie d'après le nom affiché sur la ligne.
    const row = scores.nth(i).locator('xpath=ancestor::*[self::tr or self::li][1]');
    const text = (await row.textContent().catch(() => '')) ?? '';
    const k = PUPILS.findIndex(([last]) => text.includes(last));
    await scores.nth(i).fill(String(notes[k >= 0 ? k : i % notes.length]));
    await scores.nth(i).blur();
    await page.waitForTimeout(700);
  }
  await page.waitForTimeout(1200);
}
