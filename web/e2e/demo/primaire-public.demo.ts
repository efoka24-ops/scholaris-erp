import { type Browser, type Page } from '@playwright/test';
import { expect, isoDate, selectContaining, startStack, type Stack } from '../specs/stack';
import { Demo, film, loginState, rename, shoot, suite, superAdmin, workPage, type DemoSpec, type StorageState } from './demo-kit';

/**
 * Vidéo de démonstration « Primaire public : spécificités » : fiche officielle de l'école, classes et titulaires, appel de
 * l'instituteur protégé par un code personnel, cotisation APEE avec reçu, questionnaire statistique. Semis « publicPrimary »
 * puis préparation à l'écran reprise du guide (guide/primaire-public.guide.ts), noms fictifs.
 */
const KEY = 'primaire-public';
const SCHOOL = 'École publique de Djamboutou';

interface PublicPrimary {
  tenant: string;
  establishment: string;
  region_starts_on: string;
  logins: Record<string, [string, string]>;
  people: Record<string, string>;
}

const PUPILS: Array<[string, string, 'Fille' | 'Garçon']> = [
  ['Hamadou', 'Aïssatou', 'Fille'], ['Bouba', 'Ismaïla', 'Garçon'], ['Ngono', 'Clarisse', 'Fille'], ['Oumarou', 'Bello', 'Garçon'],
  ['Mbarga', 'Steve', 'Garçon'], ['Daouda', 'Haoua', 'Fille'],
];

async function enrolPupil(page: Page, stack: Stack, last: string, first: string, gender: 'Fille' | 'Garçon'): Promise<void> {
  await page.goto('/ecole-publique/eleves/inscription');
  const pupil = page.getByRole('group', { name: "L'élève" });
  await pupil.getByLabel('Nom', { exact: true }).fill(last);
  await pupil.getByLabel('Prénom', { exact: true }).fill(first);
  await pupil.getByLabel('Date de naissance').fill(`${new Date().getFullYear() - 11}-0${(first.length % 9) + 1}-12`);
  await pupil.getByRole('radio', { name: gender }).check();
  await pupil.getByLabel('Classe').selectOption({ label: 'CM2 A' });
  const parent = page.getByRole('group', { name: 'Parent ou tuteur' });
  await parent.getByLabel('Nom', { exact: true }).fill(last);
  await parent.getByLabel('Prénom', { exact: true }).fill(gender === 'Fille' ? 'Mariama' : 'Abdou');
  await parent.getByLabel('Téléphone').fill(stack.phone());
  await page.getByRole('button', { name: "Inscrire l'élève" }).click();
  await expect(page.getByText('Élève inscrit').first()).toBeVisible();
}

async function setup(browser: Browser, base: string): Promise<{ stack: Stack; ctx: PublicPrimary; states: Record<string, StorageState> }> {
  const stack = await startStack({ workers: 6 });
  const ctx = await stack.seed<PublicPrimary>('publicPrimary');
  rename(stack, [['École publique fictive de Recette', SCHOOL], ['Fictive-Admin', 'Ngo Nlend'], ['Fictif-Directeur', 'Abba'], ['Fictif-Instituteur', 'Tchakounté'], ['Fictive-Tresoriere', 'Haman']]);
  const [adminLogin, adminPassword] = ctx.logins.admin!;
  let page = await workPage(browser, stack, base, adminLogin, adminPassword);
  await page.getByRole('combobox', { name: 'Rôle' }).selectOption({ label: 'Administrateur fonctionnel' });
  await expect(page.getByRole('combobox', { name: 'Rôle' })).toHaveValue('pub_functional_admin');
  await page.goto('/administration/territoire');
  await page.getByLabel('Territoire', { exact: true }).selectOption({ label: 'Région · Nord (NO)' });
  await page.getByLabel(/^Date d.effet$/).fill(ctx.region_starts_on);
  await page.getByRole('button', { name: 'Rattacher', exact: true }).click();
  await expect(page.getByText(/Établissement rattaché à Nord à compter du/)).toBeVisible();
  await page.context().close();

  const director = await workPage(browser, stack, base, ...ctx.logins.director!);
  await director.goto('/ecole-publique/ecole');
  await director.getByLabel("Code officiel de l'école").fill('EP-GAR-0142');
  await director.getByLabel('Sous-système').selectOption({ label: 'Francophone' });
  await director.getByLabel('Cycle').selectOption({ label: 'Primaire' });
  await director.getByLabel('Situation').selectOption({ label: 'Ouverte' });
  await director.getByLabel('Acte de création (référence)').fill('ARR-MINEDUB-1998-014');
  await director.getByLabel("Date de l'acte de création").fill('1998-09-01');
  await director.getByRole('button', { name: 'Enregistrer la fiche' }).click();
  await expect(director.getByText('Fiche enregistrée.')).toBeVisible();
  await director.goto('/ecole-publique/classes');
  const create = director.getByRole('region', { name: 'Créer une classe' });
  await create.getByLabel('Nom de la classe').fill('CM2 A');
  await create.getByLabel('Section ou unité').selectOption({ label: 'Section francophone' });
  await create.getByLabel('Niveaux').fill('CM2');
  await create.getByLabel('Capacité').fill('60');
  await create.getByRole('button', { name: 'Créer la classe' }).click();
  const classes = director.getByRole('region', { name: "Classes de l'année" });
  await expect(classes.getByText('CM2 A')).toBeVisible();
  page = await workPage(browser, stack, base, adminLogin, adminPassword);
  await superAdmin(page);
  await page.goto('/administration/autorisations');
  await selectContaining(page.getByLabel('Classe, section ou filière'), 'CM2 A');
  await page.getByLabel('Autorité').fill('MINEDUB');
  await page.getByLabel('Référence de l’acte').fill('ARR-MINEDUB-CM2-0142');
  const y = new Date().getFullYear();
  await page.getByLabel('Valide du').fill(`${y - 1}-01-01`);
  await page.getByLabel('Valide jusqu’au').fill(`${y + 3}-12-31`);
  await page.getByRole('button', { name: 'Déclarer', exact: true }).click();
  await expect(page.getByText('Autorisation enregistrée.')).toBeVisible();
  await page.context().close();
  await director.reload();
  await classes.getByRole('button', { name: 'Détails' }).first().click();
  await selectContaining(director.getByLabel('Enseignant titulaire'), 'Paul');
  await director.getByRole('button', { name: 'Affecter' }).click();
  await expect(classes.getByText(/CM2 — Paul/)).toBeVisible();
  for (const [last, first, gender] of PUPILS) await enrolPupil(director, stack, last, first, gender);
  await director.context().close();

  // APEE : vote de la cotisation de l'année (trésorière).
  const apee = await workPage(browser, stack, base, ...ctx.logins.apee!);
  await apee.goto('/ecole-publique/apee');
  const now = new Date();
  await apee.getByLabel('Année scolaire (AAAA-AAAA)').fill(`${now.getFullYear() - (now.getMonth() < 7 ? 1 : 0)}-${now.getFullYear() + (now.getMonth() < 7 ? 0 : 1)}`);
  await apee.getByLabel('Montant par élève (FCFA)').fill('1500');
  await apee.getByLabel("Date de l'assemblée").fill(isoDate());
  await apee.getByLabel('Référence du compte rendu').fill('AG-APEE-2026-01');
  await apee.getByRole('button', { name: 'Enregistrer le vote' }).click();
  await expect(apee.getByText('Vote enregistré.')).toBeVisible();
  await apee.context().close();

  const states: Record<string, StorageState> = {};
  for (const who of ['director', 'teacher', 'apee']) states[who] = await loginState(browser, stack, base, ...ctx.logins[who]!);
  return { stack, ctx, states };
}

const S = suite<PublicPrimary>(KEY, setup);

film(KEY, 'public', async (browser) => {
  const s: DemoSpec = {
    app: 'primaire', appLabel: 'École primaire', profil: 'public', profilLabel: 'Primaire public : spécificités', ordre: 306,
    titre: 'Ce qui change à l’école publique',
    description: 'Fiche officielle de l’école, appel de l’instituteur protégé par un code personnel, cotisations APEE avec reçu et questionnaire statistique.',
  };
  const p = S.p();
  await shoot(() => Demo.start(browser, p.stack, S.base(), s, p.states.director!, '/ecole-publique'), async (d) => {
    const a = d.app;
    await d.intro();
    await d.say('À l’école publique, l’écran suit l’organisation du MINEDUB.');
    await d.scroll(350, 1500);
    await d.go('/ecole-publique/ecole');
    await d.say('La fiche officielle de l’école : code, sous-système, acte de création.');
    await d.scroll(250, 1500);
    await d.go('/ecole-publique/classes');
    await d.say('Classes, titulaires et effectifs, tenus par le directeur.');
    await d.wait(1500);
    await d.as(p.states.teacher!, '/ecole-publique/appel');
    await d.say('L’instituteur protège son appel par un code personnel.');
    await d.click(a.getByRole('group', { name: 'Code personnel à 6 chiffres' }).getByRole('textbox', { name: 'Chiffre 1' }));
    await d.page.keyboard.type('482913', { delay: 120 });
    await a.getByRole('group', { name: 'Confirmez le code' }).getByRole('textbox', { name: 'Chiffre 1' }).click();
    await d.page.keyboard.type('482913', { delay: 60 });
    await d.click(a.getByRole('button', { name: 'Créer le code' }), { load: true });
    await a.getByLabel('Classe').selectOption({ label: 'CM2 A' }).catch(() => undefined);
    await d.settle();
    await d.say('Appel par demi-journée, même sans réseau.');
    await d.click(a.getByRole('button', { name: /Bello/ }));
    d.poster();
    await d.click(a.getByRole('button', { name: /Valider l'appel/ }), { load: true });
    await d.as(p.states.apee!, '/ecole-publique/apee');
    await d.say('La trésorière de l’APEE encaisse la cotisation votée en assemblée.');
    await d.type(a.getByLabel('Rechercher l\'élève (nom)'), 'Ngono', 70);
    await a.getByLabel('Rechercher l\'élève (nom)').press('Enter');
    await expect(a.getByLabel('Élève', { exact: true }).locator('option', { hasText: /Ngono/i })).not.toHaveCount(0);
    await d.select(a.getByLabel('Élève', { exact: true }), /Ngono/i);
    await d.type(a.getByLabel('Montant (FCFA)', { exact: true }), '1500', 80);
    await d.click(a.getByRole('button', { name: 'Enregistrer', exact: true }), { load: true });
    await d.say('Reçu émis, et le parent reçoit un SMS.', 2800);
    await d.as(p.states.director!, '/ecole-publique/statistiques');
    await d.say('Le questionnaire statistique se remplit depuis les données de l’école.');
    await d.click(a.getByRole('button', { name: 'Ouvrir le questionnaire' }), { load: true });
    await d.scroll(300, 1800);
  });
});
