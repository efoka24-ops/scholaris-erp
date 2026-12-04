import { type Browser } from '@playwright/test';
import { expect, startStack, type Stack } from '../specs/stack';
import { Demo, demoSeed, film, loginState, rename, shoot, suite, type DemoSpec, type StorageState } from './demo-kit';

/**
 * Vidéos de démonstration de l'IPES (enseignement supérieur) : vue d'ensemble, direction académique, scolarité, comptable,
 * enseignant, étudiant (téléphone). Semis demo-seed.php « ipes » : institut fictif, licence 1 Comptabilité et finance,
 * promotion de dix étudiants (paiements variés, notes de huit EC sur neuf verrouillées), trois candidatures à étudier, jury.
 */
const APP = { app: 'ipes', appLabel: 'IPES · Enseignement supérieur' };

interface Ipes {
  establishment: string;
  jury: string;
  logins: Record<string, [string, string]>;
  people: Record<string, string>;
  org: Record<string, string>;
  curriculum: { id: string; elements: Record<string, string> };
  student: { person: string; account: string; enrolment: { id: string } };
  pending: Record<string, string>;
  others: Record<string, { person: string; account: string }>;
}

async function setup(browser: Browser, base: string): Promise<{ stack: Stack; ctx: Ipes; states: Record<string, StorageState> }> {
  const stack = await startStack({ workers: 6 });
  const ctx = demoSeed<Ipes>(stack, 'ipes');
  rename(stack, [['Institut Superieur Demo IPES', 'Institut Supérieur Les Rôniers'], ['École ESG', 'École supérieure de gestion'], ['Fictif-Directeur', 'Daouda'], ['Fictif-Chef', 'Mana'],
    ['Fictive-Scolarite', 'Ngo Mbock'], ['Hadja', 'Estelle'], ['Fictif-Comptable', 'Tchakounté'], ['Fictive-Comptable', 'Zra'], ['Fictif-Caissier', 'Alim'], ['Fictif-Enseignant', 'Ekotto'],
    ['Fictive-Enseignante', 'Ndjock'], ['Pr. Fictif Doyen', 'Pr. Jean-Claude Mbarga']]);
  const states: Record<string, StorageState> = {};
  for (const who of ['admin', 'dir', 'chef', 'scol', 'compta', 'caisse', 'prof', 'student']) states[who] = await loginState(browser, stack, base, ...ctx.logins[who]!);
  return { stack, ctx, states };
}

const S = suite<Ipes>(APP.app, setup);
const spec = (profil: string, profilLabel: string, titre: string, description: string, ordre: number, phone = false): DemoSpec => ({ ...APP, profil, profilLabel, titre, description, ordre, phone });
const start = (browser: Browser, s: DemoSpec, who: string, path: string): Promise<Demo> => {
  const p = S.p();
  return Demo.start(browser, p.stack, S.base(), s, p.states[who]!, path);
};

film(APP.app, 'direction', async (browser) => {
  const s = spec('direction', 'Direction académique', 'Tableaux de bord, structure, maquettes et jury', 'La direction académique pilote l’institut : tableaux de bord, structure LMD, maquettes, puis préparation du jury de délibération.', 102);
  const p = S.p();
  await shoot(() => start(browser, s, 'admin', '/superieur'), async (d) => {
    const a = d.app;
    await d.intro();
    await d.say('La direction académique a tous les modules de l’institut sous la main.');
    await d.scroll(450, 1500);
    await d.go('/superieur/tableaux-de-bord');
    await d.say('Tableaux de bord : candidatures, saisie des notes, réussite, assiduité.');
    await d.click(a.getByRole('link', { name: /Ouvrir/ }).nth(1), { load: true });
    d.poster();
    await d.scroll(350, 1600);
    await d.go('/superieur/structure');
    await d.say('La structure : écoles, départements, filières, niveaux et groupes.');
    await d.scroll(300, 1500);
    await d.go('/superieur/maquettes');
    await d.say('Les maquettes LMD : UE, EC, crédits et volumes horaires.');
    await d.wait(1800);
    await d.as(p.states.chef!, `/superieur/deliberation/jurys/${p.ctx.jury}/preparation`);
    await d.say('Le jury prépare la délibération : simulation, sans rien publier.');
    await d.click(a.getByRole('button', { name: 'Lancer la simulation' }), { load: true });
    await d.scroll(380, 1800);
    await d.say('Moyennes, crédits et cas limites, étudiant par étudiant.', 3000);
  });
});

film(APP.app, 'scolarite', async (browser) => {
  const s = spec('scolarite', 'Scolarité', 'Candidatures, inscriptions et dossier étudiant', 'La scolarité reçoit les candidatures, inscrit les admis en un clic et tient le dossier de chaque étudiant.', 103);
  const p = S.p();
  await shoot(() => start(browser, s, 'scol', '/superieur/candidatures'), async (d) => {
    const a = d.app;
    await d.intro();
    await d.say('La scolarité reçoit les candidatures et vérifie les pièces.');
    await d.scroll(300, 1800);
    await d.go('/superieur/inscriptions');
    await d.say('Une candidature admise devient une inscription en un clic.');
    await d.scroll(500, 900);
    const cand = a.getByLabel('Candidature admise');
    await d.offAir(async () => {
      await expect(cand.locator('option')).not.toHaveCount(1, { timeout: 20_000 }).catch(() => undefined);
    });
    if ((await cand.locator('option').count()) > 1) {
      await d.selectIndex(cand, 1);
      await d.click(a.getByRole('button', { name: 'Créer l’inscription' }).or(a.getByRole('button', { name: "Créer l'inscription" })).first(), { load: true });
    } else {
      console.log('IPES scolarité : aucune candidature admise proposée à l’inscription');
      await d.point(cand, 1500);
    }
    await d.scroll(-2000, 500);
    await d.say('Matricule, groupe et statut de chaque inscrit.');
    d.poster();
    await d.wait(1500);
    await d.go(`/superieur/etudiants/${p.ctx.student.person}`);
    await d.say('Le dossier étudiant : parcours, garant, décisions de passage.');
    await d.scroll(300, 1500);
    await d.go('/superieur/documents');
    await d.say('Documents officiels numérotés, avec code QR de vérification.');
    await d.scroll(300, 1800);
  });
});

film(APP.app, 'comptable', async (browser) => {
  const s = spec('comptable', 'Comptable', 'Comptes de scolarité, encaissements et recouvrement', 'Le comptable suit le dû, le payé et le solde de chaque étudiant, encaisse les paiements mobile money et suit le recouvrement.', 104);
  const p = S.p();
  await shoot(() => start(browser, s, 'compta', '/superieur/comptes'), async (d) => {
    const a = d.app;
    await d.intro();
    await d.say('Les comptes de scolarité : dû, payé et solde de la promotion.');
    await d.scroll(250, 1400);
    await d.say('Les étudiants en retard de paiement sont repérés d’un coup d’œil.');
    await d.point(a.getByText('En retard').first(), 1400);
    await d.go(`/superieur/comptes/${p.ctx.others.Fadimatou!.account}`);
    await d.say('Le compte d’un étudiant : échéancier, reçus, prochaine échéance.');
    await d.scroll(250, 1400);
    await d.say('Paiement reçu par MTN MoMo : le reçu est émis aussitôt.');
    const form = a.locator('[data-test="collect"]');
    await d.type(form.locator('#pay-amount'), '150000', 70);
    await d.click(form.getByText('MTN MoMo').or(form.getByLabel(/MTN/)).first());
    const phone = form.locator('#pay-phone');
    if (await phone.isVisible().catch(() => false)) await phone.fill('+237699723015');
    await form.locator('#pay-ext').fill('MP261203.1542.A47291');
    await d.click(form.getByRole('button', { name: 'Encaisser et émettre le reçu' }), { load: true });
    d.poster();
    const done = form.getByRole('status').first();
    if (await done.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true, () => false)) await d.point(done, 1500);
    await d.go('/superieur/tableaux-de-bord');
    await d.say('Le recouvrement se suit dans les tableaux de bord.');
    const rec = a.getByRole('link', { name: /Recouvrement/ }).or(a.locator('article, section, li, div.card').filter({ hasText: 'Recouvrement' }).getByRole('link', { name: /Ouvrir/ })).first();
    await d.click(rec, { load: true });
    await d.scroll(300, 1800);
  });
});

film(APP.app, 'enseignant', async (browser) => {
  const s = spec('enseignant', 'Enseignant', 'Appel du cours et saisie des notes', 'L’enseignant fait l’appel de son cours, crée l’évaluation et saisit les notes, soumises ensuite au chef de département.', 105);
  await shoot(() => start(browser, s, 'prof', '/appel'), async (d) => {
    const a = d.app;
    await d.intro();
    await d.say('L’enseignant retrouve ses cours du jour et fait l’appel.');
    await d.click(a.getByRole('button', { name: "Faire l'appel" }).last(), { load: true });
    await d.say('Tous présents par défaut : il marque seulement les absents.');
    await d.click(a.getByRole('button', { name: 'Tous présents' }));
    await d.click(a.getByRole('button', { name: /^A$|Absent/ }).nth(2));
    await d.click(a.getByRole('button', { name: /Valider l'appel|Valider l’appel/ }).first(), { load: true });
    await d.go('/superieur/notes');
    await d.say('Il crée l’évaluation de son EC : contrôle continu de Bureautique.');
    const form = a.getByTestId('create-assessment');
    const curriculum = form.getByLabel('Maquette (identifiant)');
    if ((await curriculum.evaluate((el) => el.tagName)) === 'SELECT') await curriculum.selectOption({ index: 1 });
    await d.settle();
    const element = form.getByLabel('Élément constitutif (identifiant)');
    await d.select(element, 'BUR · Bureautique');
    await d.select(form.getByLabel('Nature'), 'Contrôle continu');
    await d.click(form.getByRole('button', { name: /^Créer l/ }), { load: true });
    const row = a.getByRole('row').filter({ hasText: 'BUR' }).filter({ hasText: 'Brouillon' });
    await d.click(row.getByRole('link', { name: 'Ouvrir' }).or(row.getByRole('button', { name: 'Ouvrir' })).first(), { ready: a.getByRole('heading', { name: 'Saisie des notes' }) });
    await d.say('Il saisit les notes de la promotion, sur 20.');
    const boxes = a.getByRole('textbox');
    const n = Math.min(await boxes.count(), 10);
    const notes = ['16', '12.5', '14', '9.5', '15', '11', '13.5', '10', '17', '12'];
    for (let i = 0; i < n; i++) {
      if (i < 3) await d.type(boxes.nth(i), notes[i]!, 90);
      else await boxes.nth(i).fill(notes[i]!);
    }
    d.poster();
    await d.click(a.getByRole('button', { name: /^Enregistrer \d+ modification/ }), { load: true });
    await d.say('Enregistrées, puis soumises au chef de département.');
    await d.click(a.getByRole('button', { name: 'Soumettre' }));
    await d.click(a.getByRole('button', { name: 'Confirmer' }), { load: true });
    await d.wait(1500);
  });
});

film(APP.app, 'etudiant', async (browser) => {
  const s = spec('etudiant', 'Étudiant', 'L’espace étudiant sur téléphone', 'L’étudiant suit sa situation financière, ses échéances et ses reçus, et paie sa pension par mobile money depuis son téléphone.', 106, true);
  const p = S.p();
  await shoot(() => start(browser, s, 'student', '/superieur/mon-espace'), async (d) => {
    const a = d.app;
    await d.intro();
    await d.say('L’étudiante retrouve son inscription sur son téléphone.');
    await d.scroll(250, 1500);
    await d.say('Sa situation financière : dû, payé, reste à payer.');
    await d.point(a.getByText('RESTE À PAYER').or(a.getByText('Reste à payer')).first(), 1200);
    await d.scroll(350, 1500);
    await d.say('L’échéancier de la pension et ses reçus de paiement.');
    await d.point(a.getByRole('heading', { name: 'Mes reçus' }), 1500);
    await d.say('Elle paie sa tranche par Orange Money ou MTN MoMo.');
    await d.type(a.getByLabel('Montant (FCFA)'), '150000', 80);
    await d.click(a.getByText('Orange Money', { exact: true }).last());
    await a.getByLabel('Numéro à débiter').fill(p.ctx.logins.student![0]);
    d.poster();
    await d.click(a.getByRole('button', { name: /Envoyer la demande/ }).last(), { load: true });
    await d.say('Elle confirme sur son téléphone ; le reçu apparaît ici.', 3000);
    await d.scroll(300, 1500);
  });
});

film(APP.app, 'vue-ensemble', async (browser) => {
  const s = spec('vue-ensemble', 'Vue d’ensemble', 'L’institut supérieur dans une seule application', 'Admissions, inscriptions, comptes de scolarité, notes, délibérations et espace étudiant : l’IPES en une minute.', 101);
  const st = S.p().states;
  const jury = S.p().ctx.jury;
  await shoot(() => start(browser, s, 'admin', '/superieur'), async (d) => {
    const a = d.app;
    await d.intro();
    await d.say('Une application pour tout l’institut, LMD ou BTS.');
    await d.scroll(400, 1600);
    await d.as(st.scol!, '/superieur/inscriptions');
    await d.say('La scolarité gère candidatures, inscriptions et dossiers.');
    await d.wait(2200);
    await d.as(st.compta!, '/superieur/comptes');
    await d.say('Le comptable suit les comptes de scolarité et encaisse.');
    await d.wait(2200);
    await d.as(st.prof!, '/superieur/notes');
    await d.say('Les enseignants saisissent les notes, validées puis verrouillées.');
    await d.wait(2200);
    await d.as(st.chef!, `/superieur/deliberation/jurys/${jury}/preparation`);
    await d.say('Le jury simule la délibération avant la séance.');
    await d.click(a.getByRole('button', { name: 'Lancer la simulation' }), { load: true });
    d.poster();
    await d.scroll(350, 1500);
    await d.as(st.student!, '/superieur/mon-espace');
    await d.say('L’étudiant suit ses paiements et ses documents en ligne.');
    await d.scroll(300, 1500);
    await d.as(st.admin!, '/superieur/tableaux-de-bord');
    await d.say('La direction pilote avec ses tableaux de bord.');
    await d.wait(2500);
  });
});