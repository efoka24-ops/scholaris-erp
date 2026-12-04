<?php

declare(strict_types=1);

/**
 * Semis des vidéos de démonstration (DEMO-VIDEO), dans la base JETABLE de la pile de test : réutilise le semeur des parcours
 * Playwright (fixtures/stack/seed.php, son scénario public « client » crée le client) puis enchaîne ses recettes (traits
 * BuildsIpes…) avec des promotions plus fournies et des noms fictifs crédibles. Affiche le contexte en JSON (dernière ligne).
 *
 *   php demo-seed.php ipes
 *
 * Les arguments transmis à seed.php restent en ASCII (ligne de commande Windows) : les noms accentués sont posés ensuite
 * par rename.php.
 *
 * Aucune donnée réelle : noms inventés, numéros +237 699 7xx xxx réservés aux tests.
 */

$demoScenario = $argv[1] ?? '';
$clients = [
    'ipes' => ['higher', 'higher', 'Institut Superieur Demo IPES', 'Abdoulaye', 'Haman'],
];
if (!isset($clients[$demoScenario])) {
    fwrite(STDERR, "Scénario inconnu : {$demoScenario}\n");
    exit(2);
}
$argv = ['seed.php', 'client', ...$clients[$demoScenario]];
ob_start();
require dirname(__DIR__) . '/fixtures/stack/seed.php';
ob_end_clean();
/** @var array<string, mixed> $result */
/** @var object $seeder */
$ctx = $result;

/** Exécute une recette du semeur (méthodes protégées comprises) avec le contexte par référence. */
$run = static function (Closure $fn) use ($seeder): mixed {
    return Closure::bind($fn, $seeder, get_class($seeder))();
};

if ($demoScenario === 'ipes') {
    $run(function () use (&$ctx): void {
        $this->buildAcademic($ctx, 'lmd', 'ESG', 'CF', 'Comptabilité et finance');
        $this->staff($ctx);
        $this->curriculum($ctx);
        $this->feeCatalog($ctx);
        $y = self::startYear();
        $this->as($ctx, 'compta', 'POST', '/higher/billing/fee-grids', [
            'academic_year_id' => $ctx['year'], 'school_id' => $ctx['org']['school'], 'program_id' => $ctx['org']['program'], 'level_id' => $ctx['org']['l1'],
            'study_mode' => 'day', 'label' => 'Licence 1, cours du jour', 'start_year' => $y,
            'fees' => [['fee_code' => 'hi.inscription', 'amount_xaf' => 50000], ['fee_code' => 'hi.pension', 'amount_xaf' => 450000]],
        ], 201);

        // Une étudiante inscrite, réglée en partie, validée ; compte personnel par SMS.
        $enrol = function (string $first, string $last, int $paid, string $channel, bool $validate, bool $link) use (&$ctx): array {
            $application = $this->application($ctx, $first, $last);
            $this->admit($ctx, (string) $application['id']);
            $enrolment = $this->as($ctx, 'scol', 'POST', '/higher/enrolments', ['application_id' => $application['id'], 'group_id' => $ctx['org']['g1']])['data'];
            $person = (string) $enrolment['person_id'];
            $account = $this->as($ctx, 'compta', 'POST', '/higher/billing/accounts', [
                'person_id' => $person, 'academic_year_id' => $ctx['year'], 'school_id' => $ctx['org']['school'], 'program_id' => $ctx['org']['program'],
                'level_id' => $ctx['org']['l1'], 'study_mode' => 'day',
            ], 201)['data'];
            if ($paid > 0) {
                $ref = strtoupper(substr($channel, 0, 2)) . '-' . substr(md5($person), 0, 8);
                // Espèces : encaissées par le caissier (permission billing.cash) ; mobile money : saisi par le comptable.
                $this->as($ctx, $channel === 'cash' ? 'caisse' : 'compta', 'POST', '/higher/billing/accounts/' . $account['id'] . '/payments', [
                    'amount_xaf' => $paid, 'channel' => $channel, 'external_reference' => $ref,
                ], 201, ['Idempotency-Key' => 'demo-' . $account['id']]);
            }
            $validated = $enrolment;
            $ok = false;
            if ($validate) {
                [$status, $body] = $this->try($ctx, 'scol', 'POST', '/higher/enrolments/' . $enrolment['id'] . '/validate', []);
                if ($status < 300) {
                    $validated = $body['data'] ?? $enrolment;
                    $ok = true;
                }
            }
            if ($link) {
                $this->as($ctx, 'scol', 'PATCH', '/people/' . $person, ['birth_date' => (self::startYear() - 19 - strlen($first) % 3) . '-0' . (1 + strlen($last) % 9) . '-1' . (strlen($first) % 9)]);
                $this->try($ctx, 'scol', 'POST', '/higher/enrolments/' . $enrolment['id'] . '/link', []);
            }

            return ['person' => $person, 'application' => (string) $application['id'], 'enrolment' => $validated, 'account' => (string) $account['id'], 'validated' => $ok];
        };

        $marie = $enrol('Marie', 'Ngono', 200000, 'orange_money', true, false);
        $ctx['student'] = $marie;
        $stmt = $this->pdo()->prepare('SELECT phone FROM users WHERE person_id = ?');
        $stmt->execute([$marie['person']]);
        $studentPhone = (string) $stmt->fetchColumn();
        $this->assignRole($ctx, $marie['person'], 'apprenant', 'establishment');
        $studentPassword = 'Demo-Etudiante-' . substr(md5($studentPhone), 0, 6) . '!';
        $this->activate($studentPhone, $studentPassword);
        $ctx['logins']['student'] = [$studentPhone, $studentPassword];
        // Séance d'appel, cahier de textes (recette réelle) : la promotion ne compte encore que Marie.
        $this->teaching($ctx);

        // Le reste de la promotion : paiements variés (Orange Money, MTN MoMo), quelques dossiers en attente.
        $others = [
            ['Junior', 'Kamga', 500000, 'mtn_momo', true], ['Aïcha', 'Bello', 350000, 'orange_money', true], ['Brice', 'Tchinda', 50000, 'orange_money', true],
            ['Sandrine', 'Atangana', 500000, 'orange_money', true], ['Ibrahim', 'Moussa', 275000, 'mtn_momo', true], ['Carine', 'Fouda', 125000, 'mtn_momo', true],
            ['Hervé', 'Ndongo', 0, 'orange_money', false], ['Laure', 'Mvogo', 450000, 'orange_money', true], ['Fadimatou', 'Hamadou', 100000, 'mtn_momo', true],
        ];
        $ctx['others'] = [];
        foreach ($others as [$first, $last, $paid, $channel, $validate]) {
            $ctx['others'][$first] = $enrol($first, $last, $paid, $channel, $validate, true);
        }
        // Candidatures reçues, pas encore étudiées.
        $ctx['pending'] = [];
        foreach ([['Rosine', 'Ebongue'], ['Samuel', 'Djoumessi'], ['Nafissatou', 'Adamou']] as [$first, $last]) {
            $ctx['pending'][$first] = (string) $this->application($ctx, $first, $last)['id'];
        }
        // Rosine est admise par le directeur d'école : la scolarité l'inscrit à l'écran.
        $this->admit($ctx, $ctx['pending']['Rosine']);

        // Notes de huit EC sur neuf (BUR reste à saisir à l'écran), toute la promotion, validées et verrouillées.
        $notes = self::marieNotes();
        $people = [$marie['person'] => 0];
        $i = 1;
        foreach ($ctx['others'] as $s) {
            if (!$s['validated']) {
                continue;
            }
            $people[$s['person']] = $i++;
        }
        $this->try($ctx, 'admin', 'POST', '/staff', ['person_id' => $ctx['people']['prof'], 'kind' => 'permanent']);
        foreach ($notes as $ec => $marieNotes) {
            $element = $ctx['curriculum']['elements'][$ec];
            $this->try($ctx, 'chef', 'POST', '/higher/teaching/assignments', [
                'person_id' => $ctx['people']['prof'], 'curriculum_id' => $ctx['curriculum']['id'], 'element_id' => $element,
                'group_id' => $ctx['org']['g1'], 'session_kind' => 'cm', 'planned_minutes' => 60 * 60,
            ]);
            if ($ec === 'BUR') {
                // Créneau de Bureautique aujourd'hui à 10 h 15 : l'enseignant y fait l'appel à l'écran.
                $list = $this->as($ctx, 'chef', 'GET', '/higher/teaching/assignments?per_page=100');
                foreach ((array) ($list['data'] ?? $list) as $a) {
                    if (is_array($a) && ($a['element_id'] ?? null) === $element && ($a['person_id'] ?? null) === $ctx['people']['prof']) {
                        $this->try($ctx, 'chef', 'POST', '/higher/timetable/entries', [
                            'assignment_id' => $a['id'], 'weekday' => (int) date('N', (int) strtotime($this->stackDay())), 'start_time' => '10:15', 'end_time' => '12:15',
                            'valid_from' => self::day('-14 days'),
                        ]);
                        break;
                    }
                }
                continue;
            }
            foreach (['cc', 'exam'] as $k => $kind) {
                $marks = [];
                foreach ($people as $person => $n) {
                    $score = $n === 0 ? $marieNotes[$k] : max(4, min(18.5, round((7 + (($n * 37 + strlen($ec) * 11 + $k * 5) % 23) / 2) * 2) / 2));
                    $marks[] = ['person_id' => $person, 'score' => $score];
                }
                $id = (string) $this->res($ctx, 'prof', 'POST', '/higher/grade-assessments', ['curriculum_id' => $ctx['curriculum']['id'], 'element_id' => $element, 'kind' => $kind])['id'];
                // Seuls les étudiants de la feuille de l'évaluation (inscription validée et rattachée au groupe) reçoivent une note.
                $roster = (string) json_encode($this->as($ctx, 'prof', 'GET', '/higher/grade-assessments/' . $id . '/marks'));
                $marks = array_values(array_filter($marks, static fn (array $m): bool => str_contains($roster, $m['person_id'])));
                $this->as($ctx, 'prof', 'PUT', '/higher/grade-assessments/' . $id . '/marks', ['marks' => $marks]);
                $this->as($ctx, 'prof', 'POST', '/higher/grade-assessments/' . $id . '/submit');
                $this->as($ctx, 'chef', 'POST', '/higher/grade-assessments/' . $id . '/validate');
                [$status] = $this->try($ctx, 'chef', 'POST', '/higher/grade-assessments/' . $id . '/lock');
                if ($status >= 300) {
                    $this->recent2fa($ctx, 'chef');
                    $this->as($ctx, 'chef', 'POST', '/higher/grade-assessments/' . $id . '/lock');
                }
            }
        }
        $this->actor($ctx, 'jury', 'Paul', 'Wandji', [['higher_jury', 'structure', $ctx['org']['program']]]);
        $jury = $this->res($ctx, 'chef', 'POST', '/higher/deliberation/juries', [
            'structure_id' => $ctx['org']['g1'], 'period_id' => 'S1', 'period_label' => 'Semestre 1', 'academic_year_id' => $ctx['year'],
            'exam_session' => 'normal', 'president_person_id' => $ctx['people']['dir'],
            'members' => [$ctx['people']['dir'], $ctx['people']['chef'], $ctx['people']['jury']], 'quorum_min' => 2,
        ], 201);
        $ctx['jury'] = (string) $jury['id'];
        $ctx = $this->withSecrets($ctx);
    });
}

echo json_encode($ctx, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PARTIAL_OUTPUT_ON_ERROR), "\n";
