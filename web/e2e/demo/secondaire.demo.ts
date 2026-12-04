import { type Browser } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { expect, type Stack } from '../specs/stack';
import { Demo, film, loginState, shoot, suite, type DemoSpec, type StorageState } from './demo-kit';
import { setupSecondary, type Leg } from './secondaire-setup';

/**
 * Vidéos de démonstration du SECONDAIRE : vue d'ensemble, chef d'établissement, secrétariat et surveillance, économe, enseignant,
 * parent (téléphone). Préparation : secondaire-setup.ts (lycée fictif, classe de 2nde A de huit élèves, bulletins publiés).
 */
const APP = { app: 'secondaire', appLabel: 'Enseignement secondaire' };

async function setup(browser: Browser, base: string): Promise<{ stack: Stack; ctx: Leg; states: Record<string, StorageState> }> {
  const { stack, ctx } = await setupSecondary(browser, base);
  const states: Record<string, StorageState> = {};
  for (const who of ['admin', 'chef', 'scol', 'censeur', 'teacher', 'intendant', 'parent', 'surveillant', 'caissier', 'pp']) states[who] = await loginState(browser, stack, base, ...ctx.logins[who]!);
  return { stack, ctx, states };
}

const S = suite<Leg>(APP.app, setup);
const spec = (profil: string, profilLabel: string, titre: string, description: string, ordre: number, phone = false): DemoSpec => ({ ...APP, profil, profilLabel, titre, description, ordre, phone });
const start = (browser: Browser, s: DemoSpec, who: string, path: string): Promise<Demo> => {
  const p = S.p();
  return Demo.start(browser, p.stack, S.base(), s, p.states[who]!, path);
};
const WEBHOOK_SECRET = 'secret-webhook-e2e';

film(APP.app, 'chef-etablissement', async (browser) => {
  const s = spec('chef-etablissement', 'Chef d’établissement', 'Pilotage du lycée, conseils et bulletins', 'Le proviseur pilote son lycée : tableaux de bord, résultats des conseils de classe et bulletins, personnel.', 202);
  await shoot(() => start(browser, s, 'chef', '/secondaire'), async (d) => {
    const a = d.app;
    await d.intro();
    await d.say('L’espace du proviseur : chaque module du lycée à portée de main.');
    await d.scroll(350, 1400);
    await d.scroll(-350, 600);
    await d.click(a.getByRole('link', { name: /Tableaux de bord/ }).first(), { load: true });
    await d.say('Tableaux de bord : effectifs, résultats et finances.');
    d.poster();
    const tabs = a.locator('main nav.tabs button, main nav[aria-label] > button');
    if ((await tabs.count()) > 1) await d.click(tabs.nth(1), { load: true });
    await d.scroll(300, 1400);
    await d.go('/secondaire/conseils-de-classe');
    await d.say('Les conseils de classe : décisions et moyennes de chaque élève.');
    await d.scroll(400, 1600);
    const preview = a.locator('main').getByRole('link', { name: 'Aperçu' }).first();
    if (await preview.count()) {
      await d.say('Le bulletin trimestriel, prêt à être publié aux familles.');
      await d.click(preview, { ready: a.getByText('Élève :').first() });
      await d.scroll(350, 1800);
    }
    await d.go('/secondaire/personnel');
    await d.say('Le personnel : statuts, grades et heures du mois.');
    await d.wait(2500);
  });
});

film(APP.app, 'secretariat-surveillance', async (browser) => {
  const s = spec('secretariat-surveillance', 'Secrétariat et surveillance', 'Inscriptions, dossiers, absences et discipline', 'Le secrétariat inscrit les élèves et tient leurs dossiers ; la surveillance générale suit les absences et la discipline.', 203);
  await shoot(() => start(browser, s, 'scol', '/secondaire/inscriptions'), async (d) => {
    const a = d.app;
    await d.intro();
    await d.say('Le secrétariat inscrit un nouvel élève.');
    const nav = a.getByRole('navigation', { name: 'Inscriptions' });
    await d.click(nav.getByRole('button', { name: 'Inscrire' }));
    await d.type(a.locator('#en-last'), 'Ngo Ndjeng', 45);
    await d.type(a.locator('#en-first'), 'Christelle', 45);
    await a.locator('#en-birth').fill('2011-04-17');
    await d.select(a.locator('#en-class'), '2nde A');
    const g = a.getByRole('group', { name: /Parent ou tuteur/ });
    await d.say('Le parent est enregistré comme garant financier.');
    await d.type(g.getByLabel('Nom', { exact: true }), 'Ngo Ndjeng', 40);
    await g.getByLabel('Prénoms').fill('Odile');
    await g.getByLabel('Téléphone').fill('+237 699 73 52 10');
    await d.point(a.locator('#en-g-payer'), 700);
    await d.click(a.getByRole('button', { name: 'Inscrire', exact: true }).last(), { load: true });
    await d.scroll(-2000, 400);
    await d.say('Chaque élève a son dossier : garants, documents, référence de paiement.');
    await d.click(nav.getByRole('button', { name: 'Élèves' }), { load: true });
    const row = a.getByRole('listitem').filter({ hasText: 'Djibrilla Issa' });
    await d.click(row.getByRole('button', { name: /Djibrilla Issa/ }), { ready: a.getByRole('heading', { name: 'Garants financiers' }) });
    d.poster();
    await d.scroll(300, 1500);
    await d.as(S.p().states.surveillant!, '/secondaire/discipline');
    await d.say('La surveillance générale suit les absences, classe par classe.');
    await d.select(a.locator('#secd-class'), '2nde A');
    await d.click(a.getByRole('button', { name: 'Afficher' }), { load: true });
    await d.scroll(300, 1500);
    await d.go('/secondaire/conseils-de-discipline');
    await d.say('Et prépare les conseils de discipline : convocations et décisions.');
    await d.wait(2500);
  });
});

film(APP.app, 'econome', async (browser) => {
  const s = spec('econome', 'Économe et caisse', 'Frais, factures, paiements et référence famille', 'L’économe établit les factures et suit la situation financière ; la caisse encaisse avec la référence de paiement de la famille et remet un reçu.', 204);
  const p = S.p();
  const ref = p.stack.tool<Array<{ reference: string }>>('sql', 'SELECT reference FROM payment_references WHERE establishment_id = ?', p.ctx.establishment)[0]?.reference ?? '';
  await shoot(() => start(browser, s, 'intendant', '/secondaire/frais'), async (d) => {
    const a = d.app;
    await d.intro();
    await d.say('L’économe tient les frais de l’établissement et leurs échéances.');
    await d.scroll(450, 1500);
    await d.say('Une facture par élève, d’après les échéanciers de sa classe.');
    await d.select(a.locator('#sf-v-student'), 'Tamba');
    await d.click(a.getByRole('button', { name: 'Établir la facture' }), { load: true });
    await d.point(a.getByRole('status').filter({ hasText: /Facture établie/ }), 1400);
    await d.go('/secondaire/situation-financiere');
    await d.say('La situation financière : dû, payé et reste à payer par classe.');
    d.poster();
    await d.scroll(300, 1800);
    await d.as(p.states.caissier!, '/facturation');
    await d.say('À la caisse, la famille donne sa référence de paiement.');
    await d.click(a.getByRole('button', { name: 'Caisse', exact: true }).or(a.getByRole('tab', { name: 'Caisse' })).first(), { load: true });
    await d.type(a.locator('#b-float'), '25000', 60);
    await d.click(a.getByRole('button', { name: 'Ouvrir la caisse' }), { load: true });
    await d.type(a.getByLabel('Référence de paiement famille'), ref, 60);
    await d.type(a.locator('#b-amt'), '10000', 70);
    await d.click(a.getByRole('button', { name: 'Encaisser et émettre le reçu' }), { load: true });
    await d.say('Encaissement enregistré : reçu numéroté, famille prévenue.', 2800);
    await d.scroll(250, 1200);
  });
});

film(APP.app, 'enseignant', async (browser) => {
  const s = spec('enseignant', 'Enseignant', 'Notes de séquence et cahier de textes', 'Le professeur saisit les notes de la séquence, les soumet au censeur pour le bulletin et tient son cahier de textes.', 205);
  await shoot(() => start(browser, s, 'teacher', '/secondaire/notes'), async (d) => {
    const a = d.app;
    await d.intro();
    await d.say('Le professeur choisit sa classe et la séquence.');
    await d.select(a.locator('#secg-class'), '2nde A');
    await d.select(a.locator('#secg-period'), 'Séquence 2');
    await d.settle();
    await d.say('Il crée l’évaluation, puis saisit les notes sur 20.');
    await d.type(a.locator('#na-title'), 'Interrogation écrite n° 2', 40);
    await d.click(a.getByRole('button', { name: 'Créer', exact: true }), { load: true });
    const scores = a.locator('input.score');
    const notes = ['15', '12.5', '9', '17', '11', '8.5', '13', '14.5'];
    const n = await scores.count();
    for (let i = 0; i < n; i++) {
      if (i < 3) await d.type(scores.nth(i), notes[i % notes.length]!, 90);
      else await scores.nth(i).fill(notes[i % notes.length]!);
      await scores.nth(i).blur();
      await d.wait(i < 3 ? 400 : 250);
    }
    d.poster();
    await d.settle();
    await d.say('Les notes sont enregistrées au fil de la saisie.', 2600);
    await d.say('Soumises au censeur, elles alimenteront le bulletin.');
    await d.click(a.getByRole('button', { name: 'Soumettre au censeur' }), { load: true });
    await d.go('/secondaire/cahier-de-textes');
    await d.say('Le cahier de textes : séances, devoirs et progression.');
    await d.scroll(300, 1800);
    await d.go('/secondaire/espace-enseignant');
    await d.say('Son espace : emploi du temps, classes et tâches du jour.');
    await d.wait(2500);
  });
});

film(APP.app, 'parent', async (browser) => {
  const s = spec('parent', 'Parent', 'Le portail famille sur téléphone', 'Le parent suit la scolarité de son enfant, consulte ses résultats et paie les frais par mobile money depuis son téléphone.', 206, true);
  const p = S.p();
  await shoot(() => start(browser, s, 'parent', '/secondaire/famille'), async (d) => {
    const a = d.app;
    await d.intro();
    await d.say('Le parent retrouve ses enfants inscrits au lycée.');
    await d.wait(800);
    await d.point(a.locator('[data-test="family-reference"]'), 900);
    await d.say('Le reste à payer et sa référence de paiement famille.');
    await d.scroll(300, 1400);
    await d.say('Il paie la facture par Orange Money ou MTN MoMo.');
    await d.click(a.getByRole('button', { name: 'Payer' }).first());
    const pay = a.locator('form[aria-labelledby="sf-pay"]');
    await d.type(pay.locator('#sf-amount'), '10000', 80);
    await d.select(pay.locator('#sf-channel'), 'Orange Money');
    await pay.locator('#sf-phone').fill(p.ctx.logins.parent![0]);
    await d.click(pay.getByRole('button', { name: 'Envoyer la demande' }), { load: true });
    await d.say('Il confirme sur son téléphone, l’école reçoit le paiement.');
    d.poster();
    await d.offAir(async () => {
      const token = (await p.stack.login(...p.ctx.logins.intendant!)).token;
      const payments = (await p.stack.api('GET', '/payments', undefined, { token, establishment: p.ctx.establishment })).data as Array<{ id: string; status: string; amount_xaf: number; external_reference?: string; provider_reference?: string }>;
      const pending = payments.find((x) => x.status === 'pending' && x.amount_xaf === 10000)!;
      const event = JSON.stringify({ event_id: `evt-demo-${pending.id}`, type: 'payment.succeeded', amount: 10000, provider_reference: pending.external_reference ?? pending.provider_reference, phone: p.ctx.logins.parent![0] });
      await fetch(`${p.stack.url}/api/v1/webhooks/payments/orange_money`, { method: 'POST', body: event, headers: { 'Content-Type': 'application/json', 'X-Signature': createHmac('sha256', WEBHOOK_SECRET).update(event).digest('hex') } });
      await d.wait(1500);
    });
    const check = pay.getByRole('button', { name: 'Vérifier l’état' });
    if (await check.isVisible().catch(() => false)) await d.click(check, { load: true });
    await d.scroll(-2000, 300);
    await d.say('Paiement confirmé : le reçu numéroté s’affiche aussitôt.', 3000);
    await d.point(a.getByRole('heading', { name: /Paiement confirmé/ }).first(), 1200);
    await d.scroll(600, 1800);
  });
});

film(APP.app, 'vue-ensemble', async (browser) => {
  const s = spec('vue-ensemble', 'Vue d’ensemble', 'Tout le lycée dans une seule application', 'Inscriptions, notes, conseils et bulletins, frais et portail des parents : l’enseignement secondaire en une minute.', 201);
  const st = S.p().states;
  await shoot(() => start(browser, s, 'chef', '/secondaire'), async (d) => {
    const a = d.app;
    await d.intro();
    await d.say('Une application pour tout le lycée, du secrétariat aux familles.');
    await d.scroll(400, 1500);
    await d.as(st.scol!, '/secondaire/inscriptions');
    await d.say('Le secrétariat inscrit les élèves et tient leurs dossiers.');
    await d.wait(2200);
    await d.as(st.teacher!, '/secondaire/notes');
    await d.say('Les professeurs saisissent les notes de chaque séquence.');
    await d.select(a.locator('#secg-class'), '2nde A');
    await d.select(a.locator('#secg-period'), 'Séquence 1');
    await d.settle();
    await d.as(st.censeur!, '/secondaire/conseils-de-classe');
    await d.say('Conseils de classe et bulletins, en quelques clics.');
    d.poster();
    await d.scroll(400, 1800);
    await d.as(st.intendant!, '/secondaire/situation-financiere');
    await d.say('L’économe suit les frais et les paiements.');
    await d.wait(2200);
    await d.as(st.parent!, '/secondaire/famille');
    await d.say('Les parents suivent et paient depuis leur téléphone.');
    await d.scroll(300, 1500);
    await d.as(st.chef!, '/secondaire/tableaux-de-bord');
    await d.say('Le proviseur pilote avec ses tableaux de bord.');
    await d.wait(2500);
  });
});