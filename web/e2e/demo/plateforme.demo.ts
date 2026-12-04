import { type Browser } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { expect, startStack, type Stack } from '../specs/stack';
import { Demo, film, loginState, rename, shoot, suite, superAdmin, type DemoSpec, type StorageState } from './demo-kit';

/**
 * Vidéo de démonstration de la PLATEFORME : l'administrateur du client crée un établissement, ouvre une application en essai
 * gratuit, crée le compte d'une personne et lui attribue un rôle. Client fictif (secondaire ouvert), noms inventés.
 */
const APP = { app: 'plateforme', appLabel: 'Plateforme SCHOLARIS' };
const CLIENT = 'Complexe scolaire Les Bougainvilliers';

interface Client {
  establishment: string;
  logins: Record<string, [string, string]>;
}

async function setup(browser: Browser, base: string): Promise<{ stack: Stack; ctx: Client; states: Record<string, StorageState> }> {
  const stack = await startStack({ workers: 6 });
  stack.tool('sql', "UPDATE platform_applications SET status = 'available' WHERE app_key IN ('nursery', 'primary', 'public_primary', 'secondary', 'higher')");
  const phone = stack.phone();
  const created = stack.tool<{ tenant_id: string; establishment_id: string | null }>('client', 'secondary', 'secondary', phone, 'Awa', 'Demoadmin', 'Demo Client Bougainvilliers', 'Douala', 'Littoral');
  const password = 'Demo-Admin-' + randomBytes(4).toString('hex') + '!';
  await stack.activate(phone, password);
  const token = (await stack.login(phone, password)).token;
  const establishment = created.establishment_id ?? String((await stack.api('GET', '/establishments', undefined, { token })).data[0].id);
  const admin = { login: phone, password, token };
  for (const [first, last, role] of [['Paul', 'Ekane', 'enseignant'], ['Bello', 'Mana', 'sec_censeur'], ['Adama', 'Nana', 'sec_intendant'], ['Ramatou', 'Abdoulaye', 'sec_scolarite']] as const) {
    await stack.user(admin, establishment, first, last, role);
  }
  rename(stack, [['Demo Client Bougainvilliers', CLIENT], ['Demoadmin', 'Ngo Nlend']]);
  const states = { admin: await loginState(browser, stack, base, phone, password, superAdmin) };
  return { stack, ctx: { establishment, logins: { admin: [phone, password] } }, states };
}

const S = suite<Client>(APP.app, setup);

film(APP.app, 'administrateur', async (browser) => {
  const s: DemoSpec = {
    ...APP, profil: 'administrateur', profilLabel: 'Administrateur du client', ordre: 1,
    titre: 'Établissements, applications et utilisateurs',
    description: 'L’administrateur du client crée un établissement, ouvre une application en essai gratuit et donne un rôle à chaque membre du personnel.',
  };
  const p = S.p();
  await shoot(() => Demo.start(browser, p.stack, S.base(), s, p.states.admin!, '/administration'), async (d) => {
    const a = d.app;
    await d.intro();
    await d.say('L’administrateur du client gère tout son groupe scolaire.');
    await d.wait(1500);
    await d.go('/administration/etablissements');
    await d.say('Il crée un nouvel établissement en quelques secondes.');
    await d.click(a.getByRole('button', { name: 'Nouvel établissement' }));
    await d.type(a.locator('#est-name'), 'École maternelle Les Colibris', 40);
    await d.select(a.locator('#est-type'), /aternelle/);
    await d.click(a.getByRole('button', { name: 'Créer l’établissement' }), { load: true });
    await expect(a.getByText(/est créé/)).toBeVisible();
    await d.wait(1200);
    await d.go('/applications');
    await d.say('Il ouvre une application : 90 jours d’essai gratuit.');
    const others = a.locator('li, article, div.card').filter({ hasText: 'École maternelle' }).filter({ has: a.getByRole('button', { name: /^Ouvrir/ }) }).last();
    await d.point(others, 900);
    await d.click(others.getByRole('button', { name: /^Ouvrir/ }).first());
    const confirm = a.getByRole('button', { name: 'Confirmer l\'ouverture' });
    if (await confirm.isVisible().catch(() => false)) await d.click(confirm, { load: true });
    else await d.settle();
    d.poster();
    await d.wait(1800);
    await d.go('/administration/utilisateurs');
    await d.say('Il crée le compte d’un membre du personnel…');
    await d.type(a.locator('#u-ln'), 'Mengue', 50);
    await d.type(a.locator('#u-fn'), 'Rose', 50);
    await d.type(a.locator('#u-ph'), '+237 699 72 18 40', 35);
    await d.click(a.getByRole('button', { name: 'Créer la personne' }), { load: true });
    await d.scroll(-2000, 300);
    await d.say('… puis lui attribue son rôle : ici, enseignante.');
    await d.type(a.locator('#a-q'), 'Mengue', 60);
    await d.click(a.getByRole('button', { name: 'Rechercher' }).or(a.locator('#a-q ~ button')).first(), { load: true });
    await d.click(a.getByRole('button', { name: /MENGUE Rose/ }).first());
    await d.select(a.locator('#a-role'), /^Enseignant/);
    await d.click(a.getByRole('button', { name: 'Attribuer le rôle' }), { load: true });
    await d.scroll(-2000, 300);
    await d.say('Chacun ne voit que les écrans de son rôle.', 2800);
    await d.scroll(700, 1800);
  });
});
