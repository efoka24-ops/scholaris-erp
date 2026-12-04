<?php

declare(strict_types=1);

/**
 * Vidéos de démonstration (DEMO-VIDEO) : remplace, dans la base JETABLE de la pile de test (E2E_DIR), les noms techniques des
 * semis (« Fictif-Proviseur », « École fictive … de Recette ») par des noms fictifs crédibles pour un visiteur du site public.
 * Toutes les colonnes de texte de toutes les tables sont traitées, en casse d'origine, minuscules et majuscules.
 *
 *   php rename.php <fichier JSON [[ancien, nouveau], …]>
 *
 * Aucune donnée réelle : les noms de remplacement sont inventés. Ne s'exécute que sur la base SQLite de la pile de test.
 */

/** @var Scholaris\Core\Kernel $kernel */
$kernel = require dirname(__DIR__) . '/fixtures/stack/boot.php';
$pdo = $kernel->container()->get(Scholaris\Core\Database\ConnectionFactory::class)->pdo();

$pairs = json_decode((string) file_get_contents($argv[1] ?? ''), true, 512, JSON_THROW_ON_ERROR);
$all = [];
foreach ($pairs as [$old, $new]) {
    $all[$old] = $new;
    $all[mb_strtolower($old)] = mb_strtolower($new);
    $all[mb_strtoupper($old)] = mb_strtoupper($new);
}

$changed = 0;
$tables = $pdo->query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")->fetchAll(PDO::FETCH_COLUMN);
$pdo->beginTransaction();
foreach ($tables as $table) {
    $columns = $pdo->query('PRAGMA table_info("' . $table . '")')->fetchAll(PDO::FETCH_ASSOC);
    foreach ($columns as $col) {
        $type = strtoupper((string) $col['type']);
        if ($type !== '' && !str_contains($type, 'CHAR') && !str_contains($type, 'TEXT') && !str_contains($type, 'CLOB') && !str_contains($type, 'JSON')) {
            continue;
        }
        $name = '"' . $col['name'] . '"';
        foreach ($all as $old => $new) {
            $stmt = $pdo->prepare("UPDATE \"{$table}\" SET {$name} = REPLACE({$name}, ?, ?) WHERE {$name} LIKE ?");
            try {
                $stmt->execute([$old, $new, '%' . $old . '%']);
                $changed += $stmt->rowCount();
            } catch (PDOException) {
                // Colonne sous contrainte (unicité, clé) : laissée telle quelle.
            }
        }
    }
}
$pdo->commit();
echo json_encode(['changed' => $changed]), "\n";
