/* ============================================================
 * RLS Uploader — PWA app logic (Cloudflare Pages)
 * Uploads files into the SAME Drive structure as the RLS GAS app:
 *   Root/Grade/Subject[/subfolder]         (school files)
 *   Root/GradeL/Subject[/subfolder]        (language branch)
 *   Root/Print Request/<name>              (print requests)
 * Talks to Google Apps Script (doPost JSON API) + Drive resumable
 * uploads directly from the browser (chunked, resumable, retried).
 * ============================================================ */

'use strict';

let GAS_URL = 'https://script.google.com/macros/s/AKfycbxzKydDsUXY3rpNPCQZ7bLOlHTP8PVLGoSwWFMGuwRGqiiahCQsDDu1RZj98vUm_Yo62w/exec';
/* ── LAN (PC bridge) destinations: TeacherFiles + SchoolFiles ─────────── */
const GAS_URL_DEFAULT = GAS_URL;
const LS_GASURL  = 'rls_pwa_gasurl_v1';
const LS_SERVERS = 'rls_pwa_servers_v1';
const LS_TOKEN   = 'rls_pwa_token_v1';
const LS_ACTSRV  = 'rls_pwa_actsrv_v1';
const DEFAULT_TOKEN = 'RLS-MUIB-2026';
const LS_OTA = 'rls-ota-codes';
const SRV_DEF_TF = 'teacherfiles';
const SRV_DEF_SF = 'schoolfiles';
function defaultServers() {
  if (location.protocol !== 'https:' && location.origin.indexOf('http') === 0 && location.port) {
    return [{ name: 'This PC', url: location.origin, teacherFolder: SRV_DEF_TF, schoolFolder: SRV_DEF_SF }];
  }
  /* v1.4.2 — the default PC is the school bridge's REAL address.
   * rls.local needs mDNS, which many Android phones cannot resolve —
   * the plain IP just works. */
  return [{ name: 'School PC', url: 'http://192.168.1.220:8080', teacherFolder: SRV_DEF_TF, schoolFolder: SRV_DEF_SF }];
}
function loadServers() {
  try {
    const v = JSON.parse(localStorage.getItem(LS_SERVERS) || 'null');
    if (Array.isArray(v) && v.length) {
      return v.filter((s) => s && s.url)
        .map((s) => ({
          name: String(s.name || 'PC').slice(0, 30),
          url: String(s.url).replace(/\/+$/, ''),
          teacherFolder: String(s.teacherFolder || SRV_DEF_TF).replace(/[\\/:*?"<>|]/g, '').trim() || SRV_DEF_TF,
          schoolFolder: String(s.schoolFolder || SRV_DEF_SF).replace(/[\\/:*?"<>|]/g, '').trim() || SRV_DEF_SF
        }));
    }
  } catch (e) {}
  return defaultServers();
}
function folderForServer(url, root) {
  const s = SERVERS.find((x) => x.url === url) || SERVERS.find((x) => x.url === ACTIVE_SERVER) || {};
  const v = root === 'school' ? s.schoolFolder : s.teacherFolder;
  return (v || '').replace(/[\\/:*?"<>|]/g, '').trim() || (root === 'school' ? SRV_DEF_SF : SRV_DEF_TF);
}
function saveServers(arr) { try { localStorage.setItem(LS_SERVERS, JSON.stringify(arr.slice(0, 8))); } catch (e) {} }
let SERVERS = loadServers();
let ACTIVE_SERVER = (function () {
  try {
    const v = localStorage.getItem(LS_ACTSRV);
    if (v && SERVERS.some((s) => s.url === v)) return v;
  } catch (e) {}
  return SERVERS[0] ? SERVERS[0].url : '';
})();
function loadToken() { try { return localStorage.getItem(LS_TOKEN) || DEFAULT_TOKEN; } catch (e) { return DEFAULT_TOKEN; } }
function saveToken(v) { try { localStorage.setItem(LS_TOKEN, v || DEFAULT_TOKEN); } catch (e) {} }
let TOKEN = loadToken();
function loadGasUrl() {
  try {
    const v = localStorage.getItem(LS_GASURL);
    return (v && /^https:\/\/script\.google\.com\//.test(v)) ? v : GAS_URL_DEFAULT;
  } catch (e) { return GAS_URL_DEFAULT; }
}
function saveGasUrl(v) { try { localStorage.setItem(LS_GASURL, v || ''); } catch (e) {} }
function loadTeacher() {
  try { return localStorage.getItem(LS_TEACHER) || localStorage.getItem(LS_PRINTER) || ''; } catch (e) { return ''; }
}
function saveTeacher(v) {
  try { localStorage.setItem(LS_TEACHER, v); localStorage.setItem(LS_PRINTER, v); } catch (e) {}
}
function activeServer() {
  return SERVERS.find((s) => s.url === ACTIVE_SERVER) || SERVERS[0] || { name: '?', url: '' };
}


const CHUNK_SIZE      = 5 * 1024 * 1024;   // 5 MB per chunk
const MAX_RETRY       = 4;
const FALLBACK_MAX    = 15 * 1024 * 1024;  // base64 fallback for files up to 15 MB
const EXAMPLE_FILENAME = 'myfile.pdf';
const DEFAULT_SUBFOLDERS = ['Homework', 'Exams', 'Quizzes', 'Notes', 'Projects'];
const RECENT_MAX = 8;

const LS_LASTPICK   = 'rls_pwa_lastpick_v1';
const LS_RECENT     = 'rls_pwa_recent_v1';
const LS_SUBFOLDERS = 'rls_pwa_subfolders_v1';
const LS_SUFFIX     = 'rls_pwa_suffix_v1';
const LS_LANG       = 'rls_pwa_lang_v1';
const LS_THEME      = 'rls_pwa_theme_v1';
const LS_MODE       = 'rls_pwa_mode_v1';
const LS_TEACHER    = 'rls_pwa_teacher_v1';   /* was missing: saveTeacher() silently threw and never saved */
const LS_PRINTER    = 'rls_pwa_printer_v1';
const LS_BANNERS    = 'rls_pwa_banners_v1';
const LS_SORT       = 'rls_pwa_sort_v1';      /* 'desc' (newest first) | 'asc' */
const LS_SECTIONS   = 'rls_pwa_sections_v1';  /* remembered open/closed file lists */
const LS_DONE       = 'rls_done_uploads_v1';  /* recent successful uploads (dup guard) */
const APP_VERSION   = '5.2.0';
const LS_PORTAL     = 'rls_pwa_portal_v1';
const PORTAL_URL_DEFAULT = 'https://script.google.com/macros/s/AKfycbxoZNksqNVsTboElZpMpdEDBo07Z-qI7bw0r99HELSzr37xHp3eOvvPP_aZs5F3MIbx/exec?view=theteacherportal';
function portalUrl() {
  try {
    const v = localStorage.getItem(LS_PORTAL);
    if (v && /^https:\/\/script\.google\.com\//.test(v)) return v;
  } catch (e) {}
  return PORTAL_URL_DEFAULT;
}
/* Convert a Drive "view" URL to a direct download URL. */
function driveDlUrl(u) {
  const s = String(u || '');
  try {
    const m = s.match(/\/file\/d\/([^/?#]+)/) || s.match(/[?&]id=([^&]+)/);
    if (m) return 'https://drive.google.com/uc?export=download&id=' + encodeURIComponent(m[1]);
  } catch (e) {}
  return s;
}
/* ── v1.5 — BULLETPROOF DOWNLOAD ("make sure it downloads") ──
   Old behaviour: a bare anchor click. For cross-origin links (Drive) the
   `download` attribute is IGNORED by browsers, so a PDF opened in-tab
   instead of saving — the "download button does not work" complaint.

   New strategy, three layers so something ALWAYS saves:
     1) FETCH → BLOB → a[download]. Works for the school PC bridge
        (same-origin) and any CORS-friendly source. A blob: URL always
        honours `download`, even cross-origin — a guaranteed real save
        with the exact filename, zero navigation.
     2) ANCHOR with target=_blank. For Drive (uc?export=download answers
        with Content-Disposition: attachment) the click opens a NEW
        browser tab / external browser — Android hands it to the system
        download manager, iPhone shows the download sheet. The user sees
        the file save in "another app".
     3) LAST RESORT — window.open, else navigate this tab.
   Toasts narrate every step so the teacher knows what just happened. */
async function downloadFile(url, filename) {
  const u = driveDlUrl(url);
  const nm = String(filename || '').trim();
  /* 1 — blob path (best: a real save, correct name, nothing navigates) */
  try {
    const res = await fetch(u, { mode: 'cors', credentials: 'omit', cache: 'no-store' });
    if (res && res.ok) {
      const blob = await res.blob();
      if (blob && blob.size > 0) {
        const obj = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = obj;
        if (nm) { try { a.download = nm; } catch (e0) {} }
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { try { a.remove(); URL.revokeObjectURL(obj); } catch (e1) {} }, 30000);
        toast(nm ? t('dlSaved', { n: nm }) : t('dlStartedGeneric'), 'ok');
        appLog('info', 'download: saved via blob — ' + (nm || u));
        return true;
      }
    }
  } catch (e) { /* cross-origin without CORS → layer 2 */ }
  /* 2 — open in a NEW tab / another app: the system download manager or
     the external browser takes over and the file actually saves */
  try {
    const a = document.createElement('a');
    a.href = u;
    if (nm) { try { a.download = nm; } catch (e2) {} }
    a.target = '_blank';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { try { a.remove(); } catch (e3) {} }, 4000);
    toast(nm ? t('dlStarted', { n: nm }) : t('dlStartedGeneric'), 'ok');
    appLog('info', 'download: opened in a new tab — ' + (nm || u));
    return true;
  } catch (e4) { /* fall through to layer 3 */ }
  /* 3 — last resort */
  const win = window.open(u, '_blank');
  if (!win) location.href = u;
  toast(t('dlTabHint'), 'warn');
  appLog('warn', 'download: fallback navigation — ' + (nm || u));
  return true;
}
function openPortal() {
  /* v1.3 — THE identity moment. The first time a teacher opens the portal
   * from the app they are asked for their teacher code (كود المعلم) ONCE.
   * It is checked against the Teacher sheet on the server, saved on this
   * phone, and from then on the portal, the notifications and "My classes"
   * all link automatically — everyday use never sees this dialog again. */
  if (!notifTeacherId()) { teacherCodeDialog(() => openPortal()); return; }
  /* v1.2: link the portal session to this teacher (portal login ID only —
   * the name is extra info, never used for matching).
   * v1.2.1: the URL now ALSO carries osid = OneSignal USER id and
   * push = push subscription id. Code.gs can read them and bind the
   * OneSignal object to the real logged-in teacher FROM THE PORTAL side
   * (notifyPortalLogin_), without trusting the PWA at all. */
  let u = portalUrl();
  const id = notifTeacherId();
  const nm = notifCurrentName();
  let osid = '', push = '';
  try {
    if (window.OneSignal && window.OneSignal.User) {
      osid = String(window.OneSignal.User.onesignalId || '');
      push = String((window.OneSignal.User.pushSubscription && window.OneSignal.User.pushSubscription.id) || '');
    }
  } catch (e0) {}
  if (!window.OneSignal) { try { loadOneSignal(); } catch (e1) {} }  /* ready for next open */
  const extra = [];
  if (osid) extra.push('osid=' + encodeURIComponent(osid));
  if (push) extra.push('push=' + encodeURIComponent(push));
  if (id) extra.push('teacher=' + encodeURIComponent(id));
  if (nm) extra.push('name=' + encodeURIComponent(nm));
  extra.push('src=rlsapp');
  u += (u.indexOf('?') === -1 ? '?' : '&') + extra.join('&');
  const win = window.open(u, '_blank');
  if (!win) location.href = u;
}
document.addEventListener('click', (e) => {
  const p = e.target.closest && e.target.closest('#portalBtn');
  if (p) { e.preventDefault(); openPortal(); return; }
  const b = e.target.closest && e.target.closest('.tree-file .dlbtn');
  if (b) {
    const row = b.closest('.tree-file');
    const u = row && (row.getAttribute('data-href') || row.getAttribute('href'));
    if (u) {
      e.preventDefault(); e.stopPropagation();
      const nm = row.querySelector('.fname');
      downloadFile(u, nm ? nm.textContent : '');
    }
    return;                                  /* local rows: no data-href -> anchor download runs */
  }
}, true);
function sortPref() { try { return localStorage.getItem(LS_SORT) === 'asc' ? 'asc' : 'desc'; } catch (e) { return 'desc'; } }
function sortTs(arr, getTs) {
  const p = sortPref() === 'asc' ? 1 : -1;
  return arr.slice().sort((a, b) => ((getTs(a) || 0) - (getTs(b) || 0)) * p ||
    String(a.name || '').localeCompare(String(b.name || '')) * p);
}
function fmtTs(ts) {
  if (!ts) return '';
  try {
    const d = new Date(ts);
    return d.toLocaleDateString(LANG === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short' }) +
      ' ' + d.toLocaleTimeString(LANG === 'ar' ? 'ar-EG' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
  } catch (e) { return ''; }
}
function renderAllLists() {
  if (MODE === 'tfiles') { refreshBrowse(true); return; }
  if (MODE === 'print') {
    const nm = sanitizePrinterName($('printerName').value);
    if (nm && printFilesCache[nm]) renderPrintList(nm, printFilesCache[nm], 'cached');
    return;
  }
  const g = $('grade').value;
  if (g && gradeFileCache[g]) renderExistingList(gradeFileCache[g], 'cached');
}
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('.sortbtn');
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  try { localStorage.setItem(LS_SORT, sortPref() === 'asc' ? 'desc' : 'asc'); } catch (err) {}
  renderAllLists();
});
function restoreSections() {
  try {
    const s = JSON.parse(localStorage.getItem(LS_SECTIONS) || 'null');
    if (!s) return;
    if (s.e === false) $('existingSection').removeAttribute('open');
    if (s.b === false) $('browseSection').removeAttribute('open');
    if (s.p === false) $('printFilesSection').removeAttribute('open');
  } catch (e) {}
}
restoreSections();
setTimeout(restoreSections, 400);           /* Chrome re-opens <details> after reload — re-assert */
window.addEventListener('pageshow', restoreSections);
function saveSections() {
  try {
    localStorage.setItem(LS_SECTIONS, JSON.stringify({
      e: $('existingSection').open, b: $('browseSection').open, p: $('printFilesSection').open
    }));
  } catch (e) {}
}
['existingSection', 'browseSection', 'printFilesSection'].forEach((id) => {
  const el = document.getElementById(id);
  if (el) el.addEventListener('toggle', saveSections);
});
/* stall watchdog: abort uploads with no progress for 45s so they can be retried/removed */
setInterval(() => {
  const now = Date.now();
  files.forEach((f) => {
    if (f.status === 'up' && f.lastSpeedTime && now - f.lastSpeedTime > 45000) {
      f.lastSpeedTime = 0;
      try { if (f.xhr && f.xhr.readyState !== 4) f.xhr.abort(); } catch (e) {}
    }
  });
}, 10000);
function updateVerLine() {
  const el = document.getElementById('verLine');
  if (!el) return;
  const d = (typeof CFG !== 'undefined' && CFG && CFG.version) ? String(CFG.version) : '?';
  el.textContent = t('verLineTxt', { v: APP_VERSION, d: d });
}

const QUEUE_DB_NAME = 'rls-queue-db';
const QUEUE_STORE   = 'pendingFiles';

/* share-target DB (same names as previous PWA version → pending shares survive updates) */
const SHARE_DB_NAME = 'watodrive-share-db';
const SHARE_STORE   = 'pending-files';

/* ───────── i18n ───────── */
const T = {
  en: {
    appTitle: 'RLS Uploader',
    appSub: 'Send files to the school Drive folders',
    quickPicks: 'Quick picks',
    clearAll: 'Clear all',
    clearAllConfirm: 'Clear all quick picks?',
    step1: '1 · Choose where to upload',
    step2: '2 · Add your files',
    step3: 'Tap "Start Upload" below',
    grade: 'Grade',
    subject: 'Subject',
    subfolder: 'Sub-folder (optional)',
    subfolderHint: 'Leave blank to upload to the subject folder directly.',
    type: 'Where should it go?',
    notes: 'Notes (optional)',
    notesPlaceholder: 'Any note for the teacher',
    optChoose: '— Please choose —',
    optLevel: 'Level only',
    optLanguage: 'Language only',
    optBoth: 'Both Level & Language',
    recommended: 'Recommended',
    subjectRoot: '— Subject root —',
    addNew: 'Add new…',
    newSubfolderPrompt: 'New sub-folder name:',
    destHdr: 'Upload destination — saved for next time',
    fullPathLbl: 'Full file path',
    fullPathPending: 'Choose a destination above to see the full path.',
    autoTagTitle: 'Auto-tag filenames',
    autoTagDesc: 'Adds a location code so files are easy to spot on Drive.',
    autoTagPreview: 'Preview:',
    dropTitle: 'Tap here to add your files',
    dropDesc: 'or drag & drop · any size · any type',
    startUpload: 'Start Upload',
    startUploadN: 'Start Upload ({n})',
    cancelAll: '✕ Cancel All Uploads',
    cancelAllConfirm: 'Cancel all uploads and remove pending files?',
    filesHere: 'Files already here',
    loadingFiles: 'loading…',
    badgeLive: 'live',
    badgeCached: 'cached',
    noFilesYet: 'No files here yet — be the first to upload!',
    filesIn: '{s} in {g}',
    filesInCount: '{s} in {g} ({n})',
    level: 'Level',
    language: 'Language',
    waiting: 'Waiting',
    uploadingSt: 'Uploading',
    uploaded: '✓ Uploaded',
    failed: 'Failed',
    cancelled: '✕ Cancelled',
    alreadyThere: '✓ Already on Drive',
    configError: 'Could not reach the school server: {e}',
    gradeRequired: 'Please pick a grade first',
    subjectRequired: 'Please pick a subject first',
    typeRequired: 'Please choose where it should go (Level / Language / Both)',
    printNameRequired: 'Please enter your name first',
    uploadingTo: 'Uploading to: {paths}',
    uploadSuccess: '{n} file(s) uploaded successfully',
    uploadPartial: '{n} ok, {m} failed',
    uploadCancelled: 'Uploads cancelled',
    failedOne: '{n} — {e}',
    subjectRecommended: '{s} is usually uploaded to both Level and Language. You can change this below if needed.',
    subjectMustPick: 'Please choose where to upload {s} below (Level / Language / Both).',
    subjectName_ar: 'Arabic',
    subjectName_en: 'English',
    subjectName_fr: 'French',
    subjectName_ma: 'Math',
    subjectName_qu: 'Quran',
    subjectName_re: 'Religion',
    subjectName_sc: 'Science',
    subjectName_ic: 'ICT',
    subjectName_ss: 'Social Studies',
    pickFirst: 'Pick a destination first',
    willGoTo: 'Will go to',
    modeSubDrive: 'Google Drive · internet',
    modeSubPc: 'PC · school Wi-Fi',
    restoredN: 'Restored {n} pending file(s) — tap Start Upload to send them.',
    sharedReceived: 'Received {n} shared file(s)! Pick a destination above, then tap Start Upload.',
    shareFailed: 'Sorry — the shared file(s) could not be received. Please open the app and add them manually.',
    iosBanner: 'iPhone / iPad: iOS cannot show this app in the share sheet. Open RLS Upload and use "Add files" — it works with Photos, Files and everything else.',
    modeSchool: 'School Data',
    modePrint: 'Print',
    modeTfiles: 'Teacher Files',
    modeSfiles: 'School Files',
    tfilesFolderLabel: 'Teacher Files',
    sfilesFolderLabel: 'School Files (PC)',
    lblServer: 'Send to PC / server',
    serverHint: 'Pick which PC on the school Wi-Fi gets the files — edit the list in Settings.',
    browseTitle: 'Files on the PC',
    scopeMine: 'My folder',
    otaHint: 'Your key — type it on any device in Teacher Files to open your folder',
    codePlaceholder: 'Enter a code (e.g. K7QM2P)',
    codeGo: 'Open',
    codeOk: 'Opened folder: {n}',
    codeBad: 'Code not found on this PC',
    otaCopied: 'Code copied',
    scopeSchool: 'School files',
    noServer: 'No PC server configured — add one in Settings.',
    srvDown: 'PC not reachable — the file is queued and will send automatically when the PC is back on the Wi-Fi.',
    srvDownHttp: 'From this online (https) app, phones block direct sends to http:// PCs. Your file is queued. On school Wi-Fi: open the PC app (button below), or allow "Insecure content" for this site (Chrome → ⋮ → Site settings) — queued files then send by themselves.',
    openServerApp: 'Open PC app',
    queuedShort: 'queued',
    browseEmpty: 'Nothing here yet.',
    browseErr: 'Could not reach the PC.',
    pairBtn: 'Pair a phone', pairBtnT: 'Open the QR pairing screen on this PC',
    srvSwitched: 'PC address not reachable — switched to This PC. Send again.',
    sentBefore: 'sent before',
    selOne: 'Select', bulkN: '{n} selected',
    selMove: 'Move to…', selDelete: 'Delete to _trash',
    delConfirm: 'Move {n} file(s) to the _trash folder? (recoverable)',
    movedN: 'Moved {n} file(s)', delN: 'Deleted {n} file(s) → _trash',
    moveTitle: 'Move {n} file(s) — choose a folder', moveHereBtn: 'Move here',
    noSubFolders: 'No subfolders here',
    searchPh: 'Search in this folder and its subfolders…',
    searching: 'Searching…', noResults: 'No matching files',
    resultsN: '{n} file(s) found',
    setSrvHd: 'PCs / servers on the school Wi-Fi',
    srvAddLbl: 'Add PC / server',
    srvNote: 'Phones reach these over the school Wi-Fi — use the address the bridge prints when it starts, e.g. <b>http://192.168.1.50:8080</b>. The PC must run <b>Start-RLS-Bridge.bat</b>. Opening the app from a PC (http://…:8080) adds that PC automatically.',
    setNameHd: 'Your name (Teacher Files & Print)',
    setNameNote: 'Teacher Files uploads go into your own folder with this name. Saved on this phone only.',
    setTokHd: 'PC bridge token',
    setTokNote: 'Must match the token written at the top of bridge.ps1 on the PC.',
    setGasHd: 'School Data — Apps Script URL (advanced)',
    setGasNote: 'Used for School Data and Print (Drive). Only change it if you deploy a new Apps Script.',
    setSaveLbl: 'Save settings',
    setCancelLbl: 'Close',
    setSaved: 'Settings saved ✓',
    notifHd: 'Notifications',
    notifEnableLbl: 'Enable notifications',
    /* v2.2.2 — the ask-on-open card (a tap here is what the browser needs) */
    askTitle: 'Turn on notifications?',
    askBody: 'Get your class reminders even when the app is closed — 3 minutes before every session, from the school. You can change this anytime in Settings.',
    askYes: 'Turn on',
    askNo: 'Not now',
    /* v2.2.2 — OneSignal Site-URL lock (app opened from a foreign origin) */
    osOriginTitle: 'Notifications can’t run from this address',
    osOriginBody: 'The school’s notification service (OneSignal) is registered for {allowed} only, but this device opened the app from {here}. Open the app from {allowed} — or, if {here} is the new official address, add it in the OneSignal dashboard (Settings → Web → Site URL) and press Enable again.',
    osOriginGo: 'Open the official app',
    osOriginNone: '(unknown — see the Diagnose log)',
    diagOsOrigin: 'OneSignal refused THIS address ({h}) — it is locked to {a}. Open the app from {a}, or add {h} as the site URL in the OneSignal dashboard, then press Enable again.',
    diagSdkErr: 'OneSignal failed to start: {e} — check the internet, then press Enable notifications again.',
    notifDisableLbl: 'Turn off',
    notifTestLbl: 'Send me a test',
    notifAdminLbl: 'Admin — send & schedule',
    notifUrlLbl: 'Notifications server (Apps Script URL)',
    notifTokenLbl: 'Admin token',
    notifAudLbl: 'Send to',
    notifAudAll: 'Everyone',
    notifModeAll: 'Everyone',
    notifModeGrades: 'Grades',
    notifModeClasses: 'Classes',
    notifModeNames: 'People',
    notifModeSegs: 'Segment',
    notifNoGrades: 'No grades yet — they appear here once teachers register from the app',
    notifNoClasses: 'No classes yet — they appear here once teachers register from the app',
    notifNoSegs: 'No segments found — build one in the OneSignal dashboard (Audience → Segments)',
    notifRegEmpty: 'Nobody registered yet — teachers appear here after they enable notifications in the app',
    notifRegInfo: '{n} teacher(s) enabled · grades: {g} · classes: {c}',
    notifNeedGroup: 'Pick at least one chip for the target you chose',
    notifTitlePh: 'Title — e.g. Science session tomorrow 10 AM',
    notifMsgPh: 'Message — e.g. Bring your lab notebook. Room 4.',
    notifWhenLbl: 'Schedule for (empty = send now)',
    notifSendLbl: 'Send now',
    notifSchedLbl: 'Schedule',
    notifQueueLbl: 'Refresh queue',
    notifQueueEmpty: 'Nothing scheduled or sent yet',
    notifStatusOn: 'On — this phone will receive notifications ✓',
    notifStatusBlocked: 'Blocked in the browser — Android: tap the icon left of the address bar → Site settings → Notifications → Allow, then press Enable again. iPhone: re-add the app to the Home Screen and allow.',
    notifStatusOff: 'Off — turn on to get session reminders and announcements',
    notifStatusHttp: 'Push works in the installed app over HTTPS — not on this Wi-Fi preview',
    notifStatusStale: 'Enabled — but this browser lost its push subscription. Press "Enable notifications" once to repair it (silent, one second).',
    notifNote: 'Session reminders and school announcements — even when the app is closed. iPhone: install the app to the Home screen first, then enable.',
    notifOnToast: 'Notifications are ON ✓',
    notifOffToast: 'Notifications turned off',
    notifWaitToast: 'Saved — you will get notifications once the browser confirms',
    notifFail: 'Could not enable',
    notifTestSent: 'Test notification sent — check your phone',
    notifZeroHint: 'No device answered — press "Enable notifications" first, wait for the ✓, then test again.',
    notifTestOldBackend: 'The server still runs the OLD backend, where the test wrongly asked for the admin token. Replace BOTH backend files (WeekSchedule.gs + Notifications.gs from SETUP-v1.4.3) and deploy a new version — then the test needs NO token at all.',
    notifMgrLbl: 'Open the message manager',
    notifNeedToken: 'Enter the admin token first',
    notifNeedText: 'Write a title or a message first',
    notifNeedDate: 'Pick the date & time to schedule',
    notifBadDate: 'Pick a time in the future',
    notifSentTo: 'Delivered to {n} device(s) — see OneSignal dashboard for details',
    notifScheduled: 'Scheduled ✓ OneSignal will fire it at the chosen time — no PC, no internet needed at school',
    notifCancelDone: 'Canceled ✓',
    notifPendLbl: 'waiting',
    notifAudHint: 'Pick Everyone, or tap names for a targeted send',
    notifSending: 'Sending…',
    notifDiagLbl: 'Diagnose',
    diagHd: 'Diagnostics — every line must be ✓:',
    diagCrash: 'Diagnostics hit an unexpected error (this line replaces an empty panel): {e} — reload the app and run Diagnose again; if it repeats, send this line to the admin.',
    diagHttpsOk: 'HTTPS secure connection',
    diagHttpsBad: 'Not HTTPS — open the app at https://rlsschools.github.io',
    diagPermGranted: 'Browser permission: allowed',
    diagPermDefault: 'Browser permission: not asked yet — press Allow on the browser prompt',
    diagPermDenied: 'Browser permission: BLOCKED — Android: tap the icon left of the address bar → Site settings → Notifications → Allow; iPhone: remove the app from the Home Screen and re-add it, then allow notifications',
    diagIosHint: 'iPhone: open the app from the Home screen icon (Add to Home Screen first) — push does not work from a normal Safari tab',
    diagSdkNotLoaded: 'OneSignal SDK did not load — check internet, then reload the app',
    diagOsNoId: 'OneSignal: not registered yet — press Enable once',
    diagSubOk: 'Push subscription: active ({id})',
    diagSubNo: 'Push subscription: not found — tap Enable notifications and press Allow, then Diagnose again',
    diagSwOk: 'Service worker: {n} registered ({urls})',
    diagSwMissing: 'Service worker: none — open the app once with internet',
    diagBackendOk: 'Apps Script server: v{v} · app id {app} · REST key {rk}',
    diagBackendErr: 'Apps Script server error: {e}',
    diagNoRestKey: 'OneSignal REST key is MISSING on the server — paste it in Notifications.gs (ONE_SIGNAL_REST_KEY), then Deploy → Manage deployments → New version',
    diagOldBackend: 'OLD backend — in the Apps Script editor make sure doPost routes view=notify to notifyDoPost (NOT notifyDoGet), then Save, then Deploy → Manage deployments → New version',
    diagLocalOn: 'App switch',
    diagSwitchHint: 'press Enable notifications to subscribe',
    diagSheetOk: 'NotifyUsers sheet: row saved ✓ OneSignal ID stored (last seen {d})',
    diagSheetNoOsid: 'NotifyUsers sheet: row exists but the OneSignal ID is missing — press Enable, then Diagnose again',
    diagSheetNone: 'NotifyUsers sheet: no row for you yet — press Enable notifications once, then Diagnose again',
    diagSheetErr: 'NotifyUsers sheet check failed: {e}',
    diagAlias: 'Send key (external ID): {a}{fb}',
    diagTtLinked: 'Timetable: linked to teacher {id} — {n} sessions/week',
    diagTtNone: 'Timetable: no teacher matched — the portal login ID must equal an ID in the Teacher sheet',
    diagTtNext: 'Next class: {x}',
    notifBlkTitle: 'Notifications are blocked',
    dlgOk: 'OK',
    notifRemindLbl: 'Schedule class reminders (tomorrow)',
    myClHd: 'My classes — this week',
    myClToday: 'Today',
    myClNeedName: 'Type your name in Settings first.',
    myClNeedId: 'Add your teacher code first — open the portal from the app or press Enable notifications; it is asked once and saved.',
    myClNone: 'The school returned no sessions for this code. Check the code, then tap Refresh — if the school server was slow, the retry usually brings the schedule.',
    myClTestLbl: 'Test my class reminder (school server)',
    myClTestSent: 'TEST reminder sent — check your phone',
    mySchedLbl: 'My schedule',
    mySchedSub: 'This week’s classes',
    /* v4.1.0 — the school tasks home button */
    tasksLbl: 'School tasks',
    tasksSub: 'Board · routines · checkpoints · notes',
    mySchedTitle: 'My schedule — this week',
    /* v1.5 — clear timetable + local saved copy */
    myClSaved: 'Saved on this phone · updated {d}',
    myClOffline: 'Offline — showing your saved timetable · updated {d}',
    myClNow: 'NOW',
    myClNext: 'NEXT',
    /* v2.11 — relative day chips on the schedule cards */
    myClTomorrow: 'Tomorrow',
    myClNextWeek: 'Next week',
    /* v2.3.0 — NOW & NEXT hero + grade templates */
    nnTitle: 'Now & next',
    nnCount: '{n} session(s) today · {m} left',
    nnEndsIn: 'ends in {n} min',
    nnStartsIn: 'starts in {n} min',
    nnComing: 'THEN',
    nnBreak: 'Break now',
    nnNextAt: 'next class at {t}',
    nnDone: 'No more classes today',
    nnDoneWeek: 'No classes left this week',
    nnNextDay: 'NEXT DAY',
    nnTomorrow: 'tomorrow',
    /* v2.5.0 — parallel sessions in the hero + the go-to-now button */
    nnJump: 'Jump to the class happening now',
    nnJumpShort: 'Go to now',
    nnNowMany: '{n} classes running now',
    nnAtOnce: '{n} classes at the same time',
    tplBtn: 'General timetable',
    tplTitle: 'General timetable — grade timings',
    tplLoading: 'Loading the school templates…',
    tplErr: 'Could not load the grade templates',
    tplEngineFail: 'The school server does not have the updated timetable engine yet — the admin must paste the current gas/Timetable.js into the Apps Script project and deploy a new version (Deploy → Manage deployments → New version), then try again.',
    tplCached: 'Offline — showing the saved copy',
    tplNone: 'No grade templates found on the school server yet',
    /* v2.3.1 — schedule view switch + templates timeline */
    schedViewList: 'List view',
    schedViewGrid: 'Table view — days as rows, session numbers in columns',
    schedFull: 'Full-screen schedule',
    schedFiles: 'Send files',
    schedCardBtn: 'Back to card view',
    tplPeriod: 'Period',
    tplBreak: 'break',
    tplPrayer: 'divided prayer break',
    tplCancelled: 'cancelled for this grade (time split before/after)',
    tplMin: 'min',
    tplPerDur: '{n} min/period',
    tplClasses: '{n} class(es)',
    /* v1.5 — notification status card titles */
    notifStateOn: 'Notifications are ON',
    notifStateOff: 'Notifications are OFF',
    notifStateStale: 'Needs a one-tap repair',
    notifStateBlocked: 'Blocked by the browser',
    notifStateHttp: 'Preview mode — no push here',
    /* v1.5.1 — settings top bar + phone-side offline reminders */
    setTopTitle: 'Settings',
    remTrig: '{n} class reminder(s) armed — the browser alarm, this app and the phone’s background worker all fire them at class time, with or without internet. For an alarm that rings even with the app fully closed, add them to your phone calendar (button below).',
    remOpen: '{n} class reminder(s) armed — they fire while the app is open or running in the background, with or without internet. For an alarm that rings even with the app fully closed, add them to your phone calendar (button below).',
    remOff: 'Phone reminders are off — they are armed automatically once notifications are allowed',
    remNone: 'No upcoming classes left to arm right now',
    remNotifTitle: 'Class reminder',
    /* v1.5.2 — offline reminder self-test + dual channel */
    remTestHd: 'Test the offline reminder',
    remTestInLbl: 'Fire after',
    remTestLbl: 'Arm test reminder',
    remTestCancelLbl: 'Cancel test',
    remTestArmed: '<b>Test armed ✓</b> — the notification fires at {t} (in {s}).',
    remTestChanTrig: 'Channel: browser alarm — fires even offline, even with the app closed (as long as the browser is on).',
    remTestChanTimer: 'Channel: in-app timer — fires even offline while the app is open on this phone.',
    remTestFired: '<b>Fired at {t} ✓</b> — if a notification appeared just now, offline reminders work on this phone. No internet was used.',
    remTestNeedPerm: 'Turn notifications on first (press “Enable notifications”), then arm the test.',
    remTestArmedToast: 'Test armed — the notification pops in {s}',
    remTestNotifTitle: 'Test — offline reminder',
    remTestNotifBody: 'It works! This phone fires its own reminders even without internet.',
    remDualNote: 'Two channels team up: the school server pushes reminders over the internet (OneSignal), and this phone fires its own offline reminders from the saved timetable — so reminders arrive with or without internet.',
    remMissedBody: 'Missed class reminder',
    /* v2.0.0 — DIRECT-TO-CALENDAR ONLY: one small file → ALL classes →
     * the calendar app itself. The old per-class quick-add links are
     * GONE on purpose: Google puts its DEFAULT alert there (often 10
     * or 30 minutes), never the school's rule — the “30 before” the
     * school kept seeing came from exactly that path. */
    gcalBtn: 'Calendar settings — times, range, add / remove',
    gcalHd: 'My classes → phone calendar',
    gcalCount: '{n} weekly classes in your saved timetable:',
    gcalNone: 'No saved classes yet — open “My schedule” once while the internet is on, then come back here.',
    /* v4.1.0 — the .ics file path is RETIRED everywhere: the school uses
     * the real Google sync only. Every ics/easy-file string is gone. */
    /* v1.6.0 — the settings card is the calendar+sync card now */
    icsHd: 'Calendar & alarms on your phone',
    icsNote: 'One Google sync — every class lands in your calendar with the school’s reminder rule, repeating every week until the term end. Re-sync after a timetable change.',
    calTestClearBtn: 'Remove test reminder',
    calTestClearNote: 'Cancels the offline-reminder test and clears every test notification.',
    calTestClearDone: 'Test reminder removed — notifications cleared',
    /* v2.7.0 — Google Calendar SYNC (helper app) */
    calSyncNow: 'Sync calendar now',
    calSyncRemove: 'Remove from my calendar & unlink',
    /* v4.0.3 — ONE remove entry: it opens the helper's remove page where
       the two steps (remove the sync → disconnect Google) sit together,
       staged, and the page itself DOES each step */
    calSyncRemoveEntry: 'Remove the sync — 2 steps, one page',
    calSyncRemoveArm: 'Tap again to confirm removal',
    calSyncRemoveNone: 'No sync link on this phone yet — sync first',
    calSyncRemoveOpened: 'Opening the removal page — confirm there to delete every event',
    calSyncResetDone: 'Sync record cleared on this phone',
    calSyncOpened: 'Opening Google — confirm the sync on the school page',
    calSyncNoBackend: 'The main app has no calendar-sync link yet — ask the admin to update it (action=calsynclink)',
    calSyncErr: 'Could not get the sync link — check the internet and try again',
    calSyncNone: 'No classes in the saved timetable yet',
    calSyncHd: 'Google Calendar sync',
    calSyncRemNote: 'Reminder before each class — sent with every sync',
    /* v4.0.3 — the three numbers are edited ON THE SYNC PAGE now (the
       «تنبيهات الحصص» boxes on the helper, right before Confirm) — the
       PWA has no editor anymore, one place only */
    calSyncRemNote3: 'The three numbers (before class · after a break · after the prayer break) are sent with EVERY sync — edit them once on the sync page itself, in the «تنبيهات الحصص» boxes, before you press Confirm.',
    calSyncNote: 'The classes go into a dedicated “RLS Smart Timetable” calendar in your Google account. Syncing is manual and confirmed by you — repeat it whenever the timetable changes.',
    calSyncStatusNone: 'No classes to sync yet',
    calSyncStatusNever: 'Not synced yet — your classes exist only inside this app',
    calSyncStatusOk: 'Synced ✓ — {d}',
    calSyncStatusStale: 'Timetable changed — RE-SYNC needed (last: {d})',
    calSyncStatusRemoved: 'Removal requested {d} — confirm on the opened page',
    calSyncStaleLine: 'Your timetable changed since the last sync — re-sync so Google Calendar matches',
    calSyncBanner: 'Your timetable changed — re-sync your Google Calendar',
    calSyncBannerGo: 'Re-sync now',
    /* v4.0.4 — THE ACCOUNT SWITCHER IS GONE: we only use the FIRST
     * (default) account — the chooser step in the guide says it, and the
     * orange first-account warning sits right under the big button. */
    /* v4.0.2 — THE GOOGLE FIRST-ACCOUNT BUG (nothing we can fix) */
    acctFirstNote: 'A known Google bug (cannot be fixed from our side): in the account chooser pick your FIRST (default) account — the grant can fail with another one.',
    calSyncAcctOpened: 'Opening Google account chooser — pick the account, then confirm the sync',
    /* v2.7.0/1 — the sync wizard (screenshot steps, EVERY Google screen) */
    wizTitle: 'Sync your timetable to Google Calendar',
    wizStep: 'Step {n} of {m}',
    wizBack: 'Back',
    wizNext: 'Next',
    wizFinish: 'Got it',
    wizDont: "Don't show again",
    wizDontDone: "Won't show again",
    wizGuide: 'Show me the steps (screenshots)',
    wizShotOpen: 'Tap to open the screenshot full size',
    /* v2.13 — see your name BEFORE anything saves */
    tcConfirm: 'Is this you? Nothing is saved until you confirm.',
    tcYes: 'Yes, this is me',
    tcNo: "That's not me",
    tcNotMe: 'Nothing was saved — check the code and try again.',
    /* v3.6 — the after-the-break marker + the honest empty-duty note */
    afterBrkChip: 'After the break',
    spDutyNoSess: 'Your classes: {c} — the school timetable has no sessions for them yet. Ask the admin to check the timetable, then refresh.',
    /* v3.6 — restored: header tooltips + the iOS install pill label */
    themeBtnT: 'Theme',
    langBtnT: 'Language',
    instAppIos: 'Install on iPhone',
    /* v3.5 — install steps first, then the sync steps */
    wzInstallAndT: 'First — install the app (Android)',
    wzInstallAndX: 'Open rlsschools.github.io in Chrome → menu ⋮ → "Add to Home screen" → Install. The app then opens like any installed app — reminders work better too.',
    wzInstallIosT: 'First — install the app (iPhone)',
    wzInstallIosX: 'Open rlsschools.github.io in Safari → tap the Share button → "Add to Home Screen" → Add. It opens like an app from its own icon. For the calendar itself, install the FREE "Google Calendar" app from the App Store and sign in with the SAME account — iPhone\u2019s own calendar app does not sync a Google account by itself.',
    wz1T: 'Open the schedule → “Class alarms & settings”',
    wz1X: 'The calendar sync lives inside the alarms screen of your schedule.',
    /* v4.0.3 — the three numbers are edited on the helper page now */
    wz2T: 'Tap “Sync calendar now”',
    wz2X: 'The three reminder numbers are edited on the sync page itself — right before you confirm — and they ride with every sync.',
    wz3T: 'The review card — press “Open the Google page”',
    wz3X: 'The app shows your prefs (reminder, weeks) and one big blue button. It opens the school sync page in a NEW tab — if you ever see a blank tab, this button is the safe way back.',
    wz4T: 'Google asks: choose an account',
    wz4X: 'Pick YOUR Google account — ALWAYS the FIRST one in the list (a known Google bug can fail the grant on another account). The classes land in the account you pick.',
    wz5T: 'If Google says the app is “Unverified”',
    wz5X: 'This is normal for a school app. Tap «متابعة» (Continue) or «Review permissions». Your school built this app; nothing runs without your code. If you do NOT see this screen, skip to the next step.',
    /* v4.0.4 — the REAL flow has a SECOND warning screen — own step now */
    wzAdvT: '“Google hasn’t verified this app”',
    wzAdvX: 'Same reason: the school has not bought Google’s verification badge. Tap «Go to Al-Rasheed Smart Timetable (unsafe)» — it is your own school’s app. If you do NOT see this screen, skip to the next step.',
    wz6T: 'The permission screen — press «Continue»',
    wz6X: 'Google lists what the app can do: see, edit, create and permanently delete events on the calendars THE APP ITSELF created (that is the “RLS Smart Timetable” calendar), and see your account email. Nothing else — your other calendars are out of reach. Keep «Select all» ticked and press «Continue».',
    wz7T: 'The school sync page — press the purple button',
    wz7X: 'It shows your account and your three reminder numbers — edit them there if you want, then press the big button.',
    /* v4.0.3 — the LOADING step: the wait is part of the flow now */
    wz7loadT: 'While it syncs — just wait',
    wz7loadX: 'The page shows a spinner: the sync takes about 3–5 minutes — keep the tab open. The success screen appears by itself when it is done.',
    wz8T: 'Done — look for “RLS Smart Timetable” in Google Calendar',
    wz8X: 'Every class is there, with your reminder minutes, until the end of the term.',
    wz9T: 'When the timetable changes — one tap re-syncs',
    /* v4.0.4 — re-sync NEVER replays the screenshots: ONE banner, ONE
     * button; the guide stays opt-in under «Sync guide». */
    wz9X: 'The app shows ONE banner with ONE button — «Re-sync now». The screenshots do not open again: tap the button, confirm, done. The full illustrated guide stays under «دليل المزامنة» whenever you want it.',
    /* v2.7.1 — the review card (never a blank page) */
    revHd: 'Ready — one tap opens Google',
    revRem: 'Reminder: {n} min before every class',
    /* v4.0.2 — all three numbers on the review card */
    revRem3: 'Reminders: {n} min before class · {b} after a break · {p} after the prayer break',
    revWeeks: 'Duration: {n} weeks · from {d}',
    revCal: 'Classes go into the “RLS Smart Timetable” calendar',
    revGo: 'Open the Google page & continue',
    revWarn: 'Next screens are Google’s: choose account → (maybe) “Unverified” → “hasn’t verified” → press «Continue».',
    revWarn2: 'The page opens in a new tab. The blue button is a real link — it can never open blank.',
    revNoBackendHd: 'The school app is not updated yet',
    revNoBackend: 'The main school app does not hand out sync links yet (the calendar-sync action is missing). Ask the admin to add it — until then this screen replaces the sync.',
    revClose: 'Close',
    revErrHd: 'Could not get the sync link',
    revErr: 'Check the internet and try again. If it keeps failing, ask the admin to check the main app.',
    revRetry: 'Try again',
    /* v2.7.0 — admin: confirm the teacher BEFORE saving a code designation */
    admSpChecking: 'Checking the code…',
    admSpBadCode: 'Code {c} not found in the teacher list — check it before saving',
    admSpOffline: 'No connection — cannot verify the code right now',
    admSpConfirmHd: 'Confirm before saving',
    admSpIs: 'Code {c} = {n}',
    admSpCur: 'Current designation: {c}',
    admSpNew: 'New: {c}',
    admSpWarn: 'Saving overrides this teacher\'s previous designation.',
    admSpYes: 'Confirm & save',
    admSpNo: 'Cancel',
    admSpSaving: 'Saving…',
    admSpCancelled: 'Cancelled — nothing was saved',
    /* v4.1.0 — the ICS update/remove strings are GONE with the file path;
     * the timetable-change toast now points at the ONE re-sync path. */
    calToastChanged: 'Timetable changed — re-sync your Google Calendar (Settings → My classes)',
    breakBefore: 'break before this class',
    comeEarly: 'come {n} min early',
    actCall: 'Call',
    actCopy: 'Copy',
    copied: 'Phone number copied ✓',
    calling: 'Opening the dialer…',
    phLbl: 'My phone number (so the school can reach me)',
    phNote: 'Asked once together with your teacher code. The school keeps it to call you — your own number is never shown inside your reminders; only a special teacher sees the class teachers’ numbers. Egyptian numbers start with 01 (11 digits, e.g. 01126256222) or +20 — the leading 0 is always kept exactly as you type it.',
    phPh: '01xxxxxxxxx  ·  e.g. 01126256222',
    phSaved: 'Phone number saved ✓ — exactly as typed, leading 0 kept',
    phBad: 'Enter a valid number — 11 digits starting with 01 (like 01126256222), or with the country code like +201126256222',
    phBtn: 'Save number',
    phonesBtn: 'Teachers’ phone numbers',
    phonesTitle: 'Teachers’ phone numbers — tap a number to call, long-press to copy',
    phonesNone: 'No numbers saved yet — teachers are asked for theirs when they enter their code',
    phonesErr: 'Could not load the numbers — check the server URL and token',
    /* v1.9.0 → v4.0.3 — the three reminder numbers are edited ON THE SYNC
     * PAGE (the helper's «تنبيهات الحصص» boxes) and remembered per teacher
     * on the server — the PWA has no editor anymore; remLeadBad stays
     * because the admin off-day validation reuses it. */
    remLeadBad: 'Enter whole minutes from 0 to 120',
    /* v2.2.0 — the settings HUB: six tiles, each opens its own modal */
    setTileAccountT: 'Account', setTileAccountD: 'Teacher code · your name · phone number',
    setTileNotifT: 'Notifications', setTileNotifD: 'Turn on · test · offline reminder test',
    setTileClassesT: 'My classes & calendar', setTileClassesD: 'Weekly schedule · class alarms · the sync guide',
    setTileDevicesT: 'Devices & servers', setTileDevicesD: 'PCs on the school Wi-Fi · tokens',
    setTileAdminT: 'Admin', setTileAdminD: 'Messages · reminders · off days',
    setTileDiagT: 'Diagnostics log', setTileDiagD: 'Everything the app did — last 7 days',
    setAccIdHd: 'Teacher code & phone',
    admSendHd: 'Send & schedule',
    logFAll: 'All', logFInfo: 'Info', logFWarn: 'Warnings', logFErr: 'Errors',
    logLine: '{n} lines · kept 7 days, then removed by itself',
    /* v2.2.0 — OFF DAYS: one date stops every session notification for everyone */
    admOffHd: 'Off days',
    admOffIntro: 'Mark a day off and every class reminder for everyone stops: the phones’ own alarms and the school pushes. The Google Calendar series stays on the phone but that day’s reminders are paused.',
    admOffDateLbl: 'Off day',
    admOffNotePh: 'Note (optional) — e.g. Eid holiday',
    admOffAdd: 'Mark off day',
    admOffRefresh: 'Refresh',
    admOffEmpty: 'No off days marked — school runs as usual',
    admOffNeedToken: 'Enter the admin token first',
    admOffAdded: 'Off day set: {d} — no session notifications for anyone',
    admOffRemoved: 'Off day removed: {d} — reminders run again',
    admOffErr: 'Could not save — check the admin token and the server URL',
    admOffLoadErr: 'Could not load the off days — check the token',
    msCalSet: 'Class alarms & settings',
    /* v4.0.4 — the cal-term editor keys are gone from both languages */
    /* v1.9.0 — special teachers (responsible for several classes) */
    spHd: 'Special teacher — my classes',
    spNote: 'You are responsible for these classes. EVERY session shows ITS OWN teacher — the real teacher of that session, always, with a tap-to-call number when one is saved. Sessions marked “your session” are the ones you teach yourself.',
    spContact: 'Class teacher',
    spTeacher: 'Teacher',
    spSessions: '{n} sessions/week',
    spNoPhone: 'no number yet',
    spOwn: 'your session',
    spErr: 'Could not load your classes — will retry on the next open',
    /* v3.8 — the ALWAYS-HONEST special status (even when empty or failed) */
    spStOk: 'Duty classes: {c} · sessions: {s}{v}',
    spStNone: 'No duty classes are assigned to your code right now. If you ARE a special teacher, ask the school to save your code in the SpecialTeachers sheet — then press Check.',
    spStFail: 'Could not check your duty classes (slow server or no connection).',
    spStDiagBtn: 'Check',
    spStDiagRun: 'Checking with the school server…',
    spStDiagOk: 'School server says: {v}',
    spStDiagErr: 'The diagnosis call failed: {e}',
    admSpecialLbl: 'Special teachers — assign classes',
    admSpecialHd: 'Special teachers — responsible for classes',
    admSpecialIntro: 'Enter a teacher code and the classes that teacher is responsible for (up to 3). That teacher gets one reminder per class at each class’s time, each carrying the class teacher’s name and phone — ready to call or copy. Leave the classes empty to remove.',
    admSpecialPh: 'Teacher code — e.g. T-1023',
    admSpecialClsPh: 'Classes — comma separated, e.g. G7A, G7B, G8C',
    admSpecialSave: 'Save',
    admSpecialSaved: 'Saved: {id} → {c}',
    admSpecialCleared: 'Removed: {id}',
    admSpecialNone: 'No special teachers yet — enter a code and its classes above, then Save',
    /* v4.0.2 — the easy assign UI */
    spPickT: 'Pick the teacher',
    spChipsT: 'Tap the classes he is responsible for',
    spNoClasses: 'School classes not loaded yet — open the schedule once, then retry.',
    admSpecialErr: 'Could not save — check the admin token and the notifications server URL',
    admSpecialRow: '{id} → {c}',
    calRules: 'Reminder rule: normal {r} min before · prayer break {p} min before · other breaks {b} min before (with an “after break” note) · weekly until {d}',
    calWeeks: 'Covers {n} weeks — every school week until {d} (term end). After that: add once more for the new term.',
    calPushWeeks: 'Push reminders: the school server re-schedules EVERY school week by itself — nothing for you to manage; one Google sync covers the whole term at once.',
    /* v2.1.0 → v4.0.4 — the calendar modal is a settings screen; the
     * «Reminder before class» AND the «مدة تكرار الحصص» editors are gone
     * (reminders → the sync page; range → school-level default) */
    diagRefreshLbl: 'Refresh',
    diagSubOffByUser: 'Notifications are switched OFF in the app — press Enable notifications',
    diagSubRepaired: 'Push subscription was lost — repaired just now ✓',
    diagSubBrowser: 'Push subscription: active in the browser ({h}); OneSignal is still syncing — reminders work',
    diagSubWait: 'Push subscription: waiting for you to press Allow on the browser prompt',
    diagRemArmed: 'Offline reminders: {n} armed from the saved timetable · next {x}',
    diagRemNoneUp: 'Offline reminders: nothing upcoming in the saved timetable',
    diagRemNoCache: 'Offline reminders: no saved timetable yet — open “My schedule” once while online',
    diagPeriodic: 'Background wake-ups: {s}',
    diagCal: 'Guaranteed offline alarm: add your classes to the phone calendar (Settings → My classes). It is the only alarm that rings with the app fully closed.',
    /* v1.5.3 — guaranteed-visible fire + capability line */
    remTestEvenHidden: 'When it fires you get ALL of: the notification (if the OS allows), a big alarm banner inside the app, a vibration and a chime — so you always see something.',
    capsThis: 'This device:',
    /* v4.0.1 — stale-backend warning (the handshake banner) */
    bevWarn: 'School server needs an update — session times may still look stretched. Ask the admin to republish the Apps Script backend (v4.0).',
    bevWarnToast: 'School server is older than this app — times may look stretched until the backend is republished (v4.0).',
    capsTrig: 'browser alarm — fires offline, app closed OK',
    capsTimer: 'in-app timer — fires offline while the app is open (keep the screen on for the test)',
    capsPush: 'server push — fires when online, even app closed',
    capsNone: 'This browser cannot show notifications at all — allow notifications or install the app first.',
    capsIosTab: 'iPhone: install the app first — tap for the steps',
    /* v1.5.3 — iPhone install dialog */
    iosInstTitle: 'Install on iPhone / iPad',
    iosInstWhy: 'iOS shows no “Install” button and blocks notifications inside a normal Safari tab. The fix takes 30 seconds — add the app to the Home Screen, then everything (notifications, offline reminders, the test) works inside the installed app (iOS 16.4 or newer):',
    iosInstS1: 'Open this site in Safari: rlsschools.github.io (not in the Chrome or Gmail in-app browser).',
    iosInstS2: 'Tap the Share button — the square with the arrow pointing UP, in Safari’s bottom toolbar.',
    iosInstS3: 'Scroll down the share sheet and tap “Add to Home Screen”.',
    iosInstS4: 'Tap “Add”. The RLS icon now sits on your Home Screen like a real app.',
    iosInstS5: 'Always open the app from THAT icon. Inside it: Settings → Enable notifications. Done — reminders now work.',
    /* v1.5.3 — enable flow feedback */
    notifEnabling: 'Enabling…',
    notifOsTimeout: 'OneSignal did not load within 15 s — check the internet (or the school Wi-Fi blocking cdn.onesignal.com), then press Enable again.',
    /* v1.5 — bulletproof download toasts */
    dlSaved: 'Saved: {n} — check your Downloads',
    dlStarted: 'Downloading: {n} — opened in a new tab so it saves for sure',
    dlStartedGeneric: 'Download started — opened in a new tab so it saves for sure',
    dlTabHint: 'If nothing saved, allow pop-ups for this site or check your Downloads folder',
    ftPriv: 'Privacy Policy',
    ftTerms: 'Terms of Service',
    notifIdLbl: 'Teacher code',
    notifIdPh: 'e.g. T-1023',
    notifIdNote: 'Your school code — the same one you log into the teacher portal with. Asked once on this phone.',
    tcTitle: 'Teacher code',
    tcNote: 'Enter your teacher code from the school — the same code you log into the teacher portal with. You do this once on this phone.',
    tcPh: 'Teacher code…',
    tcSave: 'Save',
    tcCancel: 'Cancel',
    tcChecking: 'Checking the code…',
    tcOk: 'Saved ✓ {n}',
    tcBad: 'Wrong code — ask the school admin for your teacher code.',
    tcOffline: 'No internet — the code was saved and will be checked automatically on the next open.',
    tcOldBackend: 'The server is still on the old version — update Notifications.gs to v1.3, then try again.',
    tcEmpty: 'Type your teacher code first.',
    tcStatOk: 'Verified ✓ {n} — linked to the school sheet.',
    tcStatUnver: 'Saved — not verified yet (checked automatically when internet is available).',
    notifPreviewLbl: 'Preview messages for a day',
    notifPreviewDateLbl: 'Preview date — pick any day to see its exact messages (empty = tomorrow)',
    notifForceLbl: 'Force schedule now (today)',
    notifPreviewNone: 'No class reminders for {d}.',
    notifPreviewCount: '{n} reminders would be sent for {d} — {min} min before each class:',
    wsLbl: 'Week engine — whole week auto-scheduled',
    wsStatusBtn: 'Week status',
    wsBuildBtn: 'Build week now',
    wsBuildStarted: 'Week {w}: build started ✓ — the engine schedules every batch by itself (a few minutes). Check Week status or the Events tab.',
    wsBuildNextBtn: 'Build NEXT week',
    wsPlanCount: '{n} message(s) scheduled for week {w} — the exact texts OneSignal will fire:',
    wsPlanNone: 'Nothing scheduled for week {w} yet — the build may still be batching; press Week status again in a minute.',
    wsPlanFetching: '<span style="opacity:.75">Checking what was created…</span>',
    wsDisabledNote: 'The week engine owns scheduling now — this button is not needed. Use the Week engine buttons (or nothing at all: it runs itself).',
    diagNoTid: 'No teacher code saved yet — open the portal from the app (or press Enable notifications) and you will be asked once.',
    myClLoading: 'Loading your timetable…',
    myClErr: 'Could not load the timetable',
    myClRefresh: 'Refresh',
    myClNote: 'Your weekly sessions from the school timetable.',
    myClSched: 'Scheduled {n} class reminders for {t} teacher(s) — {d}',
    myClAlready: 'Reminders for {d} were already scheduled — nothing duplicated.',
    notifOldBackend: ' → fix: Apps Script editor, doPost must call notifyDoPost for view=notify, then Deploy → Manage deployments → New version → Deploy',
    notifBlockedHow: 'Notifications are blocked in the browser. Android: tap the icon left of the address bar → Site settings → Notifications → Allow, then press Enable again. iPhone: open the app from the Home screen icon.',

    teacherRequired: 'Please enter your name first',
    printFolderLabel: 'Print',
    printHelloBack: 'Welcome back, {n}',
    printHelloNew: 'What should we call you?',
    printNamePlaceholder: 'Your name',
    printNameHint: 'Saved in this browser — you only type it once.',
    printPathLbl: 'Will save to:',
    printPathPlaceholder: '(your name)',
    printDropTitle: 'Tap to add files to print',
    printDropDesc: 'or drag & drop · any size · any type',
    dropTitleTf: 'Tap here to add your files',
    step2Tf: 'Add your files',
    printFilesHere: "Files in {n}'s folder",
    printFilesIn: "Files in {n}'s folder ({c})",
    noPrintFiles: 'Nothing here yet — upload something!',
    switchModeConfirm: 'Switch modes? Your current file queue will be cleared.',
    switchWhileUploading: 'Please wait for uploads to finish or cancel them first.',
    step2Print: 'Add files to print',
    step3Print: 'Tap "Start Upload" below',
    cancelOne: 'Cancel',
    removeOne: '✕',
    pickFiles: 'Choose files',
    wizDest: 'Destination',
    clearDone: 'Clear finished',
    /* v2.9 */
    pcNotThere: 'The PC ({u}) is not answering. Check that the bridge window is open on the PC, then try again.',
    stallErr: 'Upload stalled — the PC stopped responding. Everything was reset; please try again.',
    diagEmpty: 'Nothing logged yet — actions will appear here.',
    diagCopied: 'Log copied',
    diagTitle: 'Diagnostics log',
    diagCopy: 'Copy',
    diagClear: 'Clear',
    diagNote: 'Every step is recorded here — server checks, uploads, notifications, reminders, errors — with the date and time. Lines are cleared automatically after 7 days. If something "doesn\'t work", copy this log and read the last lines.',
    newFolder: 'New folder',
    dlBtn: 'Download',
    nfPh: 'Folder name',
    nfCreated: 'Folder created',
    nfExists: 'A folder with this name already exists (or it was rejected)',
    nfAskName: 'Type a folder name first',
    dlStarting: 'Downloading {n} file(s)… check your Downloads folder',
    dlTooMany: 'Select up to 12 files to download at once',
    instApp: 'Install app',
    instA2hs: 'Install: use your browser menu → "Add to Home screen".',
    nothingDone: 'Nothing to clear',
    srvTestLbl: 'Test the PCs',
    gasTestLbl: 'Test Drive',
    srvColNm: 'Name',
    srvColUrl: 'Address',
    srvColFld: 'Folders',
    srvTesting: 'Testing…',
    srvTestOk: '{n} — bridge {v}, folders ready',
    srvTestPart: '{n} — reachable, folder missing (teacher: {t} · school: {s})',
    srvTestFail: '{n} — not reachable (bridge running?)',
    srvTestBad: '{n} — wrong token',
    gasTesting: 'Testing Drive…',
    gasTestOk: 'Drive connected — "{n}" · {c} grades',
    gasTestFail: 'Drive not reachable — check the Apps Script URL',
    gasTestNeedsUpdate: 'Server reachable, but the Code.gs there is outdated — paste the new gas/Code.gs and deploy a new version.',
    linksNeedUpdate: 'File links appear after you update Code.gs on the server (gas/Code.gs in the kit) — until then names and sizes still show.',
    dlFile: 'Download',
    sortNew: 'Newest first',
    sortOld: 'Oldest first',
    verLineTxt: 'RLS Uploader v{v} — Drive script v{d}',
    rlsLocalHint: 'Tip: the PC bridge also answers at http://rls.local:8080 — see the guide (rls.local section).',
    portalLbl: 'School Portal',
    portalSub: 'Teachers portal — opens in your browser',
    qrLogin: 'QR login — connecting…',
    nameHint: 'Use Firstname Lastname — e.g. Ahmed Ali',
    nameTwoWords: 'Please use your full name: Firstname Lastname (two words)',
    retryFailed: 'Retry failed',
    retryOne: 'Retry',
    resumeAsk: '{n} file(s) from last time are still pending. Upload them now?',
    resumeYes: 'Upload now',
    resumeNo: 'Not now',
    resumeKept: 'Kept in the list — tap Start Upload whenever you are ready.',
    dupInQueue: '{n} file(s) are already in the list. Add them again?',
    dupDone: '{n} file(s) were already uploaded before. Add them again?',
    pairFbMsg: 'This browser cannot reach the school PC directly (mixed-content block). Open the school copy of the app — you stay logged in.',
    pairFbBtn: 'Open the school copy →',
    fbTrying: 'retrying another way…',
    fbDone: '✓ Uploaded (fallback method)',
    gasNoDoPost: 'The school server is missing the upload API (doPost). Open Apps Script → paste the new Code.gs → Save → Deploy → Manage deployments → New version → Deploy.',
    gasHtml: 'Unexpected response from Apps Script. Please re-deploy the latest Code.gs as a new version.',
    netOffline: 'You appear to be offline. Check your connection and try again.',
    ftNote: 'This app uploads into the same Drive folders as',
    gasLink: 'the RLS web app',
    langToggle: 'ع',
    sessionExpired: 'Upload session expired — restarting upload of {n}.',
    unknownErr: 'Something went wrong: {e}',
    /* v21: focus mode + pair modal */
    focusTitle: 'Focus mode',
    focusOn: 'Focus on send & download',
    focusOff: 'Focus off',
    focusHint: 'Focus mode — only Send and Download are shown. Your files go to the folder shown above.',
    focusExit: 'Exit focus',
    focusAuto: 'Focus mode is on — only Send & Download are shown.',
    pairTtl: 'Link your phone',
    pairSub: 'Scan with the RLS app — you are logged in',
    pairS1: 'Open the RLS app on your phone and scan this QR',
    pairS2: 'It opens straight on your own Teacher Files folder',
    pairS3: 'Send files from WhatsApp or the app — they land in your folder on this PC',
    pairFoot: 'No teacher names here. Each teacher scans with their own phone and lands in their own folder.',
    pairAdvBtn: 'Settings',
    pairLblToken: 'Bridge token',
    pairLblPwa: 'App URL (the PWA)',
    pairLblLan: 'PC address — just the IP is fine (e.g. 192.168.1.220)',
    pairSaved: 'Saved on this PC automatically.',
    pairPcOpen: 'Open the PC copy',
    pairPcShow: 'Phone connects to: {u}',
    pairWarnLocal: 'This PC address is localhost — phones cannot use it. Type the PC IP in Settings below.',
    pairNoBridge: 'Cannot detect the PC address — type the PC IP in Settings below.',
    pairFollow: '✓ Connected: {n} — opening the folder here…',
    pairTip: 'Tip (Chrome): open the app on the phone → menu ⋮ → <b>Add to Home screen</b> → install. Then every scan opens the installed app itself — not a browser tab.',
    showPc: 'Show PC (Wi-Fi) options',
    hidePc: 'Hide PC (Wi-Fi) options'
  },
  ar: {
    appTitle: 'RLS Uploader',
    appSub: 'أرسل الملفات إلى مجلدات المدرسة',
    quickPicks: 'اختيارات سريعة',
    clearAll: 'مسح الكل',
    clearAllConfirm: 'مسح كل الاختيارات السريعة؟',
    step1: '1 · اختر مكان الرفع',
    step2: '2 · أضف ملفاتك',
    step3: 'اضغط "ابدأ الرفع" بالأسفل',
    grade: 'الصف',
    subject: 'المادة',
    subfolder: 'مجلد فرعي (اختياري)',
    subfolderHint: 'اتركه فارغًا للرفع إلى مجلد المادة مباشرة.',
    type: 'أين يتم الرفع؟',
    notes: 'ملاحظات (اختياري)',
    notesPlaceholder: 'أي ملاحظة للمعلم',
    optChoose: '— الرجاء الاختيار —',
    optLevel: 'المستوى فقط',
    optLanguage: 'اللغات فقط',
    optBoth: 'المستوى واللغات',
    recommended: 'موصى به',
    subjectRoot: '— المجلد الرئيسي —',
    addNew: 'إضافة جديد…',
    newSubfolderPrompt: 'اسم المجلد الفرعي الجديد:',
    destHdr: 'مكان الرفع — محفوظ للمرة القادمة',
    fullPathLbl: 'مسار الملف الكامل',
    fullPathPending: 'اختر الوجهة بالأعلى لرؤية المسار الكامل.',
    autoTagTitle: 'إضافة وسم للملفات',
    autoTagDesc: 'يضيف رمز الموقع حتى يسهل التمييز على Drive.',
    autoTagPreview: 'معاينة:',
    dropTitle: 'اضغط هنا لإضافة ملفاتك',
    dropDesc: 'أو اسحب وأفلت · أي حجم · أي نوع',
    startUpload: 'ابدأ الرفع',
    startUploadN: 'ابدأ الرفع ({n})',
    cancelAll: '✕ إلغاء الكل',
    cancelAllConfirm: 'إلغاء كل عمليات الرفع ومسح الملفات المعلقة؟',
    filesHere: 'الملفات الموجودة',
    loadingFiles: 'جارٍ التحميل…',
    badgeLive: 'مباشر',
    badgeCached: 'محفوظ',
    noFilesYet: 'لا توجد ملفات بعد — كن أول من يرفع!',
    filesIn: '{s} في {g}',
    filesInCount: '{s} في {g} ({n})',
    level: 'المستوى',
    language: 'اللغات',
    waiting: 'في الانتظار',
    uploadingSt: 'جارٍ الرفع',
    pickFiles: 'اختر الملفات',
    wizDest: 'الوجهة',
    clearDone: 'مسح المكتمل',
    /* v2.9 */
    pcNotThere: 'الجهاز ({u}) لا يستجيب. تأكد أن نافذة الجسر مفتوحة على الجهاز ثم حاول مرة أخرى.',
    stallErr: 'توقف الإرسال — الجهاز لم يعد يستجيب. تمت إعادة التهيئة؛ حاول مرة أخرى.',
    diagEmpty: 'لا يوجد سجل بعد — ستظهر الإجراءات هنا.',
    diagCopied: 'تم نسخ السجل',
    diagTitle: 'سجل التشخيص',
    diagCopy: 'نسخ',
    diagClear: 'مسح',
    diagNote: 'يُسجَّل هنا كل خطوة — فحوصات الخادم، الرفع، الإشعارات، التذكيرات، الأخطاء — مع التاريخ والوقت. تُمسح الأسطر تلقائيًا بعد 7 أيام. إذا لم يعمل شيء فانسخ هذا السجل واقرأ آخر الأسطر.',
    newFolder: 'مجلد جديد',
    dlBtn: 'تنزيل',
    nfPh: 'اسم المجلد',
    nfCreated: 'تم إنشاء المجلد',
    nfExists: 'يوجد بالفعل مجلد بهذا الاسم (أو تم الرفض)',
    nfAskName: 'اكتب اسم المجلد أولًا',
    dlStarting: 'جارٍ تنزيل {n} ملف/ملفات… تحقق من مجلد التنزيلات',
    dlTooMany: 'حدد 12 ملفًا كحد أقصى للتنزيل دفعة واحدة',
    instApp: 'تثبيت التطبيق',
    instA2hs: 'التثبيت: من قائمة المتصفح ← "إضافة إلى الشاشة الرئيسية".',
    nothingDone: 'لا يوجد ما يُمسح',
    srvTestLbl: 'اختبار الأجهزة',
    gasTestLbl: 'اختبار درايف',
    srvColNm: 'الاسم',
    srvColUrl: 'العنوان',
    srvColFld: 'المجلدات',
    srvTesting: 'جارٍ الاختبار…',
    srvTestOk: '{n} — البريدج {v}، المجلدات جاهزة',
    srvTestPart: '{n} — متصل لكن مجلد ناقص (المعلم: {t} · المدرسة: {s})',
    srvTestFail: '{n} — غير متاح (هل البريدج شغّال؟)',
    srvTestBad: '{n} — رمز خاطئ',
    gasTesting: 'جارٍ اختبار درايف…',
    gasTestOk: 'درايف متصل — "{n}" · {c} صفوف',
    gasTestFail: 'درايف غير متاح — تحقق من رابط Apps Script',
    gasTestNeedsUpdate: 'السيرفر متصل لكن Code.gs فيه قديم — الصق ملف gas/Code.gs الجديد ثم اعمل Deploy بنسخة جديدة.',
    linksNeedUpdate: 'روابط الملفات تظهر بعد تحديث Code.gs على السيرفر (ملف gas/Code.gs في الحزمة) — حتى ذلك الوقت تظهر الأسماء والأحجام فقط.',
    dlFile: 'تنزيل',
    sortNew: 'الأحدث أولاً',
    sortOld: 'الأقدم أولاً',
    verLineTxt: 'RLS Uploader إصدار {v} — سكربت الدرايف إصدار {d}',
    rlsLocalHint: 'ملاحظة: الجهاز يستجيب أيضًا على العنوان http://rls.local:8080 — الشرح في قسم rls.local داخل الدليل.',
    portalLbl: 'بوابة المدرسة',
    portalSub: 'بوابة المعلمين — تفتح في المتصفح',
    qrLogin: 'دخول بالرمز — جارٍ الاتصال…',
    nameHint: 'اكتب الاسم واللقب — مثال: أحمد علي',
    nameTwoWords: 'من فضلك اكتب الاسم الكامل: الاسم واللقب (كلمتين)',
    retryFailed: 'إعادة المحاولة للفاشل',
    retryOne: 'إعادة',
    resumeAsk: 'لديك {n} ملف معلق من المرة السابقة. هل تريد رفعها الآن؟',
    resumeYes: 'ارفع الآن',
    resumeNo: 'لاحقًا',
    resumeKept: 'بقيت في القائمة — اضغط "ابدأ الرفع" وقتما تريد.',
    dupInQueue: '{n} ملف موجودة بالفعل في القائمة. هل تريد إضافتها مرة أخرى؟',
    dupDone: '{n} ملف تم رفعها سابقًا. هل تريد إضافتها مرة أخرى؟',
    pairFbMsg: 'هذا المتصفح لا يستطيع الوصول لجهاز المدرسة مباشرة. افتح نسخة التطبيق من جهاز المدرسة — ستبقى مسجلًا في مجلدك.',
    pairFbBtn: 'افتح نسخة المدرسة ←',
    uploaded: '✓ تم الرفع',
    failed: 'فشل',
    cancelled: '✕ ملغى',
    alreadyThere: '✓ موجود مسبقًا',
    configError: 'تعذر الوصول لسيرفر المدرسة: {e}',
    gradeRequired: 'الرجاء اختيار الصف أولاً',
    subjectRequired: 'الرجاء اختيار المادة أولاً',
    typeRequired: 'الرجاء اختيار مكان الرفع (المستوى / اللغات / كلاهما)',
    printNameRequired: 'الرجاء إدخال اسمك أولاً',
    uploadingTo: 'رفع إلى: {paths}',
    uploadSuccess: 'تم رفع {n} ملف بنجاح',
    uploadPartial: '{n} نجح، {m} فشل',
    uploadCancelled: 'تم إلغاء الرفع',
    failedOne: '{n} — {e}',
    subjectRecommended: '{s} عادةً يُرفع للمستوى واللغات. يمكنك تغييره بالأسفل.',
    subjectMustPick: 'الرجاء اختيار مكان رفع {s} بالأسفل (المستوى / اللغات / كلاهما).',
    subjectName_ar: 'العربية',
    subjectName_en: 'الإنجليزية',
    subjectName_fr: 'الفرنسية',
    subjectName_ma: 'الرياضيات',
    subjectName_qu: 'القرآن',
    subjectName_re: 'التربية الدينية',
    subjectName_sc: 'العلوم',
    subjectName_ic: 'الحاسوب',
    subjectName_ss: 'الدراسات الاجتماعية',
    pickFirst: 'اختر الوجهة أولاً',
    willGoTo: 'سيتم الرفع إلى',
    modeSubDrive: 'جوجل درايف · إنترنت',
    modeSubPc: 'الجهاز · شبكة المدرسة',
    restoredN: 'تم استرجاع {n} ملف — اضغط "ابدأ الرفع" لإرسالها.',
    sharedReceived: 'تم استلام {n} ملف من المشاركة! اختر الوجهة بالأعلى ثم اضغط "ابدأ الرفع".',
    shareFailed: 'عذرًا — لم يتم استلام الملفات المشتركة. افتح التطبيق وأضفها يدويًا.',
    iosBanner: 'آيفون / آيباد: نظام iOS لا يسمح بظهور التطبيق في قائمة المشاركة. افتح RLS Upload واستخدم زر "إضافة ملفات" — يعمل مع الصور والملفات وكل شيء.',
    modeSchool: 'بيانات المدرسة',
    modePrint: 'طباعة',
    modeTfiles: 'ملفات المعلم',
    modeSfiles: 'ملفات المدرسة',
    tfilesFolderLabel: 'ملفات المعلمين',
    sfilesFolderLabel: 'ملفات المدرسة (PC)',
    lblServer: 'إرسال إلى جهاز / سيرفر',
    serverHint: 'اختر الجهاز على شبكة المدرسة الذي يستلم الملفات — عدّل القائمة من الإعدادات.',
    browseTitle: 'الملفات على الجهاز',
    scopeMine: 'مجلدي',
    otaHint: 'مفتاحك — اكتبه على أي جهاز في تبويب ملفات المعلم لفتح مجلدك',
    codePlaceholder: 'أدخل المفتاح (مثل K7QM2P)',
    codeGo: 'فتح',
    codeOk: 'تم فتح مجلد: {n}',
    codeBad: 'المفتاح غير موجود على هذا الجهاز',
    otaCopied: 'تم نسخ المفتاح',
    scopeSchool: 'ملفات المدرسة',
    noServer: 'لا يوجد جهاز محفوظ — أضف واحدًا من الإعدادات.',
    srvDown: 'الجهاز غير متصل — تم حفظ الملف في قائمة الانتظار وسيُرسل تلقائيًا عند عودة الاتصال.',
    srvDownHttp: 'من تطبيق الإنترنت (https) يمنع الهاتف الإرسال المباشر لأجهزة http://. تم حفظ الملف في قائمة الانتظار. على شبكة المدرسة: افتح تطبيق الجهاز (الزر بالأسفل)، أو اسمح بـ "Insecure content" لهذا الموقع (كروم → ⋮ → إعدادات الموقع) وسيتم الإرسال تلقائيًا.',
    openServerApp: 'فتح تطبيق الجهاز',
    queuedShort: 'مؤجل',
    browseEmpty: 'لا توجد ملفات بعد.',
    browseErr: 'تعذر الوصول إلى الجهاز.',
    pairBtn: 'اقتران هاتف', pairBtnT: 'افتح شاشة رمز QR للاقتران على هذا الجهاز',
    srvSwitched: 'عنوان الجهاز غير متاح — تم التحويل إلى هذا الجهاز. أعد الإرسال.',
    sentBefore: 'أُرسلت من قبل',
    selOne: 'تحديد', bulkN: 'تم تحديد {n}',
    selMove: 'نقل إلى…', selDelete: 'حذف إلى _trash',
    delConfirm: 'نقل {n} ملف إلى مجلد _trash؟ (قابل للاستعادة)',
    movedN: 'تم نقل {n} ملف', delN: 'تم حذف {n} ملف → _trash',
    moveTitle: 'نقل {n} ملف — اختر مجلدًا', moveHereBtn: 'نقل إلى هنا',
    noSubFolders: 'لا توجد مجلدات فرعية هنا',
    searchPh: 'ابحث في هذا المجلد ومجلداته الفرعية…',
    searching: 'جارٍ البحث…', noResults: 'لا توجد ملفات مطابقة',
    resultsN: 'تم العثور على {n} ملف',
    setSrvHd: 'الأجهزة / السيرفرات على شبكة المدرسة',
    srvAddLbl: 'إضافة جهاز / سيرفر',
    srvNote: 'تصل الهواتف إلى هذه الأجهزة عبر شبكة المدرسة — استخدم العنوان الذي يظهر عند تشغيل البرنامج على الجهاز مثل <b>http://192.168.1.50:8080</b>. يجب تشغيل <b>Start-RLS-Bridge.bat</b> على الجهاز. فتح التطبيق من جهاز (http://…:8080) يضيفه تلقائيًا.',
    setNameHd: 'اسمك (ملفات المعلم والطباعة)',
    setNameNote: 'ملفات Teacher Files تُحفظ في مجلدك الخاص بهذا الاسم. محفوظة على هاتفك فقط.',
    setTokHd: 'رمز الاتصال بالجهاز',
    setTokNote: 'يجب أن يطابق الرمز المكتوب في أعلى bridge.ps1 على الجهاز.',
    setGasHd: 'بيانات المدرسة — رابط Apps Script (متقدم)',
    setGasNote: 'يُستخدم لبيانات المدرسة والطباعة (Drive). غيّره فقط إذا نشرت Apps Script جديدًا.',
    setSaveLbl: 'حفظ الإعدادات',
    setCancelLbl: 'إغلاق',
    setSaved: 'تم حفظ الإعدادات ✓',
    notifHd: 'الإشعارات',
    notifEnableLbl: 'تشغيل الإشعارات',
    /* v2.2.2 — بطاقة السؤال عند الفتح (الضغط هنا هو ما يطلبه المتصفح) */
    askTitle: 'تشغيل الإشعارات؟',
    askBody: 'استلم تذكيرات حصصك حتى والتطبيق مغلق — قبل كل حصة بـ 3 دقائق، من المدرسة. يمكنك التغيير في أي وقت من الإعدادات.',
    askYes: 'تشغيل',
    askNo: 'ليس الآن',
    /* v2.2.2 — قفل OneSignal لعنوان الموقع (فتح التطبيق من عنوان آخر) */
    osOriginTitle: 'الإشعارات لا تعمل من هذا العنوان',
    osOriginBody: 'خدمة إشعارات المدرسة (OneSignal) مسجّلة على {allowed} فقط، لكن هذا الجهاز فتح التطبيق من {here}. افتح التطبيق من {allowed} — أو إذا كان {here} هو العنوان الرسمي الجديد فأضِفه في لوحة OneSignal (Settings ← Web ← Site URL) ثم اضغط «تشغيل الإشعارات» مرة أخرى.',
    osOriginGo: 'افتح التطبيق الرسمي',
    osOriginNone: '(غير معروف — انظر سجل التشخيص)',
    diagOsOrigin: 'رفضت OneSignal هذا العنوان ({h}) — وهي مقيّدة بـ {a}. افتح التطبيق من {a}، أو أضِف {h} كعنوان الموقع في لوحة OneSignal، ثم اضغط «تشغيل الإشعارات» مرة أخرى.',
    diagSdkErr: 'تعذّر تشغيل OneSignal: {e} — تحقق من الإنترنت ثم اضغط «تشغيل الإشعارات» مرة أخرى.',
    notifDisableLbl: 'إيقاف',
    notifTestLbl: 'أرسل لي تجربة',
    notifAdminLbl: 'الإدارة — إرسال وجدولة',
    notifUrlLbl: 'سيرفر الإشعارات (رابط Apps Script)',
    notifTokenLbl: 'رمز الإدارة',
    notifAudLbl: 'إرسال إلى',
    notifAudAll: 'الجميع',
    notifModeAll: 'الجميع',
    notifModeGrades: 'المراحل',
    notifModeClasses: 'الفصول',
    notifModeNames: 'الأسماء',
    notifModeSegs: 'مجموعة Segment',
    notifNoGrades: 'لا توجد مراحل بعد — تظهر هنا بعد تسجيل المعلمين من التطبيق',
    notifNoClasses: 'لا توجد فصول بعد — تظهر هنا بعد تسجيل المعلمين من التطبيق',
    notifNoSegs: 'لا توجد مجموعات — أنشئ واحدة في لوحة OneSignal (Audience ← Segments)',
    notifRegEmpty: 'لا أحد مسجَّل بعد — يظهر المعلمون هنا بعد تشغيل الإشعارات من التطبيق',
    notifRegInfo: '{n} معلم مُشغّل · المراحل: {g} · الفصول: {c}',
    notifNeedGroup: 'اختر عنصرًا واحدًا على الأقل من المجموعة التي حددتها',
    notifTitlePh: 'العنوان — مثال: حصة العلوم غدًا ١٠ صباحًا',
    notifMsgPh: 'الرسالة — مثال: أحضروا دفتر المختبر. القاعة ٤.',
    notifWhenLbl: 'الجدولة في (اتركه فارغًا للإرسال الآن)',
    notifSendLbl: 'إرسال الآن',
    notifSchedLbl: 'جدولة',
    notifQueueLbl: 'تحديث القائمة',
    notifQueueEmpty: 'لا شيء مجدول أو مُرسل بعد',
    notifStatusOn: 'مُشغّلة — سيستلم هذا الهاتف الإشعارات ✓',
    notifStatusBlocked: 'محجوبة من المتصفح — أندرويد: اضغط الأيقونة بجوار شريط العنوان ← إعدادات الموقع ← الإشعارات ← اسمح ثم اضغط تشغيل مرة أخرى. آيفون: أعد إضافة التطبيق للشاشة الرئيسية واسمح بالإشعارات.',
    notifStatusOff: 'مُغلقة — شغّلها لتصلك تذكيرات الحصص والتعاميم',
    notifStatusHttp: 'الإشعارات تعمل في التطبيق المثبَّت عبر HTTPS — لا في معاينة الواي فاي',
    notifStatusStale: 'مُشغّلة — لكن هذا المتصفح فقد اشتراك الإشعارات. اضغط «تشغيل الإشعارات» مرة واحدة للإصلاح (صامت وسريع).',
    notifNote: 'تذكيرات الحصص والتعاميم المدرسية — حتى والتطبيق مغلق. آيفون: ثبّت التطبيق على الشاشة الرئيسية أولًا ثم شغّل الإشعارات.',
    notifOnToast: 'الإشعارات مُشغّلة ✓',
    notifOffToast: 'تم إيقاف الإشعارات',
    notifWaitToast: 'تم الحفظ — ستصلك الإشعارات عندما يؤكدها المتصفح',
    notifFail: 'تعذر التشغيل',
    notifTestSent: 'أُرسل إشعار تجربة — تحقق من هاتفك',
    notifZeroHint: 'لم يستجب أي جهاز — اضغط «تشغيل الإشعارات» أولاً وانتظر علامة ✓ ثم أعد المحاولة.',
    notifTestOldBackend: 'السيرفر ما زال على النسخة القديمة التي تطلب رمز الإدارة للتجربة خطأً. استبدل ملفي الباكند (WeekSchedule.gs + Notifications.gs من SETUP-v1.4.3) وانشر نسخة جديدة — بعدها التجربة بدون أي رمز نهائيًا.',
    notifMgrLbl: 'فتح مدير الرسائل',
    notifNeedToken: 'أدخل رمز الإدارة أولاً',
    notifNeedText: 'اكتب عنوانًا أو رسالة أولاً',
    notifNeedDate: 'اختر التاريخ والوقت للجدولة',
    notifBadDate: 'اختر وقتًا في المستقبل',
    notifSentTo: 'وصلت إلى {n} جهاز — التفاصيل في لوحة OneSignal',
    notifScheduled: 'تمت الجدولة ✓ OneSignal ستُرسله في الوقت المحدد — بدون نت في المدرسة وبدون جهازك',
    notifCancelDone: 'أُلغيت ✓',
    notifPendLbl: 'بالانتظار',
    notifAudHint: 'اختر الجميع، أو اضغط أسماء للإرسال لمجموعة محددة',
    notifSending: 'جارٍ الإرسال…',
    notifDiagLbl: 'تشخيص',
    diagHd: 'التشخيص — كل البنود يجب أن تكون ✓:',
    diagCrash: 'واجه التشخيص خطأً غير متوقع (هذا السطر بدل الشاشة الفارغة): {e} — أعد فتح التطبيق وشخّص مرة أخرى، وإن تكرر أرسل هذا السطر للإدارة.',
    diagHttpsOk: 'اتصال HTTPS آمن',
    diagHttpsBad: 'ليس HTTPS — افتح التطبيق من https://rlsschools.github.io',
    diagPermGranted: 'إذن المتصفح: مسموح',
    diagPermDefault: 'إذن المتصفح: لم يُطلب بعد — اضغط «السماح» في نافذة المتصفح',
    diagPermDenied: 'إذن المتصفح: محجوب — أندرويد: اضغط الأيقونة بجوار شريط العنوان ← إعدادات الموقع ← الإشعارات ← اسمح؛ آيفون: أعد إضافة التطبيق إلى الشاشة الرئيسية ثم اسمح بالإشعارات',
    diagIosHint: 'آيفون: افتح التطبيق من أيقونة الشاشة الرئيسية (أضفه للشاشة الرئيسية أولاً) — الإشعارات لا تعمل من تبويب سفاري عادي',
    diagSdkNotLoaded: 'لم يُحمَّل OneSignal — تأكد من الإنترنت ثم أعد فتح التطبيق',
    diagOsNoId: 'OneSignal: غير مسجل بعد — اضغط تشغيل مرة واحدة',
    diagSubOk: 'اشتراك الإشعارات: مُفعّل ({id})',
    diagSubNo: 'اشتراك الإشعارات: غير موجود — اضغط تشغيل الإشعارات ثم «السماح»، وبعدها أعد التشخيص',
    diagSwOk: 'Service Worker: {n} مسجل ({urls})',
    diagSwMissing: 'Service Worker: لا يوجد — افتح التطبيق مرة مع الإنترنت',
    diagBackendOk: 'سيرفر Apps Script: الإصدار {v} · معرّف التطبيق {app} · مفتاح REST {rk}',
    diagBackendErr: 'خطأ سيرفر Apps Script: {e}',
    diagNoRestKey: 'مفتاح OneSignal REST غير موجود على السيرفر — ضعه في Notifications.gs (ONE_SIGNAL_REST_KEY) ثم انشر إصدارًا جديدًا',
    diagOldBackend: 'السيرفر قديم — تأكد أن doPost في Apps Script يستدعي notifyDoPost لـ view=notify (وليس notifyDoGet)، احفظ ثم انشر إصدارًا جديدًا',
    diagLocalOn: 'مفتاح التطبيق',
    diagSwitchHint: 'اضغط تشغيل الإشعارات للاشتراك',
    diagSheetOk: 'ورقة NotifyUsers: الصف محفوظ ✓ ومعرّف OneSignal محفوظ (آخر ظهور {d})',
    diagSheetNoOsid: 'ورقة NotifyUsers: الصف موجود لكن معرّف OneSignal ناقص — اضغط تشغيل الإشعارات ثم Diagnose مرة أخرى',
    diagSheetNone: 'ورقة NotifyUsers: لا يوجد صف لك بعد — اضغط تشغيل الإشعارات مرة واحدة ثم Diagnose',
    diagSheetErr: 'فشل التحقق من ورقة NotifyUsers: {e}',
    diagAlias: 'مفتاح الإرسال (external ID): {a}{fb}',
    diagTtLinked: 'الجدول: مرتبط بالمعلم {id} — {n} حصة في الأسبوع',
    diagTtNone: 'الجدول: لم يتم مطابقة معلم — معرّف البوابة يجب أن يساوي معرّفًا في ورقة Teacher',
    diagTtNext: 'الحصة القادمة: {x}',
    notifBlkTitle: 'الإشعارات محظورة',
    dlgOk: 'حسناً',
    notifRemindLbl: 'جدولة تنبيهات الحصص (غداً)',
    myClHd: 'حصصي — هذا الأسبوع',
    myClToday: 'اليوم',
    myClNeedName: 'اكتب اسمك في الإعدادات أولاً.',
    myClNeedId: 'أضف كود المعلم أولاً — افتح البوابة من التطبيق أو اضغط «تشغيل الإشعارات»؛ سيُطلب مرة واحدة ويُحفظ.',
    myClNone: 'لم تُرجع المدرسة أي حصص لهذا الكود. تحقق من الكود ثم اضغط «تحديث» — إذا كان خادم المدرسة بطيئًا فالمحاولة التالية تجلب الجدول عادةً.',
    myClTestLbl: 'تجربة تنبيه الحصة (من خادم المدرسة)',
    myClTestSent: 'تم إرسال تنبيه تجريبي — تحقق من هاتفك',
    mySchedLbl: 'جدولي',
    mySchedSub: 'حصص هذا الأسبوع',
    /* v4.1.0 — زر مهام المدرسة في الشاشة الرئيسية */
    tasksLbl: 'مهام المدرسة',
    tasksSub: 'لوحة · مهام متكررة · نقاط متابعة · ملاحظات',
    mySchedTitle: 'جدولي — هذا الأسبوع',
    /* v1.5 — الجدول الواضح + النسخة المحفوظة */
    myClSaved: 'محفوظ على هذا الهاتف · تحديث {d}',
    myClOffline: 'بدون إنترنت — يُعرض الجدول المحفوظ · تحديث {d}',
    myClNow: 'الآن',
    myClNext: 'التالية',
    /* v2.11 — شارات الأيام النسبية على بطاقات الجدول */
    myClTomorrow: 'غدًا',
    myClNextWeek: 'الأسبوع القادم',
    /* v2.3.0 — «الآن والقادم» + قوالب الصفوف */
    nnTitle: 'الآن والقادم',
    nnCount: '{n} حصة اليوم · {m} متبقية',
    nnEndsIn: 'تنتهي بعد {n} دقيقة',
    nnStartsIn: 'تبدأ بعد {n} دقيقة',
    nnComing: 'ثم',
    nnBreak: 'فسحة الآن',
    nnNextAt: 'الحصة القادمة {t}',
    nnDone: 'لا حصص متبقية اليوم',
    nnDoneWeek: 'لا حصص متبقية هذا الأسبوع',
    nnNextDay: 'اليوم القادم',
    nnTomorrow: 'غدًا',
    /* v2.5.0 — الحصص المتزامنة في البطاقة + زر الانتقال إلى الآن */
    nnJump: 'الانتقال إلى الحصة الجارية الآن',
    nnJumpShort: 'اذهب إلى الآن',
    nnNowMany: '{n} حصص جارية الآن',
    nnAtOnce: '{n} حصص في نفس الوقت',
    tplBtn: 'الجدول العام',
    tplTitle: 'الجدول العام — توقيتات الصفوف',
    tplLoading: 'تُحمَّل قوالب المدرسة…',
    tplErr: 'تعذّر تحميل قوالب الصفوف',
    tplEngineFail: 'خادم المدرسة لا يحتوي على محرك الجدول المحدَّث بعد — يجب تحديث ملف Timetable.gs في Apps Script: الصق gas/Timetable.js المحدَّث ثم Deploy → Manage deployments → Version: New version، ثم أعد المحاولة.',
    tplCached: 'بدون إنترنت — تُعرض النسخة المحفوظة',
    tplNone: 'لا توجد قوالب صفوف على خادم المدرسة بعد',
    /* v2.3.1 — schedule view switch + templates timeline */
    schedViewList: 'عرض قائمة',
    schedViewGrid: 'عرض جدولي — الأيام صفوف وأرقام الحصص أعمدة',
    schedFull: 'جدول بملء الشاشة',
    schedFiles: 'إرسال ملفات',
    schedCardBtn: 'عودة إلى البطاقة',
    tplPeriod: 'الحصة',
    tplBreak: 'فسحة',
    tplPrayer: 'فسحة صلاة مقسومة',
    tplCancelled: 'ملغاة لهذا الصف (الوقت يُقسم بين الحصتين)',
    tplMin: 'دقيقة',
    tplPerDur: '{n} دقيقة/حصة',
    tplClasses: '{n} فصل/فصول',
    /* v1.5 — عناوين بطاقة حالة الإشعارات */
    notifStateOn: 'الإشعارات مُشغّلة',
    notifStateOff: 'الإشعارات مُغلقة',
    notifStateStale: 'تحتاج إصلاحًا بضغطة واحدة',
    notifStateBlocked: 'محجوبة من المتصفح',
    notifStateHttp: 'وضع المعاينة — لا إشعارات هنا',
    /* v1.5.1 — شريط الإعدادات + تذكيرات الهاتف دون إنترنت */
    setTopTitle: 'الإعدادات',
    remTrig: '{n} تذكير حصة مُبرمَج — منبّه المتصفح والتطبيق وعامل الخلفية كلها تطلقه وقت الحصة بإنترنت أو بدونه. وللمنبّه الذي يرنّ حتى والتطبيق مغلق تمامًا أضِفها إلى تقويم هاتفك (الزر بالأسفل).',
    remOpen: '{n} تذكير حصة مُبرمَج — يصل أثناء فتح التطبيق أو بقائه في الخلفية، بإنترنت أو بدونه. وللمنبّه الذي يرنّ حتى والتطبيق مغلق تمامًا أضِفها إلى تقويم هاتفك (الزر بالأسفل).',
    remOff: 'تذكيرات الهاتف مغلقة — تُبرمَج تلقائيًا فور السماح بالإشعارات',
    remNone: 'لا توجد حصص قادمة لبرمجة تذكيراتها الآن',
    remNotifTitle: 'تذكير بحصة',
    /* v1.5.2 — تجربة التذكير دون إنترنت + القناة المزدوجة */
    remTestHd: 'تجربة التذكير دون إنترنت',
    remTestInLbl: 'يظهر التنبيه بعد',
    remTestLbl: 'تشغيل التنبيه التجريبي',
    remTestCancelLbl: 'إلغاء التجربة',
    remTestArmed: '<b>التجربة مُبرمَجة ✓</b> — يظهر الإشعار الساعة {t} (بعد {s}).',
    remTestChanTrig: 'القناة: منبّه المتصفح — يظهر بدون إنترنت وحتى مع التطبيق مغلقًا (طالما المتصفح شغّال).',
    remTestChanTimer: 'القناة: مؤقّت داخل التطبيق — يظهر بدون إنترنت أثناء فتح التطبيق على هذا الهاتف.',
    remTestFired: '<b>ظهر الإشعار الساعة {t} ✓</b> — إن ظهرت رسالة الإشعار الآن فتذكيرات هذا الهاتف تعمل حتى بدون إنترنت، ولم يُستخدم النت أصلًا.',
    remTestNeedPerm: 'شغّل الإشعارات أولاً (اضغط «تشغيل الإشعارات») ثم شغّل التجربة.',
    remTestArmedToast: 'التجربة مُبرمَجة — يظهر الإشعار بعد {s}',
    remTestNotifTitle: 'تجربة — تذكير دون إنترنت',
    remTestNotifBody: 'تعمل! هذا الهاتف يُطلق تذكيراته بنفسه حتى بدون إنترنت.',
    remDualNote: 'قناتان تعملان معًا: خادم المدرسة يرسل التذكيرات عبر الإنترنت (OneSignal)، وهذا الهاتف يُطلق تذكيراته المحلية من الجدول المحفوظ — فتصل التذكيرات بالإنترنت أو بدونه.',
    remMissedBody: 'تذكير حصة فات',
    /* v1.7.0 — تكامل حقيقي مع تقويم Google */
    gcalBtn: 'إعدادات التقويم — الأوقات والمدة والإضافة / الإزالة',
    gcalHd: 'حصصي ← تقويم الهاتف',
    gcalCount: '{n} حصة أسبوعية في الجدول المحفوظ:',
    gcalNone: 'لا توجد حصص محفوظة بعد — افتح «جدولي» مرة واحدة والإنترنت يعمل، ثم ارجع هنا.',
    /* v4.1.0 — مسار ملف الـ .ics أُزيل بالكامل: مزامنة Google الحقيقية هي
     * التكامل الوحيد — كل نصوص الملف والإزالة اليدوية أُزيلت */
    /* v1.6.0 — بطاقة الإعدادات صارت بطاقة التقويم والمزامنة */
    icsHd: 'التقويم والتنبيهات على هاتفك',
    icsNote: 'مزامنة Google واحدة — كل حصصك تدخل تقويمك بقاعدة تذكير المدرسة، تتكرر أسبوعيًا حتى نهاية الفصل. أعد المزامنة بعد أي تغيير في الجدول.',
    calTestClearBtn: 'حذف تنبيه التجربة',
    calTestClearNote: 'يلغي اختبار المنبهات المحلية ويحذف جميع إشعارات التجربة.',
    calTestClearDone: 'أُزيل تنبيه التجربة — تم تنظيف الإشعارات',
    /* v2.7.0 — مزامنة Google Calendar (تطبيق المساعد) */
    calSyncNow: 'مزامنة التقويم الآن',
    calSyncRemove: 'إزالة من تقويمي وفصل الربط',
    calSyncRemoveArm: 'اضغط مرة أخرى لتأكيد الإزالة',
    calSyncRemoveNone: 'لا يوجد رابط مزامنة على هذا الهاتف بعد — زامن أولًا',
    calSyncRemoveOpened: 'فُتحت صفحة الإزالة — أكّد هناك لحذف كل المواعيد',
    calSyncResetDone: 'أُزيل سجل المزامنة من هذا الهاتف',
    calSyncOpened: 'فُتحت Google — أكّد المزامنة في صفحة المدرسة',
    calSyncNoBackend: 'التطبيق الرئيسي لا يُصدر رابط المزامنة بعد — اطلب من الإدارة تحديثه (calsynclink)',
    calSyncErr: 'تعذر الحصول على رابط المزامنة — تحقق من الاتصال وأعد المحاولة',
    calSyncNone: 'لا حصص في الجدول المحفوظ بعد',
    calSyncHd: 'مزامنة Google Calendar',
    calSyncRemNote: 'التنبيه قبل كل حصة — يُرسل مع كل مزامنة',
    /* v4.0.3 — الأرقام الثلاثة تُعدَّل من صفحة المزامنة نفسها الآن */
    calSyncRemNote3: 'الأرقام الثلاثة (قبل الحصة · بعد الفسحة · بعد فسحة الصلاة) تُرسل مع كل مزامنة — عدِّلها مرة واحدة من صناديق «تنبيهات الحصص» في صفحة المزامنة نفسها قبل الضغط على تأكيد.',
    calSyncNote: 'تُضاف الحصص إلى تقويم «RLS Smart Timetable» في حسابك على Google. المزامنة يدوية وتتأكيدك أنت — كررها كلما تغيّر الجدول.',
    calSyncStatusNone: 'لا حصص للمزامنة بعد',
    calSyncStatusNever: 'لم تتم المزامنة بعد — حصصك داخل التطبيق فقط',
    calSyncStatusOk: 'تمت المزامنة ✓ — {d}',
    calSyncStatusStale: 'الجدول تغيّر — المزامنة مطلوبة (آخر مزامنة: {d})',
    calSyncStatusRemoved: 'طلبت الإزالة {d} — أكّد في الصفحة المفتوحة',
    calSyncStaleLine: 'جدولك تغيّر بعد آخر مزامنة — أعد المزامنة ليطابق تقويم Google الجدول الجديد',
    calSyncBanner: 'جدولك تغيّر — أعد مزامنة تقويم Google',
    calSyncBannerGo: 'إعادة المزامنة الآن',
    /* v4.0.4 — مُبدّل الحساب أُزيل: نستخدم الحساب الأول (الافتراضي) فقط */
    calSyncAcctOpened: 'فتح مُختار حساب Google — اختر الحساب ثم أكّد المزامنة',
    /* v4.0.3 — تحذير حساب Google الأول — بالعربية أيضًا */
    acctFirstNote: 'عطل معروف في Google (لا يمكن إصلاحه من جهتنا): في شاشة اختيار الحساب اختر حسابك الأول (الافتراضي) — قد يفشل التفويض عند اختيار حساب آخر.',
    /* v4.0.3 — إدخال إزالة واحد: يفتح صفحة الإزالة في المساعد حيث الخطوتان معًا */
    calSyncRemoveEntry: 'إزالة المزامنة — خطوتان في صفحة واحدة',
    /* v2.7.0/1 — دليل المزامنة (خطوات بالصور، كل شاشات Google بالتفصيل) */
    wizTitle: 'كيف تزامن جدولك مع Google Calendar',
    wizStep: 'الخطوة {n} من {m}',
    wizBack: 'السابق',
    wizNext: 'التالي',
    wizFinish: 'فهمت',
    wizDont: 'لا تظهر مرة أخرى',
    wizDontDone: 'لن تظهر مرة أخرى',
    wizGuide: 'اشرح لي الخطوات (بالصور)',
    wizShotOpen: 'اضغط لعرض الصورة بحجمها الكامل',
    /* v2.13 — شاهد اسمك قبل أي حفظ */
    tcConfirm: 'هل هذا أنت؟ لن يُحفظ أي شيء قبل تأكيدك.',
    tcYes: 'نعم، هذا أنا',
    tcNo: 'ليس أنا',
    tcNotMe: 'لم يُحفظ شيء — تأكد من الكود وحاول مرة أخرى.',
    /* v3.6 — علامة ما بعد الفسحة + رسالة الصفوف بلا حصص */
    afterBrkChip: 'بعد الفسحة',
    spDutyNoSess: 'صفوفك: {c} — لم يُسجّل لها أي حصص في جدول المدرسة بعد. اطلب من الإدارة التحقق من الجدول ثم حدّث.',
    /* v3.6 — مستعاد: تلميحات الأزرار + زر تثبيت الآيفون */
    themeBtnT: 'المظهر',
    langBtnT: 'اللغة',
    instAppIos: 'التثبيت على الآيفون',
    /* v3.5 — خطوات التثبيت أولًا ثم خطوات المزامنة */
    wzInstallAndT: 'أولًا — ثبّت التطبيق (Android)',
    wzInstallAndX: 'افتح rlsschools.github.io في Chrome ← القائمة ⋮ ← «إضافة إلى الشاشة الرئيسية» ← «تثبيت». بعدها يفتح التطبيق كأي تطبيق مثبّت — والتنبيهات تعمل أفضل.',
    wzInstallIosT: 'أولًا — ثبّت التطبيق (iPhone)',
    wzInstallIosX: 'افتح rlsschools.github.io في Safari ← اضغط زر المشاركة ← «إضافة إلى الشاشة الرئيسية» ← «إضافة». يفتح التطبيق من أيقونته الخاصة كأي تطبيق. ولإضافة الحصص لتقويم الآيفون: ثبّت تطبيق «Google Calendar» المجاني من App Store وسجّل الدخول بنفس الحساب — تقويم الآيفون الأصلي لا يتزامن مع حساب Google تلقائيًا.',
    wz1T: 'افتح الجدول ← «منبّهات الحصص والإعدادات»',
    wz1X: 'المزامنة مع التقويم داخل شاشة المنبهات في جدولك.',
    /* v4.0.3 — الأرقام تُعدَّل في صفحة المزامنة نفسها */
    wz2T: 'اضغط «مزامنة التقويم الآن»',
    wz2X: 'الأرقام الثلاثة للتنبيه تُعدَّل في صفحة المزامنة نفسها — قبل التأكيد مباشرة — وتُرسل مع كل مزامنة.',
    wz3T: 'بطاقة المراجعة — اضغط «فتح صفحة Google»',
    wz3X: 'يعرض لك التطبيق إعداداتك (التنبيه والمدة) وزرًا أزرقًا كبيرًا يفتح صفحة مزامنة المدرسة في تبويب جديد — إن رأيت صفحة فارغة يومًا، هذا الزر هو الطريقة الصحيحة دائمًا.',
    wz4T: 'Google يسأل: اختر حسابًا',
    wz4X: 'اختر حساب Google الخاص بك — دائمًا الحساب الأول في القائمة (عطل معروف في Google قد يفشل التفويض مع حساب آخر). الحصص تُضاف إلى الحساب الذي تختاره.',
    wz5T: 'إذا قالت Google «التطبيق غير موثّق»',
    wz5X: 'هذا طبيعي مع تطبيق المدرسة. اضغط «متابعة» أو «مراجعة الأذونات» — تطبيق مدرستك لا يعمل بدون كودك. إن لم تظهر لك هذه الشاشة، تجاوز هذه الخطوة.',
    /* v4.0.4 — الشاشة الثانية الحقيقية (لم يوثّق) صارت خطوة مستقلة */
    wzAdvT: '«Google لم يوثّق هذا التطبيق»',
    wzAdvX: 'نفس السبب: المدرسة لم تشترِ شارة التحقق من Google. اضغط «الانتقال إلى Al-Rasheed Smart Timetable (غير آمن)» — هذا تطبيق مدرستك نفسها. إن لم تظهر لك هذه الشاشة، تجاوز هذه الخطوة.',
    wz6T: 'شاشة الأذونات — اضغط «Continue»',
    wz6X: 'Google تعرض ماذا يستطيع التطبيق: رؤية وتعديل وإنشاء وحذف نهائي لمواعيد التقويمات التي أنشأها التطبيق نفسه فقط (هذا هو تقويم «RLS Smart Timetable») ورؤية بريد حسابك — لا شيء آخر، وبقية تقويماتك خارج نطاق وصوله. اترك «Select all» معلَّمًا واضغط «Continue».',
    wz7T: 'صفحة مزامنة المدرسة — اضغط الزر البنفسجي',
    wz7X: 'تعرض حسابك وأرقام التنبيه الثلاثة — عدِّلها هناك إن أردت ثم اضغط الزر الكبير.',
    /* v4.0.3 — خطوة الانتظار: التحميل جزء من التدفق */
    wz7loadT: 'أثناء المزامنة — انتظر فقط',
    wz7loadX: 'تظهر شاشة الانتظار: تستغرق المزامنة ٣–٥ دقائق تقريبًا — أبقِ الصفحة مفتوحة. عند الانتهاء تظهر شاشة النجاح تلقائيًا.',
    wz8T: 'تم — ابحث عن تقويم «RLS Smart Timetable» في Google Calendar',
    wz8X: 'كل حصة موجودة بتنبيهك حتى نهاية الفصل.',
    wz9T: 'عند تغيّر الجدول — مزامنة بضغطة واحدة',
    /* v4.0.4 — إعادة المزامنة لا تُعيد فتح الصور أبدًا: شريط واحد وزر واحد،
     * والدليل المصوَّر اختياري من «دليل المزامنة». */
    wz9X: 'يظهر شريط واحد بزر واحد: «إعادة المزامنة الآن». الصور لا تُفتح من جديد — اضغط الزر وأكّد وينتهي الأمر. والدليل المصوَّر الكامل يبقى داخل «دليل المزامنة» وقتما شئت.',
    /* v2.7.1 — بطاقة المراجعة (لا صفحة فارغة أبدًا) */
    revHd: 'جاهز — ضغطة واحدة تفتح Google',
    revRem: 'التنبيه: {n} دقيقة قبل كل حصة',
    /* v4.0.2 — الأرقام الثلاثة على بطاقة المراجعة */
    revRem3: 'التنبيهات: {n} دقيقة قبل الحصة · {b} بعد الفسحة · {p} بعد فسحة الصلاة',
    revWeeks: 'المدة: {n} أسبوعًا · من {d}',
    revCal: 'تُضاف الحصص إلى تقويم «RLS Smart Timetable»',
    revGo: 'فتح صفحة Google ومواصلة المزامنة',
    revWarn: 'الشاشات التالية من Google: اختيار الحساب ← (ربما) «التطبيق غير موثّق» ← «لم يوثّق» ← اضغط «Continue».',
    revWarn2: 'تُفتح الصفحة في تبويب جديد. الزر الأزرق رابط حقيقي — لا يمكن أن يفتح صفحة فارغة أبدًا.',
    revNoBackendHd: 'تطبيق المدرسة الرئيسي غير محدّث بعد',
    revNoBackend: 'التطبيق الرئيسي لا يُصدر روابط المزامنة بعد (إجراء المزامنة غير موجود). اطلب من الإدارة إضافته — حتى ذلك الحين تُعرض هذه الشاشة بدل المزامنة.',
    revClose: 'إغلاق',
    revErrHd: 'تعذر الحصول على رابط المزامنة',
    revErr: 'تحقق من الاتصال وأعد المحاولة. إن استمرت المشكلة اطلب من الإدارة فحص التطبيق الرئيسي.',
    revRetry: 'إعادة المحاولة',
    /* v2.7.0 — الإدارة: تأكيد المعلم قبل حفظ أي كود */
    admSpChecking: 'جارٍ التحقق من الكود…',
    admSpBadCode: 'الكود {c} غير موجود في كشف المعلمين — تأكد منه قبل الحفظ',
    admSpOffline: 'لا يوجد اتصال — لا يمكن التحقق من الكود الآن',
    admSpConfirmHd: 'تأكيد قبل الحفظ',
    admSpIs: 'الكود {c} = {n}',
    admSpCur: 'التعيين الحالي: {c}',
    admSpNew: 'الجديد: {c}',
    admSpWarn: 'الحفظ سيغطي التعيين السابق لهذا الكود.',
    admSpYes: 'تأكيد الحفظ',
    admSpNo: 'إلغاء',
    admSpSaving: 'جارٍ الحفظ…',
    admSpCancelled: 'أُلغي — لم يُحفظ أي تغيير',
    /* v4.1.0 — نصوص ملفات التحديث/الإزالة أُزيلت مع مسار الـ ICS؛
     * تنبيه تغيّر الجدول يشير الآن إلى مسار إعادة المزامنة الوحيد */
    calToastChanged: 'تغيّر الجدول — أعد مزامنة تقويم Google (الإعدادات ← حصصي)',
    breakBefore: 'فسحة قبل هذه الحصة',
    comeEarly: 'احضر قبلها بـ {n} دقيقة',
    actCall: 'اتصال',
    actCopy: 'نسخ',
    copied: 'تم نسخ رقم الهاتف ✓',
    calling: 'جارٍ فتح الاتصال…',
    phLbl: 'رقم هاتفي (ليتواصل معي قسم المدرسة)',
    phNote: 'يُطلب مرة واحدة مع كود المعلم. المدرسة تحفظه للاتصال بك — رقمك لا يظهر أبدًا داخل تذكيراتك؛ أرقام معلمي الصفوف تظهر للمعلم الخاص فقط. الأرقام المصرية تبدأ بـ 01 (11 رقمًا مثل 01126256222) أو +20 — ويُحفظ الصفر الأول كما كتبته بالضبط.',
    phPh: '01xxxxxxxxx  ·  مثل 01126256222',
    phSaved: 'تم حفظ رقم الهاتف ✓ — كما كتبته تمامًا مع الصفر الأول',
    phBad: 'أدخل رقمًا صحيحًا — 11 رقمًا تبدأ بـ 01 (مثل 01126256222)، أو بكود الدولة مثل +201126256222',
    phBtn: 'حفظ الرقم',
    phonesBtn: 'أرقام هواتف المعلمين',
    phonesTitle: 'أرقام هواتف المعلمين — اضغط الرقم للاتصال، اضغط مطولًا للنسخ',
    phonesNone: 'لا توجد أرقام محفوظة بعد — يُطلب الرقم من كل معلم عند إدخال كوده',
    phonesErr: 'تعذّر تحميل الأرقام — تحقق من رابط السيرفر ورمز الإدارة',
    /* v1.9.0 → v4.0.3 — الأرقام الثلاثة تُعدَّل من صفحة المزامنة (المساعد) */
    remLeadBad: 'أدخل دقائق صحيحة من 0 إلى 120',
    /* v2.2.0 — لوحة الإعدادات: ست بلاطات، كل واحدة تفتح نافذتها الخاصة */
    setTileAccountT: 'الحساب', setTileAccountD: 'كود المعلم · اسمك · رقم هاتفك',
    setTileNotifT: 'الإشعارات', setTileNotifD: 'تشغيل · اختبار · اختبار التذكير دون إنترنت',
    setTileClassesT: 'حصصي والتقويم', setTileClassesD: 'الجدول الأسبوعي · منبّهات الحصص · دليل المزامنة',
    setTileDevicesT: 'الأجهزة والسيرفرات', setTileDevicesD: 'الأجهزة على شبكة المدرسة · الرموز',
    setTileAdminT: 'الإدارة', setTileAdminD: 'الرسائل · التذكيرات · أيام الإيقاف',
    setTileDiagT: 'سجل التشخيص', setTileDiagD: 'كل ما فعله التطبيق — آخر 7 أيام',
    setAccIdHd: 'كود المعلم والهاتف',
    admSendHd: 'إرسال وجدولة',
    logFAll: 'الكل', logFInfo: 'معلومات', logFWarn: 'تحذيرات', logFErr: 'أخطاء',
    logLine: '{n} سطر · يُحفظ 7 أيام ثم يُحذف تلقائيًا',
    /* v2.2.0 — أيام الإيقاف: تاريخ واحد يوقف كل تذكيرات الحصص للجميع */
    admOffHd: 'أيام الإيقاف',
    admOffIntro: 'حدّد يومًا كيوم إيقاف فتتوقف كل تذكيرات الحصص للجميع: منبّهات الهواتف نفسها وإشعارات المدرسة. سلاسل Google Calendar تبقى على الهاتف لكن تذكيرات ذلك اليوم تتوقف.',
    admOffDateLbl: 'يوم الإيقاف',
    admOffNotePh: 'ملاحظة (اختياري) — مثل: عطلة العيد',
    admOffAdd: 'تعيين يوم إيقاف',
    admOffRefresh: 'تحديث',
    admOffEmpty: 'لا توجد أيام إيقاف — الدراسة على المعتاد',
    admOffNeedToken: 'أدخل رمز الإدارة أولًا',
    admOffAdded: 'تم تعيين يوم الإيقاف: {d} — لا تذكيرات حصص لأحد',
    admOffRemoved: 'تمت إزالة يوم الإيقاف: {d} — التذكيرات تعمل من جديد',
    admOffErr: 'تعذّر الحفظ — تحقق من رمز الإدارة ورابط السيرفر',
    admOffLoadErr: 'تعذّر تحميل أيام الإيقاف — تحقق من الرمز',
    msCalSet: 'منبّهات الحصص والإعدادات',
    /* v4.0.4 — the cal-term editor keys are gone from both languages */
    /* v1.9.0 — المعلم الخاص (المسؤول عن عدة صفوف) */
    spHd: 'معلم خاص — صفوفي',
    spNote: 'أنت المسؤول عن هذه الصفوف. كل حصة تُظهر معلّمها الحقيقي الخاص بها — دائمًا، مع رقم للاتصال بضغطة واحدة إن وُجد. الحصص المعلّمة بـ «حصتك أنت» هي الحصص التي تُدرّسها بنفسك.',
    spContact: 'معلم الصف',
    spTeacher: 'المعلم',
    spSessions: '{n} حصة / أسبوع',
    spNoPhone: 'لا رقم بعد',
    spOwn: 'حصتك أنت',
    spErr: 'تعذّر تحميل صفوفك — سنعيد المحاولة عند الفتح القادم',
    /* v3.8 — حالة المعلم الخاص الصادقة دائمًا (حتى عند الفراغ أو الفشل) */
    spStOk: 'الفصول المكلّف بها: {c} · الحصص: {s}{v}',
    spStNone: 'لا توجد فصول مكلّف بها لكودك حاليًا. إن كنت معلمًا خاصًا فاطلب من الإدارة حفظ كودك في ورقة SpecialTeachers ثم اضغط فحص.',
    spStFail: 'تعذّر التحقق من الفصول المكلّف بها (السيرفر بطيء أو لا يوجد اتصال).',
    spStDiagBtn: 'فحص',
    spStDiagRun: 'جارٍ الفحص من سيرفر المدرسة…',
    spStDiagOk: 'يقول سيرفر المدرسة: {v}',
    spStDiagErr: 'فشل الاتصال بالفحص: {e}',
    admSpecialLbl: 'المعلمون الخاصون — تعيين الصفوف',
    admSpecialHd: 'المعلمون الخاصون — المسؤولون عن الصفوف',
    admSpecialIntro: 'أدخل كود المعلم والصفوف التي يكون مسؤولًا عنها (حتى 3 صفوف). يحصل على تذكير لكل صف في وقت حصته، وكل تذكير يحمل اسم معلم الصف ورقمه — جاهز للاتصال أو النسخ. اترك الصفوف فارغة للإزالة.',
    admSpecialPh: 'كود المعلم — مثال: T-1023',
    admSpecialClsPh: 'الصفوف — مفصولة بفاصلة، مثال: G7A, G7B, G8C',
    admSpecialSave: 'حفظ',
    admSpecialSaved: 'تم الحفظ: {id} ← {c}',
    admSpecialCleared: 'تمت الإزالة: {id}',
    admSpecialNone: 'لا يوجد معلمون خاصون بعد — أدخل كودًا وصفوفه بالأعلى ثم احفظ',
    /* v4.0.2 — التعيين السهل */
    spPickT: 'اختر المعلم',
    spChipsT: 'اضغط الصفوف التي يكون مسؤولًا عنها',
    spNoClasses: 'لم تُحمّل صفوف المدرسة بعد — افتح الجدول مرة واحدة ثم أعد المحاولة.',
    admSpecialErr: 'تعذّر الحفظ — تحقق من رمز الإدارة ورابط سيرفر الإشعارات',
    admSpecialRow: '{id} ← {c}',
    calRules: 'قاعدة التذكير: عادي {r} دقيقة قبلها · بعد فسحة الصلاة {p} دقيقة قبلها · الفسح الأخرى {b} دقائق قبلها (مع ملاحظة «بعد الفسحة») · أسبوعي حتى {d}',
    calWeeks: 'يغطي {n} أسبوعًا — كل أسبوع دراسي حتى {d} (نهاية الفصل). بعدها: أضف مرة واحدة من جديد للفصل الجديد.',
    calPushWeeks: 'إشعارات المدرسة: السيرفر يعيد جدولة كل أسبوع دراسي تلقائيًا — لا شيء تديره أنت؛ مزامنة Google واحدة تغطي الفصل كله دفعة واحدة.',
    /* v2.1.0 → v4.0.4 — نافذة التقويم شاشة إعدادات؛ محررا «ذكرني قبل الحصة» و«مدة تكرار الحصص» أُزيلا */
    diagRefreshLbl: 'تحديث',
    diagSubOffByUser: 'الإشعارات مُغلقة من داخل التطبيق — اضغط «تشغيل الإشعارات»',
    diagSubRepaired: 'كان اشتراك الإشعارات مفقودًا — تم إصلاحه الآن ✓',
    diagSubBrowser: 'اشتراك الإشعارات: مُفعّل في المتصفح ({h}); OneSignal ما زال يتزامن — التذكيرات تعمل',
    diagSubWait: 'اشتراك الإشعارات: بانتظار ضغطك على «السماح» في نافذة المتصفح',
    diagRemArmed: 'تذكيرات بدون إنترنت: {n} مُبرمَجة من الجدول المحفوظ · التالي {x}',
    diagRemNoneUp: 'تذكيرات بدون إنترنت: لا توجد حصص قادمة في الجدول المحفوظ',
    diagRemNoCache: 'تذكيرات بدون إنترنت: لا يوجد جدول محفوظ — افتح «جدولي» مرة واحدة أثناء وجود الإنترنت',
    diagPeriodic: 'الاستيقاظ في الخلفية: {s}',
    diagCal: 'المنبّه المضمون بدون إنترنت: أضف حصصك إلى تقويم الهاتف (الإعدادات ← حصصي). هو الوحيد الذي يرنّ والتطبيق مغلق تمامًا.',
    /* v1.5.3 — إطلاق مضمون الظهور + سطر إمكانات الجهاز */
    remTestEvenHidden: 'عندما يظهر التنبيه ستحصل على كل شيء معًا: الإشعار نفسه (إن سمح النظام)، شريط تنبيه كبير داخل التطبيق، اهتزاز، ونغمة — فلا يمكن ألا ترى شيئًا.',
    capsThis: 'هذا الجهاز:',
    /* v4.0.1 — تنبيه خادم المدرسة القديم (لافتة المصافحة) */
    bevWarn: 'خادم المدرسة يحتاج تحديثًا — قد تظل أوقات الحصص تظهر ممدّدة. اطلب من المسؤول إعادة نشر تطبيق السكربتات (v4.0).',
    bevWarnToast: 'خادم المدرسة أقدم من هذا التطبيق — قد تظهر الأوقات ممدّدة حتى تُعاد نشر السكربتات (v4.0).',
    capsTrig: 'منبّه المتصفح — يعمل بدون إنترنت ومع التطبيق مغلقًا',
    capsTimer: 'مؤقّت داخل التطبيق — يعمل بدون إنترنت أثناء فتح التطبيق (اترك الشاشة تعمل أثناء التجربة)',
    capsPush: 'إشعار الخادم — يعمل عند وجود الإنترنت حتى مع التطبيق مغلقًا',
    capsNone: 'هذا المتصفح لا يستطيع إظهار الإشعارات إطلاقًا — اسمح بالإشعارات أو ثبّت التطبيق أولاً.',
    capsIosTab: 'آيفون: ثبّت التطبيق أولاً — اضغط لعرض الخطوات',
    /* v1.5.3 — خطوات تثبيت الآيفون */
    iosInstTitle: 'التثبيت على آيفون / آيباد',
    iosInstWhy: 'iOS لا يعرض زر «تثبيت» ويمنع الإشعارات داخل تبويب سفاري العادي. الحل يأخذ 30 ثانية — أضف التطبيق إلى الشاشة الرئيسية، ويعمل كل شيء (الإشعارات، التذكيرات دون إنترنت، التجربة) داخل التطبيق المثبّت (iOS 16.4 أو أحدث):',
    iosInstS1: 'افتح الموقع في سفاري: rlsschools.github.io (وليس من متصفح كروم أو Gmail المدمج).',
    iosInstS2: 'اضغط زر المشاركة — المربع مع السهم لأعلى في شريط سفاري السفلي.',
    iosInstS3: 'انزل للأسفل في قائمة المشاركة واضغط «إضافة إلى الشاشة الرئيسية» (Add to Home Screen).',
    iosInstS4: 'اضغط «إضافة» (Add). ستظهر أيقونة RLS على الشاشة الرئيسية مثل أي تطبيق.',
    iosInstS5: 'افتح التطبيق دائمًا من تلك الأيقونة. من داخله: الإعدادات → تشغيل الإشعارات. انتهى — التذكيرات ستعمل.',
    /* v1.5.3 — تغذية راجعة أثناء التشغيل */
    notifEnabling: 'جارٍ التشغيل…',
    notifOsTimeout: 'لم يُحمَّل OneSignal خلال 15 ثانية — تحقق من الإنترنت (أو أن شبكة المدرسة تحجب cdn.onesignal.com) ثم اضغط «تشغيل الإشعارات» مرة أخرى.',
    /* v1.5 — رسائل التنزيل المضمون */
    dlSaved: 'تم الحفظ: {n} — تحقق من مجلد التنزيلات',
    dlStarted: 'جارٍ التنزيل: {n} — فُتحت في تبويب جديد لضمان الحفظ',
    dlStartedGeneric: 'بدأ التنزيل — فُتحت في تبويب جديد لضمان الحفظ',
    dlTabHint: 'إن لم يُحفظ شيء، اسمح بالنوافذ المنبثقة لهذا الموقع أو تحقق من مجلد التنزيلات',
    ftPriv: 'سياسة الخصوصية',
    ftTerms: 'شروط الاستخدام',
    notifIdLbl: 'كود المعلم',
    notifIdPh: 'مثال: T-1023',
    notifIdNote: 'كودك من المدرسة — نفس الكود الذي تدخل به بوابة المعلم. يُطلب مرة واحدة فقط.',
    tcTitle: 'كود المعلم',
    tcNote: 'أدخل كود المعلم من المدرسة — نفس الكود الذي تدخل به بوابة المعلم. تُفعل ذلك مرة واحدة على هذا الجهاز فقط.',
    tcPh: 'كود المعلم…',
    tcSave: 'حفظ',
    tcCancel: 'إلغاء',
    tcChecking: 'جارٍ التحقق من الكود…',
    tcOk: 'تم الحفظ ✓ {n}',
    tcBad: 'الكود غير صحيح — تأكد من كود المعلم من إدارة المدرسة.',
    tcOffline: 'لا يوجد إنترنت — تم حفظ الكود وسيتم التحقق تلقائيًا عند الفتح القادم.',
    tcOldBackend: 'السيرفر ما زال على الإصدار القديم — حدّث Notifications.gs إلى v1.3 ثم أعد المحاولة.',
    tcEmpty: 'اكتب كود المعلم أولاً.',
    tcStatOk: 'تم التحقق ✓ {n} — مرتبط بشيت المدرسة.',
    tcStatUnver: 'محفوظ — لم يُتحقق منه بعد (سيتم التحقق تلقائيًا عند توفر الإنترنت).',
    notifPreviewLbl: 'معاينة رسائل يوم محدد',
    notifPreviewDateLbl: 'تاريخ المعاينة — اختر أي يوم لرؤية رسائله بالتفصيل (فارغ = الغد)',
    notifForceLbl: 'جدولة اليوم الآن (إجباري)',
    notifPreviewNone: 'لا توجد تنبيهات حصص لـ {d}.',
    notifPreviewCount: '{n} تنبيه سيتم إرساله لـ {d} — قبل كل حصة بـ {min} دقيقة:',
    wsLbl: 'محرك الأسبوع — جدولة الأسبوع بالكامل تلقائيًا',
    wsStatusBtn: 'حالة الأسبوع',
    wsBuildBtn: 'بناء الأسبوع الآن',
    wsBuildStarted: 'أسبوع {w}: بدأ البناء ✓ — المحرك يكمل كل الدفعات تلقائيًا خلال دقائق. تحقق من «حالة الأسبوع» أو تبويب Events.',
    wsBuildNextBtn: 'بناء الأسبوع القادم',
    wsPlanCount: '{n} رسالة مجدولة للأسبوع {w} — نفس النصوص التي سترسلها OneSignal:',
    wsPlanNone: 'لا توجد رسائل مجدولة للأسبوع {w} بعد — قد يكون البناء ما زال يعمل؛ اضغط «حالة الأسبوع» بعد قليل.',
    wsPlanFetching: '<span style="opacity:.75">جارٍ التحقق مما تم إنشاؤه…</span>',
    wsDisabledNote: 'محرك الأسبوع يتولى الجدولة الآن — هذا الزر لم يعد ضروريًا. استخدم أزرار «محرك الأسبوع» بالأسفل (والتطبيق يعمل تلقائيًا).',
    diagNoTid: 'لم يُحفظ كود المعلم بعد — افتح البوابة من التطبيق أو اضغط «تشغيل الإشعارات» وسيُطلب مرة واحدة.',
    myClLoading: 'جارٍ تحميل الجدول…',
    myClErr: 'تعذر تحميل الجدول',
    myClRefresh: 'تحديث',
    myClNote: 'حصصك الأسبوعية من جدول المدرسة.',
    myClSched: 'تم جدولة {n} تنبيه حصص لـ {t} معلم — {d}',
    myClAlready: 'تنبيهات {d} مجدولة بالفعل — لن يتكرر شيء.',
    notifOldBackend: ' ← الإصلاح: doPost في Apps Script يجب أن يستدعي notifyDoPost لـ view=notify، ثم Deploy ← Manage deployments ← New version ← Deploy',
    notifBlockedHow: 'الإشعارات محجوبة من المتصفح. أندرويد: اضغط الأيقونة بجوار شريط العنوان ← إعدادات الموقع ← الإشعارات ← اسمح ثم اضغط تشغيل مرة أخرى. آيفون: افتح التطبيق من أيقونة الشاشة الرئيسية.',

    teacherRequired: 'الرجاء إدخال اسمك أولاً',
    printFolderLabel: 'الطباعة',
    printHelloBack: 'أهلاً بعودتك، {n}',
    printHelloNew: 'بماذا نناديك؟',
    printNamePlaceholder: 'اسمك',
    printNameHint: 'محفوظ في هذا المتصفح — تكتبه مرة واحدة فقط.',
    printPathLbl: 'سيتم الحفظ في:',
    printPathPlaceholder: '(اسمك)',
    printDropTitle: 'اضغط لإضافة ملفات للطباعة',
    printDropDesc: 'أو اسحب وأفلت · أي حجم · أي نوع',
    dropTitleTf: 'اضغط هنا لإضافة ملفاتك',
    step2Tf: 'أضف ملفاتك',
    printFilesHere: 'ملفات {n}',
    printFilesIn: 'ملفات {n} ({c})',
    noPrintFiles: 'لا توجد ملفات بعد — ابدأ بالرفع!',
    switchModeConfirm: 'تغيير الوضع؟ سيتم مسح قائمة الملفات الحالية.',
    switchWhileUploading: 'الرجاء الانتظار حتى ينتهي الرفع أو إلغاؤه أولاً.',
    step2Print: 'أضف ملفات للطباعة',
    step3Print: 'اضغط "ابدأ الرفع" بالأسفل',
    cancelOne: 'إلغاء',
    removeOne: '✕',
    fbTrying: 'جارٍ المحاولة بطريقة أخرى…',
    fbDone: '✓ تم الرفع (طريقة بديلة)',
    gasNoDoPost: 'سيرفر المدرسة لا يزال ينقصه واجهة الرفع (doPost). افتح Apps Script ← الصق ملف Code.gs الجديد ← حفظ ← Deploy ← Manage deployments ← New version ← Deploy.',
    gasHtml: 'استجابة غير متوقعة من Apps Script. الرجاء نشر أحدث نسخة من Code.gs كإصدار جديد.',
    netOffline: 'يبدو أنك غير متصل بالإنترنت. تحقق من الاتصال وحاول مرة أخرى.',
    ftNote: 'هذا التطبيق يرفع إلى نفس مجلدات Drive مثل',
    gasLink: 'تطبيق RLS على الويب',
    langToggle: 'EN',
    sessionExpired: 'انتهت جلسة الرفع — إعادة رفع {n}.',
    unknownErr: 'حدث خطأ ما: {e}',
    /* v21: وضع التركيز + نافذة الاقتران */
    focusTitle: 'وضع التركيز',
    focusOn: 'التركيز على الإرسال والتنزيل',
    focusOff: 'إيقاف التركيز',
    focusHint: 'وضع التركيز — يظهر الإرسال والتنزيل فقط. ملفاتك تذهب إلى المجلد الموضح بالأعلى.',
    focusExit: 'إيقاف',
    focusAuto: 'وضع التركيز مفعّل — الإرسال والتنزيل فقط.',
    pairTtl: 'ربط الهاتف',
    pairSub: 'امسح بتطبيق RLS — تدخل تلقائيًا',
    pairS1: 'افتح تطبيق RLS على هاتفك وامسح هذا الرمز',
    pairS2: 'يفتح مباشرة على مجلد ملفات المعلم الخاص بك',
    pairS3: 'أرسل الملفات من واتساب أو التطبيق — تصل إلى مجلدك على هذا الجهاز',
    pairFoot: 'لا حاجة لكتابة أسماء هنا. كل معلم يمسح بهاتفه ويدخل مجلده.',
    pairAdvBtn: 'الإعدادات',
    pairLblToken: 'رمز الجسر (Token)',
    pairLblPwa: 'رابط التطبيق (PWA)',
    pairLblLan: 'عنوان الجهاز — يكفي الـ IP (مثل 192.168.1.220)',
    pairSaved: 'يُحفظ تلقائيًا على هذا الجهاز.',
    pairPcOpen: 'افتح نسخة الجهاز',
    pairPcShow: 'الهاتف يتصل بـ: {u}',
    pairWarnLocal: 'عنوان الجهاز localhost — الهواتف لا تستطيع استخدامه. اكتب IP الجهاز في الإعدادات بالأسفل.',
    pairNoBridge: 'تعذر معرفة عنوان الجهاز — اكتب IP الجهاز في الإعدادات بالأسفل.',
    pairFollow: '✓ تم الاتصال: {n} — جارٍ فتح المجلد هنا…',
    pairTip: 'نصيحة (كروم): افتح التطبيق على الهاتف ← القائمة ⋮ ← <b>إضافة إلى الشاشة الرئيسية</b> ← تثبيت. عندها كل مسح للرمز يفتح التطبيق المثبَّت نفسه — لا المتصفح.',
    showPc: 'إظهار خيارات الجهاز (واي فاي)',
    hidePc: 'إخفاء خيارات الجهاز (واي فاي)'
  }
};

const SUBJECT_KEY = {
  'Arabic': 'ar', 'English': 'en', 'French': 'fr', 'Math': 'ma',
  'Quran': 'qu', 'Religion': 're', 'Science': 'sc', 'ICT': 'ic',
  'Social_Studies': 'ss'
};
function subjTKey(subj) {
  const k = SUBJECT_KEY[subj];
  return k ? ('subjectName_' + k) : null;
}

/* ───────── state ───────── */
let LANG = 'ar';
let THEME = 'light';
let MODE = 'school';
let CFG = null;
let files = [];            // queue entries
let uploading = false;
let cancelAllRequested = false;

const gradeFileCache = {};
const gradeInFlight = {};
let printFilesCache = {};
let printInFlight = null;

/* ───────── helpers ───────── */
const $ = (id) => document.getElementById(id);
/* v2.2.1 — GUARDED ELEMENT WIRING. The old top-level code did
 * $('id').addEventListener(...) for 85 elements in a row: one missing
 * element (an old app.js meeting a new page through the service-worker
 * cache, or any future markup change) threw and EVERY later listener —
 * including the settings gear — never got attached. wire() skips a
 * missing element instead of throwing, so the app always boots whole. */
function wire(id, ev, fn, opts) {
  try {
    const el = document.getElementById(id);
    if (el) { el.addEventListener(ev, fn, opts || false); return el; }
  } catch (eW) { /* never let one listener break the boot */ }
  return null;
}
const t = (key, vars) => {
  let s = (T[LANG] && T[LANG][key]) || T.en[key] || key;
  if (vars) Object.keys(vars).forEach((k) => { s = s.split('{' + k + '}').join(vars[k]); });
  return s;
};
const subjectLabel = (name) => {
  const k = subjTKey(name);
  return k ? t(k) : name;
};
const fmtSize = (b) => b < 1024 ? b + ' B'
  : b < 1048576 ? (b / 1024).toFixed(1) + ' KB'
  : b < 1073741824 ? (b / 1048576).toFixed(2) + ' MB'
  : (b / 1073741824).toFixed(2) + ' GB';
const fmtSpeed = (bps) => bps > 1048576 ? (bps / 1048576).toFixed(1) + ' MB/s'
  : bps > 1024 ? (bps / 1024).toFixed(0) + ' KB/s'
  : Math.round(bps) + ' B/s';
const getExt = (n) => ((n.split('.').pop() || 'bin').toLowerCase().slice(0, 4));
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sanitizePrinterName = (name) => String(name || '').replace(/[\\/:*?"<>|]/g, '_').trim().slice(0, 60);
/* person name: trim, single spaces, capitalise Latin words (Ahmed Ali) */
const normPersonName = (name) => {
  const s = sanitizePrinterName(name).replace(/\s+/g, ' ').trim();
  return s.split(' ').map((wd) => (/^[a-z\u00e0-\u024f]/.test(wd) ? wd.charAt(0).toUpperCase() + wd.slice(1) : wd)).join(' ');
};
/* rule: Firstname Lastname (at least two words) */
const nameOk = (name) => { const s = sanitizePrinterName(name); return !!s && s.replace(/\s+/g, ' ').trim().split(' ').length >= 2; };

function toast(msg, type) {
  const c = $('toasts');
  const el = document.createElement('div');
  el.className = 'toast ' + (type || '');
  el.textContent = msg;
  c.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity .3s';
    setTimeout(() => el.remove(), 300);
  }, 5000);
}

function applySuffixToName(name, suffix) {
  if (!suffix) return name;
  const dot = name.lastIndexOf('.');
  if (dot > 0) return name.slice(0, dot) + '-' + suffix + name.slice(dot);
  return name + '-' + suffix;
}

function subjectCode(subj) {
  if (CFG && CFG.subjectCodes && CFG.subjectCodes[subj]) return CFG.subjectCodes[subj];
  return String(subj).toLowerCase().slice(0, 2);
}
function computeSuffix() {
  const grade = $('grade').value;
  const subj = $('subject').value;
  if ((MODE !== 'school' && MODE !== 'sfiles') || !grade || !subj) return '';
  return grade + '-' + subjectCode(subj);
}
function isSuffixOn() { return $('autoSuffix').checked; }

/* ───────── theme / lang / mode ───────── */
function applyTheme() {
  document.body.classList.toggle('theme-light', THEME === 'light');
  $('themeBtn').innerHTML = ico(THEME === 'light' ? 'moon' : 'sun');
  try { localStorage.setItem(LS_THEME, THEME); } catch (e) {}
}
function loadTheme() {
  try {
    const v = localStorage.getItem(LS_THEME);
    if (v === 'light' || v === 'dark') THEME = v;
  } catch (e) {}
  applyTheme();
}
wire('themeBtn', 'click', () => {
  THEME = THEME === 'light' ? 'dark' : 'light';
  applyTheme();
});

function loadLang() {
  try {
    const v = localStorage.getItem(LS_LANG);
    if (v === 'ar' || v === 'en') LANG = v;
  } catch (e) {}
  document.documentElement.dir = LANG === 'ar' ? 'rtl' : 'ltr';
  document.documentElement.lang = LANG;
  applyDocTitle();
}
/* v3.6 — restored: the tab title follows the app language too — English
 * stays English, Arabic stays Arabic, everywhere, even the browser tab */
function applyDocTitle() {
  try { document.title = t('appTitle'); } catch (e) {}
}
wire('langBtn', 'click', () => {
  LANG = LANG === 'ar' ? 'en' : 'ar';
  document.documentElement.dir = LANG === 'ar' ? 'rtl' : 'ltr';
  document.documentElement.lang = LANG;
  try { localStorage.setItem(LS_LANG, LANG); } catch (e) {}
  applyDocTitle();
  applyStaticTranslations();
  if (CFG) {
    autoSetTypeForSubject({ keepSel: true });
    refreshSubjects(true);
    buildSubfolderOptions(currentSubfolder());
    updateDestination();
    renderRecent();
    renderList();
    applyMode();
    const grade = $('grade').value;
    if (MODE === 'school' && grade && gradeFileCache[grade]) {
      renderExistingList(gradeFileCache[grade], 'cached');
    }
    if (MODE === 'print') refreshPrintFiles(false);
    if (MODE === 'tfiles') refreshBrowse(false);
  }
  renderServerChips();
  refreshLanBanner();
});

function applyStaticTranslations() {
  $('hTitle').innerHTML = '<span class="logo-mark"><img src="/icon.svg" alt="" width="32" height="32" decoding="async"></span>' + t('appTitle');
  $('otaHint').textContent = t('otaHint');
  $('codeEntry').placeholder = t('codePlaceholder');
  { const nh = document.getElementById('nameHint'); if (nh) nh.textContent = t('nameHint'); }
  $('codeGo').textContent = t('codeGo');
  $('pickBtn').innerHTML = ico('upload') + '<span>' + t('pickFiles') + '</span>';
  { const pb = document.getElementById('pairBtn'); if (pb) pb.title = t('pairBtnT');
    const pl = document.getElementById('pairBtnLbl'); if (pl) pl.textContent = t('pairBtn'); }
  { const si = document.getElementById('browseSearch'); if (si) si.placeholder = t('searchPh');
    const bmL = document.getElementById('bulkMoveLbl'); if (bmL) bmL.textContent = t('selMove');
    const bdL = document.getElementById('bulkDelLbl'); if (bdL) bdL.textContent = t('selDelete');
    const bdl = document.getElementById('bulkDlLbl'); if (bdl) bdl.textContent = t('dlBtn');
    const nfb = document.getElementById('nfBtnLbl'); if (nfb) nfb.textContent = t('newFolder');
    const nfn = document.getElementById('nfName'); if (nfn) nfn.placeholder = t('nfPh'); }
  { const dt = document.getElementById('diagTitle'); if (dt) dt.textContent = t('diagTitle');
    const dc = document.getElementById('diagCopyLbl'); if (dc) dc.textContent = t('diagCopy');
    const dcl = document.getElementById('diagClearLbl'); if (dcl) dcl.textContent = t('diagClear');
    const dn = document.getElementById('diagNote'); if (dn) dn.textContent = t('diagNote'); }
  { const ip = document.getElementById('installPillLbl'); if (ip) ip.textContent = t('instApp'); }
  /* v3.6 — restored: the iOS pill label was NEVER translated (its span
   * kept the hardcoded English), plus the header tooltips follow the
   * language like everything else */
  { const ip2 = document.getElementById('iosInstallPillLbl'); if (ip2) ip2.textContent = t('instAppIos'); }
  { const sb = document.getElementById('settingsBtn'); if (sb) sb.title = t('setTopTitle');
    const tb = document.getElementById('themeBtn'); if (tb) tb.title = t('themeBtnT');
    const lb = document.getElementById('langBtn'); if (lb) lb.title = t('langBtnT'); }
  $('modeSubSchool').textContent = t('modeSubDrive');
  $('modeSubPrint').textContent = t('modeSubDrive');
  $('modeSubTfiles').textContent = t('modeSubPc');
  $('modeSubSfiles').textContent = t('modeSubPc');
  applyShowPc();
  renderChipGroups();
  $('wizDestLbl').textContent = t('wizDest');
  $('clearDoneLbl').textContent = t('clearDone');
  { const rlb = document.getElementById('retryAllLbl'); if (rlb) rlb.textContent = t('retryFailed'); }
  $('srvTestLbl').textContent = t('srvTestLbl');
  $('gasTestLbl').textContent = t('gasTestLbl');
  $('srvColNm').textContent = t('srvColNm');
  $('srvColUrl').textContent = t('srvColUrl');
  $('srvColFld').textContent = t('srvColFld');
  $('hSub').textContent = t('appSub');
  { const el = document.getElementById('portalLbl'); if (el) el.textContent = t('portalLbl');
    const es = document.getElementById('portalSub'); if (es) es.textContent = t('portalSub'); }
  $('quickPicksLbl').textContent = t('quickPicks');
  $('clearRecentBtn').innerHTML = ico('trash') + ' ' + t('clearAll');
  $('step1Lbl').textContent = t('step1');
  $('lblGrade').textContent = t('grade');
  $('lblSubject').textContent = t('subject');
  $('lblSubfolder').textContent = t('subfolder');
  $('subfolderHint').textContent = t('subfolderHint');
  $('lblType').textContent = t('type');
  $('lblNotes').textContent = t('notes');
  $('notes').placeholder = t('notesPlaceholder');
  $('optChoose').textContent = t('optChoose');
  $('optLevel').textContent = t('optLevel');
  $('optLanguage').textContent = t('optLanguage');
  $('destHdrText').textContent = t('destHdr');
  $('fullPathLbl').textContent = t('fullPathLbl');
  $('autoTagTitle').textContent = t('autoTagTitle');
  $('autoTagDesc').textContent = t('autoTagDesc');
  $('autoTagPreview').textContent = t('autoTagPreview');
  $('existingSummary').textContent = t('filesHere');
  $('langBtn').textContent = t('langToggle');
  $('modeSchoolLbl').textContent = t('modeSchool');
  $('modePrintLbl').textContent = t('modePrint');
  $('modeTfilesLbl').textContent = t('modeTfiles');
  $('modeSfilesLbl').textContent = t('modeSfiles');
  $('lblServer').textContent = t('lblServer');
  $('serverHint').textContent = t('serverHint');
  $('browseSummary').textContent = t('browseTitle');
  $('scopeMine').innerHTML = ico('user') + ' ' + t('scopeMine');
  $('scopeSchool').innerHTML = ico('folder') + ' ' + t('scopeSchool');
  $('setSrvHd').textContent = t('setSrvHd');
  $('srvAddLbl').textContent = t('srvAddLbl');
  $('srvNote').innerHTML = t('srvNote');
  $('setNameHd').textContent = t('setNameHd');
  $('setName').placeholder = t('printNamePlaceholder');
  $('setNameNote').textContent = t('setNameNote');
  $('setTokHd').textContent = t('setTokHd');
  $('setTokNote').textContent = t('setTokNote');
  $('setGasHd').textContent = t('setGasHd');
  $('setGasNote').textContent = t('setGasNote');
  notifApplyTexts();
  $('setSaveLbl').textContent = t('setSaveLbl');
  $('setCancelLbl').textContent = t('setCancelLbl');
  try { $('setTopTitle').textContent = t('setTopTitle'); } catch (eS1) {}
  $('printerName').placeholder = t('printNamePlaceholder');
  $('ncHint').textContent = t('printNameHint');
  $('uploadBtn').textContent = uploading ? t('uploadingSt') : uploadBtnLabel();
  $('cancelAllBtn').textContent = t('cancelAll');
  $('ftNote').textContent = t('ftNote');
  $('gasLink').textContent = t('gasLink');
  /* v1.5: legal footer — localised labels for the privacy / terms links */
  try { $('ftPriv').textContent = t('ftPriv'); } catch (e0) {}
  try { $('ftTerms').textContent = t('ftTerms'); } catch (e1) {}
  updateNameUI();
  updatePathPreview();
}

/* ───────── v21: header folder chip — always shows WHERE files go ───────── */
function updateFolderChip() {
  const el = $('folderName');
  if (!el) return;
  const nm = sanitizePrinterName($('printerName').value);
  const srv = activeServer();
  const host = srv && srv.url ? hostOf(srv.url) : '';
  if (MODE === 'school') {
    if (CFG) el.innerHTML = ico('cloud') + escapeHtml(CFG.folderName);
  } else if (MODE === 'sfiles') {
    el.innerHTML = ico('folder') + escapeHtml(t('sfilesFolderLabel') + (host ? ' · ' + host : ''));
  } else if (MODE === 'print') {
    el.innerHTML = ico('printer') + escapeHtml(t('printFolderLabel') + (nm ? ' · ' + nm : ''));
  } else if (MODE === 'tfiles') {
    el.innerHTML = ico('user') + escapeHtml(t('tfilesFolderLabel') + (nm ? ' · ' + nm : '') + (host ? ' · ' + host : ''));
  }
}

/* ───────── v21: focus mode — upload/download only, distractions hidden ─────────
   Teachers land in their own folder from a QR scan and only ever send or
   download files; everything else (destination pickers, portal, quick picks,
   code entry…) collapses away. Exit with the target button or the Exit pill. */
const LS_FOCUS = 'rls_pwa_focus_v1';
let FOCUS = false;
function loadFocus() {
  try { FOCUS = localStorage.getItem(LS_FOCUS) === '1'; } catch (e) {}
  applyFocus();
}
function applyFocus() {
  document.body.classList.toggle('focus-mode', FOCUS);
  const fb = $('focusBtn');
  if (fb) {
    fb.classList.toggle('on', FOCUS);
    fb.title = FOCUS ? t('focusOff') : t('focusOn');
  }
  const hint = $('focusHint');
  if (hint) hint.textContent = t('focusHint');
  const ex = $('focusExit');
  if (ex) ex.textContent = t('focusExit');
}
function setFocus(on, quiet) {
  FOCUS = !!on;
  try { localStorage.setItem(LS_FOCUS, FOCUS ? '1' : '0'); } catch (e) {}
  applyFocus();
  if (!quiet) toast(FOCUS ? t('focusOn') : t('focusOff'), FOCUS ? 'ok' : '');
}
wire('focusBtn', 'click', () => setFocus(!FOCUS));
wire('focusExit', 'click', () => setFocus(false));

/* ───────── v22: PC (Wi-Fi) destinations hidden by default ─────────
   Internet-only users see just School Data + Print; Teacher/School Files
   appear behind a "Show PC options" toggle. Pairing or landing in a PC mode
   switches it on automatically, and the choice is remembered. */
const LS_SHOWPC = 'rls_pwa_showpc_v1';
let SHOW_PC = false;
function loadShowPc() {
  try { SHOW_PC = localStorage.getItem(LS_SHOWPC) === '1'; } catch (e) {}
  if (MODE === 'tfiles' || MODE === 'sfiles') SHOW_PC = true;   // never trap a PC mode
  applyShowPc();
}
function applyShowPc() {
  document.body.classList.toggle('pc-hidden', !SHOW_PC);
  const lbl = $('pcToggleLbl');
  if (lbl) lbl.textContent = t(SHOW_PC ? 'hidePc' : 'showPc');
}
function setShowPc(on) {
  SHOW_PC = !!on;
  try { localStorage.setItem(LS_SHOWPC, SHOW_PC ? '1' : '0'); } catch (e) {}
  applyShowPc();
}
wire('pcToggleBtn', 'click', () => setShowPc(!SHOW_PC));

/* ───────── mode ───────── */
function loadMode() {
  try {
    let v = localStorage.getItem(LS_MODE);
    if (v === 'printings') v = 'print';   // old stored name
    if (v === 'school' || v === 'print' || v === 'tfiles' || v === 'sfiles') MODE = v;
  } catch (e) {}
}
function saveMode() { try { localStorage.setItem(LS_MODE, MODE); } catch (e) {} }

function applyMode() {
  if (MODE !== 'tfiles') showOta(null);
  const schoolUi = (MODE === 'school' || MODE === 'sfiles');
  const nameUi = (MODE === 'print' || MODE === 'tfiles');
  $('schoolView').classList.toggle('hidden', !schoolUi);
  $('printView').classList.toggle('hidden', !nameUi);
  document.querySelectorAll('.mode-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === MODE);
  });

  if (MODE === 'school') {
    updateFolderChip();
    $('existingSection').style.display = (CFG && CFG.showExisting) ? 'block' : 'none';
    $('dropIco').innerHTML = ico('book');
    $('dropTitle').textContent = t('dropTitle');
    $('dropDesc').textContent = t('dropDesc');
    $('step2Lbl').textContent = t('step2');
    $('step3Lbl').textContent = t('step3');
    refreshExisting(false);
  } else if (MODE === 'sfiles') {
    updateFolderChip();
    $('existingSection').style.display = 'none';
    $('dropIco').innerHTML = ico('folder');
    $('dropTitle').textContent = t('dropTitle');
    $('dropDesc').textContent = t('dropDesc');
    $('step2Lbl').textContent = t('step2');
    $('step3Lbl').textContent = t('step3');
  } else if (MODE === 'print') {
    updateFolderChip();
    $('dropIco').innerHTML = ico('printer');
    $('dropTitle').textContent = t('printDropTitle');
    $('dropDesc').textContent = t('printDropDesc');
    $('step2Lbl').textContent = t('step2Print');
    $('step3Lbl').textContent = t('step3Print');
    refreshPrintFiles(false);
  } else if (MODE === 'tfiles') {
    updateFolderChip();
    $('dropIco').innerHTML = ico('user');
    $('dropTitle').textContent = t('dropTitleTf');
    $('dropDesc').textContent = t('dropDesc');
    $('step2Lbl').textContent = t('step2Tf');
    $('step3Lbl').textContent = t('step3Print');
    $('printFilesSection').style.display = 'none';
    refreshBrowse(false);
    issueOta();
  }

  $('serverGroup').style.display = (MODE === 'tfiles' || MODE === 'sfiles') ? 'flex' : 'none';
  $('browseSection').style.display = (MODE === 'tfiles') ? 'block' : 'none';

  updatePathPreview();
  updateDestination();
  updateUploadBtn();
  renderList();
}

function trySwitchMode(newMode) {
  if (newMode === MODE) { closeSettings(); return; }
  if (uploading) { toast(t('switchWhileUploading'), 'er'); return; }
  MODE = newMode;
  saveMode();
  closeSettings();
  applyMode();
  updateDestination();
  refreshLanBanner();
}
document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => trySwitchMode(btn.dataset.mode));
});

/* ───────── GAS communication ───────── */
async function gasGet(params) {
  const url = GAS_URL + (GAS_URL.includes('?') ? '&' : '?') + params + '&_ts=' + Date.now();
  let res;
  try {
    res = await fetch(url, { method: 'GET', cache: 'no-store', redirect: 'follow' });
  } catch (e) {
    throw new Error(!navigator.onLine ? t('netOffline') : ('HTTP GET failed: ' + e.message));
  }
  const txt = await res.text();
  let data = null;
  try { data = JSON.parse(txt); } catch (e) {}
  if (!data) {
    if (txt.includes('doPost')) throw new Error(t('gasNoDoPost'));
    if (txt.indexOf('<') === 0) throw new Error(t('gasHtml'));
    throw new Error('HTTP ' + res.status);
  }
  return data;
}

async function gasPost(payload) {
  let res;
  try {
    res = await fetch(GAS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      cache: 'no-store',
      redirect: 'follow'
    });
  } catch (e) {
    /* "Failed to fetch" on POST while GET works usually means the deployed
     * script still has no doPost (GAS answers with a CORS-less HTML error
     * page, which the browser hides as a network error). Give actionable hint. */
    if (!navigator.onLine) throw new Error(t('netOffline'));
    let doPostHint = false;
    try {
      const probe = await fetch(GAS_URL + '?action=config&_ts=' + Date.now(), { cache: 'no-store' });
      if (probe.ok) doPostHint = true;
    } catch (e2) { /* GET also fails → plain network problem */ }
    throw new Error(doPostHint ? t('gasNoDoPost') : ('HTTP POST failed: ' + e.message));
  }
  const txt = await res.text();
  let data = null;
  try { data = JSON.parse(txt); } catch (e) {}
  if (!data) {
    if (txt.includes('doPost')) throw new Error(t('gasNoDoPost'));
    if (txt.indexOf('<') === 0) throw new Error(t('gasHtml'));
    throw new Error('HTTP ' + res.status);
  }
  return data;
}

/* ───────── config & dropdowns ───────── */
function currentSubfolder() {
  const v = $('subfolder').value;
  if (!v || v === '__custom__') return '';
  return v;
}

function loadCustomSubfolders() {
  try { return JSON.parse(localStorage.getItem(LS_SUBFOLDERS)) || []; } catch (e) { return []; }
}
function saveCustomSubfolders(arr) {
  try { localStorage.setItem(LS_SUBFOLDERS, JSON.stringify(arr.slice(0, 20))); } catch (e) {}
}
function buildSubfolderOptions(selectedValue) {
  const customs = loadCustomSubfolders();
  const all = [...DEFAULT_SUBFOLDERS, ...customs];
  const unique = [...new Set(all)];
  const sel = $('subfolder');
  sel.innerHTML = '<option value="">' + t('subjectRoot') + '</option>';
  unique.forEach((name) => {
    const o = document.createElement('option');
    o.value = name; o.textContent = name;
    sel.appendChild(o);
  });
  const customOpt = document.createElement('option');
  customOpt.value = '__custom__';
  customOpt.textContent = t('addNew');
  sel.appendChild(customOpt);
  sel.value = (selectedValue && unique.includes(selectedValue)) ? selectedValue : '';
  renderChipGroups();
}

function refreshSubjects(preserveType) {
  const grade = $('grade').value;
  const g = (CFG.grades || []).find((x) => x.id === grade);
  const subjects = g ? g.subjects : [];
  const currentSubj = $('subject').value;
  const sSel = $('subject');
  sSel.innerHTML = '';
  subjects.forEach((s) => {
    const o = document.createElement('option');
    o.value = s;
    o.textContent = subjectLabel(s);
    sSel.appendChild(o);
  });
  if (subjects.includes(currentSubj)) {
    sSel.value = currentSubj;
  } else if (subjects.length) {
    sSel.value = subjects[0];
  }
  renderChipGroups();
  if (!preserveType) autoSetTypeForSubject();
}

function isBothSubject(subj) {
  return (CFG && CFG.bothSubjects) ? CFG.bothSubjects.includes(subj) : false;
}

function autoSetTypeForSubject(opts) {
  opts = opts || {};
  const subj = $('subject').value;
  const hint = $('subjectHint');
  const typeSel = $('type');
  const bothOpt = typeSel.querySelector('option[value="both"]');

  if (isBothSubject(subj)) {
    if (bothOpt) bothOpt.textContent = t('optBoth') + '  ⭐ ' + t('recommended');
    typeSel.value = 'both';
    typeSel.classList.remove('warn');
    hint.style.display = 'flex';
    $('subjectHintText').textContent = t('subjectRecommended', { s: subjectLabel(subj) });
  } else {
    if (bothOpt) bothOpt.textContent = t('optBoth');
    if (opts.keepSel && typeSel.value) {
      hint.style.display = 'none';
    } else {
      typeSel.value = '';
      hint.style.display = 'flex';
      $('subjectHintText').textContent = t('subjectMustPick', { s: subjectLabel(subj) });
    }
  }
}

/* ───────── destination card ───────── */
function flashDestination() {
  const card = $('destinationCard');
  card.classList.add('flash');
  setTimeout(() => card.classList.remove('flash'), 900);
}

function updateDestination() {
  const card = $('destinationCard');
  if (MODE === 'print') {
    card.classList.remove('warn');
    const nm = sanitizePrinterName($('printerName').value) || t('printPathPlaceholder');
    $('destMain').textContent = t('printFolderLabel') + ' · ' + nm;
    $('fullPathLines').innerHTML =
      '<div class="fp-line"><span class="fp-ico">' + ico('file') + '</span><span class="fp-path">' +
      escapeHtml(t('printFolderLabel')) + '<span class="fp-sep"> / </span><span class="fp-file">' +
      escapeHtml(sanitizePrinterName($('printerName').value) || EXAMPLE_FILENAME) +
      '</span></span></div>';
    saveLastPick();
    return;
  }

  if (MODE === 'tfiles') {
    const nm = sanitizePrinterName($('printerName').value);
    const srv = activeServer();
    if (!nm) {
      card.classList.add('warn');
      $('destMain').textContent = t('tfilesFolderLabel') + ' · ' + t('printPathPlaceholder');
      $('fullPathLines').innerHTML = '<div class="fp-empty">' + t('fullPathPending') + '</div>';
    } else {
      card.classList.remove('warn');
      $('destMain').textContent = t('tfilesFolderLabel') + ' · ' + nm + (srv && srv.url ? ' · ' + srv.name : '');
      const host = srv && srv.url ? hostOf(srv.url) : 'PC';
      const fn = (isSuffixOn() && computeSuffix()) ? applySuffixToName(EXAMPLE_FILENAME, computeSuffix()) : EXAMPLE_FILENAME;
      const tfold = folderForServer(srv && srv.url, 'teacher');
      $('fullPathLines').innerHTML =
        '<div class="fp-line"><span class="fp-ico">' + ico('file') + '</span><span class="fp-path">\\\\' +
        escapeHtml(host) + '<span class="fp-sep">\\</span>' + escapeHtml(tfold) + '<span class="fp-sep">\\</span><span class="fp-file">' +
        escapeHtml(nm) + '</span><span class="fp-sep">\\</span>' +
        escapeHtml(fn) + '</span></div>';
    }
    return;
  }

  const grade = $('grade').value || '?';
  const subj = $('subject').value || '?';
  const type = $('type').value || '';
  const sub = currentSubfolder();
  const subjL = subjectLabel(subj);
  const suffix = computeSuffix();
  const autoTag = isSuffixOn();
  const exampleOut = autoTag && suffix ? applySuffixToName(EXAMPLE_FILENAME, suffix) : EXAMPLE_FILENAME;
  const typeSel = $('type');
  const isLocal = (MODE === 'sfiles');
  const srv = activeServer();
  const host = srv && srv.url ? hostOf(srv.url) : 'PC';
  const sfold = folderForServer(srv && srv.url, 'school');
  const prefix = isLocal ? '\\\\' + host + '<span class="fp-sep">\\</span>' + escapeHtml(sfold) + '<span class="fp-sep">\\</span>' : '';
  const joiner = isLocal ? '\\' : ' / ';
  const mkPath = (g) => [g, subj].concat(sub ? [sub] : []).join(isLocal ? '\\' : ' / ');

  if (!type) {
    card.classList.add('warn');
    typeSel.classList.add('warn');
    const pkT = document.getElementById('pickType'); if (pkT) pkT.classList.add('warn');
    $('destMain').textContent = grade + ' · ' + subjL + ' · ' + t('pickFirst');
    $('fullPathLines').innerHTML = '<div class="fp-empty">' + t('fullPathPending') + '</div>';
  } else {
    card.classList.remove('warn');
    typeSel.classList.remove('warn');
    const pkT = document.getElementById('pickType'); if (pkT) pkT.classList.remove('warn');
    const typeLabel = type === 'both' ? t('optBoth') : type === 'level' ? t('optLevel') : t('optLanguage');
    const subLabel = sub ? ' · ' + sub : '';
    $('destMain').textContent = grade + ' · ' + subjL + subLabel + ' · ' + typeLabel + (isLocal ? ' · PC' : '');

    const lines = [];
    if (type === 'level' || type === 'both') lines.push(mkPath(grade));
    if (type === 'language' || type === 'both') lines.push(mkPath(grade + 'L'));
    $('fullPathLines').innerHTML = lines.map((folder) =>
      '<div class="fp-line"><span class="fp-ico">' + ico('file') + '</span><span class="fp-path">' + prefix +
      escapeHtml(folder) + '<span class="fp-sep">' + joiner + '</span><span class="fp-file">' +
      escapeHtml(exampleOut) + '</span></span></div>'
    ).join('');
  }

  $('suffixExample').textContent = EXAMPLE_FILENAME + ' → ' + exampleOut;
  saveLastPick();
}

/* ───────── last pick & recent ───────── */
function saveLastPick() {
  if (MODE !== 'school' && MODE !== 'sfiles') return;
  const p = {
    grade: $('grade').value,
    subject: $('subject').value,
    type: $('type').value,
    subfolder: currentSubfolder()
  };
  try { localStorage.setItem(LS_LASTPICK, JSON.stringify(p)); } catch (e) {}
}
function loadLastPick() {
  try {
    const v = JSON.parse(localStorage.getItem(LS_LASTPICK));
    if (v && v.grade && v.subject) return v;
  } catch (e) {}
  return null;
}
function loadRecent() {
  try { return JSON.parse(localStorage.getItem(LS_RECENT)) || []; } catch (e) { return []; }
}
function saveRecent(arr) {
  try { localStorage.setItem(LS_RECENT, JSON.stringify(arr.slice(0, RECENT_MAX))); } catch (e) {}
}
function addRecentChoice(grade, subject, type) {
  if (!grade || !subject || !type) return;
  let arr = loadRecent();
  arr = arr.filter((x) => !(x.grade === grade && x.subject === subject && x.type === type));
  arr.unshift({ grade, subject, type, ts: Date.now() });
  saveRecent(arr.slice(0, RECENT_MAX));
  renderRecent();
}
function removeRecentChoice(idx) {
  const arr = loadRecent();
  arr.splice(idx, 1);
  saveRecent(arr);
  renderRecent();
}
function renderRecent() {
  const arr = loadRecent();
  const box = $('recentBox');
  if (!arr.length) { box.style.display = 'none'; return; }
  box.style.display = 'block';
  const typeLabel = (ty) => ty === 'both' ? t('optBoth').split(' ')[0] : ty === 'level' ? t('level') : t('language');
  $('recentChips').innerHTML = arr.map((c, i) =>
    '<button class="chip" data-i="' + i + '">' +
    '<span class="lbl2">' + escapeHtml(c.grade) + ' · ' + escapeHtml(subjectLabel(c.subject)) + '</span>' +
    '<span class="ty">' + typeLabel(c.type) + '</span>' +
    '<span class="chip-x" data-del="' + i + '">✕</span>' +
    '</button>'
  ).join('');
  $('recentChips').querySelectorAll('.chip').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      if (e.target.classList.contains('chip-x')) return;
      const c = loadRecent()[parseInt(btn.dataset.i, 10)];
      if (c) applyChoice(c);
    });
  });
  $('recentChips').querySelectorAll('.chip-x').forEach((x) => {
    x.addEventListener('click', (e) => {
      e.stopPropagation();
      removeRecentChoice(parseInt(x.dataset.del, 10));
    });
  });
}
function applyChoice(c) {
  $('grade').value = c.grade;
  refreshSubjects(true);
  $('subject').value = c.subject;
  if (isBothSubject(c.subject)) $('type').value = 'both';
  else if (c.type) $('type').value = c.type;
  else $('type').value = '';
  autoSetTypeForSubject({ keepSel: true });
  buildSubfolderOptions(c.subfolder || '');
  updateDestination();
  refreshExisting(false);
  saveLastPick();
  flashDestination();
}

/* ───────── printer name (print mode) ───────── */
function loadPrinterName() {
  try { return localStorage.getItem(LS_PRINTER) || ''; } catch (e) { return ''; }
}
function savePrinterName(v) {
  try { localStorage.setItem(LS_PRINTER, v); } catch (e) {}
}
function updateNameUI() {
  const raw = $('printerName').value;
  const clean = normPersonName(raw);
  const initial = clean ? clean.charAt(0) : '?';
  $('ncAvatar').textContent = initial;
  $('ncAvatar').style.opacity = clean ? '1' : '.55';
  $('printHello').textContent = clean ? t('printHelloBack', { n: clean }) : t('printHelloNew');
  $('printerName').classList.toggle('warn', raw.length > 0 && (!clean || !nameOk(raw)));
  const nh = document.getElementById('nameHint');
  if (nh) nh.style.display = (raw.length > 0 && !nameOk(raw)) ? 'flex' : 'none';
  updateFolderChip();
}
function updatePathPreview() {
  const clean = sanitizePrinterName($('printerName').value);
  const folder = (MODE === 'tfiles') ? t('tfilesFolderLabel') : t('printFolderLabel');
  if (clean) {
    $('ncPath').innerHTML = escapeHtml(folder) + '<span class="fp-sep"> / </span><span class="pp-name">' +
      escapeHtml(clean) + '</span><span class="fp-sep"> / </span><span class="pp-name">' + escapeHtml(EXAMPLE_FILENAME) + '</span>';
  } else {
    $('ncPath').innerHTML = escapeHtml(folder) + '<span class="fp-sep"> / </span><span class="pp-placeholder">' +
      escapeHtml(t('printPathPlaceholder')) + '</span><span class="fp-sep"> / </span><span class="pp-placeholder">' + escapeHtml(EXAMPLE_FILENAME) + '</span>';
  }
}
let nameDebounceTimer = null;
wire('printerName', 'input', () => {
  updateNameUI();
  updateDestination();
  const clean = sanitizePrinterName($('printerName').value);
  savePrinterName(clean);
  if (nameDebounceTimer) clearTimeout(nameDebounceTimer);
  if (!clean) { $('printFilesSection').style.display = 'none'; showOta(null); return; }
  nameDebounceTimer = setTimeout(() => { if (MODE === 'tfiles') { refreshBrowse(false); issueOta(); } else refreshPrintFiles(false); }, 700);
});
wire('printerName', 'blur', () => {
  const clean = normPersonName($('printerName').value);
  if ($('printerName').value !== clean) $('printerName').value = clean;
  if (clean && !nameOk(clean)) toast(t('nameTwoWords'), 'er');
  savePrinterName(clean);
  updateNameUI();
  updateDestination();
  if (nameDebounceTimer) clearTimeout(nameDebounceTimer);
  if (MODE === 'tfiles') { refreshBrowse(true); issueOta(); } else refreshPrintFiles(false);
});

/* ───────── dropdown change handlers ───────── */
wire('grade', 'change', () => {
  refreshSubjects();
  updateDestination();
  refreshExisting(false);
  flashDestination();
});
wire('type', 'change', () => {
  updateDestination();
  refreshExisting(false);
  flashDestination();
});
wire('subject', 'change', () => {
  autoSetTypeForSubject();
  updateDestination();
  refreshExisting(false);
  flashDestination();
});
wire('subfolder', 'change', () => {
  if ($('subfolder').value === '__custom__') {
    const raw = prompt(t('newSubfolderPrompt'));
    if (raw && raw.trim()) {
      const clean = raw.trim().replace(/[\\/:*?"<>|]/g, '_').slice(0, 50);
      const customs = loadCustomSubfolders();
      if (!customs.includes(clean) && !DEFAULT_SUBFOLDERS.includes(clean)) {
        customs.unshift(clean);
        saveCustomSubfolders(customs);
      }
      buildSubfolderOptions(clean);
    } else {
      $('subfolder').value = '';
    }
  }
  updateDestination();
  flashDestination();
});
wire('autoSuffix', 'change', () => {
  try { localStorage.setItem(LS_SUFFIX, $('autoSuffix').checked ? '1' : '0'); } catch (e) {}
  updateDestination();
  renderList();
});
function loadSuffixPref() {
  try {
    const v = localStorage.getItem(LS_SUFFIX);
    if (v !== null) $('autoSuffix').checked = (v === '1');
  } catch (e) {}
}
wire('clearRecentBtn', 'click', () => {
  if (!loadRecent().length) return;
  if (confirm(t('clearAllConfirm'))) {
    try { localStorage.removeItem(LS_RECENT); } catch (e) {}
    renderRecent();
  }
});
wire('existingRefresh', 'click', (e) => {
  e.preventDefault(); e.stopPropagation();
  const g = $('grade').value;
  if (g) delete gradeFileCache[g];
  refreshExisting(true);
});
wire('printFilesRefresh', 'click', (e) => {
  e.preventDefault(); e.stopPropagation();
  const nm = sanitizePrinterName($('printerName').value);
  if (nm) delete printFilesCache[nm];
  refreshPrintFiles(true);
});

/* ───────── context ───────── */
function getContext() {
  if (MODE === 'print') {
    return { dest: 'print', mode: 'printings', printerName: normPersonName($('printerName').value) };
  }
  if (MODE === 'tfiles') {
    const srv = activeServer();
    return {
      dest: 'tfiles', mode: 'tfiles',
      printerName: normPersonName($('printerName').value),
      server: srv ? srv.url : '', serverName: srv ? srv.name : '', root: 'teacher'
    };
  }
  if (MODE === 'sfiles') {
    const srv = activeServer();
    return {
      dest: 'sfiles', mode: 'sfiles',
      grade: $('grade').value, subject: $('subject').value, type: $('type').value,
      subfolder: currentSubfolder(), notes: $('notes').value.trim(),
      suffix: isSuffixOn() ? computeSuffix() : '',
      server: srv ? srv.url : '', serverName: srv ? srv.name : '', root: 'school'
    };
  }
  return {
    dest: 'school', mode: 'school',
    grade: $('grade').value, subject: $('subject').value, type: $('type').value,
    subfolder: currentSubfolder(), notes: $('notes').value.trim(),
    suffix: isSuffixOn() ? computeSuffix() : ''
  };
}
function removeEntry(entry) {
  /* drop the persisted queue record too — otherwise the file comes back
     as "pending" on the next visit and uploads a second time */
  if (entry.qid) {
    removedQids.add(entry.qid);
    try { idbDel(entry.qid); } catch (e) {}
  }
  const i = files.indexOf(entry);
  if (i >= 0) {
    files.splice(i, 1);
    renderList();
    updateUploadBtn();
  }
}
/* qids explicitly removed this session — restorePending must never resurrect them */
const removedQids = new Set();
/* ── OTA key: short code bound to your Teacher Files folder on this PC ── */
function otaMap() {
  try { return JSON.parse(localStorage.getItem(LS_OTA) || '{}'); } catch (e) { return {}; }
}
function otaSave(m) {
  try { localStorage.setItem(LS_OTA, JSON.stringify(m)); } catch (e) {}
}
function otaKey() {
  return browseBase() + '|' + sanitizePrinterName($('printerName').value);
}
function showOta(code) {
  const chip = $('otaChip');
  if (!chip) return;
  if (MODE !== 'tfiles' || !code) { chip.style.display = 'none'; return; }
  $('otaCode').textContent = code;
  $('otaHint').textContent = t('otaHint');
  chip.style.display = 'flex';
}
async function issueOta() {
  if (pairOpen) return;   /* pairing modal is up: this page must not record pair events */
  const nm = sanitizePrinterName($('printerName').value);
  const base = browseBase();
  if (MODE !== 'tfiles' || !nm || !base) { showOta(null); return; }
  const m = otaMap();
  const hit = m[otaKey()];
  if (hit && hit.code) { showOta(hit.code); return; }
  try {
    const r = await fetch(base + '/code?token=' + encodeURIComponent(TOKEN) +
      '&name=' + encodeURIComponent(nm) + '&_ts=' + Date.now());
    const j = await r.json();
    if (j && j.ok && j.code) {
      m[otaKey()] = { code: j.code, name: nm };
      otaSave(m);
      showOta(j.code);
    } else { showOta(null); }
  } catch (e) { showOta(null); }
}
async function resolveOta() {
  const base = browseBase();
  const code = ($('codeEntry').value || '').trim().toUpperCase();
  if (!code) return;
  if (!base) { toast(t('srvDownHttp'), 'er'); return; }
  try {
    const nn = window.__pairNonce || '';
    const r = await fetch(base + '/resolve?token=' + encodeURIComponent(TOKEN) +
      '&code=' + encodeURIComponent(code) +
      (nn ? '&nonce=' + encodeURIComponent(nn) : '') + '&_ts=' + Date.now());
    const j = await r.json();
    if (j && j.ok && j.name) {
      $('printerName').value = j.name;
      savePrinterName(j.name);
      updateNameUI();
      updateDestination();
      browseRoot = 'teacher';
      browsePath = '';
      $('scopeMine').classList.add('on');
      $('scopeSchool').classList.remove('on');
      $('codeEntry').value = '';
      issueOta();
      await refreshBrowse(true);
      toast(t('codeOk', { n: j.name }), 'ok');
    } else {
      toast(t('codeBad'), 'er');
    }
  } catch (e) { toast(t('codeBad'), 'er'); }
}
wire('codeGo', 'click', resolveOta);
wire('codeEntry', 'keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); resolveOta(); } });

/* ── QR login — three accepted formats, all land in the paired Teacher Files folder:
   1) path (new QR):  https://rlsschools.github.io/192.168.1.220_YKMLOL
   2) hash (older QRs): /#tf=CODE&nt=NONCE&srv=http://192.168.1.220:8080
   3) PC follow link from pair.html: /#srv=...&tk=...&tn=NAME&tp=SUB/PATH
      (the PC browser that showed the QR redirects itself here, into the same
       folder the phone opened after scanning)                             ── */
/* bare "192.168.1.220" or "192.168.1.220:8080" or full http://… -> http://host:8080 (always http, default port 8080) */
function normalizeServer(v) {
  v = String(v || '').trim().replace(/\/+$/, '');
  if (!v) return '';
  v = v.replace(/^https?:\/\//i, '');
  if (!/:\d{2,5}$/.test(v)) v += ':8080';
  return 'http://' + v;
}
function pairToApp(code, base, nonce, token) {
  code = String(code || '').toUpperCase();
  window.__pairNonce = String(nonce || '').toUpperCase();
  /* clean the URL so a refresh does not re-run the pairing */
  try { history.replaceState(null, '', '/'); } catch (e) {}
  base = normalizeServer(base);
  if (token) { TOKEN = token; saveToken(token); }
  if (!base && location.protocol === 'http:' && location.port) base = location.origin;
  if (base && !SERVERS.some((s) => s.url === base)) {
    SERVERS.unshift({ name: 'School PC', url: base, teacherFolder: SRV_DEF_TF, schoolFolder: SRV_DEF_SF });
    SERVERS = SERVERS.slice(0, 8);
    saveServers(SERVERS);
  }
  if (base) {
    ACTIVE_SERVER = base;
    try { localStorage.setItem(LS_ACTSRV, ACTIVE_SERVER); } catch (e) {}
  }
  const crossHttp = location.protocol === 'https:' && base && base.indexOf('http://') === 0;
  MODE = 'tfiles';
  saveMode();
  setShowPc(true);
  setTimeout(async () => {
    try {
      /* PC "follow" link (tn/tp from pair.html): put this browser in the same
         teacher folder the phone opened after scanning the QR */
      const pt = window.__pairTeacher || null;
      if (pt && pt.name) {
        $('printerName').value = sanitizePrinterName(pt.name);
        savePrinterName(pt.name);
        window.__pairTeacher = null;
      }
      applyMode();
      renderServerChips();
      /* a scanned teacher only ever sends/downloads — start in focus mode */
      setFocus(true, true);
      /* https app -> http PC: test it. Works if the browser allows it; otherwise offer the school copy */
      if (crossHttp) {
        let reach = false;
        try { const r = await fetchTimeout(base + '/health?token=' + encodeURIComponent(TOKEN) + '&_ts=' + Date.now(), 3500); reach = !!(r && r.ok); } catch (e) {}
        if (!reach) { showPairFallback(base, code, token); toast(t('qrLogin'), 'ok'); return; }
      }
      toast(t('qrLogin'), 'ok');
      if (code) {                       /* old QR with a teacher code */
        $('codeEntry').value = code;
        await resolveOta();
      } else {                          /* new QR: server + token only -> use THIS phone's teacher key */
        browseRoot = 'teacher';
        browsePath = (pt && pt.path) ? String(pt.path).replace(/^\/+|\/+$/g, '') : '';
        $('scopeMine').classList.add('on');
        $('scopeSchool').classList.remove('on');
        updateNameUI();
        updateDestination();
        issueOta();
        await refreshBrowse(true);
      }
    } catch (e) {}
  }, 650);
}
function handlePairPath() {
  /* /192.168.1.220_YKMLOL  ·  /rls.local_ABC123  ·  /192.168.1.220:8080_XYZ789 */
  const seg = decodeURIComponent(location.pathname || '').replace(/^\/+/, '').replace(/\/+$/, '');
  const m = seg.match(/^([0-9A-Za-z.\-]+(?::\d{2,5})?)_([A-Za-z0-9]{4,12})$/);
  if (!m) return false;
  pairToApp(m[2], 'http://' + m[1], '');
  return true;
}
function handlePairHash() {
  const hsh = location.hash || '';
  if (!hsh || hsh.length < 6) return false;
  const get = (k) => { const m = hsh.match(new RegExp('[#&?]' + k + '=([^&]+)')); return m ? decodeURIComponent(m[1]) : ''; };
  const sv = get('srv');
  const tk = get('tk');
  const code = (get('tf') || get('pair')).toUpperCase();
  /* tn/tp: PC "follow" link from pair.html — land on the same teacher folder the phone opened */
  const tn = get('tn');
  const tp = get('tp');
  if (!sv && !code && !tn) return false;
  pairToApp(code, sv, get('nt'), tk);
  if (tn) window.__pairTeacher = { name: tn, path: tp || '' };
  return true;
}
/* one-tap hop to the school copy when the https app cannot touch the LAN PC */
function showPairFallback(base, code, token) {
  if (document.getElementById('pairFb')) return;
  const d = document.createElement('div');
  d.id = 'pairFb';
  d.style.cssText = 'position:fixed;left:12px;right:12px;bottom:16px;z-index:60;' +
    'background:var(--b3);border:1px solid rgba(59,130,246,.55);border-radius:16px;padding:14px;' +
    'box-shadow:0 12px 34px rgba(0,0,0,.5);display:flex;flex-direction:column;gap:10px;max-width:560px;margin:0 auto';
  const msg = document.createElement('div');
  msg.style.cssText = 'font-size:13.5px;color:var(--t1);line-height:1.55';
  msg.textContent = t('pairFbMsg');
  const b = document.createElement('a');
  b.href = base + '/#srv=' + encodeURIComponent(base) +
    (token ? '&tk=' + encodeURIComponent(token) : '') +
    (code ? '&tf=' + encodeURIComponent(code) : '') +
    (window.__pairNonce ? '&nt=' + encodeURIComponent(window.__pairNonce) : '');
  b.style.cssText = 'display:flex;align-items:center;justify-content:center;background:var(--bl);color:#fff;' +
    'border-radius:12px;padding:13px;font-weight:700;font-size:15px;text-decoration:none';
  b.textContent = t('pairFbBtn');
  d.appendChild(msg);
  d.appendChild(b);
  document.body.appendChild(d);
}
wire('otaCopy', 'click', () => {
  const v = $('otaCode').textContent;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(v).then(() => toast(t('otaCopied'), 'ok')).catch(() => {});
  }
});
/* ── files header (retry failed / clear finished) + pick button ── */
function updateWiz() {
  const anyErr = files.some((f) => f.status === 'err');
  const done = files.some((f) => f.status === 'ok' || f.status === 'err' || f.status === 'cancelled');
  const hd = $('filesHd');
  if (hd) hd.style.display = done ? 'flex' : 'none';
  const rb = document.getElementById('retryAllBtn');
  if (rb) rb.style.display = anyErr ? 'inline-flex' : 'none';
}
wire('pickBtn', 'click', (e) => {
  e.stopPropagation();
  $('fileInput').click();
});
wire('clearDoneBtn', 'click', async () => {
  const done = files.filter((f) => f.status === 'ok' || f.status === 'err' || f.status === 'cancelled');
  if (!done.length) { toast(t('nothingDone'), 'er'); return; }
  for (const f of done) {
    if (f.qid) { try { await idbDel(f.qid); } catch (e) {} }
    const i = files.indexOf(f);
    if (i >= 0) files.splice(i, 1);
  }
  renderList();
});
/* ── settings: test PCs / test Drive ── */
async function fetchTimeout(url, ms) {
  const ac = new AbortController();
  const tm = setTimeout(() => ac.abort(), ms);
  try { return await fetch(url, { cache: 'no-store', signal: ac.signal }); }
  finally { clearTimeout(tm); }
}
wire('srvTestBtn', 'click', async () => {
  const out = $('srvTestOut');
  out.style.display = 'block';
  out.textContent = t('srvTesting');
  const lines = [];
  for (const sv of SERVERS) {
    if (!sv.url) { lines.push((sv.name || '?') + ' — ' + t('noServer')); continue; }
    try {
      const r = await fetchTimeout(sv.url.replace(/\/+$/, '') + '/health?token=' + encodeURIComponent(TOKEN) + '&_ts=' + Date.now(), 4000);
      let j = null;
      try { j = await r.json(); } catch (e) {}
      if (j && j.ok && j.teacherReady && j.schoolReady) lines.push(t('srvTestOk', { n: sv.name, v: j.version || '?' }));
      else if (j && j.ok) lines.push(t('srvTestPart', { n: sv.name, t: j.teacherReady ? '✓' : '✕', s: j.schoolReady ? '✓' : '✕' }));
      else if (r.status === 403) lines.push(t('srvTestBad', { n: sv.name }));
      else lines.push(t('srvTestFail', { n: sv.name }));
    } catch (e) { lines.push(t('srvTestFail', { n: sv.name })); }
  }
  out.textContent = lines.join('\n') || t('noServer');
});
wire('gasTestBtn', 'click', async () => {
  const out = $('gasTestOut');
  out.style.display = 'block';
  out.classList.remove('good');
  out.innerHTML = escapeHtml(t('gasTesting'));
  try {
    const r = await fetchTimeout(GAS_URL + '?action=config&_ts=' + Date.now(), 8000);
    const txt = await r.text();
    let raw = null;
    try { raw = JSON.parse(txt); } catch (e) {}
    const cfg = raw && raw.config ? raw.config : raw;
    if (cfg && (cfg.folderName || cfg.grades)) {
      out.classList.add('good');
      out.innerHTML = ico('check') + '<span>' + escapeHtml(t('gasTestOk', { n: cfg.folderName || 'Drive', c: (cfg.grades || []).length })) + '</span>';
    } else if (raw && raw.ok) {
      out.innerHTML = ico('alert') + '<span>' + escapeHtml(t('gasTestNeedsUpdate')) + '</span>';
    } else {
      out.innerHTML = ico('alert') + '<span>' + escapeHtml(t('gasTestFail')) + '</span>';
    }
  } catch (e) {
    out.innerHTML = ico('alert') + '<span>' + escapeHtml(t('gasTestFail')) + '</span>';
  }
});
function metaFor(entry) {
  return {
    filename: entry.finalName || entry.name,
    originalName: entry.name,
    mimeType: (entry.file && entry.file.type) || entry.mimeType || 'application/octet-stream',
    size: entry.size,
    mode: entry.mode || 'school',
    dest: entry.dest || 'school',
    printerName: entry.printerName || '',
    grade: entry.grade || '',
    type: entry.type || '',
    subject: entry.subject || '',
    subfolder: entry.subfolder || '',
    notes: entry.notes || '',
    suffix: entry.suffix || '',
    uploadId: entry.uploadId
  };
}
function ctxComplete(entry) {
  if (entry.dest === 'tfiles') return !!(entry.printerName && entry.server);
  if (entry.dest === 'sfiles') return !!(entry.grade && entry.subject && entry.type && entry.server);
  if (entry.mode === 'printings') return !!entry.printerName;
  return !!(entry.grade && entry.subject && entry.type);
}
/* ───────── queue IndexedDB ───────── */
function openQueueDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(QUEUE_DB_NAME, 1);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(QUEUE_STORE)) {
        db.createObjectStore(QUEUE_STORE, { keyPath: 'qid' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbPut(rec) {
  const db = await openQueueDB();
  return new Promise((res, rej) => {
    const tx = db.transaction(QUEUE_STORE, 'readwrite');
    tx.objectStore(QUEUE_STORE).put(rec);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}
async function idbAll() {
  const db = await openQueueDB();
  return new Promise((res, rej) => {
    const tx = db.transaction(QUEUE_STORE, 'readonly');
    const r = tx.objectStore(QUEUE_STORE).getAll();
    r.onsuccess = () => res(r.result || []);
    r.onerror = () => rej(r.error);
  });
}
async function idbDel(qid) {
  const db = await openQueueDB();
  return new Promise((res, rej) => {
    const tx = db.transaction(QUEUE_STORE, 'readwrite');
    tx.objectStore(QUEUE_STORE).delete(qid);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

/* share-target pickup DB */
function openShareDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SHARE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SHARE_STORE)) {
        db.createObjectStore(SHARE_STORE, { autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function shareDBAll() {
  const db = await openShareDB();
  return new Promise((res, rej) => {
    const tx = db.transaction(SHARE_STORE, 'readonly');
    const r = tx.objectStore(SHARE_STORE).getAll();
    r.onsuccess = () => res(r.result || []);
    r.onerror = () => rej(r.error);
  });
}
async function shareDBClear() {
  const db = await openShareDB();
  return new Promise((res, rej) => {
    const tx = db.transaction(SHARE_STORE, 'readwrite');
    tx.objectStore(SHARE_STORE).clear();
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

/* ───────── uploadId ───────── */
/* FNV-1a fallback for insecure origins (http://LAN-IP): crypto.subtle is
   hidden there, and a missing uploadId used to KILL the whole start handler
   — the "Waiting forever, nothing happens" bug. Deterministic, good enough
   for the was-done-before dedupe. */
function fnv1aHex(bytes) {
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x9dc5811c;   /* two independent lanes */
  const step = Math.max(1, Math.floor(bytes.length / 32768));  /* sample big buffers */
  for (let i = 0; i < bytes.length; i += step) {
    h1 ^= bytes[i]; h1 = Math.imul(h1, 16777619) >>> 0;
    h2 ^= bytes[bytes.length - 1 - i]; h2 = Math.imul(h2, 16777619) >>> 0;
  }
  return ('0000000' + h1.toString(16)).slice(-8) + ('0000000' + h2.toString(16)).slice(-8);
}
async function computeUploadId(file, context) {
  const slice = file.slice(0, 65536);
  const buf = await slice.arrayBuffer();
  const ctxStr = [
    file.name, file.size,
    context.mode || 'school',
    context.dest || '',
    context.server || '',
    context.grade || '',
    context.subject || '',
    context.type || '',
    context.subfolder || '',
    context.printerName || ''
  ].join('|');
  const nameBytes = new TextEncoder().encode(ctxStr);
  const combined = new Uint8Array(buf.byteLength + nameBytes.byteLength);
  combined.set(new Uint8Array(buf), 0);
  combined.set(nameBytes, buf.byteLength);
  /* crypto.subtle exists only on secure origins (https / localhost) — the PC
     bridge is plain http on a LAN IP, so always fall back gracefully */
  if (window.crypto && crypto.subtle && crypto.subtle.digest) {
    try {
      const hash = await crypto.subtle.digest('SHA-256', combined);
      return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
    } catch (e) { /* fall through to FNV */ }
  }
  return ('fnv' + fnv1aHex(combined) + fnv1aHex(nameBytes)).slice(0, 32);
}

/* ───────── adding files ───────── */
function newQid() {
  return 'q' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

const drop = $('dropZone'), input = $('fileInput');
drop.addEventListener('click', () => input.click());
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault(); drop.classList.remove('over');
  addFiles(Array.from(e.dataTransfer.files));
});
input.addEventListener('change', (e) => { addFiles(Array.from(e.target.files)); input.value = ''; });

async function addFiles(list) {
  if (!list || !list.length) return;
  if (uploading) {
    appLog('warn', 'addFiles rejected — uploader busy (' + files.filter((f) => f.status === 'up').length + ' in flight)');
    toast(t('switchWhileUploading'), 'er');
    return;
  }
  appLog('info', 'added ' + list.length + ' file(s): ' + list.slice(0, 3).map((f) => f.name).join(', ') + (list.length > 3 ? '…' : ''));

  /* no "was uploaded before?" popups — they annoyed every time; the queue row
     simply shows a small note for files that were already sent previously */
  for (const f of list) {
    const entry = {
      qid: newQid(),
      file: f,
      name: f.name,
      size: f.size,
      mimeType: f.type || 'application/octet-stream',
      lastModified: f.lastModified || Date.now(),
      status: 'wait',
      progress: 0,
      error: null,
      url: null,
      speed: 0,
      lastBytes: 0,
      lastSpeedTime: 0,
      uploadId: null,
      fileId: null,
      copyFolderIds: [],
      xhr: null,
      cancelled: false,
      restored: false,
      usedFallback: false,
      mode: null, dest: null, printerName: '', grade: '', type: '', subject: '',
      subfolder: '', notes: '', suffix: '', ctxComplete: false,
      server: '', serverName: '', root: '', localTargets: null, finalName: null
    };
    files.push(entry);
    renderList();

    try {
      await idbPut({
        qid: entry.qid,
        name: f.name, size: f.size, mimeType: entry.mimeType, lastModified: entry.lastModified,
        blob: f,
        addedAt: Date.now()
      });
    } catch (e) { /* queue persistence is best-effort */ }
  }
  updateUploadBtn();
}

async function restorePending() {
  try {
    const pending = await idbAll();
    let cnt = 0;
    for (const rec of pending) {
      if (removedQids.has(rec.qid)) continue;          /* removed this session — stay gone */
      if (files.some((x) => x.qid === rec.qid)) continue;
      const file = new File([rec.blob], rec.name, { type: rec.mimeType, lastModified: rec.lastModified });
      const hasCtx = !!(rec.ctxComplete);
      files.push({
        qid: rec.qid,
        file: file,
        name: rec.name, size: rec.size, mimeType: rec.mimeType, lastModified: rec.lastModified,
        status: 'wait',
        progress: 0, error: null, url: null,
        speed: 0, lastBytes: 0, lastSpeedTime: 0,
        uploadId: rec.uploadId || null,
        fileId: null, copyFolderIds: rec.copyFolderIds || [],
        xhr: null, cancelled: false, restored: true, usedFallback: false,
        hold: true,                  /* never send again on its own — the user must confirm */
        mode: rec.mode || null,
        dest: rec.dest || null,
        printerName: rec.printerName || '',
        grade: rec.grade || '', type: rec.type || '', subject: rec.subject || '',
        subfolder: rec.subfolder || '', notes: rec.notes || '', suffix: rec.suffix || '',
        server: rec.server || '', serverName: rec.serverName || '', root: rec.root || '',
        finalName: rec.finalName || null,
        localTargets: null,
        ctxComplete: hasCtx
      });
      cnt++;
    }
    if (cnt) {
      renderList();
      showResumeAsk(cnt);
    }
  } catch (e) {
    console.warn('Restore failed', e);
  }
}

/* refresh can bring the queue back — ask before sending anything again */
function showResumeAsk(n) {
  const el = $('resumeBanner');
  if (!el) return;
  el.className = 'banner info';
  el.innerHTML = '<span class="ico">' + ico('info') + '</span><span>' + escapeHtml(t('resumeAsk', { n: n })) + '</span>' +
    '<span class="bgroup"><button class="bbtn yes" id="rbYes" type="button">' + escapeHtml(t('resumeYes')) + '</button>' +
    '<button class="bbtn no" id="rbNo" type="button">' + escapeHtml(t('resumeNo')) + '</button></span>';
  el.classList.remove('hidden');
  const yes = document.getElementById('rbYes');
  const no = document.getElementById('rbNo');
  if (yes) yes.addEventListener('click', () => { el.classList.add('hidden'); resumeNow(); });
  if (no) no.addEventListener('click', () => { el.classList.add('hidden'); toast(t('resumeKept'), 'ok'); });
}
function resumeNow() {
  files.forEach((f) => { f.hold = false; });
  if (files.some((f) => f.status === 'queued')) lanQueueTick();
  if (!uploading && files.some((f) => f.status === 'wait' && f.ctxComplete)) {
    const btn = $('uploadBtn');
    if (btn && !btn.disabled) btn.click();
  }
}

async function pickupSharedFiles() {
  const params = new URLSearchParams(location.search);
  let picked = [];
  try {
    const recs = await shareDBAll();
    if (recs && recs.length) {
      picked = recs.map((r) => r.file).filter(Boolean);
      await shareDBClear();
    }
  } catch (e) { /* no share DB yet */ }

  if (params.get('error') === 'share_failed') {
    toast(t('shareFailed'), 'er');
    history.replaceState(null, '', location.pathname);
    return;
  }

  if (picked.length) {
    await addFiles(picked);
    window.__shareBannerShown = true;
    showBanner('shareBanner', 'ok', t('sharedReceived', { n: picked.length }));
  } else if (params.get('shared')) {
    window.__shareBannerShown = true;
    showBanner('shareBanner', 'ok', t('sharedReceived', { n: 0 }));
  }
  if (params.get('shared') || params.get('error')) {
    history.replaceState(null, '', location.pathname);
  }
}

/* ── chip pickers: visual layer over the (hidden) selects ── */
function renderChipGroups() {
  ['grade', 'subject', 'type', 'subfolder'].forEach((id) => {
    const sel = document.getElementById(id);
    const host = document.getElementById('pick' + id.charAt(0).toUpperCase() + id.slice(1));
    if (!sel || !host) return;
    let opts = Array.prototype.slice.call(sel.options);
    let extra = '';
    if (id === 'type') opts = opts.filter((o) => o.value !== '');
    if (id === 'subfolder') {
      opts = opts.filter((o) => o.value !== '__custom__');
      extra = '<button type="button" class="pchip add" data-v="__custom__">' + ico('plus') + '<span>' + escapeHtml(t('addNew')) + '</span></button>';
    }
    host.innerHTML = opts.map((o) =>
      '<button type="button" class="pchip' + (o.value === sel.value ? ' on' : '') +
      '" data-v="' + escapeHtml(o.value) + '">' + escapeHtml(o.textContent) + '</button>').join('') + extra;
    host.querySelectorAll('.pchip').forEach((b) => {
      b.addEventListener('click', () => {
        if (sel.value === b.dataset.v) return;
        sel.value = b.dataset.v;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      });
    });
    host.classList.toggle('warn', sel.classList.contains('warn'));
  });
}
['grade', 'subject', 'type', 'subfolder'].forEach((id) => {
  const sel = document.getElementById(id);
  if (sel) sel.addEventListener('change', renderChipGroups);
});

function ico(name) {
  return '<svg class="ic" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
}
function showBanner(id, kind, msg) {
  const el = $(id);
  el.className = 'banner ' + kind;
  el.innerHTML = '<span class="ico">' + (kind === 'ok' ? ico('check') : kind === 'warn' ? ico('alert') : ico('info')) + '</span><span>' + escapeHtml(msg) + '</span>' +
    '<button class="bclose" data-b="' + id + '">✕</button>';
  el.classList.remove('hidden');
  el.querySelector('.bclose').addEventListener('click', () => el.classList.add('hidden'));
}

function detectIOS() {
  const ua = navigator.userAgent || '';
  const iOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return iOS;
}
/* v1.7.0 — Android (any browser; the Calendar app deep-links from Google Calendar URLs) */
function detectAndroid() {
  return /Android/i.test(navigator.userAgent || '');
}

/* ───────── file list rendering ───────── */
function destLineHtml(entry) {
  let folder = '', fnal = entry.name;
  if (entry.dest === 'tfiles') {
    folder = '\\\\' + hostOf(entry.server || '') + '\\' + folderForServer(entry.server, 'teacher') + '\\' + (entry.printerName || '?');
    if (entry.finalName) fnal = entry.finalName;
    return '<div class="dest-line"><span class="dl-ico">' + ico('monitor') + '</span><span class="dl-path">' +
      escapeHtml(folder) + '<span class="fp-sep">\\</span><span class="dl-file">' + escapeHtml(fnal) + '</span></span></div>';
  }
  if (entry.dest === 'sfiles') {
    const host = hostOf(entry.server || '');
    const sfold = folderForServer(entry.server, 'school');
    const sub = entry.subfolder ? [entry.subfolder] : [];
    const seg = (g) => [g, entry.subject].concat(sub).join('\\');
    const parts = [];
    if (entry.type === 'level' || entry.type === 'both') parts.push(seg(entry.grade));
    if (entry.type === 'language' || entry.type === 'both') parts.push(seg(entry.grade + 'L'));
    folder = '\\\\' + host + '\\' + sfold + '\\' + parts.join('  +  ');
    if (entry.finalName) fnal = entry.finalName;
    return '<div class="dest-line"><span class="dl-ico">' + ico('monitor') + '</span><span class="dl-path">' +
      escapeHtml(folder) + '<span class="fp-sep">\\</span><span class="dl-file">' + escapeHtml(fnal) + '</span></span></div>';
  }
  if (entry.mode === 'printings') {
    folder = [t('printFolderLabel'), entry.printerName].filter(Boolean).join(' / ');
    if (entry.finalName) fnal = entry.finalName;
  } else {
    const sub = entry.subfolder ? [entry.subfolder] : [];
    if (entry.type === 'level' || entry.type === 'both') {
      folder = [entry.grade, entry.subject].concat(sub).join(' / ');
    } else if (entry.type === 'language' || entry.type === 'both') {
      folder = [entry.grade + 'L', entry.subject].concat(sub).join(' / ');
    } else {
      folder = [entry.grade, entry.subject].filter(Boolean).join(' / ') || '—';
    }
    if (entry.finalName) fnal = entry.finalName;
  }
  return '<div class="dest-line"><span class="dl-ico">' + ico('pin') + '</span><span class="dl-path">' +
    escapeHtml(folder) + '<span class="fp-sep"> / </span><span class="dl-file">' + escapeHtml(fnal) + '</span></span></div>';
}

function renderList() {
  const list = $('fileList');
  if (!files.length) {
    list.innerHTML = '';
    updateUploadBtn();
    updateWiz();
    return;
  }
  list.innerHTML = files.map((f, i) => {
    const ext = getExt(f.name).toUpperCase() || 'BIN';
    const stMap = {
      wait: ['wait', t('waiting')],
      up: ['up', t('uploadingSt')],
      ok: ['ok', f.usedFallback ? t('fbDone') : (f.alreadyThere ? t('alreadyThere') : t('uploaded'))],
      err: ['err', t('failed')],
      queued: ['qd', t('queuedShort')],
      cancelled: ['err', t('cancelled')]
    };
    const [cls, txt] = stMap[f.status] || stMap.wait;
    const sentTag = (f.status === 'wait' && wasDoneBefore(null, f.name, f.size))
      ? '<span class="st-note">' + escapeHtml(t('sentBefore')) + '</span>' : '';
    const pct = f.size ? Math.round((f.progress / f.size) * 100) : 0;
    const canRemove = true;
    const canCancel = f.status === 'up' && uploading;
    const showBar = f.status === 'up' || (f.status === 'err' && f.progress > 0) || (f.status === 'wait' && f.restored && f.progress > 0);

    let html = '<div class="file ' + (f.status === 'err' ? 'err' : '') + '" data-i="' + i + '">' +
      '<div class="top">' +
      '<div class="ft">' + escapeHtml(ext) + '</div>' +
      '<div class="fn"><div class="nm">' + escapeHtml(f.name) + '</div>' +
      '<div class="sz">' + fmtSize(f.size) + '</div></div>' +
      '<div class="st ' + cls + '">' + txt + sentTag + '</div>' +
      (canCancel ? '<button class="cancel" data-cancel="' + i + '">' + t('cancelOne') + '</button>' : '') +
      (canRemove ? '<button class="rm" data-rm="' + i + '">' + t('removeOne') + '</button>' : '') +
      '</div>';

    if (f.ctxComplete || f.status !== 'wait') html += destLineHtml(f);
    if (f.status === 'err') {
      html += '<div class="erow"><button class="rt" data-retry="' + i + '" type="button">' +
        ico('refresh') + '<span>' + escapeHtml(t('retryOne')) + '</span></button></div>';
    }
    if (showBar) {
      html += '<div class="bar on"><div class="fill" style="width:' + pct + '%"></div></div>';
      if (f.status === 'up') {
        html += '<div class="meta on"><span>' + fmtSize(f.progress) + ' / ' + fmtSize(f.size) + '</span>' +
          '<span class="spd">' + fmtSpeed(f.speed) + '</span></div>';
      }
    }
    if (f.status === 'err' && f.error) html += '<div class="em">' + escapeHtml(f.error) + '</div>';
    html += '</div>';
    return html;
  }).join('');

/* row tap = open the file (browse rows are plain anchors; nothing else needed) */

  list.querySelectorAll('[data-rm]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const entry = files[parseInt(btn.dataset.rm, 10)];
      if (entry) removeEntry(entry);
    });
  });
  list.querySelectorAll('[data-cancel]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const entry = files[parseInt(btn.dataset.cancel, 10)];
      if (entry) {
        entry.cancelled = true;
        if (entry.xhr && entry.xhr.readyState !== 4) { try { entry.xhr.abort(); } catch (e) {} }
      }
    });
  });
  list.querySelectorAll('[data-retry]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const entry = files[parseInt(btn.dataset.retry, 10)];
      if (entry) runRetry(entry);
    });
  });
  updateUploadBtn();
  updateWiz();
}

function updateFileProgress(idx) {
  const el = $('fileList').querySelector('.file[data-i="' + idx + '"]');
  if (!el) { renderList(); return; }
  const f = files[idx];
  if (!f) return;
  const pct = f.size ? Math.round((f.progress / f.size) * 100) : 0;
  const bar = el.querySelector('.bar');
  if (bar) {
    bar.classList.add('on');
    const fill = bar.querySelector('.fill');
    if (fill) fill.style.width = pct + '%';
  }
  const meta = el.querySelector('.meta');
  if (meta) {
    meta.classList.add('on');
    const bytes = meta.querySelector('span');
    const spd = meta.querySelector('.spd');
    if (bytes) bytes.textContent = fmtSize(f.progress) + ' / ' + fmtSize(f.size);
    if (spd) spd.textContent = fmtSpeed(f.speed);
  }
  const st = el.querySelector('.st');
  if (st && f.status === 'up') st.textContent = t('uploadingSt') + ' ' + pct + '%';
}

function uploadBtnLabel() {
  const n = files.filter((f) => f.status === 'wait').length;
  return n > 0 ? t('startUploadN', { n: n }) : t('startUpload');
}
function updateUploadBtn() {
  const anyWait = files.some((f) => f.status === 'wait');
  const anyUp = files.some((f) => f.status === 'up');
  $('uploadBtn').disabled = !anyWait || uploading;
  $('uploadBtn').textContent = uploading ? t('uploadingSt') : uploadBtnLabel();
  /* Cancel All is also the way out of stuck rows: waiting (incl. restored),
     queued (LAN down) or cancelled — anything that is not currently uploading
     and not finished must be removable with one button */
  const stuck = files.some((f) => f.status === 'wait' || f.status === 'queued' || f.status === 'cancelled');
  $('cancelAllBtn').style.display = (uploading || stuck) ? 'block' : 'none';
  if (anyUp && !uploading) { /* stale state fix */ }
}

/* ───────── existing files (school) ───────── */
function setBadge(id, kind) {
  const badge = $(id);
  badge.className = 'badge';
  if (kind === 'loading') { badge.classList.add('loading'); badge.textContent = t('loadingFiles'); }
  else if (kind === 'live') { badge.classList.add('live'); badge.textContent = '· ' + t('badgeLive'); }
  else if (kind === 'cached') { badge.classList.add('cached'); badge.textContent = '· ' + t('badgeCached'); }
  else { badge.textContent = ''; }
}

function renderFileRow(f) {
  const ext = getExt(f.name).toUpperCase() || 'BIN';
  const u = f.dl || f.url;
  const linkOpen = u ? ' href="' + escapeHtml(u) + '" target="_blank" rel="noopener" data-href="' + escapeHtml(u) + '"' : '';
  const when = f.ts ? fmtTs(f.ts) : (f.modified || '');
  return '<a class="tree-file"' + linkOpen + '>' +
    '<span class="fext">' + escapeHtml(ext) + '</span>' +
    '<span class="fname">' + escapeHtml(f.name) + '</span>' +
    (when ? '<span class="fdate">' + escapeHtml(when) + '</span>' : '') +
    '<span class="fsize">' + fmtSize(f.size || 0) + '</span>' +
    (u ? '<span class="dlbtn"><svg class="ic"><use href="#i-download"/></svg></span>' : '') +
    '</a>';
}

function buildFolderHtml(label, folderData) {
  const fs = sortTs((folderData && folderData.files) || [], (x) => x.ts || 0);
  const subs = (folderData && folderData.subs) || [];
  const total = fs.length + subs.reduce((s, x) => s + x.files.length, 0);
  if (total === 0) return { html: '', total: 0 };
  const arrowChar = LANG === 'ar' ? '◀' : '▶';
  let h = '<div class="tree-section">' +
    '<div class="tree-header expanded" data-hdr>' +
    '<span class="arrow">' + arrowChar + '</span>' +
    '<span class="ficon">' + ico('folder') + '</span>' +
    '<span class="tname">' + escapeHtml(label) + '</span>' +
    '<span class="tcount">' + total + '</span></div>' +
    '<div class="tree-children expanded">';
  fs.forEach((f) => { h += renderFileRow(f); });
  subs.forEach((sub) => {
    h += '<div class="tree-section">' +
      '<div class="tree-header" data-hdr>' +
      '<span class="arrow">' + arrowChar + '</span>' +
      '<span class="ficon">' + ico('folder') + '</span>' +
      '<span class="tname">' + escapeHtml(sub.name) + '</span>' +
      '<span class="tcount">' + sub.files.length + '</span></div>' +
      '<div class="tree-children">';
    sortTs(sub.files, (x) => x.ts || 0).forEach((f) => { h += renderFileRow(f); });
    h += '</div></div>';
  });
  h += '</div></div>';
  return { html: h, total: total };
}

function renderExistingList(data, sourceKind) {
  const currentSubj = $('subject').value;
  const currentType = $('type').value;
  const lvl = data[currentSubj + '|level'] || { files: [], subs: [] };
  const lng = data[currentSubj + '|language'] || { files: [], subs: [] };
  const showLevel = (currentType === 'level' || currentType === 'both' || !currentType);
  const showLanguage = (currentType === 'language' || currentType === 'both' || !currentType);

  let html = '', total = 0;
  if (showLevel) {
    const r = buildFolderHtml(t('level'), lvl);
    html += r.html; total += r.total;
  }
  if (showLanguage) {
    const r = buildFolderHtml(t('language'), lng);
    html += r.html; total += r.total;
  }

  const grade = $('grade').value;
  $('existingSummary').textContent = total > 0
    ? t('filesInCount', { s: subjectLabel(currentSubj), g: grade, n: total })
    : t('filesIn', { s: subjectLabel(currentSubj), g: grade });
  setBadge('existingBadge', sourceKind || 'live');

  if (!total) {
    $('existingList').innerHTML = '<div class="empty">' + t('noFilesYet') + '</div>';
    return;
  }
  let pool = (lvl.files || []).concat(lng.files || []);
  (lvl.subs || []).forEach((s) => { pool = pool.concat(s.files || []); });
  (lng.subs || []).forEach((s) => { pool = pool.concat(s.files || []); });
  const noLinks = pool.length > 0 && !pool.some((f) => f.url || f.dl);
  if (noLinks) html = '<div class="server-note">' + t('linksNeedUpdate') + '</div>' + html;
  $('existingList').innerHTML = html;
  $('existingList').querySelectorAll('[data-hdr]').forEach((hdr) => {
    hdr.addEventListener('click', (e) => {
      e.stopPropagation();
      hdr.classList.toggle('expanded');
      const next = hdr.nextElementSibling;
      if (next) next.classList.toggle('expanded');
    });
  });
}

async function fetchGradeFiles(grade, force) {
  if (!force && gradeFileCache[grade]) return gradeFileCache[grade];
  if (!force && gradeInFlight[grade]) return gradeInFlight[grade];
  const p = (async () => {
    const res = await gasGet('action=listgrade&grade=' + encodeURIComponent(grade));
    if (!res || !res.ok || !res.data) throw new Error((res && res.error) || 'list failed');
    gradeFileCache[grade] = res.data;
    return res.data;
  })();
  gradeInFlight[grade] = p;
  try {
    const d = await p;
    delete gradeInFlight[grade];
    return d;
  } catch (e) {
    delete gradeInFlight[grade];
    throw e;
  }
}

function refreshExisting(force) {
  if (!CFG || !CFG.showExisting) return;
  if (MODE !== 'school') return;
  const grade = $('grade').value;
  if (!grade) return;

  if (!force && gradeFileCache[grade]) {
    renderExistingList(gradeFileCache[grade], 'cached');
    return;
  }
  setBadge('existingBadge', 'loading');
  fetchGradeFiles(grade, force)
    .then((d) => {
      if ($('grade').value === grade) renderExistingList(d, 'live');
    })
    .catch(() => {
      if ($('grade').value === grade) {
        setBadge('existingBadge', null);
        $('existingList').innerHTML = '<div class="empty">' + t('noFilesYet') + '</div>';
      }
    });
}

/* ───────── existing files (print) ───────── */
function renderPrintList(name, data, sourceKind) {
  const files = sortTs((data && data.files) || (data && data.data && data.data.files) || [], (f) => f.ts || 0);
  const subs = (data && data.subs) || (data && data.data && data.data.subs) || [];
  const total = files.length + subs.reduce((s, x) => s + (x.files || []).length, 0);
  const noLinks = total > 0 &&
    !files.concat.apply(files, subs.map((s) => s.files || [])).some((f) => f.url || f.dl);
  $('printFilesSummary').textContent =
    (total ? t('printFilesIn', { n: name, c: total }) : t('printFilesHere', { n: name }));
  setBadge('printFilesBadge', sourceKind || 'live');
  if (!total) {
    $('printFilesList').innerHTML = '<div class="empty">' + t('noPrintFiles') + '</div>';
    return;
  }
  let html = noLinks ? '<div class="server-note">' + t('linksNeedUpdate') + '</div>' : '';
  if (subs.length) {
    /* the "Print Requests" account: tree of every teacher folder, expandable */
    const arrowChar = LANG === 'ar' ? '◀' : '▶';
    html += '<div class="tree-section">' +
      '<div class="tree-header expanded" data-hdr>' +
      '<span class="arrow">' + arrowChar + '</span>' +
      '<span class="ficon">' + ico('folder') + '</span>' +
      '<span class="tname">' + escapeHtml(name) + '</span>' +
      '<span class="tcount">' + total + '</span></div>' +
      '<div class="tree-children expanded">';
    files.forEach((f) => { html += renderFileRow(f); });
    subs.forEach((sub) => {
      const sf = sortTs(sub.files || [], (x) => x.ts || 0);
      html += '<div class="tree-section">' +
        '<div class="tree-header" data-hdr>' +
        '<span class="arrow">' + arrowChar + '</span>' +
        '<span class="ficon">' + ico('user') + '</span>' +
        '<span class="tname">' + escapeHtml(sub.name) + '</span>' +
        '<span class="tcount">' + sf.length + '</span></div>' +
        '<div class="tree-children">';
      sf.forEach((f) => { html += renderFileRow(f); });
      html += '</div></div>';
    });
    html += '</div></div>';
  } else {
    html += files.map((f) => renderFileRow(f)).join('');
  }
  $('printFilesList').innerHTML = html;
  $('printFilesList').querySelectorAll('[data-hdr]').forEach((hdr) => {
    hdr.addEventListener('click', (e) => {
      e.stopPropagation();
      hdr.classList.toggle('expanded');
      const next = hdr.nextElementSibling;
      if (next) next.classList.toggle('expanded');
    });
  });
}

function refreshPrintFiles(force) {
  const name = sanitizePrinterName($('printerName').value);
  if (MODE !== 'print' || !name) {
    $('printFilesSection').style.display = 'none';
    return;
  }
  $('printFilesSection').style.display = 'block';
  if (!force && printFilesCache[name]) {
    renderPrintList(name, printFilesCache[name], 'cached');
    return;
  }
  setBadge('printFilesBadge', 'loading');
  (async () => {
    if (printInFlight) return printInFlight;
    printInFlight = (async () => {
      const res = await gasGet('action=listprint&name=' + encodeURIComponent(name));
      printInFlight = null;
      if (!res || !res.ok) throw new Error((res && res.error) || 'list failed');
      return res;
    })().catch((e) => { printInFlight = null; throw e; });
    return printInFlight;
  })()
    .then((res) => {
      printFilesCache[name] = { files: res.files || [], subs: res.subs || [], exists: !!res.exists };
      if (sanitizePrinterName($('printerName').value) === name) renderPrintList(name, printFilesCache[name], 'live');
    })
    .catch(() => {
      if (sanitizePrinterName($('printerName').value) === name) {
        setBadge('printFilesBadge', null);
        $('printFilesList').innerHTML = '<div class="empty">' + t('noPrintFiles') + '</div>';
      }
    });
}

/* ───────── upload engine ───────── */
function xhrPut(url, headers, body, onProgress, entry) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    if (entry) { entry.xhr = xhr; entry.lastSpeedTime = Date.now(); }
    xhr.open('PUT', url, true);
    Object.entries(headers).forEach(([k, v]) => xhr.setRequestHeader(k, v));
    xhr.timeout = 300000;
    if (onProgress) {
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded); };
    }
    xhr.onload = () => {
      let json = null;
      try { if (xhr.responseText && xhr.responseText.charAt(0) === '{') json = JSON.parse(xhr.responseText); } catch (e) {}
      resolve({
        status: xhr.status,
        text: xhr.responseText,
        json: json,
        range: xhr.getResponseHeader('Range') || xhr.getResponseHeader('range')
      });
    };
    xhr.onerror = () => reject(new Error('Network error'));
    xhr.ontimeout = () => reject(new Error('Chunk timed out'));
    xhr.onabort = () => reject(new Error('CANCELLED'));
    xhr.send(body);
  });
}

async function queryOffset(sessionUri, totalSize) {
  try {
    const res = await xhrPut(sessionUri, { 'Content-Range': 'bytes */' + totalSize }, null, null, null);
    if (res.status === 200 || res.status === 201) return totalSize;
    if (res.status === 308) {
      if (res.range) {
        const m = res.range.match(/bytes=0-(\d+)/);
        if (m) return parseInt(m[1], 10) + 1;
      }
      return -1;
    }
    return -1;
  } catch (e) { return -1; }
}

async function checkUploadOnServer(uploadId, meta) {
  try {
    const body = meta ? { action: 'check', uploadId: uploadId, meta: meta } : { action: 'check', uploadId: uploadId };
    const r = await gasPost(body);
    return r && r.ok ? r : { exists: false };
  } catch (e) {
    return { exists: false };
  }
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(reader.error || new Error('read failed'));
    reader.readAsDataURL(file);
  });
}

async function fallbackSmall(entry, originalErr) {
  if (entry.cancelled || cancelAllRequested) throw new Error('CANCELLED');
  if (entry.size > FALLBACK_MAX) throw originalErr;

  try {
    const idx = files.indexOf(entry);
    if (idx >= 0) {
      const st = $('fileList').querySelector('.file[data-i="' + idx + '"] .st');
      if (st) { st.className = 'st up'; st.textContent = t('fbTrying'); }
    }
    const b64 = await fileToBase64(entry.file);
    const r = await gasPost({ action: 'base64', meta: metaFor(entry), base64: b64 });
    if (!r || !r.ok) throw new Error((r && r.error) || 'fallback failed');
    entry.progress = entry.size;
    entry.fileId = r.fileId || null;
    entry.url = r.url || null;
    entry.usedFallback = true;
    if (entry.qid) { try { await idbDel(entry.qid); } catch (e) {} }
    return;
  } catch (e2) {
    if (e2 && e2.message === 'CANCELLED') throw e2;
    throw new Error((originalErr && originalErr.message ? originalErr.message + ' | ' : '') + (e2.message || e2));
  }
}

async function finalizeCopies(entry) {
  if (!entry.copyFolderIds || !entry.copyFolderIds.length) return;
  try {
    await gasPost({
      action: 'finalize',
      uploadId: entry.uploadId,
      fileId: entry.fileId || null,
      copyFolderIds: entry.copyFolderIds,
      meta: metaFor(entry)
    });
  } catch (e) { /* copies are best-effort; primary file is already on Drive */ }
}

async function uploadFile(entry, entryIndex) {
  const { file } = entry;
  const totalSize = file.size;

  if (entry.cancelled || cancelAllRequested) throw new Error('CANCELLED');

  /* 0-byte files cannot go through resumable sessions — use the GAS path */
  if (totalSize === 0) {
    return await fallbackSmall(entry, new Error('empty file'));
  }

  /* 0) dedupe: same file + same destination already uploaded? */
  const pre = await checkUploadOnServer(entry.uploadId, metaFor(entry));
  if (entry.cancelled) throw new Error('CANCELLED');
  if (pre && pre.exists) {
    entry.progress = totalSize;
    entry.fileId = pre.fileId;
    entry.url = pre.url;
    entry.alreadyThere = true;
    entry.copyFolderIds = entry.copyFolderIds || [];
    if (entry.qid) { try { await idbDel(entry.qid); } catch (e) {} }
    await finalizeCopies(entry);
    return;
  }

  /* 1) create resumable session on Drive (via GAS) */
  let sess;
  try {
    sess = await gasPost({ action: 'create', meta: metaFor(entry) });
  } catch (err) {
    return await fallbackSmall(entry, err);
  }
  if (entry.cancelled) throw new Error('CANCELLED');
  if (!sess || !sess.ok) {
    return await fallbackSmall(entry, new Error((sess && sess.error) || 'Session failed'));
  }

  entry.copyFolderIds = sess.copyFolderIds || [];
  if (sess.finalName) entry.finalName = sess.finalName;

  if (sess.alreadyDone) {
    entry.progress = totalSize;
    entry.fileId = sess.fileId;
    entry.alreadyThere = true;
    if (entry.qid) { try { await idbDel(entry.qid); } catch (e) {} }
    await finalizeCopies(entry);
    return;
  }

  if (!sess.sessionUri) throw new Error('No upload session URI from server');

  /* 2) upload bytes in chunks directly to Drive */
  let offset = 0;
  const serverOffset = await queryOffset(sess.sessionUri, totalSize);
  if (entry.cancelled) throw new Error('CANCELLED');
  if (serverOffset === totalSize) {
    entry.progress = totalSize;
    if (entry.qid) { try { await idbDel(entry.qid); } catch (e) {} }
    await finalizeCopies(entry);
    return;
  }
  if (serverOffset > 0) offset = serverOffset;

  entry.progress = offset;
  entry.lastSpeedTime = Date.now();
  entry.lastBytes = offset;
  updateFileProgress(entryIndex);

  try {
    while (offset < totalSize) {
      if (entry.cancelled || cancelAllRequested) throw new Error('CANCELLED');
      const end = Math.min(offset + CHUNK_SIZE, totalSize) - 1;
      const chunk = file.slice(offset, end + 1);
      let attempt = 0, advanced = false, lastErr = null;

      while (attempt < MAX_RETRY && !advanced) {
        if (entry.cancelled || cancelAllRequested) throw new Error('CANCELLED');
        attempt++;
        try {
          const res = await xhrPut(
            sess.sessionUri,
            { 'Content-Range': 'bytes ' + offset + '-' + end + '/' + totalSize },
            chunk,
            (loaded) => {
              const absolute = offset + loaded;
              entry.progress = absolute;
              const now = Date.now(), dt = (now - entry.lastSpeedTime) / 1000;
              if (dt >= 0.4) {
                entry.speed = (absolute - entry.lastBytes) / dt;
                entry.lastBytes = absolute;
                entry.lastSpeedTime = now;
              }
              updateFileProgress(entryIndex);
            },
            entry
          );
          if (res.status === 308) {
            offset = end + 1;
            entry.progress = offset;
            advanced = true;
          } else if (res.status === 200 || res.status === 201) {
            entry.progress = totalSize;
            entry.speed = 0;
            if (res.json && res.json.id) entry.fileId = res.json.id;
            if (res.json && res.json.webViewLink) entry.url = res.json.webViewLink;
            updateFileProgress(entryIndex);
            if (entry.qid) { try { await idbDel(entry.qid); } catch (e) {} }
            await finalizeCopies(entry);
            return;
          } else {
            throw new Error('HTTP ' + res.status);
          }
        } catch (e) {
          if (e.message === 'CANCELLED') throw e;
          lastErr = e;
          if (entry.cancelled || cancelAllRequested) throw new Error('CANCELLED');

          const check = await checkUploadOnServer(entry.uploadId, metaFor(entry));
          if (check && check.exists) {
            entry.progress = totalSize;
            entry.fileId = check.fileId;
            entry.alreadyThere = true;
            if (entry.qid) { try { await idbDel(entry.qid); } catch (e) {} }
            await finalizeCopies(entry);
            return;
          }
          const q = await queryOffset(sess.sessionUri, totalSize);
          if (q === totalSize) {
            entry.progress = totalSize;
            if (entry.qid) { try { await idbDel(entry.qid); } catch (e) {} }
            await finalizeCopies(entry);
            return;
          }
          if (q >= 0 && q > offset) { offset = q; entry.progress = q; advanced = true; }
          else await new Promise((r) => setTimeout(r, 700 * attempt));
        }
      }
      if (!advanced && lastErr) throw lastErr;
    }
  } catch (err) {
    if (err.message === 'CANCELLED') throw err;
    /* last chance: did it actually finish? */
    const check = await checkUploadOnServer(entry.uploadId, metaFor(entry));
    if (check && check.exists) {
      entry.progress = totalSize;
      entry.fileId = check.fileId;
      entry.alreadyThere = true;
      if (entry.qid) { try { await idbDel(entry.qid); } catch (e) {} }
      await finalizeCopies(entry);
      return;
    }
    const q2 = await queryOffset(sess.sessionUri, totalSize);
    if (q2 === totalSize) {
      entry.progress = totalSize;
      if (entry.qid) { try { await idbDel(entry.qid); } catch (e) {} }
      await finalizeCopies(entry);
      return;
    }
    return await fallbackSmall(entry, err);
  }

  /* loop ended exactly at boundary */
  const finalCheck = await checkUploadOnServer(entry.uploadId, metaFor(entry));
  if (finalCheck && finalCheck.exists) {
    entry.progress = totalSize;
    entry.fileId = finalCheck.fileId;
    entry.alreadyThere = true;
    if (entry.qid) { try { await idbDel(entry.qid); } catch (e) {} }
    await finalizeCopies(entry);
    return;
  }
  const q3 = await queryOffset(sess.sessionUri, totalSize);
  if (q3 === totalSize) {
    entry.progress = totalSize;
    if (entry.qid) { try { await idbDel(entry.qid); } catch (e) {} }
    await finalizeCopies(entry);
    return;
  }
  throw new Error('Upload incomplete (' + q3 + '/' + totalSize + ')');
}

/* ───────── LAN engine: bridge upload, auto-retry, browse, settings ───────── */
function hostOf(u) {
  try { return new URL(u).hostname; } catch (e) { return String(u || ''); }
}
function localTargetSubs(entry) {
  if (entry.dest === 'tfiles') return [sanitizePrinterName(entry.printerName)];
  const sub = entry.subfolder ? [entry.subfolder] : [];
  const seg = (g) => [g, entry.subject].concat(sub).join('/');
  if (entry.type === 'both') return [seg(entry.grade), seg(entry.grade + 'L')];
  if (entry.type === 'language') return [seg(entry.grade + 'L')];
  return [seg(entry.grade)];
}
function localUploadUrl(server) {
  return String(server || '').replace(/\/+$/, '') + '/upload';
}
/* ══ diagnostics log: every meaningful step is recorded and viewable in
   Settings → Diagnostics, so "nothing happened" always has a trace ══ */
const APPLOG_KEY = 'rls_applog_v1';
/* v1.6.0: the log now AUTO-CLEARS — every line carries a full timestamp and
 * anything older than 7 days is dropped (on every write, every open and every
 * time the log is shown). Identical repeated lines are folded into "×N". */
const APPLOG_KEEP_MS = 7 * 86400000;
/* v2.2.0 — the log must be POWERFUL: every server call, every reminder,
 * every setting change, every error — a real record for future fixes.
 * 1500 lines (was 600), still auto-pruned after 7 days. */
const APPLOG_MAX = 1500;
function appLogRead() {
  let arr = [];
  try { arr = JSON.parse(localStorage.getItem(APPLOG_KEY) || '[]'); } catch (e) { arr = []; }
  if (!Array.isArray(arr)) arr = [];
  const now = Date.now();
  /* lines written by older versions have no timestamp: stamp them now so they too age out */
  arr.forEach((l) => { if (l && !l.ts) l.ts = now; });
  return arr.filter((l) => l && l.ts && now - l.ts <= APPLOG_KEEP_MS);
}
function appLogWrite(arr) {
  try { localStorage.setItem(APPLOG_KEY, JSON.stringify(arr.slice(-APPLOG_MAX))); }
  catch (e) { try { localStorage.setItem(APPLOG_KEY, JSON.stringify(arr.slice(-120))); } catch (e2) {} }
}
function appLog(kind, msg) {
  const now = Date.now();
  const line = { ts: now, k: kind, m: String(msg).slice(0, 300) };
  try {
    const arr = appLogRead();
    const last = arr[arr.length - 1];
    if (last && last.k === line.k && last.m === line.m && now - (last.te || last.ts) < 600000) {
      last.n = (last.n || 1) + 1; last.te = now;
    } else arr.push(line);
    appLogWrite(arr);
  } catch (e) {}
  if (kind === 'err' || kind === 'warn') console.warn('[RLS]', msg);
  else console.log('[RLS]', msg);
}
/* safety net: any uncaught error / rejected promise goes into the diagnostics
   log instead of dying silently (this is how the crypto.subtle crash hid) */
window.addEventListener('unhandledrejection', (ev) => {
  try {
    const r = ev && ev.reason;
    appLog('err', 'uncaught error: ' + String((r && (r.stack || r.message)) || r || ev).slice(0, 260));
  } catch (e) {}
});
window.addEventListener('error', (ev) => {
  try {
    appLog('err', 'uncaught error: ' + (ev.message || 'unknown') +
      ' @ ' + String(ev.filename || '').split('/').pop() + ':' + (ev.lineno || '?'));
  } catch (e) {}
});
/* the service worker keeps its own tiny event log (push received, reminder
 * shown, wake-ups, taps) in IndexedDB — merge it into this log with the
 * ORIGINAL times so the story reads in order */
async function swLogDrain() {
  try {
    if (!window.indexedDB) return;
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('rls-sw-state', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
        if (!d.objectStoreNames.contains('log')) d.createObjectStore('log', { autoIncrement: true });
      };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    const items = await new Promise((res) => {
      const out = [];
      const tx = db.transaction('log', 'readwrite');
      const st = tx.objectStore('log');
      const c = st.openCursor();
      c.onsuccess = () => { const cur = c.result; if (cur) { out.push(cur.value); cur.delete(); cur.continue(); } };
      tx.oncomplete = () => res(out); tx.onerror = () => res([]); tx.onabort = () => res([]);
    });
    try { db.close(); } catch (eC) {}
    if (items.length) {
      const arr = appLogRead();
      items.forEach((i) => { if (i && i.ts) arr.push({ ts: i.ts, k: i.k || 'info', m: String(i.m || '') }); });
      arr.sort((a, b) => a.ts - b.ts);
      appLogWrite(arr);
    }
  } catch (e) {}
}
/* post a message to our service worker (reminder list, shown ledger) */
async function swPost(msg) {
  try {
    if (!('serviceWorker' in navigator)) return;
    const reg = await navigator.serviceWorker.getRegistration();
    const w = reg && (reg.active || reg.waiting || reg.installing);
    if (w) w.postMessage(msg);
  } catch (e) {}
}
function diagFmtTime(ts) {
  const d = new Date(ts);
  const p = (n) => (n < 10 ? '0' : '') + n;
  return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}
/* v2.2.0 — the log viewer gets FILTERS: All / Info / Warnings / Errors,
 * with the counts right on the chips — a powerful record that is also
 * easy to read. */
let diagFilter = 'all';
function diagChipsRender() {
  const box = document.getElementById('diagChips');
  if (!box) return;
  const arr = appLogRead();
  const cInfo = arr.filter((l) => l.k === 'info').length;
  const cWarn = arr.filter((l) => l.k === 'warn').length;
  const cErr = arr.filter((l) => l.k === 'err').length;
  const defs = [['all', t('logFAll') + ' (' + arr.length + ')'],
                ['info', t('logFInfo') + ' (' + cInfo + ')'],
                ['warn', t('logFWarn') + ' (' + cWarn + ')'],
                ['err', t('logFErr') + ' (' + cErr + ')']];
  box.innerHTML = defs.map((d) => '<button type="button" class="pchip' + (diagFilter === d[0] ? ' on' : '') + '" data-diagf="' + d[0] + '">' + escapeHtml(d[1]) + '</button>').join('');
}
function renderDiagLog() {
  const pre = document.getElementById('diagLog');
  if (!pre) return;
  const arr = appLogRead();
  /* write back the pruned list so expired lines are really gone */
  try { appLogWrite(arr); } catch (e) {}
  const shown = (diagFilter === 'all') ? arr : arr.filter((l) => l.k === diagFilter);
  diagChipsRender();
  pre.textContent = shown.length
    ? shown.map((l) => diagFmtTime(l.ts) + '  ' + (l.k === 'err' ? '✗ ' : l.k === 'warn' ? '▲ ' : '· ') + l.m + (l.n > 1 ? '  ×' + l.n : '')).join('\n')
    : t('diagEmpty');
  pre.scrollTop = pre.scrollHeight;     /* newest line in view */
}
async function diagRefresh() { await swLogDrain(); renderDiagLog(); }
/* v2.2.0: wired exactly once — from DOMContentLoaded AND from boot init,
 * so the filter chips are alive no matter which fires first */
let diagButtonsWired = false;
function initDiagButtons() {
  if (diagButtonsWired) return;
  diagButtonsWired = true;
  const copyBtn = document.getElementById('diagCopy');
  const clrBtn = document.getElementById('diagClear');
  const refBtn = document.getElementById('diagRefresh');
  const chips = document.getElementById('diagChips');
  if (chips) chips.addEventListener('click', (ev) => {
    const b = ev.target && ev.target.closest ? ev.target.closest('[data-diagf]') : null;
    if (!b) return;
    diagFilter = b.getAttribute('data-diagf') || 'all';
    renderDiagLog();
  });
  if (refBtn) refBtn.addEventListener('click', () => { diagRefresh(); });
  if (copyBtn) copyBtn.addEventListener('click', async () => {
    const txt = (document.getElementById('diagLog') || {}).textContent || '';
    try { await navigator.clipboard.writeText(txt); toast(t('diagCopied'), 'ok'); }
    catch (e) {
      const ta = document.createElement('textarea');
      ta.value = txt; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast(t('diagCopied'), 'ok'); } catch (e2) {}
      ta.remove();
    }
  });
  if (clrBtn) clrBtn.addEventListener('click', () => {
    try { localStorage.removeItem(APPLOG_KEY); } catch (e) {}
    renderDiagLog();
  });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initDiagButtons);
else initDiagButtons();
/* prune expired lines at every start, even if the log is never opened */
try { appLogWrite(appLogRead()); } catch (ePr) {}

function xhrPostForm(url, fd, onProgress, entry) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    if (entry) { entry.xhr = xhr; entry.lastSpeedTime = Date.now(); entry.lastActivity = Date.now(); }
    uploadActivity = Date.now();
    xhr.open('POST', url, true);
    /* no hard xhr.timeout (a big file over slow Wi-Fi may legally take minutes);
       the stall watchdog below aborts requests that make NO progress for 45s */
    xhr.timeout = 0;
    if (onProgress) xhr.upload.onprogress = (e) => {
      uploadActivity = Date.now();
      if (entry) entry.lastActivity = uploadActivity;
      if (e.lengthComputable) onProgress(e.loaded);
    };
    xhr.onload = () => {
      uploadActivity = Date.now();
      if (entry) entry.lastActivity = uploadActivity;
      let json = null;
      try { if (xhr.responseText && xhr.responseText.charAt(0) === '{') json = JSON.parse(xhr.responseText); } catch (e) {}
      resolve({ status: xhr.status, json: json });
    };
    xhr.onerror = () => reject(new Error('LAN_DOWN'));
    xhr.ontimeout = () => reject(new Error('LAN_DOWN'));
    xhr.onabort = () => reject(new Error('CANCELLED'));
    xhr.send(fd);
  });
}
/* ── upload watchdog: the queue must NEVER wedge silently ──
   A host that accepts the connection but never answers (wrong address,
   firewall drop) used to hang `uploading = true` forever: every new file
   then said "Please wait for uploads to finish…" and Start Upload stayed
   disabled. Now: 45s without any progress/response → abort that transfer
   (→ LAN_DOWN → failover); 100s with no activity at all → force-reset. */
let uploadActivity = 0;
let uploadStallSince = 0;
setInterval(() => {
  if (!uploading) { uploadStallSince = 0; return; }
  const now = Date.now();
  const act = files.reduce((m, f) => Math.max(m, f.lastActivity || 0), uploadActivity || now);
  if (now - act > 45000) {
    const stuck = files.filter((f) => f.status === 'up' && f.xhr && f.xhr.readyState !== 4);
    if (stuck.length) {
      appLog('warn', 'watchdog: no progress for 45s — aborting ' + stuck.length + ' stuck transfer(s)');
      stuck.forEach((f) => { try { f.xhr.abort(); } catch (e) {} });
      uploadActivity = now;
    }
  }
  if (now - act > 100000) {
    if (!uploadStallSince) uploadStallSince = now;
    else if (now - uploadStallSince > 8000) {
      appLog('warn', 'watchdog: uploader wedged — force-recovering');
      uploading = false;
      uploadStallSince = 0;
      files.forEach((f) => {
        if (f.status === 'up') { f.status = 'err'; f.error = t('stallErr'); }
        if (f.xhr && f.xhr.readyState !== 4) { try { f.xhr.abort(); } catch (e) {} }
      });
      renderList();
      updateUploadBtn();
      toast(t('stallErr'), 'er');
    }
  } else uploadStallSince = 0;
}, 4000);
async function uploadLocal(entry, idx) {
  if (!entry.localTargets || !entry.localTargets.length) entry.localTargets = localTargetSubs(entry);
  while (entry.localTargets.length) {
    if (entry.cancelled || cancelAllRequested) throw new Error('CANCELLED');
    const sub = entry.localTargets[0];
    const fd = new FormData();
    fd.append('token', TOKEN);
    fd.append('root', entry.root || 'teacher');
    fd.append('sub', folderForServer(entry.server, entry.root || 'teacher'));
    fd.append('path', sub);
    fd.append('filename', entry.finalName || entry.name);
    fd.append('file', entry.file, entry.name);
    const res = await xhrPostForm(localUploadUrl(entry.server), fd, (loaded) => {
      entry.progress = Math.min(loaded, entry.size);
      const now = Date.now(), dt = (now - entry.lastSpeedTime) / 1000;
      if (dt >= 0.4) {
        entry.speed = (loaded - entry.lastBytes) / dt;
        entry.lastBytes = loaded;
        entry.lastSpeedTime = now;
      }
      updateFileProgress(idx);
    }, entry);
    if (res.status >= 200 && res.status < 300 && res.json && res.json.ok) {
      entry.localTargets.shift();
      entry.progress = entry.size;
      entry.speed = 0;
      updateFileProgress(idx);
    } else if (res.status === 403) {
      throw new Error(t('setTokNote'));
    } else {
      throw new Error((res.json && res.json.error) ? String(res.json.error) : ('HTTP ' + res.status));
    }
  }
}
let lanRetrying = false;
async function lanQueueTick() {
  if (lanRetrying || uploading || settingsOpen) return;
  const q = files.filter((f) => f.status === 'queued' && !f.cancelled && !f.hold);
  if (!q.length) return;
  lanRetrying = true;
  try {
    for (const entry of q) {
      if (uploading || cancelAllRequested) break;
      const idx = files.indexOf(entry);
      if (idx < 0) continue;
      entry.status = 'up';
      entry.progress = 0;
      entry.speed = 0;
      entry.lastBytes = 0;
      entry.lastSpeedTime = Date.now();
      renderList();
      try {
        await uploadLocal(entry, idx);
        entry.status = 'ok';
        entry.error = null;
        markDoneLocal(entry);
        if (entry.qid) { try { await idbDel(entry.qid); } catch (e2) {} }
        setTimeout(() => removeEntry(entry), 1500);
      } catch (e) {
        if (e.message === 'CANCELLED') entry.status = 'cancelled';
        else if (e.message === 'LAN_DOWN') {
          entry.status = 'queued';
          /* PC: the stamped server may be unreachable (e.g. rls.local) —
             fail over to This PC so the retry can actually send */
          if (entry.dest === 'tfiles' || entry.dest === 'sfiles') {
            ensureBridgeServer(true).then(() => {
              if (ACTIVE_SERVER && ACTIVE_SERVER !== entry.server &&
                  SERVERS.some((s) => s.url === ACTIVE_SERVER)) entry.server = ACTIVE_SERVER;
            });
          }
        }
        else { entry.status = 'err'; entry.error = e.message || String(e); }
      }
      renderList();
    }
  } finally {
    lanRetrying = false;
    refreshLanBanner();
  }
}
setInterval(lanQueueTick, 15000);
window.addEventListener('online', lanQueueTick);
document.addEventListener('visibilitychange', () => { if (!document.hidden) lanQueueTick(); });
let lanHintTimer = null;
function refreshLanBanner() {
  const el = $('lanBanner');
  if (!el) return;
  const hasQ = files.some((f) => f.status === 'queued');
  const localMode = (MODE === 'tfiles' || MODE === 'sfiles');
  const httpsHint = (localMode && location.protocol === 'https:' && !hasQ);

  /* the "open the LAN app" hint: show ONCE per device, never nag again */
  if (httpsHint) {
    let seen = false;
    try { seen = !!localStorage.getItem('rls_lan_hint_v1'); } catch (e) {}
    if (seen) { el.classList.add('hidden'); return; }
    try { localStorage.setItem('rls_lan_hint_v1', '1'); } catch (e) {}
    el.className = 'banner info';
    el.innerHTML = '<span class="ico">' + ico('info') + '</span><span>' + escapeHtml(t('srvDownHttp')) +
      ' <a class="lan-link" href="' + escapeHtml(activeServer().url) + '" target="_blank" rel="noopener">' + escapeHtml(t('openServerApp')) + ' →</a>' +
      '<button class="bclose" data-b="lanBanner">✕</button>';
    el.classList.remove('hidden');
    el.querySelector('.bclose').addEventListener('click', () => el.classList.add('hidden'));
    if (lanHintTimer) clearTimeout(lanHintTimer);
    lanHintTimer = setTimeout(() => el.classList.add('hidden'), 10000);
    return;
  }

  if (!hasQ) { el.classList.add('hidden'); return; }
  const srv = activeServer();
  el.className = 'banner warn';
  el.innerHTML = '<span class="ico">' + ico('pause') + '</span><span>' + escapeHtml(t('srvDown')) +
    (location.protocol === 'https:' && srv.url ? ' <a class="lan-link" href="' + escapeHtml(srv.url) + '" target="_blank" rel="noopener">' + escapeHtml(t('openServerApp')) + ' →</a>' : '') +
    '<button class="bclose" data-b="lanBanner">✕</button>';
  el.classList.remove('hidden');
  el.querySelector('.bclose').addEventListener('click', () => el.classList.add('hidden'));
}
/* server chips */
function renderServerChips() {
  const host = $('serverChips');
  if (!host) return;
  if (!SERVERS.length) { host.innerHTML = '<div class="empty">' + t('noServer') + '</div>'; return; }
  if (!SERVERS.some((s) => s.url === ACTIVE_SERVER)) ACTIVE_SERVER = SERVERS[0].url;
  host.innerHTML = SERVERS.map((s, i) =>
    '<button class="chip' + (s.url === ACTIVE_SERVER ? ' on' : '') + '" data-srv="' + i + '" type="button">' +
    escapeHtml(s.name) + '<span class="sub">' + escapeHtml(hostOf(s.url)) + '</span></button>'
  ).join('');
  host.querySelectorAll('[data-srv]').forEach((b) => {
    b.addEventListener('click', () => {
      const s = SERVERS[parseInt(b.dataset.srv, 10)];
      if (!s) return;
      ACTIVE_SERVER = s.url;
      try { localStorage.setItem(LS_ACTSRV, ACTIVE_SERVER); } catch (e) {}
      Object.keys(browseCache).forEach((k) => delete browseCache[k]);
      renderServerChips();
      updateDestination();
      if (MODE === 'tfiles') { refreshBrowse(true); issueOta(); }
    });
  });
}
/* Teacher Files browse */
const browseCache = {};
let browseInFlight = null;
let browseRoot = 'teacher';
let browsePath = '';
function browseBase() {
  const srv = activeServer();
  return srv && srv.url ? srv.url.replace(/\/+$/, '') : '';
}
function browseQueryPath() {
  if (browseRoot === 'teacher') {
    const nm = sanitizePrinterName($('printerName').value);
    return nm ? (browsePath ? nm + '/' + browsePath : nm) : '';
  }
  return browsePath;
}
function browseStateKey() { return browseBase() + '|' + browseRoot + '|' + browseQueryPath(); }
function browseSub() {
  return folderForServer(browseBase(), browseRoot === 'school' ? 'school' : 'teacher');
}
function browseListUrl(bg) {
  return browseBase() + '/list?root=' + encodeURIComponent(browseRoot) +
    '&sub=' + encodeURIComponent(browseSub()) +
    '&path=' + encodeURIComponent(browseQueryPath()) + '&token=' + encodeURIComponent(TOKEN) + '&_ts=' + Date.now() +
    ((bg || pairOpen) ? '&bg=1' : '');
}
function browseFileUrl(name) {
  return browseBase() + '/file?root=' + encodeURIComponent(browseRoot) +
    '&sub=' + encodeURIComponent(browseSub()) +
    '&path=' + encodeURIComponent(browseQueryPath()) + '&name=' + encodeURIComponent(name) +
    '&token=' + encodeURIComponent(TOKEN);
}
async function fetchListing(force) {
  const key = browseStateKey();
  if (!force && browseCache[key]) return { data: browseCache[key], cached: true };
  if (browseInFlight) return browseInFlight;
  browseInFlight = (async () => {
    if (!browseBase()) throw new Error('noserver');
    const res = await fetch(browseListUrl(), { cache: 'no-store' });
    const txt = await res.text();
    let json = null;
    try { json = JSON.parse(txt); } catch (e) {}
    if (!json) throw new Error('HTTP ' + res.status);
    if (!json.ok) throw new Error(json.error || ('HTTP ' + res.status));
    return json;
  })().then((json) => {
    browseInFlight = null;
    browseCache[key] = json;
    return { data: json, cached: false };
  }).catch((e) => { browseInFlight = null; throw e; });
  return browseInFlight;
}
function renderCrumbs() {
  const box = $('browseCrumbs');
  const host = browseBase() ? hostOf(browseBase()) : 'PC';
  const rootLbl = browseRoot === 'teacher' ? t('tfilesFolderLabel') : t('sfilesFolderLabel');
  const segs = browsePath ? browsePath.split('/') : [];
  let html = '<button class="crumb' + (segs.length ? '' : ' cur') + '" data-cp="-1" type="button">' +
    escapeHtml(host + ' / ' + rootLbl) + '</button>';
  segs.forEach((s, i) => {
    html += '<button class="crumb' + (i === segs.length - 1 ? ' cur' : '') + '" data-cp="' + i + '" type="button">' +
      escapeHtml(s) + '</button>';
  });
  box.innerHTML = html;
  box.querySelectorAll('.crumb').forEach((b) => {
    b.addEventListener('click', () => {
      const i = parseInt(b.dataset.cp, 10);
      browsePath = i < 0 ? '' : segs.slice(0, i + 1).join('/');
      refreshBrowse(true);
    });
  });
}
function renderBrowse(data) {
  const folders = (data && data.folders) || [];
  const flist = sortTs((data && data.files) || [], (f) => f.mtime || Date.parse(String(f.modified || '').replace(' ', 'T')) || 0);
  /* drop selections for files that are no longer in this folder */
  const present = new Set(flist.map((f) => f.name));
  [...selFiles].forEach((n) => { if (!present.has(n)) selFiles.delete(n); });
  const arrowChar = LANG === 'ar' ? '◀' : '▶';
  let html = '';
  folders.forEach((d) => {
    html += '<div class="tree-header" data-dir="' + escapeHtml(d.name) + '">' +
      '<span class="arrow">' + arrowChar + '</span><span class="ficon">' + ico('folder') + '</span>' +
      '<span class="tname">' + escapeHtml(d.name) + '</span>' +
      (d.count ? '<span class="tcount">' + d.count + '</span>' : '') +
      '<span class="drop-hint">' + ico('download') + '</span></div>';
  });
  flist.forEach((f) => {
    const ext = getExt(f.name).toUpperCase() || 'BIN';
    const sel = selFiles.has(f.name);
    html += '<a class="tree-file' + (sel ? ' selected' : '') + '" href="' + escapeHtml(browseFileUrl(f.name)) +
      '" download draggable="true" data-fn="' + escapeHtml(f.name) + '">' +
      '<button class="fsel' + (sel ? ' on' : '') + '" data-sel="' + escapeHtml(f.name) +
      '" type="button" title="' + escapeHtml(t('selOne')) + '"><svg class="ic"><use href="#i-check"/></svg></button>' +
      '<span class="fext">' + escapeHtml(ext) + '</span>' +
      '<span class="fname">' + escapeHtml(f.name) + '</span>' +
      (f.modified ? '<span class="fdate">' + escapeHtml(f.modified) + '</span>' : '') +
      '<span class="fsize">' + fmtSize(f.size || 0) + '</span>' +
      '<span class="dlbtn"><svg class="ic"><use href="#i-download"/></svg></span></a>';
  });
  $('browseList').innerHTML = html || '<div class="empty">' + t('browseEmpty') + '</div>';
  $('browseList').querySelectorAll('[data-dir]').forEach((h) => {
    h.addEventListener('click', () => {
      browsePath = browsePath ? browsePath + '/' + h.dataset.dir : h.dataset.dir;
      refreshBrowse(true);
    });
    /* drop a dragged file on the folder = move it there */
    h.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; h.classList.add('dropok'); });
    h.addEventListener('dragleave', () => h.classList.remove('dropok'));
    h.addEventListener('drop', (e) => {
      e.preventDefault(); e.stopPropagation(); h.classList.remove('dropok');
      const names = namesFromDrag(e);
      if (!names.length) return;
      const dest = browseQueryPath() ? browseQueryPath() + '/' + h.dataset.dir : h.dataset.dir;
      moveFiles(names, dest);
    });
  });
  $('browseList').querySelectorAll('.fsel').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      const n = b.dataset.sel;
      if (selFiles.has(n)) selFiles.delete(n); else selFiles.add(n);
      renderBrowse(lastBrowseData);
    });
  });
  $('browseList').querySelectorAll('.tree-file').forEach((a) => {
    a.addEventListener('dragstart', (e) => {
      const n = a.dataset.fn;
      const names = selFiles.size && selFiles.has(n) ? [...selFiles] : [n];
      e.dataTransfer.setData('text/plain', JSON.stringify({ names: names }));
      e.dataTransfer.effectAllowed = 'move';
      a.classList.add('dragging');
    });
    a.addEventListener('dragend', () => a.classList.remove('dragging'));
  });
  renderCrumbs();
  updateBulkBar();
}
function namesFromDrag(e) {
  try {
    const raw = e.dataTransfer.getData('text/plain');
    if (!raw) return [];
    const j = JSON.parse(raw);
    return Array.isArray(j.names) ? j.names.filter((n) => typeof n === 'string' && n) : [];
  } catch (err) { return []; }
}
async function refreshBrowse(force) {
  if (MODE !== 'tfiles') return;
  if (searchMode) {
    if (!force) return;
    searchMode = false;
    const si = $('browseSearch');
    if (si) si.value = '';
    const sc = $('searchClear');
    if (sc) sc.style.display = 'none';
    updateBulkBar();
  }
  if (!browseBase()) {
    setBadge('browseBadge', null);
    $('browseList').innerHTML = '<div class="empty">' + t('noServer') + '</div>';
    renderCrumbs();
    return;
  }
  if (browseRoot === 'teacher' && !sanitizePrinterName($('printerName').value)) {
    setBadge('browseBadge', null);
    $('browseList').innerHTML = '<div class="empty">' + t('teacherRequired') + '</div>';
    renderCrumbs();
    return;
  }
  setBadge('browseBadge', 'loading');
  try {
    const r = await fetchListing(force);
    if (MODE !== 'tfiles') return;
    lastBrowseData = r.data;
    renderBrowse(r.data);
    setBadge('browseBadge', r.cached ? 'cached' : 'live');
  } catch (e) {
    if (MODE !== 'tfiles') return;
    setBadge('browseBadge', null);
    $('browseList').innerHTML = '<div class="empty">' + t('browseErr') + '</div>';
    renderCrumbs();
  }
}
wire('browseRefresh', 'click', (e) => {
  e.preventDefault(); e.stopPropagation();
  refreshBrowse(true);
});
wire('scopeMine', 'click', () => {
  browseRoot = 'teacher'; browsePath = '';
  $('scopeMine').classList.add('on'); $('scopeSchool').classList.remove('on');
  refreshBrowse(true);
});
wire('scopeSchool', 'click', () => {
  browseRoot = 'school'; browsePath = '';
  $('scopeSchool').classList.add('on'); $('scopeMine').classList.remove('on');
  refreshBrowse(true);
});
/* ── auto-refresh: the listing re-renders by itself when a file/folder appears
   (e.g. the phone just uploaded) — phone and PC both, no manual reload ── */
let lastAutoList = '';
async function autoRefreshTick() {
  if (MODE !== 'tfiles' || document.hidden || settingsOpen || uploading || browseInFlight || searchMode) return;
  const sec = $('browseSection');
  if (!sec || sec.style.display === 'none') return;
  if (browseRoot === 'teacher' && !sanitizePrinterName($('printerName').value)) return;
  const key = browseStateKey();           /* captured before the fetch — the user may navigate meanwhile */
  try {
    const res = await fetch(browseListUrl(true), { cache: 'no-store' });
    const j = await res.json();
    if (!j || !j.ok || MODE !== 'tfiles') return;
    if (browseStateKey() !== key) return; /* moved to another folder while listing */
    const sig = key + '|' + JSON.stringify([j.folders || [], j.files || []]);
    if (sig !== lastAutoList || !browseCache[key]) {
      lastAutoList = sig;
      browseCache[key] = j;
      lastBrowseData = j;
      renderBrowse(j);
      setBadge('browseBadge', 'live');
    }
  } catch (e) { /* bridge busy or gone — try again next tick */ }
}
setInterval(autoRefreshTick, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) autoRefreshTick(); });
/* ── v21: QR pairing modal — the old pair.html page is now a modal inside
   the app. Shows the QR for the phone, polls /pairstatus, and when a phone
   pairs it applies the pairing right here (no page hop, no redirect). ── */
const PAIR_DEF_PWA = 'https://rlsschools.github.io';
const LS_PAIR_TOKEN = 'rls_pair_token', LS_PAIR_PWA = 'rls_pair_pwa', LS_PAIR_LAN = 'rls_pair_lan';
let pairOpen = false, pairServer = '', pairTimer = null, pairSince = 0, pairFollowed = false;
function pairLs(k, v) {
  try {
    if (v === undefined) return localStorage.getItem(k) || '';
    localStorage.setItem(k, v);
  } catch (e) {}
  return '';
}
function pairApplyText() {
  $('pairTtl').textContent = t('pairTtl');
  $('pairSub').textContent = t('pairSub');
  $('pairS1').textContent = t('pairS1');
  $('pairS2').textContent = t('pairS2');
  $('pairS3').textContent = t('pairS3');
  $('pairFoot').textContent = t('pairFoot');
  $('pairAdvBtnLbl').textContent = t('pairAdvBtn');
  $('pairLblToken').textContent = t('pairLblToken');
  $('pairLblPwa').textContent = t('pairLblPwa');
  $('pairLblLan').textContent = t('pairLblLan');
  $('pairAdvNote').textContent = t('pairSaved');
  $('pcOpenLbl').textContent = t('pairPcOpen');
  $('pairTip').innerHTML = t('pairTip');
}
/* v23: NO accounts in the QR and no account list in the modal. The phone owns
   its own account: it logs in with the name already saved on that phone (the
   owner typed it there once). Nobody can pick someone else's account from a
   list, so nobody can open another teacher's folder by scanning a QR. */
function pairPwaBase() {
  const b = ($('pairPwa').value || '').trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(b) ? b : PAIR_DEF_PWA;
}
function pairQrLink() {
  return pairPwaBase() + '/#srv=' + encodeURIComponent(pairServer) +
    '&tk=' + encodeURIComponent(($('pairTk').value || DEFAULT_TOKEN).trim());
}
function paintPairQr() {
  const ll = $('pairLanLine'), svgHost = $('qrsvg'), msg = $('pairMsg');
  if (!pairServer) {
    svgHost.innerHTML = '';
    ll.textContent = t('pairNoBridge');
    ll.classList.add('warn');
    $('pcOpen').style.display = 'none';
    return;
  }
  msg.textContent = '';
  msg.classList.remove('err');
  $('pcOpen').style.display = 'inline-flex';
  try {
    const qr = qrcode(0, 'M');
    qr.addData(pairQrLink()); qr.make();
    svgHost.innerHTML = qr.createSvgTag({ cellSize: 5, margin: 0 });
    const w = $('pairQrWrap');
    w.classList.remove('fade'); void w.offsetWidth; w.classList.add('fade');
  } catch (e) { svgHost.innerHTML = ''; }
  if (/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(pairServer)) {
    ll.textContent = t('pairWarnLocal');
    ll.classList.add('warn');
  } else {
    ll.textContent = t('pairPcShow', { u: pairServer });
    ll.classList.remove('warn');
  }
  $('pcOpen').href = pairServer + '/';
}
async function resolvePairServer() {
  const typed = normalizeServer($('pairLanIn').value);
  if (typed) {
    pairServer = typed;
    pairLs(LS_PAIR_LAN, $('pairLanIn').value.trim());
    paintPairQr();
    startPairPoll();
    return;
  }
  const saved = pairLs(LS_PAIR_LAN);
  if (saved) { pairServer = normalizeServer(saved); paintPairQr(); }
  /* ask the bridge it knows (when the app runs on the PC itself) for the real
     LAN address, so the QR always carries an IP phones can actually reach */
  const base = browseBase();
  let found = '';
  if (base) {
    try {
      const r = await fetchTimeout(base + '/health?token=' + encodeURIComponent(TOKEN) + '&_ts=' + Date.now(), 2500);
      const j = await r.json();
      if (j && j.ok && j.lanUrl) found = normalizeServer(j.lanUrl);
    } catch (e) {}
  }
  if (!found && location.protocol === 'http:' && location.port) found = normalizeServer(location.host);
  if (found) {
    pairServer = found;
    pairLs(LS_PAIR_LAN, found);
    paintPairQr();
  }
  startPairPoll();
}
function startPairPoll() {
  stopPairPoll();
  pairSince = Date.now();
  pairFollowed = false;
  pairTimer = setInterval(pollPairStatus, 1500);
}
function stopPairPoll() {
  if (pairTimer) { clearInterval(pairTimer); pairTimer = null; }
}
async function pollPairStatus() {
  if (pairFollowed || !pairServer || !pairOpen) return;
  if (Date.now() - pairSince > 30 * 60 * 1000) { stopPairPoll(); return; }
  try {
    const r = await fetchTimeout(pairServer + '/pairstatus?token=' +
      encodeURIComponent(($('pairTk').value || DEFAULT_TOKEN).trim()) +
      '&since=' + pairSince + '&_ts=' + Date.now(), 4000);
    const j = await r.json();
    if (j && j.ok && j.paired && j.name) followPair(j.name, j.sub || '');
  } catch (e) { /* bridge busy or gone — try again next tick */ }
}
function followPair(name, sub) {
  if (pairFollowed) return;
  pairFollowed = true;
  stopPairPoll();
  const msg = $('pairMsg');
  msg.textContent = t('pairFollow', { n: name });
  msg.classList.remove('err');
  const tk = ($('pairTk').value || DEFAULT_TOKEN).trim();
  setTimeout(() => {
    closePairModal();
    window.__pairTeacher = { name: name, path: sub };
    pairToApp('', pairServer, '', tk);
    setFocus(true, true);
    toast(t('pairFollow', { n: name }) + ' ' + t('focusAuto'), 'ok');
  }, 900);
}
async function openPairModal() {
  if (pairOpen) { closePairModal(); return; }
  pairOpen = true;
  pairFollowed = false;
  pairSince = Date.now();   /* only follow events that happen AFTER the user opened the modal */
  pairApplyText();
  $('pairTk').value = pairLs(LS_PAIR_TOKEN) || TOKEN;
  $('pairPwa').value = pairLs(LS_PAIR_PWA) || PAIR_DEF_PWA;
  $('pairLanIn').value = pairLs(LS_PAIR_LAN);
  $('pairAdv').style.display = 'none';
  $('pairMsg').textContent = '';
  $('pairMsg').classList.remove('err');
  $('pairModal').classList.add('open');
  paintPairQr();
  await resolvePairServer();
}
function closePairModal() {
  pairOpen = false;
  stopPairPoll();
  $('pairModal').classList.remove('open');
}
wire('pairBtn', 'click', openPairModal);
wire('pairClose', 'click', closePairModal);
wire('pairModal', 'click', (e) => { if (e.target === $('pairModal')) closePairModal(); });
wire('pairAdvBtn', 'click', () => {
  const a = $('pairAdv');
  a.style.display = (a.style.display === 'none') ? 'flex' : 'none';
});
['pairTk', 'pairPwa', 'pairLanIn'].forEach((id) => {
  $(id).addEventListener('change', () => {
    pairLs(LS_PAIR_TOKEN, ($('pairTk').value || '').trim());
    pairLs(LS_PAIR_PWA, ($('pairPwa').value || '').trim());
    pairLs(LS_PAIR_LAN, ($('pairLanIn').value || '').trim());
    resolvePairServer();
  });
});
/* ── PC failover: if this browser IS the bridge app (http://…:8080) but the
   active server points somewhere unreachable (e.g. rls.local from an earlier
   https visit), switch to This PC so uploads work from this browser too ── */
let srvCheckDone = false;
async function ensureBridgeServer(force) {
  if (settingsOpen) return;
  if (!force && srvCheckDone) return;
  srvCheckDone = true;
  if (location.protocol !== 'http:' || !location.port) return;
  const origin = location.origin;
  if (ACTIVE_SERVER === origin) { srvCheckDone = true; return; }
  if (!SERVERS.some((s) => s.url === origin)) {
    SERVERS.unshift({ name: 'This PC', url: origin, teacherFolder: SRV_DEF_TF, schoolFolder: SRV_DEF_SF });
    saveServers(SERVERS);
  }
  srvCheckDone = true;
  const tryHealth = async (url) => {
    try {
      const r = await fetchTimeout(url + '/health?token=' + encodeURIComponent(TOKEN) + '&_ts=' + Date.now(), 2000);
      return !!(r && r.ok);
    } catch (e) { return false; }
  };
  const curOk = await tryHealth(ACTIVE_SERVER);
  if (curOk) {
    appLog('info', 'server ok: ' + hostOf(ACTIVE_SERVER));
    renderServerChips();
    return;
  }
  appLog('warn', 'active server UNREACHABLE: ' + ACTIVE_SERVER + ' — trying this PC ' + origin);
  if (await tryHealth(origin)) {
    ACTIVE_SERVER = origin;
    try { localStorage.setItem(LS_ACTSRV, ACTIVE_SERVER); } catch (e) {}
    Object.keys(browseCache).forEach((k) => delete browseCache[k]);
    renderServerChips();
    if (MODE === 'tfiles') refreshBrowse(true);
    appLog('warn', 'switched active server → ' + origin);
    toast(t('srvSwitched'), 'ok');
  } else {
    appLog('err', 'failover failed too: ' + origin + ' /health unreachable');
  }
}
setTimeout(ensureBridgeServer, 400);
/* ══ selection · bulk move/delete · drag between folders · search ══ */
const selFiles = new Set();
let lastBrowseData = null;
let searchMode = false;
let searchTimer = null;
let searchCtrl = null;
let moveModalOpen = false;
let moveModalPath = '';

function updateBulkBar() {
  const bar = $('bulkBar');
  if (!bar) return;
  const n = selFiles.size;
  bar.style.display = (n && MODE === 'tfiles' && !searchMode) ? 'flex' : 'none';
  if (n) $('bulkCount').textContent = t('bulkN', { n: n });
}

function moveUrl(name, dest) {
  return browseBase() + '/move?root=' + encodeURIComponent(browseRoot) +
    '&sub=' + encodeURIComponent(browseSub()) +
    '&path=' + encodeURIComponent(browseQueryPath()) +
    '&dest=' + encodeURIComponent(dest) +
    '&name=' + encodeURIComponent(name) +
    '&token=' + encodeURIComponent(TOKEN) + '&_ts=' + Date.now();
}
async function bridgeOp(url, errs, name) {
  try {
    const r = await fetch(url, { cache: 'no-store' });
    const j = await r.json();
    if (j && j.ok) return true;
    errs.push(name + ': ' + ((j && j.error) ? j.error : ('HTTP ' + r.status)));
  } catch (e) { errs.push(name + ': ' + t('browseErr')); }
  return false;
}
async function moveFiles(names, destRel) {
  if (!names || !names.length) return;
  const errs = [];
  let okCnt = 0;
  for (const n of names) { if (await bridgeOp(moveUrl(n, destRel), errs, n)) okCnt++; }
  selFiles.clear();
  if (okCnt) toast(t('movedN', { n: okCnt }), 'ok');
  if (errs.length) toast(errs.join(' · ').slice(0, 180), 'er');
  refreshBrowse(true);
}
async function deleteSelected() {
  const names = [...selFiles];
  if (!names.length) return;
  if (!confirm(t('delConfirm', { n: names.length }))) return;
  const errs = [];
  let okCnt = 0;
  for (const n of names) {
    const u = browseBase() + '/delete?root=' + encodeURIComponent(browseRoot) +
      '&sub=' + encodeURIComponent(browseSub()) +
      '&path=' + encodeURIComponent(browseQueryPath()) +
      '&name=' + encodeURIComponent(n) +
      '&token=' + encodeURIComponent(TOKEN) + '&_ts=' + Date.now();
    if (await bridgeOp(u, errs, n)) okCnt++;
  }
  selFiles.clear();
  if (okCnt) toast(t('delN', { n: okCnt }), 'ok');
  if (errs.length) toast(errs.join(' · ').slice(0, 180), 'er');
  refreshBrowse(true);
}
/* ── move modal: pick a destination folder, then "Move here" ── */
function openMoveModal() {
  if (!selFiles.size) return;
  moveModalPath = browseQueryPath();
  moveModalOpen = true;
  $('moveModal').style.display = 'flex';
  $('moveTitle').textContent = t('moveTitle', { n: selFiles.size });
  renderMoveModal();
}
function closeMoveModal() {
  moveModalOpen = false;
  $('moveModal').style.display = 'none';
}
function renderMoveCrumbs() {
  const box = $('moveCrumbs');
  const host = browseBase() ? hostOf(browseBase()) : 'PC';
  const rootLbl = browseRoot === 'teacher' ? t('tfilesFolderLabel') : t('sfilesFolderLabel');
  let disp = moveModalPath || '';
  if (browseRoot === 'teacher') { const p = disp.split('/'); p.shift(); disp = p.join('/'); }
  const segs = disp ? disp.split('/') : [];
  let html = '<button class="crumb' + (segs.length ? '' : ' cur') + '" data-cp="-1" type="button">' +
    escapeHtml(host + ' / ' + rootLbl) + '</button>';
  segs.forEach((s, i) => {
    html += '<button class="crumb' + (i === segs.length - 1 ? ' cur' : '') + '" data-cp="' + i + '" type="button">' +
      escapeHtml(s) + '</button>';
  });
  box.innerHTML = html;
  box.querySelectorAll('.crumb').forEach((b) => {
    b.addEventListener('click', () => {
      const i = parseInt(b.dataset.cp, 10);
      if (browseRoot === 'teacher') {
        const tn = sanitizePrinterName($('printerName').value);
        const parts = (moveModalPath || '').split('/');
        moveModalPath = i < 0 ? tn : [tn].concat(parts.slice(1, i + 2)).join('/');
      } else {
        moveModalPath = i < 0 ? '' : moveModalPath.split('/').slice(0, i + 1).join('/');
      }
      renderMoveModal();
    });
  });
}
async function renderMoveModal() {
  renderMoveCrumbs();
  const box = $('moveFolders');
  box.innerHTML = '<div class="empty">' + t('loadingFiles') + '</div>';
  try {
    const res = await fetch(browseBase() + '/list?root=' + encodeURIComponent(browseRoot) +
      '&sub=' + encodeURIComponent(browseSub()) +
      '&path=' + encodeURIComponent(moveModalPath) +
      '&token=' + encodeURIComponent(TOKEN) + '&_ts=' + Date.now() + '&bg=1', { cache: 'no-store' });
    const j = await res.json();
    if (!moveModalOpen) return;
    if (!j || !j.ok) throw new Error('list');
    box.innerHTML = '';
    const here = document.createElement('button');
    here.className = 'mm-here'; here.type = 'button';
    here.textContent = t('moveHereBtn');
    here.disabled = (moveModalPath === browseQueryPath());
    here.addEventListener('click', () => {
      const names = [...selFiles];
      closeMoveModal();
      moveFiles(names, moveModalPath);
    });
    box.appendChild(here);
    const dirs = (j.folders || []);
    if (!dirs.length) box.insertAdjacentHTML('beforeend', '<div class="empty">' + t('noSubFolders') + '</div>');
    dirs.forEach((d) => {
      const b = document.createElement('button');
      b.className = 'mm-folder'; b.type = 'button';
      b.innerHTML = ico('folder') + '<span>' + escapeHtml(d.name) + '</span>' +
        (d.count ? '<small>' + d.count + '</small>' : '');
      b.addEventListener('click', () => {
        moveModalPath = moveModalPath ? moveModalPath + '/' + d.name : d.name;
        renderMoveModal();
      });
      box.appendChild(b);
    });
  } catch (e) {
    box.innerHTML = '<div class="empty">' + t('browseErr') + '</div>';
  }
}
wire('bulkMove', 'click', openMoveModal);
wire('bulkDelete', 'click', deleteSelected);
wire('bulkClear', 'click', () => { selFiles.clear(); renderBrowse(lastBrowseData); });

/* ── multi-download: each selected file starts as a real download ──
   v1.5: routed through the bulletproof downloadFile() (blob → new tab →
   fallback). Staggered 450 ms so the browser doesn't swallow them. */
wire('bulkDownload', 'click', () => {
  const names = Array.from(selFiles);
  if (!names.length) return;
  if (names.length > 12) { toast(t('dlTooMany'), 'er'); return; }
  appLog('info', 'download: ' + names.length + ' file(s) from ' + (browseBase() || 'PC'));
  toast(t('dlStarting', { n: names.length }), 'ok');
  names.forEach((n, i) => setTimeout(() => {
    try { downloadFile(browseFileUrl(n), n); }
    catch (e) { appLog('err', 'download failed: ' + n + ' — ' + e.message); }
  }, i * 450));
  selFiles.clear();
  renderBrowse(lastBrowseData);
});

/* ── new folder inside the current browse folder ── */
async function browseMkdir(name) {
  const base = browseBase();
  if (!base) { toast(t('noServer'), 'er'); return false; }
  const url = base + '/mkdir?token=' + encodeURIComponent(TOKEN) +
    '&root=' + encodeURIComponent(browseRoot) +
    '&sub=' + encodeURIComponent(browseSub()) +
    '&path=' + encodeURIComponent(browseQueryPath()) +
    '&name=' + encodeURIComponent(name) + '&_ts=' + Date.now();
  const res = await fetch(url, { cache: 'no-store' });
  const txt = await res.text();
  let json = null;
  try { json = JSON.parse(txt); } catch (e) {}
  return !!(json && json.ok);
}
function nfOpen() { $('nfRow').style.display = 'flex'; $('nfName').focus(); }
function nfClose() { $('nfRow').style.display = 'none'; $('nfName').value = ''; }
wire('nfBtn', 'click', nfOpen);
wire('nfCancel', 'click', nfClose);
wire('nfOk', 'click', async () => {
  const nm = ($('nfName').value || '').trim();
  if (!nm) { appLog('warn', 'mkdir: empty folder name'); toast(t('nfAskName'), 'er'); return; }
  const ok = await browseMkdir(nm);
  if (ok) {
    appLog('info', 'new folder created: ' + browseQueryPath() + '/' + nm);
    toast(t('nfCreated'), 'ok');
    nfClose();
    refreshBrowse(true);
  } else {
    appLog('warn', 'mkdir rejected/failed for: ' + nm + ' (already exists or no permission)');
    toast(t('nfExists'), 'er');
  }
});
wire('nfName', 'keydown', (e) => { if (e.key === 'Enter') $('nfOk').click(); });

/* ── accordion: opening one section folds the others ("pro" behaviour) ── */
document.querySelectorAll('details.existing').forEach((d) => {
  d.addEventListener('toggle', () => {
    if (!d.open) return;
    document.querySelectorAll('details.existing').forEach((o) => {
      if (o !== d && o.open) o.open = false;
    });
  });
});
wire('moveCancel', 'click', closeMoveModal);
wire('moveModal', 'click', (e) => { if (e.target === $('moveModal')) closeMoveModal(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (pairOpen) { closePairModal(); return; }
    if (moveModalOpen) { closeMoveModal(); return; }
    if (selFiles.size) { selFiles.clear(); renderBrowse(lastBrowseData); }
  }
});
/* ── search: recursive name search under the current folder ── */
function renderSearchResults(results) {
  const host = $('browseList');
  if (!results.length) {
    host.innerHTML = '<div class="empty">' + t('noResults') + '</div>';
    renderCrumbs();
    return;
  }
  const qp = browseQueryPath();
  let html = '<div class="sr-head">' + escapeHtml(t('resultsN', { n: results.length })) + '</div>';
  results.forEach((f) => {
    const dirPart = f.rel.indexOf('/') >= 0 ? f.rel.slice(0, f.rel.lastIndexOf('/')) : '';
    const fullPath = dirPart ? (qp ? qp + '/' + dirPart : dirPart) : qp;
    const u = browseBase() + '/file?root=' + encodeURIComponent(browseRoot) +
      '&sub=' + encodeURIComponent(browseSub()) +
      '&path=' + encodeURIComponent(fullPath) +
      '&name=' + encodeURIComponent(f.name) + '&token=' + encodeURIComponent(TOKEN);
    const ext = getExt(f.name).toUpperCase() || 'BIN';
    html += '<a class="tree-file sr" href="' + escapeHtml(u) + '" download>' +
      '<span class="fext">' + escapeHtml(ext) + '</span>' +
      '<span class="fname">' + escapeHtml(f.name) + '</span>' +
      (dirPart ? '<span class="fdir">' + escapeHtml(dirPart) + '</span>' : '') +
      (f.modified ? '<span class="fdate">' + escapeHtml(f.modified) + '</span>' : '') +
      '<span class="fsize">' + fmtSize(f.size || 0) + '</span>' +
      '<span class="dlbtn"><svg class="ic"><use href="#i-download"/></svg></span></a>';
  });
  host.innerHTML = html;
  renderCrumbs();
}
function runSearch(q) {
  if (searchCtrl) { try { searchCtrl.abort(); } catch (e) {} }
  $('browseList').innerHTML = '<div class="empty">' + t('searching') + '</div>';
  searchCtrl = new AbortController();
  fetch(browseBase() + '/find?root=' + encodeURIComponent(browseRoot) +
    '&sub=' + encodeURIComponent(browseSub()) +
    '&path=' + encodeURIComponent(browseQueryPath()) +
    '&q=' + encodeURIComponent(q) + '&token=' + encodeURIComponent(TOKEN) + '&_ts=' + Date.now(),
    { cache: 'no-store', signal: searchCtrl.signal })
    .then((r) => r.json())
    .then((j) => { if (j && j.ok) { setBadge('browseBadge', 'live'); renderSearchResults(j.results || []); } })
    .catch(() => {});
}
{
  const inp = document.getElementById('browseSearch');
  const clr = document.getElementById('searchClear');
  if (inp) {
    inp.addEventListener('input', () => {
      const q = inp.value.trim();
      if (clr) clr.style.display = q ? 'inline-flex' : 'none';
      if (searchTimer) clearTimeout(searchTimer);
      if (q.length < 2) {
        if (searchMode) { searchMode = false; updateBulkBar(); refreshBrowse(false); }
        return;
      }
      searchTimer = setTimeout(() => { searchMode = true; updateBulkBar(); runSearch(q); }, 350);
    });
  }
  if (clr) clr.addEventListener('click', () => {
    inp.value = '';
    clr.style.display = 'none';
    if (searchMode) { searchMode = false; updateBulkBar(); refreshBrowse(true); }
    inp.focus();
  });
}
/* settings */
let settingsOpen = false;
let editServers = [];
function renderSettings() {
  const rows = $('srvRows');
  rows.innerHTML = '';
  if (!editServers.length) rows.innerHTML = '<div class="empty">' + t('noServer') + '</div>';
  editServers.forEach((s, i) => {
    const row = document.createElement('div');
    row.className = 'srv-row';
    row.innerHTML = '<input class="srv-nm" type="text" placeholder="PC name">' +
      '<input class="srv-url" type="text" placeholder="http://192.168.1.50:8080">' +
      '<button class="del" type="button" title="Remove">✕</button>' +
      '<input class="srv-tf" type="text" placeholder="teacherfiles">' +
      '<input class="srv-sf" type="text" placeholder="schoolfiles">';
    row.querySelector('.srv-nm').value = s.name;
    row.querySelector('.srv-url').value = s.url;
    row.querySelector('.srv-tf').value = s.teacherFolder || SRV_DEF_TF;
    row.querySelector('.srv-sf').value = s.schoolFolder || SRV_DEF_SF;
    row.querySelector('.del').addEventListener('click', () => { editServers.splice(i, 1); renderSettings(); });
    rows.appendChild(row);
  });
  $('setName').value = sanitizePrinterName($('printerName').value) || loadTeacher();
  $('setToken').value = TOKEN;
  $('setGas').value = GAS_URL;
}
function openSettings() {
  updateVerLine();
  try { notifRefreshLive(); } catch (eNL) {}
  const hnt = document.getElementById('rlsLocalHint');
  if (hnt) hnt.textContent = t('rlsLocalHint');
  if (settingsOpen) { closeSettings(); return; }
  settingsOpen = true;
  editServers = loadServers().slice(0, 8);
  $('mask').style.display = 'block';
  $('settingsView').classList.add('open');
  renderSettings();
  appLog('info', 'settings opened');
}
function closeSettings() {
  if (!settingsOpen) return;
  settingsOpen = false;
  $('mask').style.display = 'none';
  $('settingsView').classList.remove('open');
  applyMode();
  updateDestination();
}
/* ── v2.2.0 — the SETTINGS CATEGORY MODALS: every tile opens its own
 * small modal; closing it lands back on the hub. One delegated listener
 * handles every tile, every ✕ and every tap on the dimmed background. ── */
function setModOpen(id) {
  const m = $(id);
  if (!m) return;
  m.classList.add('open');
  const name = String(id).replace('setModal', '').toLowerCase();
  appLog('info', 'settings: ' + name + ' opened');
  if (id === 'setModalDiag') {
    renderDiagLog();
    swLogDrain().then(() => { try { renderDiagLog(); } catch (eR) {} });
  }
  if (id === 'setModalAdmin') {
    try { notifAdminTokenRestore(); } catch (eT) {}
    try { admOffLoad(); } catch (eO) {}
  }
}
function setModClose(id) {
  const m = $(id);
  if (m) m.classList.remove('open');
}
document.addEventListener('click', (evMod) => {
  if (!evMod.target || !evMod.target.closest) return;
  const tile = evMod.target.closest('[data-setmod]');
  if (tile) { setModOpen(tile.getAttribute('data-setmod')); return; }
  const back = evMod.target.closest('[data-setmodclose]');
  if (back) { setModClose(back.getAttribute('data-setmodclose')); return; }
  const ov = evMod.target.closest('.set-mod');
  if (ov && evMod.target === ov) setModClose(ov.id);
});
wire('settingsBtn', 'click', openSettings);
wire('mask', 'click', closeSettings);
wire('setCancel', 'click', closeSettings);
/* v1.5.1: the X button pinned at the top of the settings sheet */
try { $('setCloseTop').addEventListener('click', closeSettings); } catch (eS0) {}
wire('srvAdd', 'click', () => {
  if (editServers.length >= 8) return;
  editServers.push({
    name: 'PC ' + (editServers.length + 1),
    url: 'http://192.168.1.' + (50 + editServers.length) + ':8080',
    teacherFolder: SRV_DEF_TF,
    schoolFolder: SRV_DEF_SF
  });
  renderSettings();
});
wire('setSave', 'click', () => {
  const srvs = [];
  document.querySelectorAll('#srvRows .srv-row').forEach((row) => {
    const name = row.querySelector('.srv-nm').value.trim().slice(0, 30) || 'PC';
    let url = row.querySelector('.srv-url').value.trim().replace(/\/+$/, '');
    if (url && !/^https?:\/\//i.test(url)) url = 'http://' + url;
    if (!url || url === 'http://') return;
    const cleanFold = (v, d) => String(v || '').replace(/[\\/:*?"<>|]/g, '').trim() || d;
    srvs.push({
      name: name, url: url,
      teacherFolder: cleanFold(row.querySelector('.srv-tf').value, SRV_DEF_TF),
      schoolFolder: cleanFold(row.querySelector('.srv-sf').value, SRV_DEF_SF)
    });
  });
  SERVERS = srvs.length ? srvs : defaultServers();
  saveServers(SERVERS);
  /* keep the PC the user actually selected — the old code always reset to the
     first row, which silently switched uploads to a different PC */
  ACTIVE_SERVER = SERVERS.some((s) => s.url === ACTIVE_SERVER)
    ? ACTIVE_SERVER : SERVERS[0].url;
  try { localStorage.setItem(LS_ACTSRV, ACTIVE_SERVER); } catch (e) {}
  TOKEN = $('setToken').value.trim() || DEFAULT_TOKEN;
  saveToken(TOKEN);
  const tn = sanitizePrinterName($('setName').value);
  saveTeacher(tn);
  $('printerName').value = tn;
  updateNameUI();
  notifSyncIdentity();
  const gu = $('setGas').value.trim();
  if (/^https:\/\/script\.google\.com\//.test(gu) || gu === GAS_URL_DEFAULT) {
    GAS_URL = gu || GAS_URL_DEFAULT;
    saveGasUrl(GAS_URL === GAS_URL_DEFAULT ? '' : GAS_URL);
  }
  const nu = $('notifUrl').value.trim().replace(/\/+$/, '');
  if (/^https:\/\/script\.google\.com\//.test(nu)) {
    try { localStorage.setItem(LS_NOTIF_GAS, nu); } catch (e) {}
  }
  Object.keys(browseCache).forEach((k) => delete browseCache[k]);
  printFilesCache = {};
  closeSettings();
  renderServerChips();
  refreshLanBanner();
  updateDestination();
  toast(t('setSaved'), 'ok');
});


/* ───────── notifications — OneSignal web push (v1.1) ─────────
 * Teachers opt in once in Settings. The phone registers with OneSignal as
 * external_id = teacher name + tags {role:teacher, name, grade, class}, so
 * the notifications Apps Script can target "everyone" (role tag), specific
 * teachers (aliases), a GRADE or a CLASS (tags set server-side on
 * registration) or an OneSignal Segment — no lists are kept on the phone.
 * Scheduled sends are stored AT OneSignal (send_after) and fired by
 * OneSignal's own servers, so nothing has to stay online for them to go
 * out — no internet at school, no PC, nothing. */
const ONESIGNAL_APP_ID = '0e11e5a5-8047-4d56-932d-87155d07e0dd';
const LS_NOTIF_GAS   = 'rls_pwa_notify_gas_v1';
const LS_NOTIF_ADMIN = 'rls_pwa_notify_admin_v1';
const LS_NOTIF_ON    = 'rls_pwa_notify_on_v1';
const LS_NOTIF_REG   = 'rls_pwa_notify_reg_v1';   /* last silent-register time */
const LS_NOTIF_DIS   = 'rls_pwa_notify_dis_v1';  /* teacher explicitly turned it off */
const LS_NOTIF_OSID  = 'rls_pwa_notify_osid_v1'; /* v1.2.1: last OneSignal user id registered */
const LS_NOTIF_LOGIN = 'rls_pwa_notify_login_v1';/* v1.2.1: last external_id used for OneSignal.login */
const LS_TEACHER_ID   = 'rls_pwa_teacher_id_v1';  /* v1.2/1.3: teacher code (كود المعلم) — the real identity */
const LS_TEACHER_NAME = 'rls_pwa_teacher_name_v1';/* v1.3: real name the server returned for that code */
const LS_TEACHER_VER  = 'rls_pwa_teacher_ver_v1'; /* v1.3: '1' once the code passed server verification */
let notifMode   = 'all';     /* 'all' | 'names' | 'grades' | 'classes' | 'segments' */
let notifValues = [];        /* selected chips for the current mode */
let notifAdminOpen = false;
let notifOsSdk = null;       /* in-flight OneSignal SDK load */
let notifOsInitErr = '';     /* v2.2.2: last OneSignal init failure, shown by Diagnose */
let notifGroups = null;      /* {grades:[], classes:[], total, items} from registry */
let notifSegs = null;        /* [{id,name}] from OneSignal segments */

function notifSecure() {
  return location.protocol === 'https:' ||
         location.hostname === 'localhost' || location.hostname === '127.0.0.1';
}
function notifGasUrl() {
  let u = '';
  try { u = (localStorage.getItem(LS_NOTIF_GAS) || '').trim(); } catch (e) {}
  if (!/^https:\/\/script\.google\.com\//.test(u)) u = PORTAL_URL_DEFAULT.split('?')[0];
  return u.replace(/\/+$/, '');
}
/* ══ v2.2.0 — EVERY server call is logged (action, duration, ok/error) —
 * this is the record that makes future bugs diagnosable in one read. */
function notifyLogParams(params) {
  const act = String(params || '').split('&').filter(Boolean)[0] || '?';
  return act.slice(0, 40);
}
async function notifyGet(params) {
  const t0 = Date.now();
  const act = notifyLogParams(params);
  try {
    const res = await fetch(notifGasUrl() + '?view=notify&noCache=' + Date.now() + '&' + params);
    const j = await res.json();
    appLog('info', 'server GET ' + act + ' → ok · ' + (Date.now() - t0) + 'ms');
    return j;
  } catch (e) {
    appLog('err', 'server GET ' + act + ' FAILED after ' + (Date.now() - t0) + 'ms: ' + ((e && e.message) || e));
    throw e;
  }
}
async function notifyPost(body) {
  const t0 = Date.now();
  const act = (body && body.action) ? String(body.action).slice(0, 40) : 'post';
  /* text/plain → simple request → no CORS preflight (same trick as the Drive bridge) */
  try {
    const res = await fetch(notifGasUrl() + '?view=notify', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    });
    const j = await res.json();
    appLog('info', 'server POST ' + act + ' → ' + (j && j.ok ? 'ok' : (j && j.error ? 'error: ' + String(j.error).slice(0, 80) : 'answered')) + ' · ' + (Date.now() - t0) + 'ms');
    return j;
  } catch (e) {
    appLog('err', 'server POST ' + act + ' FAILED after ' + (Date.now() - t0) + 'ms: ' + ((e && e.message) || e));
    throw e;
  }
}
function loadOneSignal() {
  if (window.OneSignal && window.OneSignal.User) return Promise.resolve(window.OneSignal);
  if (notifOsSdk) return notifOsSdk;
  notifOsSdk = new Promise((resolve, reject) => {
    window.OneSignalDeferred = window.OneSignalDeferred || [];
    const s = document.createElement('script');
    s.src = 'https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js';
    s.async = true;
    s.onload = () => {
      window.OneSignalDeferred.push(async (OneSignal) => {
        try {
          await OneSignal.init({
            appId: ONESIGNAL_APP_ID,
            serviceWorkerPath: 'sw.js',     /* our PWA worker already imports OneSignalSDK.sw.js */
            serviceWorkerParam: { scope: '/' }
          });
          notifOsInitErr = '';              /* v2.2.2: healthy init */
          resolve(OneSignal);
        }
        catch (err) {
          /* v2.2.2: remember WHY init failed — the OneSignal dashboard
           * locks the SDK to one Site URL, so a phone opening the app
           * from any other origin gets “Can only be used on: …” and, in
           * the old build, every later step silently did nothing. */
          notifOsInitErr = String((err && err.message) || err || 'init failed').slice(0, 200);
          notifOsSdk = null; reject(err);
        }
      });
    };
    s.onerror = () => { notifOsInitErr = 'SDK load failed (offline or CDN blocked)'; notifOsSdk = null; reject(new Error('SDK load failed')); };
    document.head.appendChild(s);
  });
  return notifOsSdk;
}
/* keep the OneSignal identity in sync with the PORTAL LOGIN ID.
 * v1.2: the identity is the ID the teacher logs into the portal with —
 * NOT the name. The name is only a display tag. The ID must have no
 * spaces (OneSignal rejects alias values with spaces), so it is
 * slugified exactly like the backend does (notifySlug_). */
function notifSlug(s) {
  s = String(s || '').toLowerCase().trim();
  s = s.replace(/[^a-z0-9_-]+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '');
  return (s || 'teacher').slice(0, 64);
}
/* the teacher code saved on this phone (same code as the portal login) */
function notifTeacherId() {
  try { return String(localStorage.getItem(LS_TEACHER_ID) || '').trim(); } catch (e) { return ''; }
}
/* ── v1.8.0 — TEACHER PHONE NUMBER ────────────────────────────────────
 * Asked ONCE, together with the teacher code. The school keeps it (the
 * TeacherPhones sheet on the server, written by the WeekSchedule backend)
 * so it can CALL teachers about their classes — and every class reminder
 * on this phone shows it with a Call / Copy action. Never blocks:
 * saving is local first, the server copy is best-effort with an
 * automatic retry on the next open when offline. ── */
const LS_TEACHER_PHONE      = 'rls_pwa_phone_v1';
const LS_TEACHER_PHONE_DIRTY = 'rls_pwa_phone_dirty_v1';
function phoneValid(p) {
  const s = String(p || '').replace(/[\s\-().]/g, '').trim();
  return /^\+?\d{7,15}$/.test(s);
}
function phoneGet() {
  try { return String(localStorage.getItem(LS_TEACHER_PHONE) || '').trim(); } catch (e) { return ''; }
}
function phoneSet(p) {
  try { localStorage.setItem(LS_TEACHER_PHONE, String(p || '').trim()); } catch (e) {}
}
function phoneClearIfTeacher(changedId) {
  /* the code changed to another teacher → the old phone belongs to the old code */
  try { if (changedId !== undefined) localStorage.removeItem(LS_TEACHER_PHONE_DIRTY); } catch (e) {}
}
/* v2.3.0 — THE LEADING ZERO IS FIXED ON THE PHONE TOO.
 * An Egyptian mobile is 11 digits and ALWAYS starts with 01 — but any
 * step that treats it as a NUMBER eats the first 0 (Sheets maths, an
 * old form, a copy-paste through a chat). One normaliser everywhere:
 *   1XXXXXXXXX (10 digits, lost 0)      → 01XXXXXXXXX
 *   +20 1XXXXXXXXX / 201XXXXXXXXX       → 01XXXXXXXXX (local form)
 * everything else (+ other countries)  → kept exactly as typed. */
function phoneNormalize(p) {
  let s = String(p || '').replace(/[\s\-().]/g, '').trim();
  if (/^\+20(1\d{9})$/.test(s)) s = '0' + s.slice(3);
  else if (/^201\d{9}$/.test(s)) s = '0' + s.slice(2);
  else if (/^1\d{9}$/.test(s)) s = '0' + s;
  return s;
}
function phoneSyncServer(reason) {
  /* fire-and-forget; a dirty flag retries on every open until the server has it.
   * v2.3.0: the number is NORMALISED before it leaves the phone, and the
   * healed copy is stored back locally so both sides always agree. */
  try {
    const id = notifTeacherId();
    let ph = phoneNormalize(phoneGet());
    if (ph !== phoneGet()) phoneSet(ph);
    if (!id || !phoneValid(ph)) return;
    const url = notifGasUrl() + '?view=notify&noCache=' + Date.now() +
                '&action=saveteacherphone&id=' + encodeURIComponent(id) + '&phone=' + encodeURIComponent(ph);
    fetch(url, { cache: 'no-store' }).then((r) => {
      if (r && r.ok) { try { localStorage.setItem(LS_TEACHER_PHONE_DIRTY, ''); } catch (e) {}
                       try { appLog('info', 'phone saved on server (' + (reason || 'save') + ')'); } catch (e2) {} }
      else { try { localStorage.setItem(LS_TEACHER_PHONE_DIRTY, '1'); } catch (e) {} }
    }).catch(() => { try { localStorage.setItem(LS_TEACHER_PHONE_DIRTY, '1'); } catch (e) {} });
  } catch (e) {}
}
function phoneRetryIfDirty() {
  let dirty = false;
  try { dirty = localStorage.getItem(LS_TEACHER_PHONE_DIRTY) === '1'; } catch (e) {}
  if (dirty) phoneSyncServer('retry');
}
/* v2.2.2 — PHONE LEADING-ZERO HEAL (runs once after this update).
 * The server used to write the phone into a Google Sheets NUMBER cell,
 * so "01126256222" lost its first 0 THERE (Sheets maths). The number on
 * THIS phone was always correct (text storage), so one silent re-save
 * makes the server copy match again — every teacher heals on their next
 * open, nobody retypes anything. Pairs with the v1.7.2 backend fix that
 * stores the column as text from now on. */
function phoneHealSheetCopy() {
  try {
    /* v2.3.0: the heal key is bumped so this ALSO repairs numbers that
     * were SAVED on the phone without their leading 0 — the phone copy
     * is normalised and re-sent to the server once. */
    const HEAL_KEY = 'rls_phone_heal_v230';
    if (localStorage.getItem(HEAL_KEY) === '1') return;
    localStorage.setItem(HEAL_KEY, '1');
    const ph0 = phoneGet();
    const ph = phoneNormalize(ph0);
    if (ph && ph !== ph0) { phoneSet(ph); phoneTagOneSignal(); }
    if (ph && phoneValid(ph)) {
      appLog('info', 'phone: one-time heal — re-saving ' + ph + ' so the leading 0 survives on the server');
      phoneSyncServer('leading-zero heal');
    }
  } catch (e) {}
}
function phoneTagOneSignal() {
  try { const ph = phoneGet(); if (ph && window.OneSignal && window.OneSignal.User) window.OneSignal.User.addTag('phone', ph); } catch (e) {}
}
/* v1.3: the REAL name the server returned for that code (Teacher sheet) */
function notifVerifiedName() {
  try { return normPersonName(sanitizePrinterName(String(localStorage.getItem(LS_TEACHER_NAME) || ''))); } catch (e) { return ''; }
}
/* identity used for notifications: teacher code first, name fallback */
function notifIdentity() {
  return notifTeacherId() || notifCurrentName();
}
/* v1.3: save a verified code + its real name and re-link everything at once */
function notifSaveCode(code, name, verified) {
  const c = String(code || '').trim();
  /* v1.8.0: the phone belongs to ONE teacher — a different code clears it,
   * so the school never gets a number attached to the wrong teacher */
  try {
    const prev = localStorage.getItem(LS_TEACHER_ID);
    if (prev && prev !== c) {
      localStorage.removeItem(LS_TEACHER_PHONE);
      localStorage.removeItem(LS_TEACHER_PHONE_DIRTY);
    }
  } catch (ePh) {}
  try { localStorage.setItem(LS_TEACHER_ID, c); } catch (e) {}
  try { localStorage.setItem(LS_TEACHER_NAME, String(name || '')); } catch (e2) {}
  try { localStorage.setItem(LS_TEACHER_VER, verified ? '1' : ''); } catch (e3) {}
  try { ttCacheClearIfTeacher(c); } catch (e3b) {}   /* v1.5: drop the old teacher's saved timetable */
  try { notifSyncIdentity(); } catch (e4) {}
  try { notifRegister(); } catch (e5) {}        /* immediate, unthrottled */
  try { notifHeartbeat(); } catch (e5b) {}      /* v1.4: kick the week engine */
  try { notifMyClassesLoad(true); } catch (e6) {}
  try { if ($('notifTeacherId')) $('notifTeacherId').value = c; } catch (e7) {}
}
/* v1.3: remove the saved code (used when the field is cleared) */
function notifClearCode() {
  try { localStorage.removeItem(LS_TEACHER_ID); } catch (e) {}
  try { localStorage.removeItem(LS_TEACHER_NAME); } catch (e2) {}
  try { localStorage.removeItem(LS_TEACHER_VER); } catch (e3) {}
  try { localStorage.removeItem(LS_NOTIF_LOGIN); } catch (e4) {}
  try { ttCacheClearIfTeacher(''); } catch (e5) {}   /* v1.5: code cleared → no saved timetable for "nobody" */
}
/* v1.3: ask the server if this teacher code exists in the Teacher sheet.
 * ok:true + verified:true + id + name  → valid code, real name attached
 * ok:false + oldBackend:true           → Notifications.gs not updated yet
 * ok:false + offline:true              → no internet right now            */
async function notifVerifyCode(code) {
  const c = String(code || '').trim();
  if (!c) return { ok: false, error: 'empty' };
  try {
    const r = await notifyGet('action=verifyteacher&code=' + encodeURIComponent(c));
    if (r && r.ok && r.verified) return r;
    const err = (r && r.error) || 'not verified';
    return { ok: false, error: err,
             oldBackend: String(err).indexOf('Unknown action') !== -1 };
  } catch (e) {
    return { ok: false, offline: true, error: (e && e.message) || 'network error' };
  }
}
/* v1.3: the small status line under the teacher-code field in Settings */
function notifIdStatShow(kind, msg) {
  const el = $('notifIdStat');
  if (!el) return;
  const id = notifTeacherId();
  if (!id) { el.style.display = 'none'; return; }
  let ver = false;
  try { ver = localStorage.getItem(LS_TEACHER_VER) === '1'; } catch (e) {}
  const nm = notifVerifiedName();
  if (msg) {
    el.textContent = msg;
    el.style.color = kind === 'ok' ? 'var(--gn)' : kind === 'er' ? 'var(--rd)' : 'var(--t1)';
  } else if (ver && nm) {
    el.textContent = t('tcStatOk', { n: nm });
    el.style.color = 'var(--gn)';
  } else {
    el.textContent = t('tcStatUnver');
    el.style.color = 'var(--t1)';
  }
  el.style.display = 'block';
}
/* ── v1.3: the ONE-TIME teacher-code dialog (كود المعلم).
 * Shown when a phone without a saved code opens the portal or enables
 * notifications. The code is checked against the Teacher sheet on the
 * server; the real name comes back and is saved — the app never asks
 * for (or trusts) a typed name again.
 * v1.4.3 — the dialog now follows the app theme (dlg-ov / dlg-card in
 * index.html). The old one was a hardcoded WHITE card: in the dark
 * theme the page's input style painted the code input near-BLACK —
 * a black input box on a white card. Now it looks like every other
 * card in both themes. ── */
function teacherCodeDialog(after) {
  if ($('tcOv')) return;
  const ov = document.createElement('div');
  ov.id = 'tcOv';
  ov.className = 'dlg-ov';
  const card = document.createElement('div');
  card.className = 'dlg-card';
  card.innerHTML =
    '<div class="dlg-title"><svg class="ic"><use href="#i-key"/></svg>' + escapeHtml(t('tcTitle')) + '</div>' +
    '<div class="dlg-note">' + escapeHtml(t('tcNote')) + '</div>' +
    '<input id="tcInput" type="text" autocomplete="off" spellcheck="false" dir="ltr" placeholder="' + escapeHtml(t('tcPh')) + '">' +
    /* v1.8.0: the phone number is asked HERE, with the code — the school
       keeps it to call the teacher; saving is optional but recommended */
    '<label class="dlg-note" for="tcPhone" style="margin-top:10px;display:flex;align-items:center;gap:6px"><svg class="ic"><use href="#i-call"/></svg>' + escapeHtml(t('phLbl')) + '</label>' +
    '<input id="tcPhone" type="tel" inputmode="tel" autocomplete="tel" spellcheck="false" dir="ltr" placeholder="' + escapeHtml(t('phPh')) + '" value="' + escapeHtml(phoneGet()) + '">' +
    '<div class="dlg-note" style="margin-top:4px">' + escapeHtml(t('phNote')) + '</div>' +
    '<div id="tcStat" class="dlg-stat"></div>' +
    '<div class="dlg-actions">' +
    '<button id="tcSave" class="btn2 primary" type="button" style="flex:1">' + escapeHtml(t('tcSave')) + '</button>' +
    '<button id="tcCancel" class="btn2" type="button">' + escapeHtml(t('tcCancel')) + '</button>' +
    '</div>';
  ov.appendChild(card);
  document.body.appendChild(ov);
  const inp = $('tcInput'), phIn = $('tcPhone'), stat = $('tcStat'), save = $('tcSave');
  const close = () => { try { ov.remove(); } catch (e) {} };
  const showStat = (txt, kind) => {
    stat.style.display = 'block';
    stat.style.color = kind === 'ok' ? 'var(--gn)' : kind === 'er' ? 'var(--rd)' : 'var(--t1)';
    stat.textContent = txt;
  };
  const grabPhone = () => {
    const p = String(phIn.value || '').trim();
    if (!p) return '';                                  /* empty = skip */
    if (!phoneValid(p)) return null;                    /* filled but bad */
    /* v2.3.0: normalised — a 10-digit Egyptian mobile gets its 0 back */
    return phoneNormalize(p);
  };
  const done = async () => {
    const v = String(inp.value || '').trim();
    if (!v) { showStat(t('tcEmpty'), 'er'); return; }
    const ph = grabPhone();
    if (ph === null) { showStat(t('phBad'), 'er'); try { phIn.focus(); } catch (eP) {} return; }
    save.disabled = true; inp.disabled = true; phIn.disabled = true;
    showStat(t('tcChecking'), '');
    const r = await notifVerifyCode(v);
    inp.disabled = false; phIn.disabled = false; save.disabled = false;
    if (r && r.ok && r.verified) {
      /* v2.13 — SEE YOUR NAME BEFORE ANYTHING SAVES: the school sheet's
       * official name shows big, and NOTHING is written until the teacher
       * presses «نعم، هذا أنا». A wrong code can never overwrite another
       * teacher's identity — «ليس أنا» saves nothing at all. */
      const vName = String(r.name || '').trim();
      stat.innerHTML =
        '<div class="tc-name"><svg class="ic"><use href="#i-user"/></svg> <b>' + escapeHtml(vName || v) + '</b></div>' +
        '<div class="dlg-note" style="margin-top:4px;font-weight:700">' + escapeHtml(t('tcConfirm')) + '</div>' +
        '<div class="dlg-actions" style="margin-top:8px">' +
          '<button id="tcYes" class="btn2 primary" type="button" style="flex:1">' + escapeHtml(t('tcYes')) + '</button>' +
          '<button id="tcNo" class="btn2" type="button" style="flex:1">' + escapeHtml(t('tcNo')) + '</button>' +
        '</div>';
      stat.style.display = 'block';
      save.style.display = 'none';
      const finish = () => {
        notifSaveCode(r.id || v, vName, true);
        if (ph) {                                   /* local first — never blocks */
          phoneSet(ph);
          phoneSyncServer('code dialog');
          phoneTagOneSignal();
        }
        try { notifIdStatShow('ok'); } catch (e2) {}
        showStat(t('tcOk', { n: vName || v }) + (ph ? ' · ' + t('phSaved') : ''), 'ok');
        try { specialRefresh(); } catch (eSp) {}      /* v1.9.0: is this code a SPECIAL teacher? */
        setTimeout(() => { close(); if (typeof after === 'function') after(); }, 650);
      };
      $('tcYes').addEventListener('click', finish);
      $('tcNo').addEventListener('click', () => {
        showStat(t('tcNotMe'), 'er');
        save.style.display = '';
        inp.disabled = false; phIn.disabled = false; save.disabled = false;
        try { inp.focus(); } catch (eF2) {}
      });
      return;
    }
    if (r && r.offline) {
      /* no internet: keep the code (unverified) — it will be checked on
         the next open by notifVerifySaved() */
      notifSaveCode(v, '', false);
      if (ph) { phoneSet(ph); try { localStorage.setItem(LS_TEACHER_PHONE_DIRTY, '1'); } catch (eD) {} }
      showStat(t('tcOffline'), '');
      setTimeout(() => { close(); if (typeof after === 'function') after(); }, 1200);
      return;
    }
    showStat(r && r.oldBackend ? t('tcOldBackend') : t('tcBad'), 'er');
  };
  save.addEventListener('click', done);
  inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); try { phIn.focus(); } catch (eF) {} } });
  phIn.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); done(); } });
  $('tcCancel').addEventListener('click', close);
  ov.addEventListener('click', (e2) => { if (e2.target === ov) close(); });
  setTimeout(() => { try { inp.focus(); } catch (e) {} }, 150);
}
/* v1.3: quiet check for phones that saved a code while offline (or that
 * upgraded from v1.2 with an unverified ID): once the server confirms it,
 * the real name is stored and every row/tag/link refreshes itself. */
async function notifVerifySaved() {
  try {
    const id = notifTeacherId();
    if (!id) return;
    let ver = false;
    try { ver = localStorage.getItem(LS_TEACHER_VER) === '1'; } catch (e0) {}
    if (ver) return;
    const r = await notifVerifyCode(id);
    if (r && r.ok && r.verified) {
      notifSaveCode(r.id || id, r.name || '', true);
      appLog('info', 'notify: teacher code verified (' + (r.name || id) + ')');
      try { notifHeartbeat(); } catch (e1b) {}
      try { specialRefresh(); } catch (eSpV) {}    /* v1.9.0: refresh special classes too */
    }
  } catch (e) { /* quiet — never disturb app open */ }
}
/* ── v1.4: THE HEARTBEAT — every app open pings the week engine.
 * Fire-and-forget: the first login of a week (or the first login after
 * any timetable change) makes the backend schedule that week for ALL
 * subscribed teachers; when everything is already set the backend just
 * tops-up THIS teacher. Costs the app nothing — never awaited. ── */
async function notifHeartbeat() {
  const id = notifTeacherId();
  if (!id || !notifSecure()) return;
  try { notifyGet('action=heartbeat&id=' + encodeURIComponent(id)).catch(() => {}); } catch (e) {}
}
async function notifSyncIdentity() {
  try {
    if (!window.OneSignal || !window.OneSignal.User) return;
    const id = notifTeacherId();
    const nm = normPersonName(sanitizePrinterName($('printerName').value || ''));
    /* v1.2.1: the external_id is ONLY the portal login ID — the name is
     * never an identity any more (it stays a display tag). If no ID is
     * saved yet we leave the alias alone: the backend binds external_id
     * = slug(ID) server-side from the sheet / portal login, and every
     * reminder ALSO matches by the server-set tags (tid / name) as a
     * fallback, so old phones keep working while the ID is missing. */
    if (id && window.OneSignal.login) {
      const cur = notifSlug(id);
      let prev = '';
      try { prev = localStorage.getItem(LS_NOTIF_LOGIN) || ''; } catch (e0) {}
      if (prev !== cur) {
        await window.OneSignal.login(cur);
        try { localStorage.setItem(LS_NOTIF_LOGIN, cur); } catch (e1) {}
      }
    }
    window.OneSignal.User.addTag('role', 'teacher');
    if (id) window.OneSignal.User.addTag('tid', id);
    if (nm) window.OneSignal.User.addTag('name', nm);
  } catch (e) { /* best effort */ }
}

/* ── registration: writes the teacher into the NotifyUsers sheet on the
 *    Apps Script side (name / role / grade / class / OneSignal ID / last
 *    seen). Called when notifications are enabled and silently on every
 *    app open — the admin can then group-send by grade or class. ── */
function notifCurrentName() {
  /* v1.3: the server-verified name (from the Teacher sheet) wins — it is
   * stored when the teacher code is checked, so the notification name is
   * never something a phone made up. The printer-name field is only the
   * fallback. */
  const v = notifVerifiedName();
  if (v) return v;
  return normPersonName(sanitizePrinterName($('printerName').value || ''));
}
async function notifRegister() {
  let osid = '';
  try { if (window.OneSignal && window.OneSignal.User) osid = String(window.OneSignal.User.onesignalId || ''); } catch (e0) {}
  if (!osid && window.OneSignal && window.OneSignal.User) {
    /* the user id appears right after init — give it a moment so the
       NotifyUsers sheet never keeps an empty OneSignalID column */
    for (let i = 0; i < 10 && !osid; i++) {
      await new Promise((r) => setTimeout(r, 500));
      try { osid = String(window.OneSignal.User.onesignalId || ''); } catch (e1) {}
    }
  }
  const r = await notifyPost({
    action: 'register',
    id: notifTeacherId(),
    name: notifCurrentName(),
    role: 'teacher',
    oneSignalId: osid
  });
  try { if (r && r.ok && osid) localStorage.setItem(LS_NOTIF_OSID, osid); } catch (e2) {}
  return r;
}
async function notifRegisterSilent() {
  /* fire-and-forget; at most once per 30 minutes per phone — EXCEPT when
   * the OneSignal user id changed (subscription repaired / rotated): then
   * the sheet row is refreshed immediately so the backend always sends to
   * the right OneSignal object. */
  try {
    let on = false;
    try { on = localStorage.getItem(LS_NOTIF_ON) === '1'; } catch (e0) {}
    let liveOptedIn = false;
    try { liveOptedIn = !!(window.OneSignal && window.OneSignal.User && window.OneSignal.User.pushSubscription && window.OneSignal.User.pushSubscription.optedIn); } catch (e1) {}
    if (!on && !liveOptedIn) return;
    const ident = notifIdentity();
    if (!ident) return;
    let osid = '';
    try { osid = String((window.OneSignal && window.OneSignal.User && window.OneSignal.User.onesignalId) || ''); } catch (e2) {}
    let lastOsid = '';
    try { lastOsid = localStorage.getItem(LS_NOTIF_OSID) || ''; } catch (e3) {}
    const changed = !!osid && osid !== lastOsid;
    let last = 0;
    try { last = Number(localStorage.getItem(LS_NOTIF_REG) || 0); } catch (e4) {}
    if (!changed && Date.now() - last < 30 * 60 * 1000) return;
    try { localStorage.setItem(LS_NOTIF_REG, String(Date.now())); } catch (e5) {}
    const r = await notifRegister();
    if (r && r.ok) appLog('info', 'notify: registered on sheet (' + (r.registered || 'ok') + ')' + (changed ? ' — OneSignal id updated' : ''));
  } catch (e) { /* never disturb the user for this */ }
}
/* v1.5 — notification STATUS CARD: one colored state (green ON / amber
 * repair / red blocked / grey off) with a short title and a clear hint,
 * instead of the old single line of text. */
/* v1.6.0 — THE TRUTH about notifications.
 * The old status trusted one localStorage flag. If that flag said "0" while
 * the browser really was subscribed (cleared flag, interrupted enable, an
 * old install) Settings showed "OFF" forever. Now the state is READ from the
 * browser itself: permission + the real push subscription + OneSignal. */
let notifLive = { checked: false, active: false, perm: 'unsupported', browserSub: false, osOpted: false, disabledByUser: false };
async function notifRealState() {
  const s = { checked: true, secure: notifSecure(), perm: 'unsupported', sw: false, browserSub: false, endpoint: '',
              osLoaded: false, osOpted: false, osSubId: '', osId: '', disabledByUser: false, active: false };
  try { s.perm = window.Notification ? Notification.permission : 'unsupported'; } catch (e) {}
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    s.sw = !!reg;
    if (reg && reg.pushManager) {
      const sub = await reg.pushManager.getSubscription();
      if (sub) { s.browserSub = true; try { s.endpoint = new URL(sub.endpoint).host; } catch (e1) {} }
    }
  } catch (e2) {}
  try {
    const OS = window.OneSignal;
    if (OS && OS.User) {
      s.osLoaded = true;
      const ps = OS.User.pushSubscription;
      s.osOpted = !!(ps && ps.optedIn);
      s.osSubId = (ps && ps.id) || '';
      s.osId = String(OS.User.onesignalId || '');
    }
  } catch (e3) {}
  try { s.disabledByUser = localStorage.getItem(LS_NOTIF_DIS) === '1'; } catch (e4) {}
  s.active = s.perm === 'granted' && (s.browserSub || s.osOpted) && !s.disabledByUser;
  return s;
}
function notifIsOn() {
  let perm = 'unsupported', flag = false, dis = false;
  try { perm = window.Notification ? Notification.permission : 'unsupported'; } catch (e) {}
  try { flag = localStorage.getItem(LS_NOTIF_ON) === '1'; } catch (e1) {}
  try { dis = localStorage.getItem(LS_NOTIF_DIS) === '1'; } catch (e2) {}
  if (perm !== 'granted' || dis) return false;
  return flag || !!notifLive.active;
}
async function notifRefreshLive() {
  try {
    const wasOn = notifIsOn();
    notifLive = await notifRealState();
    if (notifLive.active) {
      try {
        if (localStorage.getItem(LS_NOTIF_ON) !== '1') {
          localStorage.setItem(LS_NOTIF_ON, '1');
          appLog('info', 'notify: an active push subscription was found — app switch corrected to ON');
        }
      } catch (e) {}
    }
    renderNotifStatus();
    if (!wasOn && notifIsOn()) { try { ttScheduleLocalReminders(); } catch (e2) {} }
  } catch (e) {}
}
function renderNotifStatus() {
  let perm = 'unsupported', flag = false;
  try { perm = window.Notification ? Notification.permission : 'unsupported'; } catch (e) {}
  try { flag = localStorage.getItem(LS_NOTIF_ON) === '1'; } catch (e1) {}
  const on = notifIsOn();
  /* "stale" = we believed it was on, but the browser really has no subscription */
  const stale = flag && perm === 'granted' && notifLive.checked && !notifLive.active &&
                !notifLive.disabledByUser && !notifLive.browserSub && !notifLive.osOpted;
  let key = 'notifStatusOff';
  if (!notifSecure()) key = 'notifStatusHttp';
  else if (perm === 'denied') key = 'notifStatusBlocked';
  else if (stale) key = 'notifStatusStale';
  else if (on) key = 'notifStatusOn';
  const map = {
    notifStatusOn:      { cls: 'ok',   state: 'notifStateOn' },
    notifStatusStale:   { cls: 'warn', state: 'notifStateStale' },
    notifStatusBlocked: { cls: 'err',  state: 'notifStateBlocked' },
    notifStatusHttp:    { cls: 'warn', state: 'notifStateHttp' },
    notifStatusOff:     { cls: 'idle', state: 'notifStateOff' }
  };
  const st = map[key];
  /* v1.6.0: the status card is shown ONLY when something needs attention —
   * when everything works there is nothing to look at (it used to sit there
   * permanently, often wrongly saying "off"). Never on the home screen. */
  const box = $('notifStatus');
  if (box) {
    if (key === 'notifStatusOn') { box.innerHTML = ''; box.style.display = 'none'; }
    else {
      box.innerHTML =
        '<div class="nstat ' + st.cls + '">' +
          '<span class="nstat-dot"></span>' +
          '<div style="min-width:0">' +
            '<div class="nstat-t">' + escapeHtml(t(st.state)) + '</div>' +
            '<div class="nstat-h">' + escapeHtml(t(key)) + '</div>' +
          '</div>' +
        '</div>';
      box.style.display = 'block';
    }
  }
  const showEn = (!on || stale) && notifSecure();
  const bEn = $('notifEnable'), bDis = $('notifDisable');
  if (bEn) bEn.style.display = showEn ? '' : 'none';
  if (bDis) bDis.style.display = (on && !stale) ? '' : 'none';
  try { ttRenderRemindLine(); } catch (eR1) {}
}
async function notifEnable() {
  /* v1.5.3: iPhone / iPad — a normal Safari tab can never receive push
   * (iOS only allows notifications inside an installed Home-Screen web
   * app, iOS 16.4+). Instead of running a flow that silently "does
   * nothing", show the exact install steps right away. */
  if (detectIOS() && !isStandaloneLike()) { iosInstallDialog(); return; }
  /* v1.3: no teacher code on this phone yet → ask for it ONCE; after it
   * is saved notifContinueAfterCode() takes over — the enable itself
   * needs a FRESH tap (the ask card), because a requestPermission fired
   * from this dialog's setTimeout has no gesture and Chrome drops it. */
  if (!notifTeacherId()) { teacherCodeDialog(() => notifContinueAfterCode()); return; }
  try { localStorage.removeItem(LS_NOTIF_DIS); } catch (eD0) {}   /* the person wants it ON again */
  const btn = $('notifEnable');
  const lbl = $('notifEnableLbl');
  try { if (btn) btn.disabled = true; } catch (eB0) {}
  /* v1.5.3: visible progress — the buttons say what is happening instead
   * of looking dead while OneSignal loads on a slow connection */
  try {
    if (lbl) { lbl.dataset.orig = lbl.textContent; lbl.textContent = t('notifEnabling'); }
  } catch (eL0) {}
  /* v2.2.2: when the ask card replaces the toast below, do not say
   * "couldn't enable" — the card IS the answer and still needs its tap */
  let askedInstead = false;
  try {
    /* v1.5.3: 15 s timeout with a human answer — before this, a blocked
     * CDN left the button spinning forever with zero feedback */
    const OS = await Promise.race([
      loadOneSignal(),
      new Promise((_, rej) => setTimeout(() => rej(new Error('ONESIGNAL_TIMEOUT')), 15000))
    ]);
    /* v2.2.2: the SDK object can exist while init FAILED (e.g. OneSignal
     * locked to another site URL) — do not run a dead enable chain */
    if (notifOsInitErr) throw new Error(notifOsInitErr);
    if (OS.Notifications && OS.Notifications.permission === false) {
      if (window.Notification && Notification.permission === 'denied') {
        throw new Error('BLOCKED_IN_BROWSER');
      }
      let ok = false;
      try { ok = !!(await OS.Notifications.requestPermission()); }
      catch (eReq) {
        /* v2.2.2: the browser can also THROW here when the tap was
         * consumed by the SDK load (slow network, gesture expired) —
         * try the raw API once before giving up */
        try { if (window.Notification) ok = (await Notification.requestPermission()) === 'granted'; } catch (eRaw) {}
      }
      if (Notification.permission === 'granted') ok = true;
      if (!ok) {
        if (window.Notification && Notification.permission === 'denied') {
          throw new Error('BLOCKED_IN_BROWSER');
        }
        if (Notification.permission === 'default') {
          /* v2.2.2 — THE "ENABLE DOES NOTHING" KILLER: the prompt was
           * dropped because the gesture expired during the SDK load.
           * Never end in silence: open the ask card so the very next
           * tap really triggers the browser prompt. */
          askedInstead = true;
          appLog('warn', 'notify: enable click lost its gesture — showing the ask card for a fresh tap');
          renderNotifStatus();
          setTimeout(() => { try { notifAskShow('enable retry'); } catch (eAs) {} }, 60);
        }
        else throw new Error('permission denied');
      }
    }
    const opted = await notifFinishEnable();
    if (!askedInstead) toast(opted ? t('notifOnToast') : t('notifWaitToast'), opted ? 'ok' : 'warn');
    /* v1.5.1: arm the offline phone reminders right away */
    try { ttScheduleLocalReminders(); } catch (eL1) {}
  } catch (e) {
    const m = e && e.message ? e.message : String(e || '');
    if (m === 'BLOCKED_IN_BROWSER') { toast(t('notifBlockedHow'), 'er'); notifBlockedDialog(); }
    else if (m === 'ONESIGNAL_TIMEOUT') toast(t('notifOsTimeout'), 'er');
    else if (notifIsOriginLock(e)) { try { notifOsOriginDialog(); } catch (eO) {} }
    else toast(t('notifFail') + ' — ' + m, 'er');
    renderNotifStatus();
  }
  try { if (btn) btn.disabled = false; } catch (eB9) {}
  /* v1.5.3: restore the button label whatever happened */
  try { if (lbl) lbl.textContent = lbl.dataset.orig || t('notifEnableLbl'); } catch (eL9) {}
}
async function notifDisable() {
  try {
    if (window.OneSignal && window.OneSignal.User && window.OneSignal.User.pushSubscription) {
      await window.OneSignal.User.pushSubscription.optOut();
    }
  } catch (e) { /* still flip the local flag */ }
  try { localStorage.setItem(LS_NOTIF_ON, '0'); } catch (e) {}
  try { localStorage.setItem(LS_NOTIF_DIS, '1'); } catch (e7) {}
  appLog('info', 'notify: turned OFF by the person');
  await notifRefreshLive();
  toast(t('notifOffToast'), 'ok');
  /* v1.5.1: disarm the phone reminders too */
  try { ttScheduleLocalReminders(); } catch (eL2) {}
}

/* ── v1.2: shared finish-enable flow (used by the Enable button AND the
 *    automatic prompt on app open) ── */
async function notifFinishEnable() {
  const OS = window.OneSignal;
  await notifSyncIdentity();
  const sub = OS.User.pushSubscription;
  try { if (sub && !sub.optedIn) sub.optIn(); } catch (eOp) {}
  let opted = !!(sub && sub.optedIn), subId = (sub && sub.id) || '';
  for (let i = 0; i < 12 && (!opted || !subId); i++) {
    await new Promise((r) => setTimeout(r, 500));
    try { opted = !!(sub && sub.optedIn); subId = (sub && sub.id) || ''; } catch (eP) {}
  }
  try { localStorage.setItem(LS_NOTIF_ON, opted ? '1' : '0'); } catch (e) {}
  if (opted) { try { localStorage.removeItem(LS_NOTIF_DIS); } catch (eDs) {} }
  if (opted) {
    /* register this teacher on the NotifyUsers sheet (name + OneSignal ID) */
    try {
      const rr = await notifRegister();
      try { localStorage.setItem(LS_NOTIF_REG, String(Date.now())); } catch (e2) {}
      if (rr && rr.ok) appLog('info', 'notify: registered on sheet');
      try { notifHeartbeat(); } catch (e2b) {}    /* v1.4: kick the week engine */
    } catch (e3) { /* best effort */ }
    try { notifMyClassesLoad(true); } catch (e4) {}
    notifWatchSubscription();
  }
  await notifRefreshLive();
  return opted;
}

/* v1.2.1 — re-register whenever OneSignal rotates the subscription id */
let notifWatched = false;
function notifWatchSubscription() {
  if (notifWatched || !window.OneSignal || !window.OneSignal.User || !window.OneSignal.User.pushSubscription) return;
  try {
    window.OneSignal.User.pushSubscription.addEventListener('change', () => {
      try {
        const cur = window.OneSignal.User.pushSubscription;
        if (cur && cur.optedIn && cur.id) notifRegister();
      } catch (e) {}
    });
    notifWatched = true;
  } catch (e) { /* older SDK build without the listener */ }
}

/* v1.2.1 — THE "Push subscription MISSING" killer.
 * Runs on EVERY app open, even when the app flag says ON. If the browser
 * lost its web-push subscription (cleared site data, iOS re-install of
 * the PWA, subscription rotation), permission is still granted, so we
 * opt-in again SILENTLY (no prompt), wait for the subscription id, and
 * re-register. OneSignal then always has a live subscription to deliver
 * to — the sheet and the alias never go stale. */
let notifHealBusy = false;
async function notifHealthCheck() {
  if (notifHealBusy || !notifSecure()) return;
  if (!(window.Notification && Notification.permission === 'granted')) return;
  notifHealBusy = true;
  try {
    try { if (localStorage.getItem(LS_NOTIF_DIS) === '1') { notifHealBusy = false; notifRefreshLive(); return; } } catch (eD) {}
    const OS = await loadOneSignal();
    await notifSyncIdentity();
    const sub = OS.User && OS.User.pushSubscription;
    let opted = !!(sub && sub.optedIn), subId = (sub && sub.id) || '';
    if (!opted || !subId) {
      try { if (sub && !sub.optedIn) sub.optIn(); } catch (e0) {}
      for (let i = 0; i < 16 && (!opted || !subId); i++) {
        await new Promise((r) => setTimeout(r, 500));
        try {
          opted = !!(OS.User.pushSubscription && OS.User.pushSubscription.optedIn);
          subId = (OS.User.pushSubscription && OS.User.pushSubscription.id) || '';
        } catch (e1) {}
      }
      if (opted && subId) appLog('info', 'notify: lost subscription repaired on open');
    }
    try {
      const prev = localStorage.getItem(LS_NOTIF_ON);
      localStorage.setItem(LS_NOTIF_ON, opted ? '1' : (prev || '0'));
    } catch (e2) {}
    if (opted) {
      notifRegisterSilent();          /* throttled, or instant if the id changed */
      try { notifMyClassesLoad(); } catch (e3) {}
    }
    await notifRefreshLive();
  } catch (e4) { /* quiet — the Settings card still offers Enable */ }
  finally { notifHealBusy = false; }
}
/* ── v2.2.2 — ASK FOR NOTIFICATIONS ON APP OPEN, THE ONLY WAY THAT WORKS.
 * v1.2 called Notification.requestPermission() from a 1.2-second
 * setTimeout — Chrome REQUIRES a user gesture for that call, so the
 * native prompt was never shown and the app "never asked" (the gesture-
 * less call is silently dropped, permission stays 'default' forever).
 * The ask is now a small in-app card: the tap on "Turn on" IS the user
 * gesture, so the browser prompt really appears.
 *    permission 'default' → show the ask card (this file, every open
 *                           until decided — a "Not now" pauses it 48 h)
 *    permission 'granted' → finish the opt-in silently (old installs
 *                           that never got a subscription)
 *    permission 'denied'  → browsers NEVER re-show the native prompt
 *                           after a refusal → show the un-block steps. ── */
const LS_NOTIF_ASK_LATER = 'rls_notify_ask_later_v1';  /* "Not now" until this ms */
let notifAskBusy = false;
function notifAskDismissedRecently() {
  try { return Date.now() < Number(localStorage.getItem(LS_NOTIF_ASK_LATER) || 0); } catch (e) { return false; }
}
function notifAskShow(reason) {
  if ($('notifAskOv') || notifAskBusy) return;
  if (!notifSecure()) return;
  let perm = 'unsupported';
  try { perm = window.Notification ? Notification.permission : 'unsupported'; } catch (e0) { return; }
  if (perm !== 'default') return;
  const ov = document.createElement('div');
  ov.id = 'notifAskOv';
  ov.className = 'dlg-ov';
  const card = document.createElement('div');
  card.className = 'dlg-card';
  card.innerHTML =
    '<div class="dlg-title"><svg class="ic"><use href="#i-bell"/></svg>' + escapeHtml(t('askTitle')) + '</div>' +
    '<div class="dlg-body" style="margin-top:8px">' + escapeHtml(t('askBody')) + '</div>' +
    '<div class="dlg-actions" style="margin-top:14px">' +
    '<button id="notifAskYes" class="btn2 primary" type="button" style="flex:1"><svg class="ic"><use href="#i-bell"/></svg> <span>' + escapeHtml(t('askYes')) + '</span></button>' +
    '<button id="notifAskNo" class="btn2" type="button">' + escapeHtml(t('askNo')) + '</button>' +
    '</div>';
  ov.appendChild(card);
  document.body.appendChild(ov);
  appLog('info', 'notify: ask card shown on open (' + (reason || 'app open') + ') — waiting for the tap that browsers require');
  const close = () => { try { ov.remove(); } catch (e) {} };
  $('notifAskNo').addEventListener('click', () => {
    try { localStorage.setItem(LS_NOTIF_ASK_LATER, String(Date.now() + 48 * 3600000)); } catch (e) {}
    appLog('info', 'notify: ask paused for 48 h ("not now")');
    close();
  });
  ov.addEventListener('click', (e2) => { if (e2.target === ov) close(); });
  /* THE TAP = the user gesture the browser demands before it will show
   * the native prompt. Everything that needs no gesture already ran. */
  $('notifAskYes').addEventListener('click', async () => {
    const btn = $('notifAskYes');
    try { if (btn) btn.disabled = true; } catch (eB) {}
    appLog('info', 'notify: ask accepted — the native prompt fires first, inside the tap gesture');
    /* v2.2.2: THE NATIVE PROMPT GOES OUT FIRST. The old order (load
     * OneSignal → then ask) could burn the browser's 5-second gesture
     * window on a slow connection — the prompt was silently dropped and
     * "Turn on" did nothing. Notification.requestPermission() resolves
     * only when the user answers the browser dialog, so it is safe to
     * await right here; OneSignal loads afterwards, with all the time
     * it needs. */
    let granted = false;
    try {
      if (window.Notification && typeof Notification.requestPermission === 'function') {
        granted = (await Notification.requestPermission()) === 'granted';
      }
    } catch (eReq) { granted = false; }
    if (!granted && window.Notification && Notification.permission === 'granted') granted = true;
    if (!granted) {
      appLog('warn', 'notify: permission answer was "' + (window.Notification ? Notification.permission : '?') + '" — not enabled');
      renderNotifStatus();
      if (window.Notification && Notification.permission === 'denied') notifBlockedDialogOnce();
      close();
      return;
    }
    appLog('info', 'notify: granted from the ask card — loading OneSignal in the background');
    let enabled = false;
    try {
      await Promise.race([
        loadOneSignal(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('ONESIGNAL_TIMEOUT')), 15000))
      ]);
      /* v2.2.2: a SDK object with a FAILED init is a dead end — throw so
       * the catch below shows the origin dialog / a clear error */
      if (notifOsInitErr) throw new Error(notifOsInitErr);
      const opted = await notifFinishEnable();
      enabled = true;
      toast(opted ? t('notifOnToast') : t('notifWaitToast'), opted ? 'ok' : 'warn');
      appLog('info', 'notify: enabled from the ask card');
    } catch (eAsk) {
      appLog('err', 'notify: ask card enable failed — ' + ((eAsk && eAsk.message) || eAsk));
      if (notifIsOriginLock(eAsk)) { try { notifOsOriginDialog(); } catch (eO) {} }
      else toast(t('notifFail') + ' — ' + ((eAsk && eAsk.message) || eAsk), 'er');
    }
    close();
    /* v2.2.2: only after a SUCCESSFUL grant, complete the identity — the
     * school can only target reminders at a teacher code. The dialog
     * needs no gesture, so this chain is safe (the PERMISSION was the
     * gesture). A failed enable (blocked origin, timeout…) must not
     * stack another dialog on top of the error. */
    if (enabled && !notifTeacherId()) {
      try { teacherCodeDialog(() => notifContinueAfterCode()); } catch (eTc) {}
    }
  });
}
/* v2.2.2 — what runs after the teacher-code dialog saves a code.
 * The old chain called notifEnable() from a setTimeout: by then the tap
 * was long gone, requestPermission was dropped by the browser, and the
 * enable "did nothing". Now: permission granted → finish silently;
 * still undecided → the ask card (its Turn on tap IS the gesture). */
function notifContinueAfterCode() {
  let perm = 'unsupported';
  try { perm = window.Notification ? Notification.permission : 'unsupported'; } catch (e0) { return; }
  if (perm === 'granted') {
    notifFinishEnable().then((opted) => {
      toast(opted ? t('notifOnToast') : t('notifWaitToast'), opted ? 'ok' : 'warn');
    }).catch(() => {});
  } else if (perm === 'default') {
    notifAskShow('after teacher code');
  } else if (perm === 'denied') {
    notifBlockedDialogOnce();
  }
}
async function notifAutoPrompt() {
  if (notifAskBusy) return;
  try { if (localStorage.getItem(LS_NOTIF_ON) === '1' && Notification.permission === 'granted') { notifFinishEnable().catch(() => {}); return; } } catch (e) {}
  try { if (localStorage.getItem(LS_NOTIF_DIS) === '1') return; } catch (e9) {}
  let perm = 'unsupported';
  try { perm = window.Notification ? Notification.permission : 'unsupported'; } catch (e0) { return; }
  if (perm === 'unsupported') return;
  if (perm === 'denied') { notifBlockedDialogOnce(); return; }
  if (perm === 'default') {
    /* the ask card is OUR gesture source — the native prompt can never
       be shown without a tap, so we never call requestPermission here */
    if (!notifAskDismissedRecently()) notifAskShow('app open');
    return;
  }
  /* granted: silent repair (the old installs that never subscribed) */
  try { await notifFinishEnable(); appLog('info', 'notify: auto-subscribed on open'); } catch (e) {}
}
/* ── v1.2: in-app dialog with the un-block steps. Shows again on every
 *    open while notifications are denied (the browser cannot re-ask). ── */
function notifBlockedDialogOnce() {
  /* the browser can never re-ask, so this dialog used to pop up on EVERY app
   * open while blocked — now at most once per 24 hours */
  let last = 0;
  try { last = Number(localStorage.getItem('rls_blk_shown_v1') || 0); } catch (e) {}
  if (Date.now() - last < 24 * 3600000) return;
  try { localStorage.setItem('rls_blk_shown_v1', String(Date.now())); } catch (e2) {}
  notifBlockedDialog();
}
/* ── v2.2.2 — ONE SIGNAL "CAN ONLY BE USED ON: <other site>" ─────────
 * The OneSignal dashboard locks the web SDK to ONE Site URL. A phone
 * that opens the app from any other address gets an init error the old
 * build surfaced as a bare toast (or nothing at all) — the user only
 * saw "enabling does nothing". Now the exact situation, the exact
 * allowed address, and the one-tap way out. ── */
function notifIsOriginLock(e) {
  return /can only be used on|is not allowed|invalid.*origin|site.*url/i.test(String((e && e.message) || e || ''));
}
function notifOsAllowedOrigin() {
  const m = /can only be used on:?\s*(https?:\/\/[a-z0-9.\-]+)/i.exec(notifOsInitErr || '');
  return m ? m[1] : '';
}
function notifOsOriginDialog() {
  if ($('notifOsOriginOv')) return;
  const allowed = notifOsAllowedOrigin() || t('osOriginNone');
  const here = location.origin;
  const ov = document.createElement('div');
  ov.id = 'notifOsOriginOv';
  ov.className = 'dlg-ov';
  const card = document.createElement('div');
  card.className = 'dlg-card';
  card.innerHTML =
    '<div class="dlg-title"><svg class="ic"><use href="#i-bell"/></svg>' + escapeHtml(t('osOriginTitle')) + '</div>' +
    '<div class="dlg-body" style="margin-top:8px">' + escapeHtml(t('osOriginBody', { allowed: allowed, here: here })) + '</div>' +
    (allowed !== t('osOriginNone') ?
      '<button id="notifOsOriginGo" class="btn2 primary" type="button" style="margin-top:12px;width:100%">' + escapeHtml(t('osOriginGo')) + '</button>' : '') +
    '<button id="notifOsOriginOk" class="btn2" type="button" style="margin-top:8px;width:100%">' + escapeHtml(t('dlgOk')) + '</button>';
  ov.appendChild(card);
  document.body.appendChild(ov);
  const go = $('notifOsOriginGo');
  if (go) go.addEventListener('click', () => { try { window.open(allowed, '_blank'); } catch (e) {} });
  $('notifOsOriginOk').addEventListener('click', () => { try { ov.remove(); } catch (e) {} });
  ov.addEventListener('click', (e2) => { if (e2.target === ov) { try { ov.remove(); } catch (e) {} } });
  appLog('warn', 'notify: OneSignal is locked to ' + allowed + ' — this device opened ' + here);
}
function notifBlockedDialog() {
  if ($('notifBlockedOv')) return;
  const ov = document.createElement('div');
  ov.id = 'notifBlockedOv';
  ov.className = 'dlg-ov';
  const card = document.createElement('div');
  card.className = 'dlg-card';
  card.innerHTML =
    '<div class="dlg-title"><svg class="ic"><use href="#i-bell"/></svg>' + escapeHtml(t('notifBlkTitle')) + '</div>' +
    '<div class="dlg-body" style="margin-top:8px">' + escapeHtml(t('notifBlockedHow')) + '</div>' +
    '<button id="notifBlkOk" class="btn2 primary" type="button" style="margin-top:12px;width:100%">' + escapeHtml(t('dlgOk')) + '</button>';
  ov.appendChild(card);
  document.body.appendChild(ov);
  $('notifBlkOk').addEventListener('click', () => ov.remove());
  ov.addEventListener('click', (e2) => { if (e2.target === ov) ov.remove(); });
}
/* ── v1.5.3: iPhone / iPad INSTALL dialog — iOS has NO "Install app"
 * button and never fires the PWA prompt; the only way in is Safari's
 * "Add to Home Screen". Shown from: the Enable button on iOS Safari
 * tabs, the capability line in the offline-reminder test, and the
 * "Install on iPhone" pill on the home screen. ── */
function iosInstallDialog() {
  if ($('iosInstallOv')) return;
  const ov = document.createElement('div');
  ov.id = 'iosInstallOv';
  ov.className = 'dlg-ov';
  const card = document.createElement('div');
  card.className = 'dlg-card';
  const step = (n, s) => '<li><span class="ios-n">' + n + '</span><span>' + s + '</span></li>';
  card.innerHTML =
    '<div class="dlg-title">' + ico('download') + ' ' + escapeHtml(t('iosInstTitle')) + '</div>' +
    '<div class="dlg-body" style="margin-top:8px">' + escapeHtml(t('iosInstWhy')) + '</div>' +
    '<ol class="ios-steps">' +
      step(1, escapeHtml(t('iosInstS1'))) +
      step(2, escapeHtml(t('iosInstS2'))) +
      step(3, escapeHtml(t('iosInstS3'))) +
      step(4, escapeHtml(t('iosInstS4'))) +
      step(5, escapeHtml(t('iosInstS5'))) +
    '</ol>' +
    '<button id="iosInstOk" class="btn2 primary" type="button" style="margin-top:12px;width:100%">' + escapeHtml(t('dlgOk')) + '</button>';
  ov.appendChild(card);
  document.body.appendChild(ov);
  $('iosInstOk').addEventListener('click', () => ov.remove());
  ov.addEventListener('click', (e2) => { if (e2.target === ov) ov.remove(); });
}
/* ── v1.2: my classes — the teacher's weekly timetable from the school,
 *    matched by the PORTAL LOGIN ID (name fallback only) ── */
/* v1.4.1: shared pieces used by BOTH the Settings card and the home-screen
 * modal — one renderer, one fetch.
 * v1.4.2 — 12-hour clock everywhere: "07:30" → "7:30 ص" (Arabic UI) or
 * "7:30 AM" (English UI) — matches the push texts the backend now sends. */
function fmtTime12(v) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || '').trim());
  if (!m) return String(v || '');
  const h = Number(m[1]);
  const h12 = h % 12 || 12;
  return h12 + ':' + m[2] + ' ' + (h >= 12 ? (LANG === 'ar' ? 'م' : 'PM') : (LANG === 'ar' ? 'ص' : 'AM'));
}
/* ── v3.6 — THE RTL TIME FIX («الوقت مكانته الصحيح») ───────────────────
 * The grid used to print its time line with dir="ltr", and in Arabic the
 * bidi algorithm scrambled the range: ص jumped to the wrong side of the
 * digits and the END time landed where the START belongs. Now:
 *   · the CONTAINER follows the app language (tDirAttr: rtl in Arabic,
 *     ltr in English) — so a range reads start → end in the reader's
 *     own direction (start on the right in Arabic, on the left in
 *     English);
 *   · every TIME VALUE sits in its own <bdi> island — digits stay
 *     digits and ص/م sits AFTER the time (to the left of the digits in
 *     Arabic, to the right of AM/PM in English), exactly the general
 *     table's shape, in every browser bidi engine. */
function tDirAttr() {
  return LANG === 'ar' ? ' dir="rtl"' : ' dir="ltr"';
}
function tTimeHtml(v) {
  return '<bdi>' + escapeHtml(fmtTime12(v)) + '</bdi>';
}
function tRangeHtml(a, b) {
  if (!b) return tTimeHtml(a);
  return tTimeHtml(a) + '<span class="tsep"> – </span>' + tTimeHtml(b);
}
const TT_DAY_NAMES = {
  ar: ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'],
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
};
/* ── v1.5 — CLEAR TIMETABLE + LOCAL SAVE ─────────────────────────────
 * The old renderer was a 3-column grid of 10.5px chips — unreadable.
 * The new one is a set of day CARDS with:
 *   • the real calendar date of the current week next to each day name
 *   • one BIG row per class: 13.5px time · bold subject · class chip
 *   • TODAY first, its current class marked NOW, its next class NEXT
 *   • a saved-copy line: the whole timetable is kept in localStorage, so
 *     the app shows it INSTANTLY on every open — even offline — until a
 *     fresh fetch from the school succeeds and replaces it.
 * Both the Settings card and the home-screen modal render from the same
 * function and the same cache, so they always agree. */
const LS_TT_CACHE = 'rls_pwa_ttcache_v2';   /* v4.0: bumped — old copies carry the stretched 80-minute sessions + shifted breaks */
const LS_GRADE_TPL = 'rls_pwa_gradetpl_v1';   /* v2.3.0: cached grade-timings list */
function ttCacheGet() {
  try {
    const v = JSON.parse(localStorage.getItem(LS_TT_CACHE) || 'null');
    if (v && Array.isArray(v.days) && v.days.length) return v;
  } catch (e) {}
  return null;
}
function ttCacheSet(id, days) {
  /* v1.8.0 → v4.1.0: the fingerprint rides IN the cache; the moment the
   * school's timetable differs from the last SYNC, the resync banner and
   * the one-line toast tell the teacher ONCE per timetable change. */
  const fp = ttFingerprint(days, id);
  try { localStorage.setItem(LS_TT_CACHE, JSON.stringify({ ts: Date.now(), id: String(id || ''), fp: fp, days: days })); } catch (e) {}
  try {
    const st = calSyncGet();
    if (st && !st.removed && st.fp &&
        (String(st.fp) !== fp || String(st.id || '') !== String(id || ''))) {
      let key = 'rls_pwa_toastchg_';
      let seen = '';
      try { seen = localStorage.getItem(key + st.fp) || ''; } catch (e1) {}
      if (seen !== fp) {
        try { localStorage.setItem(key + st.fp, fp); } catch (e2) {}
        setTimeout(() => { try { toast(t('calToastChanged'), 'info'); } catch (e3) {} }, 1200);
      }
    }
  } catch (e) {}
  try { renderCalSyncBanner(); } catch (e3b) {}
}
function ttCacheClearIfTeacher(id) {
  try {
    const v = ttCacheGet();
    if (v && v.id && String(v.id) !== String(id || '')) localStorage.removeItem(LS_TT_CACHE);
  } catch (e) {}
}
/* ── v1.5.1 — PHONE-SIDE OFFLINE CLASS REMINDERS ─────────────────────
 * A web/PWA has NO alarm API, so this does the best the platform can:
 *   • Notification Triggers supported (showTrigger, Chrome desktop):
 *     reminders are handed to the service worker with an exact
 *     timestamp — they fire even when every app tab is closed and with
 *     no internet (as long as the browser itself is running).
 *   • Everywhere else (Android Chrome, iPhone): in-page timers — they
 *     fire while the app is open on the phone, even completely offline.
 * Everything is built from the timetable SAVED ON THIS PHONE
 * (localStorage) — no network involved. The school server still sends
 * its own pushes when the phone is online; these phone reminders are
 * the OFFLINE backup. Re-armed on: app open, app foreground, timetable
 * refresh, notifications enabled/disabled. */
const LS_TT_REM = 'rls_pwa_ttreminders_v1';
let ttRemindTimers = [];

function ttTriggersSupported() {
  try {
    return ('showTrigger' in ServiceWorkerRegistration.prototype) &&
           (typeof window.TimestampTrigger === 'function');
  } catch (e) { return false; }
}
function ttRemSave(list) {
  try { localStorage.setItem(LS_TT_REM, JSON.stringify({ ts: Date.now(), list: list })); } catch (e) {}
}
function ttRemGet() {
  try {
    const v = JSON.parse(localStorage.getItem(LS_TT_REM) || 'null');
    if (v && Array.isArray(v.list)) return v;
  } catch (e) {}
  return null;
}
/* the upcoming classes, built ONLY from the saved timetable (offline) —
 * v1.8.0: every class carries the SCHOOL'S alert rule (default reminder
 * minutes; a class right after a break uses that break's early minutes,
 * e.g. prayer break → 10 min before), the teacher's name and phone
 * number, and the break note when there is one. */
const TT_GRACE = 20 * 60000;   /* a reminder up to 20 min late is still worth showing */
function ttBreakShort(a) {
  if (!a || !a.afterBreak) return '';
  const bits = [t('breakBefore')];
  if (Number(a.breakEarlyMin) > 0) bits.push(t('comeEarly', { n: String(a.breakEarlyMin) }));
  return bits.join(' — ');
}
function ttBuildReminders() {
  const cache = ttCacheGet();
  /* v2.0.0: a SPECIAL teacher may have no own timetable at all — their
   * duty classes must still remind. An empty cache no longer stops the
   * build; only "no own days AND no duty classes" does. */
  const ownDays = (cache && Array.isArray(cache.days)) ? cache.days : [];
  if (!ownDays.length && !specialDutyList().length) return [];
  const now = Date.now();
  const base = new Date(); base.setHours(0, 0, 0, 0);
  const list = [];
  /* v2.2.0 — OFF DAYS: a reminder whose date the admin marked off stays
   * silent (the school server skips that day too). */
  const hols = calHolidays();
  const skippedOff = {};
  /* v1.9.0: own reminders carry NO phone any more — the teacher's own
   * number in their own reminders made no sense. A phone (with Call /
   * Copy buttons) rides ONLY on special-teacher duty reminders, and it
   * is the CLASS teacher's number. Same class+time the teacher teaches
   * is enriched, never doubled. */
  const ownKey = {};
  const push = (dayNum, s, matched, contact, contactPhone) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(s.time || ''));
    if (!m) return;
    dayNum = Number(dayNum);
    if (isNaN(dayNum)) return;
    const shiftMin = calShiftFor(matched) * 60000;
    const brk = ttBreakShort(matched) || (matched && matched.postBreakNote ? String(matched.postBreakNote) : '');
    const off0 = (dayNum - base.getDay() + 7) % 7;
    /* this week AND the next two: the list never runs dry after the last
     * class of the week, and it works for a phone that is not opened for
     * days. Built with the local-time Date constructor (not +24h maths)
     * so a daylight-saving change cannot shift a class by an hour. */
    [0, 7, 14].forEach((extra) => {
      const cls = new Date(base.getFullYear(), base.getMonth(), base.getDate() + off0 + extra,
                           Number(m[1]), Number(m[2]), 0, 0);
      const iso = localDateIso(cls);
      if (hols.indexOf(iso) !== -1) { skippedOff[iso] = (skippedOff[iso] || 0) + 1; return; }
      const ts = cls.getTime() - shiftMin;
      if (ts < now - TT_GRACE) return;
      list.push({
        ts: ts,
        time: s.time,
        subject: (LANG === 'ar') ? (s.subjectAr || s.subject || '') : (s.subject || s.subjectAr || ''),
        cls: s['class'] || s.cls || '',
        name: contact || '',        /* the CLASS teacher (special duty only) */
        phone: contactPhone || '',  /* class teacher's phone — special duty only */
        brk: brk || '',
        shift: calShiftFor(matched)
      });
    });
  };
  ownDays.forEach((d) => {
    const dayNum = Number(d.dayNum);
    if (isNaN(dayNum)) return;
    (d.sessions || []).forEach((s) => {
      const matched = calMatchForSession(s, dayNum);
      ownKey[dayNum + '|' + String(s.time) + '|' + String(s['class'] || '')] = true;
      push(dayNum, s, matched, '', '');
    });
  });
  /* v1.9.0 — SPECIAL TEACHERS: one reminder per DUTY class at that
   * class's own time, carrying the class teacher's name + phone. */
  specialDutyList().forEach((s) => {
    if (ownKey[s.dayNum + '|' + s.time + '|' + s.cls]) {
      list.forEach((r) => {
        if (r.time === s.time && r.cls === s.cls && !r.phone) {
          if (s.teacherName) r.name = s.teacherName;
          if (s.phone) r.phone = s.phone;
        }
      });
      return;
    }
    push(s.dayNum, s, { afterBreak: s.afterBreak, breakEarlyMin: s.breakEarlyMin, breakName: s.breakName, postBreakNote: s.postBreakNote }, s.teacherName, s.phone);
  });
  /* v2.2.0: every skipped off day is LOGGED — future debugging reads
   * exactly why "no reminder came that day". */
  const offKeys = Object.keys(skippedOff);
  if (offKeys.length) {
    const total = offKeys.reduce((acc, k) => acc + skippedOff[k], 0);
    appLog('info', 'off day(s) ' + offKeys.join(', ') + ': skipped ' + total + ' reminder(s) — school marked off');
  }
  return list.sort((a, b) => a.ts - b.ts).slice(0, 40);
}
function ttRemindBody(r) {
  const bits = [r.subject, r.cls, fmtTime12(r.time)];
  if (r.brk) bits.push(r.brk);
  if (r.name) bits.push((LANG === 'ar' ? 'المعلم: ' : 'Teacher: ') + r.name);
  if (r.phone) bits.push('📞 ' + r.phone);
  return bits.filter(Boolean).join(' · ');
}
/* v1.6.0 — THE TICK. Page timers (setTimeout) die when a phone throttles or
 * freezes the page, and then the reminder vanished. Now one 10-second tick
 * compares the SAVED list with the clock: whenever the page is awake it fires
 * anything due (and anything missed in the last 20 min, labelled), exactly
 * once — a "shown" ledger stops double fires and is shared with the worker. */
function ttRemTick() {
  if (!notifIsOn()) return;
  const rem = ttRemGet();
  if (!rem || !Array.isArray(rem.list) || !rem.list.length) return;
  const now = Date.now();
  const shown = ttRemShownGet();
  const due = rem.list.filter((r) => r && r.ts <= now && r.ts >= now - TT_GRACE && shown.indexOf(r.ts) === -1);
  if (!due.length) return;
  due.forEach((d) => { ttRemShownAdd(d.ts); swPost({ type: 'rem-shown', ts: d.ts }); });
  /* v1.8.0: EVERY class gets its OWN notification — a teacher responsible
   * for 3 classes gets 3 notifications, one per class, staggered ~1.2 s
   * apart so the phone shows them separately, never merged into one. */
  due.slice(0, 6).forEach((r, i) => {
    const late = now - r.ts > 90000;
    setTimeout(() => {
      try {
        remFireNow(t('remNotifTitle'), (late ? t('remMissedBody') + ' — ' : '') + ttRemindBody(r),
                   'rls-class-' + r.ts, { phone: r.phone || '' });
      } catch (eN) {}
      appLog('info', 'class reminder fired ' + (late ? 'LATE by ' + Math.round((now - r.ts) / 60000) + ' min' : 'on time') + ': ' + ttRemindBody(r));
    }, i * 1200);
  });
}
async function ttRegisterPeriodicSync() {
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg || !reg.periodicSync) return 'unsupported';
    let st = 'granted';
    try { const q = await navigator.permissions.query({ name: 'periodic-background-sync' }); st = q.state; } catch (e0) {}
    if (st !== 'granted') return st;
    await reg.periodicSync.register('rls-reminders', { minInterval: 15 * 60000 });
    return 'ok';
  } catch (e) { return 'error'; }
}
let ttPeriodicState = '';
async function ttScheduleLocalReminders() {
  ttRemindTimers.forEach((id) => { try { clearTimeout(id); } catch (eT) {} });
  ttRemindTimers = [];
  if (!notifIsOn() || !(window.Notification && Notification.permission === 'granted')) {
    ttRemSave([]);
    swPost({ type: 'rem-sync', list: [] });
    ttRenderRemindLine();
    return;
  }
  /* fire anything due BEFORE the list is rebuilt, so nothing is lost */
  ttRemTick();
  const items = ttBuildReminders();
  ttRemSave(items);
  const upcoming = items.filter((r) => r.ts > Date.now() + 5000);
  /* v2.2.0: the arming itself is LOGGED — count + next reminder + the
   * channel that will fire it, so "why did I not get reminded" always
   * has an answer in the log. */
  try {
    const nxt = upcoming.length ? new Date(upcoming[0].ts) : null;
    appLog('info', 'offline reminders armed: ' + upcoming.length +
      (nxt ? (' · next ' + localDateIso(nxt) + ' ' + ('0' + nxt.getHours()).slice(-2) + ':' + ('0' + nxt.getMinutes()).slice(-2)) : ' · none upcoming') +
      (ttTriggersSupported() ? ' · alarm-triggers' : ' · sw+tick'));
  } catch (eL) {}
  /* channel 1 — browser alarm (Notification Triggers, where it exists) */
  if (ttTriggersSupported()) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        try {
          const old = await reg.getNotifications({ includeTriggered: true });
          const now = Date.now();
          old.forEach((n) => {
            if (!n.tag || String(n.tag).indexOf('rls-class-') !== 0) return;
            const ts = Number(String(n.tag).slice(10));
            if (isNaN(ts)) { n.close(); return; }
            if (ts <= now + 30000 && now - ts <= 120000) return;
            n.close();
          });
        } catch (eC) {}
        upcoming.forEach((r) => {
          try {
            reg.showNotification(t('remNotifTitle'), {
              body: ttRemindBody(r),
              tag: 'rls-class-' + r.ts,
              icon: '/icon-192.png',
              showTrigger: new TimestampTrigger(r.ts)
            });
          } catch (eS) {}
        });
      }
    } catch (e1) {}
  }
  /* channel 2 — the service worker keeps its own copy and fires whatever is
   * due the moment it wakes (push, background sync, app open, notification tap) */
  swPost({
    type: 'rem-sync',
    list: upcoming.map((r) => ({ ts: r.ts, title: t('remNotifTitle'), body: ttRemindBody(r), late: t('remMissedBody'), phone: r.phone || '' }))
  });
  /* channel 3 — the page tick (ttRemTick, every 10 s while the app is alive) */
  /* channel 4 — periodic background sync where the OS grants it */
  if (!ttPeriodicState) {
    ttPeriodicState = 'pending';
    ttRegisterPeriodicSync().then((r) => { ttPeriodicState = r; appLog('info', 'background wake-ups (periodic sync): ' + r); });
  }
  ttRenderRemindLine();
}
setInterval(() => { try { ttRemTick(); } catch (eTk) {} }, 10000);
/* v1.5.2 — catch-up for reminders that fired while the app was closed */
const LS_REM_SHOWN = 'rls_pwa_remshown_v1';
function ttRemShownGet() {
  try { const v = JSON.parse(localStorage.getItem(LS_REM_SHOWN) || '[]'); return Array.isArray(v) ? v : []; }
  catch (e) { return []; }
}
function ttRemShownAdd(ts) {
  const a = ttRemShownGet();
  a.push(ts);
  try { localStorage.setItem(LS_REM_SHOWN, JSON.stringify(a.slice(-50))); } catch (e) {}
}
function ttCatchUp() { ttRemTick(); }   /* kept for older call sites — the tick does the work */
/* ── v1.8.0 → v4.1.0 — THE REMINDER ENGINE ON THE SCHOOL'S OWN RULES
 * The reminders follow the SCHOOL'S RULES end to end: the three numbers
 * (before class / after a break / after the prayer break), the term end,
 * and the cancelled-break shifts. The classes reach the teacher's phone
 * calendar through the REAL Google sync (the helper page) — the .ics file
 * path is retired (v4.1.0). The school rules engine still drives
 *   • the weekly repeat runs until the TERM end (semesterStartDate +
 *     semesterWeeks from the school settings) — not a fixed 26 weeks;
 *   • each class carries the school's alert rule: default reminder minutes,
 *     and a class right after a break (e.g. the prayer break) uses that
 *     break's early-minutes rule — "come 10 min early" becomes the alarm;
 *   • double periods get their real length; the break note goes into the
 *     event description;
 *   • stable UIDs (same format the school server uses) → re-importing
 *     after a timetable change UPDATES the same events, never duplicates;
 *   • "Remove all class alarms" exports a cancel-file that deletes them;
 *   • when the school changes the timetable the app says so and offers a
 *     one-file update (updates changed classes + deletes removed ones).
 * The rules arrive ONCE from the school server (calmeta) and are cached on
 * the phone — everything after that is built locally and works offline. */
const LS_CALMETA   = 'rls_pwa_calmeta_v3';   /* v4.0: bumped — v2 cached the stretched session minutes; v3 carries the plan's own slot times */
const LS_CALMETA_V1 = 'rls_pwa_calmeta_v1';
const LS_CALMETA_V2 = 'rls_pwa_calmeta_v2';   /* v4.0: removed at open — carried the 80-minute stretched sessions */
/* v4.1.0 — LS_ICS_STATE is gone with the ICS path */
let calMetaLive = null;

function calMetaGet() {                       /* cache-first, offline-safe */
  if (calMetaLive) return calMetaLive;
  try {
    const v = JSON.parse(localStorage.getItem(LS_CALMETA) || 'null');
    if (v && v.ok && Array.isArray(v.sessions)) { calMetaLive = v; return v; }
  } catch (e) {}
  return null;
}
function calMetaCacheSet(m) {
  try { localStorage.setItem(LS_CALMETA, JSON.stringify(m)); } catch (e) {}
  calMetaLive = m || null;
}
/* v2.2.0 — OFF DAYS on this phone (from calmeta; the admin sets them).
 * A reminder or calendar event whose date is here stays SILENT. */
function calHolidays() {
  const m = calMetaGet();
  const arr = (m && Array.isArray(m.holidays)) ? m.holidays : [];
  return arr.map((d) => String(d || '').slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
}
function calHolidaysSet(list) {
  const m = calMetaGet();
  if (!m) return;                             /* no cached rules yet — the next refresh carries them */
  m.holidays = (list || []).slice().sort();
  calMetaCacheSet(m);
}
function localDateIso(d) {
  const p = (n) => (n < 10 ? '0' : '') + n;
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
/* best-effort fetch of the school rules — NEVER blocks, NEVER errors the UI.
 * Old backends (no calmeta action) simply keep the cached rules. */
async function calMetaRefresh() {
  const id = notifTeacherId();
  if (!id) return null;
  try {
    const r = await Promise.race([
      notifyGet('action=calmeta&id=' + encodeURIComponent(id)),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 9000))
    ]);
    if (r && r.ok && Array.isArray(r.sessions)) {
      r._ts = Date.now();
      ttBevCheck(r.bev, 'school rules');   /* v4.0.1 — backend version handshake */
      calMetaCacheSet(r);
      appLog('info', 'school rules loaded: ' + r.sessions.length + ' sessions · reminder ' +
        (Number(r.reminderMinutes) || 0) + ' min' +
        (r.semesterStartDate ? ' · term from ' + r.semesterStartDate + ' · ' + (Number(r.semesterWeeks) || 16) + ' weeks' : '') +
        ' · breaks ' + (Array.isArray(r.breaks) ? r.breaks.length : 0) +
        ' · off days ' + (Array.isArray(r.holidays) ? r.holidays.length : 0));
      try { renderCalUpdBanner(); } catch (eB) {}
      return r;
    }
    if (r && r.error) appLog('info', 'school rules: server answered without data (' + String(r.error).slice(0, 80) + ') — keeping cached rules');
  } catch (e) { /* offline or old backend — cached rules keep working */ }
  return null;
}
/* ── v1.9.0 — SPECIAL TEACHERS (responsible for several classes) ──
 * The admin marks a teacher code as responsible for up to 3 classes
 * (backend sheet SpecialTeachers, action setspecial). That teacher's
 * phone then shows a “Special teacher — my classes” card: every class
 * with the class teacher's name + phone (tap = call, one tap = copy),
 * the class's sessions ride in the calendar file, and its reminders
 * fire per class at the class time with the contact phone attached —
 * so a late student costs one tap, not a search. A normal teacher gets
 * none of this; nobody's own number is ever shown in their reminders. */
/* v2.3.1 — CACHE KEY v3: phones that had cached the OLD list (the class
 * contact's name repeated on every session) kept showing it forever —
 * the key was never bumped when the per-session fix landed, and
 * specialRefresh only ran at login. v3 discards every payload without
 * the _v marker (stale) and re-fetches fresh from the backend. */
const LS_SPECIAL = 'rls_pwa_special_v4';   /* v4.0: bumped — v3 carried the stretched minutes + doubled break notes */
const LS_SPECIAL_V1 = 'rls_pwa_special_v1';
const LS_SPECIAL_V2 = 'rls_pwa_special_v2';   /* v2.3.1: removed at open — carried the old repeated-name list */
const LS_SPECIAL_V3 = 'rls_pwa_special_v3';   /* v4.0: removed at open — carried the 80-minute stretched sessions */
const SPECIAL_DATA_V = 5;
let specialLive = null;
function specialGet() {                       /* cache-first, offline-safe */
  if (specialLive) return specialLive;
  try {
    const v = JSON.parse(localStorage.getItem(LS_SPECIAL) || 'null');
    if (v && v.ok && v._v === SPECIAL_DATA_V) { specialLive = v; return v; }
  } catch (e) {}
  return null;
}
function specialCacheSet(sp) {
  if (sp && typeof sp === 'object') sp._v = SPECIAL_DATA_V;
  try { localStorage.setItem(LS_SPECIAL, JSON.stringify(sp || { ok: true, special: false, id: notifTeacherId(), _v: SPECIAL_DATA_V })); } catch (e) {}
  specialLive = sp || null;
}
/* best-effort fetch — old backends (no myspecial) just keep "not special".
 * v2.2.1: one automatic retry — a slow/dropped call must not leave the
 * special teacher's duty list (and merged schedule) empty for the day. */
async function specialRefresh() {
  const id = notifTeacherId();
  if (!id) return null;
  const tryFetch = (ms) => Promise.race([
    notifyGet('action=myspecial&id=' + encodeURIComponent(id)),
    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))
  ]);
  try {
    let r = null;
    /* v3.7 — LONGER timeouts + the backend cache: the old 12 s/9 s cut
     * off a cold Apps Script run and the special teacher saw NOTHING.
     * The backend now answers in ~1 s from cache; 25 s + one 15 s retry
     * keeps even a cold first run harmless. */
    try { r = await tryFetch(25000); }
    catch (e1) {
      try { appLog('warn', 'special classes: first try failed (' + ((e1 && e1.message) || e1) + ') — retrying once'); } catch (eL) {}
      r = await tryFetch(15000);
    }
    if (r && r.ok) {
      r._ts = Date.now();
      ttBevCheck(r.bev, 'special classes');   /* v4.0.1 — backend version handshake */
      specialCacheSet(r);
      appLog('info', 'special classes: ' + (r.special ? (r.classes || []).length + ' class(es)' : 'not a special teacher') + (r.v ? ' (api v' + r.v + ')' : ''));
      try { renderSpecialCard(); } catch (eS0) {}
      try { ttScheduleLocalReminders(); } catch (eS1) {}
      try { ttRepaintScheduleBoxes(); } catch (eS2) {}   /* v2.0.0: the merged schedule re-renders with the fresh duty list */
      return r;
    }
    if (r && r.error) appLog('info', 'special classes: server answered without data (' + String(r.error).slice(0, 80) + ')');
  } catch (e) { /* offline — the cached list keeps working */ }
  return null;
}
/* flat list of the special teacher's DUTY sessions (one entry per class
 * session). v2.1.0: every session carries ITS OWN teacher (name + phone
 * resolved by the backend from the timetable) — a special teacher sees
 * the real teachers of the sessions, never his own name repeated.
 * v2.2.1: no class-contact fallback either — one number on every row
 * is exactly the bug the school reported. */
function specialDutyList() {
  const sp = specialGet();
  if (!sp || !sp.special || !Array.isArray(sp.classes)) return [];
  const out = [];
  sp.classes.forEach((c) => {
    const cls = String(c.cls || c.classId || '');
    if (!cls) return;
    (c.sessions || []).forEach((s) => {
      const own = !!s.own;
      out.push({
        dayNum: Number(s.dayNum), time: String(s.time || ''),
        subject: String(s.subject || s.subjectName || ''),
        subjectAr: String(s.subjectAr || s.subjectName || ''),
        cls: cls,
        own: own,
        /* v2.2.1 — PHONE ISOLATION: every session shows ONLY ITS OWN
         * teacher's name and ITS OWN teacher's phone — never the class
         * contact's number repeated on sessions whose teacher has none.
         * A teacher without a saved number shows "no number yet", and
         * that is the honest answer. The class contact stays where it
         * belongs: on the class header of the special card. */
        teacherName: own ? '' : String(s.teacherName || ''),
        phone: own ? '' : String(s.phone || ''),
        /* v3.6 — the school's OWN period number rides along, so the list
         * numbers the special teacher's rows with the same session
         * numbers the general table prints (never 1,2,3) */
        period: String(s.period || ''),
        afterBreak: !!s.afterBreak, breakEarlyMin: Number(s.breakEarlyMin) || 0,
        breakName: String(s.breakName || ''),
        postBreakNote: String(s.postBreakNote || ''),
        durationMinutes: Number(s.durationMinutes) || 40,
        /* v3.5: the break right AFTER this duty session (template truth)
         * rides to the merged schedule — the badge shows after this row */
        breakAfter: s.breakAfter || null
      });
    });
  });
  return out;
}
/* v2.0.0 — THE SPECIAL TEACHER'S OWN SCHEDULE VIEW: the duty classes are
 * merged INTO the weekly schedule they see, exactly like a class
 * teacher's list — same rows, same order — but every duty row carries
 * the class teacher's name + phone (call / copy) under it. When two of
 * their classes run in parallel the slot shows both, each with its own
 * contact — "like a teacher with 3 sessions at the same time". A
 * class+time the teacher ALSO teaches personally stays theirs. */
function ttDaysWithDuty(days) {
  const duty = specialDutyList();
  const out = (days || []).map((d) => ({ dayNum: Number(d.dayNum) || 0, day: d.day || '',
    sessions: (d.sessions || []).slice() }));
  if (!duty.length) return out;
  const idx = {};
  out.forEach((d) => { idx[Number(d.dayNum)] = d; });
  duty.forEach((s) => {
    let d = idx[s.dayNum];
    if (!d) { d = { dayNum: s.dayNum, day: '', sessions: [] }; idx[s.dayNum] = d; out.push(d); }
    const key = String(s.time) + '|' + String(s.cls);
    const dup = d.sessions.some((x) => String(x.time) + '|' + String(x['class'] || x.cls || '') === key);
    if (dup) return;                       /* own session covers it */
    /* the break rule rides ON the duty session (myspecial carries
     * afterBreak / breakEarlyMin) — calmeta only lists the teacher's own
     * classes, so the merged view must be self-sufficient.
     * v3.6 — the school's own mytimetable duty rows carry duty:true +
     * dutyTeacherName/Phone (not an object) — normalized here once, so
     * both views always read duty:{name,phone}. */
    const dutyObj = (s.duty && typeof s.duty === 'object') ? s.duty
      : { name: String(s.teacherName || s.dutyTeacherName || ''), phone: String(s.phone || s.dutyTeacherPhone || '') };
    d.sessions.push({ time: s.time, subject: s.subject, subjectAr: s.subjectAr || s.subject,
      'class': s.cls, period: s.period || '', duty: dutyObj,
      afterBreak: !!s.afterBreak, breakEarlyMin: Number(s.breakEarlyMin) || 0,
      postBreakNote: String(s.postBreakNote || ''),
      durationMinutes: Number(s.durationMinutes) || 40,
      /* v3.5: the break that follows this session (the badge) */
      breakAfter: s.breakAfter || null });
  });
  out.forEach((d) => { d.sessions.sort((a, b) => _ttMin(a.time) - _ttMin(b.time)); });
  out.sort((a, b) => a.dayNum - b.dayNum);
  return out;
}
/* re-paint the two schedule surfaces (home modal + settings card) from
 * the saved copy — called after the duty list refreshes. v2.0.0: a
 * special teacher whose duty list just arrived but who has NO own
 * timetable gets their duty schedule SAVED + shown right here — no
 * manual refresh needed. */
function ttRepaintScheduleBoxes() {
  let c = ttCacheGet();
  const id = notifTeacherId();
  if ((!c || !Array.isArray(c.days) || !c.days.length || String(c.id || '') !== String(id || '')) && id) {
    const dutyDays = ttDaysWithDuty([]);
    if (dutyDays.length) {
      ttCacheSet(id, dutyDays);
      try { ttScheduleLocalReminders(); } catch (eR0) {}
      c = ttCacheGet();
    }
  }
  const paint = (el) => {
    if (!el || !c || !Array.isArray(c.days) || !c.days.length) return;
    el.innerHTML = scheduleHtmlFor(ttDaysWithDuty(c.days), { savedTs: c.ts });
  };
  try { paint($('msList')); } catch (e1) {}
  try { paint($('myClList')); } catch (e2) {}
}
/* ── v2.11 — KEEP THE SCHEDULE LIVE ───────────────────────────────────
 * NOW / NEXT badges, the "Next: …" line and Today/Tomorrow/Next-week
 * labels are computed from the clock at paint time. While a schedule is
 * on screen, repaint once a minute (from the saved copy, scroll position
 * preserved) so a class that just ended stops saying NOW and the view
 * rolls over to the next class/day without closing the modal. */
let _ttLiveTickKey = '';
try {
  setInterval(() => {
    const d = new Date();
    const key = d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate() + ' ' + d.getHours() + ':' + d.getMinutes();
    if (key === _ttLiveTickKey) return;
    _ttLiveTickKey = key;
    const msOpen = !!($('msOv') && $('msList'));
    const cl = $('myClList');
    const clOpen = !!(cl && cl.offsetParent !== null);
    if (!msOpen && !clOpen) return;
    const boxes = [$('msList'), cl];
    const saved = boxes.map((el) => (el ? { el: el, top: el.scrollTop } : null)).filter(Boolean);
    try { ttRepaintScheduleBoxes(); } catch (e) {}
    saved.forEach((o) => { try { o.el.scrollTop = o.top; } catch (e2) {} });
  }, 15000);
} catch (eTick) {}
/* the special-teacher card — v2.1.0: the FULL picture the special teacher
 * asked for: every duty class with its contact, and under it ALL the
 * class's sessions — each one with the day, the time and the TEACHER OF
 * THAT SESSION (name + phone, one tap to call, one tap to copy). Sessions
 * the special teacher teaches himself show without a contact (own
 * sessions need no phone back).
 * v3.8 — THE CARD IS ALWAYS HONEST when a teacher code is saved:
 *   loaded   → green status (classes · sessions · api version) + rows;
 *   assigned but every class came back empty → status + the Check button
 *              asks action=specialdiag and shows the server's VERDICT
 *              ("the sheet exists but your id has no readable row" /
 *              "the Timetable sheet has no rows for these classes" …);
 *   not assigned → "no duty classes for your code" + Check;
 *   unreachable → "could not check" + Check.
 * "None of them get any timetable" can never again be a silent blank. */
function specialStatusPaint(mode, extraHtml) {
  const stEl = $('spStatus'), actEl = $('spStatusAct');
  if (!stEl) return;
  const g = LANG === 'ar';
  const ico = mode === 'ok' ? '✅' : (mode === 'none' ? 'ℹ️' : (mode === 'diag' ? '🩺' : '⚠️'));
  let txt = '';
  if (mode === 'ok') {
    const sp = specialGet();
    const nCls = (sp && Array.isArray(sp.classes)) ? sp.classes.length : 0;
    const nSess = specialDutyList().length;
    const ver = (sp && sp.v) ? ' · api v' + sp.v : '';
    txt = t('spStOk', { c: String(nCls), s: String(nSess), v: ver });
  } else if (mode === 'none') txt = t('spStNone');
  else if (mode === 'fail') txt = t('spStFail');
  else if (mode === 'diag') txt = extraHtml || '';
  stEl.innerHTML = ico + ' ' + txt;
  stEl.style.display = 'block';
  if (actEl) actEl.style.display = (mode === 'ok') ? 'none' : 'flex';
  try { $('spCheckLbl').textContent = t('spStDiagBtn'); } catch (eL) {}
}
/* v3.8 — ONE tap asks the school server WHY: action=specialdiag returns
 * the sheet state, the parsed classes, per-class session counts and a
 * plain-language verdict (English + Arabic) — shown right in the card. */
async function specialDiagRun() {
  const id = notifTeacherId();
  if (!id) return;
  const stEl = $('spStatus');
  if (stEl) { stEl.innerHTML = '🩺 ' + escapeHtml(t('spStDiagRun')); stEl.style.display = 'block'; }
  try {
    const r = await notifyGet('action=specialdiag&id=' + encodeURIComponent(id));
    if (r && r.ok) {
      const g = LANG === 'ar';
      const verdict = String((g ? (r.verdictAr || r.verdict) : (r.verdict || r.verdictAr)) || '');
      specialStatusPaint('diag', escapeHtml(t('spStDiagOk', { v: verdict })));
      appLog('info', 'special diag: sheet=' + String(r.sheet) + ' classes=' + (r.classes || []).length +
        ' sessions=' + String(r.totalSessions) + ' teacher=' + String(r.teacherSheet));
    } else {
      specialStatusPaint('diag', escapeHtml(t('spStDiagErr', { e: String((r && r.error) || '?').slice(0, 120) })));
    }
  } catch (eD) {
    specialStatusPaint('diag', escapeHtml(t('spStDiagErr', { e: String((eD && eD.message) || eD).slice(0, 120) })));
  }
}
function renderSpecialCard() {
  const card = $('spCard');
  if (!card) return;
  const id = notifTeacherId();
  const sp = specialGet();
  const on = !!(sp && sp.special && Array.isArray(sp.classes) && sp.classes.length);
  /* v3.8 — no teacher code saved → the card stays hidden (nothing to be
   * honest about yet); otherwise the card ALWAYS shows with a status. */
  if (!id) {
    card.style.display = 'none';
    return;
  }
  card.style.display = 'block';
  if (on) specialStatusPaint('ok');
  else if (sp && sp.ok && sp.special === false) specialStatusPaint('none');
  else specialStatusPaint('fail');
  const rowsEl = $('spRows');
  if (!on) { if (rowsEl) rowsEl.innerHTML = ''; return; }
  const dayNames = TT_DAY_NAMES[LANG === 'ar' ? 'ar' : 'en'];
  const rows = sp.classes.map((c) => {
    const cls = String(c.cls || c.classId || '');
    const tn = String(c.teacherName || '');
    const ph = String(c.phone || '').replace(/[^+\d]/g, '');
    const sess = (c.sessions || []).slice().sort((a, b) =>
      (Number(a.dayNum) - Number(b.dayNum)) || (String(a.time || '') < String(b.time || '') ? -1 : String(a.time || '') > String(b.time || '') ? 1 : 0));
    const n = sess.length;
    /* sessions grouped by day — "all sessions with teacher name and phones" */
    const byDay = {};
    sess.forEach((s) => {
      const d = Number(s.dayNum);
      if (!(d >= 0 && d <= 6)) return;
      if (!byDay[d]) byDay[d] = [];
      byDay[d].push(s);
    });
    const sessHtml = Object.keys(byDay).sort((a, b) => Number(a) - Number(b)).map((d) => {
      const dayRows = byDay[d].map((s) => {
        const sph = String(s.phone || '').replace(/[^+\d]/g, '');
        const stn = String(s.teacherName || '');
        const own = !!s.own;
        /* v2.2.0 — THE SESSION'S REAL TEACHER, always: the name shows for
         * every session (never replaced by the class contact), the number
         * shows when that teacher has one saved, otherwise the row says
         * so honestly (the class contact stays on the class header). */
        const who = own ? '<span class="sp-who subtext">' + escapeHtml(t('spOwn')) + '</span>'
          : stn ? '<span class="sp-who">' + escapeHtml(t('spTeacher')) + ': <b>' + escapeHtml(stn) + '</b></span>'
          : '';
        const tel = (sph && !own)
          ? '<a href="tel:' + escapeHtml(sph) + '" class="sp-tel" dir="ltr">📞 ' + escapeHtml(String(s.phone || sph)) + '</a>' +
            '<button class="btn2" data-spcopy="' + escapeHtml(sph) + '" type="button">⧉ ' + escapeHtml(t('actCopy')) + '</button>'
          : (!own ? '<span class="sp-who subtext">' + escapeHtml(t('spNoPhone')) + '</span>' : '');
        return '<div class="sp-sess">' +
                 /* v3.6 — bidi-built time range: ص/م sits after the time,
                  * the range reads start → end in the reader's direction */
                 '<span class="sp-tm"' + tDirAttr() + '>' + tRangeHtml(s.time, ttTimeRangeParts(s, Number(d)).end || null) + '</span>' +
                 '<span class="sp-sb">' + escapeHtml((LANG === 'ar') ? (s.subjectAr || s.subject || '') : (s.subject || s.subjectAr || '')) + '</span>' +
                 who + tel +
               '</div>';
      }).join('');
      return '<div class="sp-day"><span class="sp-day-n">' + escapeHtml(dayNames[Number(d)] || '') + '</span>' + dayRows + '</div>';
    }).join('');
    return '<div class="sp-row">' +
             '<div class="sp-cls"><svg class="ic"><use href="#i-user"/></svg><b>' + escapeHtml(cls) + '</b>' +
               '<span class="sp-n">' + escapeHtml(n ? t('spSessions', { n: String(n) }) : '') + '</span></div>' +
             '<div class="sp-t">' + escapeHtml(t('spContact')) + (tn ? ': <b>' + escapeHtml(tn) + '</b>' : '') + '</div>' +
             '<div class="sp-p">' +
               (ph
                 ? '<a href="tel:' + escapeHtml(ph) + '" class="sp-tel" dir="ltr">📞 ' + escapeHtml(c.phone || ph) + '</a>' +
                   '<button class="btn2" data-spcopy="' + escapeHtml(ph) + '" type="button">⧉ ' + escapeHtml(t('actCopy')) + '</button>'
                 : '<span style="opacity:.7">' + escapeHtml(t('spNoPhone')) + '</span>') +
             '</div>' +
             (sessHtml ? '<div class="sp-sess-wrap">' + sessHtml + '</div>' : '') +
           '</div>';
  }).join('');
  rowsEl.innerHTML = rows + '<div class="set-note" style="margin-top:6px">' + escapeHtml(t('spNote')) + '</div>';
  /* v2.0.0: copy buttons (here AND in the merged schedule rows) ride on
   * ONE global delegated listener below — no per-render rebinding */
}
/* v2.0.0 — ONE delegated listener for every [data-spcopy] button on the
 * page (special card + merged schedule rows): survives re-renders */
document.addEventListener('click', (eSpCopy) => {
  const bSp = eSpCopy.target && eSpCopy.target.closest ? eSpCopy.target.closest('[data-spcopy]') : null;
  if (!bSp) return;
  eSpCopy.preventDefault();
  copyPhone(bSp.getAttribute('data-spcopy') || '');
});
/* v2.6.0 — GO TO NOW, rebuilt. The old NOW & NEXT hero sat ON TOP of the
 * schedule and repeated everything the rows below already show — for
 * teachers and special teachers it was one more thing to scroll past, so
 * it is GONE. What stays is the jump itself, in three places:
 *   1. the ⏱ NOW chip beside the view toggle (home modal + settings card),
 *   2. opening the schedule — it ALWAYS lands on the correct position:
 *      the class running now, else the next one, else today's row/card,
 *   3. a tapped class reminder (the #schedule deep link opens the modal,
 *      then this slides it to the current class).
 * The scroll reaches the row in the list view or the cell in the grid —
 * horizontal scroll included — and flashes the target so the eye lands. */
function schedJumpTarget(box) {
  /* v3.5 — LAND ON THE SESSION, NOT THE MIDDLE OF THE DAY ROW: the jump
   * targets the class running NOW (the exact card/box), else the next
   * one, else today's day header. The scroll centers the SESSION
   * element itself — horizontally included — so the eye lands on the
   * lesson, never somewhere in the middle of the row. */
  return box.querySelector('.tt-row.is-now') ||
         box.querySelector('.tt-cellbox.is-now') ||
         box.querySelector('td.is-now') ||
         box.querySelector('.tt-row.is-next') ||
         box.querySelector('.tt-cellbox.is-next') ||
         box.querySelector('td.is-next') ||
         box.querySelector('.tt-day.today') ||
         box.querySelector('.tt-daycard.today') ||
         /* v2.12 — nothing runs now and today is over: land on the first
            upcoming day's HEADER (not its first row) so the Tomorrow /
            Next week chip is visible when the jump settles. */
         box.querySelector('.tt-day') ||
         box.querySelector('.tt-daycard') ||
         box.querySelector('.tt-grid tr.today') ||
         box.querySelector('.tt-row') ||
         box.querySelector('.tt-gridwrap');
}
/* ── v2.12 — THE TOP NOW CHIP FOLLOWS TODAY / TOMORROW / NEXT WEEK ─────
 * The chip used to say «NOW» forever, even when today's classes were over
 * and the schedule had rolled over to tomorrow or next week. It now wears
 * the same state the user sees in the schedule: NOW (a lesson runs now),
 * NEXT (a lesson is still ahead today), TOMORROW, or NEXT WEEK. */
function ttNowChipState(days) {
  const now = new Date();
  const todayNum = now.getDay();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const all = days || [];
  let running = false;
  let nextToday = false;
  all.forEach((d) => {
    const dayNum = Number(d.dayNum) || 0;
    if (dayNum !== todayNum) return;
    (d.sessions || []).forEach((s) => {
      const w = nnSessionWindow(s, dayNum);
      if (!w) return;
      if (w.start <= nowMin && nowMin < w.end) running = true;
      else if (w.start > nowMin) nextToday = true;
    });
  });
  if (running) return 'now';
  if (nextToday) return 'next';
  const ahead = all.filter((d) => (d.sessions || []).length)
    .map((d) => ({ off: (((Number(d.dayNum) || 0) - todayNum) + 7) % 7 || 7 }))
    .sort((a, b) => a.off - b.off);
  if (!ahead.length) return 'next';
  const off = ahead[0].off;
  if (off === 7) return 'nextweek';
  let nextWeek = false;
  for (let k = 1; k < off; k++) { const wd = (todayNum + k) % 7; if (wd === 5 || wd === 6) { nextWeek = true; break; } }
  if (off === 1) return 'tomorrow';
  return nextWeek ? 'nextweek' : 'next';
}
function ttNowChipLabelKey(state) {
  if (state === 'now') return 'myClNow';
  if (state === 'tomorrow') return 'myClTomorrow';
  if (state === 'nextweek') return 'myClNextWeek';
  return 'myClNext';
}
function ttSyncNowChip(days) {
  const state = ttNowChipState(days);
  const label = String(t(ttNowChipLabelKey(state)) || '');
  const setOne = (btnId, lblId) => {
    const b = $(btnId);
    if (!b) return;
    const lbl = (lblId && $(lblId)) || b.querySelector('span');
    if (lbl) lbl.textContent = label;
    b.dataset.state = state;
    b.title = t('nnJump');
    b.setAttribute('aria-label', t('nnJump'));
  };
  setOne('msNow', 'msNowLbl');
  setOne('myClNow', 'myClNowLbl');
}
function ttSyncNowChipFromCache() {
  try {
    const c = ttCacheGet();
    if (c && Array.isArray(c.days) && c.days.length) ttSyncNowChip(ttDaysWithDuty(c.days));
  } catch (e) {}
}
function schedJumpToNow(box) {
  if (!box) return false;
  const target = schedJumpTarget(box);
  if (!target) return false;
  try { target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' }); }
  catch (eS) { try { target.scrollIntoView(true); } catch (eS2) {} }
  try {
    target.classList.remove('nn-flash');
    void target.offsetWidth;               /* restart the flash animation */
    target.classList.add('nn-flash');
  } catch (eF) {}
  setTimeout(() => { try { target.classList.remove('nn-flash'); } catch (eT) {} }, 2600);
  return true;
}
/* jump the schedule surface the user can actually SEE right now — the
 * home modal first, else the settings card (offsetParent is null while
 * its settings modal is closed, so a background repaint never yanks the
 * page). Used after a list ⇄ grid switch. */
function schedJumpToNowVisible() {
  const ms = $('msList');
  if (ms && $('msOv')) return schedJumpToNow(ms);
  const cl = $('myClList');
  if (cl && cl.offsetParent !== null) return schedJumpToNow(cl);
  return false;
}
/* term end — mirrors the school ICS engine (semesterStartDate + semesterWeeks;
 * sane fallback: {weeks} weeks from today, never 1970, never in the past) */
const LS_CALTERM = 'rls_pwa_calterm_v1';
function calTermPrefs() {
  try {
    const v = JSON.parse(localStorage.getItem(LS_CALTERM) || 'null');
    if (v && (v.mode === 'weeks' || v.mode === 'date')) return v;
  } catch (e) {}
  return { mode: 'date', weeks: 7, date: '2027-01-01' };
}
/* v4.0.4 — the «مدة تكرار الحصص» editor is GONE from the PWA (school
 * level setting): calTermPrefs()/calTermEnd() stay — the saved (or
 * default) range rides with every sync, nothing to edit anywhere. */
function calTermEnd() {
  const prefs = calTermPrefs();
  const now = new Date();
  let end;
  if (prefs.mode === 'weeks') {
    const weeks = Math.max(1, Math.min(52, Math.round(Number(prefs.weeks) || 7)));
    end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + weeks * 7);
  } else {
    const raw = String(prefs.date || '2027-01-01');
    const mm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    end = mm ? new Date(+mm[1], +mm[2] - 1, +mm[3]) : new Date(2027, 0, 1);
    if (isNaN(end.getTime())) end = new Date(2027, 0, 1);
    end.setHours(0, 0, 0, 0);
    if (end.getTime() <= new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) {
      /* Keep the chosen month/day as the next upcoming date when a new
       * school year rolls over; never silently create an expired term. */
      end = new Date(now.getFullYear() + 1, end.getMonth(), end.getDate());
    }
  }
  end = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  const weeks = Math.max(1, Math.ceil((end.getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 604800000));
  return { start: new Date(now.getFullYear(), now.getMonth(), now.getDate()), end: end, weeks: weeks };
}

/* ── v1.9.0 — REMINDER TIMES THE TEACHER CONTROLS ──
 * v2.2.0 — THE SCHOOL'S FINAL RULE, three numbers the teacher can change
 * in Settings → My classes (and in the calendar modal):
 *     normal class  → 3 min before (normal)
 *     after the PRAYER break → 10 min before (prayer) — a break the
 *         school marks with "come N min early" or names صلاة/prayer
 *     after a NORMAL break → 3 min before (brk) and the reminder text
 *         carries the "after break" note.
 * Stored on this phone; the calendar file and the offline reminders
 * both use the same three numbers. The teacher's rule is authoritative. */
const LS_REMLEAD = 'rls_pwa_remlead_v2';
const LS_REMLEAD_V1 = 'rls_pwa_remlead_v1';
function remLeadGet() {
  let n = 3, b = 3, p = 10;
  try {
    const v = JSON.parse(localStorage.getItem(LS_REMLEAD) || 'null');
    if (!v) {
      /* v1 → v2 migration: the old single "after break" minutes (which
       * covered ALL breaks, default 10) become the PRAYER-break minutes. */
      const o = JSON.parse(localStorage.getItem(LS_REMLEAD_V1) || 'null');
      if (o && isFinite(Number(o.normal)) && Number(o.normal) >= 0 && Number(o.normal) <= 120) n = Math.round(Number(o.normal));
      if (o && isFinite(Number(o.brk)) && Number(o.brk) >= 0 && Number(o.brk) <= 120) p = Math.round(Number(o.brk));
    } else {
      if (isFinite(Number(v.normal)) && Number(v.normal) >= 0 && Number(v.normal) <= 120) n = Math.round(Number(v.normal));
      if (isFinite(Number(v.brk)) && Number(v.brk) >= 0 && Number(v.brk) <= 120) b = Math.round(Number(v.brk));
      if (isFinite(Number(v.prayer)) && Number(v.prayer) >= 0 && Number(v.prayer) <= 120) p = Math.round(Number(v.prayer));
    }
  } catch (e) {}
  /* v2.13 — the SERVER's saved numbers (calmeta → NotifyRemindPrefs)
   * override the phone's local copy when present: the push engine and
   * the calendar read the same values, so the UI must show them too. */
  try {
    const m = calMetaGet();
    if (m && m.remindPrefs) {
      if (m.remindPrefs.normal != null && isFinite(Number(m.remindPrefs.normal)) && Number(m.remindPrefs.normal) >= 0 && Number(m.remindPrefs.normal) <= 120) n = Math.round(Number(m.remindPrefs.normal));
      if (m.remindPrefs.brk != null && isFinite(Number(m.remindPrefs.brk)) && Number(m.remindPrefs.brk) >= 0 && Number(m.remindPrefs.brk) <= 120) b = Math.round(Number(m.remindPrefs.brk));
      if (m.remindPrefs.prayer != null && isFinite(Number(m.remindPrefs.prayer)) && Number(m.remindPrefs.prayer) >= 0 && Number(m.remindPrefs.prayer) <= 120) p = Math.round(Number(m.remindPrefs.prayer));
    }
  } catch (eM) {}
  return { normal: n, brk: b, prayer: p };
}
/* v4.0.3 — remLeadSet()/remLeadUiLoad() are GONE with the editors: the
 * three numbers are chosen on the SYNC PAGE now; the server keeps them
 * per teacher and remLeadGet() still reads the saved values for the
 * offline reminders. */
/* v2.2.0 — is this matched session the one right after the PRAYER break?
 * The school only sets "come N min early" where pupils really must come
 * early; a break NAMED صلاة/prayer counts too. A plain short break has
 * no early minutes and a normal name. */
function calIsPrayerMatch(matched) {
  if (!matched) return false;
  if ((Number(matched.breakEarlyMin) || 0) > 0) return true;
  return /صلاة|prayer/i.test(String(matched.breakName || ''));
}
/* the alert rule for ONE class — the teacher's own choice (Settings →
 * My classes → "Reminder before class"): 3 min before a normal class,
 * 10 min right after the PRAYER break, 3 min after a normal break (the
 * reminder text then says "after break"). The teacher's rule wins. */
function calShiftFor(matched) {
  const L = remLeadGet();
  let sh = Number(L.normal);
  if (matched && matched.afterBreak) {
    sh = calIsPrayerMatch(matched) ? Number(L.prayer) : Number(L.brk);
  }
  if (!isFinite(sh) || sh < 0) sh = 0;
  if (sh > 120) sh = 120;
  return Math.round(sh);
}
/* match a saved-timetable session to the school's rule session (day + time,
 * prefer the same class) — this is how breaks / real durations ride along */
function calMatchFor(dayNum, time, cls) {
  const m = calMetaGet();
  if (!m || !Array.isArray(m.sessions)) return null;
  let hit = null;
  for (const s of m.sessions) {
    if (Number(s.dayNum) !== Number(dayNum)) continue;
    if (('0' + Number(s.hour)).slice(-2) + ':' + ('0' + Number(s.minute || 0)).slice(-2) !== String(time)) continue;
    if (cls && s.classId === cls) return s;
    if (!hit) hit = s;
  }
  return hit;
}
/* v2.0.0 — the rule-session for ONE displayed session. calmeta covers the
 * teacher's OWN classes; a merged DUTY session (saved with duty contact)
 * carries the school's break rule itself — so the 3/10/3 rule works for
 * duty classes too, online and offline. */
function calMatchForSession(s, dayNum) {
  const m = calMatchFor(dayNum, s.time, s['class'] || '');
  if (m || !s || (!s.duty && s.afterBreak === undefined)) return m;
  return { afterBreak: !!s.afterBreak, breakEarlyMin: Number(s.breakEarlyMin) || 0,
           breakName: String(s.breakName || ''),
           postBreakNote: String(s.postBreakNote || ''),
           durationMinutes: Number(s.durationMinutes) || 40,
           /* v3.5: the break after this session (the badge + exact end) */
           breakAfter: s.breakAfter || null };
}
/* stable fingerprint of the alarm-relevant timetable (id + every slot) */
function ttFingerprint(days, id) {
  const parts = [];
  (days || []).slice().forEach((d) => {
    (d.sessions || []).slice().sort((a, b) => _ttMin(a.time) - _ttMin(b.time)).forEach((s) => {
      parts.push(d.dayNum + '|' + s.time + '|' + (s['class'] || '') + '|' + (s.subject || '') + '/' + (s.subjectAr || ''));
    });
  });
  const str = String(id || '') + '\n' + parts.sort().join('\n');
  let h = 5381;
  for (let i = 0; i < str.length; i++) { h = ((h * 33) ^ str.charCodeAt(i)) >>> 0; }
  return h.toString(36);
}
/* v4.1.0 — icsStateGet/icsStateSet/icsStale and the ICS update banner are
 * GONE with the file path. renderCalUpdBanner keeps its name (six call
 * sites) but now renders ONLY the Google-sync banner. */
function icsStale() { return false; }   /* retired — kept for safety */
function renderCalUpdBanner() {
  try { renderCalSyncBanner(); } catch (eSB) {}
}
/* ── v2.7.0 — GOOGLE CALENDAR SYNC (the school's helper app) ─────────
 * The ICS-file dance is REPLACED by a real, manual sync: the teacher
 * taps "مزامنة التقويم الآن", the main app issues the personal link
 * (teacherId + token), the helper opens with the teacher's prefs
 * (reminder minutes, weeks, start), Google shows the account, and the
 * events land in a dedicated "RLS Smart Timetable" calendar.
 *   • MANUAL by design — the teacher confirms every sync on the helper
 *     page; the app never writes to their account by itself.
 *   • The app TELLS the teacher to re-sync: timetable fingerprint is
 *     stored at sync time; when it changes → banner + schedule wizard +
 *     modal status ("جدولك تغيّر — أعد المزامنة").
 *   • Remove completely = the helper's remove page deletes EVERY tagged
 *     event and (optionally) the whole calendar — full unlink.
 * Backend contract (main app): action=calsynclink&code=.. → {ok, url}
 * where url = helper /exec?teacherId=..&token=..; the helper already
 * knows reminder / semesterStart / semesterWeeks / version params. */
const LS_CAL_SYNC      = 'rls_pwa_calsync_v1';
const LS_CAL_SYNC_PREFS = 'rls_pwa_calsyncprefs_v1';
const LS_CAL_SYNC_WIZ  = 'rls_pwa_calsyncwiz_v1';
const CAL_SYNC_REMINDERS = [0, 3, 5, 10, 15, 30];

function calSyncGet() {
  try {
    const v = JSON.parse(localStorage.getItem(LS_CAL_SYNC) || 'null');
    if (v && typeof v === 'object') return v;
  } catch (e) {}
  return null;
}
function calSyncSet(v) {
  try { localStorage.setItem(LS_CAL_SYNC, JSON.stringify(v)); } catch (e) {}
}
function calSyncClear() {
  try { localStorage.removeItem(LS_CAL_SYNC); } catch (e) {}
}
/* the teacher's prefs sent WITH every sync request — v4.0.3: THE THREE
 * NUMBERS the teacher owns (normal / after a normal break / after the
 * prayer break) + the term weeks. One source: remLeadGet() — the same
 * numbers the pushes and the ICS file use, so nothing can disagree.
 * v4.0.3 — the LAST-USED numbers win: the teacher edits the three boxes
 * on the helper page ONCE, the server remembers them (per teacher) and
 * stamps them on every later link, so «edit once» really means once. */
function calSyncPrefs() {
  let L = { normal: 3, brk: 3, prayer: 10 };
  try { L = remLeadGet(); } catch (eL) { L = { normal: 3, brk: 3, prayer: 10 }; }
  try {
    const st = calSyncGet();
    if (st && !st.removed) {
      if (st.reminder != null && isFinite(Number(st.reminder)) && Number(st.reminder) >= 0 && Number(st.reminder) <= 120) L.normal = Math.round(Number(st.reminder));
      if (st.brk != null && isFinite(Number(st.brk)) && Number(st.brk) >= 0 && Number(st.brk) <= 120) L.brk = Math.round(Number(st.brk));
      if (st.prayer != null && isFinite(Number(st.prayer)) && Number(st.prayer) >= 0 && Number(st.prayer) <= 120) L.prayer = Math.round(Number(st.prayer));
    }
  } catch (eSt) {}
  let weeks = 16;
  try { weeks = Math.max(1, Math.min(52, calTermEnd().weeks || 16)); } catch (eT) {}
  return { reminder: Math.max(0, Math.min(120, Math.round(Number(L.normal) || 0))),
           brk: Math.max(0, Math.min(120, Math.round(Number(L.brk) || 0))),
           prayer: Math.max(0, Math.min(120, Math.round(Number(L.prayer) || 0))),
           weeks: weeks };
}
function calSyncFp() {
  const c = ttCacheGet();
  return c ? ttFingerprint(c.days, c.id) : '';
}
/* the timetable CHANGED since the last successful sync → the teacher
 * must re-sync (this is the "we tell him he needs to resync" engine) */
function calSyncStale() {
  const st = calSyncGet();
  if (!st || !st.fp || st.removed) return false;
  const fp = calSyncFp();
  if (!fp) return false;
  return String(st.fp) !== fp || String(st.id || '') !== String((ttCacheGet() || {}).id || '');
}
/* ── the wizard ("don't show me again") state ──
 * v2.7.1: "don't show again" is tied to the timetable FINGERPRINT that
 * was current when it was pressed — a changed timetable (new fingerprint)
 * re-enables the automatic guide, because that teacher now NEEDS to
 * re-sync. The guide can always be reopened manually. */
function calSyncWizState() {
  try {
    const v = JSON.parse(localStorage.getItem(LS_CAL_SYNC_WIZ) || 'null');
    if (v && typeof v === 'object') return v;
  } catch (e) {}
  return {};
}
function calSyncWizDismiss() {
  const rec = { dismissed: 1, fp: String(calSyncFp() || ''), ts: Date.now() };
  try { localStorage.setItem(LS_CAL_SYNC_WIZ, JSON.stringify(rec)); } catch (e) {}
  return rec;
}
function calSyncWizSilenced() {
  const w = calSyncWizState();
  if (!w || !w.dismissed) return false;
  return String(w.fp || '') === String(calSyncFp() || '');   /* same timetable = silenced */
}
function calSyncWizSeenToday() {
  try { return sessionStorage.getItem('rls_calsync_wiz_seen') === new Date().toDateString(); } catch (e) { return false; }
}
function calSyncWizMarkSeen() {
  try { sessionStorage.setItem('rls_calsync_wiz_seen', new Date().toDateString()); } catch (e) {}
}
function calSyncTodayIso() {
  try { return localDateIso(new Date()); } catch (e) {
    const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
}
/* ── v2.10 — ACCOUNT SWITCHING (attach / detach the Google email) ──
 * Google Apps Script web apps silently reuse the last signed-in Google
 * account, so teachers got stuck with one email. AccountChooser forces
 * Google's account picker; AddSession lets them attach another account.
 * Both come back to the same helper page so nothing is skipped. */
function calSyncAccountChooserUrl(targetUrl, add) {
  const t2 = String(targetUrl || '');
  if (!t2) return '';
  return 'https://accounts.google.com/' + (add ? 'AddSession' : 'AccountChooser') +
    '?continue=' + encodeURIComponent(t2);
}
function calSyncHelperUrl() {
  const st = calSyncGet();
  if (!st || !st.link || !st.link.base) return '';
  try {
    const u = new URL(st.link.base);
    u.searchParams.set('teacherId', String(st.link.teacherId || ''));
    u.searchParams.set('token', String(st.link.token || ''));
    const prefs = calSyncPrefs();
    u.searchParams.set('reminder', String(prefs.reminder));
    u.searchParams.set('brk', String(prefs.brk));
    u.searchParams.set('prayer', String(prefs.prayer));
    u.searchParams.set('semesterWeeks', String(prefs.weeks));
    u.searchParams.set('semesterStart', calSyncTodayIso());
    const fp = calSyncFp();
    if (fp) u.searchParams.set('version', fp);
    return u.toString();
  } catch (e) { return ''; }
}
function calSyncSwitchAccount(add) {
  const base = calSyncHelperUrl();
  if (!base) { toast(t('calSyncRemoveNone'), 'warn'); return; }
  const u = calSyncAccountChooserUrl(base, !!add);
  try { window.open(u, '_blank', 'noopener'); } catch (e) {}
  toast(t('calSyncAcctOpened'), 'ok');
  try { appLog('info', 'calendar sync: account chooser opened (' + (add ? 'add' : 'switch') + ')'); } catch (e2) {}
}
/* THE SYNC — one tap: get the personal link from the main app, then show
 * the in-app REVIEW card with a real anchor that opens the helper.
 * v2.7.1: no more about:blank tab — the old flow opened a blank tab
 * first and navigated it later (looked like a BLACK PAGE when the main
 * app was slow or missing the action). Now everything happens in the
 * app: a review card paints the prefs, and a REAL anchor tap (a genuine
 * user gesture) opens the helper — browsers never block it, and it can
 * never be blank. Errors land on the same card, in plain words. */
async function calSyncOpen(fromBtn) {
  const code = notifTeacherId();
  if (!code && !notifCurrentName()) { teacherCodeDialog(() => calSyncOpen(fromBtn)); return; }
  if (!ttAlarmSessions().length) { toast(t('calSyncNone'), 'warn'); return; }
  const btn = fromBtn || null;
  if (btn) { try { btn.disabled = true; btn.style.opacity = '.6'; } catch (eB) {} }
  const prefs = calSyncPrefs();
  const fp = calSyncFp();
  let r = null, err = '';
  try {
    r = await notifyGet('action=calsynclink&code=' + encodeURIComponent(code) +
      '&reminder=' + prefs.reminder + '&brk=' + prefs.brk + '&prayer=' + prefs.prayer + '&weeks=' + prefs.weeks);
  } catch (e) { err = (e && e.message) || 'network'; }
  if (btn) { try { btn.disabled = false; btn.style.opacity = ''; } catch (eB2) {} }
  const ok = r && r.ok && r.url && /^https:\/\/script\.google\.com\//.test(String(r.url)) &&
             String(r.url).indexOf('teacherId=') !== -1 && String(r.url).indexOf('token=') !== -1;
  if (!ok) {
    const oldBackend = (r && (r.oldBackend || String(r.error || '').indexOf('Unknown action') !== -1));
    calSyncReviewCard(null, oldBackend ? 'nobackend' : 'err', err, prefs);
    appLog('warn', 'calendar sync: no link — ' + (oldBackend ? 'main app lacks calsynclink' : (err || (r && r.error) || 'refused')));
    return;
  }
  const u = new URL(String(r.url));
  /* v4.0.3 — the server (which remembers the teacher's last-used three
   * numbers) may have STAMPED them on the link already: never overwrite
   * what the server knows — only fill what is missing. The three numbers
   * the teacher edited once on the helper page ride forever. */
  if (!u.searchParams.get('reminder')) u.searchParams.set('reminder', String(prefs.reminder));
  if (!u.searchParams.get('brk')) u.searchParams.set('brk', String(prefs.brk));
  if (!u.searchParams.get('prayer')) u.searchParams.set('prayer', String(prefs.prayer));
  u.searchParams.set('semesterWeeks', String(prefs.weeks));
  u.searchParams.set('semesterStart', calSyncTodayIso());
  if (fp) u.searchParams.set('version', fp);
  /* the numbers that will ACTUALLY prefill the helper page — the review
   * card and the sync record show exactly these */
  const used = {
    reminder: Math.max(0, Math.min(120, Math.round(Number(u.searchParams.get('reminder')) || prefs.reminder))),
    brk: Math.max(0, Math.min(120, Math.round(Number(u.searchParams.get('brk')) || prefs.brk))),
    prayer: Math.max(0, Math.min(120, Math.round(Number(u.searchParams.get('prayer')) || prefs.prayer)))
  };
  calSyncSet({
    fp: fp, id: (ttCacheGet() || {}).id || code, ts: Date.now(),
    reminder: used.reminder, brk: used.brk, prayer: used.prayer, weeks: prefs.weeks, removed: 0,
    link: { base: u.origin + u.pathname, teacherId: u.searchParams.get('teacherId') || '', token: u.searchParams.get('token') || '' }
  });
  try { renderCalSyncStatus(); renderCalUpdBanner(); } catch (eR) {}
  calSyncReviewCard(u.toString(), 'ok', '', { reminder: used.reminder, brk: used.brk, prayer: used.prayer, weeks: prefs.weeks });
  appLog('info', 'calendar sync link ready: reminder=' + used.reminder + ' · break=' + used.brk + ' · prayer=' + used.prayer + ' · weeks=' + prefs.weeks + ' · fp=' + (fp || '-'));
  /* v4.0.2 — ONE CONNECTION: the calendar sync and the school pushes
   * work together. When the teacher starts a sync while OneSignal is
   * off, the enable flow runs right away (same tap — the browser keeps
   * the gesture) so the two channels never drift apart. */
  if (!notifIsOn()) {
    try { appLog('info', 'sync+notify coupling: OneSignal off — enabling with the sync'); } catch (eC0) {}
    try { notifEnable(); } catch (eC1) {}
  }
}
/* the review card — what the teacher sees instead of a blank tab:
 * the prefs they are about to send + ONE BIG anchor (real tap = real
 * gesture = the helper page opens in a new tab, never blocked, never
 * blank) + the exact warning about the Google screens ahead */
function calSyncReviewCard(url, kind, errMsg, prefs) {
  try { const old = $('calRevOv'); if (old) old.remove(); } catch (e0) {}
  const ov = document.createElement('div');
  ov.id = 'calRevOv';
  ov.className = 'ms-ov';
  const g = LANG === 'ar';
  const dFmt = new Date().toLocaleDateString(g ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short' });
  let inner;
  if (kind === 'ok' && url) {
    inner =
      '<div class="rev-badge rev-ok">✓</div>' +
      '<h3 class="rev-hd">' + escapeHtml(t('revHd')) + '</h3>' +
      '<div class="rev-prefs">' +
        '<div class="rev-row"><span>⏰</span><b>' + escapeHtml(t('revRem3', { n: String(prefs.reminder), b: String(prefs.brk), p: String(prefs.prayer) })) + '</b></div>' +
        '<div class="rev-row"><span>🗓️</span><b>' + escapeHtml(t('revWeeks', { n: String(prefs.weeks), d: dFmt })) + '</b></div>' +
        '<div class="rev-row"><span>📅</span><b>' + escapeHtml(t('revCal')) + '</b></div>' +
      '</div>' +
      /* v3.5 — ANY GOOGLE ACCOUNT WORKS NOW: the big button goes through
       * Google's AccountChooser FIRST, so the teacher explicitly picks
       * the right account before the helper opens. The old direct link
       * silently reused the browser's default session and Google answered
       * with «عذرًا، يتعذر فتح الملف في الوقت الحالي» when the wrong
       * account was signed in. Picking the account first never errors. */
      '<a id="revGo" class="btn2 primary rev-go" href="' + escapeHtml(calSyncAccountChooserUrl(url, false)) + '" target="_blank" rel="noopener">' +
        '<svg class="ic"><use href="#i-cal"/></svg> ' + escapeHtml(t('revGo')) + '</a>' +
      /* v4.0.4 — NO switch/add-account buttons: the FIRST (default)
       * account is the ONLY path — the chooser step + the orange
       * first-account warning carry the message. */
      '<div class="set-note" style="margin-top:8px;font-weight:700">⚠️ ' + escapeHtml(t('revWarn')) + '</div>' +
      '<div class="set-note">' + escapeHtml(t('revWarn2')) + '</div>' +
      /* v4.0.2 — THE FIRST-ACCOUNT WARNING: Google can refuse the grant
       * when a non-default account is picked. Say it HERE, before the
       * chooser — not after a failure. */
      '<div class="set-note" style="margin-top:8px;font-weight:700;color:var(--or)">⚠️ ' + escapeHtml(t('acctFirstNote')) + '</div>';
  } else if (kind === 'nobackend') {
    inner =
      '<div class="rev-badge rev-bad">!</div>' +
      '<h3 class="rev-hd">' + escapeHtml(t('revNoBackendHd')) + '</h3>' +
      '<div class="set-note" style="font-weight:600">' + escapeHtml(t('revNoBackend')) + '</div>' +
      '<div class="set-note" dir="ltr" style="opacity:.75">action=calsynclink</div>' +
      '<button class="btn2" id="revClose" type="button" style="width:100%;margin-top:10px">' + escapeHtml(t('revClose')) + '</button>';
  } else {
    inner =
      '<div class="rev-badge rev-bad">!</div>' +
      '<h3 class="rev-hd">' + escapeHtml(t('revErrHd')) + '</h3>' +
      '<div class="set-note" style="font-weight:600">' + escapeHtml(t('revErr')) + '</div>' +
      (errMsg ? '<div class="set-note" dir="ltr" style="opacity:.6">' + escapeHtml(String(errMsg).slice(0, 120)) + '</div>' : '') +
      '<div style="display:flex;gap:8px;margin-top:10px">' +
        '<button id="revRetry" class="btn2 primary" type="button" style="flex:1">' + escapeHtml(t('revRetry')) + '</button>' +
        '<button id="revClose" class="btn2" type="button" style="flex:1">' + escapeHtml(t('revClose')) + '</button>' +
      '</div>';
  }
  ov.innerHTML = '<div class="ms-card"><div class="ms-hd">' +
      '<svg class="ic"><use href="#i-cal"/></svg>' +
      '<b style="flex:1">' + escapeHtml(t('calSyncHd')) + '</b>' +
      '<button id="revX" class="bclose" type="button">✕</button>' +
    '</div><div class="rev-body">' + inner + '</div></div>';
  document.body.appendChild(ov);
  const close = () => { try { ov.remove(); } catch (e) {} };
  $('revX').addEventListener('click', close);
  ov.addEventListener('click', (e2) => { if (e2.target === ov) close(); });
  const rc = $('revClose');
  if (rc) rc.addEventListener('click', close);
  const rr = $('revRetry');
  if (rr) rr.addEventListener('click', () => { close(); try { calSyncOpen(null); } catch (eRt) {} });
  const go = $('revGo');
  if (go) go.addEventListener('click', () => {
    toast(t('calSyncOpened'), 'ok');
    try { appLog('info', 'calendar sync: helper page opened from review card'); } catch (eL) {}
    setTimeout(close, 400);
  });
  /* v4.0.4 — the switch/add-account buttons and their wiring are GONE:
   * one account (the first), one big button, one path. */
}
/* REMOVE COMPLETELY — the helper's remove page: deletes EVERY tagged
 * event from the teacher's calendar and unregisters the link (the page
 * also offers deleting the "RLS Smart Timetable" calendar itself) */
function calSyncRemoveLink() {
  const st = calSyncGet();
  if (!st || !st.link || !st.link.base) return '';
  return st.link.base + '?action=remove&teacherId=' + encodeURIComponent(st.link.teacherId || '') +
         '&token=' + encodeURIComponent(st.link.token || '');
}
function calSyncRemove() {
  const u = calSyncRemoveLink();
  if (!u) { toast(t('calSyncRemoveNone'), 'warn'); return; }
  /* v2.13 — the REMOVE page also opens through Google's AccountChooser:
   * with several signed-in accounts the teacher PICKS the right one, so
   * the removal lands on the account that actually owns the events */
  try { window.open(calSyncAccountChooserUrl(u, false), '_blank'); } catch (e) {}
  const st = calSyncGet();
  if (st) { st.removed = Date.now(); calSyncSet(st); }
  toast(t('calSyncRemoveOpened'), 'ok');
  appLog('info', 'calendar sync REMOVE page opened');
  try { renderCalSyncStatus(); renderCalUpdBanner(); } catch (eR) {}
  /* v4.0.2 — ONE CONNECTION: removing the sync also switches the school
   * pushes off, exactly the way they were switched on together — the
   * two channels never drift apart. */
  try {
    if (notifIsOn()) {
      appLog('info', 'sync+notify coupling: sync removed — OneSignal off too');
      notifDisable();
    }
  } catch (eN) {}
}
/* forget THIS PHONE's sync record (the events on Google stay — removing
 * them is the helper page above, per-account) */
function calSyncResetLocal() {
  calSyncClear();
  toast(t('calSyncResetDone'), 'ok');
  try { renderCalSyncStatus(); renderCalUpdBanner(); } catch (eR) {}
}
/* the status sentence inside the sync box (also reused by the wizard)
 * v3.5 — THE «SYNCED» MARK IS GONE: a fresh sync prints NOTHING — the
 * box stays clean; only the useful states still speak (never synced,
 * removed, or «timetable changed — re-sync»). */
function calSyncStatusText() {
  const st = calSyncGet();
  const tt = ttAlarmSessions().length;
  if (!tt) return t('calSyncStatusNone');
  if (st && st.removed) return t('calSyncStatusRemoved', { d: new Date(st.removed).toLocaleDateString(LANG === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short' }) });
  if (calSyncStale()) return t('calSyncStatusStale', { d: new Date(st.ts).toLocaleDateString(LANG === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short' }) });
  if (st && st.ts) return '';   /* v3.5: no «synced» badge — silence means success */
  return t('calSyncStatusNever');
}
/* the resync BANNER — sits where the old ICS banner sits; the button
 * jumps straight into the sync (one tap: link + helper page) */
function renderCalSyncBanner() {
  const b = $('calSyncBanner');
  if (!b) return;
  const show = calSyncStale();
  b.style.display = show ? 'flex' : 'none';
  if (!show) return;
  const x = $('calSyncTxt');
  if (x) x.textContent = t('calSyncBanner');
  const btn = $('calSyncBannerGo');
  if (btn && !btn.getAttribute('data-wired')) {
    btn.setAttribute('data-wired', '1');
    btn.addEventListener('click', () => { try { calSyncOpen(btn); } catch (eG) {} });
  }
}
/* live status inside the sync box: the sentence, the stale warning, and
 * the full-remove button (only when a helper link exists on this phone) */
function renderCalSyncStatus() {
  const el = $('gcSyncStat');
  if (el) {
    const txt = calSyncStatusText();
    if (txt) {
      el.style.display = 'block';
      el.textContent = txt;
      el.style.color = calSyncStale() ? 'var(--or)' : 'var(--gn)';
    } else {
      el.style.display = 'none';   /* v3.5: no «synced» marker at all */
    }
  }
  const sl = $('gcSyncStaleWrap');
  if (sl) sl.style.display = calSyncStale() ? 'block' : 'none';
  /* v4.0.2 — the redundant «remove sync» / «revoke» / «switch» entries
   * are GONE from this screen: the remove guide is the ONE path (one
   * page, two buttons), and account switching happens inside the sync
   * flow itself. Nothing duplicated. */
  try { gcRemChipsRender(); } catch (eC) {}
}
/* the reminder-minutes chips — REMOVED in v4.0.2: the three numbers are
 * edited in ONE place (the reminder-times block below), the sync always
 * sends them, and nothing is set twice. */
function gcRemChipsRender() {}
/* ── v2.7.0 — THE SYNC WIZARD (screenshot steps, next-next, don't-show) ──
 * When the schedule opens and this phone never synced (or the timetable
 * changed since), the teacher gets a small step-by-step guide: each step
 * is a drawn SCREENSHOT of exactly what they will see (CSS mockups —
 * crisp on every screen, offline, no image payload), with Next/Back,
 * step dots, a "start syncing now" button and "don't show me again".
 * v2.7.1 — EVERY Google screen is in the guide now: the in-app review
 * card, the account chooser, the "app not verified" screen (Advanced →
 * Go to), the PERMISSION screen listing the calendar access (السماح /
 * Allow) — exact screens, exact buttons, zero confusion. The guide can
 * also be reopened anytime from the sync box (دليل الخطوات مصورًا), and
 * "don't show again" only silences the CURRENT timetable — a changed
 * timetable brings the guide back automatically. */
/* v3.5 — THE GUIDE, RESTRUCTURED THE WAY THE SCHOOL ASKED:
 *   SYNC guide  = install the app (Android / iPhone) FIRST, then the
 *                 sync steps — one continuous next-next flow;
 *   REMOVE guide = exactly TWO steps: 1) remove the sync (the remove
 *                 page deletes every tagged event), 2) remove the
 *                 access (Google permissions) — with real buttons that
 *                 DO each step, not just describe it.
 * Each guide loads its OWN screenshots from its own folder (any number
 * of shots, managed independently):
 *   guide/install-android/1..N.*  → the ANDROID install steps (per-device
 *                                   folders, exactly as the school asked)
 *   guide/install-iphone/1..N.*   → the IPHONE install steps
 *   guide/sync/1..N.*             → the sync steps (legacy shots/sync still work)
 * When a folder is missing every step keeps its built-in drawn mock. */
const CAL_SYNC_STEPS = [
  { k: 'wzInstallAnd', mk: 'installAnd', sec: 'installAnd' },
  { k: 'wzInstallIos', mk: 'installIos', sec: 'installIos' },
  { k: 'wz1', mk: 'sched', sec: 'sync' },
  { k: 'wz2', mk: 'sync' },
  { k: 'wz3', mk: 'review' },
  { k: 'wz4', mk: 'account' },
  { k: 'wz5', mk: 'unverified' },
  /* v4.0.4 — the REAL Google flow has TWO warning screens:
   * 5 = «app Unverified» (pre-consent) · 6 = «hasn't verified» (advanced
   * panel with the unsafe link) · 7 = the permissions consent screen.
   * Eleven real screenshots now map 1:1 to these steps. */
  { k: 'wzAdv', mk: 'warn' },
  { k: 'wz6', mk: 'allow' },
  { k: 'wz7', mk: 'confirm' },
  { k: 'wz7load', mk: 'load' },
  { k: 'wz8', mk: 'done' },
  { k: 'wz9', mk: 'banner' }
];
CAL_SYNC_STEPS.forEach((s2, i2) => { if (!s2.sec) s2.sec = 'sync'; });
let calSyncWizIdx = 0;
/* ── v2.12 — REAL SCREENSHOTS FROM THE /screenshots/ FOLDER ──────────
 * Put the real manual-sync screenshots next to index.html in a folder
 * named `screenshots` (also accepted: `shots`), named 1.jpg, 2.jpg, 3.jpg
 * … (jpg / jpeg / png / webp). Wizard step N shows screenshots/N.* when
 * the file exists; when the folder is missing every step keeps its
 * built-in drawn mock, so the guide always works. There is no manifest
 * to maintain: the files are probed once per page load (1, 2, 3 … stops
 * at the first missing number). */
const CAL_SHOT_DIRS = ['shots/sync/', 'screenshots/', 'shots/'];
const CAL_SHOT_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'JPG', 'PNG'];
const CAL_SHOT_MAX = 20;
let calShotList = null;
let calShotPromise = null;
/* v4.0.3 — per-GUIDE shot lists: the install guide now reads TWO device
 * folders (Android / iPhone) exactly like the school asked — each device
 * step shows its OWN folder's real screenshots as a strip. The remove
 * section is gone: removing is the helper's staged page now. */
const CAL_SHOT_SECTIONS = {
  installAnd: { dirs: ['guide/install-android/', 'shots/install-android/', 'install-android/', 'guide/install/', 'shots/install/'], list: null, promise: null },
  installIos: { dirs: ['guide/install-iphone/', 'shots/install-iphone/', 'install-iphone/', 'guide/install/', 'shots/install/'], list: null, promise: null },
  sync:    { dirs: ['guide/sync/', 'shots/sync/', 'screenshots/', 'shots/'], list: null, promise: null }
};
function calShotProbe(url) {
  return new Promise((resolve) => {
    const ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ok);
    };
    const timer = setTimeout(() => { try { if (ctl) ctl.abort(); } catch (e) {} done(false); }, 5000);
    const check = (r) => {
      const ct = String(r.headers.get('content-type') || '').toLowerCase();
      return !!r.ok && !/text\/html/.test(ct);
    };
    try {
      fetch(url, { method: 'HEAD', cache: 'force-cache', signal: ctl ? ctl.signal : undefined })
        .then((r) => {
          if ((r.status === 405 || r.status === 501) && !settled) {
            try {
              fetch(url, { cache: 'force-cache' }).then((r2) => done(check(r2))).catch(() => done(false));
              return;
            } catch (eR) {}
          }
          done(check(r));
        })
        .catch(() => done(false));
    } catch (e) { done(false); }
  });
}
async function calShotFindAll() {
  let dir = '', ext = '';
  const urls = [];
  for (const d of CAL_SHOT_DIRS) {
    for (const e of CAL_SHOT_EXTS) {
      if (await calShotProbe(d + '1.' + e)) { dir = d; ext = e; urls.push(d + '1.' + e); break; }
    }
    if (urls.length) break;
  }
  if (!urls.length) return urls;
  for (let i = 2; i <= CAL_SHOT_MAX; i++) {
    let hit = '';
    const order = [ext].concat(CAL_SHOT_EXTS.filter((e) => e !== ext));
    for (const e of order) {
      const u = dir + i + '.' + e;
      if (await calShotProbe(u)) { hit = u; ext = e; break; }
    }
    if (!hit) break;
    urls.push(hit);
  }
  return urls;
}
/* v3.5 — probe ONE guide section's own folder chain */
async function calShotFindAllIn(dirs) {
  let dir = '', ext = '';
  const urls = [];
  for (const d of (dirs || [])) {
    for (const e of CAL_SHOT_EXTS) {
      if (await calShotProbe(d + '1.' + e)) { dir = d; ext = e; urls.push(d + '1.' + e); break; }
    }
    if (urls.length) break;
  }
  if (!urls.length) return urls;
  for (let i = 2; i <= CAL_SHOT_MAX; i++) {
    let hit = '';
    const order = [ext].concat(CAL_SHOT_EXTS.filter((e) => e !== ext));
    for (const e of order) {
      const u = dir + i + '.' + e;
      if (await calShotProbe(u)) { hit = u; ext = e; break; }
    }
    if (!hit) break;
    urls.push(hit);
  }
  return urls;
}
async function calShotsSection(sec) {
  const cfgS = CAL_SHOT_SECTIONS[sec] || CAL_SHOT_SECTIONS.sync;
  if (cfgS.list) return cfgS.list;
  if (!cfgS.promise) {
    cfgS.promise = calShotFindAllIn(cfgS.dirs)
      .then((l) => { cfgS.list = l || []; return cfgS.list; })
      .catch(() => { cfgS.list = []; return cfgS.list; });
  }
  return cfgS.promise;
}
function calShotsEnsure() {
  if (calShotList) return Promise.resolve(calShotList);
  if (!calShotPromise) {
    calShotPromise = calShotFindAll()
      .then((list) => { calShotList = list || []; return calShotList; })
      .catch(() => { calShotList = []; return calShotList; });
  }
  return calShotPromise;
}
/* v4.0.3 — a DEVICE install step shows its whole folder (the real
 * screenshots) as a horizontal snap-scroll strip, each frame numbered */
function calShotsStrip(list) {
  const imgs = (list || []).map((u, i) =>
    '<a class="wiz-shot" href="' + escapeHtml(u) + '" target="_blank" rel="noopener" title="' + escapeHtml(t('wizShotOpen')) + '">' +
      '<span class="wiz-shot-n">' + (i + 1) + '</span>' +
      '<img src="' + escapeHtml(u) + '" alt="' + escapeHtml(t('wizStep', { n: String(i + 1), m: String((list || []).length) })) + '" loading="lazy">' +
    '</a>').join('');
  return '<div class="wiz-strip">' + imgs + '</div>';
}
function calSyncWizardMock(kind) {
  const btnRow = (label, hi) => '<div class="mk-btn' + (hi ? ' mk-hi' : '') + '">' + label + '</div>';
  const g = LANG === 'ar';
  const L = {
    /* v3.5 — INSTALL THE APP (Android): the ⋮ menu → Add to Home screen */
    installAnd: '<div class="mk-gtitle">🤖 ' + (g ? 'ثبّت التطبيق — Android' : 'Install the app — Android') + '</div>' +
          '<div class="mk-note">' + (g ? 'افتح rlsschools.github.io في Chrome' : 'Open rlsschools.github.io in Chrome') + '</div>' +
          '<div class="mk-btn">⋮ ' + (g ? 'قائمة Chrome' : 'Chrome menu') + '</div>' +
          '<div class="mk-btn mk-hi">📲 ' + (g ? 'إضافة إلى الشاشة الرئيسية ← تثبيت' : 'Add to Home screen → Install') + '</div>',
    /* v3.5 — INSTALL THE APP (iPhone): Safari share → Add to Home Screen */
    installIos: '<div class="mk-gtitle">🍎 ' + (g ? 'ثبّت التطبيق — iPhone' : 'Install the app — iPhone') + '</div>' +
          '<div class="mk-note">' + (g ? 'افتح rlsschools.github.io في Safari' : 'Open rlsschools.github.io in Safari') + '</div>' +
          '<div class="mk-btn">⎋ ' + (g ? 'زر المشاركة' : 'the Share button') + '</div>' +
          '<div class="mk-btn mk-hi">➕ ' + (g ? 'إضافة إلى الشاشة الرئيسية' : 'Add to Home Screen') + '</div>',
    sched: btnRow(g ? 'إرسال ملفات' : 'Send files') + btnRow(g ? 'بوابة المدرسة' : 'School portal') + btnRow(g ? 'منبّهات الحصص والإعدادات' : 'Class alarms & settings', 1),
    /* v4.0.3 — no chip row anymore: the three numbers are edited on the
     * sync page itself, so the drawn mock says exactly that */
    sync: '<div class="mk-note">' + (g ? 'آخر مزامنة: ١٢ ديسمبر' : 'Last sync: Dec 12') + '</div>' +
          '<div class="mk-note">' + (g ? 'الأرقام الثلاثة تُعدَّل في صفحة المزامنة قبل التأكيد' : 'The three numbers are edited on the sync page, before Confirm') + '</div>' +
          '<div class="mk-btn mk-hi">📅 ' + (g ? 'مزامنة التقويم الآن' : 'Sync calendar now') + '</div>',
    review: '<div class="mk-note mk-strong">✓ ' + (g ? 'التنبيه: 10 دقائق قبل كل حصة' : 'Reminder: 10 min before each class') + '</div>' +
            '<div class="mk-note mk-strong">🗓️ ' + (g ? 'المدة: 16 أسبوعًا' : 'Duration: 16 weeks') + '</div>' +
            '<div class="mk-note">' + (g ? 'تُضاف الحصص إلى تقويم RLS Smart Timetable' : 'Classes go into the RLS Smart Timetable calendar') + '</div>' +
            '<div class="mk-btn mk-hi">🚀 ' + (g ? 'فتح صفحة Google ومواصلة المزامنة' : 'Open the Google page & continue') + '</div>',
    account: '<div class="mk-gtitle">' + (g ? 'اختر حسابًا' : 'Choose an account') + '</div>' +
             '<div class="mk-note">' + (g ? 'للمتابعة إلى «RLS Smart Timetable»' : 'to continue to RLS Smart Timetable') + '</div>' +
             /* v4.0.3 — THE FIRST ACCOUNT is the highlighted one now */
             '<div class="mk-acc mk-hi"><span class="mk-av">A</span> <span dir="ltr">teacher@gmail.com</span></div>' +
             '<div class="mk-acc"><span class="mk-av mk-av2">S</span> <span dir="ltr">school.teacher@gmail.com</span></div>' +
             '<div class="mk-acc"><span class="mk-av mk-av3">＋</span> ' + (g ? 'إضافة حساب آخر' : 'Add another account') + '</div>',
    /* v2.7.0/v4.0.4 — the unverified PRE-consent screen: real flow step 5 */
    unverified: '<div class="mk-gtitle">⚠️ ' + (g ? 'Al-Rasheed Smart Timetable (غير موثّق)' : 'Al-Rasheed Smart Timetable (Unverified)') + '</div>' +
                '<div class="mk-note">' + (g ? 'طبيعي لتطبيق المدرسة — لا شيء يعمل بدون كودك' : 'Normal for a school app — nothing runs without your code') + '</div>' +
                '<div class="mk-btn">' + (g ? 'إلغاء' : 'Cancel') + '</div>' +
                '<div class="mk-btn mk-hi">' + (g ? 'متابعة / مراجعة الأذونات' : 'Continue / Review permissions') + '</div>',
    warn: '<div class="mk-gtitle">⚠️ ' + (g ? 'Google لم يوثّق هذا التطبيق' : 'Google has not verified this app') + '</div>' +
          '<div class="mk-note">' + (g ? 'إذا لم تظهر لك هذه الشاشة، تجاوز هذه الخطوة.' : 'If you do not see this screen, skip this step.') + '</div>' +
          '<div class="mk-btn">' + (g ? 'إلغاء' : 'Cancel') + '</div>' +
          '<div class="mk-btn">' + (g ? 'متقدّم ←' : 'Advanced →') + '</div>' +
          '<div class="mk-btn mk-hi">' + (g ? 'الانتقال إلى صفحة المزامنة (غير آمن)' : 'Go to the sync page (unsafe)') + '</div>',
    allow: '<div class="mk-gtitle">' + (g ? 'حدّد ما يمكن لـ Al-Rasheed Smart Timetable الوصول إليه' : 'Select what Al-Rasheed Smart Timetable can access') + '</div>' +
           '<div class="mk-scope"><span class="mk-av mk-av2">📅</span> ' + (g ? 'رؤية وتعديل وإنشاء وحذف التقويمات التي أنشأها التطبيق' : 'Make secondary Google calendars and see, create, change and delete events on them') + '</div>' +
           '<div class="mk-scope"><span class="mk-av">✉️</span> ' + (g ? 'الاتصال بخدمة خارجية — رؤية تفاصيل الوصول' : 'Connect to an external service — see access details') + '</div>' +
           '<div class="mk-note">' + (g ? 'هذا هو تقويم «RLS Smart Timetable» الذي ينشئه التطبيق لحصصك فقط — لا تقويماتك الأخرى' : 'Only the “RLS Smart Timetable” calendar this app creates for your classes — not your other calendars') + '</div>' +
           '<div class="mk-btn">' + (g ? 'إلغاء' : 'Cancel') + '</div>' +
           '<div class="mk-btn mk-hi">' + (g ? 'متابعة — مع بقاء Select all معلَّمًا' : 'Continue — keep Select all ticked') + '</div>',
    confirm: '<div class="mk-brand">📅</div><div class="mk-gtitle">' + (g ? 'مزامنة جدولك مع Google Calendar' : 'Sync your timetable to Google Calendar') + '</div>' +
             '<div class="mk-note"><b dir="ltr">school.teacher@gmail.com</b></div>' +
             '<div class="mk-note">⏰ ' + (g ? 'عدّل الأرقام الثلاثة ثم أكّد' : 'Edit the three numbers, then confirm') + '</div>' +
             '<div class="mk-btn mk-hi">' + (g ? 'تأكيد ومزامنة التقويم ←' : 'Confirm & sync calendar →') + '</div>',
    /* v4.0.3 — the LOADING screen is a step of its own now */
    load: '<div class="mk-brand">⏳</div><div class="mk-gtitle">' + (g ? 'جارٍ تنفيذ المزامنة…' : 'Syncing…') + '</div>' +
          '<div class="mk-note">' + (g ? 'قد تستغرق المزامنة من ٣ إلى ٥ دقائق — لا تغلق الصفحة' : 'The sync takes about 3–5 minutes — keep the tab open') + '</div>',
    done: '<div class="mk-ok">✓</div><div class="mk-gtitle">' + (g ? 'تمت المزامنة بنجاح' : 'Synced successfully') + '</div>' +
          '<div class="mk-note">' + (g ? 'سلاسل الحصص أضيفت إلى تقويم «RLS Smart Timetable»' : 'Class series added to the "RLS Smart Timetable" calendar') + '</div>',
    banner: '<div class="mk-note mk-warncol">📅 ' + (g ? 'جدولك تغيّر — أعد مزامنة التقويم' : 'Your timetable changed — re-sync the calendar') + '</div>' +
            '<div class="mk-btn mk-hi">📅 ' + (g ? 'مزامنة الآن' : 'Sync now') + '</div>'
  };
  return '<div class="mk"><div class="mk-top">Google · ' + (LANG === 'ar' ? 'RLS' : 'RLS Uploader') + '</div><div class="mk-body">' + L[kind] + '</div></div>';
}
function calSyncWizard() {
  if ($('wizOv')) return;
  calSyncWizIdx = 0;
  const ov = document.createElement('div');
  ov.id = 'wizOv';
  ov.className = 'ms-ov';
  const card = document.createElement('div');
  card.className = 'ms-card';
  card.innerHTML =
    '<div class="ms-hd">' +
      '<svg class="ic"><use href="#i-cal"/></svg>' +
      '<b style="flex:1">' + escapeHtml(t('wizTitle')) + '</b>' +
      '<button id="wizClose" class="bclose" type="button">✕</button>' +
    '</div>' +
    '<div class="wiz-count" id="wizCount"></div>' +
    '<div class="wiz-body">' +
      '<div id="wizShot"></div>' +
      '<div id="wizTtl" class="wiz-ttl"></div>' +
      '<div id="wizTxt" class="wiz-txt"></div>' +
    '</div>' +
    '<div class="wiz-dots" id="wizDots"></div>' +
    '<div class="ms-foot">' +
      '<button id="wizBack" class="btn2" type="button" style="flex:1">' + escapeHtml(t('wizBack')) + '</button>' +
      '<button id="wizNext" class="btn2 primary" type="button" style="flex:1.4">' + escapeHtml(t('wizNext')) + '</button>' +
    '</div>' +
    '<div class="ms-foot" style="margin-top:2px">' +
      '<button id="wizSync" class="btn2 primary" type="button" style="flex:1.6"><svg class="ic"><use href="#i-cal"/></svg> ' + escapeHtml(t('calSyncNow')) + '</button>' +
      '<button id="wizDont" class="btn2" type="button" style="flex:1">' + escapeHtml(t('wizDont')) + '</button>' +
    '</div>';
  ov.appendChild(card);
  document.body.appendChild(ov);
  const paint = () => {
    const s = CAL_SYNC_STEPS[calSyncWizIdx];
    const shot = $('wizShot');
    if (shot) {
      /* v4.0.3 — each step reads ITS OWN screenshots: the ANDROID install
       * step shows guide/install-android/, the IPHONE step shows
       * guide/install-iphone/ (both as a numbered strip), every sync step
       * shows guide/sync/ shot N (legacy shots/sync still works).
       * No real screenshot → the drawn mock. */
      let real = '';
      try {
        if (s.sec === 'installAnd' || s.sec === 'installIos') {
          const cfgD = CAL_SHOT_SECTIONS[s.sec];
          real = (cfgD.list && cfgD.list.length) ? cfgD.list.slice() : '';
        } else {
          let kS = 0;
          for (let z = 0; z < calSyncWizIdx; z++) if (CAL_SYNC_STEPS[z].sec === 'sync') kS++;
          real = (CAL_SHOT_SECTIONS.sync.list && CAL_SHOT_SECTIONS.sync.list[kS]) || '';
        }
      } catch (eSec) { real = ''; }
      if (Array.isArray(real)) {
        shot.innerHTML = calShotsStrip(real);
      } else if (real) {
        shot.innerHTML =
          '<a class="wiz-real" href="' + escapeHtml(real) + '" target="_blank" rel="noopener" title="' + escapeHtml(t('wizShotOpen')) + '">' +
            '<img src="' + escapeHtml(real) + '" alt="' + escapeHtml(t('wizStep', { n: String(calSyncWizIdx + 1), m: String(CAL_SYNC_STEPS.length) })) + '" loading="lazy">' +
          '</a>';
      } else {
        shot.innerHTML = calSyncWizardMock(s.mk);
      }
    }
    const ttl = $('wizTtl'); if (ttl) ttl.textContent = t(s.k + 'T');
    const txt = $('wizTxt'); if (txt) txt.textContent = t(s.k + 'X');
    const cnt = $('wizCount'); if (cnt) cnt.textContent = t('wizStep', { n: String(calSyncWizIdx + 1), m: String(CAL_SYNC_STEPS.length) });
    const dots = $('wizDots');
    if (dots) dots.innerHTML = CAL_SYNC_STEPS.map((x, i) => '<span class="wiz-dot' + (i === calSyncWizIdx ? ' on' : '') + '"></span>').join('');
    const back = $('wizBack'); if (back) back.style.visibility = calSyncWizIdx === 0 ? 'hidden' : '';
    const next = $('wizNext');
    if (next) {
      next.innerHTML = calSyncWizIdx === CAL_SYNC_STEPS.length - 1 ? escapeHtml(t('wizFinish')) : escapeHtml(t('wizNext'));
      next.classList.toggle('primary', calSyncWizIdx !== CAL_SYNC_STEPS.length - 1);
    }
  };
  paint();
  /* v2.12/v3.5/v4.0.3 — probe ALL guide folders in the background; repaint when found */
  try {
    Promise.all([calShotsSection('installAnd'), calShotsSection('installIos'), calShotsSection('sync')]).then((lists) => {
      const any = (lists || []).some((l) => l && l.length);
      if (any && $('wizOv')) paint();
    });
  } catch (eShots) {}
  $('wizClose').addEventListener('click', () => { try { ov.remove(); } catch (e) {} });
  ov.addEventListener('click', (e2) => { if (e2.target === ov) { try { ov.remove(); } catch (e) {} } });
  $('wizBack').addEventListener('click', () => { if (calSyncWizIdx > 0) { calSyncWizIdx--; paint(); } });
  $('wizNext').addEventListener('click', () => {
    if (calSyncWizIdx < CAL_SYNC_STEPS.length - 1) { calSyncWizIdx++; paint(); }
    else { try { ov.remove(); } catch (e) {} }
  });
  $('wizSync').addEventListener('click', () => { try { ov.remove(); } catch (e) {} try { calSyncOpen(); } catch (eS) {} });
  $('wizDont').addEventListener('click', () => {
    calSyncWizDismiss();
    appLog('info', 'calendar sync wizard: dismissed (don\'t show again)');
    try { ov.remove(); } catch (e) {}
    toast(t('wizDontDone'), 'ok');
  });
}
/* the auto-shower: called when the SCHEDULE opens — shows the wizard at
 * most once a day, only when there is something to tell (never synced,
 * or the timetable changed and a re-sync is due). "Don't show again"
 * silences only the CURRENT timetable — a changed timetable re-enables
 * the guide. Manual reopen is always available (calSyncWizardOpen). */
/* v4.1.0 — calSyncWizardMaybe() is GONE: the app NEVER auto-opens the
 * sync guide popup again — not on the first sync, not on a re-sync.
 * The teacher opens the guide from «دليل المزامنة» (sync guide) when he
 * WANTS it; the one-click re-sync button carries everything else. */
/* v2.7.1: the guide button — reopen the steps ANYTIME, even after
 * "don't show again" (dismissed guides never lock the manual entry) */
function calSyncWizardOpen() {
  try {
    const old = $('wizOv');
    if (old) old.remove();
  } catch (e0) {}
  try { calSyncWizard(); } catch (eWz) {}
}
/* ── v3.5/v4.0.3 — THE REMOVE PATH («إزالة المزامنة») ────────────────────
 * The in-app remove guide is GONE: the ONE remove entry opens the
 * helper's staged remove page — one page, TWO steps in order
 * (1 · امسح المزامنة → 2 · افصل وصول Google), each step a REAL button
 * that executes on that page, step 2 unlocked after step 1. Nothing is
 * duplicated in the app anymore. calSyncRemove() below is that entry. */
const ICS_DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];   /* RRULE BYDAY codes, Sunday-first */
/* ── the alarm sessions, built from the SAVED timetable (what the teacher
 *    sees in “My schedule”) and enriched with the school's rule set ── */
function ttAlarmSessions() {
  const cache = ttCacheGet();
  /* v2.0.0: no saved timetable is no longer a hard stop — a special
   * teacher with only duty classes still gets their calendar file. */
  const ttId = String((cache ? cache.id : notifTeacherId()) || '');
  const now = new Date();
  const base = new Date(); base.setHours(0, 0, 0, 0);
  const term = calTermEnd();
  const list = [];
  ((cache && cache.days) || []).forEach((d) => {
    const dayNum = Number(d.dayNum);
    if (isNaN(dayNum) || dayNum < 0 || dayNum > 6) return;
    (d.sessions || []).forEach((s) => {
      const mm = /^(\d{1,2}):(\d{2})$/.exec(String(s.time || ''));
      if (!mm) return;
      const off = (dayNum - base.getDay() + 7) % 7;
      let start = new Date(base.getFullYear(), base.getMonth(), base.getDate() + off, Number(mm[1]), Number(mm[2]), 0, 0);
      if (start.getTime() <= now.getTime()) start = new Date(base.getFullYear(), base.getMonth(), base.getDate() + off + 7, Number(mm[1]), Number(mm[2]), 0, 0);
      const matched = calMatchForSession(s, dayNum);
      const shift = calShiftFor(matched);
      const dur = matched && Number(matched.durationMinutes) > 0 ? Number(matched.durationMinutes) : 40;
      const subj = (LANG === 'ar') ? (s.subjectAr || s.subject || (matched ? matched.subjectName : '') || '') : (s.subject || (matched ? matched.subjectName : '') || s.subjectAr || '');
      const cls = s['class'] || (matched ? matched.classId : '') || '';
      const breakNote = (matched && matched.afterBreak && matched.postBreakNote) ? String(matched.postBreakNote) : '';
      const dayCode = ICS_DAYS[dayNum];
      const uid = 'tt-' + (ttId.replace(/[^A-Za-z0-9_-]/g, '') || 't') + '-' +
                  String(cls || 'x').replace(/[^A-Za-z0-9_-]/g, '') + '-' + dayCode + '-' +
                  Number(mm[1]) + '-' + Number(mm[2]) + '@rls-uploader';
      list.push({ dayNum: dayNum, time: s.time, subj: subj, cls: cls, shift: shift, dur: dur,
                  breakNote: breakNote, breakEarly: matched && matched.afterBreak ? Number(matched.breakEarlyMin) || 0 : 0,
                  start: start, uid: uid, contact: '', contactPhone: '' });
    });
  });
  /* v1.9.0 — the special teacher's DUTY classes ride in the calendar file
   * too: same alarm rules, class teacher's name + phone in the description.
   * A class+time the teacher already teaches is enriched, never duplicated. */
  const ownIdx = {};
  list.forEach((a) => { ownIdx[a.dayNum + '|' + a.time + '|' + a.cls] = a; });
  specialDutyList().forEach((s) => {
    const hit = ownIdx[s.dayNum + '|' + s.time + '|' + s.cls];
    if (hit) {
      if (s.teacherName && !hit.contact) hit.contact = s.teacherName;
      if (s.phone && !hit.contactPhone) hit.contactPhone = s.phone;
      return;
    }
    const mm = /^(\d{1,2}):(\d{2})$/.exec(s.time);
    if (!mm || s.dayNum < 0 || s.dayNum > 6) return;
    const off = (s.dayNum - base.getDay() + 7) % 7;
    let start = new Date(base.getFullYear(), base.getMonth(), base.getDate() + off, Number(mm[1]), Number(mm[2]), 0, 0);
    if (start.getTime() <= now.getTime()) start = new Date(base.getFullYear(), base.getMonth(), base.getDate() + off + 7, Number(mm[1]), Number(mm[2]), 0, 0);
    const uid = 'sp-' + (ttId.replace(/[^A-Za-z0-9_-]/g, '') || 't') + '-' +
                String(s.cls || 'x').replace(/[^A-Za-z0-9_-]/g, '') + '-' + ICS_DAYS[s.dayNum] + '-' +
                Number(mm[1]) + '-' + Number(mm[2]) + '@rls-uploader';
    const a = { dayNum: s.dayNum, time: s.time,
                subj: (LANG === 'ar') ? (s.subjectAr || s.subject || '') : (s.subject || s.subjectAr || ''),
                cls: s.cls,
                shift: calShiftFor({ afterBreak: s.afterBreak, breakEarlyMin: s.breakEarlyMin, breakName: s.breakName }),
                dur: s.durationMinutes || 40,
                breakNote: s.postBreakNote || '', breakEarly: s.afterBreak ? (s.breakEarlyMin || 0) : 0,
                start: start, uid: uid,
                contact: s.teacherName || '', contactPhone: s.phone || '' };
    list.push(a);
    ownIdx[s.dayNum + '|' + s.time + '|' + s.cls] = a;
  });
  list.sort((a, b) => a.dayNum - b.dayNum || _ttMin(a.time) - _ttMin(b.time));
  return list;
}
/* v4.1.0 — THE ICS ENGINE IS GONE (icsEsc · icsFold · icsStamp · icsUtc ·
 * calCancelStubs · ttBuildIcsFrom · ttBuildIcs · icsDeliver ·
 * ttExportIcs/Update/Remove): the school no longer uses ANY .ics file —
 * the real Google sync is the ONE calendar integration. The alarm
 * session list (ttAlarmSessions) stays: the sync flow + the calendar
 * settings screen still count the classes from it. */
/* ── v2.1.0 — THE CALENDAR SETTINGS SCREEN (was: the "confirm" modal) ──
 * The old calendar modal was a wall of text — the user asked for THE
 * SETTINGS with simple details instead. It is now a real settings
 * screen, one block per thing, same design system as the rest:
 *   1) Add ALL classes (the one-tap file);
 *   2) REMINDER BEFORE CLASS — the teacher's three numbers (normal /
 *      after the prayer break / after a normal break), editable here;
 *   3) REPEAT UNTIL — weeks or a date, editable right here;
 *   4) a one-line summary that always reflects the current settings;
 *   5) Update alarms (when the timetable changed) + Remove all.
 * Both settings blocks save to the SAME keys as the Settings card, so
 * the two places can never disagree. ── */
function gcalModal() {
  if ($('gcOv')) return;
  const ov = document.createElement('div');
  ov.id = 'gcOv'; ov.className = 'ms-ov';
  const card = document.createElement('div');
  card.className = 'ms-card';
  const alarm = ttAlarmSessions();
  const n = alarm.length;
  const lead = remLeadGet();
  const term = calTermEnd();
  const fmtD = (d) => d.toLocaleDateString(LANG === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  /* v4.1.0 — the legacy ICS block + its hint/stale vars are GONE */
  /* the one-line summary — always the CURRENT three numbers + term end */
  const summary = () => {
    const el = $('gcSummary');
    if (!el) return;
    const a2 = ttAlarmSessions();
    if (!a2.length) { el.style.display = 'none'; return; }
    const L = remLeadGet();
    el.textContent = t('calRules', { r: String(L.normal), p: String(L.prayer), b: String(L.brk), d: fmtD(calTermEnd().end) });
    el.style.display = 'block';
  };
  card.innerHTML =
    '<div class="ms-hd">' +
      '<svg class="ic"><use href="#i-cal"/></svg>' +
      '<b style="flex:1">' + escapeHtml(t('gcalHd')) + '</b>' +
      '<button id="gcClose" class="bclose" type="button">✕</button>' +
    '</div>' +
    '<div class="ms-list">' +
      (n
        ? '<div class="gc-count">' + escapeHtml(t('gcalCount', { n: String(n) })) + '</div>' +
          /* v2.7.0 — THE SYNC BOX: the real calendar integration. Status,
             prefs (reminder minutes), sync now, full remove. The old
             ICS-file buttons moved to a legacy block at the bottom. */
          '<div class="gc-set">' +
            '<div class="gc-set-hd">' + escapeHtml(t('calSyncHd')) + '</div>' +
            '<div class="set-note" id="gcSyncStat" style="display:none;font-weight:700;color:var(--gn)">' + escapeHtml(calSyncStatusText() || '') + '</div>' +
            (calSyncStale()
              ? '<div class="set-note" id="gcSyncStaleWrap" style="display:block;color:var(--or);font-weight:700;margin-top:4px">⏰ ' + escapeHtml(t('calSyncStaleLine')) + '</div>'
              : '') +
            '<div class="chips" id="gcRemChips" style="display:none"></div>' +
            '<div class="set-note" style="margin-top:6px">' + escapeHtml(t('calSyncRemNote3')) + '</div>' +
            '<button id="gcSyncNow" class="btn2 primary" type="button" style="width:100%;margin-top:8px"><svg class="ic"><use href="#i-cal"/></svg> ' + escapeHtml(t('calSyncNow')) + '</button>' +
            '<button id="gcWiz" class="btn2" type="button" style="width:100%;margin-top:8px"><svg class="ic"><use href="#i-book"/></svg> ' + escapeHtml(t('wizGuide')) + '</button>' +
            /* v4.0.3 — ONE remove entry: opens the helper's staged page
               (step 1 remove the sync → step 2 disconnect Google). The
               old in-app two-button guide is gone — nothing duplicated. */
            '<button id="gcRmEntry" class="btn2" type="button" style="width:100%;margin-top:8px"><svg class="ic"><use href="#i-trash"/></svg> ' + escapeHtml(t('calSyncRemoveEntry')) + '</button>' +
            '<div class="set-note" style="margin-top:6px">' + escapeHtml(t('calSyncNote')) + '</div>' +
          '</div>' +
          /* v4.0.3 — REMOVED: the «ذكرني قبل الحصة» editor block. The three
             numbers are edited on the SYNC PAGE now (the helper's
             «تنبيهات الحصص» boxes before Confirm) — one place only, and
             the server remembers them per teacher.
             v4.0.4 — REMOVED also the «مدة تكرار الحصص» editor: the
             calendar range is a school-level setting; the saved (or
             default) range rides silently — nothing for the teacher to
             worry about here. */
          '<div class="set-note" id="gcSummary" style="font-weight:700">' + escapeHtml(t('calRules', {
            r: String(lead.normal), p: String(lead.prayer), b: String(lead.brk), d: fmtD(term.end)
          })) + '</div>' +
          /* v2.6.3 — remove ALL test notifications: cancels the pending
             offline-reminder test, clears its saved fire time and closes
             every notification carrying the test tag (incl. triggered) */
          '<button id="gcTestClear" class="btn2" type="button" style="width:100%;margin-top:8px"><svg class="ic"><use href="#i-trash"/></svg> ' + escapeHtml(t('calTestClearBtn')) + '</button>' +
          '<div class="set-note">' + escapeHtml(t('calTestClearNote')) + '</div>'
        : '<div class="empty">' + escapeHtml(t('gcalNone')) + '</div>' +
          /* v2.6.3: the test-notify cleanup is reachable even with no
             alarm sessions yet */
          '<button id="gcTestClear" class="btn2" type="button" style="width:100%;margin-top:10px"><svg class="ic"><use href="#i-trash"/></svg> ' + escapeHtml(t('calTestClearBtn')) + '</button>'
      ) +
    '</div>';
  ov.appendChild(card);
  document.body.appendChild(ov);
  $('gcClose').addEventListener('click', () => { try { ov.remove(); } catch (e) {} });
  ov.addEventListener('click', (eO) => { if (eO.target === ov) { try { ov.remove(); } catch (e) {} } });
  /* v4.1.0 — the old gcEasy/gcUpd/gcRemove ICS listeners are GONE with
   * the file path; the sync box above is the ONE integration. */
  /* v2.6.3 — remove ALL test notifications: cancel the pending offline
   * test, clear its saved fire time and close every test-tagged
   * notification (the toast confirms even when nothing was armed) */
  const tclrBtn = $('gcTestClear');
  if (tclrBtn) tclrBtn.addEventListener('click', () => {
    try { remTestCancel(); } catch (eTc) {}
    try { remTestClearStorage(); remTestRender(); } catch (eTs) {}
    try { toast(t('calTestClearDone'), 'ok'); } catch (eTt) {}
  });
  /* v2.7.0 — the sync box: sync now (opens the helper with the prefs).
   * v4.0.3 — ONE remove entry (the helper's staged two-step page) —
   * the old in-app remove guide is retired. */
  const syncNowBtn = $('gcSyncNow');
  if (syncNowBtn) syncNowBtn.addEventListener('click', () => { try { calSyncOpen(syncNowBtn); } catch (eSy) {} });
  /* v2.7.1 — دليل الخطوات مصورًا: the screenshot guide, reopenable */
  const wizBtn = $('gcWiz');
  if (wizBtn) wizBtn.addEventListener('click', () => { try { calSyncWizardOpen(); } catch (eWz2) {} });
  /* v4.0.3 — إزالة المزامنة: the helper page does both steps (in order) */
  const rmEntryBtn = $('gcRmEntry');
  if (rmEntryBtn) rmEntryBtn.addEventListener('click', () => { try { calSyncRemove(); } catch (eRm3) {} });
  try { renderCalSyncStatus(); } catch (eRs) {}
  if (!n) return;
  /* v4.0.4 — the repeat-range editor is GONE (school-level setting;
   * the saved/default range rides silently with every sync) */
  summary();
}


function ttRemindText() {
  const rem = ttRemGet();
  const n = rem && rem.list ? rem.list.length : 0;
  if (!n) {
    return notifIsOn() ? t('remNone') : t('remOff');
  }
  return t(ttTriggersSupported() ? 'remTrig' : 'remOpen', { n: String(n) });
}
function ttRenderRemindLine() {
  const txt = ttRemindText();
  const h = $('notifRemindLine');
  if (h) {
    h.innerHTML = '<svg class="ic"><use href="#i-clock"/></svg><span>' + escapeHtml(txt) + '</span>';
    h.style.display = 'flex';
  }
  const s = $('ttRemindLineS');
  if (s) { s.textContent = txt; s.style.display = 'block'; }
}
/* re-arm whenever the app comes back to the foreground (times moved on) */
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    try { ttRemTick(); } catch (eV0) {}
    try { ttScheduleLocalReminders(); } catch (eV) {}
    try { notifRefreshLive(); } catch (eV1) {}
    try { remTestRestore(); } catch (eV2) {}
    /* v1.5.3: the browser drops the wake lock when the app hides —
     * re-request it while a self-test is still pending */
    try { const rt = remTestGet(); if (rt && rt.ts > Date.now()) remWakeOn(); } catch (eV3) {}
  }
});
/* v1.5.2: keep BOTH channels armed without user help — re-arm when the
 * internet comes back (OneSignal may need a fresh identity sync) and
 * every 10 minutes while the app is open (crossed midnight, timetable
 * edited, timers throttled by the OS…). All local work, no network. */
window.addEventListener('online', () => {
  try { ttScheduleLocalReminders(); } catch (eO1) {}
});
setInterval(() => {
  try { ttScheduleLocalReminders(); } catch (eI1) {}
}, 10 * 60000);

/* ── v1.5.3 — GUARANTEED-VISIBLE REMINDER FIRE ────────────────────────
 * The old timer only called `new Notification()` and silently gave up on
 * any device where the constructor is missing or the OS swallowed it
 * (iPhone Safari tabs, frozen Android tabs, permission edge cases) — that
 * is the "nothing happens" the user saw. Now every fire goes through
 * remFireNow(), which escalates through THREE layers:
 *   1. page-level Notification (all normal browsers),
 *   2. service-worker showNotification (installed iOS web app, Android
 *      edge cases — the SW path works wherever a registration exists),
 *   3. ALWAYS: an in-app alarm banner + vibration (+ chime for the test)
 *      — something the user physically SEES even when the OS delivered
 *      nothing. */
let remAudioCtx = null;
function remAudioUnlock() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!remAudioCtx) remAudioCtx = new AC();
    if (remAudioCtx.state === 'suspended') remAudioCtx.resume().catch(() => {});
  } catch (eA) {}
}
function remBeep() {
  try {
    remAudioUnlock();
    if (!remAudioCtx) return;
    const t0 = remAudioCtx.currentTime;
    [[880, 0], [1175, 0.3]].forEach((p) => {
      const o = remAudioCtx.createOscillator();
      const g = remAudioCtx.createGain();
      o.type = 'sine';
      o.frequency.value = p[0];
      g.gain.setValueAtTime(0.0001, t0 + p[1]);
      g.gain.exponentialRampToValueAtTime(0.25, t0 + p[1] + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + p[1] + 0.3);
      o.connect(g); g.connect(remAudioCtx.destination);
      o.start(t0 + p[1]); o.stop(t0 + p[1] + 0.34);
    });
  } catch (eB) {}
}
function remBuzz(ms) {
  try { if (navigator.vibrate) navigator.vibrate(ms || [280, 120, 280]); } catch (eV) {}
}
function remBanner(title, body) {
  let box = $('remBannerBox');
  if (!box) {
    box = document.createElement('div');
    box.id = 'remBannerBox';
    box.addEventListener('click', () => box.classList.remove('show'));
    document.body.appendChild(box);
  }
  box.innerHTML =
    '<div class="rb"><div class="rb-t">' + escapeHtml(title) + '</div>' +
    '<div class="rb-b">' + escapeHtml(body) + '</div></div>';
  box.classList.add('show');
  clearTimeout(box._t);
  box._t = setTimeout(() => box.classList.remove('show'), 12000);
}
async function remFireNow(title, body, tag, opts) {
  opts = opts || {};
  let shown = 'none';
  const actions = opts.phone ? [
    { action: 'call', title: '📞 ' + t('actCall') },
    { action: 'copy', title: '⧉ ' + t('actCopy') }
  ] : null;
  /* layer 1 — page-level notification (no action buttons here — the page
   * Notification constructor cannot show them; the SW layer below can) */
  try {
    if (window.Notification && Notification.permission === 'granted') {
      new Notification(title, { body: body, tag: tag });
      shown = 'page';
    }
  } catch (eN) {}
  /* layer 2 — service-worker notification (constructor missing / threw).
   * v1.8.0: with a phone number it carries CALL and COPY buttons and the
   * number in notification.data, so a tap calls, a long-press copy works. */
  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.showNotification(title, Object.assign(
          { body: body, tag: tag, icon: '/icon-192.png', badge: '/icon-192.png',
            vibrate: [280, 120, 280], data: { phone: opts.phone || '', tag: tag } },
          actions ? { actions: actions } : {}
        ));
        shown = shown === 'page' ? 'page+sw' : 'sw';
      }
    } catch (eS) {}
  }
  /* layer 3 — in-app banner + vibration: ALWAYS happens while the app is open */
  remBanner(title, body);
  remBuzz();
  if (opts.beep) remBeep();
  try { appLog('info', 'reminder fire: ' + shown + ' + banner (' + tag + ')'); } catch (eL) {}
  return shown;
}
/* screen wake lock while the TEST is pending — a screen-off phone freezes
 * page timers, so keeping the screen on makes the short test reliable */
let remWakeLock = null;
async function remWakeOn() {
  try {
    if (navigator.wakeLock && navigator.wakeLock.request && !remWakeLock) {
      remWakeLock = await navigator.wakeLock.request('screen').catch(() => null);
    }
  } catch (eW) {}
}
function remWakeOff() {
  try { if (remWakeLock && remWakeLock.release) remWakeLock.release(); } catch (eW) {}
  remWakeLock = null;
}

/* ── v1.5.2 — OFFLINE REMINDER SELF-TEST (Settings → Notifications) ────
 * Proves that THIS phone can fire its own reminders, using exactly the
 * same two channels the real class reminders use:
 *   • TimestampTrigger in the service worker (where supported) — exact
 *     timing, fires even with every tab closed and with no internet;
 *   • in-page timer — fires while the app is open, even offline.
 * Pick a delay (15 s … 5 min), arm it, and a live countdown shows when
 * it should appear; when the time passes the line flips to
 * “Fired ✓ — did the notification appear?”. Nothing here touches the
 * network: the school server plays no part, so the test proves the
 * OFFLINE half of the dual-channel reminder system. */
const LS_REM_TEST = 'rls_pwa_testrem_v1';
const REM_TEST_TAG = 'rls-test';
const REM_TEST_DELAYS = [[15, '15 s'], [30, '30 s'], [60, '1 min'], [120, '2 min'], [300, '5 min']];
let remTestDelaySec = 30;
let remTestFireTs = 0;
let remTestTimerIds = [];
let remTestTickId = null;

function remTestGet() {
  try {
    const v = JSON.parse(localStorage.getItem(LS_REM_TEST) || 'null');
    if (v && Number(v.ts) > 0) return v;
  } catch (e) {}
  return null;
}
function remTestSave(ts) {
  try { localStorage.setItem(LS_REM_TEST, JSON.stringify({ ts: ts })); } catch (e) {}
}
function remTestClearStorage() {
  try { localStorage.removeItem(LS_REM_TEST); } catch (e) {}
}
function remTestFmtIn(s) {
  if (s >= 60) {
    const m = Math.floor(s / 60), r = s % 60;
    return r ? m + ' min ' + r + ' s' : m + ' min';
  }
  return s + ' s';
}
function remTestHhmmss(ts) {
  return new Date(ts).toLocaleTimeString(LANG === 'ar' ? 'ar-EG' : 'en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
function remTestChipsRender() {
  const box = $('remTestChips');
  if (!box) return;
  box.innerHTML = REM_TEST_DELAYS.map((d) =>
    '<button class="chip' + (remTestDelaySec === d[0] ? ' on' : '') + '" data-sec="' + d[0] + '" type="button" dir="ltr">' +
    escapeHtml(d[1]) + '</button>'
  ).join('');
  box.querySelectorAll('.chip').forEach((b) => {
    b.addEventListener('click', () => {
      remTestDelaySec = Number(b.dataset.sec) || 30;
      remTestChipsRender();
    });
  });
}
/* paints the countdown / result line under the buttons; state comes from
 * the stored fire time (survives reloads — no fake “it works”) */
function remTestRender() {
  const box = $('remTestOut');
  const cancel = $('remTestCancel');
  if (!box) return;
  const rem = remTestGet();
  remTestFireTs = rem ? rem.ts : 0;
  if (cancel) cancel.style.display = (rem && remTestFireTs > Date.now()) ? '' : 'none';
  if (!rem) { box.style.display = 'none'; box.innerHTML = ''; return; }
  const trig = ttTriggersSupported();
  const at = remTestHhmmss(rem.ts);
  let html;
  if (remTestFireTs > Date.now()) {
    html = t('remTestArmed', { t: escapeHtml(at), s: escapeHtml(remTestFmtIn(Math.max(0, Math.ceil((remTestFireTs - Date.now()) / 1000)))) }) +
           '<div class="set-note" style="margin-top:5px">' + escapeHtml(t(trig ? 'remTestChanTrig' : 'remTestChanTimer')) + '</div>' +
           '<div class="set-note" style="margin-top:3px;opacity:.85">' + escapeHtml(t('remTestEvenHidden')) + '</div>';
  } else {
    html = t('remTestFired', { t: escapeHtml(at) });
  }
  box.innerHTML = html;
  box.style.display = 'block';
}
function remTestTickStart() {
  if (remTestTickId) { clearInterval(remTestTickId); remTestTickId = null; }
  remTestTickId = setInterval(() => {
    const rem = remTestGet();
    if (!rem) { clearInterval(remTestTickId); remTestTickId = null; return; }
    if (rem.ts > Date.now()) remTestRender();
    else { clearInterval(remTestTickId); remTestTickId = null; remTestRender(); }
  }, 1000);
}
async function remTestArm() {
  /* v1.5.3: iPhone/iPad in a normal Safari tab can NEVER show local
   * notifications — the app must be installed to the Home Screen first.
   * Opening the install steps is far more useful than a dead test. */
  if (detectIOS() && !isStandaloneLike()) { iosInstallDialog(); return; }
  if (!(window.Notification && Notification.permission === 'granted')) {
    toast(t('remTestNeedPerm'), 'warn');
    return;
  }
  const ts = Date.now() + remTestDelaySec * 1000;
  remTestSave(ts);
  remTestFireTs = ts;
  let chan = 'timer';
  /* channel 1 — SW trigger: exact, survives closed tabs, offline OK */
  try {
    if (ttTriggersSupported()) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        try {
          const old = await reg.getNotifications({ includeTriggered: true });
          old.forEach((n) => { if (n.tag === REM_TEST_TAG) n.close(); });
        } catch (eC) {}
        reg.showNotification(t('remTestNotifTitle'), {
          body: t('remTestNotifBody'),
          tag: REM_TEST_TAG,
          showTrigger: new TimestampTrigger(ts)
        });
        chan = 'trigger';
      }
    }
  } catch (e1) {}
  /* channel 2 — page timer as well: identical tag → de-duplicated where
   * the trigger also fired; it IS the channel on Android / iPhone.
   * v1.5.3: fires through remFireNow (notification + banner + vibration
   * + chime), so the test is ALWAYS visible even when the OS swallowed
   * the notification — “nothing happens” is no longer possible while
   * the app is open. */
  remAudioUnlock();                       /* unlock the chime inside this tap */
  remWakeOn();                            /* keep the screen on until it fires */
  remTestTimerIds.forEach((id) => { try { clearTimeout(id); } catch (eT) {} });
  remTestTimerIds = [
    setTimeout(() => {
      try { remFireNow(t('remTestNotifTitle'), t('remTestNotifBody'), REM_TEST_TAG, { beep: true }); } catch (eN) {}
      remWakeOff();
      remTestRender();
    }, Math.max(1000, ts - Date.now()))
  ];
  remTestRender();
  remTestTickStart();
  toast(t('remTestArmedToast', { s: remTestFmtIn(remTestDelaySec) }), 'ok');
  appLog('info', 'offline-reminder test armed +' + remTestDelaySec + ' s · channel=' + chan);
}
function remTestCancel() {
  remTestTimerIds.forEach((id) => { try { clearTimeout(id); } catch (eT) {} });
  remTestTimerIds = [];
  if (remTestTickId) { clearInterval(remTestTickId); remTestTickId = null; }
  remTestClearStorage();
  remTestFireTs = 0;
  remWakeOff();
  try {
    navigator.serviceWorker.getRegistration().then((reg) => {
      if (!reg) return;
      reg.getNotifications({ includeTriggered: true }).then((ns) => {
        ns.forEach((n) => { if (n.tag === REM_TEST_TAG) n.close(); });
      }).catch(() => {});
    }).catch(() => {});
  } catch (eS) {}
  remTestRender();
}
/* reload / re-open: a pending test keeps counting, a past one shows the
 * result — the test NEVER silently pretends it fired */
function remTestRestore() {
  const rem = remTestGet();
  remTestTimerIds.forEach((id) => { try { clearTimeout(id); } catch (eT) {} });
  remTestTimerIds = [];
  if (!rem) { remTestRender(); return; }
  remTestFireTs = rem.ts;
  if (rem.ts > Date.now() + 500) {
    /* still pending: the SW trigger (if any) survived on its own; the
     * page timer must be re-created because the page was reloaded */
    remTestTimerIds = [
      setTimeout(() => {
        try { remFireNow(t('remTestNotifTitle'), t('remTestNotifBody'), REM_TEST_TAG, { beep: true }); } catch (eN) {}
        remWakeOff();
        remTestRender();
      }, Math.max(1000, rem.ts - Date.now()))
    ];
    remTestTickStart();
  } else if (rem.ts < Date.now() - 24 * 3600000) {
    remTestClearStorage();
  }
  remTestRender();
}
/* v1.5.3: what can THIS device actually do? Rendered under the test chips
 * so “nothing happens” is never a mystery — the line says exactly why. */
function isStandaloneLike() {
  return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
}
function remCapsRender() {
  const box = $('remTestCaps');
  if (!box) return;
  const ios = detectIOS();
  const standalone = isStandaloneLike();
  const notif = !!(window.Notification);
  const trig = ttTriggersSupported();
  const sw = 'serviceWorker' in navigator;
  let html = '';
  if (ios && !standalone) {
    /* Safari tab on iPhone/iPad: the platform blocks everything — the
     * ONLY fix is installing the app; make the line a tappable button */
    html = '<button class="chip" id="remCapsIosBtn" type="button">' + ico('alert') + escapeHtml(t('capsIosTab')) + '</button>';
    box.innerHTML = html;
    box.style.display = 'block';
    const b = $('remCapsIosBtn');
    if (b) b.addEventListener('click', iosInstallDialog);
    return;
  }
  if (!notif && !trig) {
    html = escapeHtml(t('capsNone'));
  } else {
    const bits = [];
    if (trig) bits.push(t('capsTrig'));
    else bits.push(t('capsTimer'));
    if (sw) bits.push(t('capsPush'));
    html = '<b>' + escapeHtml(t('capsThis')) + '</b> ' + bits.map(escapeHtml).join(' · ');
  }
  box.innerHTML = html;
  box.style.display = 'block';
}
wire('remTestBtn', 'click', () => { try { remTestArm(); } catch (eB1) {} });
wire('remTestCancel', 'click', () => { try { remTestCancel(); } catch (eB2) {} });
function _ttMin(v) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || '').trim());
  return m ? (Number(m[1]) * 60 + Number(m[2])) : -1;
}
function ttSavedLine(opts) {
  if (!opts || !opts.savedTs) return '';
  const d = new Date(opts.savedTs);
  const when = d.toLocaleDateString(LANG === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short' }) + ' ' +
               d.toLocaleTimeString(LANG === 'ar' ? 'ar-EG' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
  const txt = opts.offline ? t('myClOffline', { d: when }) : t('myClSaved', { d: when });
  return '<div class="tt-meta ' + (opts.offline ? 'off' : 'saved') + '">' +
         '<svg class="ic"><use href="#i-save"/></svg>' + escapeHtml(txt) + '</div>';
}
/* ── v2.3.0 — the NOW / NEXT engine ───────────────────────────────────
 * v2.6.0: the NOW & NEXT hero panel that used to sit on top of the
 * schedule is GONE — the day cards and the grid already carry everything
 * it repeated (subject, class, time, the special teacher's contact and
 * call chip), and "open the schedule → land on the current class" is now
 * the scroll jump (schedJumpToNow), not another panel to read.
 * What remains here is the ENGINE the two views share: nnSessionWindow
 * turns a session into its real start/end window — durations come from
 * the school's rules (calmeta) with the cancelled-break shift already
 * applied, so "which class is running NOW" is the true class length,
 * not a fixed 45-minute guess. */
function nnSessionWindow(s, dayNum) {
  const start = _ttMin(s.time);
  if (start < 0) return null;
  /* v3.5 — THE GENERAL TABLE IS THE TRUTH: a session that has a break
   * right after it ENDS exactly when that break starts (breakAfter.start
   * rides from the school's template — the minute the paper table
   * prints). This is the most exact end there is. */
  try {
    const ba = s.breakAfter;
    if (ba && ba.start) {
      const bs = _ttMin(ba.start);
      if (bs > start) return { start: start, end: bs, dur: bs - start };
    }
  } catch (eBA) {}
  let dur = Number(s.durationMinutes) || 0;
  if (!dur) {
    try {
      const m = calMatchForSession(s, Number(dayNum) || 0);
      if (m && Number(m.durationMinutes) > 0) dur = Number(m.durationMinutes);
    } catch (e) {}
  }
  if (!dur) dur = 40;   /* v3.5: the school's real cadence — 40-minute sessions */
  return { start: start, end: start + dur, dur: dur };
}
/* ── v2.6.1 — TODAY-FIRST WEEK ────────────────────────────────────────
 * The schedule is a forward-looking plan: it starts at TODAY (its
 * current session marked NOW, the next one NEXT) and walks day by day
 * into the rest of the school week. Days that already passed this week
 * are NOT shown in the day cards or the per-day grid — the classic
 * weekly table still shows the whole week, so nothing is hidden from
 * anyone who wants the full paper view.
 * The cut: a day's next occurrence (dayOff) is kept while it does not
 * fall after the school week's last day — e.g. week Sun–Thu, today
 * Wednesday keeps Wed, Thu and drops Sun–Tue; on Saturday everything
 * is still ahead, so the whole week shows. */
function ttTodayFirstDays(days) {
  const now = new Date();
  const todayNum = now.getDay();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const dayOff = (d) => (((Number(d.dayNum) || 0) - todayNum) + 7) % 7;
  const all = (days || []).slice().sort((a, b) => dayOff(a) - dayOff(b));
  if (!all.length) return all;
  const lastNum = Math.max.apply(null, all.map((d) => Number(d.dayNum) || 0));
  const cut = ((lastNum - todayNum) + 7) % 7;
  let kept = all.filter((d) => dayOff(d) <= cut);
  /* v2.6.3 — TODAY LEAVES THE SCHEDULE TOO once its last session has
   * finished: the "now" of a finished day is empty, so showing the day
   * first answers nothing. The schedule then STARTS AT THE NEXT DAY
   * (tomorrow, or the next school day) while the slim what's-next line
   * above it still says "done for today — next tomorrow / next week".
   * A session is finished when its real end (calmeta duration + the
   * cancelled-break shift, else start + 40) has passed. */
  const todayDay = kept.find((d) => (Number(d.dayNum) || 0) === todayNum);
  if (todayDay) {
    const ss = todayDay.sessions || [];
    const over = ss.length
      ? ss.every((s) => {
          let end = _ttMin(s.time) + 40;
          try { const w = nnSessionWindow(s, todayNum); if (w && w.end > 0) end = w.end; } catch (eW) {}
          return end <= nowMin;
        })
      : true;                     /* no sessions today → nothing to stay for */
    if (over) kept = kept.filter((d) => d !== todayDay);
  }
  return kept;
}
/* ── v2.11 — CARD ORDER, ROLLING OVER TO NEXT WEEK ────────────────────
 * Same today-first order as ttTodayFirstDays, but when that list is
 * empty (the last school day just finished, or nothing is left this
 * week) the cards roll over to NEXT WEEK's days instead of leaving the
 * screen empty — every card then wears the «Next week» chip. */
function ttScheduleDaysInOrder(days, todayNum) {
  const kept = ttTodayFirstDays(days);
  if (kept.length) return kept;
  const offNext = (d) => {
    const o = (((Number(d.dayNum) || 0) - todayNum) + 7) % 7;
    return o || 7;                       /* same weekday → NEXT week's */
  };
  return (days || []).slice().filter((d) => (d.sessions || []).length)
    .sort((a, b) => offNext(a) - offNext(b));
}
/* ── v2.6.1 — WHAT'S NEXT (one slim line, not a panel) ────────────────
 * Sits right under the saved-copy line and answers the question the old
 * hero used to answer, in the exact words the school asked for:
 *   • classes still coming today → "Next: Math G7B · 2:51 PM"
 *   • the last session of the day has finished → "Done for today —
 *     next tomorrow 8:00 AM" / "— next Wednesday …" / "— next week
 *     (Sunday) 8:00 AM" (the next-week wording appears whenever the
 *     gap to the next school day crosses the weekend, Fri/Sat)
 *   • the whole week is finished → "next week (Sunday) …" too.
 * The full detail stays in the day cards right below; this line only
 * points. */
function ttNextStatusLine(days) {
  const today = new Date();
  const todayNum = today.getDay();
  const nowMin = today.getHours() * 60 + today.getMinutes();
  const ar = LANG === 'ar';
  const names = TT_DAY_NAMES[ar ? 'ar' : 'en'];
  const allDays = days || [];
  if (!allDays.length) return '';
  const kept = ttTodayFirstDays(allDays);
  const dayOff = (d) => (((Number(d.dayNum) || 0) - todayNum) + 7) % 7;
  /* v3.6 — the range is HTML now: rtl container + <bdi> islands in
   * Arabic so ص/م sits after the time and the order reads naturally */
  const fmtRange = (w) => (w ? '<span' + tDirAttr() + '>' + tRangeHtml(_min2hhmm_(w.start), _min2hhmm_(w.end)) + '</span>' : '');
  let best = null;
  kept.forEach((d) => {
    const off = dayOff(d);
    const dayNum = Number(d.dayNum) || 0;
    (d.sessions || []).forEach((s) => {
      const w = nnSessionWindow(s, dayNum);
      if (!w) return;
      if (off === 0 && w.start <= nowMin) return;   /* today: only starts still ahead */
      if (!best || off < best.off || (off === best.off && w.start < best.w.start)) {
        best = { off: off, w: w, s: s, dayNum: dayNum };
      }
    });
  });
  /* v2.11 — a class is RUNNING right now (today): remember it so the line
   * never says «Done for today» while a lesson is still in progress */
  const running = [];
  allDays.forEach((d) => {
    if ((Number(d.dayNum) || 0) !== todayNum) return;
    (d.sessions || []).forEach((s) => {
      const w = nnSessionWindow(s, todayNum);
      if (w && w.start <= nowMin && nowMin < w.end) running.push({ s: s, w: w });
    });
  });
  const bitsOf = (s) => {
    const subj = s ? ((LANG === 'ar') ? (s.subjectAr || s.subject || '') : (s.subject || s.subjectAr || '')) : '';
    const cls = s ? String(s['class'] || s.cls || '') : '';
    return [subj, cls].filter(Boolean).join(' ');
  };
  /* upcoming today wins; otherwise a running class is announced; only
   * when neither exists does the line look to the next day */
  if (!best || best.off > 0) {
    if (running.length) {
      const first = running[0];
      const extra = running.length > 1 ? ' +' + (running.length - 1) : '';
      const rbits = bitsOf(first.s);
      return '<div class="tt-next is-now">' +
        '<svg class="ic"><use href="#i-clock"/></svg>' +
        (ar ? 'الآن: ' : 'Now: ') + (rbits ? escapeHtml(rbits + extra) + ' · ' : '') +
        fmtRange(first.w) + '</div>';
    }
  }
  let nextWeekDay = false;
  if (!best) {
    /* v2.11 FIX: after the LAST school day's sessions finish, kept is
     * empty and the old early return hid the line completely. Now we look
     * at the raw week and point at next week's first session instead. */
    const raw = allDays.filter((d) => (d.sessions || []).length);
    if (!raw.length) return '';
    const firstNum = Math.min.apply(null, raw.map((d) => Number(d.dayNum) || 0));
    const off = ((firstNum - todayNum) + 7) % 7 || 7;
    let firstS = null, firstW = null;
    raw.forEach((d) => {
      if ((Number(d.dayNum) || 0) !== firstNum) return;
      (d.sessions || []).forEach((s) => {
        const w = nnSessionWindow(s, firstNum);
        if (!w) return;
        if (!firstW || w.start < firstW.start) { firstW = w; firstS = s; }
      });
    });
    if (!firstW) return '';
    best = { off: off, w: firstW, s: firstS, dayNum: firstNum };
    nextWeekDay = true;
  }
  const bits = bitsOf(best.s);
  const range = fmtRange(best.w);
  const dayName = escapeHtml(names[best.dayNum] || '');
  let isDone = best.off > 0;
  let txt = '';
  if (best.off === 0) {
    /* still coming today — subject · class · start – end */
    txt = (ar ? 'القادمة: ' : 'Next: ') + (bits ? escapeHtml(bits) + ' · ' : '') + range;
  } else {
    /* today's sessions are over (or today is a rest day) */
    const hasToday = allDays.some((d) => (Number(d.dayNum) || 0) === todayNum && (d.sessions || []).length > 0);
    const head = ar ? (hasToday ? 'انتهت حصص اليوم — ' : 'لا حصص اليوم — ')
                    : (hasToday ? 'Done for today — ' : 'No sessions today — ');
    let nextWeek = nextWeekDay;
    if (!nextWeek) {
      for (let k = 1; k < best.off; k++) { const wd = (todayNum + k) % 7; if (wd === 5 || wd === 6) { nextWeek = true; break; } }
    }
    let when;
    if (!nextWeek && best.off === 1) when = ar ? 'غدًا' : 'Tomorrow';
    else if (nextWeek) when = ar ? ('الأسبوع القادم (' + dayName + ')') : ('Next week (' + dayName + ')');
    else when = dayName;
    txt = head + when + (bits ? ' · ' + escapeHtml(bits) : '') + (range ? ' · ' + range : '');
  }
  if (!txt) return '';
  return '<div class="tt-next' + (isDone ? ' is-done' : '') + '">' +
    '<svg class="ic"><use href="#i-clock"/></svg>' + txt + '</div>';
}
function myScheduleHtml(days, opts) {
  opts = opts || {};
  ttRegisterClasses(days);
  const now = new Date();
  const todayNum = now.getDay();
  const names = TT_DAY_NAMES[LANG === 'ar' ? 'ar' : 'en'];
  const nowMin = now.getHours() * 60 + now.getMinutes();
  /* v2.6.1: TODAY-FIRST, past days dropped — the list starts at today
   * (its running class marked NOW, its next class NEXT) and walks the
   * rest of the school week: today → next day → next … Yesterday and
   * the days before it no longer fill the top of the screen; the
   * classic weekly table still shows the whole week for anyone who
   * wants it. */
  const ordered = ttScheduleDaysInOrder(days, todayNum);
  const rolled = ordered.length > 0 && ttTodayFirstDays(days).length === 0;
  const base0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const out = ordered.map((d) => {
    const dayNum = Number(d.dayNum) || 0;
    const meta = ttDayMeta(d, todayNum, rolled);
    const isToday = !rolled && dayNum === todayNum;
    /* date label = the NEXT occurrence of that weekday, and the v2.11
     * relative chip: Today / Tomorrow / Next week (after the weekend) */
    const dt = new Date(base0.getFullYear(), base0.getMonth(), base0.getDate() + meta.off);
    const ddate = dt.toLocaleDateString(LANG === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short' });
    const sessions = (d.sessions || []).slice().sort((a, b) => _ttMin(a.time) - _ttMin(b.time));
    /* v2.6.1 — period numbers: one number per distinct start time of the
     * day (1, 2, 3 …), shared by parallel sessions at the same minute —
     * the same numbering the per-day grid card prints in its header */
    const slotNo = {};
    let slotN = 0;
    sessions.forEach((s) => {
      const k = String(s.time || '');
      if (k && !(k in slotNo)) slotNo[k] = ++slotN;
    });
    /* v2.11 — live NOW / NEXT marks from the shared window engine */
    const live = ttLiveMarks(sessions, dayNum, isToday, nowMin);
    const rows = sessions.map((s, i) => {
      const subj = (LANG === 'ar') ? (s.subjectAr || s.subject || '') : (s.subject || s.subjectAr || '');
      const isNow = !!live.now[i];
      const isNext = !isNow && !!live.next[i];
      const badge = isNow ? '<span class="now">' + escapeHtml(t('myClNow')) + '</span>'
                  : isNext ? '<span class="next">' + escapeHtml(t('myClNext')) + '</span>' : '';
      /* v2.6.1 — the session NUMBER on every row: v2.13+ uses the SCHOOL'S
       * OWN period number (rides on every session from the server) —
       * first lesson of the day = period 3 shows 3, never 1. Sessions
       * without a period (offline legacy copies) keep the per-day
       * distinct-start numbering as the fallback. */
      const no = (s.period && /^\d+$/.test(String(s.period).trim()))
        ? String(Number(String(s.period).trim()))
        : (slotNo[String(s.time || '')] || '');
      const pnum = no ? '<span class="pnum">' + no + '</span>' : '';
      /* v2.11 — start on the first line, end on the second
       * v3.6 — bidi-built: in Arabic the container is rtl and each time
       * sits in its own <bdi>, so ص/م sits AFTER the time and the range
       * reads start → end in the reader's direction */
      const tr = ttTimeRangeParts(s, dayNum);
      const tmHtml = '<span class="tm"><span class="tms"' + tDirAttr() + '>' + tTimeHtml(tr.start) + '</span>' +
        (tr.end ? '<span class="tme"' + tDirAttr() + '>– ' + tTimeHtml(tr.end) + '</span>' : '') + '</span>';
      /* v2.0.0 — special-teacher DUTY row: under the class line, the class
       * teacher's name + phone — one tap to CALL.
       * v3.6 — duty rides in TWO shapes: the myspecial merge sends
       * duty:{name,phone}; the school's own mytimetable duty rows send
       * duty:true + dutyTeacherName/dutyTeacherPhone — both normalized. */
      let dutyHtml = '';
      const dObj = (s.duty && typeof s.duty === 'object') ? s.duty
        : (s.duty ? { name: String(s.dutyTeacherName || ''), phone: String(s.dutyTeacherPhone || '') } : null);
      if (dObj) {
        const dph = String(dObj.phone || '').replace(/[^+\d]/g, '');
        dutyHtml = '<div class="tt-duty">' +
          (dph
            ? '<a href="tel:' + escapeHtml(dph) + '" class="sp-tel" dir="ltr">📞 ' + escapeHtml(dObj.phone) + '</a>'
            : '') +
          (dObj.name ? '<span class="subtext">' + escapeHtml(t('spContact')) + ': <b>' + escapeHtml(dObj.name) + '</b></span>' : '') +
          (!dph && !dObj.name ? '<span class="subtext">' + escapeHtml(t('spNoPhone')) + '</span>' : '') +
          '</div>';
      }
      /* v2.11 — the row wears a thin rail in the class color, matching
       * the chip, so a class can be spotted while scanning the day */
      const info = _clsColorInfo_(s['class']);
      const rowStyle = info ? ' style="--ch:' + info.h + ';--cl:' + info.l + '%"' : '';
      /* v3.5 — THE BREAK AFTER THIS SESSION (the small badge, exactly
       * where the general table prints it: after the session before it).
       * v3.6 — a session that starts right after a break carries its own
       * small amber marker + the school's note (come-early rule) under
       * the row, so both sides of the break are visible. */
      const brkRow = s.breakAfter ? ttBreakBadgeHtml(s.breakAfter, 'list') : '';
      /* v4.0.2 — THE PRAYER BREAK IS QUIET: a session that starts right
       * after the PRAYER break (🤲) carries NO after-break chip and NO
       * note in the list — exactly like the grid. The flag rides from
       * the server (breakIsPrayer); the name is the fallback. */
      const prayerAfter = !!(s.breakIsPrayer || /صلاة|🤲/.test(String(s.breakName || '')));
      const abrkChip = (s.afterBreak && !prayerAfter) ? '<span class="abrk"' + (s.postBreakNote ? ' title="' + escapeHtml(s.postBreakNote) + '"' : '') + '>☕ ' + escapeHtml(t('afterBrkChip')) + '</span>' : '';
      const abrkNote = (s.afterBreak && !prayerAfter && s.postBreakNote) ? '<div class="tt-abrk-note"' + tDirAttr() + '>' + escapeHtml(s.postBreakNote) + '</div>' : '';
      return '<div class="tt-row' + (isNow ? ' is-now' : isNext ? ' is-next' : '') + (info ? ' has-cls' : '') + (s.afterBreak ? ' after-brk' : '') + '"' + rowStyle + '>' +
             tmHtml +
             pnum +
             '<span class="sb">' + escapeHtml(subj) + '</span>' +
             badge +
             (_clsBadge_(s['class'])) +
             abrkChip +
             '</div>' + dutyHtml + abrkNote + brkRow;
    }).join('');
    const relChip = meta.rel === 'today' ? '<span class="tdy">' + escapeHtml(t('myClToday')) + '</span>'
      : meta.rel === 'tomorrow' ? '<span class="tdy tdy-tmrw">' + escapeHtml(t('myClTomorrow')) + '</span>'
      : meta.rel === 'nextweek' ? '<span class="tdy tdy-nw">' + escapeHtml(t('myClNextWeek')) + '</span>' : '';
    return '<div class="tt-day' + (isToday ? ' today' : '') + '">' +
           '<div class="tt-day-hd"><span class="dname">' + escapeHtml(names[dayNum] || d.day || '') + '</span>' +
           '<span class="ddate">' + escapeHtml(ddate) + '</span>' +
           relChip +
           '<span class="cnt">' + sessions.length + '</span></div>' +
           '<div class="tt-rows">' + (rows || '<div class="tt-empty">' + escapeHtml(t('myClNone')) + '</div>') + '</div></div>';
  }).join('');
  /* v2.6.0: the NOW & NEXT hero is gone — the day cards ARE the schedule,
   * today's running class is marked NOW in place, and opening (or the
   * ⏱ NOW chip) slides straight to it (schedJumpToNow).
   * v2.6.1: one slim "what's next" line under the saved-copy line —
   * classes coming today, or "done for today — next tomorrow / next
   * week (Sunday)" after the last session ends. */
  try { ttSyncNowChip(days); } catch (eChip1) {}
  return ttSavedLine(opts) + ttNextStatusLine(days) + out;
}
/* ── v2.3.1 — TWO SCHEDULE VIEWS ────────────────────────────────────
 * 'list' (default): the day cards above — one card per day.
 * 'grid' : the classic school paper table — days as ROWS, session
 *          numbers as COLUMNS (every distinct start time of the week
 *          becomes one numbered column). The choice is saved on the
 *          phone and both surfaces (home modal + settings card) follow
 *          it; the list stays the default for everyone. */
const LS_SCHED_VIEW = 'rls_pwa_schedview_v1';
/* ── v2.6.2 — FULL-SCREEN SCHEDULE MODE ─────────────────────────────
 * Most people open the app FOR the schedule, so the schedule can also
 * be a full-screen PAGE instead of a small modal card. Saved per phone
 * ('1' = full): when on, every schedule entry point (home button,
 * reminder deep link, settings card) opens the full view, and the app
 * itself boots straight INTO it (once the teacher code is known).
 * v2.6.3 — the full view is MAXIMUM CLEAN: just the schedule, the
 * list ⇄ table switch, a small ⛶ back-to-card button and the ✕ that
 * clears the screen — no footer rows at all (files and portal stay on
 * the main page, card mode keeps its three-button footer). */
const LS_SCHED_FULL = 'rls_pwa_schedfull_v1';
function scheduleFullGet() {
  try { return localStorage.getItem(LS_SCHED_FULL) === '1'; } catch (e) { return false; }
}
function scheduleFullSet(v) {
  try { localStorage.setItem(LS_SCHED_FULL, v ? '1' : '0'); } catch (e) {}
}
function scheduleViewGet() {
  try {
    const v = localStorage.getItem(LS_SCHED_VIEW);
    if (v === 'grid' || v === 'list') return v;
  } catch (e) {}
  return 'list';
}
function scheduleViewSet(v) {
  try { localStorage.setItem(LS_SCHED_VIEW, (v === 'grid') ? 'grid' : 'list'); } catch (e) {}
  try { ttRepaintScheduleBoxes(); } catch (e0) {}
  try { schedViewButtonsSync(); } catch (e1) {}
  /* v2.6.0: a list ⇄ grid switch lands on the same place — the class
   * running now (or the next one, else today) — in the surface the
   * teacher is actually looking at. */
  setTimeout(() => { try { schedJumpToNowVisible(); } catch (eJ2) {} }, 80);
}
/* one wrapper so EVERY paint point follows the saved preference */
function scheduleHtmlFor(days, opts) {
  const body = (scheduleViewGet() === 'grid') ? myScheduleGridHtml(days, opts) : myScheduleHtml(days, opts);
  /* v4.0.1 — THE STALE-BACKEND BANNER: when the school server answers with
   * an older version than this app was built for, the stretched times come
   * back no matter how new the phone's app is. SAY IT, on the schedule
   * itself — nobody has to guess which side needs updating. */
  return ttBevBannerHtml() + body;
}
/* ── v4.0.1 — THE BACKEND VERSION HANDSHAKE ─────────────────────────
 * Every schedule payload (mytimetable · myspecial · calmeta) now carries
 * `bev` — the backend's own version number. The app was built to read
 * the plan's own slot times (backend 40+). An older backend keeps
 * stretching double sessions and shifting breaks — the phone could
 * never tell which side was stale until now. ttBevCheck lights the
 * flag; the schedule paints a small amber banner above the days. */
const TT_BACKEND_BEV = 42;
let ttBevStale = false;
function ttBevCheck(bev, src) {
  const v = Number(bev) || 0;
  if (v >= TT_BACKEND_BEV) {
    if (ttBevStale) appLog('info', 'backend handshake: server is now v' + v + ' — stretched-times warning cleared (' + src + ')');
    ttBevStale = false;
    try { localStorage.removeItem('rls_pwa_bevwarn_' + localDateIso(new Date())); } catch (eC) {}
    return;
  }
  ttBevStale = true;
  appLog('warn', 'backend handshake: school server is v' + (v || '?') + ' but this app needs v' + TT_BACKEND_BEV + ' (' + src + ') — stretched session times may still appear until the Apps Script backend is republished');
  try {
    const k = 'rls_pwa_bevwarn_' + localDateIso(new Date());
    if (localStorage.getItem(k) !== '1') {
      localStorage.setItem(k, '1');
      toast(t('bevWarnToast'), 'warn');
    }
  } catch (eT) {}
}
function ttBevBannerHtml() {
  if (!ttBevStale) return '';
  return '<div class="tt-bev" dir="' + (LANG === 'ar' ? 'rtl' : 'ltr') + '">' +
    '<svg class="ic"><use href="#i-alert"/></svg>' + escapeHtml(t('bevWarn')) + '</div>';
}
/* light the active side of both toggle pairs (modal + settings card) */
function schedViewButtonsSync() {
  const grid = scheduleViewGet() === 'grid';
  ['msViewList', 'myClViewList'].forEach((id) => { const b = $(id); if (b) b.classList.toggle('on', !grid); });
  ['msViewGrid', 'myClViewGrid'].forEach((id) => { const b = $(id); if (b) b.classList.toggle('on', grid); });
}
function _min2hhmm_(m) {
  m = ((Math.round(Number(m) || 0) % 1440) + 1440) % 1440;
  return ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + (m % 60)).slice(-2);
}
/* ── v3.5 — THE BREAK BADGE («الفسحة مكانها صح») ──────────────────────
 * The school asked: show the break as a SMALL element in the list AND
 * the grid, exactly where the general table prints it — right AFTER
 * the session that sits before it. One painter for both views:
 *   · 'list' → a slim dashed pill row under the session row;
 *   · 'cell' → a tiny pill inside the grid card. Every card carries the
 *     SAME skeleton (a ghost pill when it has no break), so all cards
 *     stay exactly the same size with or without a break. */
function ttBreakBadgeHtml(ba, where) {
  if (!ba) return '';
  const g = LANG === 'ar';
  const nm = String(ba.name || (g ? 'فسحة' : 'Break'));
  const ic = ba.divideMode ? '🤲' : '☕';
  if (where === 'cell') {
    if (ba.ghost) return '<span class="tt-cellbrk ghost" aria-hidden="true"></span>';
    /* v3.6 — the range is bidi-built (dir follows the language, each
     * time in its own <bdi>) so ص never jumps around inside the pill */
    return '<span class="tt-cellbrk"' + tDirAttr() + '>' + ic + ' <i>' + escapeHtml(nm) + '</i>' +
      '<b>' + tRangeHtml(ba.start, ba.end) + '</b></span>';
  }
  return '<div class="tt-brk"' + tDirAttr() + '>' + ic + ' <b>' + escapeHtml(nm) + '</b>' +
    '<span class="tt-brk-t">' + tRangeHtml(ba.start, ba.end) + '</span></div>';
}
/* ── v2.11 — START + END TIME OF EVERY SESSION ────────────────────────
 * The schedule used to print only the start minute. The real end comes
 * from nnSessionWindow (school duration + cancelled-break shift), so the
 * range shown matches the class that is marked NOW. */
function ttTimeRangeParts(s, dayNum) {
  const start = fmtTime12(s && s.time);
  let end = '';
  try {
    const w = nnSessionWindow(s, dayNum);
    if (w && w.end > w.start) end = fmtTime12(_min2hhmm_(w.end));
  } catch (e) {}
  return { start: start, end: end };
}
function ttTimeRange(s, dayNum) {
  const p = ttTimeRangeParts(s, dayNum);
  return p.end ? (p.start + ' – ' + p.end) : p.start;
}
/* ── v2.11 — RELATIVE DAY LABEL ───────────────────────────────────────
 * Tells each day card where it sits relative to now:
 *   today (0) → «Today» · tomorrow (1) → «Tomorrow»
 *   after crossing the weekend (Fri/Sat) → «Next week»
 * A day later this same school week keeps just its weekday name. */
function ttDayMeta(d, todayNum, rolled) {
  let off = (((Number(d.dayNum) || 0) - todayNum) + 7) % 7;
  /* when the cards rolled over to next week, «today» means the SAME
   * weekday NEXT week (7 days away), never the finished today */
  if (rolled && off === 0) off = 7;
  let nextWeek = false;
  for (let k = 1; k < off; k++) { const wd = (todayNum + k) % 7; if (wd === 5 || wd === 6) { nextWeek = true; break; } }
  let rel = '';
  if (off === 0) rel = 'today';
  else if (off === 1) rel = 'tomorrow';
  else if (nextWeek) rel = 'nextweek';
  return { off: off, nextWeek: nextWeek, rel: rel };
}
/* ── v2.11 — LIVE NOW / NEXT MARKS, ONE SOURCE OF TRUTH ───────────────
 * Computed from the real class windows for the given (already sorted)
 * session list: NOW = start ≤ now < end, NEXT = earliest start still
 * ahead today (all parallel sessions at that minute get NEXT). Used by
 * the list AND the grid so the two views can never disagree, and a class
 * that has already ended can never stay marked NOW. */
function ttLiveMarks(sessions, dayNum, isToday, nowMin) {
  const n = sessions.length;
  const now = [], next = [];
  for (let i = 0; i < n; i++) { now[i] = false; next[i] = false; }
  let nextSt = -1;
  if (!isToday) return { now: now, next: next, nextSt: nextSt };
  const wins = sessions.map((s) => nnSessionWindow(s, dayNum));
  wins.forEach((w) => {
    if (w && w.start > nowMin && (nextSt < 0 || w.start < nextSt)) nextSt = w.start;
  });
  wins.forEach((w, i) => {
    if (!w) return;
    if (w.start <= nowMin && nowMin < w.end) now[i] = true;
    else if (nextSt >= 0 && w.start === nextSt) next[i] = true;
  });
  return { now: now, next: next, nextSt: nextSt };
}
/* ── v2.11 — ONE GUARANTEED-UNIQUE COLOR PER CLASS ────────────────────
 * Replaces the old hash (53 classes collided: two classes could end up
 * nearly the same hue). Every class gets its OWN slot in a persistent
 * map (localStorage): the first class starts at blue 205°, and each new
 * class takes the MIDPOINT OF THE LARGEST FREE GAP on the hue wheel
 * (red/orange alarm zone 344°–16° is skipped). That gives the maximum
 * possible separation for ANY number of classes (≈6°+ apart at 53
 * classes), never changes a color already assigned, and cycles three
 * lightness tiers so neighbouring hues read differently too. */
const LS_CLASS_HUES = 'rls_pwa_classhues_v2';
const TT_CLASS_TIERS = [60, 67, 54, 63, 57, 70];
let _ttClassMap = null;
function _ttClassStore() {
  if (_ttClassMap) return _ttClassMap;
  try {
    const v = JSON.parse(localStorage.getItem(LS_CLASS_HUES) || 'null');
    if (v && typeof v === 'object' && !Array.isArray(v)) _ttClassMap = v;
  } catch (e) {}
  if (!_ttClassMap) _ttClassMap = {};
  return _ttClassMap;
}
function _ttHueLargestGap(existing) {
  const LO = 16, HI = 344;
  const hs = (existing || []).filter((h) => isFinite(h))
    .map((h) => Math.min(HI, Math.max(LO, Number(h)))).sort((a, b) => a - b);
  if (!hs.length) return 205;
  let bestGap = -1, bestHue = 205;
  const marks = [LO].concat(hs, [HI]);
  for (let i = 0; i < marks.length - 1; i++) {
    const a = marks[i], b = marks[i + 1];
    if (b - a > bestGap) { bestGap = b - a; bestHue = (a + b) / 2; }
  }
  return Math.round(bestHue * 10) / 10;
}
function ttRegisterClasses(days) {
  const store = _ttClassStore();
  const names = [];
  (days || []).forEach((d) => (d.sessions || []).forEach((s) => {
    const n = String(s['class'] || s.cls || '').trim();
    if (n && names.indexOf(n) === -1) names.push(n);
  }));
  names.sort();
  let changed = false;
  const fresh = names.filter((n) => !(store[n] && isFinite(store[n].h)));
  const used0 = Object.keys(store).map((k) => Number(store[k] && store[k].h)).filter((h) => isFinite(h));
  if (fresh.length && !used0.length) {
    /* first run (nothing assigned yet): spread the batch EVENLY across
     * the whole safe hue arc — the best possible minimum gap for N
     * classes (328°/N; ≈6.2° at 53 classes) */
    const m = fresh.length;
    fresh.forEach((n, i) => {
      const h = Math.round((16 + (344 - 16) * ((i + 0.5) / m)) * 10) / 10;
      store[n] = { h: h, l: TT_CLASS_TIERS[i % TT_CLASS_TIERS.length] };
    });
    changed = true;
  } else {
    fresh.forEach((n) => {
      const used = Object.keys(store).map((k) => Number(store[k] && store[k].h)).filter((h) => isFinite(h));
      const idx = Object.keys(store).length;
      store[n] = { h: _ttHueLargestGap(used), l: TT_CLASS_TIERS[idx % TT_CLASS_TIERS.length] };
      changed = true;
    });
  }
  if (changed) { try { localStorage.setItem(LS_CLASS_HUES, JSON.stringify(store)); } catch (e) {} }
}
function _clsColorInfo_(name) {
  const n = String(name || '').trim();
  if (!n) return null;
  const store = _ttClassStore();
  const cur = store[n];
  if (cur && isFinite(cur.h)) return cur;
  /* not registered yet (e.g. a class outside the loaded timetable) —
   * deterministic golden-angle hash, same fixed lightness */
  let h = 5381;
  for (let i = 0; i < n.length; i++) h = ((h * 33) ^ n.charCodeAt(i)) >>> 0;
  h = (((h % 360) * 137 + 60) % 360);
  if (h < 16 || h > 344) h = 16 + ((h * 0.9) % 328);
  return { h: Math.round(h * 10) / 10, l: 60 };
}
function _clsHue_(name) {
  const info = _clsColorInfo_(name);
  return info ? info.h : 205;
}
function _clsBadge_(name) {
  if (!name) return '';
  const nm = String(name);
  const info = _clsColorInfo_(nm) || { h: 205, l: 60 };
  return '<span class="cl cls" style="--ch:' + info.h + ';--cl:' + info.l + '%">' +
    escapeHtml(nm) + '</span>';
}
/* ── v2.3.1 — THE CLASSIC SCHOOL TABLE ──
 * Days as rows; the header numbers the week's sessions (1, 2, 3 … with
 * the time under each number). A day with no session at a column leaves
 * the cell empty — the week's real shape, exactly like the paper grid.
 * A special teacher's parallel duty sessions stack in the same cell with
 * the contact name under them; TODAY's row and the class running now are
 * highlighted. */
function myScheduleGridHtml(days, opts) {
  const ar = LANG === 'ar';
  ttRegisterClasses(days);
  const names = TT_DAY_NAMES[ar ? 'ar' : 'en'];
  const now = new Date();
  const todayNum = now.getDay();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const weekOrder = (days || []).slice().sort((a, b) => (Number(a.dayNum) || 0) - (Number(b.dayNum) || 0));
  /* v3.9 — THE GRID IS THE PAPER TABLE: every school day of the week gets
   * its row / day card — Sunday to Thursday, plus any extra day the data
   * carries (a school that also teaches Friday/Saturday). A day with no
   * sessions shows an empty row / «لا حصص» bar — exactly like the printed
   * general table, so a free day is visible instead of MISSING (the
   * «where is Monday?» complaint). The list stays upcoming-only. */
  const weekDays = (function () {
    if (!weekOrder.length) return weekOrder;
    const have = {};
    weekOrder.forEach((d) => { have[Number(d.dayNum) || 0] = d; });
    const seq = [0, 1, 2, 3, 4];                    /* Sunday–Thursday */
    weekOrder.forEach((d) => {
      const n = Number(d.dayNum) || 0;
      if (seq.indexOf(n) < 0) seq.push(n);          /* Fri/Sat data days ride at the end */
    });
    seq.sort((a, b) => a - b);
    return seq.map((n) => have[n] || { dayNum: n, day: '', sessions: [] });
  })();
  /* ── v2.3.2/3 — THE HEADER QUESTION ── a special teacher's week mixes
   * times from SEVERAL grade templates (own class 8:00, duty 8:15…), so
   * ONE header row cannot label every day. Duty present → ONE CLEAN CARD
   * PER DAY: a day bar on top, then THAT day's own table — its numbered
   * header over exactly its own cells, so header and cells always align.
   * Normal weeks keep the classic single-header grid. */
  const perDay = weekOrder.some((d) => (d.sessions || []).some((s) => !!s.duty));
  /* ── shared cell painter ── parallel / duty slots: one bordered box per
   * session (duty dashed purple with a one-tap 📞), own lesson sorts
   * FIRST, duty after; a plain own-only cell stays flat. */
  /* v3.9 — THE SESSION'S OWN NUMBER, ON THE CARD: every session carries
   * the school's own period number (the general table's session number,
   * riding from the server). The card prints it as a tiny chip beside the
   * time — inline, so every card keeps the exact same size — and the
   * header above the column prints the same number (joined «2·3» when one
   * wall-clock minute hosts two different periods). The order-number
   * («first column = 1») is dead everywhere. */
  const sessPeriodNo = (s) => {
    const p = String((s && s.period) || '').trim();
    return /^\d+$/.test(p) ? String(Number(p)) : '';
  };
  /* one shared painter for the inline «number + time» line */
  const timeRowHtml = (s, dayNum, withNo) => {
    const no = withNo ? sessPeriodNo(s) : '';
    return '<span class="crow">' +
      '<span class="ctm"' + tDirAttr() + '>' + tRangeHtml(s.time, ttTimeRangeParts(s, dayNum).end || null) + '</span>' +
      (no ? '<span class="cno">' + no + '</span>' : '') +
      '</span>';
  };
  const cellHtml = (rawList, dayNum, isToday, colPs) => {
    const list = (rawList || []).slice()
      .sort((a, b) => _ttMin(a.time) - _ttMin(b.time) || (!!a.duty) - (!!b.duty));
    if (!list.length) return '<td></td>';
    /* v2.11 — SAME live marks as the list view (one shared engine):
     * every parallel session at the running/next minute lights together */
    const marks = ttLiveMarks(list, dayNum, isToday, nowMin);
    const nowCell = marks.now.some(Boolean);
    const nextCell = marks.next.some(Boolean);
    const multi = list.length > 1;
    const hasDuty = list.some((s) => !!s.duty);
    const mkBox = (s, i) => {
      const subj = (LANG === 'ar') ? (s.subjectAr || s.subject || '') : (s.subject || s.subjectAr || '');
      const isDuty = !!s.duty;
      const boxNow = !!marks.now[i];
      const boxNext = !boxNow && !!marks.next[i];
      /* v3.6 — duty rides in TWO shapes: duty:{name,phone} (myspecial
       * merge) or duty:true + dutyTeacherName/Phone (school mytimetable
       * duty rows) — both normalized here like the list does */
      const dObj = (s.duty && typeof s.duty === 'object') ? s.duty
        : (isDuty ? { name: String(s.dutyTeacherName || ''), phone: String(s.dutyTeacherPhone || '') } : null);
      const ph = dObj ? String(dObj.phone || '').replace(/[^+\d]/g, '') : '';
      /* v2.6.3 — IDENTICAL CARD SIZES: every box carries the same
       * skeleton — break pill on top + time line + subject block + class
       * band + contact row; own sessions carry an invisible ghost of the
       * contact rows so every card in the grid is exactly the same height */
      const callRow = dObj && dObj.name
        ? (ph
          ? '<a href="tel:' + escapeHtml(ph) + '" class="dtel" dir="ltr" title="' + escapeHtml(String(dObj.phone)) + '" aria-label="' + escapeHtml(t('spContact')) + '">📞</a>'
          : '<span class="dtel dtel-none" aria-hidden="true">' + escapeHtml(t('spNoPhone')) + '</span>')
        : '';
      const contactRow = dObj && dObj.name
        ? '<span class="dty">👤 <span class="dtn">' + escapeHtml(dObj.name) + '</span>' + callRow + '</span>'
        : '<span class="dty dty-ghost" aria-hidden="true"><span class="dtn"></span><span class="dtel"></span></span>';
      /* v3.5 — THE BREAK PILL: every card carries the SAME break row —
       * the real pill when a break follows this session, an invisible
       * ghost when it does not — so EVERY card is exactly the same size
       * with or without a break. The pill can widen the column to fit
       * its text; that keeps the card perfect, never squeezed. */
      /* v3.6 — THE BREAK PILL ON TOP: the badge rides as the FIRST
       * element of the card (above the time line) for the session that
       * sits right BEFORE the break — exactly where the school asked
       * for it. A session that starts right AFTER a break wears a thin
       * amber top edge (after-brk) so the boundary is visible on both
       * sides; the ghost keeps every card the same size. */
      const brkCell = s.breakAfter ? ttBreakBadgeHtml(s.breakAfter, 'cell') : '<span class="tt-cellbrk ghost" aria-hidden="true"></span>';
      const afterBrk = s.afterBreak ? ' after-brk' : '';
      /* v4.0.2 — a session with NO class still carries an invisible ghost
       * of the class band, so every card in the grid is EXACTLY the same
       * height with or without a class chip. */
      const clsBand = s['class'] ? _clsBadge_(s['class']) : '<span class="cl ghost-cl" aria-hidden="true"></span>';
      return '<div class="tt-cellbox' + (isDuty ? ' is-duty' : '') + (boxNow ? ' is-now' : '') + (boxNext ? ' is-next' : '') + afterBrk + '"' +
        (s.afterBreak && s.postBreakNote ? ' title="' + escapeHtml(s.postBreakNote) + '"' : '') + '>' +
        brkCell +
        timeRowHtml(s, dayNum, true) +
        '<span class="sb">' + escapeHtml(subj) + '</span>' +
        clsBand +
        contactRow +
        '</div>';
    };
    let inner;
    /* v2.6.3: in the per-day cards EVERY cell is boxed (own-only cells too)
     * so the whole day reads as one uniform grid; the classic weekly table
     * keeps the normal teacher's plain flat cell — no boxes, no noise */
    if (perDay || multi || hasDuty) {
      inner = list.map(mkBox).join('');
    } else {
      const s = list[0];
      const subj = (LANG === 'ar') ? (s.subjectAr || s.subject || '') : (s.subject || s.subjectAr || '');
      /* v3.5 — the flat cell carries the SAME break row skeleton (real
       * pill or invisible ghost) so every row of the classic weekly grid
       * keeps one uniform height, with or without breaks.
       * v3.6 — the pill is the FIRST element (on top, like the boxed
       * cards) and the time line is bidi-built. */
      const brkFlat = s.breakAfter ? ttBreakBadgeHtml(s.breakAfter, 'cell') : '<span class="tt-cellbrk ghost" aria-hidden="true"></span>';
      /* v3.9 — the flat cell shows its own number chip ONLY when the
       * column itself is mixed («2·3») — a clean single-template column
       * already says the number once in the header, the paper-table way */
      const mixedCol = Array.isArray(colPs) && colPs.length > 1;
      /* v4.0.2 — the flat row carries the SAME skeleton (ghost break pill
       * + ghost class band when missing) so every row of the classic
       * weekly grid keeps one uniform height, no matter what it holds */
      const clsFlat = s['class'] ? _clsBadge_(s['class']) : '<span class="cl ghost-cl" aria-hidden="true"></span>';
      inner = brkFlat +
        timeRowHtml(s, dayNum, mixedCol) +
        '<span class="sb">' + escapeHtml(subj) + '</span>' +
        clsFlat;
    }
    const cls = [multi ? 'has-multi' : '', nowCell ? 'is-now' : '', nextCell ? 'is-next' : '',
      list.some((s0) => s0.afterBreak) ? 'after-brk' : ''].filter(Boolean).join(' ');
    return '<td' + (cls ? ' class="' + cls + '"' : '') + '>' + inner + '</td>';
  };
  /* v2.11 — header = period number + start time (+ end time when known)
   * v3.6 — bidi-built times (rtl container + <bdi> islands in Arabic) */
  const hdCell = (n, tm, endTm) => '<th><span class="gn">' + n + '</span>' +
    '<span class="gt"' + tDirAttr() + '>' + tTimeHtml(tm) + '</span>' +
    (endTm ? '<span class="gte"' + tDirAttr() + '>– ' + tTimeHtml(endTm) + '</span>' : '') + '</th>';
  let tableHtml;
  if (perDay) {
    /* v3.9 — THE ENTIRE WEEK, ALWAYS: the per-day cards used to follow
     * the list's today-first order and DROP the days that already passed
     * — late in the school week that left only one or two day cards, and
     * the timetable read as «only today». The grid is the WHOLE paper
     * table: every day of the week in its natural order (Sunday first),
     * past days included, today highlighted and auto-scrolled to. The
     * list keeps its today-first upcoming order — that is its job. */
    tableHtml = weekDays.map((d) => {
      const dayNum = Number(d.dayNum) || 0;
      const isToday = dayNum === todayNum;
      const relChip = isToday ? '<span class="dtdy">' + escapeHtml(t('myClToday')) + '</span>' : '';
      const slots = [];
      (d.sessions || []).slice()
        .sort((a, b) => _ttMin(a.time) - _ttMin(b.time) || (!!a.duty) - (!!b.duty))
        .forEach((s) => {
          const k = String(s.time || '');
          if (!k) return;
          if (!slots.length || slots[slots.length - 1].t !== k) slots.push({ t: k, list: [] });
          slots[slots.length - 1].list.push(s);
        });
      const dayName = escapeHtml(names[dayNum] || d.day || '');
      if (!slots.length) {
        return '<div class="tt-daycard' + (isToday ? ' today' : '') + '">' +
          '<div class="tt-daybar"><span class="dn">' + dayName + '</span>' +
          '<span class="dnone">' + escapeHtml(ar ? 'لا حصص' : 'No sessions') + '</span>' + relChip +
          '</div></div>';
      }
      const cnt = slots.reduce((a, g) => a + g.list.length, 0);
      const endOfSlot = (g) => {
        try {
          const w = nnSessionWindow(g.list[0], dayNum);
          if (w && w.end > w.start) return _min2hhmm_(w.end);
        } catch (e) {}
        return '';
      };
      /* v3.9 — the header number = the slot's own PERIOD numberS (the
       * school's session numbers riding on every session): one number
       * when the slot agrees, joined «2·3» when two grades share the same
       * wall-clock minute with different period numbers — each card
       * below carries its own number chip, so nothing is ambiguous.
       * Order numbering (1,2,3…) ONLY as the legacy fallback when the
       * data carries no periods at all. */
      const slotNum = (g, i) => {
        const ps = [];
        (g.list || []).forEach((s) => {
          const p = sessPeriodNo(s);
          if (p && ps.indexOf(Number(p)) < 0) ps.push(Number(p));
        });
        ps.sort((a, b) => a - b);
        if (ps.length) return ps.join('·');
        return String(i + 1);
      };
      return '<div class="tt-daycard' + (isToday ? ' today' : '') + '">' +
        '<div class="tt-daybar">' +
          '<span class="dn">' + dayName + '</span>' +
          '<span class="dcnt">' + cnt + '</span>' + relChip +
        '</div>' +
        '<div class="tt-daywrap"><table class="tt-grid tt-grid-day">' +
          '<tr>' + slots.map((g, i) => hdCell(slotNum(g, i), g.t, endOfSlot(g))).join('') + '</tr>' +
          '<tr>' + slots.map((g) => cellHtml(g.list, dayNum, isToday)).join('') + '</tr>' +
        '</table></div></div>';
    }).join('');
  } else {
    /* the classic weekly grid — one header row, days as rows */
    const seen = {}, cols = [];
    weekOrder.forEach((d) => (d.sessions || []).forEach((s) => {
      const k = String(s.time || '');
      if (k && !seen[k]) { seen[k] = true; cols.push(k); }
    }));
    cols.sort((a, b) => _ttMin(a) - _ttMin(b));
    /* v2.11 — column end time: shown in the header only when every day
     * at that start time ends at the same minute (mixed grade durations
     * leave it to each cell's own time line) */
    const colEnd = (tm) => {
      let found = null;
      weekDays.forEach((d) => {
        const dayNum = Number(d.dayNum) || 0;
        (d.sessions || []).forEach((s) => {
          if (String(s.time || '') !== tm) return;
          try {
            const w = nnSessionWindow(s, dayNum);
            const e = w && w.end > w.start ? _min2hhmm_(w.end) : '';
            if (!e) return;
            if (found === null) found = e;
            else if (found !== e) found = 'mixed';
          } catch (err) {}
        });
      });
      return (found && found !== 'mixed') ? found : '';
    };
    /* v3.9 — THE HEADER NUMBER IS THE SESSION'S OWN NUMBER: for each
     * time column, collect the period numbers of every session that sits
     * in it across the week. One number → the header shows exactly the
     * general table's session number (a teacher whose subject never runs
     * in period 1 sees «2» first, never «1»). Two grades sharing the same
     * start minute with different periods → the honest «2·3». The old
     * column ORDER number (1,2,3…) is dead — that was the wrong-number
     * bug. Order numbering only returns as the legacy fallback when no
     * session carries a period at all. */
    const colPsMap = {};
    const anyPeriodNum = weekDays.some((d) => (d.sessions || []).some((s) => sessPeriodNo(s)));
    cols.forEach((tm) => {
      const ps = [];
      weekDays.forEach((d) => (d.sessions || []).forEach((s) => {
        if (String(s.time || '') !== tm) return;
        const p = sessPeriodNo(s);
        if (p && ps.indexOf(Number(p)) < 0) ps.push(Number(p));
      }));
      ps.sort((a, b) => a - b);
      colPsMap[tm] = ps;
    });
    const head = '<tr><th class="dayname">' + escapeHtml(ar ? 'اليوم' : 'Day') + '</th>' +
      cols.map((tm, i) => hdCell((anyPeriodNum && colPsMap[tm] && colPsMap[tm].length) ? colPsMap[tm].join('·') : String(i + 1), tm, colEnd(tm))).join('') + '</tr>';
    const rows = weekDays.map((d) => {
      const dayNum = Number(d.dayNum) || 0;
      const isToday = dayNum === todayNum;
      const byTime = {};
      (d.sessions || []).forEach((s) => {
        const k = String(s.time || '');
        if (!k) return;
        if (!byTime[k]) byTime[k] = [];
        byTime[k].push(s);
      });
      return '<tr' + (isToday ? ' class="today"' : '') + '><td class="dayname">' +
        escapeHtml(names[dayNum] || d.day || '') + '</td>' +
        cols.map((tm) => cellHtml(byTime[tm], dayNum, isToday, colPsMap[tm])).join('') + '</tr>';
    }).join('');
    tableHtml = '<div class="tt-gridwrap"><table class="tt-grid">' + head + rows + '</table></div>';
  }
  /* v2.6.0: hero removed here too — the grid opens ON the running class
   * (auto-scroll) instead of under a panel that repeated it.
   * v2.6.1: the same slim "what's next" line — "done for today — next
   * tomorrow / next week (Sunday)" — sits under the saved-copy line. */
  try { ttSyncNowChip(days); } catch (eChip2) {}
  return ttSavedLine(opts) + ttNextStatusLine(days) + tableHtml;
}
async function fetchMyTimetable() {
  const id = notifTeacherId();
  const nm = notifCurrentName();
  return notifyGet('action=mytimetable&id=' + encodeURIComponent(id) + '&name=' + encodeURIComponent(nm));
}
/* v1.5: ONE shared loader for the Settings card (#myClList) and the
 * home-screen modal (#msList) — cache-first:
 *   1) if this phone already saved a copy for THIS teacher → paint it
 *      instantly (with the "saved on this phone · updated …" line). It
 *      opens with zero waiting and works fully OFFLINE.
 *   2) then fetch fresh from the school in the background; on success the
 *      saved copy is replaced (and re-saved with a new timestamp).
 *   3) on failure the saved copy stays visible with an
 *      "offline — showing your saved timetable" note instead of an error. */
/* v2.6.0 — after a paint, slide the freshly shown schedule to the class
 * running now (else the next one, else today). Fires ONCE per open: the
 * cache-first paint jumps, and the background refresh that repaints with
 * fresh school data does NOT yank the teacher back to the top. */
function ttJumpAfterPaint(box) {
  if (!box || box.dataset.jumped === '1') return;
  setTimeout(() => {
    let ok = false;
    try { ok = schedJumpToNow(box); } catch (eJ) {}
    if (ok) box.dataset.jumped = '1';
  }, 60);
}
async function ttLoadInto(box, force, opts) {
  opts = opts || {};
  const wantJump = opts.jump === true;
  if (!box) return;
  const id = notifTeacherId();
  const nm = notifCurrentName();
  if (!id && !nm) { box.innerHTML = '<div class="empty">' + escapeHtml(t('myClNeedId')) + '</div>'; return; }
  const who = id + '|' + nm;
  if (!force && box.dataset.who === who && box.dataset.done === '1') return;
  box.dataset.who = who;
  ttCacheClearIfTeacher(id);
  const cache = ttCacheGet();
  const cacheMine = !!(cache && String(cache.id || '') === String(id || ''));
  if (cacheMine) {
    /* v2.0.0: the DUTY classes ride in the shown schedule */
    box.innerHTML = scheduleHtmlFor(ttDaysWithDuty(cache.days), { savedTs: cache.ts });
    box.dataset.done = '1';
    if (wantJump) ttJumpAfterPaint(box);   /* v2.6.0: open → land on NOW */
  } else {
    box.innerHTML = '<div class="empty">' + escapeHtml(t('myClLoading')) + '</div>';
  }
  try {
    /* v2.2.1 — RETRY, ALWAYS: the school server (Google Apps Script) is
     * often cold and slow, and one dropped or slow call used to land as
     * a bogus "No classes found for this ID" (or an error) on the
     * schedule screen. Now the first try gets 18 s, a failure or timeout
     * is logged and retried ONCE automatically (12 s) before anything is
     * shown — the "sometimes no schedule" complaint. The saved copy
     * keeps the screen useful meanwhile. */
    const tryFetch = (ms) => Promise.race([
      fetchMyTimetable(),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))
    ]);
    let r = null;
    try { r = await tryFetch(18000); }
    catch (e1) {
      try { appLog('warn', 'timetable: first try failed (' + ((e1 && e1.message) || e1) + ') — retrying once'); } catch (eL1) {}
      r = await tryFetch(12000);                       /* second try — throws through if it fails too */
    }
    if (!r || !r.ok) throw new Error((r && r.error) || 'bad response');
    ttBevCheck(r && r.bev, 'timetable');   /* v4.0.1 — is the school server new enough for the plan's own slot times? */
    const days = (r && r.days) || [];
    if (!days.length) {
      /* v2.0.0 — a special teacher with NO own timetable sees their duty
       * classes AS their schedule (saved like any timetable, so the
       * offline reminders and the calendar file work the same way). */
      const dutyDays = ttDaysWithDuty([]);
      if (dutyDays.length) {
        ttCacheSet(id, dutyDays);
        try { ttScheduleLocalReminders(); } catch (eDS1) {}
        try { calMetaRefresh(); } catch (eDS2) {}
        box.innerHTML = scheduleHtmlFor(dutyDays, { savedTs: Date.now() });
        box.dataset.done = '1';
        if (wantJump) ttJumpAfterPaint(box);   /* v2.6.0: special teacher's duty-only schedule lands on NOW */
      } else {
        /* v3.6 — NEVER conclude "no classes" while the special list is
         * still in flight: the boot refresh used to fire 3.5 s later, so
         * a special teacher opened an empty screen every single time
         * (and forever when that one call failed). Now the schedule load
         * itself waits for ONE special refresh before giving up. */
        try { await specialRefresh(); } catch (eSR) {}
        const dutyDays2 = ttDaysWithDuty([]);
        if (dutyDays2.length) {
          ttCacheSet(id, dutyDays2);
          try { ttScheduleLocalReminders(); } catch (eDS3) {}
          try { calMetaRefresh(); } catch (eDS4) {}
          box.innerHTML = scheduleHtmlFor(dutyDays2, { savedTs: Date.now() });
          box.dataset.done = '1';
          if (wantJump) ttJumpAfterPaint(box);
          return;
        }
        const sp0 = specialGet();
        const spCls0 = (sp0 && sp0.special && Array.isArray(sp0.classes))
          ? sp0.classes.map((c0) => String(c0.cls || c0.classId || '')).filter(Boolean) : [];
        if (spCls0.length) {
          /* v3.6 — the teacher IS special and the school knows it, but
           * the timetable sheet has no rows for the assigned classes yet.
           * SAY SO — which classes, and what fixes it — never a bare
           * "no classes found" that reads like a broken app. */
          box.innerHTML = '<div class="empty">' + escapeHtml(t('spDutyNoSess', { c: spCls0.join(' · ') })) + '</div>';
          box.dataset.done = '1';
          return;
        }
        if (!cacheMine) {
          box.innerHTML = '<div class="empty">' + escapeHtml(t('myClNone') + ((r && r.note) ? ' — ' + r.note : '')) + '</div>';
        }
      }
      return;
    }
    ttCacheSet(id, days);
    /* v1.5.1: the saved copy changed → re-arm the offline reminders */
    try { ttScheduleLocalReminders(); } catch (eTT1) {}
    /* v1.8.0: refresh the school rules too (term/breaks may have moved with
       the timetable) — best-effort, never blocks the schedule painting */
    try { calMetaRefresh(); } catch (eTT2) {}
    /* v2.0.0: the DUTY classes ride in the shown schedule */
    box.innerHTML = scheduleHtmlFor(ttDaysWithDuty(days), { savedTs: Date.now() });
    box.dataset.done = '1';
    if (wantJump) ttJumpAfterPaint(box);   /* v2.6.0: first fresh paint (no saved copy) lands on NOW */
  } catch (e) {
    if (!cacheMine) {
      box.innerHTML = '<div class="empty">' + escapeHtml(t('myClErr') + ((e && e.message) ? ' — ' + e.message : '')) + '</div>';
    } else if (force) {
      /* an explicit refresh failed → keep showing the saved copy, marked offline.
       * v2.1.0: the duty classes ride in the OFFLINE view too — the last
       * saved timetable is always shown MERGED, never a half picture. */
      box.innerHTML = scheduleHtmlFor(ttDaysWithDuty(cache.days), { savedTs: cache.ts, offline: true });
    }
  }
}
async function notifMyClassesLoad(force) {
  /* v2.6.0: the settings card jumps to NOW only on an explicit load
   * (refresh tap, teacher code just saved) — the boot-time load must not
   * yank the page while the teacher is somewhere else. */
  await ttLoadInto($('myClList'), !!force, { jump: !!force });
}
/* ── v1.4.1: “My schedule” on the HOME screen — one tap, no settings.
 *    v1.4.2: fully theme-aware (uses the app's CSS variables — works in
 *    dark AND light themes), compact chip grid, 12-hour times. Same data
 *    as the Settings card, plus Refresh and the self-test button (no
 *    admin token — it only ever reaches this phone). ── */
function myScheduleModal(full) {
  /* v2.6.2 — no argument = follow the saved schedule mode (full-screen or
   * card); callers can force one with true/false. */
  if (typeof full === 'undefined') full = scheduleFullGet();
  if ($('msOv')) return;
  const ov = document.createElement('div');
  ov.id = 'msOv';
  ov.className = 'ms-ov' + (full ? ' fullscr' : '');
  const card = document.createElement('div');
  card.className = 'ms-card';
  card.innerHTML =
    /* v2.6.3 — THE HEADER: card mode keeps the ⏱ NOW chip; full-screen
       mode is stripped to what the school asked for — the schedule
       itself, the list ⇄ table switch, a small ⛶ back-to-card button
       and the ✕ that just clears the screen. NO footer rows at all in
       full-screen mode. */
    '<div class="ms-hd">' +
      '<svg class="ic"><use href="#i-clock"/></svg>' +
      '<b style="flex:1">' + escapeHtml(t('mySchedTitle')) + '</b>' +
      '<span class="vseg" role="group">' +
        (full ? '' :
          '<button id="msNow" class="vbtn vbtn-now" type="button" title="' + escapeHtml(t('nnJump')) + '" aria-label="' + escapeHtml(t('nnJump')) + '"><svg class="ic"><use href="#i-focus"/></svg><span id="msNowLbl">' + escapeHtml(t('myClNow')) + '</span></button>') +
        '<button id="msViewList" class="vbtn" type="button" title="' + escapeHtml(t('schedViewList')) + '" aria-label="' + escapeHtml(t('schedViewList')) + '">☰</button>' +
        '<button id="msViewGrid" class="vbtn" type="button" title="' + escapeHtml(t('schedViewGrid')) + '" aria-label="' + escapeHtml(t('schedViewGrid')) + '">▦</button>' +
      '</span>' +
      /* v2.7.1 — الجدول العام lives in the FULL-TABLE header too: 📖 opens
       * the grade timings on top of the full-screen schedule (before it,
       * the button only existed in the card footer) */
      (full ? '<button id="msTpl" class="bclose" type="button" title="' + escapeHtml(t('tplBtn')) + '" aria-label="' + escapeHtml(t('tplBtn')) + '">📖</button>' +
              /* v2.13 — the FULL-SCREEN schedule supports calendar sync too:
               * 📅 opens the same class-alarms modal (sync now, reminder
               * times, the remove guide) — no need to go back to the card */
              '<button id="msCal" class="bclose" type="button" title="' + escapeHtml(t('msCalSet')) + '" aria-label="' + escapeHtml(t('msCalSet')) + '">📅</button>' +
              '<button id="msFull" class="bclose" type="button" title="' + escapeHtml(t('schedCardBtn')) + '" aria-label="' + escapeHtml(t('schedCardBtn')) + '">⛶</button>' : '') +
      '<button id="msClose" class="bclose" type="button">✕</button>' +
    '</div>' +
    '<div id="msList" class="ms-list"><div class="empty">' + escapeHtml(t('myClLoading')) + '</div></div>' +
    (full ? '' :
      /* v2.6.3 — the CARD-ONLY footer: exactly THREE buttons —
       * "class alarms" (opens the calendar/reminder settings modal, which
       * also holds the remove-test action and the remove-all file), the
       * grade timings renamed "الجدول العام", and the ⛶ full-screen
       * switch. Refresh is gone (opening the schedule already refreshes
       * in the background); the test button lives in the settings card. */
      '<div class="ms-foot" style="margin-top:10px">' +
        '<button id="msAddAll" class="btn2 primary" type="button" style="flex:1.3"><svg class="ic"><use href="#i-cal"/></svg> ' + escapeHtml(t('msCalSet')) + '</button>' +
        '<button id="msTpl" class="btn2" type="button" style="flex:1"><svg class="ic"><use href="#i-book"/></svg> ' + escapeHtml(t('tplBtn')) + '</button>' +
        '<button id="msFull" class="btn2" type="button" style="flex:1"><svg class="ic"><use href="#i-monitor"/></svg> ' + escapeHtml(t('schedFull')) + '</button>' +
      '</div>');
  ov.appendChild(card);
  document.body.appendChild(ov);
  $('msClose').addEventListener('click', () => { try { ov.remove(); } catch (e) {} });
  /* v2.6.0/3: the ⏱ NOW chip (card mode only) — slide the schedule to the
   * class running now; in full mode the schedule auto-jumps on open and
   * lands on the first card when today is already over */
  const msNowBtn = $('msNow');
  if (msNowBtn) msNowBtn.addEventListener('click', () => { try { schedJumpToNow($('msList')); } catch (eNw) {} });
  /* v2.3.1: the view switch — repaints with the saved preference */
  $('msViewList').addEventListener('click', () => scheduleViewSet('list'));
  $('msViewGrid').addEventListener('click', () => scheduleViewSet('grid'));
  schedViewButtonsSync();
  ov.addEventListener('click', (e2) => { if (e2.target === ov) { try { ov.remove(); } catch (e) {} } });
  /* v2.6.2/3: the ⛶ schedule-mode toggle — in the header (full mode) or
   * the card footer; flips the saved mode and reopens in the other shape */
  const msFullBtn = $('msFull');
  if (msFullBtn) msFullBtn.addEventListener('click', () => {
    try { scheduleFullSet(!full); } catch (eFs) {}
    try { ov.remove(); } catch (eFr) {}
    try { myScheduleModal(scheduleFullGet()); } catch (eFo) {}
  });
  /* v2.6.3: card-mode footer, first button — the class-alarms SETTINGS
   * modal (reminder times, the calendar file, remove-all, remove-test) */
  const msAddAllBtn = $('msAddAll');
  if (msAddAllBtn) msAddAllBtn.addEventListener('click', () => {
    try { ov.remove(); } catch (e0) {}     /* one modal at a time */
    try { gcalModal(); } catch (eAa) {}
  });
  /* v2.13 — the full-screen header 📅 opens the SAME alarms modal */
  const msCalBtn = $('msCal');
  if (msCalBtn) msCalBtn.addEventListener('click', () => {
    try { ov.remove(); } catch (e0) {}
    try { gcalModal(); } catch (eAa) {}
  });
  /* v2.6.3: card-mode footer, second button — الجدول العام (grade timings) */
  const msTplBtn = $('msTpl');
  if (msTplBtn) msTplBtn.addEventListener('click', () => { try { gradeTemplatesModal(); } catch (eTp) {} });
  loadMyScheduleBox(true);
}
/* home-screen button — one tap from the main view; asks for the teacher
 * code once if this phone has none yet */
wire('mySchedBtn', 'click', () => {
  if (!notifTeacherId() && !notifCurrentName()) { teacherCodeDialog(() => myScheduleModal()); return; }
  myScheduleModal();
});
/* v1.5: the modal now uses the SAME cache-first loader as the settings
 * card — opens instantly from the saved copy, refreshes in background. */
async function loadMyScheduleBox(force) {
  /* v2.6.0: opening the schedule ALWAYS lands on the correct position —
   * the class running now, else the next one, else today. */
  await ttLoadInto($('msList'), !!force, { jump: true });
  /* v4.1.0 — no auto-popup here anymore: the guide opens only when the
   * teacher asks for it; the resync banner lives in the settings card. */
}
/* ── v2.3.0 — GRADE TEMPLATES ("grade timings") ───────────────────────
 * One button on the schedule opens a modal with EVERY grade's general
 * timing straight from the school: the template name, the school days,
 * each period's start time, the period duration and every break — the
 * normal one and the prayer one — including which breaks are cancelled
 * for that grade (a cancelled break's time is split between the class
 * before and the class after). A teacher can check "when does grade 6
 * start?" without asking anyone. Public action=gradetemplates. */
async function gradeTemplatesModal(fresh) {
  /* reuse the open modal instead of stacking a second one */
  let ov = $('gtOv');
  if (!ov) {
    ov = document.createElement('div');
    ov.id = 'gtOv';
    ov.className = 'ms-ov';
    const card = document.createElement('div');
    card.className = 'ms-card';
    card.innerHTML =
      '<div class="ms-hd">' +
        '<svg class="ic"><use href="#i-book"/></svg>' +
        '<b style="flex:1">' + escapeHtml(t('tplTitle')) + '</b>' +
        '<button id="gtClose" class="bclose" type="button">✕</button>' +
      '</div>' +
      '<div id="gtList" class="ms-list"><div class="empty">' + escapeHtml(t('tplLoading')) + '</div></div>' +
      '<div class="ms-foot">' +
        '<button id="gtRefresh" class="btn2" type="button" style="flex:1"><svg class="ic"><use href="#i-refresh"/></svg> ' + escapeHtml(t('myClRefresh')) + '</button>' +
      '</div>';
    ov.appendChild(card);
    document.body.appendChild(ov);
    $('gtClose').addEventListener('click', () => { try { ov.remove(); } catch (e) {} });
    ov.addEventListener('click', (e2) => { if (e2.target === ov) { try { ov.remove(); } catch (e) {} } });
    $('gtRefresh').addEventListener('click', () => gradeTemplatesModal(true));
  }
  const list = $('gtList');
  const paint = (html) => { try { list.innerHTML = html; } catch (e) {} };
  if (!fresh) {
    try {
      const c = JSON.parse(localStorage.getItem(LS_GRADE_TPL) || 'null');
      if (c && c.ok && Array.isArray(c.gradeTypes) && c.gradeTypes.length) { paint(gradeTemplatesHtml(c)); return; }
    } catch (e) {}
  }
  paint('<div class="empty">' + escapeHtml(t('tplLoading')) + '</div>');
  try {
    const r = await Promise.race([
      notifyGet('action=gradetemplates'),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 15000))
    ]);
    if (!r || !r.ok || !Array.isArray(r.gradeTypes)) throw new Error((r && r.error) || 'bad response');
    try { localStorage.setItem(LS_GRADE_TPL, JSON.stringify({ ok: true, ts: Date.now(), gradeTypes: r.gradeTypes })); } catch (eLs) {}
    paint(gradeTemplatesHtml(r));
  } catch (e) {
    let cached = null;
    try {
      const c = JSON.parse(localStorage.getItem(LS_GRADE_TPL) || 'null');
      if (c && c.ok && Array.isArray(c.gradeTypes) && c.gradeTypes.length) cached = c;
    } catch (e2) {}
    /* v2.3.1: "timetable engine unavailable" means the DEPLOYED Apps Script
     * project does not define getGradeTemplatesPublic() — i.e. gas/Timetable.js
     * was never pasted (or is an old copy). Say exactly that instead of a bare
     * English error, so the admin knows the one step that fixes it. */
    const em = String((e && e.message) || '');
    const engineMissing = /engine unavailable|no grade templates/i.test(em);
    paint(cached
      ? gradeTemplatesHtml(cached) + '<div class="set-note" style="padding:8px 12px">' + escapeHtml(t('tplCached')) + '</div>'
      : '<div class="empty">' + escapeHtml(engineMissing ? t('tplEngineFail') : (t('tplErr') + (em ? ' — ' + em : ''))) + '</div>');
  }
}
/* v2.3.2 — the real day timeline, with the anchor semantics of the week
 * engine itself (WeekSchedule: a session runs right AFTER a break when
 * its period number = afterPeriod + 1). So afterPeriod = the 0-based
 * index of the session that FOLLOWS the break, and the break window is:
 * starts when the PREVIOUS period ends (periods[i-1] + duration), ends
 * when that next session starts (periods[i]). The old reading was off by
 * one and produced "10:25 – 10:25" on the school's real sheets. A break
 * with no afterPeriod drops into the first gap wide enough for it; an
 * anchor past the last period shows after the day (still visible). */
function _tplBreakPlan_(brks, periods, dur) {
  const D = (Number(dur) || 45);
  const P = periods || [];
  const pending = (brks || []).map((b) => ({ b: b, key: String(b.id || (String(b.name) + '|' + String(b.afterPeriod))) }));
  const placed = {};
  const out = [];
  const emit = (pb, i) => {
    placed[pb.key] = true;
    const b = pb.b;
    /* v3.5 — THE SHEET'S OWN TIMES WIN: a break with an explicit «من/إلى»
     * (startTime/endTime, typed from the paper general table) is shown
     * VERBATIM. Derived windows start when the previous session ends and
     * end when the next one starts — with THE 200-MINUTE GUARD: a window
     * wider than 3× the break's own minutes (or 3 h) is data noise, so
     * the sheet's own duration is printed instead. No more monster
     * breaks — the general table's real minutes. */
    const bDur = Number(b.duration) || 0;
    const exS = _ttMin(b.startTime), exE = _ttMin(b.endTime);
    let st, en;
    if (exS >= 0 && exE > exS) { st = exS; en = exE; }
    else {
      st = i > 0 ? _ttMin(P[i - 1]) + D : _ttMin(P[0]);
      en = (i < P.length) ? _ttMin(P[i]) : st + bDur;
      if (exS >= 0 && exS > st - D) st = exS;          /* explicit «من» */
      if (exE > 0 && exE > st) en = exE;               /* explicit «إلى» */
      if (!isFinite(en) || en <= st) en = st + bDur;
      if (!b.startTime && bDur > 0 && (en - st) > Math.max(3 * bDur, 180)) en = st + bDur;
    }
    out.push({ kind: 'b', brk: b, start: st, end: en });
  };
  P.forEach((tm, i) => {
    pending.forEach((pb) => {
      if (placed[pb.key]) return;
      const ap = Number(pb.b.afterPeriod);
      const anchored = isFinite(ap) && ap >= 0;
      let hit = anchored ? (ap === i) : false;
      if (!anchored && i > 0) {
        /* no anchor — drop it into the first gap wide enough for it */
        hit = (_ttMin(P[i]) - _ttMin(P[i - 1]) - D) >= (Number(pb.b.duration) || 0);
      }
      if (hit) emit(pb, i);
    });
    out.push({ kind: 'p', n: i + 1, time: tm });
  });
  pending.forEach((pb) => {
    if (placed[pb.key]) return;
    const ap = Number(pb.b.afterPeriod);
    if (isFinite(ap) && ap >= P.length) emit(pb, P.length);   /* after the last period */
    else emit(pb, 0);                                          /* unplaceable → still visible at the day start */
  });
  return out;
}
/* v2.3.1 — ONE CARD PER UNIQUE TIMING: J1/J2/J3 that share the exact same
 * days + period starts + duration + breaks are "the same thing" — they
 * collapse into a single card whose title lists the grades it covers
 * (J1_Language + J1_Level + J2_Language + … → "J1 · J2"), instead of a
 * stack of identical cards. The class count is the merged total. */
function gradeTemplatesHtml(data) {
  const ar = LANG === 'ar';
  const dayNames = TT_DAY_NAMES[ar ? 'ar' : 'en'];
  const fp = (g) => JSON.stringify([
    (g.days || []).map(String), (g.periods || []).map(String),
    Number(g.periodDuration) || 45,
    (g.breaks || []).map((b) => [String(b.id || ''), String(b.name || ''), Number(b.afterPeriod),
      Number(b.duration), String(b.startTime || ''), String(b.endTime || ''),
      !!b.divideMode, Number(b.earlyMin) || 0, !!b.cancelledForThisGrade])
  ]);
  const groups = [];
  (data.gradeTypes || []).forEach((g) => {
    const k = fp(g);
    let grp = null;
    for (let i = 0; i < groups.length; i++) if (groups[i].key === k) { grp = groups[i]; break; }
    if (grp) {
      grp.items.push(g);
      (g.classes || []).forEach((c) => { if (grp.classes.indexOf(c) === -1) grp.classes.push(c); });
    } else {
      groups.push({ key: k, items: [g], classes: (g.classes || []).slice() });
    }
  });
  const cards = groups.map((grp) => {
    const g0 = grp.items[0];
    /* the grades this timing covers — "J1_Language" and "J1_Level" → "J1" */
    const bases = [];
    grp.items.forEach((g) => {
      const b = String(g.gradeType || '').split('_')[0] || String(g.gradeType || '');
      if (bases.indexOf(b) === -1) bases.push(b);
    });
    bases.sort();
    const tplNames = [];
    grp.items.forEach((g) => { const n = String(g.templateName || ''); if (n && tplNames.indexOf(n) === -1) tplNames.push(n); });
    const days = (g0.days && g0.days.length ? g0.days : []).map((dn) => {
      const idx = dayNames.indexOf(String(dn || ''));
      return escapeHtml(idx >= 0 ? dayNames[idx] : String(dn || ''));
    }).join(' · ');
    const rows = (function () {
      /* v4.0.2 — EVERY PERIOD GETS ITS END TIME: the period ends when the
       * next thing on the day plan starts (the break that follows it, or
       * the next period); the last period ends at start + duration — the
       * general table's own start–end lines. */
      const plan = _tplBreakPlan_(g0.breaks, g0.periods, g0.periodDuration);
      const D = Number(g0.periodDuration) || 45;
      return plan.map((r, ri) => {
        if (r.kind === 'p') {
          const startM = _ttMin(r.time);
          let endM = startM + D;
          for (let nj = ri + 1; nj < plan.length; nj++) {
            const nx = plan[nj];
            const nxStart = (nx.kind === 'b') ? Number(nx.start) : _ttMin(nx.time);
            if (isFinite(nxStart) && nxStart > startM) { endM = nxStart; break; }
          }
          const range = fmtTime12(_min2hhmm_(startM)) + ' – ' + fmtTime12(_min2hhmm_(endM));
          return '<div class="gt-per"><span class="gt-n">' + r.n + '</span>' +
            '<span>' + escapeHtml(t('tplPeriod') + ' ' + r.n) + '</span>' +
            '<span style="margin-inline-start:auto" dir="' + (LANG === 'ar' ? 'rtl' : 'ltr') + '">' + escapeHtml(range) + '</span></div>';
        }
        const b = r.brk;
        const cancelled = !!b.cancelledForThisGrade;
        const bits = [escapeHtml(b.name || t('tplBreak')),
          escapeHtml(fmtTime12(_min2hhmm_(r.start)) + ' – ' + fmtTime12(_min2hhmm_(r.end)))];
        if (Number(b.duration) > 0) bits.push(Number(b.duration) + ' ' + t('tplMin'));
        if (b.divideMode) bits.push('🤲 ' + t('tplPrayer'));
        if (cancelled) bits.push('🚫 ' + t('tplCancelled'));
        return '<div class="gt-brk' + (cancelled ? ' is-cancelled' : '') + (b.divideMode ? ' is-prayer' : '') + '">' +
          bits.join(' · ') + '</div>';
      });
    })().join('');
    return '<div class="gt-card">' +
      '<div class="gt-hd"><b>' + escapeHtml(bases.join(' · ') || String(g0.gradeType || '')) + '</b>' +
        (tplNames.length === 1 ? '<span class="gt-tpl">' + escapeHtml(tplNames[0]) + '</span>' : '') +
        '<span class="gt-dur">' + escapeHtml(t('tplPerDur', { n: String(g0.periodDuration || 45) })) + '</span></div>' +
      (days ? '<div class="gt-days">' + days + '</div>' : '') +
      (rows ? '<div class="gt-tl">' + rows + '</div>' : '') +
      (grp.classes.length ? '<div class="gt-classes">' + escapeHtml(t('tplClasses', { n: String(grp.classes.length) })) + '</div>' : '') +
      '</div>';
  }).join('');
  return cards || '<div class="empty">' + escapeHtml(t('tplNone')) + '</div>';
}
/* ── v2.3.0 — OPEN THE SCHEDULE FROM A NOTIFICATION TAP ───────────────
 * The pushes carry https://rlsschools.github.io/#schedule and the
 * service worker opens /#schedule when no window was open. This opener
 * asks for the teacher code once (same as the home "My schedule"
 * button), then opens the schedule — and v2.6.0 makes the tap actually
 * DELIVER: the modal paints and slides straight to the class running
 * now (else the next one, else today), so the tap lands on the lesson
 * the reminder was about, never at the top of a long list. */
function openMyScheduleFromLink() {
  const open = () => { try { myScheduleModal(); } catch (e) {} };
  if (!notifTeacherId() && !notifCurrentName()) {
    try { teacherCodeDialog(open); return; } catch (e) { return; }
  }
  open();
}
/* the deep link itself — /#schedule (also accepts #timetable) */
function handleScheduleHash() {
  let hit = false;
  try {
    const h = String(location.hash || '').replace(/^#/, '');
    hit = h === 'schedule' || h === 'timetable' || /(^|&)schedule(&|$)/.test(h) || /(^|&)timetable(&|$)/.test(h);
    if (hit) history.replaceState(null, '', location.pathname + location.search);
  } catch (e) {}
  if (hit) setTimeout(openMyScheduleFromLink, 450);
}
/* ── v1.2 admin: schedule tomorrow's class reminders for everyone ──
 * v2.1.0 — THE ADMIN TOKEN FINALLY STICKS. The old code only saved the
 * token on the input's 'change' event (fires on blur) and only loaded it
 * back when the hidden admin panel was opened — so a token typed and
 * used straight away, or an action started from the phones / special
 * buttons (which sit OUTSIDE the panel), ran with an empty token and
 * "Enter the admin token first". Now: saved on EVERY keystroke,
 * restored at app start, and every admin action re-saves whatever is
 * in the box before it runs. */
function notifAdminToken() {
  const el = $('notifToken');
  const v = String((el && el.value) || '').trim();
  if (v) { try { localStorage.setItem(LS_NOTIF_ADMIN, v); } catch (e) {} }
  return v;
}
function notifAdminTokenRestore() {
  try {
    const v = localStorage.getItem(LS_NOTIF_ADMIN) || '';
    const el = $('notifToken');
    if (el && !el.value && v) el.value = v;
    const u = $('notifUrl');
    if (u && !u.value) u.value = notifGasUrl();
  } catch (e) {}
}
async function notifScheduleReminders() {
  const btn = $('notifRemindBtn');
  const token = notifAdminToken();
  if (!token) return notifOutMsg(t('notifNeedToken'));
  btn.disabled = true;
  notifOutMsg(t('notifSending'));
  try {
    const r = await notifyPost({ action: 'sendclassreminders', token: token });
    if (r && r.disabled) return notifOutMsg(t('wsDisabledNote'));
    if (!r || !r.ok) return notifOutMsg(notifErrHint((r && r.error) || t('notifFail')));
    if (r.already) notifOutMsg(t('myClAlready', { d: r.date || '' }));
    else notifOutMsg(t('myClSched', { n: String(r.scheduled || 0), t: String(r.teachers || 0), d: r.date || '' }));
  } catch (e) {
    notifOutMsg(t('notifFail') + ' — ' + (e && e.message ? e.message : e));
  }
  btn.disabled = false;
}
wire('notifRemindBtn', 'click', notifScheduleReminders);
wire('myClRefresh', 'click', () => { notifMyClassesLoad(true); try { specialRefresh(); } catch (eSpR) {} });
/* v3.8: the special card's Check button — one tap asks the school server
 * WHY the duty classes are empty/missing and shows the verdict inline. */
wire('spCheck', 'click', async () => {
  const b = $('spCheck');
  if (b) b.disabled = true;
  try {
    await specialRefresh();          /* fresh myspecial first — may fix it alone */
    const sp = specialGet();
    if (!(sp && sp.special && Array.isArray(sp.classes) && sp.classes.length)) {
      await specialDiagRun();        /* still nothing → the honest verdict */
    }
  } catch (eSpD) {}
  if (b) b.disabled = false;
});
/* v2.3.1: the settings card carries the same list ⇄ table switch */
wire('myClViewList', 'click', () => scheduleViewSet('list'));
wire('myClViewGrid', 'click', () => scheduleViewSet('grid'));
/* v2.6.0: the settings card's NOW chip — same jump as the home modal's */
wire('myClNow', 'click', () => { try { schedJumpToNow($('myClList')); } catch (eNw2) {} });
[['msViewList', 'schedViewList'], ['msViewGrid', 'schedViewGrid'],
 ['myClViewList', 'schedViewList'], ['myClViewGrid', 'schedViewGrid']].forEach(([id, k]) => {
  const b = $(id); if (b) { try { b.title = t(k); b.setAttribute('aria-label', t(k)); } catch (eVt) {} }
});
/* v2.6.0: the NOW chips follow the language too — label + tooltip. The
 * modal chip is rebuilt on every open with the live language, so only its
 * tooltip needs refreshing here; the settings card's label span updates
 * in place. */
try { ttSyncNowChipFromCache(); } catch (eNl0) {}
try { schedViewButtonsSync(); } catch (eSv) {}
/* v2.3.0: grade timings — same modal as the schedule's button */
wire('myClTplBtn', 'click', () => { try { gradeTemplatesModal(); } catch (eTpl) {} });

/* ── v1.2: teacher-facing test — sends the REAL class-reminder message
 *    for their next upcoming lesson right now. Works even on a day with
 *    no classes (Friday): it previews exactly what next week looks like. ── */
async function notifTestReminder(btnId) {
  const btn = btnId ? $(btnId) : $('myClTestBtn');
  if (!btn) return;
  btn.disabled = true;
  try {
    const r = await notifyPost({ action: 'testreminder', id: notifTeacherId(), name: notifCurrentName() });
    if (!r || !r.ok) throw new Error((r && r.error) || 'bad response');
    toast(t('myClTestSent'), 'ok');
    appLog('info', 'notify: test reminder sent' + (r.next ? ' (next lesson ' + r.next + ')' : ''));
  } catch (e) {
    /* v1.4.3 — clear, actionable hints: no device answered / old backend
       still asking for the admin token on tests */
    const m = String((e && e.message) || e);
    toast(m.indexOf('0 recipients') !== -1 ? t('notifZeroHint')
      : /token/i.test(m) ? t('notifTestOldBackend')
      : t('notifFail') + ' — ' + m, 'er');
  }
  btn.disabled = false;
}
wire('myClTestBtn', 'click', () => notifTestReminder());

/* ── v1.2 admin: preview the exact messages that WOULD be scheduled ── */
function notifTodayIso() {
  const d = new Date();
  return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
}
async function notifPreviewReminders() {
  const btn = $('notifPreviewBtn');
  const token = notifAdminToken();
  if (!token) return notifOutMsg(t('notifNeedToken'));
  btn.disabled = true;
  notifOutMsg(t('notifSending'));
  try {
    let pv = '';
    try { pv = String($('notifPreviewDate').value || ''); } catch (e0) {}
    const r = await notifyGet('action=previewreminders&token=' + encodeURIComponent(token) +
                              (/^\d{4}-\d{2}-\d{2}$/.test(pv) ? '&date=' + encodeURIComponent(pv) : ''));
    if (!r || !r.ok) return notifOutMsg(notifErrHint((r && r.error) || t('notifFail')));
    const items = r.items || [];
    if (!items.length) notifOutMsg(t('notifPreviewNone', { d: r.date || '' }));
    else {
      const rows = items.slice(0, 60).map((it) =>
        '<div class="nq-row"><b>' + escapeHtml(fmtTime12(it.time || '')) + '</b> — ' + escapeHtml(it.message || '') +
        ' <span style="opacity:.65">· ' + escapeHtml(it.teacher || '') +
        (it.id ? ' (' + escapeHtml(it.id) + ')' : '') + '</span></div>').join('');
      const more = items.length > 60 ? '<div class="nq-row" style="opacity:.65">… +' + (items.length - 60) + '</div>' : '';
      notifOutMsg('<b>' + escapeHtml(t('notifPreviewCount', { n: String(items.length), d: r.date || '', min: String(r.minutes || 3) })) + '</b>' + rows + more);
    }
  } catch (e) {
    notifOutMsg(t('notifFail') + ' — ' + (e && e.message ? e.message : e));
  }
  btn.disabled = false;
}
/* ── v1.2 admin: force-schedule TODAY's remaining classes right now
 *    (ignores the done-map — the "push my schedule to OneSignal" test) ── */
async function notifForceReminders() {
  const btn = $('notifForceBtn');
  const token = notifAdminToken();
  if (!token) return notifOutMsg(t('notifNeedToken'));
  btn.disabled = true;
  notifOutMsg(t('notifSending'));
  try {
    const r = await notifyPost({ action: 'sendclassreminders', token: token, date: notifTodayIso(), force: true });
    if (r && r.disabled) return notifOutMsg(t('wsDisabledNote'));
    if (!r || !r.ok) return notifOutMsg(notifErrHint((r && r.error) || t('notifFail')));
    notifOutMsg(t('myClSched', { n: String(r.scheduled || 0), t: String(r.teachers || 0), d: r.date || '' }));
  } catch (e) {
    notifOutMsg(t('notifFail') + ' — ' + (e && e.message ? e.message : e));
  }
  btn.disabled = false;
}
wire('notifPreviewBtn', 'click', notifPreviewReminders);
wire('notifForceBtn', 'click', notifForceReminders);

/* ── v1.4 admin: the WEEK ENGINE — see what is scheduled, build/rebuild ── */
async function notifWeekStatus() {
  const btn = $('wsStatusBtn');
  const token = notifAdminToken();
  if (!token) return notifOutMsg(t('notifNeedToken'));
  btn.disabled = true;
  notifOutMsg(t('notifSending'));
  try {
    const r = await notifyGet('action=weekstatus&token=' + encodeURIComponent(token));
    if (!r || !r.ok) return notifOutMsg(notifErrHint((r && r.error) || t('notifFail')));
    const st = r.state || {};
    const pw = r.perWeek || {};
    const cnt = (w) => String(pw[w] || 0);
    const lines = [
      '<b>Week ' + escapeHtml(r.week || '') + '</b> · engine ' + escapeHtml(r.engine || '') +
        (r.tickInstalled ? '' : ' — ⚠ wsTick trigger NOT installed (run setupWeekScheduleTriggers once)'),
      'active week: <b>' + escapeHtml(r.activeWeek || r.week || '') + '</b> · next: <b>' + escapeHtml(r.nextWeek || '') + '</b>',
      'subscribed: <b>' + String(r.subscribed || 0) + '</b> · digest ' + escapeHtml(fmtTime12(r.digestTime)) +
        ' · reminder −' + String(r.reminderMinutes || 0) + ' min',
      'this week ' + escapeHtml(r.week || '') + ': <b>' + cnt(r.week) + '</b> scheduled · next week ' +
        escapeHtml(r.nextWeek || '') + ': <b>' + cnt(r.nextWeek) + '</b>',
      'failed ' + String((r.counts && r.counts.failed) || 0) + ' · sent ' + String((r.counts && r.counts.sent) || 0) +
        ' · canceled ' + String((r.counts && r.counts.canceled) || 0),
      'state: ' + escapeHtml(String(st.status || '')) +
        (String(st.status) === 'building' ? ' (' + String(st.cursor || 0) + '/' + String(r.subscribed || 0) + ' teachers)' : '') +
        (st.builtAt ? ' · built ' + escapeHtml(String(st.builtAt).slice(0, 16).replace('T', ' ')) : '')
    ];
    (r.events || []).slice(0, 8).forEach((e1) => lines.push('<span style="opacity:.7">' + escapeHtml(e1) + '</span>'));
    notifOutMsg(lines.map((l) => '<div class="nq-row">' + l + '</div>').join(''));
  } catch (e) {
    notifOutMsg(t('notifFail') + ' — ' + (e && e.message ? e.message : e));
  }
  btn.disabled = false;
}
async function notifWeekBuild(next) {
  const btn = $('wsBuildBtn');
  const btn2 = $('wsBuildNextBtn');
  const token = notifAdminToken();
  if (!token) return notifOutMsg(t('notifNeedToken'));
  if (btn) btn.disabled = true;
  if (btn2) btn2.disabled = true;
  notifOutMsg(t('notifSending'));
  try {
    /* v1.4.1: next=1 works on ANY day — it always means the COMING
     * Sunday-start week, and the build finishes by itself. */
    const r = await notifyPost({ action: 'buildweek', token: token, next: next ? '1' : '', force: '1' });
    if (!r || !r.ok) return notifOutMsg(notifErrHint((r && r.error) || t('notifFail')));
    const wk = r.week || '';
    const head = t('wsBuildStarted', { w: wk });
    notifOutMsg(head + '<div class="nq-row">' + t('wsPlanFetching') + '</div>');
    /* v1.4.2: SHOW the created messages right here — twice, so the
     * batches that finish a few seconds apart are both visible. No
     * OneSignal dashboard needed; the same list is in the Scheduled tab. */
    const pull = async () => {
      try {
        const pl = await notifyGet('action=weekplan&token=' + encodeURIComponent(token) +
                                   '&week=' + encodeURIComponent(wk));
        if (pl && pl.ok) notifOutMsg(head + notifWeekPlanHtml(pl));
      } catch (e) { /* keep the build-started message */ }
    };
    setTimeout(pull, 6000);
    setTimeout(pull, 30000);
  } catch (e) {
    notifOutMsg(t('notifFail') + ' — ' + (e && e.message ? e.message : e));
  }
  if (btn) btn.disabled = false;
  if (btn2) btn2.disabled = false;
}
/* v1.4.2: render one week's scheduled pushes (12-hour times) — what the
 * Week engine created, exactly as OneSignal will fire it. */
function notifWeekPlanHtml(pl) {
  const items = pl.items || [];
  if (!items.length) return '<div class="nq-row">' + escapeHtml(t('wsPlanNone', { w: pl.week || '' })) + '</div>';
  const rows = items.slice(0, 40).map((it) =>
    '<div class="nq-row"><b>' + escapeHtml(fmtTime12(it.time || '')) + '</b> · ' + escapeHtml(it.date || '') +
    ' — ' + escapeHtml(it.message || '') +
    ' <span style="opacity:.65">· ' + escapeHtml(it.name || it.teacher || '') +
    ' (' + escapeHtml(it.type || '') + (it.status ? ' · ' + it.status : '') + ')</span></div>').join('');
  const more = items.length > 40 ? '<div class="nq-row" style="opacity:.65">… +' + (items.length - 40) + '</div>' : '';
  return '<b>' + escapeHtml(t('wsPlanCount', { n: String(pl.count || items.length), w: pl.week || '' })) + '</b>' + rows + more;
}
/* the one-line summary of the school rules currently applied to the file */
function calRulesText() {
  const alarm = ttAlarmSessions();
  if (!alarm.length) return '';
  const L = remLeadGet();
  const term = calTermEnd();
  return t('calRules', {
    r: String(L.normal), p: String(L.prayer), b: String(L.brk),
    d: term.end.toLocaleDateString(LANG === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  });
}
wire('wsStatusBtn', 'click', notifWeekStatus);
wire('wsBuildBtn', 'click', () => notifWeekBuild(false));
wire('wsBuildNextBtn', 'click', () => notifWeekBuild(true));

/* ── v1.3: teacher-code input in Settings — the code is VERIFIED against
 *    the Teacher sheet before it is saved; wrong codes are rejected here
 *    instead of silently breaking the classes/reminders later ── */
let notifIdBusy = false;
async function notifIdSave() {
  if (notifIdBusy) return;
  let v = '';
  try { v = String($('notifTeacherId').value || '').trim(); } catch (e) {}
  const cur = notifTeacherId();
  if (!v) {
    if (cur) notifClearCode();
    notifIdStatShow();
    notifSyncIdentity();
    return;
  }
  if (cur && v.toLowerCase() === cur.toLowerCase()) { notifIdStatShow(); return; }
  notifIdBusy = true;
  notifIdStatShow('', t('tcChecking'));
  const r = await notifVerifyCode(v);
  notifIdBusy = false;
  if (r && r.ok && r.verified) {
    notifSaveCode(r.id || v, r.name || '', true);
    notifIdStatShow('ok');
    return;
  }
  if (r && r.offline) {
    notifSaveCode(v, '', false);
    notifIdStatShow('', t('tcOffline'));
    return;
  }
  /* wrong code (or old backend) → keep the previous value on the phone */
  try { $('notifTeacherId').value = cur; } catch (e2) {}
  notifIdStatShow('er', r && r.oldBackend ? t('tcOldBackend') : t('tcBad'));
}
wire('notifTeacherId', 'change', notifIdSave);
wire('notifTeacherId', 'blur', notifIdSave);

/* ── v1.8.0: copy helper — shared by notification actions, the admin
 *    phone list and the deep link the worker opens when no window existed ── */
function copyPhone(p) {
  const num = String(p || '').trim();
  if (!num) return;
  const done = () => { try { toast(t('copied'), 'ok'); } catch (e) {} };
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(num).then(done).catch(() => copyPhoneFallback(num, done));
      return;
    }
  } catch (e) {}
  copyPhoneFallback(num, done);
}
function copyPhoneFallback(num, done) {
  try {
    const ta = document.createElement('textarea');
    ta.value = num; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    document.execCommand('copy'); ta.remove();
    if (typeof done === 'function') done();
  } catch (e) {}
}
/* worker → page: the “Copy” button on a class-reminder notification
 * v2.3.0: and a plain tap on a class reminder → the app opens (or comes
 * to the front) and the NOW & NEXT schedule is put on the screen */
try {
  navigator.serviceWorker.addEventListener('message', (ev) => {
    const d = ev && ev.data;
    if (!d) return;
    if (d.type === 'copy-phone' && d.phone) copyPhone(d.phone);
    if (d.type === 'rls-open-schedule') openMyScheduleFromLink();
  });
} catch (eSw) {}
/* deep link the worker opens when no window was open: /#copy=<number> */
(function () {
  try {
    const m = /^#copy=(.+)$/.exec(location.hash || '');
    if (m) { copyPhone(decodeURIComponent(m[1])); history.replaceState(null, '', location.pathname + location.search); }
  } catch (e) {}
})();

/* ── v1.8.0: the teacher's phone number — Settings row ── */
function notifPhoneSave() {
  const el = $('notifPhone');
  if (!el) return;
  const st = $('notifPhoneStat');
  const show = (txt, kind) => {
    if (!st) return;
    st.style.display = txt ? 'block' : 'none';
    st.textContent = txt;
    st.style.color = kind === 'ok' ? 'var(--gn)' : kind === 'er' ? 'var(--rd)' : 'var(--t1)';
  };
  const p = String(el.value || '').trim();
  if (!p) { phoneSet(''); show('', ''); return; }
  if (!phoneValid(p)) { show(t('phBad'), 'er'); return; }
  /* v2.3.0: normalised — 10 digits starting with 1 get the leading 0 back */
  phoneSet(phoneNormalize(p));
  phoneSyncServer('settings');
  phoneTagOneSignal();
  try { ttScheduleLocalReminders(); } catch (eR) {}   /* reminders now carry the number */
  show(t('phSaved'), 'ok');
  appLog('info', 'phone number saved on this phone');
}
wire('notifPhoneSave', 'click', notifPhoneSave);
wire('notifPhone', 'keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); notifPhoneSave(); } });

/* ── v1.9.0 → v4.0.3 — the reminder-times editor in Settings is GONE:
 * the three numbers live on the SYNC PAGE now (helper «تنبيهات الحصص»
 * boxes, remembered per teacher by the server) — one place, never two. */

/* v4.0.4 — the term editor is gone: no calTermMode/calTermSave wires */

/* v4.1.0 — the calUpdBtn/calRemoveBtn/icsBtn wires are GONE with the
 * ICS path — the calendar card is sync-only now. */

/* ── v1.8.0: admin — teachers' phone numbers (tap to call, one tap to copy) ── */
/* v4.0.2 — the admin output (phones / special / send) lives INSIDE the
 * collapsible «Send & schedule» panel. Every admin button opens the
 * panel FIRST now — before this, pressing «phone numbers» or «special
 * teachers» without opening the panel first wrote the result into a
 * hidden container: the button looked dead. THE SETTINGS-MANAGER BUG. */
function admEnsureNotifOut() {
  const panel = $('notifAdmin');
  if (panel && getComputedStyle(panel).display === 'none') {
    try { notifAdminToggle(); } catch (eT) {}
  }
}
function notifPhonesView() {
  admEnsureNotifOut();
  const out = $('notifOut');
  const token = notifAdminToken();
  out.style.display = 'block';
  out.innerHTML = '<b>' + escapeHtml(t('phonesTitle')) + '</b><div style="opacity:.7">…</div>';
  notifyGet('action=phonelist&token=' + encodeURIComponent(token)).then((r) => {
    if (!r || !r.ok || !Array.isArray(r.items)) {
      out.innerHTML = '<div style="color:var(--rd)">' + escapeHtml(t('phonesErr')) + '</div>';
      return;
    }
    if (!r.items.length) {
      out.innerHTML = '<div style="opacity:.75">' + escapeHtml(t('phonesNone')) + '</div>';
      return;
    }
    const rows = r.items.map((it) => {
      const ph = String(it.phone || '').replace(/[^+\d]/g, '');
      return '<div class="nq-row" style="display:flex;gap:10px;align-items:center">' +
        '<span style="flex:1">' + escapeHtml(it.name || it.id || '') + '</span>' +
        '<a href="tel:' + escapeHtml(ph) + '" style="font-weight:800;direction:ltr">' + escapeHtml(it.phone || '') + '</a>' +
        '<button class="btn2" data-copy="' + escapeHtml(ph) + '" style="padding:4px 12px">⧉</button>' +
        '</div>';
    }).join('');
    out.innerHTML = '<b>' + escapeHtml(t('phonesTitle')) + '</b>' + rows;
    Array.prototype.forEach.call(out.querySelectorAll('[data-copy]'), (b) => {
      b.addEventListener('click', () => copyPhone(b.getAttribute('data-copy') || ''));
    });
  }).catch(() => { out.innerHTML = '<div style="color:var(--rd)">' + escapeHtml(t('phonesErr')) + '</div>'; });
}
wire('notifPhonesBtn', 'click', notifPhonesView);

/* ── v1.9.0: admin — designate SPECIAL teachers by their code ──
 * A special teacher is responsible for up to 3 classes. Their phone shows
 * the classes with each class teacher's name + phone (call / copy), their
 * reminders fire per class at the class time with the contact attached,
 * and the calendar file includes the duty classes. Leave the classes
 * empty to remove the designation. */
function notifSpecialListHtml(items) {
  if (items && items.length) {
    return items.map((it) => {
      return '<div class="nq-row" style="display:flex;gap:10px;align-items:center">' +
        '<span style="flex:1">' + escapeHtml(t('admSpecialRow', { id: String(it.id || ''), c: String((it.classes || []).join(', ')) })) + '</span>' +
        /* v4.0.2 — remove with ONE tap: prefills the teacher + clears the
         * chips + opens the confirm card (the save pipeline does the rest) */
        '<button class="btn2" data-spclear="' + escapeHtml(String(it.id || '')) + '" type="button" style="min-height:34px;padding:4px 10px">✕</button>' +
        '</div>';
    }).join('');
  }
  return '<div class="set-note" style="opacity:.8">' + escapeHtml(t('admSpecialNone')) + '</div>';
}
/* ── v4.0.2 — ASSIGN A SPECIAL TEACHER, THE EASY WAY ─────────────────
 * The two free-text inputs are GONE:
 *   1) the teacher is a DROPDOWN of the real staff (name — code) from
 *      the school's phone list — no typing, no mistyped codes;
 *   2) the classes are TAP CHIPS built from the school's real classes
 *      (the grade templates) — tap to add, tap again to remove;
 *   3) the confirm card (verify → real name → تأكيد) stays — a wrong
 *      assignment can never save silently;
 *   4) every saved row gets a ✕ that prefills + clears and opens the
 *      same confirm card for one-tap removal. */
function notifSpecialAdmin() {
  admEnsureNotifOut();
  const out = $('notifOut');
  const token = notifAdminToken();
  out.style.display = 'block';
  out.innerHTML = '<b>' + escapeHtml(t('admSpecialHd')) + '</b><div style="opacity:.7">…</div>';
  const pick = (sel) => {
    admEnsureNotifOut();
    out.innerHTML = '<b>' + escapeHtml(t('admSpecialHd')) + '</b>' +
      '<div class="set-note" style="margin-top:4px">' + escapeHtml(t('admSpecialIntro')) + '</div>' +
      '<label class="nf-lbl" style="margin-top:6px">' + escapeHtml(t('spPickT')) + '</label>' +
      sel +
      '<label class="nf-lbl" style="margin-top:8px">' + escapeHtml(t('spChipsT')) + '</label>' +
      '<div class="chips" id="spAdmClsChips" style="margin-top:4px"></div>' +
      '<div class="set-actions" style="margin-top:8px"><button class="btn2 primary" id="spAdmSave" type="button"><svg class="ic"><use href="#i-check"/></svg> ' + escapeHtml(t('admSpecialSave')) + '</button></div>' +
      '<div id="spAdmStat" class="set-note" style="display:none;margin-top:5px;font-weight:600"></div>' +
      '<div id="spAdmList" style="margin-top:8px">' + notifSpecialListHtml(pick.items || null) + '</div>';
    const selEl = $('spAdmId');
    const stat = $('spAdmStat');
    const chosen = new Set();   /* the tapped class chips */
    const show = (txt, ok) => {
      stat.style.display = 'block';
      stat.textContent = txt;
      stat.style.color = ok ? 'var(--gn)' : 'var(--rd)';
    };
    /* class chips — the school's real classes */
    const chipsBox = $('spAdmClsChips');
    const paintChips = () => {
      if (!chipsBox) return;
      chipsBox.innerHTML = (pick.classes || []).map((c) =>
        '<button class="chip' + (chosen.has(String(c)) ? ' on' : '') + '" data-cls="' + escapeHtml(String(c)) + '" type="button">' + escapeHtml(String(c)) + '</button>'
      ).join('') || '<span class="set-note" style="opacity:.7">' + escapeHtml(t('spNoClasses')) + '</span>';
      chipsBox.querySelectorAll('.chip').forEach((bCh) => {
        bCh.addEventListener('click', () => {
          const c = String(bCh.getAttribute('data-cls') || '');
          if (chosen.has(c)) { chosen.delete(c); bCh.classList.remove('on'); }
          else { chosen.add(c); bCh.classList.add('on'); }
        });
      });
    };
    paintChips();
    /* the save pipeline — verify → confirm card → setspecial (kept) */
    const saveFlow = async (idRaw, clsArrRaw) => {
      const id = String(idRaw || '').trim();
      const clsArr = (Array.isArray(clsArrRaw) ? clsArrRaw.slice() : []).map((x) => String(x).trim()).filter(Boolean).slice(0, 6);
      if (!id) { show(t('admSpecialPh'), false); return; }
      const btn = $('spAdmSave');
      if (btn) btn.disabled = true;
      show(t('admSpChecking'), true);
      let vr = null;
      try { vr = await notifyGet('action=verifyteacher&code=' + encodeURIComponent(id)); } catch (eV) { vr = { offline: true }; }
      if (btn) btn.disabled = false;
      if (!vr || !vr.ok || !vr.verified) {
        show(vr && vr.offline ? t('admSpOffline') : t('admSpBadCode', { c: id }), false);
        return;
      }
      const cur = (pick.items || []).find((it) => String(it.id || '') === String(id));
      const curCls = (cur && Array.isArray(cur.classes)) ? cur.classes.join(', ') : '';
      const cfHtml =
        '<div id="spAdmConfirm" style="border:1px solid var(--bd2);border-radius:12px;padding:12px;margin-top:8px;background:var(--b3)">' +
          '<div style="font-weight:800;margin-bottom:6px">' + escapeHtml(t('admSpConfirmHd')) + '</div>' +
          '<div style="margin-bottom:4px;font-weight:700">' + escapeHtml(t('admSpIs', { c: id, n: String(vr.name || '') })) + '</div>' +
          '<div style="margin-bottom:4px;opacity:.85">' + escapeHtml(t('admSpCur', { c: curCls || (LANG === 'ar' ? 'بدون' : 'none') })) + '</div>' +
          '<div style="margin-bottom:4px;opacity:.85">' + escapeHtml(t('admSpNew', { c: clsArr.join(', ') || (LANG === 'ar' ? 'إزالة التعيين' : 'remove designation') })) + '</div>' +
          '<div style="color:var(--or);font-size:11.5px;margin-bottom:8px">' + escapeHtml(t('admSpWarn')) + '</div>' +
          '<div style="display:flex;gap:8px">' +
            '<button class="btn2 primary" id="spAdmYes" type="button" style="flex:1"><svg class="ic"><use href="#i-check"/></svg> ' + escapeHtml(t('admSpYes')) + '</button>' +
            '<button class="btn2" id="spAdmNo" type="button" style="flex:1">' + escapeHtml(t('admSpNo')) + '</button>' +
          '</div>' +
        '</div>';
      try {
        const anchor = $('spAdmStat');
        const old = $('spAdmConfirm');
        if (old) old.remove();
        if (anchor) anchor.insertAdjacentHTML('afterend', cfHtml);
        else $('notifOut').insertAdjacentHTML('beforeend', cfHtml);
      } catch (eCf) { show(t('admSpecialErr'), false); return; }
      const yesBtn = $('spAdmYes');
      const noBtn = $('spAdmNo');
      if (noBtn) noBtn.addEventListener('click', () => {
        const cf = $('spAdmConfirm');
        if (cf) cf.remove();
        show(t('admSpCancelled'), true);
      });
      if (yesBtn) yesBtn.addEventListener('click', () => {
        const cf = $('spAdmConfirm');
        if (cf) cf.remove();
        if (btn) btn.disabled = true;
        show(t('admSpSaving'), true);
        notifyGet('action=setspecial&token=' + encodeURIComponent(token) + '&id=' + encodeURIComponent(id) +
                  '&classes=' + encodeURIComponent(clsArr.join(','))).then((r2) => {
          if (btn) btn.disabled = false;
          if (r2 && r2.ok) {
            show(clsArr.length ? t('admSpecialSaved', { id: id, c: clsArr.join(', ') }) : t('admSpecialCleared', { id: id }), true);
            appLog('info', 'special teacher saved (confirmed): ' + id + ' (' + String(vr.name || '') + ') → ' + (clsArr.join(', ') || '(none)'));
            pick.items = (r2 && Array.isArray(r2.items)) ? r2.items : pick.items;
            try { $('spAdmList').innerHTML = notifSpecialListHtml(pick.items); } catch (eL) {}
            try { spWireClear(); } catch (eW) {}
            try { specialRefresh(); } catch (eS) {}   /* this phone may BE that teacher */
          } else {
            show(t('admSpecialErr'), false);
          }
        }).catch(() => { if (btn) btn.disabled = false; show(t('admSpecialErr'), false); });
      });
    };
    const saveBtn = $('spAdmSave');
    if (saveBtn) saveBtn.addEventListener('click', () => {
      const id = selEl ? String(selEl.value || '').trim() : '';
      saveFlow(id, Array.from(chosen));
    });
    /* the ✕ remove buttons on the assignment rows */
    const spWireClear = () => {
      Array.prototype.forEach.call(out.querySelectorAll('[data-spclear]'), (bX) => {
        bX.addEventListener('click', () => {
          const id = String(bX.getAttribute('data-spclear') || '');
          if (selEl) selEl.value = id;
          chosen.clear();
          paintChips();
          saveFlow(id, []);
        });
      });
    };
    spWireClear();
  };
  /* load everything in parallel: assignments + staff + the school's classes */
  const pList = notifyGet('action=speciallist&token=' + encodeURIComponent(token)).catch(() => null);
  const pPhones = notifyGet('action=phonelist&token=' + encodeURIComponent(token)).catch(() => null);
  const pClasses = (async () => {
    let gt = null;
    try { gt = JSON.parse(localStorage.getItem(LS_GRADE_TPL) || 'null'); } catch (e2) { gt = null; }
    if (!gt || !gt.ok || !Array.isArray(gt.gradeTypes) || !gt.gradeTypes.length) {
      try {
        gt = await notifyGet('action=gradetemplates');
        try { if (gt && gt.ok) localStorage.setItem(LS_GRADE_TPL, JSON.stringify(gt)); } catch (e3) {}
      } catch (e4) { gt = null; }
    }
    const classes = [];
    if (gt && Array.isArray(gt.gradeTypes)) {
      gt.gradeTypes.forEach((g) => (g.classes || []).forEach((c) => {
        const cs = String(c || '').trim();
        if (cs && classes.indexOf(cs) === -1) classes.push(cs);
      }));
    }
    classes.sort((a, b) => String(a).localeCompare(String(b), 'en', { numeric: true }));
    return classes;
  })();
  Promise.all([pList, pPhones, pClasses]).then((res) => {
    const items = (res[0] && res[0].ok && Array.isArray(res[0].items)) ? res[0].items : [];
    const staff = (res[1] && res[1].ok && Array.isArray(res[1].items)) ? res[1].items : [];
    const classes = res[2] || [];
    const opts = staff.map((tch) =>
      '<option value="' + escapeHtml(String(tch.id || '')) + '">' + escapeHtml(String(tch.name || tch.id || '')) + ' — ' + escapeHtml(String(tch.id || '')) + '</option>'
    ).join('');
    const sel = (staff.length
      ? '<select id="spAdmId" style="width:100%;min-height:46px;margin-top:4px">' + opts + '</select>'
      : '<input type="text" id="spAdmId" placeholder="' + escapeHtml(t('admSpecialPh')) + '" autocomplete="off" spellcheck="false" dir="ltr" style="margin-top:4px">');
    pick.items = items;
    pick.classes = classes;
    pick(sel);
  }).catch(() => {
    admEnsureNotifOut();
    out.innerHTML = '<b>' + escapeHtml(t('admSpecialHd')) + '</b><div style="color:var(--rd)">' + escapeHtml(t('admSpecialErr')) + '</div>';
  });
}
wire('notifSpecialBtn', 'click', notifSpecialAdmin);

/* ══ v2.2.0 — OFF DAYS (admin): mark a date, every session notification
 * for EVERYONE stops — the phones' own offline alarms, the calendar
 * file (EXDATEs) and the school's pushes (the week engine already skips
 * holidays). One call marks it; the week engine re-plans by itself. ══ */
function admOffShow(txt, ok) {
  const st = $('admOffStat');
  if (!st) return;
  st.style.display = 'block';
  st.textContent = txt;
  st.style.color = ok ? 'var(--gn)' : 'var(--rd)';
}
function admOffListHtml(items) {
  if (!items || !items.length) return '<div class="empty">' + escapeHtml(t('admOffEmpty')) + '</div>';
  const todayIso = localDateIso(new Date());
  return items.map((h) => {
    const d = String(h.date || '');
    const past = d < todayIso;
    return '<div class="gc-row">' +
      '<span class="gc-when" dir="ltr">' + escapeHtml(d) + '</span>' +
      '<span class="gc-sb">' + escapeHtml(String(h.note || '') || (past ? 'past' : 'off day')) + '</span>' +
      '<button class="btn2" data-offdel="' + escapeHtml(d) + '" type="button" style="min-height:34px;padding:4px 10px">✕</button>' +
      '</div>';
  }).join('');
}
let admOffBusy = false;
async function admOffLoad() {
  const out = $('admOffList');
  if (!out) return;
  const token = notifAdminToken();
  if (!token) { out.innerHTML = '<div class="empty">' + escapeHtml(t('admOffNeedToken')) + '</div>'; return; }
  try {
    const r = await Promise.race([
      notifyGet('action=holidaylist&token=' + encodeURIComponent(token)),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 12000))
    ]);
    if (r && r.ok && Array.isArray(r.holidays)) {
      out.innerHTML = admOffListHtml(r.holidays);
      /* keep this phone's own picture in sync too */
      try { calHolidaysSet(r.holidays.map((h) => h.date)); ttScheduleLocalReminders(); } catch (eC) {}
    } else {
      out.innerHTML = '<div class="empty" style="color:var(--rd)">' + escapeHtml(t('admOffLoadErr')) + '</div>';
    }
  } catch (e) {
    out.innerHTML = '<div class="empty" style="color:var(--rd)">' + escapeHtml(t('admOffLoadErr')) + '</div>';
  }
}
async function admOffSet(dateIso, off) {
  const token = notifAdminToken();
  if (!token) { admOffShow(t('admOffNeedToken'), false); return; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateIso || ''))) { admOffShow(t('remLeadBad'), false); return; }
  if (admOffBusy) return;
  admOffBusy = true;
  try {
    const r = await Promise.race([
      notifyPost({ action: 'setholiday', token: token, date: dateIso, off: off, note: String(($('admOffNoteIn') || {}).value || '').trim() }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 15000))
    ]);
    if (r && r.ok) {
      admOffShow(off ? t('admOffAdded', { d: dateIso }) : t('admOffRemoved', { d: dateIso }), true);
      appLog('info', 'admin: off day ' + (off ? 'set' : 'removed') + ' — ' + dateIso + ' (all session notifications ' + (off ? 'stopped' : 'restored') + ')');
      try { $('admOffDate').value = ''; if ($('admOffNoteIn')) $('admOffNoteIn').value = ''; } catch (eC) {}
    } else {
      admOffShow(t('admOffErr'), false);
    }
  } catch (e) {
    admOffShow(t('admOffErr'), false);
  }
  admOffBusy = false;
  admOffLoad();
}
wire('admOffAdd', 'click', () => { const d = String(($('admOffDate') || {}).value || '').trim(); admOffSet(d, true); });
wire('admOffRefresh', 'click', () => { admOffLoad(); appLog('info', 'admin: off days refreshed'); });
document.addEventListener('click', (evOffDel) => {
  const b = evOffDel.target && evOffDel.target.closest ? evOffDel.target.closest('[data-offdel]') : null;
  if (!b) return;
  admOffSet(b.getAttribute('data-offdel'), false);
});

/* v1.1.2 — diagnose: runs every check that can block notifications and
 * prints the report right on the phone, so nothing stays hidden. */
function notifErrHint(msg) {
  const s = String(msg || '');
  return s + (s.indexOf('Unknown action') !== -1 ? ' ·' + t('notifOldBackend') : '');
}
async function notifDiag() {
  /* v2.2.2 — DIAGNOSE CAN NEVER COME BACK EMPTY AGAIN. The old body ran
   * unguarded after the header was painted: one throw anywhere left the
   * box stuck on the “…” placeholder — “the diagnostic is like empty”.
   * Everything now runs inside one try; a crash adds its own red line
   * and the panel ALWAYS ends with the collected lines + summary. */
  const box = $('notifDiagOut');
  if (!box) { appLog('err', 'diagnose: output box missing'); return; }
  box.style.display = 'block';
  box.innerHTML = '<b>' + escapeHtml(t('diagHd')) + '</b><div style="opacity:.75">…</div>';
  const lines = []; const errs = []; let nOk = 0, nErr = 0, repaired = false;
  const add = (kind, txt) => {
    const mark = kind === 'ok' ? '✓ ' : kind === 'er' ? '✗ ' : '· ';
    const col = kind === 'er' ? ' style="color:var(--rd)"' : kind === 'ok' ? '' : ' style="opacity:.75"';
    lines.push('<div' + col + '><b>' + mark + '</b>' + escapeHtml(txt) + '</div>');
    if (kind === 'ok') nOk++;
    if (kind === 'er') { nErr++; errs.push(String(txt).slice(0, 90)); }
  };
  const timeout = (ms) => new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms));
  const isIos = detectIOS();
  const standalone = isStandaloneLike();
  try {
  add(notifSecure() ? 'ok' : 'er', notifSecure() ? t('diagHttpsOk') : t('diagHttpsBad'));
  let perm = 'unsupported';
  try { perm = window.Notification ? Notification.permission : 'unsupported'; } catch (e1) { perm = 'unsupported'; }
  /* v1.6.0: the permission was never "asked" by Diagnose — so the same
   * "subscription MISSING — press Allow" line came back forever. Diagnose is
   * a tap, which is exactly what the browser needs to show the Allow
   * prompt, so it asks right here when permission has never been decided. */
  if (perm === 'default' && notifSecure() && !(isIos && !standalone)) {
    try {
      const OSx = await Promise.race([loadOneSignal(), timeout(12000)]);
      await OSx.Notifications.requestPermission();
    } catch (eAsk) {}
    try { perm = window.Notification ? Notification.permission : 'unsupported'; } catch (e1b) {}
    appLog('info', 'diagnose: permission asked from the tap → ' + perm);
  }
  if (perm === 'granted') add('ok', t('diagPermGranted'));
  else if (perm === 'default') add('na', t('diagPermDefault'));
  else add('er', t('diagPermDenied'));
  if (isIos && !standalone) add('er', t('diagIosHint'));
  const tid = notifTeacherId();
  const tidNm = notifVerifiedName();
  add(tid ? 'ok' : 'na', tid ? ('Teacher code: ' + tid + (tidNm ? ' · ' + tidNm : ' · ' + t('tcStatUnver'))) : t('diagNoTid'));

  /* ── push subscription: read the REAL browser state, repair if lost ── */
  let st = await notifRealState();
  let sdkFailed = false;
  /* (repaired is hoisted to the top so the summary below always sees it) */
  if (perm !== 'denied' && notifSecure() && !st.osLoaded && !(isIos && !standalone)) {
    try { await Promise.race([loadOneSignal(), timeout(12000)]); }
    catch (eL) {
      sdkFailed = true; add('er', t('diagSdkNotLoaded'));
      /* v2.2.2: the OneSignal Site-URL lock has its OWN line — this is
       * the exact reason "enabling does nothing" on a foreign origin */
      if (notifIsOriginLock(eL)) {
        add('er', t('diagOsOrigin', { a: notifOsAllowedOrigin() || t('osOriginNone'), h: location.origin }));
      }
    }
    st = await notifRealState();
  }
  if (perm === 'granted' && st.osLoaded && !st.disabledByUser && (!st.osOpted || !st.osSubId)) {
    try {
      await notifSyncIdentity();
      const ps = window.OneSignal.User.pushSubscription;
      try { if (ps && !ps.optedIn) ps.optIn(); } catch (eO) {}
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 500));
        const p2 = window.OneSignal.User.pushSubscription;
        if (p2 && p2.optedIn && p2.id) break;
      }
    } catch (eR) {}
    st = await notifRealState();
    repaired = st.osOpted && !!st.osSubId;
  }
  if (!st.osLoaded && !sdkFailed && perm !== 'denied') add('na', t('diagSdkNotLoaded'));
  if (st.osLoaded) add(st.osId ? 'ok' : 'na', st.osId ? ('OneSignal ID: ' + st.osId) : t('diagOsNoId'));
  /* v2.2.2: the SDK OBJECT can exist while init FAILED (OneSignal sets
   * window.OneSignal before init) — a failed init on a foreign origin
   * looked like “just press Enable” forever. Surface the real reason. */
  if (st.osLoaded && notifOsInitErr) {
    if (notifIsOriginLock({ message: notifOsInitErr })) add('er', t('diagOsOrigin', { a: notifOsAllowedOrigin() || t('osOriginNone'), h: location.origin }));
    else add('er', t('diagSdkErr', { e: notifOsInitErr }));
  }
  if (st.disabledByUser) add('na', t('diagSubOffByUser'));
  else if (st.osOpted && st.osSubId) {
    add('ok', repaired ? t('diagSubRepaired') : t('diagSubOk', { id: st.osSubId }));
  } else if (st.browserSub && perm === 'granted') {
    add('ok', t('diagSubBrowser', { h: st.endpoint || 'push service' }));
  } else if (perm === 'default') {
    add('na', t('diagSubWait'));
  } else {
    add('er', t('diagSubNo'));
  }
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    const urls = regs.map((r) => (((r.active || r.installing || r.waiting || {}).scriptURL || '?').split('/').pop()));
    add(regs.length ? 'ok' : 'er', t('diagSwOk', { n: String(regs.length), urls: urls.join(', ') || '—' }));
  } catch (e4) { add('er', t('diagSwMissing')); }
  try {
    const cfg = await Promise.race([notifyGet('action=config'), timeout(15000)]);
    if (cfg && cfg.ok) {
      add('ok', t('diagBackendOk', { v: cfg.version || '?', app: cfg.appIdSet ? '✓' : '✗', rk: cfg.restKeySet ? '✓' : '✗' }));
      if (!cfg.restKeySet) add('er', t('diagNoRestKey'));
    } else {
      add('er', notifErrHint((cfg && cfg.error) || 'bad response'));
    }
  } catch (e5) { add('er', t('diagBackendErr', { e: (e5 && e5.message) || 'network error' })); }
  /* v1.2.1: prove the FULL chain on the server */
  try {
    const wr = await Promise.race([notifyGet('action=whoami&id=' + encodeURIComponent(tid) + '&name=' + encodeURIComponent(notifCurrentName())), timeout(15000)]);
    if (wr && wr.ok) {
      if (!wr.found) add('er', t('diagSheetNone'));
      else {
        add(wr.oneSignalIdSaved ? 'ok' : 'er',
            wr.oneSignalIdSaved ? t('diagSheetOk', { d: String(wr.lastSeen || '').replace('T', ' ').slice(0, 16) || '?' }) : t('diagSheetNoOsid'));
        add('na', t('diagAlias', { a: wr.alias || '', fb: wr.aliasLegacy ? (' + ' + wr.aliasLegacy) : '' }));
        const tt = wr.timetable || {};
        add(tt.linked ? 'ok' : 'er', tt.linked ? t('diagTtLinked', { id: tt.teacherId || '?', n: String(tt.sessions || 0) }) : t('diagTtNone'));
        if (tt.next) add('ok', t('diagTtNext', { x: tt.next }));
      }
    }
  } catch (e7) { add('er', t('diagSheetErr', { e: (e7 && e7.message) || 'network error' })); }
  /* ── offline reminders (the phone side) ── */
  try { await ttScheduleLocalReminders(); } catch (eT0) {}
  const rem = ttRemGet();
  const upc = rem && rem.list ? rem.list.filter((r) => r.ts > Date.now()) : [];
  if (upc.length) {
    const nx = upc[0];
    add('ok', t('diagRemArmed', { n: String(upc.length), x: diagFmtTime(nx.ts).slice(0, 11) + ' · ' + ttRemindBody(nx) }));
  } else {
    add(ttCacheGet() ? 'na' : 'er', t(ttCacheGet() ? 'diagRemNoneUp' : 'diagRemNoCache'));
  }
  add('na', t('diagPeriodic', { s: ttPeriodicState || (('periodicSync' in ServiceWorkerRegistration.prototype) ? 'ready' : 'not supported on this browser') }));
  add('na', t('diagCal'));
  /* v4.1.0 — the diagnostic no longer reports ICS export state: the file
   * path is retired; the sync status lives in the calendar settings. */
  add(notifIsOn() ? 'ok' : 'na', t('diagLocalOn') + ': ' + (notifIsOn() ? 'ON' : 'OFF') + (notifIsOn() ? '' : ' — ' + t('diagSwitchHint')));
  } catch (eDiag) {
    /* v2.2.2: a crash is itself a diagnostic line — never an empty panel */
    add('er', t('diagCrash', { e: (eDiag && eDiag.message) || String(eDiag || 'unknown') }));
    try { appLog('err', 'diagnose crashed: ' + ((eDiag && eDiag.message) || eDiag)); } catch (eLg) {}
  }
  box.innerHTML = '<b>' + escapeHtml(t('diagHd')) + '</b>' + lines.join('');
  appLog(nErr ? 'warn' : 'info', 'diagnose: ' + nOk + ' ✓ / ' + nErr + ' problem(s)' + (errs.length ? ' — ' + errs.join(' | ') : '') + (repaired ? ' · subscription repaired' : ''));
  await notifRefreshLive();
  renderDiagLog();
}
async function notifTest() {
  const btn = $('notifTest');
  btn.disabled = true;
  try {
    /* v1.4.1: the self test is targeted by TEACHER CODE (the real
     * identity) — no typed name needed, no admin token, self-only.
     * The old name-only test was why "send me a test" sometimes failed. */
    const r = await notifyPost({ action: 'testreminder', id: notifTeacherId(), name: notifCurrentName() });
    if (r && r.ok) {
      toast(t('notifTestSent') + (r.delivered ? ' · ' + r.delivered + ' ✓' : ''), 'ok');
      appLog('info', 'notify: test sent' + (r.next ? ' — next lesson ' + r.next : ''));
    } else {
      /* v1.4.3 — clear, actionable hints: no device answered / old
         backend still asking for the admin token on tests */
      const er = String((r && r.error) || t('notifFail'));
      toast(er.indexOf('0 recipients') !== -1 ? t('notifZeroHint')
        : /token/i.test(er) ? t('notifTestOldBackend')
        : notifErrHint(er), 'er');
    }
  } catch (e) {
    toast(t('notifFail') + ' — ' + (e && e.message ? e.message : e), 'er');
  }
  btn.disabled = false;
}
/* ── admin panel (token-protected on the Apps Script side) ── */
function notifApplyTexts() {
  $('notifHd').textContent = t('notifHd');
  $('notifEnableLbl').textContent = t('notifEnableLbl');
  $('notifDisableLbl').textContent = t('notifDisableLbl');
  try { $('icsHd').textContent = t('icsHd'); $('icsNote').textContent = t('icsNote'); } catch (eIcs) {}
  /* v4.1.0 — the icsLbl/calRemoveLbl/calRemoveNote labels are GONE with
   * the ICS card buttons — the card carries the sync banner + settings */
  try { $('calRulesNote').textContent = calRulesText(); } catch (eC2) {}
  try { $('gcalLbl').textContent = t('gcalBtn'); } catch (eGc0) {}
  /* v2.7.0 — the calendar-sync resync banner label */
  try { $('calSyncBannerLbl').textContent = t('calSyncBannerGo'); } catch (eSb) {}
  try { $('diagRefreshLbl').textContent = t('diagRefreshLbl'); } catch (eDr) {}
  $('notifTestLbl').textContent = t('notifTestLbl');
  $('notifDiagLbl').textContent = t('notifDiagLbl');
  $('notifAdminLbl').textContent = t('notifAdminLbl');
  try { $('notifMgrLbl').textContent = t('notifMgrLbl'); } catch (eM0) {}
  $('myClHd').textContent = t('myClHd');
  $('myClRefreshLbl').textContent = t('myClRefresh');
  $('myClTestLbl').textContent = t('myClTestLbl');
  $('myClNote').textContent = t('myClNote');
  /* v2.6.0/v2.12: the NOW chip on the settings card follows the language
   * AND the live schedule state (NOW / NEXT / TOMORROW / NEXT WEEK) */
  try { ttSyncNowChipFromCache(); } catch (eNwL) {}
  /* v1.5.2: offline-reminder self-test labels + state line */
  try { $('remTestHd').textContent = t('remTestHd'); } catch (eRT0) {}
  try { $('remTestInLbl').textContent = t('remTestInLbl'); } catch (eRT1) {}
  try { $('remTestLbl').textContent = t('remTestLbl'); } catch (eRT2) {}
  try { $('remTestCancelLbl').textContent = t('remTestCancelLbl'); } catch (eRT3) {}
  try { remTestChipsRender(); remTestRestore(); } catch (eRT5) {}
  try { remCapsRender(); } catch (eRT6) {}
  $('notifIdLbl').textContent = t('notifIdLbl');
  $('notifIdNote').textContent = t('notifIdNote');
  /* v1.8.0 — the phone-number row */
  try {
    $('phLbl').textContent = t('phLbl');
    $('phNote').textContent = t('phNote');
    $('phBtnLbl').textContent = t('phBtn');
    $('notifPhone').placeholder = t('phPh');
    if (!$('notifPhone').value) $('notifPhone').value = phoneGet();
  } catch (ePh) {}
  try { $('phonesLbl').textContent = t('phonesBtn'); } catch (ePh2) {}
  try { $('admSpecialLbl').textContent = t('admSpecialLbl'); } catch (eSp2) {}
  /* v4.0.3 — the settings reminder editor is gone; the special-teacher
   * card labels still re-apply below in their own try */
  /* v2.2.0 — the settings HUB tiles + the category modal titles */
  try {
    const setTilePairs = [
      ['setTileAccountT', 'setTileAccountT'], ['setTileAccountD', 'setTileAccountD'],
      ['setTileNotifT', 'setTileNotifT'], ['setTileNotifD', 'setTileNotifD'],
      ['setTileClassesT', 'setTileClassesT'], ['setTileClassesD', 'setTileClassesD'],
      ['setTileDevicesT', 'setTileDevicesT'], ['setTileDevicesD', 'setTileDevicesD'],
      ['setTileAdminT', 'setTileAdminT'], ['setTileAdminD', 'setTileAdminD'],
      ['setTileDiagT', 'setTileDiagT'], ['setTileDiagD', 'setTileDiagD']];
    setTilePairs.forEach((p2) => { const el = $(p2[0]); if (el) el.textContent = t(p2[1]); });
    $('setAccIdHd').textContent = t('setAccIdHd');
    $('setModAccountT').textContent = t('setTileAccountT');
    $('setModNotifT').textContent = t('setTileNotifT');
    $('setModClassesT').textContent = t('setTileClassesT');
    $('setModDevicesT').textContent = t('setTileDevicesT');
    $('setModAdminT').textContent = t('setTileAdminT');
    $('diagTitle').textContent = t('setTileDiagT');       /* diag modal header */
    $('notifAdminLbl2').textContent = t('admSendHd');
  } catch (eHub) {}
  /* v2.2.0 — the OFF DAYS card in the admin modal */
  try {
    $('admOffHd').textContent = t('admOffHd');
    $('admOffIntro').textContent = t('admOffIntro');
    $('admOffDateLbl').textContent = t('admOffDateLbl');
    $('admOffAddLbl').textContent = t('admOffAdd');
    $('admOffRefreshLbl').textContent = t('admOffRefresh');
    $('admOffNoteIn').placeholder = t('admOffNotePh');
    admOffLoad();
  } catch (eOff) {}
  /* v4.0.4 — the cal-term editor block is gone from index.html */
  try { $('spHd').textContent = t('spHd'); } catch (eSp0) {}
  try { renderSpecialCard(); } catch (eSp1) {}
  try { $('notifTeacherId').placeholder = t('notifIdPh'); } catch (e7a) {}
  try { if (!$('notifTeacherId').value) $('notifTeacherId').value = notifTeacherId(); } catch (e7b) {}
  try { notifIdStatShow(); } catch (e7c) {}
  try { notifMyClassesLoad(); } catch (e8) {}
  $('notifUrlLbl').textContent = t('notifUrlLbl');
  $('notifTokenLbl').textContent = t('notifTokenLbl');
  $('notifToken').placeholder = t('notifTokenLbl');
  $('notifAudLbl').textContent = t('notifAudLbl');
  $('notifTitle').placeholder = t('notifTitlePh');
  $('notifMsg').placeholder = t('notifMsgPh');
  $('notifWhenLbl').textContent = t('notifWhenLbl');
  $('notifSendLbl').textContent = t('notifSendLbl');
  $('notifSchedLbl').textContent = t('notifSchedLbl');
  $('notifQueueLbl').textContent = t('notifQueueLbl');
  $('notifRemindLbl').textContent = t('notifRemindLbl');
  $('notifPreviewLbl').textContent = t('notifPreviewLbl');
  try { $('notifPreviewDateLbl').textContent = t('notifPreviewDateLbl'); } catch (eX) {}
  $('notifForceLbl').textContent = t('notifForceLbl');
  try { $('wsLbl').textContent = t('wsLbl'); } catch (eW0) {}
  try { $('wsStatusLblBtn').textContent = t('wsStatusBtn'); } catch (eW1) {}
  try { $('wsBuildLbl').textContent = t('wsBuildBtn'); } catch (eW2) {}
  try { $('wsBuildNextLbl').textContent = t('wsBuildNextBtn'); } catch (eW3) {}
  try { $('mySchedLbl').textContent = t('mySchedLbl'); } catch (eMS1) {}
  try { $('mySchedSub').textContent = t('mySchedSub'); } catch (eMS2) {}
  /* v4.1.0 — the school-tasks button labels */
  try { $('tasksLbl').textContent = t('tasksLbl'); } catch (eTk1) {}
  try { $('tasksSub').textContent = t('tasksSub'); } catch (eTk2) {}
  $('notifNote').textContent = t('notifNote');
  renderNotifModes();
  renderNotifValues();
  renderNotifStatus();
}
function notifNames() {
  const names = [];
  const cur = notifCurrentName();
  if (cur) names.push(cur);
  try {
    const m = otaMap();
    Object.keys(m).forEach((k) => {
      const nm = normPersonName(sanitizePrinterName((m[k] && m[k].name) || ''));
      if (nm && !names.includes(nm)) names.push(nm);
    });
  } catch (e) { /* ota map is optional here */ }
  return names.slice(0, 10);
}
/* fetch the registry (grades/classes seen on the sheet) + OneSignal segments */
async function notifLoadGroups() {
  const token = notifAdminToken();
  if (!token) return;
  try {
    const [reg, seg] = await Promise.all([
      notifyGet('action=registry&token=' + encodeURIComponent(token)),
      notifyGet('action=segments&token=' + encodeURIComponent(token))
    ]);
    if (reg && reg.ok) notifGroups = reg; else notifGroups = null;
    if (seg && seg.ok && Array.isArray(seg.items)) notifSegs = seg.items; else notifSegs = null;
    const info = $('notifRegInfo');
    if (info) {
      if (notifGroups && notifGroups.total) {
        info.textContent = t('notifRegInfo', {
          n: notifGroups.total,
          g: (notifGroups.grades || []).join(', ') || '—',
          c: (notifGroups.classes || []).join(', ') || '—'
        });
        info.style.display = 'block';
      } else {
        info.textContent = t('notifRegEmpty');
        info.style.display = 'block';
      }
    }
  } catch (e) { /* chips just stay empty */ }
  renderNotifValues();
}
/* row 1: target mode chips */
function renderNotifModes() {
  const box = $('notifModeChips');
  const modes = [
    ['all', 'notifModeAll', 'globe'],
    ['grades', 'notifModeGrades', 'folder'],
    ['classes', 'notifModeClasses', 'folder'],
    ['names', 'notifModeNames', 'user'],
    ['segments', 'notifModeSegs', 'tag']
  ];
  box.innerHTML = modes.map(([m, key, ic]) =>
    '<button class="chip' + (notifMode === m ? ' on' : '') + '" data-mode="' + m + '" type="button">' +
    ico(ic) + escapeHtml(t(key)) + '</button>'
  ).join('');
  box.querySelectorAll('.chip').forEach((b) => {
    b.addEventListener('click', () => {
      notifMode = b.dataset.mode;
      notifValues = [];
      renderNotifModes();
      renderNotifValues();
    });
  });
}
/* row 2: value chips for the picked mode */
function renderNotifValues() {
  const box = $('notifAudChips');
  let vals = [], emptyKey = '';
  if (notifMode === 'grades')   { vals = (notifGroups && notifGroups.grades) || []; emptyKey = 'notifNoGrades'; }
  if (notifMode === 'classes')  { vals = (notifGroups && notifGroups.classes) || []; emptyKey = 'notifNoClasses'; }
  if (notifMode === 'names')    { vals = notifNames(); }
  if (notifMode === 'segments') { vals = (notifSegs || []).map((s) => s.name); emptyKey = 'notifNoSegs'; }
  if (notifMode === 'all') {
    box.innerHTML = '<div class="subtext">' + escapeHtml(t('notifAudHint')) + '</div>';
    return;
  }
  if (!vals.length) {
    box.innerHTML = '<div class="subtext">' + escapeHtml(t(emptyKey || 'notifAudHint')) + '</div>';
    return;
  }
  box.innerHTML = vals.map((v) => {
    const on = notifValues.includes(v);
    return '<button class="chip' + (on ? ' on' : '') + '" data-val="' + escapeHtml(v) + '" type="button">' +
           ico('check') + escapeHtml(v) + '</button>';
  }).join('');
  box.querySelectorAll('.chip').forEach((b) => {
    b.addEventListener('click', () => {
      const v = b.dataset.val;
      if (notifValues.includes(v)) notifValues = notifValues.filter((x) => x !== v);
      else notifValues.push(v);
      renderNotifValues();
    });
  });
}
function notifOutMsg(html) {
  const box = $('notifOut');
  box.innerHTML = html;
  box.style.display = html ? 'block' : 'none';
}
async function notifSendOrSchedule(sched) {
  const token = notifAdminToken();
  const title = $('notifTitle').value.trim();
  const msg   = $('notifMsg').value.trim();
  if (!token) return notifOutMsg(t('notifNeedToken'));
  if (!title && !msg) return notifOutMsg(t('notifNeedText'));
  if (notifMode !== 'all' && !notifValues.length) return notifOutMsg(t('notifNeedGroup'));
  let at = '';
  if (sched) {
    const v = $('notifAt').value;
    if (!v) return notifOutMsg(t('notifNeedDate'));
    const d = new Date(v);
    if (isNaN(d.getTime()) || d.getTime() < Date.now() - 60000) return notifOutMsg(t('notifBadDate'));
    at = d.toISOString();
  }
  notifOutMsg(t('notifSending'));
  try {
    const r = await notifyPost({
      action: 'send', token: token,
      title: title, message: msg,
      /* mode 'all' → server-side "role=teacher" tag (all teachers only) */
      target: notifMode === 'all'
        ? { mode: 'everyone' }
        : { mode: notifMode, values: notifValues },
      url: location.origin,
      at: at
    });
    if (!r || !r.ok) return notifOutMsg(notifErrHint((r && r.error) || t('notifFail')));
    notifOutMsg(at ? t('notifScheduled') : t('notifSentTo', { n: (r.delivered != null ? r.delivered : '?') }));
    if (at) $('notifAt').value = '';
    notifLoadQueue();
  } catch (e) {
    notifOutMsg(t('notifFail') + ' — ' + (e && e.message ? e.message : e));
  }
}
async function notifLoadQueue() {
  const token = notifAdminToken();
  if (!token) { notifOutMsg(t('notifNeedToken')); return; }
  const box = $('notifQueue');
  try {
    const r = await notifyGet('action=list&token=' + encodeURIComponent(token));
    const items = (r && r.items) || [];
    if (!items.length) { box.innerHTML = '<div class="empty">' + t('notifQueueEmpty') + '</div>'; return; }
    box.innerHTML = items.map((it) => {
      const when = it.at ? new Date(it.at).toLocaleString() : '';
      const st = it.status === 'scheduled' ? t('notifPendLbl')
               : it.status === 'pending' ? t('notifPendLbl') : (it.status || '');
      const tgt = it.targetLabel || '';
      const cancel = (it.status === 'scheduled' || it.status === 'pending')
        ? ' <button class="chip" data-cancel="' + escapeHtml(it.id) + '" type="button">✕</button>' : '';
      return '<div class="nq-row"><b>' + escapeHtml(it.title || '') + '</b>' + cancel +
             '<div class="subtext">' + escapeHtml((it.message || '').slice(0, 90)) +
             (tgt ? ' · ' + escapeHtml(tgt) : '') +
             (when ? ' · ' + escapeHtml(when) : '') + ' · ' + escapeHtml(st) + '</div></div>';
    }).join('');
    box.querySelectorAll('[data-cancel]').forEach((b) => {
      b.addEventListener('click', async () => {
        b.disabled = true;
        try {
          await notifyPost({ action: 'cancel', token: token, id: b.dataset.cancel });
          toast(t('notifCancelDone'), 'ok');
          notifLoadQueue();
        } catch (e) { b.disabled = false; }
      });
    });
  } catch (e) {
    box.innerHTML = '<div class="empty">' + escapeHtml((e && e.message) || 'error') + '</div>';
  }
}
function notifAdminToggle() {
  notifAdminOpen = !notifAdminOpen;
  $('notifAdmin').style.display = notifAdminOpen ? 'block' : 'none';
  if (notifAdminOpen) {
    $('notifUrl').value = notifGasUrl();
    try { $('notifToken').value = localStorage.getItem(LS_NOTIF_ADMIN) || ''; } catch (e) {}
    renderNotifModes();
    renderNotifValues();
    notifLoadGroups();
    notifLoadQueue();
  }
}
wire('notifEnable', 'click', notifEnable);
wire('notifDisable', 'click', notifDisable);
/* v1.7.0 — the REAL calendar integration (Settings card button) */
wire('gcalBtn', 'click', () => { try { gcalModal(); } catch (eGc) { appLog('err', 'gcal modal failed: ' + (eGc && eGc.message)); } });
wire('notifTest', 'click', notifTest);
wire('notifDiagBtn', 'click', notifDiag);
wire('notifAdminBtn', 'click', notifAdminToggle);
/* v1.4.3 — the full MESSAGE MANAGER is served by the Apps Script backend
 * itself (backend/Manager.html at <gas-url>?view=manager), so it works
 * from ANY browser — this button just opens it in a new tab. Add / edit /
 * remove / bulk / filter every scheduled message + JSON import-export. */
wire('notifMgrBtn', 'click', () => {
  window.open(notifGasUrl() + '?view=manager', '_blank');
});
wire('notifSend', 'click', () => notifSendOrSchedule(false));
wire('notifSched', 'click', () => notifSendOrSchedule(true));
wire('notifQueueBtn', 'click', notifLoadQueue);
wire('notifToken', 'change', () => {
  try { localStorage.setItem(LS_NOTIF_ADMIN, $('notifToken').value.trim()); } catch (e) {}
});
/* v2.1.0: saved on EVERY keystroke — 'change' alone only fires on blur,
 * so a token typed and used immediately was silently lost before */
wire('notifToken', 'input', () => {
  try { localStorage.setItem(LS_NOTIF_ADMIN, $('notifToken').value.trim()); } catch (e) {}
});
wire('notifUrl', 'change', () => {
  const v = $('notifUrl').value.trim().replace(/\/+$/, '');
  if (/^https:\/\/script\.google\.com\//.test(v)) {
    try { localStorage.setItem(LS_NOTIF_GAS, v); } catch (e) {}
  }
});

/* ───────── start upload ───────── */
wire('cancelAllBtn', 'click', () => {
  const hasStuck = files.some((f) => f.status === 'wait' || f.status === 'queued' || f.status === 'cancelled');
  if (!uploading && !hasStuck) { appLog('warn', 'cancel all clicked but nothing to cancel'); return; }
  if (!confirm(t('cancelAllConfirm'))) return;
  const before = files.length;
  if (uploading) cancelAllRequested = true;
  appLog('warn', 'cancel all' + (uploading ? ' (uploads aborted)' : '') + ' — clearing queue');
  files.forEach((f) => {
    if (f.xhr && f.xhr.readyState !== 4) { try { f.xhr.abort(); } catch (e) {} }
  });
  /* Cancel All means EVERYTHING: waiting + queued rows are removed too,
     not just the active uploads */
  setTimeout(() => {
    for (let i = files.length - 1; i >= 0; i--) {
      const f = files[i];
      if (f.status === 'wait' || f.status === 'queued' || f.status === 'cancelled') {
        if (f.qid) { removedQids.add(f.qid); try { idbDel(f.qid); } catch (e) {} }
        files.splice(i, 1);
      }
    }
    appLog('info', 'cancel all done: removed ' + (before - files.length) + ' row(s)');
    renderList();
    updateUploadBtn();
    refreshLanBanner();
    cancelAllRequested = false;   /* don't block future auto-retries */
  }, 400);
});

/* ── manual retry: failed uploads stay "Failed" until the user presses Retry ── */
function markDoneLocal(entry) {
  if (!entry || !entry.uploadId) return;
  try {
    const arr = JSON.parse(localStorage.getItem(LS_DONE) || '[]');
    arr.push({ id: entry.uploadId, name: entry.name, size: entry.size, at: Date.now() });
    localStorage.setItem(LS_DONE, JSON.stringify(arr.slice(-200)));
  } catch (e) {}
}
function wasDoneBefore(uploadId, name, size) {
  try {
    const arr = JSON.parse(localStorage.getItem(LS_DONE) || '[]');
    return arr.some((x) => (uploadId && x.id === uploadId) ||
      (name !== undefined && x.name === name && x.size === size));
  } catch (e) { return false; }
}
function retryTouchCaches(entry) {
  if (entry.dest === 'print') {
    if (entry.printerName) delete printFilesCache[entry.printerName];
  } else if (entry.grade) {
    delete gradeFileCache[entry.grade];
  }
}
async function runRetry(entry) {
  if (uploading) { toast(t('switchWhileUploading'), 'er'); return; }
  const idx = files.indexOf(entry);
  if (idx < 0 || entry.status !== 'err') return;
  entry.status = 'up';
  entry.progress = 0;
  entry.speed = 0;
  entry.lastBytes = 0;
  entry.lastSpeedTime = Date.now();
  entry.error = null;
  renderList();
  try {
    if (entry.dest === 'tfiles' || entry.dest === 'sfiles') {
      await uploadLocal(entry, idx);
    } else {
      await uploadFile(entry, idx);
    }
    entry.status = 'ok';
    entry.error = null;
    markDoneLocal(entry);
    retryTouchCaches(entry);
    setTimeout(() => removeEntry(entry), 1500);
    if (MODE === 'print') refreshPrintFiles(true);
    if (MODE === 'tfiles') refreshBrowse(true);
    if (MODE === 'school') refreshExisting(true);
    toast(t('uploadSuccess', { n: 1 }), 'ok');
  } catch (e) {
    if (e.message === 'CANCELLED') {
      entry.status = 'cancelled';
    } else if (e.message === 'LAN_DOWN') {
      entry.status = 'queued';
      entry.hold = false;
      entry.error = null;
      refreshLanBanner();
      lanQueueTick();
    } else {
      entry.status = 'err';
      entry.error = e.message || String(e);
    }
  }
  renderList();
}
function retryAllFailed() {
  const bad = files.filter((f) => f.status === 'err');
  if (!bad.length) return;
  (async () => {
    for (const en of bad) {
      if (files.indexOf(en) >= 0 && en.status === 'err') await runRetry(en);
    }
  })();
}
wire('retryAllBtn', 'click', retryAllFailed);

wire('uploadBtn', 'click', async () => {
  if (uploading) { appLog('warn', 'start clicked but an upload is already running'); return; }

  if (MODE === 'print' || MODE === 'tfiles') {
    const nm = sanitizePrinterName($('printerName').value);
    if (!nm) {
      appLog('warn', 'start blocked: ' + (MODE === 'tfiles' ? 'teacher name empty' : 'printer name empty'));
      toast(t(MODE === 'tfiles' ? 'teacherRequired' : 'printNameRequired'), 'er');
      $('printerName').classList.add('warn');
      $('printerName').focus();
      return;
    }
    if (!nameOk(nm)) {
      appLog('warn', 'start blocked: name must be two words — ' + nm);
      toast(t('nameTwoWords'), 'er');
      $('printerName').classList.add('warn');
      $('printerName').focus();
      return;
    }
    if (MODE === 'tfiles' && (!SERVERS.length || !activeServer().url)) {
      appLog('err', 'start blocked: no PC server configured (Teachers Files)');
      toast(t('noServer'), 'er');
      openSettings();
      return;
    }
  } else {
    if (!$('grade').value) { toast(t('gradeRequired'), 'er'); return; }
    if (!$('subject').value) { toast(t('subjectRequired'), 'er'); return; }
    if (!$('type').value) {
      toast(t('typeRequired'), 'er');
      $('type').classList.add('warn');
      const pkT = document.getElementById('pickType'); if (pkT) pkT.classList.add('warn');
      const cardT = document.getElementById('destCard'); if (cardT) cardT.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
  }
  if (!files.some((f) => f.status === 'wait')) {
    appLog('warn', 'start clicked but nothing is waiting' +
      (files.some((f) => f.status === 'queued') ? ' — retrying queued files' : ''));
    if (files.some((f) => f.status === 'queued')) lanQueueTick();
    return;
  }

  cancelAllRequested = false;
  uploading = true;
  uploadActivity = Date.now();
  updateUploadBtn();
  appLog('info', 'upload start: ' + files.filter((f) => f.status === 'wait').length + ' file(s) → server ' + hostOf(activeServer().url || '') + ' · display=' + (window.matchMedia && matchMedia('(display-mode: standalone)').matches ? 'standalone' : 'browser'));

  /* a manual tap is explicit consent: release any held (restored) files */
  files.forEach((f) => { f.hold = false; });

  /* stamp destination on all waiting entries */
  for (const f of files) {
    if (f.status !== 'wait') continue;
    if (!(f.restored && f.ctxComplete)) {
      const ctx = getContext();
      Object.assign(f, {
        dest: ctx.dest,
        mode: ctx.mode,
        printerName: ctx.printerName || '',
        grade: ctx.grade || '', type: ctx.type || '', subject: ctx.subject || '',
        subfolder: ctx.subfolder || '', notes: ctx.notes || '', suffix: ctx.suffix || '',
        server: ctx.server || '', serverName: ctx.serverName || '', root: ctx.root || ''
      });
      f.ctxComplete = true;
    }
    if ((f.dest === 'tfiles' || f.dest === 'sfiles') && f.suffix && !f.finalName) {
      f.finalName = applySuffixToName(f.name, f.suffix);
    }
    if (!f.uploadId) {
      f.uploadId = await computeUploadId(f.file, f);
    }
    try {
      await idbPut({
        qid: f.qid,
        name: f.name, size: f.size, mimeType: f.mimeType, lastModified: f.lastModified,
        blob: f.file,
        uploadId: f.uploadId,
        ctxComplete: true,
        dest: f.dest, mode: f.mode, printerName: f.printerName || '',
        grade: f.grade || '', type: f.type || '', subject: f.subject || '',
        subfolder: f.subfolder || '', notes: f.notes || '', suffix: f.suffix || '',
        server: f.server || '', serverName: f.serverName || '', root: f.root || '',
        finalName: f.finalName || '',
        copyFolderIds: [],
        addedAt: Date.now()
      });
    } catch (e) { /* best-effort */ }
  }
  renderList();

  /* ── pre-flight: is the PC actually reachable? Fail fast with a clear
     message instead of a silent hang that leaves rows on "Waiting". ── */
  {
    const firstWait = files.find((f) => f.status === 'wait');
    if (firstWait && (firstWait.dest === 'tfiles' || firstWait.dest === 'sfiles')) {
      const tgt = activeServer().url;
      let alive = false;
      try {
        const r = await fetchTimeout(tgt + '/health?token=' + encodeURIComponent(TOKEN) + '&_ts=' + Date.now(), 2500);
        alive = !!(r && r.ok);
      } catch (e) {}
      if (!alive) {
        appLog('err', 'pre-flight FAILED: ' + tgt + ' did not answer /health in 2.5 s — requeueing, trying failover');
        toast(t('pcNotThere', { u: hostOf(tgt) }), 'er');
        files.forEach((f) => { if (f.status === 'up') f.status = 'queued'; });
        uploading = false;
        updateUploadBtn();
        renderList();
        refreshLanBanner();
        ensureBridgeServer(true);
        lanQueueTick();
        return;
      }
      appLog('info', 'pre-flight ok: ' + hostOf(tgt) + ' answered /health');
    }
  }

  /* destination preview toast */
  let pathStr = '';
  if (MODE === 'print') {
    pathStr = t('printFolderLabel') + ' / ' + sanitizePrinterName($('printerName').value);
  } else if (MODE === 'tfiles') {
    const sUrl = activeServer().url;
    pathStr = '\\\\' + hostOf(sUrl) + '\\' + folderForServer(sUrl, 'teacher') + '\\' + sanitizePrinterName($('printerName').value);
  } else if (MODE === 'sfiles') {
    const sUrl = activeServer().url;
    const sfold = folderForServer(sUrl, 'school');
    const ty = $('type').value;
    const sub = currentSubfolder();
    const subPath = sub ? '\\' + sub : '';
    const paths = [];
    if (ty === 'level' || ty === 'both') paths.push('\\\\' + hostOf(sUrl) + '\\' + sfold + '\\' + $('grade').value + '\\' + $('subject').value + subPath);
    if (ty === 'language' || ty === 'both') paths.push('\\\\' + hostOf(sUrl) + '\\' + sfold + '\\' + $('grade').value + 'L\\' + $('subject').value + subPath);
    pathStr = paths.join('  +  ');
  } else {
    const ty = $('type').value;
    const sub = currentSubfolder();
    const subPath = sub ? '/' + sub : '';
    const paths = [];
    if (ty === 'level' || ty === 'both') paths.push($('grade').value + '/' + $('subject').value + subPath);
    if (ty === 'language' || ty === 'both') paths.push($('grade').value + 'L/' + $('subject').value + subPath);
    pathStr = paths.join('  +  ');
  }
  toast(t('uploadingTo', { paths: pathStr }), 'ok');

  const queue = files.filter((f) => f.status === 'wait');
  let ok = 0, fail = 0, cancelledCount = 0;
  const savedCombos = new Set();
  const touchedGrades = new Set();
  const touchedPrintNames = new Set();

  /* no "was uploaded before?" popup — it fired on every re-send and annoyed
     everyone; the queue row already shows a small "sent before" note */

  for (const entry of queue) {
    if (cancelAllRequested) break;
    if (entry.cancelled) continue;
    if (entry.status !== 'wait') continue;
    const idx = files.indexOf(entry);
    if (idx === -1) continue;
    entry.status = 'up';
    entry.progress = entry.progress || 0;
    entry.speed = 0;
    entry.lastBytes = 0;
    entry.lastSpeedTime = Date.now();
    renderList();

    try {
      if (entry.dest === 'tfiles' || entry.dest === 'sfiles') {
        await uploadLocal(entry, idx);
      } else {
        await uploadFile(entry, idx);
      }
      entry.status = 'ok';
      entry.error = null;
      ok++;
      appLog('info', '✓ uploaded: ' + entry.name + ' (' + fmtSize(entry.size) + ') → ' + (entry.serverName || hostOf(entry.server || '') || 'server'));
      markDoneLocal(entry);
      if (entry.dest === 'print') {
        if (entry.printerName) {
          delete printFilesCache[entry.printerName];
          touchedPrintNames.add(entry.printerName);
        }
      } else if (entry.grade) {
        touchedGrades.add(entry.grade);
        const combo = entry.grade + '|' + entry.subject + '|' + entry.type;
        if (!savedCombos.has(combo)) {
          savedCombos.add(combo);
          addRecentChoice(entry.grade, entry.subject, entry.type);
        }
      }
      setTimeout(() => removeEntry(entry), 1500);
    } catch (e) {
      if (e.message === 'CANCELLED') {
        entry.status = 'cancelled';
        cancelledCount++;
        appLog('warn', 'cancelled: ' + entry.name);
        renderList();
        continue;
      }
      if (e.message === 'LAN_DOWN') {
        entry.status = 'queued';
        entry.error = null;
        appLog('warn', 'LAN down / unreachable — requeued: ' + entry.name + ' (failover will retry)');
        renderList();
        refreshLanBanner();
        lanQueueTick();
        continue;
      }
      const check = (entry.dest === 'tfiles' || entry.dest === 'sfiles')
        ? { exists: false }
        : await checkUploadOnServer(entry.uploadId, metaFor(entry));
      if (check && check.exists) {
        entry.status = 'ok';
        entry.fileId = check.fileId;
        entry.url = check.url;
        entry.progress = entry.size;
        entry.alreadyThere = true;
        ok++;
        markDoneLocal(entry);
        if (entry.dest === 'print') {
          if (entry.printerName) {
            delete printFilesCache[entry.printerName];
            touchedPrintNames.add(entry.printerName);
          }
        } else if (entry.grade) {
          touchedGrades.add(entry.grade);
          const combo = entry.grade + '|' + entry.subject + '|' + entry.type;
          if (!savedCombos.has(combo)) {
            savedCombos.add(combo);
            addRecentChoice(entry.grade, entry.subject, entry.type);
          }
        }
        if (entry.qid) { try { await idbDel(entry.qid); } catch (e2) {} }
        await finalizeCopies(entry);
        setTimeout(() => removeEntry(entry), 1500);
      } else {
        entry.status = 'err';
        entry.error = e.message || String(e);
        fail++;
        appLog('err', '✗ upload failed: ' + entry.name + ' — ' + entry.error);
        toast(t('failedOne', { n: entry.name, e: entry.error }), 'er');
      }
    }
    renderList();
  }

  uploading = false;
  cancelAllRequested = false;
  uploadActivity = Date.now();
  updateUploadBtn();
  appLog('info', 'upload batch done: ' + ok + ' ok, ' + fail + ' failed, ' + cancelledCount + ' cancelled');

  touchedGrades.forEach((g) => { delete gradeFileCache[g]; });
  if (MODE === 'school' && touchedGrades.has($('grade').value)) refreshExisting(true);
  if (MODE === 'print') {
    const currentName = sanitizePrinterName($('printerName').value);
    if (touchedPrintNames.has(currentName)) delete printFilesCache[currentName];
    refreshPrintFiles(true);
  }
  if (MODE === 'tfiles') refreshBrowse(true);

  refreshLanBanner();

  if (cancelledCount > 0 && ok === 0 && fail === 0) {
    toast(t('uploadCancelled'), 'er');
  } else if (fail === 0 && cancelledCount === 0) {
    toast(t('uploadSuccess', { n: ok }), 'ok');
  } else if (fail === 0) {
    toast(t('uploadPartial', { n: ok, m: cancelledCount }), 'er');
  } else {
    toast(t('uploadPartial', { n: ok, m: fail }), 'er');
  }
});

/* ───────── init ───────── */
(async function init() {
  loadTheme();
  loadLang();
  loadMode();
  loadSuffixPref();
  loadShowPc();
  loadFocus();
  /* v2.2.0: make sure the diagnostics modal (filters, copy, clear) is wired
   * even when the DOMContentLoaded path is missed (deferred scripts etc.) */
  try { initDiagButtons(); } catch (eDiag) {}
  /* #pair=1 — old /pair bookmarks are forwarded here by the pair.html stub:
     open the pairing modal instead of navigating away. MUST be checked before
     handlePairHash, which would read the legacy "pair" param as a code. */
  if (/(^|[&;])pair=1(&|;|$)/.test((location.hash || '').slice(1))) {
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    setTimeout(openPairModal, 350);
  } else if (!handlePairPath()) {
    handlePairHash();
  }
  /* v2.3.0: #schedule — a tapped class reminder deep-links the app onto
     the NOW & NEXT view (the notification tap opens the app itself) */
  try { handleScheduleHash(); } catch (eSd0) {}
  GAS_URL = loadGasUrl();
  $('printerName').value = loadPrinterName();
  applyStaticTranslations();
  updateDestination();
  renderRecent();

  $('gasLink').href = GAS_URL;

  if (detectIOS()) {
    let dismissed = false;
    try { dismissed = JSON.parse(localStorage.getItem(LS_BANNERS) || '{}').ios === true; } catch (e) {}
    if (!dismissed) {
      showBanner('iosBanner', 'info', t('iosBanner'));
      const b = $('iosBanner');
      b.querySelector('.bclose').addEventListener('click', () => {
        b.classList.add('hidden');
        try {
          const v = JSON.parse(localStorage.getItem(LS_BANNERS) || '{}');
          v.ios = true;
          localStorage.setItem(LS_BANNERS, JSON.stringify(v));
        } catch (e) {}
      });
    }
  }

  if ('serviceWorker' in navigator) {
    /* v2.2.2 — NO AUTO-RELOAD ON WORKER TAKEOVER. The old v2.2.1 handler
     * reloaded the page every time a NEW service worker took control.
     * On the school's own hosting (rlsschools.github.io) OneSignal now
     * initializes successfully and registers ITS worker for the same
     * scope — the two registrations kept swapping control of the page,
     * and every swap reloaded it: an endless refresh loop the moment
     * the app opened. Now a takeover is only LOGGED — the page keeps
     * running and the fresh files are simply served on the next visit.
     * The ONLY remaining self-reload is the version-pair guard below,
     * capped at 3 tries per session (it needs a real version mismatch,
     * which the shipped files never have). */
    try {
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        try { appLog('info', 'service worker took over — no reload, next visit gets the fresh files'); } catch (eLg) {}
      });
    } catch (eCc) {}
    /* the version pair: index.html marks itself with __HTML_VER, js checks
     * it; up to 3 attempts (count in sessionStorage) — never a loop */
    const mismatch = (() => {
      try { return String(window.__HTML_VER || '') && String(window.__HTML_VER) !== APP_VERSION; }
      catch (eV) { return false; }
    })();
    if (mismatch) {
      let tries = 0;
      try { tries = parseInt(sessionStorage.getItem('rls_pwa_verreload_v1') || '0', 10) || 0; } catch (eS) {}
      if (tries < 3) {
        try { sessionStorage.setItem('rls_pwa_verreload_v1', String(tries + 1)); } catch (eS2) {}
        try { appLog('warn', 'version mismatch html=' + String(window.__HTML_VER) + ' js=' + APP_VERSION + ' — refreshing the pair (try ' + (tries + 1) + '/3)'); } catch (eLg2) {}
        const doReload = () => { try { location.reload(); } catch (eR2) {} };
        try {
          const mc = new MessageChannel();
          let done = false;
          mc.port1.onmessage = (eM) => {
            if (done) return;
            done = true;
            if (eM.data && eM.data.type === 'rls-refreshed') doReload();
          };
          navigator.serviceWorker.controller.postMessage({ type: 'rls-refresh' }, [mc.port2]);
          setTimeout(() => { if (!done) { done = true; doReload(); } }, 4000);
        } catch (eM2) { doReload(); }
        return;                                       /* skip the rest of boot — we are reloading */
      }
    } else {
      try { sessionStorage.removeItem('rls_pwa_verreload_v1'); } catch (eC) {}
    }
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('SW registration failed:', err);
    });
  }

  /* ── boot diagnostics: the first line of every session ── */
  appLog('info', 'app opened v' + APP_VERSION + ' · mode=' + MODE +
    ' · display=' + (window.matchMedia && matchMedia('(display-mode: standalone)').matches ? 'standalone (installed PWA)' : 'browser tab') +
    ' · lang=' + (document.documentElement.lang || 'en') +
    ' · server=' + hostOf(ACTIVE_SERVER || ''));

  /* v1.5.1: arm the offline class reminders from the SAVED timetable —
     slightly delayed so OneSignal and the service worker settle first */
  setTimeout(() => { try { ttScheduleLocalReminders(); } catch (eRR) {} }, 3000);
  /* v1.5.2: render the offline-reminder test chips + restore any pending
     or finished self-test from a previous visit */
  setTimeout(() => { try { remTestChipsRender(); remTestRestore(); } catch (eRT) {} }, 3200);
  /* v1.8.0: phone-number retry (offline saves), OneSignal tag, calendar
     banner freshness, and a best-effort refresh of the SCHOOL RULES that
     drive the calendar file and the reminder timing — never blocking */
  setTimeout(() => { try { phoneRetryIfDirty(); phoneHealSheetCopy(); phoneTagOneSignal(); } catch (ePh0) {} }, 3400);  /* v2.2.2: heal re-save inside */
  setTimeout(() => { try { calMetaRefresh(); } catch (ePh1) {} }, 3600);
  setTimeout(() => { try { specialRefresh(); } catch (ePh2) {} }, 8000);   /* v3.6: late safety re-check (cold server) */
  setTimeout(() => { try { renderCalUpdBanner(); } catch (ePh2) {} }, 1200);
  /* v2.6.2: most people open the app FOR the schedule — when the
     full-screen schedule MODE is on and this phone already knows the
     teacher code, the app boots straight INTO the schedule. The #schedule
     reminder deep link still wins when present (it fires earlier); a
     first visit with no code yet lands on home and asks once, as usual. */
  setTimeout(() => {
    try {
      if (!scheduleFullGet()) return;
      if ($('msOv')) return;
      if (!notifTeacherId() && !notifCurrentName()) return;
      myScheduleModal(true);
    } catch (eSf) {}
  }, 900);
  /* v2.1.0: the admin token (and the server URL) are back in their boxes
   * the moment the app opens — admin actions always find them */
  setTimeout(() => { try { notifAdminTokenRestore(); } catch (eTk) {} }, 500);
  /* v2.2.0: the special-classes and school-rules caches moved to v2 keys —
   * the old (v1) caches carried the OLD per-session teacher names (the
   * class contact repeated everywhere) and no off days. Dropping them
   * forces one fresh fetch, so the fixed data lands immediately.
   * v2.3.1: the v2 special cache ALSO carried those old names (its key was
   * never bumped back then) — the v3 key + _v marker above discard it too. */
  try {
    if (localStorage.getItem(LS_SPECIAL_V1)) { localStorage.removeItem(LS_SPECIAL_V1); appLog('info', 'special classes cache upgraded (v2) — names now come fresh from the school'); }
    if (localStorage.getItem(LS_SPECIAL_V2)) { localStorage.removeItem(LS_SPECIAL_V2); appLog('info', 'special classes cache upgraded (v3) — stale repeated-name list discarded'); }
    if (localStorage.getItem(LS_SPECIAL_V3)) { localStorage.removeItem(LS_SPECIAL_V3); appLog('info', 'special classes cache upgraded (v4) — stretched 80-minute sessions discarded'); }
    if (localStorage.getItem(LS_CALMETA_V1)) { localStorage.removeItem(LS_CALMETA_V1); appLog('info', 'school rules cache upgraded (v2) — off days now included'); }
    if (localStorage.getItem(LS_CALMETA_V2)) { localStorage.removeItem(LS_CALMETA_V2); appLog('info', 'school rules cache upgraded (v3) — the plan\'s own slot times now included'); }
    if (localStorage.getItem('rls_pwa_ttcache_v1')) { localStorage.removeItem('rls_pwa_ttcache_v1'); appLog('info', 'timetable cache upgraded (v2) — stretched sessions + shifted breaks discarded'); }
    if (localStorage.getItem(LS_REMLEAD_V1)) appLog('info', 'reminder times migrated (v2): old "after break" minutes now belong to the prayer break');
  } catch (eMig) {}

  /* ── PWA install pill: captures the native install prompt. Once the app is
     installed, every QR scan / link opens straight in the app (standalone). ── */
  {
    let deferredInstall = null;
    const pill = document.getElementById('installPill');
    /* v2.2.1: guarded — an unguarded matchMedia here threw inside the
     * async init and silently killed EVERYTHING after this block. */
    const isStandalone = () => {
      try { return !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; }
      catch (eSA) { return false; }
    };
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstall = e;
      appLog('info', 'PWA install prompt available');
      if (pill && !isStandalone()) pill.style.display = 'flex';
    });
    window.addEventListener('appinstalled', () => {
      appLog('info', 'PWA installed ✓ — QR scans now open the app itself');
      if (pill) pill.style.display = 'none';
      deferredInstall = null;
    });
    if (pill) {
      pill.addEventListener('click', async () => {
        if (!deferredInstall) { toast(t('instA2hs'), 'ok'); return; }
        deferredInstall.prompt();
        try {
          const choice = await deferredInstall.userChoice;
          appLog('info', 'PWA install choice: ' + (choice && choice.outcome));
        } catch (e) {}
        deferredInstall = null;
        pill.style.display = 'none';
      });
      if (isStandalone()) pill.style.display = 'none';
    }
  }

  /* v1.5.3: iOS has NO install prompt and never fires beforeinstallprompt —
   * the only door is Safari's "Add to Home Screen". So iPhone/iPad users
   * get their own always-visible pill that opens the step-by-step dialog. */
  try {
    if (detectIOS() && !isStandaloneLike()) {
      const ip = $('iosInstallPill');
      if (ip) {
        ip.style.display = 'flex';
        ip.addEventListener('click', iosInstallDialog);
      }
      /* and the capability line under the offline test explains why */
      setTimeout(() => { try { remCapsRender(); } catch (eRC) {} }, 3300);
    }
  } catch (eIOS) {}

  /* pick up files shared from Android (share target) */
  await pickupSharedFiles();

  /* restore interrupted queue */
  await restorePending();
  renderServerChips();
  refreshLanBanner();
  lanQueueTick();

  /* notifications: silently refresh this teacher's row on the NotifyUsers
     sheet (name + last seen) — v1.1 "register on login" */
  notifRegisterSilent();

  /* v1.3: a code saved while offline (or upgraded from v1.2 unverified)
     gets checked quietly on open — the real name arrives and every
     row / tag / link refreshes itself, still with zero user work */
  setTimeout(() => { notifVerifySaved(); notifHeartbeat(); }, 2500);
  /* v2.3.1: EVERY app open re-fetches the special classes — a logged-in
   * special teacher no longer needs to log out/in to pick up corrected
   * data from the school server.
   * v3.6: it runs at 500 ms (was 3.5 s) — the schedule can open before
   * the special list is even cached, and the duty classes must be there
   * when it does. The load path awaits one refresh too, so the two
   * paths cannot race into an empty screen. */
  setTimeout(() => { try { specialRefresh(); } catch (eSpO) {} }, 500);

  /* v1.2: ask for permission automatically when the app opens.
   * v1.2.1: notifHealthCheck() runs FIRST and repairs a lost push
   * subscription on every open (permission already granted -> silent). */
  setTimeout(() => { notifHealthCheck(); notifAutoPrompt(); }, 1200);
  setTimeout(() => { swLogDrain().then(renderDiagLog); notifRefreshLive(); }, 800);
  /* v1.6.0: one line per session about the state that matters for reminders */
  setTimeout(async () => {
    try {
      const s2 = await notifRealState();
      const rem = ttRemGet();
      appLog('info', 'state: permission=' + s2.perm + ' · push-sub=' + (s2.browserSub ? 'yes' : 'no') + ' · onesignal=' + (s2.osOpted ? 'opted-in' : 'not opted-in') +
        ' · reminders armed=' + (rem && rem.list ? rem.list.filter((r) => r.ts > Date.now()).length : 0));
    } catch (eSt) {}
  }, 4000);

  /* load config from GAS */
  try {
    const res = await gasGet('action=config');
    if (!res || !res.ok || !res.config) throw new Error((res && res.error) || 'bad config');
    CFG = res.config;
    $('folderName').textContent = MODE === 'print'
      ? ico('printer') + t('printFolderLabel')
      : (MODE === 'sfiles' ? ico('folder') + t('sfilesFolderLabel')
        : (MODE === 'tfiles' ? ico('user') + t('tfilesFolderLabel') : ico('folder') + CFG.folderName));

    const gSel = $('grade');
    CFG.grades.forEach((g) => {
      const o = document.createElement('option');
      o.value = g.id; o.textContent = g.label;
      gSel.appendChild(o);
    });

    /* restore last destination */
    const lastPick = loadLastPick();
    const recent = loadRecent();
    let chosen = null;
    if (lastPick && CFG.grades.some((g) => g.id === lastPick.grade)) {
      const g = CFG.grades.find((x) => x.id === lastPick.grade);
      if (g.subjects.includes(lastPick.subject)) chosen = lastPick;
    }
    if (!chosen && recent.length && CFG.grades.some((g) => g.id === recent[0].grade)) {
      const g = CFG.grades.find((x) => x.id === recent[0].grade);
      if (g.subjects.includes(recent[0].subject)) chosen = recent[0];
    }
    if (!chosen) chosen = { grade: CFG.grades[0] ? CFG.grades[0].id : 'J1', subject: CFG.grades[0] ? CFG.grades[0].subjects[0] : 'Arabic', type: '', subfolder: '' };

    gSel.value = chosen.grade;
    refreshSubjects(true);
    $('subject').value = chosen.subject;
    if (isBothSubject(chosen.subject)) $('type').value = 'both';
    else if (chosen.type) $('type').value = chosen.type;
    else $('type').value = '';
    autoSetTypeForSubject({ keepSel: true });
    buildSubfolderOptions(chosen.subfolder || '');
    renderChipGroups();

    applyMode();
    updateDestination();
    renderList();

    const waitCount = files.filter((f) => f.status === 'wait').length;
    if (waitCount > 0 && !window.__shareBannerShown) {
      showBanner('shareBanner', 'ok', t('restoredN', { n: waitCount }));
    }
  } catch (err) {
    const msg = (err && err.message) || t('unknownErr', { e: '' });
    showBanner('errBanner', 'warn', t('configError', { e: msg }));
    $('folderName').innerHTML = ico('alert') + t('configError', { e: '' }).replace(': ', '').trim();
    applyMode();
  }
})();

/* ═══════════════════════════════════════════════════════════════════════════
   v4.1.3 — SCHOOL TASKS STATION «مهام المدرسة» — the FULL-SCREEN pro Trello
   (WHAT CHANGED IN v4.1.3 — the school tested the station on PHONES:)
     • THE INVISIBLE-DIALOG FIX — every tasks dialog (task editor, note
       editor, detail sheet, confirm) used .dlg-ov at z-index:95, UNDER the
       station's z-index:140 → on phones it read as «the keyboard opened
       but nothing showed». They now ride .tk-ov (z-index:150) ABOVE the
       station, become BOTTOM SHEETS on small screens, and no longer
       autofocus (no keyboard popping over an invisible dialog).
     • GRID + LIST VIEWS — the board gets a view toggle: الأعمدة (Trello
       columns) / الشبكة (responsive card grid) / القائمة (compact rows
       with a quick done-circle). The choice is remembered on the phone.
     • COMPACT FILTERS — the filter bar no longer eats the screen: one row
       (search + view toggle + ⚙ filters button with an active-count
       badge); the chips/selects live in a small DROPDOWN PANEL, and active
       filters show as one removable ✕ chip row. The search box is never
       rebuilt while filtering (focus stays).
     • SUPER-FLEXIBLE MULTI-ASSIGN — the editor's assignee section becomes
       a PICKER: multi-select chips for المعلمون / المراحل / الصفوف /
       المواد with a live «سيُنشأ N بطاقة لـ M معلم» preview. Classes and
       stages resolve their teachers from the payload's teach triples
       (class → subject → teacher, straight from the Timetable sheet),
       subjects multiply per teacher, everything dedupes and posts as
       targets:[[assignee, stage, subject], …] — the server re-checks and
       fans out one card per combo (cap 60). One pick = many cards.
   v4.1.2 legacy notes: FULL SCREEN station (own header/back, scroll lock);
     COLOR 8-palette auto+swatches (Tasks!Color column); FILTERS (search,
     subjects, stages, assignee, priority, weekly, mine, reset, count);
     DASHBOARD (ring, tiles, stage/teacher bars, supervision chain);
     DETAIL SHEET; GUIDE TAB with 10 lazy screenshots.
   ═══════════════════════════════════════════════════════════════════════════
   WHAT CHANGED IN v4.1.2 (the school asked for a SUPER-PRO Trello):
     • FULL SCREEN — the station is no longer a modal: it opens as its own
       complete page (own header, own back button, body scroll locked).
     • COLOR — every card carries a color from an 8-color rotating palette
       (auto by subject, or picked in the editor with swatches). The server
       keeps the choice in the new Tasks!Color column.
     • FILTERS — a real filter bar: search, subject chips, stage chips,
       assignee, priority, weekly-only, mine-only + reset + «x من y» count.
       Filters persist in localStorage.
     • DASHBOARD «لوحة المتابعة» for supervisors & admin: a week-progress
       ring, stat tiles (waiting/doing/done/weekly), per-stage bars,
       per-teacher bars (lagging first, red < 50%), and the SUPERVISION
       CHAIN — الإدارة → المشرفون (with scope chips) → المعلمون — the
       "state manager hands to supervisors, supervisors to teachers" view.
     • DETAIL SHEET — tapping a card opens a full detail sheet: everything
       about the task + its rules/notes + all actions in one place.
     • GUIDE TAB «الدليل بالصور» — the 10 step-by-step screenshots
       (guide/tasks/1..10.jpg), each collapsed, tap to expand (lazy-loaded).
   DATA — same one GET (action=taskboard) + small POSTs; the API is
   additive only (color + teach + targets). Auth/roles stay server-enforced.
   i18n is self-contained (TASK_L) so the main STR dictionaries stay put. */
/* ═════════════════════════════════════════════════════════════════════════ */

const TASKS_LS  = 'rls_pwa_tasks_v1';
const TASKS_FLS = 'rls_pwa_tasks_filters_v1';
let tasksLive = null;            /* the last board payload (cached too) */
let tasksView = 'board';         /* board | week | dash | notes | staff | guide */
let tasksMineOnly = false;

/* v4.1.3 — the board view mode: الأعمدة | الشبكة | القائمة (remembered) */
const TASKS_VLS = 'rls_pwa_tasks_vmode_v1';
let tasksVMode = 'board';
function tasksVMGet() {
  try { const v = localStorage.getItem(TASKS_VLS); if (v === 'grid' || v === 'list' || v === 'board') tasksVMode = v; } catch (eV) {}
  return tasksVMode;
}
function tasksVMSave(v) { tasksVMode = v; try { localStorage.setItem(TASKS_VLS, v); } catch (eV) {} }
let tasksFLPanel = false;        /* v4.1.3 — the compact filter dropdown is open? */

/* filters (v4.1.2) — everything the school asked to slice by */
let tasksFL = { q: '', subs: [], stages: [], who: '', prio: '', wk: false, mine: false };
function tasksFLGet() {
  try { return Object.assign(tasksFL, JSON.parse(localStorage.getItem(TASKS_FLS) || '{}')); }
  catch (e) { return tasksFL; }
}
function tasksFLSave() { try { localStorage.setItem(TASKS_FLS, JSON.stringify(tasksFL)); } catch (e) {} }
function tasksFLReset() { tasksFL = { q: '', subs: [], stages: [], who: '', prio: '', wk: false, mine: false }; tasksFLSave(); }

/* ── the rotating card palette (mirrors TASK_COLORS in Code.js) ── */
const TASK_C = {
  red: '#ef4444', orange: '#f97316', amber: '#f59e0b', green: '#22c55e',
  teal: '#14b8a6', blue: '#3b82f6', violet: '#8b5cf6', pink: '#ec4899'
};
function tasksAutoColor(t) {
  const key = String((t && (t.subject || t.stage || t.title)) || 'x');
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return Object.keys(TASK_C)[h % 8];
}
function tasksColorKey(t) { return (t && TASK_C[t.color]) ? t.color : tasksAutoColor(t); }
function tasksColorHex(t) { return TASK_C[tasksColorKey(t)]; }

/* ── labels: Arabic-first, English mirror ── */
const TASK_L = {
  ar: {
    hd: 'مهام المدرسة', sub: 'مهام · لوحة متابعة · قواعد وملاحظات',
    needCode: 'أضف كود المعلم أولًا ليعمل قسم المهام — من الإعدادات ← «كود المعلم والهاتف».',
    backendOld: 'سيرفر المدرسة يحتاج تحديثًا (انسخ Code.js الجديد في تطبيق السكربتات وانشره) — أبلغ الإدارة، ثم ارجع.',
    errLoad: 'تعذّر تحميل المهام — تحقق من الإنترنت وأعد المحاولة',
    refresh: 'تحديث', close: 'إغلاق', cancel: 'إلغاء', save: 'حفظ', saved: 'تم الحفظ ✓',
    savedErr: 'تعذّر الحفظ', del: 'حذف', delAsk: 'حذف هذه المهمة؟', delDone: 'حُذفت المهمة',
    confirm: 'تأكيد', back: 'رجوع',
    tabBoard: 'البورد', tabWeek: 'الأسبوع', tabDash: 'لوحة المتابعة',
    tabNotes: 'القواعد والملاحظات', tabStaff: 'المناصب', tabGuide: 'الدليل بالصور',
    roleAdmin: 'الإدارة', roleGsup: 'مشرف عام', roleSsup: 'مشرف مادة', roleTeacher: 'معلم',
    meLine: '{n} · {r}',
    colTodo: 'قائمة الانتظار', colDoing: 'جاري العمل', colDone: 'منجزة',
    weeklyHd: 'المهام الأسبوعية المتكررة',
    weeklyNone: 'لا مهام أسبوعية في نطاقك بعد',
    weekDone: 'أُنجزت هذا الأسبوع', weekUndo: 'إلغاء إنجاز هذا الأسبوع',
    streak: 'تم إنجازها {n} مرة',
    start: 'ابدأ', finish: 'أنجز', back2: 'إرجاع', doneLbl: 'منجزة ✓',
    unassigned: 'بدون إسناد', to: 'المسؤول: {n}', by: 'بواسطة {n}',
    prioNormal: 'عادية', prioHigh: 'مهمة', prioUrgent: 'عاجلة',
    repeatWeekly: 'أسبوعية', dueOn: 'قبل {d}',
    boardEmpty: 'لا مهام هنا بعد',
    mineOnly: 'مهامي فقط', allTasks: 'الكل',
    addTask: 'مهمة جديدة', editTask: 'تعديل المهمة',
    fTitle: 'عنوان المهمة', fTitlePh: 'مثال: تسليم خطة الفصل الأول', fDetails: 'التفاصيل (اختياري)',
    fAssignee: 'المسؤول', fNone: '— بدون إسناد —', fStage: 'المرحلة', fSubject: 'المادة',
    fAll: '— الكل —', fRepeat: 'التكرار', fNo: 'لا يتكرر', fYes: 'أسبوعيًا كل أسبوع',
    fPrio: 'الأهمية', fDue: 'آخر موعد (اختياري)',
    fColor: 'لون البطاقة', cAuto: 'تلقائي حسب المادة',
    needTitle: 'اكتب عنوان المهمة',
    flSearchPh: 'ابحث في المهام…', flWho: 'المسؤول', flPrio: 'الأهمية',
    flWeekly: 'الأسبوعية فقط', flReset: 'مسح الفلاتر', flShown: 'ظاهر {a} من {b} مهمة',
    flAnyone: 'كل المسؤولين', flNoOne: 'بدون إسناد',
    detailHd: 'تفاصيل المهمة', notesOfTask: 'على هذه المهمة', noNotesTask: 'لا قواعد أو ملاحظات على هذه المهمة',
    weekHd: 'متابعة هذا الأسبوع', weekOf: 'أسبوع يبدأ {d}',
    weekOverall: 'الإنجاز الكلي', weekBar: '{d} من {t}',
    byTeacher: 'حسب المعلم', byStage: 'حسب المرحلة',
    weekEmpty: 'لا مهام مفتوحة لهذا الأسبوع — كل شيء منجز ✓',
    weekNext: 'الأسبوع القادم يبدأ من جديد للمهام الأسبوعية',
    dashHd: 'لوحة المتابعة', dashWeekPct: 'إنجاز المهام الأسبوعية هذا الأسبوع',
    dashTasksPct: 'المهام المنجزة (الكلي)', dashNoData: 'لا بيانات بعد — أضف أول مهمة من البورد',
    statTodo: 'في الانتظار', statDoing: 'جارية', statDone: 'منجزة', statWeekly: 'أسبوعية متكررة',
    dashStages: 'الإنجاز حسب المرحلة', dashTeachers: 'الإنجاز حسب المعلم',
    dashChain: 'سلّم الإشراف', chainIntro: 'الإدارة تُسند للمشرفين، والمشرفون للمعلمين — كل واحد يرى ما يخصه.',
    chainAdmins: 'إدارة المدرسة', chainNoSup: 'لا مشرفون بعد — عيّنهم من «المناصب»',
    chainScope: 'النطاق: {s}', chainScopeAll: 'كل المراحل', chainTeachers: '{n} معلم',
    lagging: 'يحتاج متابعة', topDone: 'ممتاز',
    vision: 'إجراءات سريعة',
    notesHd: 'القواعد والملاحظات',
    rulesHd: '📌 القواعد الثابتة', notesOnlyHd: '📝 الملاحظات',
    addNote: 'قاعدة / ملاحظة جديدة',
    fKind: 'النوع', fRule: 'قاعدة ثابتة', fNote: 'ملاحظة',
    fAudience: 'من يراها؟', audAll: 'الجميع', audSup: 'المشرفون والإدارة فقط', audTeach: 'كل المعلمين', audOne: 'معلم محدد…',
    fPickTeacher: 'اختر المعلم', fText: 'النص', fTextPh: 'اكتب نص القاعدة أو الملاحظة…',
    needText: 'اكتب النص أولًا',
    audAllS: 'الجميع', audSupS: 'المشرفون', audTeachS: 'المعلمون',
    notesEmpty: 'لا قواعد أو ملاحظات في نطاقك بعد',
    noteDelAsk: 'حذف هذه الملاحظة؟', noteDelDone: 'حُذفت',
    staffHd: 'المناصب والمشرفون',
    staffIntro: 'حدد دور كل معلم في نظام المهام: مشرف عام (كل المواد في مراحله) أو مشرف مادة (مادة واحدة في مراحله) أو معلم عادي. من هو «الإدارة» يأتي من عمود الدور في ورقة Teacher.',
    staffName: 'المعلم', staffRole: 'الدور', staffStages: 'المراحل (مفصولة بفاصلة)', staffSubjects: 'المواد (لمشرف المادة)',
    staffStagesPh: 'مثال: J1,J2,J3', staffSubjectsPh: 'مثال: English',
    staffSave: 'حفظ المناصب', staffSaved: 'حُفظت المناصب ✓',
    staffEmpty: 'لا يوجد معلمون — تأكد من ورقة Teacher على السيرفر',
    guideHd: 'دليل محطة المهام — خطوة بخطوة', guideIntro: 'اضغط على أي خطوة لفتح صورتها · كل الصور حقيقية من التطبيق',
    g1: 'افتح المحطة من الشاشة الرئيسية', g2: 'البورد: ثلاثة أعمدة وبطاقات ملوّنة',
    g3: 'أضف مهمة جديدة', g4: 'اختر اللون والأهمية — أسند لعدة معلمين وصفوف دفعة واحدة',
    g5: 'حرّك البطاقة بين الأعمدة', g6: 'المهام الأسبوعية: أنجز + سلسلة التكرار',
    g7: 'الفلاتر المدمجة + عرض شبكة أو قائمة', g8: 'لوحة المتابعة للمشرفين',
    g9: 'القواعد والملاحظات: لمن تظهر؟', g10: 'المناصب: تعيين المشرفين',
    vBoard: 'الأعمدة', vGrid: 'الشبكة', vList: 'القائمة', flBtn: 'الفلاتر',
    pickHd: 'الإسناد — اختر واحدًا أو اضاعف',
    pickHint: 'اختر معلمين أو مراحل أو صفوف أو مواد — تُنشأ بطاقة لكل معلم تلقائيًا من الجدول.',
    pickStaff: 'المعلمون', pickStage: 'المراحل', pickClass: 'الصفوف', pickSubj: 'المواد',
    prevNone: 'بدون إسناد — مهمة عامة',
    prevCards: 'سيُنشأ {n} بطاقة لـ {m} معلم', prevCards1: 'سيُنشأ {n} بطاقة',
    capErr: 'الحد الأقصى 60 بطاقة — قلّل الاختيارات', savedN: 'تم إنشاء {n} مهمة ✓',
    busying: 'جارٍ الحفظ…', loading: 'جارٍ التحميل…',
    noPerm: 'لا تملك صلاحية ذلك', weekKeyErr: 'الأسبوع غير صالح'
  },
  en: {
    hd: 'School tasks', sub: 'Tasks · dashboard · rules & notes',
    needCode: 'Add your teacher code first (Settings → teacher code) to use Tasks.',
    backendOld: 'The school server needs an update (paste the new Code.js in Apps Script and deploy) — tell the admin, then come back.',
    errLoad: 'Could not load tasks — check the internet and retry',
    refresh: 'Refresh', close: 'Close', cancel: 'Cancel', save: 'Save', saved: 'Saved ✓',
    savedErr: 'Could not save', del: 'Delete', delAsk: 'Delete this task?', delDone: 'Task deleted',
    confirm: 'Confirm', back: 'Back',
    tabBoard: 'Board', tabWeek: 'This week', tabDash: 'Dashboard',
    tabNotes: 'Rules & notes', tabStaff: 'Roles', tabGuide: 'Guide (photos)',
    roleAdmin: 'Admin', roleGsup: 'General supervisor', roleSsup: 'Subject supervisor', roleTeacher: 'Teacher',
    meLine: '{n} · {r}',
    colTodo: 'Waiting', colDoing: 'In progress', colDone: 'Done',
    weeklyHd: 'Repeating weekly tasks',
    weeklyNone: 'No weekly tasks in your scope yet',
    weekDone: 'Done this week', weekUndo: 'Undo this week',
    streak: 'completed {n} times',
    start: 'Start', finish: 'Finish', back2: 'Back', doneLbl: 'Done ✓',
    unassigned: 'Unassigned', to: 'Assignee: {n}', by: 'by {n}',
    prioNormal: 'Normal', prioHigh: 'Important', prioUrgent: 'Urgent',
    repeatWeekly: 'Weekly', dueOn: 'by {d}',
    boardEmpty: 'Nothing here yet',
    mineOnly: 'Mine only', allTasks: 'All',
    addTask: 'New task', editTask: 'Edit task',
    fTitle: 'Task title', fTitlePh: 'e.g. Hand in term-1 plan', fDetails: 'Details (optional)',
    fAssignee: 'Assignee', fNone: '— unassigned —', fStage: 'Stage', fSubject: 'Subject',
    fAll: '— all —', fRepeat: 'Repeat', fNo: 'Does not repeat', fYes: 'Every week',
    fPrio: 'Priority', fDue: 'Due date (optional)',
    fColor: 'Card color', cAuto: 'Auto by subject',
    needTitle: 'Write the task title',
    flSearchPh: 'Search tasks…', flWho: 'Assignee', flPrio: 'Priority',
    flWeekly: 'Weekly only', flReset: 'Clear filters', flShown: '{a} of {b} tasks',
    flAnyone: 'All assignees', flNoOne: 'Unassigned',
    detailHd: 'Task details', notesOfTask: 'on this task', noNotesTask: 'No rules or notes on this task',
    weekHd: 'This week', weekOf: 'week of {d}',
    weekOverall: 'Overall progress', weekBar: '{d} of {t}',
    byTeacher: 'By teacher', byStage: 'By stage',
    weekEmpty: 'No open tasks this week — all done ✓',
    weekNext: 'Next week the weekly tasks start fresh again',
    dashHd: 'Dashboard', dashWeekPct: 'Weekly tasks done this week',
    dashTasksPct: 'Tasks completed (all)', dashNoData: 'No data yet — add the first task from the Board',
    statTodo: 'Waiting', statDoing: 'In progress', statDone: 'Done', statWeekly: 'Weekly repeats',
    dashStages: 'Progress by stage', dashTeachers: 'Progress by teacher',
    dashChain: 'Supervision chain', chainIntro: 'Admin hands to supervisors, supervisors to teachers — everyone sees what is theirs.',
    chainAdmins: 'School admin', chainNoSup: 'No supervisors yet — set them in «Roles»',
    chainScope: 'Scope: {s}', chainScopeAll: 'All stages', chainTeachers: '{n} teachers',
    lagging: 'Needs follow-up', topDone: 'Excellent',
    vision: 'Quick actions',
    notesHd: 'Rules & notes',
    rulesHd: '📌 Standing rules', notesOnlyHd: '📝 Notes',
    addNote: 'New rule / note',
    fKind: 'Type', fRule: 'Standing rule', fNote: 'Note',
    fAudience: 'Who sees it?', audAll: 'Everyone', audSup: 'Supervisors & admin only', audTeach: 'All teachers', audOne: 'One specific teacher…',
    fPickTeacher: 'Pick the teacher', fText: 'Text', fTextPh: 'Write the rule or note…',
    needText: 'Write the text first',
    audAllS: 'Everyone', audSupS: 'Supervisors', audTeachS: 'Teachers',
    notesEmpty: 'No rules or notes in your scope yet',
    noteDelAsk: 'Delete this note?', noteDelDone: 'Deleted',
    staffHd: 'Roles & supervisors',
    staffIntro: 'Set each teacher\u2019s role: general supervisor (all subjects in his stages), subject supervisor (one subject) or plain teacher. Who is “admin” comes from the Teacher sheet role column.',
    staffName: 'Teacher', staffRole: 'Role', staffStages: 'Stages (comma separated)', staffSubjects: 'Subjects (for subject supervisors)',
    staffStagesPh: 'e.g. J1,J2,J3', staffSubjectsPh: 'e.g. English',
    staffSave: 'Save roles', staffSaved: 'Roles saved ✓',
    staffEmpty: 'No teachers — check the Teacher sheet on the server',
    guideHd: 'Tasks station guide — step by step', guideIntro: 'Tap any step to open its photo · all shots are real app screens',
    g1: 'Open the station from the home screen', g2: 'Board: three columns, colored cards',
    g3: 'Add a new task', g4: 'Pick color & priority — assign to many teachers & classes at once',
    g5: 'Move a card between columns', g6: 'Weekly tasks: done + streak',
    g7: 'Compact filters + grid or list view', g8: 'The supervisors’ dashboard',
    g9: 'Rules & notes: who sees them?', g10: 'Roles: setting the supervisors',
    vBoard: 'Columns', vGrid: 'Grid', vList: 'List', flBtn: 'Filters',
    pickHd: 'Assign — pick one or multiply',
    pickHint: 'Pick teachers, stages, classes or subjects — a card is created per teacher automatically from the timetable.',
    pickStaff: 'Teachers', pickStage: 'Stages', pickClass: 'Classes', pickSubj: 'Subjects',
    prevNone: 'Unassigned — a general task',
    prevCards: '{n} cards will be created for {m} teachers', prevCards1: '{n} card will be created',
    capErr: 'Max 60 cards — narrow the picks', savedN: 'Created {n} tasks ✓',
    busying: 'Saving…', loading: 'Loading…',
    noPerm: 'Not allowed', weekKeyErr: 'Invalid week'
  }
};
function tl(k, vars) {
  const d = (LANG === 'ar') ? TASK_L.ar : TASK_L.en;
  let s = (d && d[k] != null) ? d[k] : (TASK_L.ar[k] != null ? TASK_L.ar[k] : k);
  if (vars) Object.keys(vars).forEach((kk) => { s = s.split('{' + kk + '}').join(String(vars[kk] == null ? '' : vars[kk])); });
  return s;
}

/* Saturday week start — mirrors the tasks module (Code.js) on the server exactly */
function tasksWeekKey(d) {
  const x = d ? new Date(d.getTime()) : new Date();
  x.setHours(12, 0, 0, 0);
  const off = (x.getDay() + 1) % 7;      /* Sat→0 · Sun→1 · … */
  x.setDate(x.getDate() - off);
  const p = (n) => (n < 10 ? '0' : '') + n;
  return 'w' + x.getFullYear() + '-' + p(x.getMonth() + 1) + '-' + p(x.getDate());
}
function tasksMe() { return (tasksLive && tasksLive.me) ? tasksLive.me : null; }
function tasksCanManage() { const m = tasksMe(); return !!m && m.role !== 'teacher'; }
function tasksIsAdmin() { const m = tasksMe(); return !!m && m.role === 'admin'; }
function tasksRoleLbl(role) {
  return role === 'admin' ? tl('roleAdmin') : role === 'gsup' ? tl('roleGsup') : role === 'ssup' ? tl('roleSsup') : tl('roleTeacher');
}
function tasksPrioLbl(p) { return p === 'urgent' ? tl('prioUrgent') : p === 'high' ? tl('prioHigh') : tl('prioNormal'); }
function tasksWeekDone(t) {
  return t.repeat === 'weekly'
    ? ((t.doneWeeks || []).indexOf(tasksWeekKey()) >= 0)
    : (t.status === 'done');
}
function tasksCacheGet() {
  try {
    const v = JSON.parse(localStorage.getItem(TASKS_LS) || 'null');
    if (v && v.ok && Array.isArray(v.tasks)) return v;
  } catch (e) {}
  return null;
}
function tasksCacheSet(v) {
  try { localStorage.setItem(TASKS_LS, JSON.stringify(v)); } catch (e) {}
  tasksLive = v;
}
/* the tasks styles — injected once, uses the app's own CSS variables */
function tasksStyleOnce() {
  if ($('tkStyle')) return;
  const st = document.createElement('style');
  st.id = 'tkStyle';
  st.textContent =
    /* ── the FULL-SCREEN station (v4.1.2) ── */
    '.tk-fs{position:fixed;inset:0;z-index:140;background:var(--b1);display:flex;flex-direction:column;animation:tkIn .22s ease-out}' +
    '@keyframes tkIn{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}' +
    '.tk-fs-hd{display:flex;align-items:center;gap:8px;padding:10px 14px;padding-top:calc(10px + env(safe-area-inset-top,0px));background:var(--b2);border-bottom:1px solid var(--bd);flex:0 0 auto}' +
    '.tk-fs-hd b{font-size:1.02rem;color:var(--t0)}' +
    '.tk-fs-t{flex:1;min-width:0;display:flex;align-items:center;gap:8px;overflow:hidden}' +
    '.tk-ibtn{border:1.5px solid var(--bd);background:var(--b3);color:var(--t0);border-radius:11px;min-width:38px;height:38px;font:inherit;font-weight:900;font-size:1rem;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}' +
    '.tk-ibtn.pri{background:var(--acc-soft);border-color:var(--bl);color:var(--bl)}' +
    '.tk-fs-body{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:12px 14px calc(20px + env(safe-area-inset-bottom,0px))}' +
    /* ── tab rail ── */
    '.tk-rail{display:flex;gap:6px;overflow-x:auto;padding:9px 14px;background:var(--b2);border-bottom:1px solid var(--bd);flex:0 0 auto;scrollbar-width:none}' +
    '.tk-rail::-webkit-scrollbar{display:none}' +
    '.tk-tab{border:1.5px solid var(--bd);background:var(--b2);color:var(--t1);border-radius:999px;padding:7px 14px;font:inherit;font-weight:800;font-size:.82rem;cursor:pointer;white-space:nowrap;flex:0 0 auto}' +
    '.tk-tab.on{background:var(--acc-soft);border-color:var(--bl);color:var(--bl)}' +
    /* ── filter bar (v4.1.2 compacted in v4.1.3) ── */
    '.tk-fbar{background:var(--b2);border-bottom:1px solid var(--bd);padding:8px 14px 10px;flex:0 0 auto;position:relative}' +
    '.tk-fsearch{width:100%;font:inherit;font-weight:700;padding:9px 13px;border:1.5px solid var(--bd);border-radius:12px;background:var(--b3);color:var(--t0);box-sizing:border-box}' +
    '.tk-frow{display:flex;gap:6px;overflow-x:auto;padding-top:7px;scrollbar-width:none}' +
    '.tk-frow::-webkit-scrollbar{display:none}' +
    '.tk-fchip{border:1.5px solid var(--bd);background:var(--b3);color:var(--t1);border-radius:999px;padding:5px 12px;font:inherit;font-weight:800;font-size:.74rem;cursor:pointer;white-space:nowrap;flex:0 0 auto}' +
    '.tk-fchip.on{background:var(--bl);border-color:var(--bl);color:#fff}' +
    '.tk-fchip.warn{background:#fee2e2;border-color:#fecaca;color:#991b1b}' +
    '.tk-fsel{font:inherit;font-weight:800;font-size:.74rem;padding:5px 10px;border:1.5px solid var(--bd);border-radius:999px;background:var(--b3);color:var(--t0);flex:0 0 auto}' +
    /* ── v4.1.3 — dialogs ABOVE the station + mobile bottom sheets ── */
    '.dlg-ov.tk-ov{z-index:150}' +
    '@media(max-width:640px){.dlg-ov.tk-ov{align-items:flex-end;padding:8px}.dlg-ov.tk-ov .dlg-card{width:100%;max-height:92vh;max-height:92dvh;border-radius:18px 18px 14px 14px}}' +
    /* ── v4.1.3 — the view toggle (الأعمدة | الشبكة | القائمة) ── */
    '.tk-vtg{display:inline-flex;border:1.5px solid var(--bd);border-radius:11px;overflow:hidden;flex:0 0 auto}' +
    '.tk-vtg button{border:none;background:var(--b3);color:var(--t1);font:inherit;font-weight:900;font-size:.82rem;min-width:36px;height:36px;cursor:pointer;padding:0 9px;display:inline-flex;align-items:center;justify-content:center}' +
    '.tk-vtg button.on{background:var(--bl);color:#fff}' +
    '.tk-vtg button + button{border-inline-start:1px solid var(--bd)}' +
    /* ── v4.1.3 — compact filter bar + dropdown panel ── */
    '.tk-fbar-r1{display:flex;gap:7px;align-items:center}' +
    '.tk-fbar-r1 .tk-fsearch{flex:1;min-width:0}' +
    '.tk-flbtn{border:1.5px solid var(--bd);background:var(--b3);color:var(--t0);border-radius:11px;height:36px;padding:0 11px;font:inherit;font-weight:900;font-size:.8rem;cursor:pointer;flex:0 0 auto;display:inline-flex;align-items:center;gap:6px}' +
    '.tk-flbtn.on{background:var(--bl);border-color:var(--bl);color:#fff}' +
    '.tk-flbadge{background:#ef4444;color:#fff;border-radius:999px;font-size:.64rem;font-weight:900;min-width:17px;height:17px;display:inline-flex;align-items:center;justify-content:center;padding:0 4px}' +
    '.tk-flbtn.on .tk-flbadge{background:rgba(255,255,255,.3)}' +
    '.tk-flcatch{position:fixed;inset:0;z-index:28;display:none}' +
    '.tk-flcatch.open{display:block}' +
    '.tk-flpanel{position:absolute;inset-inline:10px;top:calc(100% - 2px);z-index:30;background:var(--b2);border:1.5px solid var(--bd);border-radius:15px;box-shadow:0 10px 34px rgba(0,0,0,.28);padding:12px;max-height:min(440px,62vh);overflow-y:auto;display:none}' +
    '.tk-flpanel.open{display:block}' +
    '.tk-flph{display:flex;align-items:center;gap:8px;font-weight:900;font-size:.85rem;color:var(--t0);margin-bottom:4px}' +
    '.tk-flph .tk-ibtn{margin-inline-start:auto;min-width:30px;height:30px}' +
    '.tk-flp-lbl{font-weight:900;font-size:.72rem;color:var(--t1);margin:10px 2px 5px}' +
    '.tk-fcnt{font-size:.72rem;font-weight:800;color:var(--t1);opacity:.85}' +
    '.tk-factive{display:flex;gap:5px;overflow-x:auto;padding-top:7px;scrollbar-width:none}' +
    '.tk-factive::-webkit-scrollbar{display:none}' +
    /* ── v4.1.3 — grid view ── */
    '.tk-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:8px;align-items:start}' +
    '@media(max-width:420px){.tk-grid{grid-template-columns:1fr}}' +
    '.tk-grid .tk-card{margin-bottom:0}' +
    /* ── v4.1.3 — list view ── */
    '.tk-lrow{display:flex;align-items:center;gap:9px;background:var(--b2);border:1px solid var(--bd);border-inline-start:4px solid transparent;border-radius:12px;padding:8px 10px;margin-bottom:6px;cursor:pointer}' +
    '.tk-lrow.is-done{opacity:.72}' +
    '.tk-lchk{width:30px;height:30px;border-radius:50%;border:2px solid var(--bd);background:var(--b3);color:var(--t1);font:inherit;font-weight:900;font-size:.85rem;cursor:pointer;flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;padding:0}' +
    '.tk-lchk.ok{background:#e7f7ee;border-color:#b7e2c8;color:#16834b}' +
    '.tk-lmain{flex:1;min-width:0}' +
    '.tk-lt{font-weight:800;font-size:.88rem;color:var(--t0);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.tk-lb{display:flex;gap:4px;flex-wrap:wrap;margin-top:3px}' +
    '.tk-lb .tk-chip{font-size:.62rem;padding:1px 7px}' +
    '.tk-ln{font-size:.72rem;color:var(--t1);font-weight:800;white-space:nowrap;flex:0 0 auto;max-width:31vw;overflow:hidden;text-overflow:ellipsis}' +
    '.tk-larr{color:var(--t1);flex:0 0 auto;font-weight:900}' +
    /* ── v4.1.3 — the multi-assign picker ── */
    '.tk-pick{margin-bottom:9px}' +
    '.tk-pick-h{font-weight:900;font-size:.74rem;color:var(--t1);margin:2px 2px 5px;display:flex;align-items:center;gap:6px}' +
    '.tk-prow{display:flex;gap:5px;overflow-x:auto;padding:2px;scrollbar-width:none}' +
    '.tk-prow::-webkit-scrollbar{display:none}' +
    '.tk-prow .tk-fchip{font-size:.72rem;padding:5px 11px}' +
    '.tk-prev{background:var(--acc-soft);color:var(--bl);border-radius:11px;padding:8px 12px;font-weight:900;font-size:.8rem;margin:2px 0 4px}' +
    '.tk-prev.err{background:#fee2e2;color:#991b1b}' +
    /* ── progress bars & ring ── */
    '.tk-prog{background:var(--b3);border-radius:14px;padding:10px 12px;margin-bottom:10px}' +
    '.tk-prog-t{display:flex;justify-content:space-between;font-weight:800;font-size:.82rem;color:var(--t1);margin-bottom:6px}' +
    '.tk-bar{height:10px;border-radius:999px;background:var(--bd);overflow:hidden;display:block}' +
    '.tk-bar-i{height:100%;border-radius:999px;background:linear-gradient(90deg,#22c55e,#16a34a);transition:width .3s;display:block}' +
    '.tk-bar-i.low{background:linear-gradient(90deg,#f87171,#dc2626)}' +
    '.tk-ring-wrap{display:flex;gap:14px;align-items:center;background:var(--b2);border:1px solid var(--bd);border-radius:16px;padding:12px 14px;margin-bottom:10px}' +
    '.tk-ring-t{flex:1;min-width:0}' +
    '.tk-ring-t b{font-size:1.6rem;color:var(--t0)}' +
    '.tk-ring-t small{display:block;color:var(--t1);font-weight:700;font-size:.76rem;margin-top:2px}' +
    /* ── stat tiles ── */
    '.tk-stats{display:grid;grid-template-columns:repeat(4,1fr);gap:7px;margin-bottom:12px}' +
    '@media(max-width:560px){.tk-stats{grid-template-columns:repeat(2,1fr)}}' +
    '.tk-stat{background:var(--b2);border:1px solid var(--bd);border-radius:14px;padding:10px 8px;text-align:center}' +
    '.tk-stat b{display:block;font-size:1.25rem;color:var(--t0)}' +
    '.tk-stat span{font-size:.68rem;font-weight:800;color:var(--t1)}' +
    '.tk-stat.c-todo b{color:#f59e0b}.tk-stat.c-doing b{color:#3b82f6}.tk-stat.c-done b{color:#22c55e}.tk-stat.c-wk b{color:#8b5cf6}' +
    /* ── section headers ── */
    '.tk-sh{font-weight:900;font-size:.9rem;color:var(--t0);margin:14px 2px 8px;display:flex;align-items:center;gap:7px}' +
    '.tk-sh .tk-cnt{background:var(--acc-soft);color:var(--bl)}' +
    /* ── the board: horizontally scrolling Trello columns ── */
    '.tk-cols{display:flex;gap:10px;overflow-x:auto;padding:2px 2px 12px;scroll-snap-type:x proximity;scrollbar-width:thin}' +
    '.tk-col{flex:0 0 min(330px,84vw);background:var(--b3);border-radius:14px;padding:9px;min-height:120px;scroll-snap-align:start}' +
    '@media(min-width:980px){.tk-cols{display:grid;grid-template-columns:repeat(3,1fr)}.tk-col{flex:auto}}' +
    '.tk-col-h{font-weight:900;font-size:.8rem;color:var(--t1);margin:2px 2px 8px;display:flex;justify-content:space-between;align-items:center}' +
    '.tk-cnt{background:var(--b2);border-radius:999px;padding:1px 9px;font-size:.72rem;font-weight:900}' +
    /* ── cards ── */
    '.tk-card{background:var(--b2);border:1px solid var(--bd);border-radius:12px;padding:10px 11px;margin-bottom:8px;cursor:pointer;position:relative}' +
    '.tk-card.is-done{opacity:.72}' +
    '.tk-t{font-weight:800;font-size:.92rem;color:var(--t0);line-height:1.5}' +
    '.tk-d{font-size:.78rem;color:var(--t1);margin-top:3px;line-height:1.6;white-space:pre-line}' +
    '.tk-chips{display:flex;gap:5px;flex-wrap:wrap;margin-top:6px}' +
    '.tk-chip{font-size:.68rem;font-weight:800;border-radius:999px;padding:2px 8px;background:var(--b3);color:var(--t1);border:1px solid var(--bd)}' +
    '.tk-chip.p-high{background:#fef3c7;color:#92400e;border-color:#fde68a}' +
    '.tk-chip.p-urgent{background:#fee2e2;color:#991b1b;border-color:#fecaca}' +
    '.tk-chip.wk{background:#e0f2fe;color:#075985;border-color:#bae6fd}' +
    '.tk-chip.aud{background:#ede9fe;color:#5b21b6;border-color:#ddd6fe}' +
    '.tk-chip.dot{display:inline-flex;align-items:center;gap:5px}' +
    '.tk-dot{width:9px;height:9px;border-radius:50%;display:inline-block;flex:0 0 auto}' +
    '.tk-meta{font-size:.68rem;color:var(--t1);opacity:.8;margin-top:6px}' +
    '.tk-acts{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}' +
    '.tk-b{border:1.5px solid var(--bd);background:var(--b3);color:var(--t0);border-radius:10px;padding:6px 11px;font:inherit;font-weight:800;font-size:.76rem;cursor:pointer}' +
    '.tk-b.pri{background:var(--acc-soft);border-color:var(--bl);color:var(--bl)}' +
    '.tk-b.ok{background:#e7f7ee;border-color:#b7e2c8;color:#16834b}' +
    '.tk-b.dng{background:#fff1ed;border-color:#fecaca;color:#c2410c}' +
    '.tk-b:disabled{opacity:.5;cursor:default}' +
    /* ── week rows / notes / staff ── */
    '.tk-week-row{display:flex;align-items:center;gap:10px;background:var(--b2);border:1px solid var(--bd);border-radius:12px;padding:8px 10px;margin-bottom:7px}' +
    '.tk-week-n{font-weight:800;font-size:.82rem;color:var(--t0);flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.tk-week-bar{flex:0 0 92px}' +
    '.tk-week-c{flex:0 0 58px;text-align:center;font-weight:800;font-size:.74rem;color:var(--t1)}' +
    '.tk-note{background:var(--b2);border:1px solid var(--bd);border-radius:12px;padding:9px 11px;margin-bottom:8px}' +
    '.tk-note.rule{border-inline-start:4px solid #7c3aed}' +
    '.tk-empty{text-align:center;color:var(--t1);font-size:.85rem;font-weight:700;padding:22px 8px}' +
    '.tk-fab{position:sticky;bottom:8px;display:flex;gap:8px;margin-top:10px;z-index:5}' +
    '.tk-fab .tk-b{flex:1;min-height:46px;font-size:.92rem;border-radius:13px}' +
    '.tk-role{font-size:.7rem;font-weight:900;border-radius:999px;padding:3px 10px;background:var(--acc-soft);color:var(--bl);white-space:nowrap}' +
    /* ── supervision chain (v4.1.2) ── */
    '.tk-chain{border:1px solid var(--bd);border-radius:16px;overflow:hidden;margin-bottom:10px}' +
    '.tk-chain-l{padding:10px 12px;background:var(--b2);border-bottom:1px solid var(--bd)}' +
    '.tk-chain-l:last-child{border-bottom:none}' +
    '.tk-chain-lh{display:flex;align-items:center;gap:8px;font-weight:900;font-size:.82rem;color:var(--t0);margin-bottom:6px}' +
    '.tk-chain-lh .tk-rl{margin-inline-start:auto}' +
    '.tk-rl{font-size:.66rem;font-weight:900;border-radius:999px;padding:2px 9px}' +
    '.tk-rl.admin{background:#fee2e2;color:#991b1b}.tk-rl.gsup{background:#e0f2fe;color:#075985}.tk-rl.ssup{background:#ede9fe;color:#5b21b6}.tk-rl.teacher{background:var(--b3);color:var(--t1)}' +
    '.tk-sup{border:1px solid var(--bd);border-radius:12px;padding:8px 10px;margin-bottom:7px;background:var(--b3)}' +
    '.tk-sup-h{display:flex;align-items:center;gap:7px;font-weight:800;font-size:.8rem;color:var(--t0)}' +
    '.tk-sup-s{display:flex;gap:4px;flex-wrap:wrap;margin-top:5px}' +
    /* ── guide (v4.1.2) ── */
    '.tk-gstep{background:var(--b2);border:1px solid var(--bd);border-radius:13px;margin-bottom:8px;overflow:hidden}' +
    '.tk-gstep-h{display:flex;align-items:center;gap:9px;padding:11px 13px;cursor:pointer;font-weight:800;font-size:.86rem;color:var(--t0)}' +
    '.tk-gstep-n{width:26px;height:26px;border-radius:50%;background:var(--acc-soft);color:var(--bl);display:inline-flex;align-items:center;justify-content:center;font-size:.78rem;font-weight:900;flex:0 0 auto}' +
    '.tk-gstep-a{margin-inline-start:auto;color:var(--t1);font-weight:900;transition:transform .2s}' +
    '.tk-gstep.open .tk-gstep-a{transform:rotate(180deg)}' +
    '.tk-gstep-b{display:none;padding:0 13px 13px}' +
    '.tk-gstep.open .tk-gstep-b{display:block}' +
    '.tk-gstep-b img{width:100%;border-radius:11px;border:1px solid var(--bd);display:block}' +
    /* ── color swatches in the editor ── */
    '.tk-sw{display:flex;gap:7px;flex-wrap:wrap}' +
    '.tk-sw button{width:34px;height:34px;border-radius:50%;border:2.5px solid transparent;cursor:pointer;font-size:.7rem;font-weight:900;color:#fff;display:inline-flex;align-items:center;justify-content:center}' +
    '.tk-sw button.on{border-color:var(--t0);box-shadow:0 0 0 3px var(--acc-soft)}' +
    '.tk-sw button.c-auto{background:conic-gradient(#ef4444,#f59e0b,#22c55e,#3b82f6,#8b5cf6,#ec4899,#ef4444);color:transparent}' +
    /* ── forms & detail sheet ── */
    '.tk-form{display:flex;flex-direction:column;gap:9px}' +
    '.tk-form label{font-weight:800;font-size:.8rem;color:var(--t1);display:flex;flex-direction:column;gap:5px}' +
    '.tk-form input,.tk-form select,.tk-form textarea{font:inherit;padding:10px;border:1.5px solid var(--bd);border-radius:11px;background:var(--b2);color:var(--t0)}' +
    '.tk-form textarea{min-height:74px;resize:vertical}' +
    '.tk-detail .dlg-card{max-height:86vh;overflow-y:auto}';
  document.head.appendChild(st);
}

/* ── entry: home button → FULL-SCREEN station (asks the teacher code once) ── */
function tasksOpen() {
  if (!notifTeacherId() && !notifCurrentName()) { teacherCodeDialog(() => tasksModal()); return; }
  tasksModal();
}
/* v4.1.2 — the station itself: a full screen, NOT a modal */
function tasksModal() {
  if ($('tkFs')) return;
  tasksStyleOnce();
  tasksView = 'board';
  tasksFLGet();
  const cached = tasksCacheGet();
  if (cached && !tasksLive) tasksLive = cached;
  const fs = document.createElement('div');
  fs.id = 'tkFs'; fs.className = 'tk-fs'; fs.setAttribute('role', 'dialog');
  fs.innerHTML =
    '<div class="tk-fs-hd">' +
      '<button id="tkBack" class="tk-ibtn" type="button" title="' + escapeHtml(tl('back')) + '">→</button>' +
      '<div class="tk-fs-t"><b>' + escapeHtml(tl('hd')) + '</b><span class="tk-role" id="tkRole"></span></div>' +
      '<button id="tkGuideBtn" class="tk-ibtn" type="button" title="' + escapeHtml(tl('tabGuide')) + '">؟</button>' +
      '<button id="tkRefresh" class="tk-ibtn" type="button" title="' + escapeHtml(tl('refresh')) + '">⟳</button>' +
    '</div>' +
    '<div id="tkNote" class="set-note" style="display:none;color:var(--or);font-weight:800;margin:8px 14px 0"></div>' +
    '<div class="tk-rail" id="tkTabs"></div>' +
    '<div id="tkFbar"></div>' +
    '<div id="tkBody" class="tk-fs-body"><div class="tk-empty">' + escapeHtml(tl('loading')) + '</div></div>';
  document.body.appendChild(fs);
  document.body.style.overflow = 'hidden';
  const close = () => {
    try { $('tkFs').remove(); } catch (e) {}
    document.body.style.overflow = '';
    tasksFLPanel = false;
    try { document.removeEventListener('keydown', tkEsc); } catch (e) {}
  };
  const tkEsc = (e) => { if (e.key === 'Escape') close(); };
  $('tkBack').addEventListener('click', close);
  document.addEventListener('keydown', tkEsc);
  $('tkGuideBtn').addEventListener('click', () => { tasksView = 'guide'; tasksRender(); });
  $('tkRefresh').addEventListener('click', () => { tasksLoad(true); });
  tasksRender();
  tasksLoad(false);
}
function tasksNote(msg) {
  const el = $('tkNote');
  if (!el) return;
  if (msg) { el.textContent = msg; el.style.display = 'block'; }
  else el.style.display = 'none';
}
async function tasksLoad(force) {
  const id = notifTeacherId();
  if (!id) { tasksNote(tl('needCode')); tasksRender(); return; }
  if (force) tasksNote(tl('loading'));
  try {
    const r = await notifyGet('action=taskboard&id=' + encodeURIComponent(id));
    tasksNote('');
    if (r && r.ok) {
      try { ttBevCheck(r.bev, 'tasks'); } catch (eB) {}
      tasksCacheSet(r);
      tasksRender();
      return;
    }
    const err = String((r && r.error) || '');
    tasksNote(err.indexOf('Unknown action') !== -1 ? tl('backendOld') : (err || tl('errLoad')));
  } catch (e) {
    tasksNote(tl('errLoad'));
  }
}
/* POST helper: teacher code rides along; toasts the result; reloads */
async function tasksPost(body, okMsg) {
  const btns = document.querySelectorAll('#tkFs .tk-b');
  btns.forEach((b) => { b.disabled = true; });
  try {
    const r = await notifyPost(Object.assign({ code: notifTeacherId() }, body));
    if (r && (r.ok || r.saved)) {
      if (okMsg) toast(okMsg, 'ok');
      await tasksLoad(true);
      return true;
    }
    toast(((r && r.error) || tl('savedErr')) + '', 'er');
    btns.forEach((b) => { b.disabled = false; });
    return false;
  } catch (e) {
    toast(tl('savedErr'), 'er');
    btns.forEach((b) => { b.disabled = false; });
    return false;
  }
}

/* ── filtering (v4.1.2): subject · stage · assignee · priority · weekly · mine ── */
function tasksVisible(list) { return list; }   /* compat alias — real filtering below */
function tasksFiltered(list) {
  const m = tasksMe();
  let out = (list || []).slice();
  if (tasksFL.mine && m) out = out.filter((t) => t.assignee === m.id || t.createdBy === m.id);
  if (tasksFL.wk) out = out.filter((t) => t.repeat === 'weekly');
  if (tasksFL.subs.length) out = out.filter((t) => tasksFL.subs.indexOf(t.subject || '') >= 0);
  if (tasksFL.stages.length) out = out.filter((t) => tasksFL.stages.indexOf(t.stage || '') >= 0);
  if (tasksFL.who === '_none') out = out.filter((t) => !t.assignee);
  else if (tasksFL.who) out = out.filter((t) => t.assignee === tasksFL.who);
  if (tasksFL.prio) {
    out = out.filter((t) => (t.priority || 'normal') === tasksFL.prio);
  }
  const q = String(tasksFL.q || '').trim().toLowerCase();
  if (q) out = out.filter((t) => ((t.title || '') + ' ' + (t.details || '')).toLowerCase().indexOf(q) >= 0);
  return out;
}

/* ── rendering: the shell (header bits + rail + filter bar + dispatch) ── */
function tasksRender() {
  const m = tasksMe();
  const role = $('tkRole');
  if (role && m) role.textContent = tl('meLine', { n: m.name || '', r: tasksRoleLbl(m.role) });
  else if (role) role.textContent = '';
  /* tab rail */
  const tabs = $('tkTabs');
  if (tabs) {
    const list = [['board', '🎯 ' + tl('tabBoard')], ['week', '📅 ' + tl('tabWeek')]];
    if (tasksCanManage()) list.push(['dash', '📊 ' + tl('tabDash')]);
    list.push(['notes', '📌 ' + tl('tabNotes')]);
    if (tasksIsAdmin()) list.push(['staff', '👑 ' + tl('tabStaff')]);
    list.push(['guide', '🖼 ' + tl('tabGuide')]);
    tabs.innerHTML = '';
    list.forEach((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tk-tab' + (tasksView === p[0] ? ' on' : '');
      b.textContent = p[1];
      b.addEventListener('click', () => { tasksView = p[0]; tasksRender(); });
      tabs.appendChild(b);
    });
  }
  /* filter bar — board view only */
  const fbar = $('tkFbar');
  if (fbar) {
    if (tasksView === 'board' && tasksMe()) { fbar.style.display = 'block'; tasksRenderFilterBar(fbar); }
    else { fbar.style.display = 'none'; fbar.innerHTML = ''; }
  }
  const body = $('tkBody');
  if (!body) return;
  if (!tasksMe()) {
    body.innerHTML = '<div class="tk-empty">' + escapeHtml(tl('needCode')) + '</div>';
    return;
  }
  if (tasksView === 'board') tasksRenderBoard(body);
  else if (tasksView === 'week') tasksRenderWeek(body);
  else if (tasksView === 'dash') tasksRenderDash(body);
  else if (tasksView === 'notes') tasksRenderNotes(body);
  else if (tasksView === 'staff') tasksRenderStaff(body);
  else if (tasksView === 'guide') tasksRenderGuide(body);
}

/* ── the filter bar (v4.1.3 — COMPACT): one row = search + view toggle +
 * ⚙ filters button; the chips/selects live in a small dropdown panel;
 * active filters show as one removable ✕ chip row. The search input is
 * NEVER rebuilt while filtering — focus and the keyboard stay put. ── */
let tasksFLTimer = null;
function tasksFLCount() {
  let n = 0;
  if (String(tasksFL.q || '').trim()) n++;
  n += (tasksFL.subs || []).length + (tasksFL.stages || []).length;
  if (tasksFL.who) n++;
  if (tasksFL.prio) n++;
  if (tasksFL.wk) n++;
  if (tasksFL.mine) n++;
  return n;
}
/* one mutation funnel: save → rebuild the panel + active row + badge → re-render the board */
function tasksFLMut(fn) {
  fn();
  tasksFLSave();
  tasksBuildFlPanel();
  tasksSyncActiveRow();
  tasksUpdateCnt();
  const bd = $('tkFlBadge'); if (bd) bd.textContent = String(tasksFLCount());
  const b = $('tkBody');
  if (b && tasksView === 'board') tasksRenderBoard(b);
}
function tasksRenderFilterBar(host) {
  tasksVMGet();
  host.innerHTML = '';
  const r1 = document.createElement('div');
  r1.className = 'tk-fbar-r1';
  const search = document.createElement('input');
  search.type = 'search'; search.className = 'tk-fsearch';
  search.placeholder = '🔍 ' + tl('flSearchPh');
  search.value = tasksFL.q || '';
  search.addEventListener('input', () => {
    tasksFL.q = search.value; tasksFLSave();
    clearTimeout(tasksFLTimer);
    tasksFLTimer = setTimeout(() => {
      tasksRenderBoard($('tkBody')); tasksUpdateCnt(); tasksSyncActiveRow();
      const bd = $('tkFlBadge'); if (bd) bd.textContent = String(tasksFLCount());
    }, 220);
  });
  r1.appendChild(search);
  /* the view toggle: الأعمدة | الشبكة | القائمة */
  const vtg = document.createElement('div');
  vtg.className = 'tk-vtg'; vtg.id = 'tkVtg';
  [['board', '🗂', 'vBoard'], ['grid', '▦', 'vGrid'], ['list', '☰', 'vList']].forEach((vm) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = tasksVMode === vm[0] ? 'on' : '';
    b.textContent = vm[1];
    b.title = tl(vm[2]);
    b.setAttribute('aria-label', tl(vm[2]));
    b.addEventListener('click', () => {
      tasksVMSave(vm[0]);
      vtg.querySelectorAll('button').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      tasksRenderBoard($('tkBody'));
    });
    vtg.appendChild(b);
  });
  r1.appendChild(vtg);
  /* the ⚙ filters button with the active-count badge */
  const flBtn = document.createElement('button');
  flBtn.type = 'button'; flBtn.id = 'tkFlBtn'; flBtn.className = 'tk-flbtn' + (tasksFLPanel ? ' on' : '');
  flBtn.innerHTML = '⚙ ' + escapeHtml(tl('flBtn')) + '<span class="tk-flbadge" id="tkFlBadge">' + tasksFLCount() + '</span>';
  flBtn.addEventListener('click', () => {
    tasksFLPanel = !tasksFLPanel;
    tasksSyncFlPanel();
  });
  r1.appendChild(flBtn);
  host.appendChild(r1);
  /* the active-filters ✕ chip row (only when something is filtered) */
  const act = document.createElement('div');
  act.className = 'tk-factive'; act.id = 'tkFactive';
  host.appendChild(act);
  tasksSyncActiveRow();
  /* the dropdown panel */
  const panel = document.createElement('div');
  panel.className = 'tk-flpanel' + (tasksFLPanel ? ' open' : '');
  panel.id = 'tkFlPanel';
  host.appendChild(panel);
  const catcher = document.createElement('div');
  catcher.className = 'tk-flcatch' + (tasksFLPanel ? ' open' : '');
  catcher.id = 'tkFlCatch';
  catcher.addEventListener('click', () => { tasksFLPanel = false; tasksSyncFlPanel(); });
  host.appendChild(catcher);
  tasksBuildFlPanel();
}
function tasksSyncFlPanel() {
  const p = $('tkFlPanel');
  if (p) p.classList.toggle('open', tasksFLPanel);
  const c = $('tkFlCatch');
  if (c) c.classList.toggle('open', tasksFLPanel);
  const b = $('tkFlBtn');
  if (b) b.classList.toggle('on', tasksFLPanel);
}
/* the panel content — rebuilt on every filter change, the search box stays untouched */
function tasksBuildFlPanel() {
  const panel = $('tkFlPanel');
  if (!panel) return;
  const all = (tasksLive && tasksLive.tasks) || [];
  const subjects = (tasksLive && tasksLive.subjects) || [];
  const stages = (tasksLive && tasksLive.stages) || [];
  const staff = (tasksLive && tasksLive.staff) || [];
  panel.innerHTML =
    '<div class="tk-flph">⚙ ' + escapeHtml(tl('flBtn')) +
      '<span class="tk-fcnt" id="tkFcnt">' + escapeHtml(tl('flShown', { a: String(tasksFiltered(all).length), b: String(all.length) })) + '</span>' +
      '<button type="button" class="tk-ibtn" id="tkFlX" title="' + escapeHtml(tl('close')) + '">✕</button></div>';
  const chip = (lbl, on, fn, cls) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'tk-fchip' + (on ? ' on' : '') + (cls ? ' ' + cls : '');
    b.textContent = lbl;
    b.addEventListener('click', fn);
    return b;
  };
  if (subjects.length) {
    const lb = document.createElement('div'); lb.className = 'tk-flp-lbl'; lb.textContent = '# ' + tl('fSubject');
    panel.appendChild(lb);
    const r1 = document.createElement('div'); r1.className = 'tk-frow';
    subjects.forEach((s) => {
      r1.appendChild(chip('# ' + s, tasksFL.subs.indexOf(s) >= 0, () => tasksFLMut(() => {
        const i = tasksFL.subs.indexOf(s);
        if (i >= 0) tasksFL.subs.splice(i, 1); else tasksFL.subs.push(s);
      })));
    });
    panel.appendChild(r1);
  }
  if (stages.length) {
    const lb2 = document.createElement('div'); lb2.className = 'tk-flp-lbl'; lb2.textContent = '🏫 ' + tl('fStage');
    panel.appendChild(lb2);
    const r2 = document.createElement('div'); r2.className = 'tk-frow';
    stages.forEach((s) => {
      r2.appendChild(chip(s, tasksFL.stages.indexOf(s) >= 0, () => tasksFLMut(() => {
        const i = tasksFL.stages.indexOf(s);
        if (i >= 0) tasksFL.stages.splice(i, 1); else tasksFL.stages.push(s);
      })));
    });
    panel.appendChild(r2);
  }
  const r3 = document.createElement('div'); r3.className = 'tk-frow';
  const who = document.createElement('select'); who.className = 'tk-fsel';
  who.innerHTML = '<option value="">' + escapeHtml(tl('flAnyone')) + '</option>' +
    '<option value="_none"' + (tasksFL.who === '_none' ? ' selected' : '') + '>' + escapeHtml(tl('flNoOne')) + '</option>' +
    staff.map((s) => '<option value="' + escapeHtml(s.id) + '"' + (tasksFL.who === s.id ? ' selected' : '') + '>' + escapeHtml(s.name || s.id) + '</option>').join('');
  who.addEventListener('change', () => tasksFLMut(() => { tasksFL.who = who.value; }));
  r3.appendChild(who);
  const prio = document.createElement('select'); prio.className = 'tk-fsel';
  prio.innerHTML = '<option value="">' + escapeHtml(tl('fPrio')) + ': ' + escapeHtml(tl('allTasks')) + '</option>' +
    ['normal', 'high', 'urgent'].map((p) => '<option value="' + p + '"' + (tasksFL.prio === p ? ' selected' : '') + '>' + escapeHtml(tasksPrioLbl(p)) + '</option>').join('');
  prio.addEventListener('change', () => tasksFLMut(() => { tasksFL.prio = prio.value; }));
  r3.appendChild(prio);
  panel.appendChild(r3);
  const r4 = document.createElement('div'); r4.className = 'tk-frow';
  r4.appendChild(chip('🔁 ' + tl('flWeekly'), tasksFL.wk, () => tasksFLMut(() => { tasksFL.wk = !tasksFL.wk; })));
  r4.appendChild(chip('👤 ' + (tasksFL.mine ? tl('mineOnly') : tl('allTasks')), tasksFL.mine, () => tasksFLMut(() => { tasksFL.mine = !tasksFL.mine; })));
  if (tasksFLCount()) {
    r4.appendChild(chip('✕ ' + tl('flReset'), false, () => tasksFLMut(() => tasksFLReset()), 'warn'));
  }
  panel.appendChild(r4);
  const x = $('tkFlX');
  if (x) x.addEventListener('click', () => { tasksFLPanel = false; tasksSyncFlPanel(); });
}
/* the removable ✕ chip row under the search — one chip per active filter */
function tasksSyncActiveRow() {
  const act = $('tkFactive');
  if (!act) return;
  act.innerHTML = '';
  if (!tasksFLCount()) return;
  const mk = (lbl, fn) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'tk-fchip on';
    b.textContent = lbl;
    b.addEventListener('click', fn);
    act.appendChild(b);
  };
  if (String(tasksFL.q || '').trim()) mk('✕ 🔍 ' + tasksFL.q.trim(), () => tasksFLMut(() => { tasksFL.q = ''; }));
  (tasksFL.subs || []).forEach((s) => mk('✕ # ' + s, () => tasksFLMut(() => { tasksFL.subs.splice(tasksFL.subs.indexOf(s), 1); })));
  (tasksFL.stages || []).forEach((s) => mk('✕ 🏫 ' + s, () => tasksFLMut(() => { tasksFL.stages.splice(tasksFL.stages.indexOf(s), 1); })));
  if (tasksFL.who) {
    const nm = tasksFL.who === '_none' ? tl('flNoOne') : (((tasksLive && tasksLive.staff) || []).find((s) => s.id === tasksFL.who) || {}).name || tasksFL.who;
    mk('✕ 👤 ' + nm, () => tasksFLMut(() => { tasksFL.who = ''; }));
  }
  if (tasksFL.prio) mk('✕ ⚡ ' + tasksPrioLbl(tasksFL.prio), () => tasksFLMut(() => { tasksFL.prio = ''; }));
  if (tasksFL.wk) mk('✕ 🔁', () => tasksFLMut(() => { tasksFL.wk = false; }));
  if (tasksFL.mine) mk('✕ 👤 ' + tl('mineOnly'), () => tasksFLMut(() => { tasksFL.mine = false; }));
  mk('✕ ' + tl('flReset'), () => tasksFLMut(() => tasksFLReset()));
}
function tasksUpdateCnt() {
  const el = $('tkFcnt');
  if (!el) return;
  const all = (tasksLive && tasksLive.tasks) || [];
  el.textContent = tl('flShown', { a: String(tasksFiltered(all).length), b: String(all.length) });
}

/* ── card pieces ── */
function tasksChips(t) {
  const c = tasksColorHex(t);
  const chips = [];
  if (t.repeat === 'weekly') chips.push('<span class="tk-chip wk">🔁 ' + escapeHtml(tl('repeatWeekly')) + '</span>');
  if (t.priority && t.priority !== 'normal') chips.push('<span class="tk-chip p-' + escapeHtml(t.priority) + '">' + escapeHtml(tasksPrioLbl(t.priority)) + '</span>');
  if (t.stage) chips.push('<span class="tk-chip">' + escapeHtml(t.stage) + '</span>');
  if (t.subject) chips.push('<span class="tk-chip dot"><span class="tk-dot" style="background:' + c + '"></span>' + escapeHtml(t.subject) + '</span>');
  if (t.due) chips.push('<span class="tk-chip">⏰ ' + escapeHtml(tl('dueOn', { d: t.due })) + '</span>');
  return chips.join('');
}
function tasksMeta(t) {
  const names = {};
  ((tasksLive && tasksLive.staff) || []).forEach((s) => { names[s.id] = s.name; });
  const asg = t.assignee ? (names[t.assignee] || t.assignee) : '';
  return tl(asg ? 'to' : 'by', { n: asg || (t.createdByName || '') }) +
    ' · ' + String(t.createdAt || '').slice(0, 10);
}
/* v4.1.3 — the short who-line for list rows (no date) */
function tasksWhoShort(t) {
  const names = {};
  ((tasksLive && tasksLive.staff) || []).forEach((s) => { names[s.id] = s.name; });
  const asg = t.assignee ? (names[t.assignee] || t.assignee) : (t.createdByName || '');
  return asg || tl('unassigned');
}
/* v4.1.3 — THE MULTI-ASSIGN RESOLVER. picks = { staff:[], stage:[], cls:[], subj:[] }.
 * Returns targets [[assignee, stage, subject], …]:
 *   • every picked TEACHER gets a card (× picked stages × picked subjects);
 *   • picked CLASSES resolve their teachers from the payload's teach triples
 *     (class → subject → teacher, straight from the Timetable sheet);
 *   • picked STAGES expand to their classes (stage = class prefix);
 *   • picked SUBJECTS filter the triples (or multiply the picked teachers);
 *   • everything dedupes; empty picks = [] → the caller sends one
 *     general unassigned card, exactly like the old single form. */
function tasksExpand_(picks) {
  const teach = (tasksLive && tasksLive.teach) || [];
  const ppl = (picks && picks.staff) || [];
  const stages = (picks && picks.stage) || [];
  const clss = (picks && picks.cls) || [];
  const subs = (picks && picks.subj) || [];
  const stCtx = stages.length ? stages.slice() : [''];
  const suCtx = subs.length ? subs.slice() : [''];
  const pairs = {};
  const add = (id, st, su) => { const k = id + '|' + st + '|' + su; if (!pairs[k]) pairs[k] = [id, st, su]; };
  ppl.forEach((p) => stCtx.forEach((s) => suCtx.forEach((u) => add(p, s, u))));
  if (teach.length && (clss.length || stages.length || subs.length)) {
    const stSet = {}; stages.forEach((s) => { stSet[String(s).toLowerCase()] = true; });
    const clSet = {}; clss.forEach((c) => { clSet[String(c).toLowerCase()] = true; });
    const suSet = {}; subs.forEach((s) => { suSet[String(s).toLowerCase()] = true; });
    teach.forEach((tr) => {
      const cid = String(tr[0] || ''), su = String(tr[1] || ''), tid = String(tr[2] || '');
      if (!tid) return;
      const stg = cid.split('-')[0];
      if (clss.length && !clSet[cid.toLowerCase()]) return;
      if (stages.length && !stSet[stg.toLowerCase()]) return;
      if (subs.length && !suSet[su.toLowerCase()]) return;
      add(tid, stg, su);
    });
  }
  const out = Object.keys(pairs).map((k) => pairs[k]);
  if (!out.length && (stages.length || clss.length || subs.length)) {
    /* no timetable triples matched (old payload or an empty pick combo) —
       still honor the picked context on one general card */
    out.push(['', stages[0] || '', subs[0] || '']);
  }
  return out.slice(0, 60);
}
function tasksCardEl(t) {
  const m = tasksMe();
  const canM = tasksCanManage();
  const own = !!(m && (t.assignee === m.id || t.createdBy === m.id));
  const el = document.createElement('div');
  el.className = 'tk-card' + (tasksWeekDone(t) && t.repeat !== 'weekly' ? ' is-done' : '');
  const c = tasksColorHex(t);
  el.style.borderInlineStart = '4px solid ' + c;
  el.style.background = 'linear-gradient(135deg,' + c + '14,var(--b2) 55%)';
  let acts = '';
  if (t.repeat === 'weekly') {
    const done = (t.doneWeeks || []).indexOf(tasksWeekKey()) >= 0;
    acts += '<button class="tk-b ' + (done ? '' : 'ok') + '" data-act="week" data-id="' + escapeHtml(t.id) + '">' +
      (done ? '↺ ' + escapeHtml(tl('weekUndo')) : '✓ ' + escapeHtml(tl('weekDone'))) + '</button>';
    const nW = (t.doneWeeks || []).length;
    if (nW) acts += '<span class="tk-chip wk">🔥 ' + escapeHtml(tl('streak', { n: String(nW) })) + '</span>';
  } else {
    if (t.status === 'todo' && (canM || own)) acts += '<button class="tk-b pri" data-act="move" data-id="' + escapeHtml(t.id) + '" data-st="doing">' + escapeHtml(tl('start')) + ' ←</button>';
    if (t.status === 'doing' && (canM || own)) {
      acts += '<button class="tk-b ok" data-act="move" data-id="' + escapeHtml(t.id) + '" data-st="done">✓ ' + escapeHtml(tl('finish')) + '</button>';
      acts += '<button class="tk-b" data-act="move" data-id="' + escapeHtml(t.id) + '" data-st="todo">' + escapeHtml(tl('back2')) + '</button>';
    }
    if (t.status === 'done' && (canM || own)) acts += '<button class="tk-b" data-act="move" data-id="' + escapeHtml(t.id) + '" data-st="doing">' + escapeHtml(tl('back2')) + '</button>';
  }
  if (canM) {
    acts += '<button class="tk-b" data-act="edit" data-id="' + escapeHtml(t.id) + '">✎</button>';
    acts += '<button class="tk-b dng" data-act="del" data-id="' + escapeHtml(t.id) + '">🗑</button>';
  }
  el.innerHTML =
    '<div class="tk-t">' + (tasksWeekDone(t) && t.repeat !== 'weekly' ? '✅ ' : '') + escapeHtml(t.title) + '</div>' +
    (t.details ? '<div class="tk-d">' + escapeHtml(t.details) + '</div>' : '') +
    '<div class="tk-chips">' + tasksChips(t) + '</div>' +
    '<div class="tk-meta">' + escapeHtml(tasksMeta(t)) + '</div>' +
    (acts ? '<div class="tk-acts">' + acts + '</div>' : '');
  el.querySelectorAll('.tk-b[data-act]').forEach((b) => {
    b.addEventListener('click', (eA) => {
      eA.stopPropagation();
      const act = b.getAttribute('data-act');
      const id = b.getAttribute('data-id');
      const task = ((tasksLive && tasksLive.tasks) || []).find((x) => x.id === id);
      if (!task) return;
      if (act === 'move') tasksMove(task, b.getAttribute('data-st'));
      else if (act === 'week') tasksWeekToggle(task);
      else if (act === 'edit') tasksForm(task);
      else if (act === 'del') tasksDelTask(task);
    });
  });
  el.addEventListener('click', () => tasksDetail(t));
  return el;
}

/* ── the BOARD — v4.1.3: three view modes (الأعمدة | الشبكة | القائمة) ── */
function tasksRenderBoard(body) {
  if (tasksVMode === 'list') tasksRenderBoardList(body);
  else if (tasksVMode === 'grid') tasksRenderBoardGrid(body);
  else tasksRenderBoardCols(body);
}
/* the sticky add button shared by all three modes */
function tasksBoardFab_(wrap, canM) {
  if (!canM) return;
  const fab = document.createElement('div');
  fab.className = 'tk-fab';
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'tk-b pri';
  add.textContent = '＋ ' + tl('addTask');
  add.addEventListener('click', () => tasksForm(null));
  fab.appendChild(add);
  wrap.appendChild(fab);
}
/* one grouped section header (weekly / waiting / in progress / done) */
function tasksSection_(wrap, icon, lbl, n) {
  const sh = document.createElement('div');
  sh.className = 'tk-sh';
  sh.innerHTML = icon + ' ' + escapeHtml(lbl) + ' <span class="tk-cnt">' + n + '</span>';
  wrap.appendChild(sh);
}
/* ── mode 1: the original Trello columns ── */
function tasksRenderBoardCols(body) {
  const canM = tasksCanManage();
  const list = tasksFiltered((tasksLive && tasksLive.tasks) || []);
  const wrap = document.createElement('div');
  /* weekly strip */
  const wk = list.filter((t) => t.repeat === 'weekly');
  if (wk.length) {
    tasksSection_(wrap, '🔁', tl('weeklyHd'), wk.length);
    wk.forEach((t) => wrap.appendChild(tasksCardEl(t)));
  }
  /* the 3 Trello columns — horizontal scroll on phones, grid on desktop */
  const cols = document.createElement('div');
  cols.className = 'tk-cols';
  [['todo', 'colTodo'], ['doing', 'colDoing'], ['done', 'colDone']].forEach((cd) => {
    const col = document.createElement('div');
    col.className = 'tk-col';
    const items = list.filter((t) => t.repeat !== 'weekly' && t.status === cd[0]);
    col.innerHTML = '<div class="tk-col-h"><span>' + escapeHtml(tl(cd[1])) + '</span><span class="tk-cnt">' + items.length + '</span></div>';
    if (!items.length) {
      const em = document.createElement('div');
      em.className = 'tk-empty';
      em.style.padding = '12px 4px';
      em.textContent = tl('boardEmpty');
      col.appendChild(em);
    } else {
      items.forEach((t) => col.appendChild(tasksCardEl(t)));
    }
    cols.appendChild(col);
  });
  wrap.appendChild(cols);
  tasksBoardFab_(wrap, canM);
  body.innerHTML = '';
  body.appendChild(wrap);
  body.scrollTop = 0;
}
/* ── mode 2: GRID — vertical sections of responsive cards (perfect on
 *    phones: nothing hides behind a horizontal scroll) ── */
function tasksRenderBoardGrid(body) {
  const canM = tasksCanManage();
  const list = tasksFiltered((tasksLive && tasksLive.tasks) || []);
  const wrap = document.createElement('div');
  const wk = list.filter((t) => t.repeat === 'weekly');
  if (wk.length) {
    tasksSection_(wrap, '🔁', tl('weeklyHd'), wk.length);
    const g = document.createElement('div');
    g.className = 'tk-grid';
    wk.forEach((t) => g.appendChild(tasksCardEl(t)));
    wrap.appendChild(g);
  }
  [['todo', 'colTodo'], ['doing', 'colDoing'], ['done', 'colDone']].forEach((cd) => {
    const items = list.filter((t) => t.repeat !== 'weekly' && t.status === cd[0]);
    tasksSection_(wrap, cd[0] === 'done' ? '✅' : (cd[0] === 'doing' ? '🛠' : '📥'), tl(cd[1]), items.length);
    const g = document.createElement('div');
    g.className = 'tk-grid';
    if (!items.length) {
      const em = document.createElement('div');
      em.className = 'tk-empty';
      em.style.padding = '12px 4px';
      em.textContent = tl('boardEmpty');
      g.appendChild(em);
    } else {
      items.forEach((t) => g.appendChild(tasksCardEl(t)));
    }
    wrap.appendChild(g);
  });
  tasksBoardFab_(wrap, canM);
  body.innerHTML = '';
  body.appendChild(wrap);
  body.scrollTop = 0;
}
/* ── mode 3: LIST — compact rows, one glance = the whole week ── */
function tasksListEl(t) {
  const m = tasksMe();
  const canM = tasksCanManage();
  const own = !!(m && (t.assignee === m.id || t.createdBy === m.id));
  const done = tasksWeekDone(t);
  const c = tasksColorHex(t);
  const el = document.createElement('div');
  el.className = 'tk-lrow' + (done && t.repeat !== 'weekly' ? ' is-done' : '');
  el.style.borderInlineStartColor = c;
  /* the quick done-circle: weekly → this week's toggle · others → finish/back */
  let chk = '<span class="tk-lchk" aria-hidden="true"></span>';
  if (t.repeat === 'weekly') {
    chk = '<button type="button" class="tk-lchk' + (done ? ' ok' : '') + '" data-lact="week">' + (done ? '✓' : '') + '</button>';
  } else if (canM || own) {
    const st = t.status === 'done' ? 'doing' : 'done';
    chk = '<button type="button" class="tk-lchk' + (t.status === 'done' ? ' ok' : '') + '" data-lact="move" data-st="' + st + '">' + (t.status === 'done' ? '↺' : '') + '</button>';
  }
  el.innerHTML = chk +
    '<div class="tk-lmain"><div class="tk-lt">' + (done && t.repeat !== 'weekly' ? '✅ ' : '') + escapeHtml(t.title) + '</div>' +
    '<div class="tk-lb">' + tasksChips(t) + '</div></div>' +
    '<span class="tk-ln">' + escapeHtml(tasksWhoShort(t)) + '</span>' +
    '<span class="tk-larr">›</span>';
  el.querySelectorAll('[data-lact]').forEach((b) => {
    b.addEventListener('click', (eA) => {
      eA.stopPropagation();
      if (b.getAttribute('data-lact') === 'week') tasksWeekToggle(t);
      else tasksMove(t, b.getAttribute('data-st'));
    });
  });
  el.addEventListener('click', () => tasksDetail(t));
  return el;
}
function tasksRenderBoardList(body) {
  const canM = tasksCanManage();
  const list = tasksFiltered((tasksLive && tasksLive.tasks) || []);
  const wrap = document.createElement('div');
  const wk = list.filter((t) => t.repeat === 'weekly');
  if (wk.length) {
    tasksSection_(wrap, '🔁', tl('weeklyHd'), wk.length);
    wk.forEach((t) => wrap.appendChild(tasksListEl(t)));
  }
  [['todo', 'colTodo'], ['doing', 'colDoing'], ['done', 'colDone']].forEach((cd) => {
    const items = list.filter((t) => t.repeat !== 'weekly' && t.status === cd[0]);
    tasksSection_(wrap, cd[0] === 'done' ? '✅' : (cd[0] === 'doing' ? '🛠' : '📥'), tl(cd[1]), items.length);
    if (!items.length) {
      const em = document.createElement('div');
      em.className = 'tk-empty';
      em.style.padding = '12px 4px';
      em.textContent = tl('boardEmpty');
      wrap.appendChild(em);
    } else {
      items.forEach((t) => wrap.appendChild(tasksListEl(t)));
    }
  });
  tasksBoardFab_(wrap, canM);
  body.innerHTML = '';
  body.appendChild(wrap);
  body.scrollTop = 0;
}
function tasksMove(t, st) {
  tasksPost({ action: 'taskmove', id: t.id, status: st }, tl('saved'));
}
function tasksWeekToggle(t) {
  const wk = tasksWeekKey();
  const done = (t.doneWeeks || []).indexOf(wk) < 0;
  tasksPost({ action: 'taskweek', id: t.id, weekKey: wk, done: done }, tl('saved'));
}
function tasksDelTask(t) {
  tasksConfirm(tl('delAsk'), tl('del'), async () => {
    const ok = await tasksPost({ action: 'taskdel', id: t.id }, tl('delDone'));
    return ok;
  });
}
/* small confirm dialog in the app's own dlg style */
function tasksConfirm(msg, okLbl, onOk) {
  const old = $('tkCf');
  if (old) old.remove();
  const ov = document.createElement('div');
  ov.id = 'tkCf'; ov.className = 'dlg-ov tk-ov';
  const card = document.createElement('div');
  card.className = 'dlg-card';
  card.innerHTML =
    '<div class="dlg-title"><svg class="ic"><use href="#i-alert"/></svg>' + escapeHtml(msg) + '</div>' +
    '<div class="dlg-actions">' +
      '<button id="tkCfOk" class="btn2 primary" type="button" style="flex:1">' + escapeHtml(okLbl) + '</button>' +
      '<button id="tkCfNo" class="btn2" type="button">' + escapeHtml(tl('cancel')) + '</button>' +
    '</div>';
  ov.appendChild(card);
  document.body.appendChild(ov);
  const close = () => { try { ov.remove(); } catch (e) {} };
  $('tkCfOk').addEventListener('click', () => { close(); if (onOk) onOk(); });
  $('tkCfNo').addEventListener('click', close);
  ov.addEventListener('click', (eO) => { if (eO.target === ov) close(); });
}

/* ── the DETAIL SHEET (v4.1.2) — tap a card → everything about it ── */
function tasksDetail(t) {
  const old = $('tkDet');
  if (old) old.remove();
  const m = tasksMe();
  const canM = tasksCanManage();
  const own = !!(m && (t.assignee === m.id || t.createdBy === m.id));
  const c = tasksColorHex(t);
  const notes = ((tasksLive && tasksLive.notes) || []).filter((n) => n.taskId === t.id);
  const ov = document.createElement('div');
  ov.id = 'tkDet'; ov.className = 'dlg-ov tk-ov tk-detail';
  const card = document.createElement('div');
  card.className = 'dlg-card';
  let acts = '';
  if (t.repeat === 'weekly') {
    const done = (t.doneWeeks || []).indexOf(tasksWeekKey()) >= 0;
    acts += '<button class="tk-b ' + (done ? '' : 'ok') + '" data-dact="week">✓ ' + escapeHtml(done ? tl('weekUndo') : tl('weekDone')) + '</button>';
  } else {
    if (t.status !== 'doing' && (canM || own)) acts += '<button class="tk-b pri" data-dact="doing">' + escapeHtml(t.status === 'done' ? tl('back2') : tl('start')) + '</button>';
    if (t.status !== 'done' && (canM || own)) acts += '<button class="tk-b ok" data-dact="done">✓ ' + escapeHtml(tl('finish')) + '</button>';
    if (t.status === 'doing' && (canM || own)) acts += '<button class="tk-b" data-dact="todo">' + escapeHtml(tl('back2')) + '</button>';
  }
  if (canM) {
    acts += '<button class="tk-b" data-dact="edit">✎ ' + escapeHtml(tl('editTask')) + '</button>';
    acts += '<button class="tk-b dng" data-dact="del">🗑 ' + escapeHtml(tl('del')) + '</button>';
  }
  card.innerHTML =
    '<div class="dlg-title"><span class="tk-dot" style="background:' + c + ';width:12px;height:12px"></span>' + escapeHtml(tl('detailHd')) + '</div>' +
    '<div class="tk-t" style="font-size:1.05rem">' + escapeHtml(t.title) + '</div>' +
    (t.details ? '<div class="tk-d" style="margin-top:6px">' + escapeHtml(t.details) + '</div>' : '') +
    '<div class="tk-chips" style="margin-top:8px">' +
      '<span class="tk-chip dot"><span class="tk-dot" style="background:' + c + '"></span>' + escapeHtml(tl('fColor')) + ': ' + escapeHtml(t.color ? tl(t.color) || t.color : tl('cAuto')) + '</span>' +
      tasksChips(t) + '</div>' +
    '<div class="tk-meta" style="margin-top:8px">' + escapeHtml(tasksMeta(t)) + '</div>' +
    (notes.length
      ? '<div class="tk-sh" style="margin:12px 2px 7px;font-size:.8rem">📌 ' + escapeHtml(tl('notesOfTask')) + ' (' + notes.length + ')</div>' +
        notes.map((n) => '<div class="tk-note' + (n.kind === 'rule' ? ' rule' : '') + '"><div class="tk-chips" style="margin:0 0 4px">' +
          '<span class="tk-chip' + (n.kind === 'rule' ? ' aud' : '') + '">' + (n.kind === 'rule' ? '📌 ' : '📝 ') + escapeHtml(n.kind === 'rule' ? tl('fRule') : tl('fNote')) + '</span></div>' +
          '<div style="font-size:.84rem;font-weight:700;color:var(--t0)">' + escapeHtml(n.text) + '</div></div>').join('')
      : '<div class="tk-meta" style="margin-top:10px">' + escapeHtml(tl('noNotesTask')) + '</div>') +
    (acts ? '<div class="tk-acts" style="margin-top:12px">' + acts + '</div>' : '') +
    '<div class="dlg-actions" style="margin-top:12px">' +
      '<button id="tkDetX" class="btn2" type="button" style="flex:1">' + escapeHtml(tl('close')) + '</button></div>';
  ov.appendChild(card);
  document.body.appendChild(ov);
  const close = () => { try { ov.remove(); } catch (e) {} };
  $('tkDetX').addEventListener('click', close);
  ov.addEventListener('click', (eO) => { if (eO.target === ov) close(); });
  card.querySelectorAll('[data-dact]').forEach((b) => {
    b.addEventListener('click', () => {
      const a = b.getAttribute('data-dact');
      close();
      if (a === 'week') tasksWeekToggle(t);
      else if (a === 'edit') tasksForm(t);
      else if (a === 'del') tasksDelTask(t);
      else tasksMove(t, a);
    });
  });
}

/* ── task add / edit form — v4.1.3: CREATE gets the super-flexible
 * MULTI-ASSIGN picker (teachers · stages · classes · subjects chips +
 * live «سيُنشأ N بطاقة» preview + targets fan-out); EDIT keeps the simple
 * single-assignee selects. The dialog rides .tk-ov (ABOVE the station —
 * the v4.1.2 «keyboard but no modal» bug) and no longer autofocuses. ── */
function tasksForm(edit) {
  const m = tasksMe();
  if (!m || !tasksCanManage()) { toast(tl('noPerm'), 'warn'); return; }
  const old = $('tkForm');
  if (old) old.remove();
  const staff = (tasksLive && tasksLive.staff) || [];
  const stages = (tasksLive && tasksLive.stages) || [];
  const subjects = (tasksLive && tasksLive.subjects) || [];
  const classes = (tasksLive && tasksLive.classes) || [];
  const ov = document.createElement('div');
  ov.id = 'tkForm'; ov.className = 'dlg-ov tk-ov';
  const card = document.createElement('div');
  card.className = 'dlg-card';
  const sel = (arr, val, noneLbl) => {
    let h = '<option value="">' + escapeHtml(noneLbl) + '</option>';
    arr.forEach((x) => { h += '<option value="' + escapeHtml(x.id || x) + '"' + (val === (x.id || x) ? ' selected' : '') + '>' + escapeHtml(x.name || x) + '</option>'; });
    return h;
  };
  const t0 = edit || {};
  const curC = t0.color || '';
  /* the multi-assign picker chips (create mode only) */
  const pickRow = (key, arr, lblKey, icon) =>
    '<div class="tk-pick"><div class="tk-pick-h">' + icon + ' ' + escapeHtml(tl(lblKey)) +
      '<span class="tk-cnt" data-pk-cnt="' + key + '">0</span></div>' +
      '<div class="tk-prow" data-pk="' + key + '">' +
        arr.map((x) => '<button type="button" class="tk-fchip" data-pk-v="' + escapeHtml(x.id || x) + '">' + escapeHtml(x.name || x) + '</button>').join('') +
      '</div></div>';
  const assignHtml = edit
    ? '<label>' + escapeHtml(tl('fAssignee')) + '<select id="tkfA">' + sel(staff, t0.assignee, tl('fNone')) + '</select></label>' +
      '<label>' + escapeHtml(tl('fStage')) + '<select id="tkfS">' + sel(stages, t0.stage, tl('fAll')) + '</select></label>' +
      '<label>' + escapeHtml(tl('fSubject')) + '<select id="tkfSu">' + sel(subjects, t0.subject, tl('fAll')) + '</select></label>'
    : '<div class="tk-sh" style="margin:4px 2px 4px">🎯 ' + escapeHtml(tl('pickHd')) + '</div>' +
      '<div class="set-note" style="margin:0 2px 8px">' + escapeHtml(tl('pickHint')) + '</div>' +
      (staff.length ? pickRow('staff', staff, 'pickStaff', '👤') : '') +
      (stages.length ? pickRow('stage', stages, 'pickStage', '🏫') : '') +
      (classes.length ? pickRow('cls', classes, 'pickClass', '🎓') : '') +
      (subjects.length ? pickRow('subj', subjects, 'pickSubj', '📚') : '') +
      '<div class="tk-prev" id="tkfPrev"></div>';
  card.innerHTML =
    '<div class="dlg-title"><svg class="ic"><use href="#i-plus"/></svg>' + escapeHtml(edit ? tl('editTask') : tl('addTask')) + '</div>' +
    '<div class="tk-form">' +
      '<label>' + escapeHtml(tl('fTitle')) + '<input id="tkfT" maxlength="120" placeholder="' + escapeHtml(tl('fTitlePh')) + '" value="' + escapeHtml(t0.title || '') + '"></label>' +
      '<label>' + escapeHtml(tl('fDetails')) + '<textarea id="tkfD" maxlength="800">' + escapeHtml(t0.details || '') + '</textarea></label>' +
      '<label>' + escapeHtml(tl('fColor')) + '<span class="tk-sw" id="tkfC">' +
        '<button type="button" class="c-auto' + (curC ? '' : ' on') + '" data-c="" title="' + escapeHtml(tl('cAuto')) + '">✓</button>' +
        Object.keys(TASK_C).map((k) => '<button type="button" data-c="' + k + '" class="' + (curC === k ? 'on' : '') + '" style="background:' + TASK_C[k] + '"></button>').join('') +
        '</span></label>' +
      assignHtml +
      '<label>' + escapeHtml(tl('fRepeat')) + '<select id="tkfR">' +
        '<option value="none"' + (t0.repeat !== 'weekly' ? ' selected' : '') + '>' + escapeHtml(tl('fNo')) + '</option>' +
        '<option value="weekly"' + (t0.repeat === 'weekly' ? ' selected' : '') + '>' + escapeHtml(tl('fYes')) + '</option></select></label>' +
      '<label>' + escapeHtml(tl('fPrio')) + '<select id="tkfP">' +
        ['normal', 'high', 'urgent'].map((p) => '<option value="' + p + '"' + ((t0.priority || 'normal') === p ? ' selected' : '') + '>' + escapeHtml(tasksPrioLbl(p)) + '</option>').join('') +
        '</select></label>' +
      '<label>' + escapeHtml(tl('fDue')) + '<input id="tkfDt" type="date" dir="ltr" value="' + escapeHtml(t0.due || '') + '"></label>' +
    '</div>' +
    '<div class="dlg-actions">' +
      '<button id="tkfOk" class="btn2 primary" type="button" style="flex:1">' + escapeHtml(tl('save')) + '</button>' +
      '<button id="tkfNo" class="btn2" type="button">' + escapeHtml(tl('cancel')) + '</button>' +
    '</div>';
  ov.appendChild(card);
  document.body.appendChild(ov);
  let colorPick = curC;
  const sw = $('tkfC');
  sw.querySelectorAll('button[data-c]').forEach((b) => {
    b.addEventListener('click', () => {
      colorPick = b.getAttribute('data-c') || '';
      sw.querySelectorAll('button').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
    });
  });
  const close = () => { try { ov.remove(); } catch (e) {} };
  $('tkfNo').addEventListener('click', close);
  ov.addEventListener('click', (eO) => { if (eO.target === ov) close(); });
  /* the picker state + live preview */
  const picks = { staff: [], stage: [], cls: [], subj: [] };
  const updPrev = () => {
    const prev = $('tkfPrev');
    if (!prev) return;
    const tg = tasksExpand_(picks);
    const over = tg.length > 60;
    if (!tg.length) { prev.textContent = '· ' + tl('prevNone'); prev.classList.remove('err'); return; }
    const people = {};
    tg.forEach((x) => { people[x[0]] = true; });
    prev.textContent = tg.length === 1
      ? tl('prevCards1', { n: 1 })
      : tl('prevCards', { n: tg.length, m: Object.keys(people).length });
    prev.classList.toggle('err', over);
  };
  card.querySelectorAll('[data-pk]').forEach((rowEl) => {
    const key = rowEl.getAttribute('data-pk');
    rowEl.querySelectorAll('[data-pk-v]').forEach((b) => {
      b.addEventListener('click', () => {
        const v = b.getAttribute('data-pk-v');
        const i = picks[key].indexOf(v);
        if (i >= 0) { picks[key].splice(i, 1); b.classList.remove('on'); }
        else { picks[key].push(v); b.classList.add('on'); }
        const cnt = card.querySelector('[data-pk-cnt="' + key + '"]');
        if (cnt) cnt.textContent = String(picks[key].length);
        updPrev();
      });
    });
  });
  updPrev();
  $('tkfOk').addEventListener('click', async () => {
    const title = String($('tkfT').value || '').trim();
    if (!title) { toast(tl('needTitle'), 'warn'); return; }
    const payload = {
      action: edit ? 'taskedit' : 'taskadd',
      title: title,
      details: String($('tkfD').value || '').trim(),
      repeat: String($('tkfR').value || 'none'),
      priority: String($('tkfP').value || 'normal'),
      color: colorPick,
      due: String($('tkfDt').value || '')
    };
    let createdN = 1;
    if (edit) {
      payload.id = edit.id;
      payload.assignee = String($('tkfA').value || '');
      payload.stage = String($('tkfS').value || '');
      payload.subject = String($('tkfSu').value || '');
    } else {
      const tg = tasksExpand_(picks);
      if (tg.length > 60) { toast(tl('capErr'), 'warn'); return; }
      if (tg.length) {
        payload.targets = tg;                 /* the fan-out list */
        payload.assignee = tg[0][0];          /* mirrored for an old backend */
        payload.stage = tg[0][1];
        payload.subject = tg[0][2];
        createdN = tg.length;
      } else {
        payload.assignee = ''; payload.stage = ''; payload.subject = '';
      }
    }
    const okB = $('tkfOk');
    okB.disabled = true;
    const r = await notifyPost(Object.assign({ code: notifTeacherId() }, payload));
    okB.disabled = false;
    if (r && (r.ok || r.saved)) {
      close();
      const n = Number(r.created || createdN) || 1;
      toast(n > 1 ? tl('savedN', { n: n }) : tl('saved'), 'ok');
      tasksLoad(true);
    }
    else toast(((r && r.error) || tl('savedErr')) + '', 'er');
  });
  /* v4.1.3 — NO autofocus: the keyboard popping over the dialog read as
     "nothing opened" on phones; the user taps the field themselves. */
}

/* ── weekly progress view ── */
function tasksRenderWeek(body) {
  const list = tasksFiltered((tasksLive && tasksLive.tasks) || []);
  const wrap = document.createElement('div');
  const d0 = tasksWeekKey().slice(1);
  const hd = document.createElement('div');
  hd.className = 'tk-col-h';
  hd.style.margin = '0 2px 8px';
  hd.textContent = '📅 ' + tl('weekHd') + ' — ' + tl('weekOf', { d: d0 });
  wrap.appendChild(hd);
  if (!list.length) {
    const em = document.createElement('div');
    em.className = 'tk-empty';
    em.textContent = tl('weekEmpty');
    wrap.appendChild(em);
  } else {
    /* per-teacher rows */
    const per = {};
    list.forEach((t) => {
      const key = t.assignee || t.createdBy || '—';
      if (!per[key]) per[key] = { done: 0, total: 0 };
      per[key].total++;
      if (tasksWeekDone(t)) per[key].done++;
    });
    const subHd = document.createElement('div');
    subHd.className = 'tk-sh';
    subHd.style.margin = '2px 2px 8px';
    subHd.textContent = tl('byTeacher');
    wrap.appendChild(subHd);
    const names = {};
    ((tasksLive && tasksLive.staff) || []).forEach((s) => { names[s.id] = s.name; });
    Object.keys(per).sort((a, b) => per[b].done - per[a].done).forEach((id) => {
      const r = per[id];
      const pct = r.total ? Math.round((r.done / r.total) * 100) : 0;
      const row = document.createElement('div');
      row.className = 'tk-week-row';
      row.innerHTML =
        '<span class="tk-week-n">' + escapeHtml(names[id] || (id === '—' ? tl('unassigned') : id)) + '</span>' +
        '<span class="tk-week-bar"><span class="tk-bar"><span class="tk-bar-i' + (pct < 50 ? ' low' : '') + '" style="width:' + pct + '%"></span></span></span>' +
        '<span class="tk-week-c">' + escapeHtml(tl('weekBar', { d: String(r.done), t: String(r.total) })) + '</span>';
      wrap.appendChild(row);
    });
    /* per-stage rows */
    const stages = {};
    list.forEach((t) => {
      const key = t.stage || '—';
      if (!stages[key]) stages[key] = { done: 0, total: 0 };
      stages[key].total++;
      if (tasksWeekDone(t)) stages[key].done++;
    });
    const sHd = document.createElement('div');
    sHd.className = 'tk-sh';
    sHd.style.margin = '14px 2px 8px';
    sHd.textContent = tl('byStage');
    wrap.appendChild(sHd);
    Object.keys(stages).sort().forEach((stg) => {
      const r = stages[stg];
      const pct = r.total ? Math.round((r.done / r.total) * 100) : 0;
      const row = document.createElement('div');
      row.className = 'tk-week-row';
      row.innerHTML =
        '<span class="tk-week-n">' + escapeHtml(stg === '—' ? tl('fAll') : stg) + '</span>' +
        '<span class="tk-week-bar"><span class="tk-bar"><span class="tk-bar-i' + (pct < 50 ? ' low' : '') + '" style="width:' + pct + '%"></span></span></span>' +
        '<span class="tk-week-c">' + escapeHtml(tl('weekBar', { d: String(r.done), t: String(r.total) })) + '</span>';
      wrap.appendChild(row);
    });
    const hint = document.createElement('div');
    hint.className = 'set-note';
    hint.style.marginTop = '8px';
    hint.textContent = '🔁 ' + tl('weekNext');
    wrap.appendChild(hint);
  }
  body.innerHTML = '';
  body.appendChild(wrap);
}

/* ── the SUPERVISORS' DASHBOARD (v4.1.2) ── */
function tasksRingSvg(pct, color) {
  const R = 34, C = 2 * Math.PI * R;
  const off = C * (1 - Math.min(100, Math.max(0, pct)) / 100);
  return '<svg width="84" height="84" viewBox="0 0 84 84" style="flex:0 0 auto">' +
    '<circle cx="42" cy="42" r="' + R + '" fill="none" stroke="var(--bd)" stroke-width="9"/>' +
    '<circle cx="42" cy="42" r="' + R + '" fill="none" stroke="' + color + '" stroke-width="9" stroke-linecap="round" ' +
    'stroke-dasharray="' + C + '" stroke-dashoffset="' + off + '" transform="rotate(-90 42 42)"/>' +
    '<text x="42" y="47" text-anchor="middle" font-size="17" font-weight="900" fill="var(--t0)">' + pct + '%</text></svg>';
}
function tasksRenderDash(body) {
  if (!tasksCanManage()) {
    body.innerHTML = '<div class="tk-empty">' + escapeHtml(tl('noPerm')) + '</div>';
    return;
  }
  const list = (tasksLive && tasksLive.tasks) || [];
  const staff = (tasksLive && tasksLive.staff) || [];
  const names = {};
  staff.forEach((s) => { names[s.id] = s.name; });
  const wrap = document.createElement('div');
  if (!list.length) {
    wrap.innerHTML = '<div class="tk-empty">' + escapeHtml(tl('dashNoData')) + '</div>';
    body.innerHTML = '';
    body.appendChild(wrap);
    return;
  }
  const wk = tasksWeekKey();
  const weekly = list.filter((t) => t.repeat === 'weekly');
  const oneTime = list.filter((t) => t.repeat !== 'weekly');
  const wkDone = weekly.filter((t) => (t.doneWeeks || []).indexOf(wk) >= 0).length;
  const wkPct = weekly.length ? Math.round((wkDone / weekly.length) * 100) : 100;
  const doneN = oneTime.filter((t) => t.status === 'done').length;
  const allPct = Math.round(((oneTime.length ? doneN : 0) / Math.max(1, oneTime.length)) * 100);
  /* ring + stat tiles */
  const ring = document.createElement('div');
  ring.className = 'tk-ring-wrap';
  ring.innerHTML = tasksRingSvg(wkPct, '#8b5cf6') +
    '<div class="tk-ring-t"><b>' + wkPct + '%</b><small>' + escapeHtml(tl('dashWeekPct')) + ' — ' +
    escapeHtml(tl('weekBar', { d: String(wkDone), t: String(weekly.length) })) + '</small>' +
    '<small style="margin-top:5px">' + escapeHtml(tl('dashTasksPct')) + ': <b style="font-size:.9rem">' + allPct + '%</b> (' + doneN + '/' + oneTime.length + ')</small></div>';
  wrap.appendChild(ring);
  const stats = document.createElement('div');
  stats.className = 'tk-stats';
  const one = (cls, n, lbl) => '<div class="tk-stat ' + cls + '"><b>' + n + '</b><span>' + escapeHtml(lbl) + '</span></div>';
  stats.innerHTML =
    one('c-todo', oneTime.filter((t) => t.status === 'todo').length, tl('statTodo')) +
    one('c-doing', oneTime.filter((t) => t.status === 'doing').length, tl('statDoing')) +
    one('c-done', doneN, tl('statDone')) +
    one('c-wk', weekly.length, tl('statWeekly'));
  wrap.appendChild(stats);
  /* per-stage bars */
  const byStage = {};
  list.forEach((t) => {
    const k = t.stage || '—';
    if (!byStage[k]) byStage[k] = { done: 0, total: 0 };
    byStage[k].total++;
    if (tasksWeekDone(t)) byStage[k].done++;
  });
  const stageKeys = Object.keys(byStage).sort();
  if (stageKeys.length) {
    const sh = document.createElement('div');
    sh.className = 'tk-sh';
    sh.textContent = '🏫 ' + tl('dashStages');
    wrap.appendChild(sh);
    stageKeys.forEach((k) => {
      const r = byStage[k];
      const pct = r.total ? Math.round((r.done / r.total) * 100) : 0;
      const row = document.createElement('div');
      row.className = 'tk-week-row';
      row.innerHTML =
        '<span class="tk-week-n">' + escapeHtml(k === '—' ? tl('fAll') : k) + '</span>' +
        '<span class="tk-week-bar"><span class="tk-bar"><span class="tk-bar-i' + (pct < 50 ? ' low' : '') + '" style="width:' + pct + '%"></span></span></span>' +
        '<span class="tk-week-c">' + escapeHtml(tl('weekBar', { d: String(r.done), t: String(r.total) })) + '</span>';
      wrap.appendChild(row);
    });
  }
  /* per-teacher bars — lagging first */
  const byT = {};
  list.forEach((t) => {
    const k = t.assignee || t.createdBy || '—';
    if (!byT[k]) byT[k] = { done: 0, total: 0 };
    byT[k].total++;
    if (tasksWeekDone(t)) byT[k].done++;
  });
  const tKeys = Object.keys(byT);
  if (tKeys.length) {
    const th = document.createElement('div');
    th.className = 'tk-sh';
    th.textContent = '🧑‍🏫 ' + tl('dashTeachers');
    wrap.appendChild(th);
    tKeys.sort((a, b) => (byT[a].done / byT[a].total) - (byT[b].done / byT[b].total)).forEach((k) => {
      const r = byT[k];
      const pct = r.total ? Math.round((r.done / r.total) * 100) : 0;
      const row = document.createElement('div');
      row.className = 'tk-week-row';
      row.innerHTML =
        '<span class="tk-week-n">' + escapeHtml(names[k] || (k === '—' ? tl('unassigned') : k)) +
        (pct < 50 ? ' <span class="tk-rl teacher" style="background:#fee2e2;color:#991b1b">' + escapeHtml(tl('lagging')) + '</span>' : (pct >= 80 ? ' <span class="tk-rl teacher" style="background:#dcfce7;color:#166534">' + escapeHtml(tl('topDone')) + '</span>' : '')) +
        '</span>' +
        '<span class="tk-week-bar"><span class="tk-bar"><span class="tk-bar-i' + (pct < 50 ? ' low' : '') + '" style="width:' + pct + '%"></span></span></span>' +
        '<span class="tk-week-c">' + escapeHtml(tl('weekBar', { d: String(r.done), t: String(r.total) })) + '</span>';
      wrap.appendChild(row);
    });
  }
  /* the supervision chain — الإدارة → المشرفون → المعلمون */
  const ch = document.createElement('div');
  ch.className = 'tk-sh';
  ch.textContent = '🪜 ' + tl('dashChain');
  wrap.appendChild(ch);
  const intro = document.createElement('div');
  intro.className = 'set-note';
  intro.style.margin = '0 2px 8px';
  intro.textContent = tl('chainIntro');
  wrap.appendChild(intro);
  const chain = document.createElement('div');
  chain.className = 'tk-chain';
  const admins = staff.filter((s) => s.role === 'admin');
  const sups = staff.filter((s) => s.role === 'gsup' || s.role === 'ssup');
  const teachers = staff.filter((s) => s.role === 'teacher');
  const chainAdminHtml = '<div class="tk-chain-l"><div class="tk-chain-lh">🏛 ' + escapeHtml(tl('chainAdmins')) +
    '<span class="tk-rl admin">' + admins.length + '</span></div>' +
    (admins.length ? '<div class="tk-sup-s">' + admins.map((a) => '<span class="tk-chip">👤 ' + escapeHtml(a.name || a.id) + '</span>').join('') + '</div>' : '') +
    '</div>';
  const supCount = (s) => {
    let pool = s.stages && s.stages.length
      ? teachers.filter((t) => (t.stages || []).some((x) => s.stages.indexOf(x) >= 0))
      : teachers;
    if (s.role === 'ssup' && s.subjects && s.subjects.length) {
      const inSub = pool.filter((t) => (t.subjects || []).some((x) => s.subjects.indexOf(x) >= 0));
      if (inSub.length) pool = inSub;
    }
    return pool.length;
  };
  const chainSupHtml = '<div class="tk-chain-l"><div class="tk-chain-lh">🧭 ' + escapeHtml(tl('roleGsup')) + ' / ' + escapeHtml(tl('roleSsup')) +
    '<span class="tk-rl gsup">' + sups.length + '</span></div>' +
    (sups.length
      ? sups.map((s) => {
          const scope = (s.stages && s.stages.length ? s.stages.join(' · ') : tl('chainScopeAll')) +
            (s.subjects && s.subjects.length ? ' — ' + s.subjects.join(' · ') : '');
          const mine = list.filter((t) => t.createdBy === s.id || (t.assignee && s.stages && s.stages.length && (t.stage || '').split('-')[0] && s.stages.indexOf((t.stage || '').split('-')[0]) >= 0));
          const mDone = mine.filter((t) => tasksWeekDone(t)).length;
          const mPct = mine.length ? Math.round((mDone / mine.length) * 100) : 100;
          return '<div class="tk-sup"><div class="tk-sup-h">👤 ' + escapeHtml(s.name || s.id) +
            '<span class="tk-rl ' + (s.role === 'gsup' ? 'gsup' : 'ssup') + '">' + escapeHtml(tasksRoleLbl(s.role)) + '</span>' +
            '<span class="tk-cnt">' + escapeHtml(tl('chainTeachers', { n: String(supCount(s)) })) + '</span></div>' +
            '<div class="tk-sup-s">' +
              '<span class="tk-chip">' + escapeHtml(tl('chainScope', { s: scope })) + '</span>' +
              '<span class="tk-chip">🗂 ' + escapeHtml(tl('weekBar', { d: String(mDone), t: String(mine.length) })) + ' · ' + mPct + '%</span>' +
            '</div></div>';
        }).join('')
      : '<div class="tk-meta">' + escapeHtml(tl('chainNoSup')) + '</div>') +
    '</div>';
  const chainTeachHtml = '<div class="tk-chain-l"><div class="tk-chain-lh">🧑‍🏫 ' + escapeHtml(tl('roleTeacher')) +
    '<span class="tk-rl teacher">' + teachers.length + '</span></div>' +
    '<div class="tk-sup-s">' + teachers.slice(0, 12).map((t2) => '<span class="tk-chip">👤 ' + escapeHtml(t2.name || t2.id) + '</span>').join('') +
    (teachers.length > 12 ? '<span class="tk-chip">+' + (teachers.length - 12) + '</span>' : '') + '</div></div>';
  chain.innerHTML = chainAdminHtml + chainSupHtml + chainTeachHtml;
  wrap.appendChild(chain);
  /* quick actions */
  const qa = document.createElement('div');
  qa.className = 'tk-sh';
  qa.textContent = '⚡ ' + tl('vision');
  wrap.appendChild(qa);
  const qaRow = document.createElement('div');
  qaRow.className = 'tk-fab';
  qaRow.style.position = 'static';
  const bAdd = document.createElement('button');
  bAdd.type = 'button'; bAdd.className = 'tk-b pri';
  bAdd.textContent = '＋ ' + tl('addTask');
  bAdd.addEventListener('click', () => tasksForm(null));
  const bNotes = document.createElement('button');
  bNotes.type = 'button'; bNotes.className = 'tk-b';
  bNotes.textContent = '📌 ' + tl('tabNotes');
  bNotes.addEventListener('click', () => { tasksView = 'notes'; tasksRender(); });
  const bStaff = document.createElement('button');
  bStaff.type = 'button'; bStaff.className = 'tk-b';
  bStaff.textContent = '👑 ' + tl('tabStaff');
  bStaff.addEventListener('click', () => { tasksView = 'staff'; tasksRender(); });
  qaRow.appendChild(bAdd); qaRow.appendChild(bNotes); qaRow.appendChild(bStaff);
  wrap.appendChild(qaRow);
  body.innerHTML = '';
  body.appendChild(wrap);
  body.scrollTop = 0;
}

/* ── rules & notes view ── */
function tasksRenderNotes(body) {
  const canM = tasksCanManage();
  const m = tasksMe();
  const list = ((tasksLive && tasksLive.notes) || []).slice()
    .sort((a, b) => (a.kind === 'rule' ? 0 : 1) - (b.kind === 'rule' ? 0 : 1) || String(b.createdAt).localeCompare(String(a.createdAt)));
  const wrap = document.createElement('div');
  if (!list.length) {
    const em = document.createElement('div');
    em.className = 'tk-empty';
    em.textContent = tl('notesEmpty');
    wrap.appendChild(em);
  } else {
    const audLbl = (n) => {
      const a = String(n.audience || 'all');
      if (a === 'all') return tl('audAllS');
      if (a === 'supervisors') return tl('audSupS');
      if (a === 'teachers') return tl('audTeachS');
      if (a.indexOf('id:') === 0) {
        const want = a.slice(3);
        const s = ((tasksLive && tasksLive.staff) || []).find((x) => x.id === want);
        return s ? s.name : want;
      }
      return a;
    };
    list.forEach((n) => {
      const el = document.createElement('div');
      el.className = 'tk-note' + (n.kind === 'rule' ? ' rule' : '');
      const canDel = tasksIsAdmin() || (m && n.authorId === m.id);
      el.innerHTML =
        '<div class="tk-chips" style="margin:0 0 5px">' +
          '<span class="tk-chip' + (n.kind === 'rule' ? ' aud' : '') + '">' + (n.kind === 'rule' ? '📌 ' + escapeHtml(tl('fRule')) : '📝 ' + escapeHtml(tl('fNote'))) + '</span>' +
          '<span class="tk-chip">👤 ' + escapeHtml(audLbl(n)) + '</span>' +
        '</div>' +
        '<div class="tk-t" style="font-size:.86rem">' + escapeHtml(n.text) + '</div>' +
        '<div class="tk-meta">' + escapeHtml(n.authorName || '') + ' · ' + escapeHtml(String(n.createdAt || '').slice(0, 10)) + '</div>' +
        (canDel ? '<div class="tk-acts"><button class="tk-b dng" data-del="' + escapeHtml(n.id) + '">🗑 ' + escapeHtml(tl('del')) + '</button></div>' : '');
      const db = el.querySelector('[data-del]');
      if (db) db.addEventListener('click', () => {
        tasksConfirm(tl('noteDelAsk'), tl('del'), async () => {
          const r = await notifyPost({ code: notifTeacherId(), action: 'notedel', id: n.id });
          if (r && (r.ok || r.saved)) { toast(tl('noteDelDone'), 'ok'); tasksLoad(true); }
          else toast(((r && r.error) || tl('savedErr')) + '', 'er');
        });
      });
      wrap.appendChild(el);
    });
  }
  if (canM) {
    const fab = document.createElement('div');
    fab.className = 'tk-fab';
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'tk-b pri';
    add.textContent = '＋ ' + tl('addNote');
    add.addEventListener('click', () => tasksNoteForm());
    fab.appendChild(add);
    wrap.appendChild(fab);
  }
  body.innerHTML = '';
  body.appendChild(wrap);
}
function tasksNoteForm() {
  const m = tasksMe();
  if (!m || !tasksCanManage()) { toast(tl('noPerm'), 'warn'); return; }
  const old = $('tkNoteF');
  if (old) old.remove();
  const staff = (tasksLive && tasksLive.staff) || [];
  const ov = document.createElement('div');
  ov.id = 'tkNoteF'; ov.className = 'dlg-ov tk-ov';
  const card = document.createElement('div');
  card.className = 'dlg-card';
  card.innerHTML =
    '<div class="dlg-title"><svg class="ic"><use href="#i-book"/></svg>' + escapeHtml(tl('addNote')) + '</div>' +
    '<div class="tk-form">' +
      '<label>' + escapeHtml(tl('fKind')) + '<select id="tknK">' +
        '<option value="rule">' + escapeHtml(tl('fRule')) + '</option>' +
        '<option value="note">' + escapeHtml(tl('fNote')) + '</option></select></label>' +
      '<label>' + escapeHtml(tl('fAudience')) + '<select id="tknA">' +
        '<option value="all">' + escapeHtml(tl('audAll')) + '</option>' +
        '<option value="supervisors">' + escapeHtml(tl('audSup')) + '</option>' +
        '<option value="teachers">' + escapeHtml(tl('audTeach')) + '</option>' +
        '<option value="_one">' + escapeHtml(tl('audOne')) + '</option></select></label>' +
      '<label id="tknTWrap" style="display:none">' + escapeHtml(tl('fPickTeacher')) + '<select id="tknT">' +
        staff.map((s) => '<option value="' + escapeHtml(s.id) + '">' + escapeHtml(s.name || s.id) + '</option>').join('') +
        '</select></label>' +
      '<label>' + escapeHtml(tl('fText')) + '<textarea id="tknX" maxlength="600" placeholder="' + escapeHtml(tl('fTextPh')) + '"></textarea></label>' +
    '</div>' +
    '<div class="dlg-actions">' +
      '<button id="tknOk" class="btn2 primary" type="button" style="flex:1">' + escapeHtml(tl('save')) + '</button>' +
      '<button id="tknNo" class="btn2" type="button">' + escapeHtml(tl('cancel')) + '</button>' +
    '</div>';
  ov.appendChild(card);
  document.body.appendChild(ov);
  const close = () => { try { ov.remove(); } catch (e) {} };
  $('tknNo').addEventListener('click', close);
  ov.addEventListener('click', (eO) => { if (eO.target === ov) close(); });
  $('tknA').addEventListener('change', () => {
    const w = $('tknTWrap');
    if (w) w.style.display = $('tknA').value === '_one' ? 'flex' : 'none';
  });
  $('tknOk').addEventListener('click', async () => {
    const text = String($('tknX').value || '').trim();
    if (!text) { toast(tl('needText'), 'warn'); return; }
    let audience = String($('tknA').value || 'all');
    if (audience === '_one') audience = 'id:' + String($('tknT').value || '');
    const r = await notifyPost({
      code: notifTeacherId(), action: 'noteadd',
      kind: String($('tknK').value || 'note'), text: text, audience: audience
    });
    if (r && (r.ok || r.saved)) { close(); toast(tl('saved'), 'ok'); tasksLoad(true); }
    else toast(((r && r.error) || tl('savedErr')) + '', 'er');
  });
  /* v4.1.3 — NO autofocus (same fix as the task editor) */
}

/* ── roles manager (admins only) ── */
function tasksRenderStaff(body) {
  if (!tasksIsAdmin()) {
    body.innerHTML = '<div class="tk-empty">' + escapeHtml(tl('noPerm')) + '</div>';
    return;
  }
  const staff = (tasksLive && tasksLive.staff) || [];
  const wrap = document.createElement('div');
  const intro = document.createElement('div');
  intro.className = 'set-note';
  intro.style.marginBottom = '10px';
  intro.textContent = tl('staffIntro');
  wrap.appendChild(intro);
  if (!staff.length) {
    const em = document.createElement('div');
    em.className = 'tk-empty';
    em.textContent = tl('staffEmpty');
    wrap.appendChild(em);
  } else {
    staff.forEach((s) => {
      const row = document.createElement('div');
      row.className = 'tk-week-row';
      row.style.alignItems = 'flex-start';
      row.style.flexWrap = 'wrap';
      const role = s.role === 'admin' ? 'admin'
        : (s.role === 'gsup' || s.role === 'ssup') ? s.role : 'teacher';
      row.innerHTML =
        '<span class="tk-week-n" style="flex:1 1 100%"><b>' + escapeHtml(s.name || s.id) + '</b>' +
        ' <small dir="ltr" style="opacity:.7">' + escapeHtml(s.id) + '</small>' +
        (s.role === 'admin' ? ' <span class="tk-role">' + escapeHtml(tl('roleAdmin')) + '</span>' : '') + '</span>' +
        '<select data-staff="' + escapeHtml(s.id) + '" data-f="role" style="flex:1;min-width:130px;font:inherit;padding:7px;border:1.5px solid var(--bd);border-radius:10px;background:var(--b3);color:var(--t0)"' +
          (s.role === 'admin' ? ' disabled' : '') + '>' +
          '<option value="teacher"' + (role === 'teacher' ? ' selected' : '') + '>' + escapeHtml(tl('roleTeacher')) + '</option>' +
          '<option value="gsup"' + (role === 'gsup' ? ' selected' : '') + '>' + escapeHtml(tl('roleGsup')) + '</option>' +
          '<option value="ssup"' + (role === 'ssup' ? ' selected' : '') + '>' + escapeHtml(tl('roleSsup')) + '</option>' +
        '</select>' +
        '<input data-staff="' + escapeHtml(s.id) + '" data-f="stages" dir="ltr" placeholder="' + escapeHtml(tl('staffStagesPh')) + '" value="' + escapeHtml((s.stages || []).join(',')) + '" style="flex:1;min-width:120px;font:inherit;padding:7px;border:1.5px solid var(--bd);border-radius:10px;background:var(--b3);color:var(--t0)">' +
        '<input data-staff="' + escapeHtml(s.id) + '" data-f="subjects" dir="ltr" placeholder="' + escapeHtml(tl('staffSubjectsPh')) + '" value="' + escapeHtml((s.subjects || []).join(',')) + '" style="flex:1;min-width:120px;font:inherit;padding:7px;border:1.5px solid var(--bd);border-radius:10px;background:var(--b3);color:var(--t0)">';
      wrap.appendChild(row);
    });
    const fab = document.createElement('div');
    fab.className = 'tk-fab';
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'tk-b pri';
    save.textContent = '💾 ' + tl('staffSave');
    save.addEventListener('click', async () => {
      const rows = [];
      wrap.querySelectorAll('[data-staff]').forEach((inp) => {
        const id = inp.getAttribute('data-staff');
        const f = inp.getAttribute('data-f');
        let r = rows.find((x) => x.id === id);
        if (!r) { r = { id: id }; rows.push(r); }
        r[f] = String(inp.value || '').trim();
      });
      const out = rows.map((r) => ({
        id: r.id,
        taskRole: r.role || 'teacher',
        stages: r.stages || '',
        subjects: r.subjects || ''
      })).filter((r) => r.taskRole === 'gsup' || r.taskRole === 'ssup');
      save.disabled = true;
      const res = await notifyPost({ code: notifTeacherId(), action: 'staffsave', rows: out });
      save.disabled = false;
      if (res && (res.ok || res.saved)) { toast(tl('staffSaved'), 'ok'); tasksLoad(true); }
      else toast(((res && res.error) || tl('savedErr')) + '', 'er');
    });
    fab.appendChild(save);
    wrap.appendChild(fab);
  }
  body.innerHTML = '';
  body.appendChild(wrap);
}

/* ── the PHOTO GUIDE (v4.1.2) — 10 real steps, collapsed, lazy images ── */
function tasksRenderGuide(body) {
  const steps = ['g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7', 'g8', 'g9', 'g10'];
  const wrap = document.createElement('div');
  const hd = document.createElement('div');
  hd.className = 'tk-sh';
  hd.textContent = '🖼 ' + tl('guideHd');
  wrap.appendChild(hd);
  const intro = document.createElement('div');
  intro.className = 'set-note';
  intro.style.margin = '0 2px 10px';
  intro.textContent = tl('guideIntro');
  wrap.appendChild(intro);
  steps.forEach((k, i) => {
    const box = document.createElement('div');
    box.className = 'tk-gstep';
    box.innerHTML =
      '<div class="tk-gstep-h"><span class="tk-gstep-n">' + (i + 1) + '</span>' + escapeHtml(tl(k)) +
      '<span class="tk-gstep-a">▾</span></div>' +
      '<div class="tk-gstep-b"><img alt="' + escapeHtml(tl(k)) + '" loading="lazy" data-src="/guide/tasks/' + (i + 1) + '.jpg"></div>';
    const head = box.querySelector('.tk-gstep-h');
    head.addEventListener('click', () => {
      const open = box.classList.toggle('open');
      const img = box.querySelector('img');
      if (open && img && !img.getAttribute('src')) img.setAttribute('src', img.getAttribute('data-src') || '');
    });
    wrap.appendChild(box);
  });
  body.innerHTML = '';
  body.appendChild(wrap);
  body.scrollTop = 0;
}

/* the ONE home entry — v5.0 routes to the new Trello workspace when loaded */
wire('tasksBtn', 'click', function () {
  if (typeof window.trelloTasksOpen === 'function') { try { window.trelloTasksOpen(); return; } catch (e) {} }
  tasksOpen();
});
