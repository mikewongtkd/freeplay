<?php
declare(strict_types=1);

function fp_admin_navigation(string $current, ?string $indicator = null, bool $closeTab = false): void
{
    $pages = [
        'dashboard' => ['/index.php', 'Dashboard'],
        'matches' => ['/review/matches.php', 'Match Report'],
        'report' => ['/review/report.php', 'IVR Report'],
        'network' => ['/admin/network/index.php', 'Network Management'],
        'data' => ['/admin/data/index.php', 'Data Management'],
        'pssel' => ['/pssel/index.php', 'PSSEL settings'],
        'tests' => ['/tests/index.php', 'Test Suites'],
    ];
    ?>
    <nav class="navbar navbar-dark bg-dark shadow-sm" aria-label="Administrative navigation">
      <div class="container-fluid d-flex flex-wrap gap-2">
        <a class="navbar-brand me-3" href="/index.php">FreePlay</a>
        <div class="dropdown me-auto">
          <button class="btn btn-outline-light dropdown-toggle" type="button" data-bs-toggle="dropdown" aria-expanded="false" aria-label="Administrative navigation">
            <?= $pages[$current][1] ?? 'Navigation' ?>
          </button>
          <ul class="dropdown-menu">
          <?php foreach ($pages as $key => [$href, $label]): ?>
          <li><a class="dropdown-item<?= $current === $key ? ' active' : '' ?>" href="<?= $href ?>"<?= $current === $key ? ' aria-current="page"' : '' ?>><?= $label ?></a></li>
          <?php endforeach; ?>
          </ul>
        </div>
        <?php if ($closeTab && in_array($current, ['matches','report'], true)): ?>
          <button id="closeReportTab" class="btn btn-sm btn-outline-light d-print-none" type="button">Close ✖</button>
        <?php elseif ($indicator === 'live'): ?>
          <span id="liveCount" class="badge text-bg-secondary">0 LIVE</span>
        <?php elseif ($indicator === 'test-mode'): ?>
          <span id="testMode" class="badge text-bg-secondary">TEST MODE OFF</span>
        <?php endif; ?>
      </div>
    </nav>
    <?php
}
