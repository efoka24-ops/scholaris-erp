// Vidéos de démonstration (DEMO-VIDEO) : assemble manifest.json et LISEZMOI.txt dans le dossier des livrables à partir des
// métadonnées écrites par chaque tournage (DEMO_WORK/meta/*.json). Ne garde que les vidéos présentes sur le disque.
//
//   DEMO_OUT=<livrables> DEMO_WORK=<travail> node demo/build-manifest.mjs
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const OUT = process.env.DEMO_OUT;
const WORK = process.env.DEMO_WORK ?? join(tmpdir(), 'scholaris-demos-work');
if (!OUT) throw new Error('DEMO_OUT manquant');

const meta = join(WORK, 'meta');
const items = readdirSync(meta)
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(meta, f), 'utf8')))
  .filter((m) => existsSync(join(OUT, m.fichier)))
  .sort((a, b) => a.ordre - b.ordre);

const manifest = items.map(({ application, application_label, profil, profil_label, titre, description, duree_s, fichier, poster, sous_titres, ordre }) => ({
  application, application_label, profil, profil_label, titre, description, duree_s, fichier, poster, sous_titres, ordre,
}));
writeFileSync(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

const size = (f) => (statSync(join(OUT, f)).size / 1048576).toFixed(1).replace('.', ',');
const lines = [
  'SCHOLARIS · Vidéos de démonstration (site public de TRU GROUP)',
  '',
  `Généré le ${new Date().toLocaleDateString('fr-FR', { timeZone: 'Africa/Douala' })}. ${items.length} vidéos, une par application et par profil.`,
  '',
  'Contenu',
  '- <application>/<profil>.mp4 : vidéo MP4 H.264, 1280×720, 25 i/s, sans son, 45 à 60 s, sous-titres incrustés.',
  '- <application>/<profil>.jpg : image d’aperçu (attribut poster de la balise <video>).',
  '- <application>/<profil>.vtt : sous-titres WebVTT, même texte que l’incrustation (accessibilité, <track kind="captions">).',
  '- manifest.json : liste des vidéos (application, profil, titre, description, durée, fichiers, ordre d’affichage).',
  '',
  'Données : uniquement fictives (établissements, personnes, montants en FCFA inventés), tournées sur une pile de test locale.',
  'Carton de fin : Démo gratuite : TRU GROUP · tru.partners@trugroup.cm · (+237) 678 75 89 76.',
  '',
  'Intégration conseillée :',
  '  <video controls muted playsinline preload="none" poster="ipes/etudiant.jpg">',
  '    <source src="ipes/etudiant.mp4" type="video/mp4">',
  '    <track kind="captions" src="ipes/etudiant.vtt" srclang="fr" label="Français">',
  '  </video>',
  '',
  'Liste',
  ...items.map((m) => `- ${m.fichier} · ${m.application_label} · ${m.profil_label} · ${String(m.duree_s).replace('.', ',')} s · ${size(m.fichier)} Mo`),
  '',
];
writeFileSync(join(OUT, 'LISEZMOI.txt'), lines.join('\r\n'), 'utf8');
console.log(`${items.length} vidéos dans le manifeste.`);
