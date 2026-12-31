<?php
declare(strict_types=1);
require_once __DIR__.'/settings.php';
require_once dirname(__DIR__).'/admin/data/common.php';
require_once dirname(__DIR__).'/includes/admin-navigation.php';
header('Cache-Control: no-store');
header('Referrer-Policy: same-origin');
ini_set('session.use_strict_mode','1');
session_name('freeplay_pssel_settings');
session_set_cookie_params(['httponly'=>true,'samesite'=>'Strict','secure'=>!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS']!=='off','path'=>'/pssel/']);
session_start();
$_SESSION['csrf']??=bin2hex(random_bytes(32));
$error=null;$loaded=null;$authorized=false;$notice=$_SESSION['pssel_notice']??null;unset($_SESSION['pssel_notice']);
$values=[];$adapters=[];$posted=false;
$tokenRequest=in_array($_POST['action']??'', ['read-token','generate-token'],true);
$categories=[
    'general'=>['General',['enabled','outboxPath']],
    'network'=>['Network',['host','port','healthHost','healthPort','tcp','udp','ingestionUrl','publicReviewOrigin','sourceIdleMs']],
    'message-format'=>['Message Format',['adapter','inputProfile']],
    'message-limits'=>['Message Limits',['maxPending','maxRecordBytes','maxSources','maxBufferedRecords','intakeMaxPending','maxRequestBytes']],
    'pss-laptop-bindings'=>['PSS laptop bindings',[]],
    'sse-stream-limits'=>['SSE stream limits',[]],
];
$activeCategory=is_string($_POST['category']??null) && isset($categories[$_POST['category']])?$_POST['category']:'general';
try {
    $loaded=pssel_load_settings();$conf=$loaded['config'];$authorized=management_authorized($conf);
    if (($_SERVER['REQUEST_METHOD']??'GET')==='POST') {
        $posted=true;
        if (!management_csrf()) {http_response_code(403);throw new RuntimeException('The form expired or its security token is invalid. Reload the page and try again.');}
        $action=$_POST['action']??'';
        if ($action==='login') {
            if (!is_string($_POST['password']??null) || !password_verify($_POST['password'],$conf['adminPass'])) {http_response_code(401);throw new RuntimeException('The administrator password did not match.');}
            session_regenerate_id(true);$_SESSION['admin_hash']=hash('sha256',$conf['adminPass']);$_SESSION['csrf']=bin2hex(random_bytes(32));
            header('Location: /pssel/index.php',true,303);exit;
        }
        if ($action==='logout') {unset($_SESSION['admin_hash'],$_SESSION['pssel_generated']);session_regenerate_id(true);$_SESSION['csrf']=bin2hex(random_bytes(32));header('Location: /pssel/index.php',true,303);exit;}
        if (!$authorized) {http_response_code(401);throw new RuntimeException('Administrator login is required.');}
        if ($tokenRequest) {
            if (!is_string($_POST['revision']??null) || !hash_equals($loaded['revision'],$_POST['revision'])) {http_response_code(409);throw new RuntimeException('Configuration changed. Reload the settings page before managing the token.');}
            $token=$action==='generate-token'?bin2hex(random_bytes(32)):($loaded['settings']['token']??'');
            if (!is_string($token)) $token='';
            header('Content-Type: application/json; charset=utf-8');
            echo json_encode(['ok'=>true,'token'=>$token],JSON_THROW_ON_ERROR);exit;
        }
        if ($action!=='save') throw new InvalidArgumentException('Unsupported settings action.');
        $adapters=pssel_adapter_choices(null,$loaded);
        $settings=pssel_validate_settings($_POST,$loaded['settings'],$adapters);
        $revision=pssel_text($_POST['revision']??'','Configuration revision',128);
        pssel_save_settings($loaded,$settings,$revision);
        unset($_SESSION['pssel_generated']);
        $_SESSION['pssel_notice']='PSSEL settings saved. Restart ingestion and the separate PSSEL receiver to apply them.';
        header('Location: /pssel/index.php#'.$activeCategory,true,303);exit;
    }
} catch (Throwable $exception) {
    if ($exception instanceof JsonException) $error='The configuration contains invalid JSON. Correct it before saving; it has not been replaced with defaults.';
    else $error=$exception->getMessage();
    error_log('PSSEL settings: '.$exception->getMessage());
    if ($tokenRequest) {
        if (http_response_code()===false || http_response_code()<400) http_response_code(400);
        header('Content-Type: application/json; charset=utf-8');echo json_encode(['ok'=>false,'error'=>$error],JSON_THROW_ON_ERROR);exit;
    }
}
if ($loaded!==null && $authorized) {
    try {
        $adapters=$adapters?:pssel_adapter_choices(null,$loaded);$values=$loaded['settings'];
        if ($posted && is_array($_POST['settings']??null)) {
            foreach (pssel_settings_schema() as $key=>$field) $values[$key]=$field[1]==='toggle'?($_POST['settings'][$key]??'0')==='1':(is_string($_POST['settings'][$key]??null)?$_POST['settings'][$key]:$values[$key]);
            foreach (pssel_stream_schema() as $key=>$field) if (is_string($_POST['stream'][$key]??null)) $values['stream'][$key]=$_POST['stream'][$key];
            if (is_array($_POST['bindings']??null)) {
                $values['bindings']=$_POST['bindings'];
                foreach ($values['bindings'] as &$binding) if (is_array($binding)) $binding['current']=($binding['current']??null)==='1';
                unset($binding);
            }
        }
        $hasToken=is_string($loaded['settings']['token']??null) && trim($loaded['settings']['token'])!=='';
        $tokenValue=$posted && is_string($_POST['settings']['token']??null)?$_POST['settings']['token']:'';
        $tokenIsSet=$hasToken || $tokenValue!=='';
    } catch (Throwable $exception) {$error=$exception->getMessage();$loaded=null;}
}
function pssel_render_field(string $key,array $definition,mixed $value,array $adapters,string $group='settings'): void
{
    [$label,$type,,$description]=$definition;
    $id='pssel-'.$group.'-'.$key;$name=$group.'['.$key.']';$value=is_scalar($value)?(string)$value:'';
    ?>
    <div class="col-12 col-md-6">
    <?php if ($type==='toggle'): ?>
      <div class="form-check form-switch"><input class="form-check-input" role="switch" type="checkbox" id="<?= management_escape($id) ?>" name="<?= management_escape($name) ?>" value="1" <?= in_array($value,['1','true'],true)?'checked':'' ?> aria-describedby="<?= management_escape($id) ?>-help"><label class="form-check-label fw-semibold" for="<?= management_escape($id) ?>"><?= management_escape($label) ?></label></div>
    <?php else: ?>
      <label class="form-label fw-semibold" for="<?= management_escape($id) ?>"><?= management_escape($label) ?></label>
      <?php if (in_array($type,['adapter','profile'],true)): ?>
        <?php $choices=$type==='adapter'?([''=>'Automatic identification']+array_combine($adapters,$adapters)):['auto'=>'auto — identify the first TCP record','tcp_text'=>'tcp_text — native semicolon text','wrapper_ndjson'=>'wrapper_ndjson — capture JSON lines']; ?>
        <select id="<?= management_escape($id) ?>" name="<?= management_escape($name) ?>" class="form-select" aria-describedby="<?= management_escape($id) ?>-help">
          <?php if (!array_key_exists($value,$choices)): ?><option value="<?= management_escape($value) ?>" selected disabled>Unsupported value: <?= management_escape($value) ?></option><?php endif; ?>
          <?php foreach ($choices as $option=>$text): ?><option value="<?= management_escape($option) ?>" <?= (string)$option===$value?'selected':'' ?>><?= management_escape($text) ?></option><?php endforeach; ?>
        </select>
      <?php else: ?>
        <input id="<?= management_escape($id) ?>" name="<?= management_escape($name) ?>" class="form-control" type="<?= in_array($type,['integer','port'],true)?'number':(in_array($type,['endpoint','origin'],true)?'url':'text') ?>" value="<?= management_escape($value) ?>" <?= in_array($type,['integer','port'],true)?'min="1" step="1" max="'.($type==='port'?'65535':'2147483647').'" required':(in_array($type,['endpoint','origin'],true)?'':'required') ?> aria-describedby="<?= management_escape($id) ?>-help">
      <?php endif; ?>
    <?php endif; ?>
      <div class="form-text" id="<?= management_escape($id) ?>-help"><?= management_escape($description) ?></div>
    </div>
    <?php
}
function pssel_binding_row(int|string $index,array $binding): void
{
    $prefix='bindings['.$index.']';
    $scalar=static fn($key,$default='')=>is_scalar($binding[$key]??$default)?(string)($binding[$key]??$default):'';
    ?>
    <tr>
      <td><input class="form-control form-control-sm" aria-label="Source ID" name="<?= management_escape($prefix) ?>[sourceId]" value="<?= management_escape($scalar('sourceId')) ?>" maxlength="256"></td>
      <td><input class="form-control form-control-sm" aria-label="PSS laptop IP address" name="<?= management_escape($prefix) ?>[address]" value="<?= management_escape($scalar('address')) ?>" maxlength="64"></td>
      <td><select class="form-select form-select-sm" aria-label="Ring number" name="<?= management_escape($prefix) ?>[ring]" ><?php for ($r=1;$r<=14;$r++): ?><option value="<?= $r ?>" <?= $scalar('ring','1')===(string)$r?'selected':'' ?>><?= $r ?></option><?php endfor; ?></select></td>
      <td><input class="form-control form-control-sm" aria-label="Mapping version" name="<?= management_escape($prefix) ?>[mappingVersion]" value="<?= management_escape($scalar('mappingVersion','1')) ?>" inputmode="numeric" pattern="[1-9][0-9]*" maxlength="32"></td>
      <td><div class="form-check form-switch"><input type="checkbox" role="switch" class="form-check-input" aria-label="Current binding" name="<?= management_escape($prefix) ?>[current]" value="1" <?= ($binding['current']??true)?'checked':'' ?>></div></td>
      <td><button type="button" class="btn btn-sm btn-outline-danger" data-remove-binding>Remove</button></td>
    </tr>
    <?php
}
?>
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>PSSEL settings · FreePlay</title><link rel="stylesheet" href="/vendor/bootstrap/5.3.3/css/bootstrap.min.css"><link rel="stylesheet" href="/vendor/fontawesome-free/7.3.0/css/all.min.css"></head>
<body class="bg-body-tertiary">
<?php fp_admin_navigation('pssel'); ?>
<main class="container py-4">
  <div class="d-flex justify-content-between align-items-start gap-3"><div><h1 class="h3">PSSEL settings</h1><p class="text-secondary">Advanced settings for scoring-system input, delivery to ingestion, and live review events.</p></div>
    <?php if ($authorized && ($conf['adminPass']??'')!==''): ?><form method="post"><input type="hidden" name="csrf" value="<?= management_escape($_SESSION['csrf']) ?>"><button class="btn btn-outline-secondary" name="action" value="logout">Sign out</button></form><?php endif; ?>
  </div>
  <?php if ($error!==null): ?><div class="alert alert-danger" role="alert"><?= management_escape($error) ?></div><?php endif; ?>
  <?php if ($notice!==null): ?><div class="alert alert-success" role="status"><?= management_escape($notice) ?></div><?php endif; ?>
  <?php if ($loaded!==null && !$authorized): ?>
    <section class="card shadow-sm"><div class="card-body"><h2 class="h5">Administrator login</h2><p>Use the administrator password configured in FreePlay.</p><form method="post"><input type="hidden" name="csrf" value="<?= management_escape($_SESSION['csrf']) ?>"><input type="hidden" name="action" value="login"><label class="form-label" for="adminPassword">Password</label><input id="adminPassword" name="password" class="form-control mb-3" type="password" autocomplete="current-password" required><button class="btn btn-primary" type="submit">Sign in</button></form></div></section>
  <?php elseif ($loaded!==null): ?>
    <?php if (($conf['adminPass']??'')===''): ?><div class="alert alert-warning" role="alert">No administrator password is configured. Anyone who can reach this page can change these settings. Set <code>fpConf.adminPass</code> to a PHP <code>password_hash</code> to require login.</div><?php endif; ?>
    <form method="post" id="psselSettingsForm">
      <input type="hidden" name="action" value="save"><input type="hidden" name="csrf" value="<?= management_escape($_SESSION['csrf']) ?>"><input type="hidden" name="revision" value="<?= management_escape($posted && is_string($_POST['revision']??null)?$_POST['revision']:$loaded['revision']) ?>">
      <input type="hidden" name="category" id="psselActiveCategory" value="<?= management_escape($activeCategory) ?>">
      <ul class="nav nav-pills flex-wrap gap-2 mb-3" id="psselSettingsTabs" role="tablist" aria-label="PSSEL settings categories">
        <?php foreach ($categories as $category=>[$label]): ?>
          <li class="nav-item" role="presentation"><button class="nav-link<?= $category===$activeCategory?' active':'' ?>" id="pssel-<?= $category ?>-tab" data-bs-toggle="pill" data-bs-target="#pssel-<?= $category ?>" type="button" role="tab" aria-controls="pssel-<?= $category ?>" aria-selected="<?= $category===$activeCategory?'true':'false' ?>"><?= management_escape($label) ?></button></li>
        <?php endforeach; ?>
      </ul>
      <div class="tab-content">
      <?php $schema=pssel_settings_schema(); foreach ($categories as $category=>[$label,$fields]): ?>
        <section class="tab-pane fade<?= $category===$activeCategory?' show active':'' ?>" id="pssel-<?= $category ?>" role="tabpanel" aria-labelledby="pssel-<?= $category ?>-tab" tabindex="0">
          <?php if ($fields || $category==='network'): ?>
          <div class="card shadow-sm mb-3"><div class="card-body">
            <h2 class="h5 mb-3"><?= management_escape($label) ?></h2>
            <div class="row g-3">
              <?php foreach ($fields as $key) pssel_render_field($key,$schema[$key],$values[$key]??null,$adapters); ?>
              <?php if ($category==='network'): ?>
                <div class="col-12">
                  <label class="form-label fw-semibold" for="pssel-token">Shared service token</label>
                  <input id="psselTokenValue" type="hidden" name="settings[token]" value="<?= management_escape($tokenValue) ?>">
                  <div class="d-flex flex-wrap gap-2 align-items-center">
                    <input id="pssel-token" class="form-control font-monospace flex-grow-1" style="flex-basis:20rem" type="text" value="<?= $tokenIsSet?str_repeat('*',32):'' ?>" readonly autocomplete="off" data-token-set="<?= $tokenIsSet?'1':'0' ?>" aria-describedby="pssel-token-help psselTokenStatus">
                    <div class="d-flex flex-wrap gap-2">
                      <button id="showPsselToken" type="button" class="btn btn-outline-secondary<?= $tokenIsSet?'':' d-none' ?>" aria-pressed="false" <?= $tokenIsSet?'':'hidden' ?>><i class="fa-solid fa-eye" aria-hidden="true"></i> <span>Show token</span></button>
                      <button id="copyPsselToken" type="button" class="btn btn-outline-secondary" <?= $tokenIsSet?'':'disabled' ?>><i class="fa-solid fa-copy" aria-hidden="true"></i> Copy token</button>
                      <button id="generatePsselToken" type="button" class="btn btn-outline-primary"><i class="fa-solid fa-rotate-right" aria-hidden="true"></i> <span><?= $tokenIsSet?'Regenerate token':'Generate token' ?></span></button>
                    </div>
                  </div>
                  <div id="pssel-token-help" class="form-text">Tokens contain 32 cryptographically random bytes encoded as 64 hex characters. Both processes must read the same token. A generated replacement is stored only when you save PSSEL settings.</div>
                  <div id="psselTokenStatus" class="form-text" role="status" aria-live="polite"><?= $tokenValue!==''?'A replacement token is pending. Save settings to apply it.':($hasToken?'The saved token is masked.':'No token is saved. Generate one here, or saving settings will create one automatically.') ?></div>
                </div>
              <?php endif; ?>
            </div>
          </div></div>
          <?php endif; ?>
          <?php if ($category==='pss-laptop-bindings'): ?>
            <div class="card shadow-sm mb-3"><div class="card-body"><h2 class="h5">PSS laptop bindings</h2><p class="small text-secondary">Use the Windows PSS laptop IP, not the reviewer laptop. Source ID is a stable name you assign. Each current IP and ring must be unique. For reassignment, retain the previous row with Current off and add a new mapping version so queued events can still be validated.</p>
              <div class="table-responsive"><table class="table align-middle"><thead><tr><th scope="col">Source ID</th><th scope="col">Laptop IP</th><th scope="col">Ring</th><th scope="col">Version</th><th scope="col">Current</th><th scope="col">Action</th></tr></thead><tbody id="psselBindingRows"><?php foreach (array_values($values['bindings']) as $index=>$binding) if (is_array($binding)) pssel_binding_row($index,$binding); ?></tbody></table></div>
              <button type="button" class="btn btn-outline-primary" id="addPsselBinding">Add laptop binding</button>
            </div></div>
          <?php elseif ($category==='sse-stream-limits'): ?>
            <div class="card shadow-sm mb-3"><div class="card-body"><h2 class="h5 mb-3">SSE stream limits</h2><div class="row g-3"><?php foreach (pssel_stream_schema() as $key=>$definition) pssel_render_field($key,$definition,$values['stream'][$key]??null,$adapters,'stream'); ?></div></div></div>
          <?php endif; ?>
        </section>
      <?php endforeach; ?>
      </div>
      <div class="d-flex align-items-center flex-wrap gap-3 mt-3"><button class="btn btn-primary" type="submit">Save PSSEL settings</button><span class="small text-secondary">Saves settings from all categories.</span></div>
    </form>
    <div class="modal fade" id="psselTokenConfirm" tabindex="-1" aria-labelledby="psselTokenConfirmTitle" aria-describedby="psselTokenConfirmDescription" aria-hidden="true">
      <div class="modal-dialog"><div class="modal-content">
        <div class="modal-header"><h2 class="modal-title fs-5" id="psselTokenConfirmTitle">Regenerate service token?</h2><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Cancel"></button></div>
        <div class="modal-body" id="psselTokenConfirmDescription">The current token will be replaced by a new token when you save PSSEL settings. Restart ingestion and the PSSEL receiver after saving so both use the new token.</div>
        <div class="modal-footer"><button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button><button id="confirmPsselToken" type="button" class="btn btn-danger"><i class="fa-solid fa-rotate-right" aria-hidden="true"></i> Regenerate token</button></div>
      </div></div>
    </div>
    <template id="psselBindingTemplate"><?php pssel_binding_row('__INDEX__',[]); ?></template>
  <?php endif; ?>
</main>
<script src="/vendor/bootstrap/5.3.3/js/bootstrap.bundle.min.js"></script><script src="/pssel/token.js" defer></script><script src="/pssel/settings.js" defer></script>
</body></html>
