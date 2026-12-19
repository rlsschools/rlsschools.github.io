/* ============================================================================
 * CALE Trello workspace — PWA module v5.0
 * Local-first (IndexedDB + durable outbox), batched revision sync, no polling.
 * Backend: Apps Script Trello.js (action: trellosync)
 * ========================================================================== */
(function () {
  'use strict';

  var TR_DB = 'cale-trello-v1';
  var TR_APP_ID = 'trApp';
  var T = {
    db: null, code: '', uk: '', state: null, outbox: [], tab: 'my', syncing: false, again: false,
    timer: null, saveTimer: null, syncStatus: 'idle', err: '', inFlight: {}, openSheet: null, openCardId: null,
    boardQ: '', boardFilter: 'all', listeners: [], refreshing: false, lastSync: 0, teamScroll: 0
  };

  function lang() { try { return (typeof LANG !== 'undefined' && LANG === 'en') ? 'en' : 'ar'; } catch (e) { return 'ar'; } }
  function isAr() { return lang() === 'ar'; }

  var TR_L = {
    ar: {
      appTitle: 'مساحة العمل المدرسية', syncSaved: 'محفوظ ومتزامن', syncWait: 'تغييرات بانتظار المزامنة',
      syncSyncing: 'جارٍ المزامنة…', syncOffline: 'غير متصل — محفوظ على الجهاز', syncErr: 'تعذرت المزامنة — اضغط تحديث',
      refresh: 'تحديث', close: 'إغلاق', loading: 'جارٍ التحميل…', noCode: 'أضف كود المعلم أولاً من الإعدادات.',
      serverOld: 'الخادم يحتاج تحديثاً: أضف Trello.js ثم انشر نسخة جديدة.', loadErr: 'تعذر تحميل المهام — تحقق من الاتصال',
      retry: 'إعادة المحاولة', tabMy: 'مهامي', tabBoard: 'اللوحة', tabRoutines: 'المهام المتكررة', tabNotes: 'الملاحظات', tabTeam: 'الفريق',
      hello: 'أهلاً {n}', myIntro: 'كل ما يخصك اليوم في مكان واحد.', newCard: 'مهمة جديدة', newRequest: 'طلب جديد',
      overdue: 'متأخر', today: 'اليوم', upcoming: 'قادم', completed: 'تم إنجازها', noMyCards: 'لا توجد مهام موجهة إليك الآن.',
      doneConfirm: 'ما زالت هناك نقاط غير مكتملة. هل تريد إنهاء المهمة رغم ذلك؟', sentReq: 'طلب مرسل', assignedTo: 'إلى: {n}',
      markDone: 'إنهاء المهمة', reopen: 'إعادة فتحها', boardSearch: 'ابحث في البطاقات…', all: 'الكل', mine: 'الخاصة بي',
      requests: 'الطلبات', addCard: 'إضافة بطاقة', noCards: 'لا توجد بطاقات هنا بعد.', boardEmpty: 'لا توجد بطاقات ظاهرة لك.',
      cardDetails: 'تفاصيل البطاقة', edit: 'تعديل', moveTo: 'نقل إلى', assignees: 'المستهدفون', checkpoints: 'نقاط المتابعة',
      addPoint: 'أضف نقطة…', editPoint: 'تعديل نقطة المتابعة', noPoints: 'لا توجد نقاط متابعة.', comments: 'التعليقات',
      addComment: 'أضف تعليقاً…', send: 'إرسال', archive: 'أرشفة', archiveAsk: 'أرشفة هذه البطاقة؟', due: 'الاستحقاق',
      noDue: 'بدون تاريخ', createdBy: 'أنشأها {n}', recurringCard: 'من مهمة متكررة', requestCard: 'طلب', progress: 'الإنجاز',
      pendingBy: 'بانتظار', doneBy: 'أنجزوا', save: 'حفظ', cancel: 'إلغاء', title: 'العنوان', titlePh: 'اكتب عنواناً واضحاً…',
      detailsLbl: 'التفاصيل (اختياري)', priority: 'الأولوية', color: 'اللون', labels: 'وسوم (مفصولة بفاصلة)',
      labelsPh: 'مثال: امتحان، مهم', dueTime: 'وقت الاستحقاق (اختياري)', kindTask: 'مهمة', kindRequest: 'طلب',
      prioNormal: 'عادية', prioHigh: 'مهمة', prioUrgent: 'عاجلة', pointsEditor: 'نقاط متابعة للبطاقة (المعلم يعلّم ما أنجزه)',
      newRoutine: 'مهمة متكررة جديدة', editRoutine: 'تعديل المهمة المتكررة', noRoutines: 'لا توجد مهام متكررة بعد.',
      paused: 'متوقفة', active: 'نشطة', pause: 'إيقاف مؤقت', resume: 'تشغيل', archiveRoutineAsk: 'أرشفة هذه المهمة المتكررة وإلغاء بطاقاتها غير المبدوءة؟',
      schedule: 'التكرار', nextDates: 'المواعيد القادمة', noDates: 'لا توجد مواعيد قادمة بهذه الإعدادات.',
      kindSession: 'أيام الحصص الفعلية (من الجدول)', kindWeekdays: 'كل أسبوع أيام محددة', kindOnce: 'مرة واحدة',
      kindDaily: 'يومياً / كل عدد أيام', kindWeekly: 'كل عدد أسابيع', kindMonthly: 'شهرياً', every: 'كل', days: 'يوم',
      weeks: 'أسبوع', onDate: 'التاريخ', start: 'البداية', end: 'النهاية (اختياري)', time: 'الوقت (اختياري)',
      skipBreak: 'تجاهل الجمعة والسبت', sessionHint: 'تُنشأ البطاقة فقط في الأيام التي يكون فيها للمعلم المستهدف حصة فعلية بالمادة/الفصول المختارة.',
      scheduleHint: 'ستُولد بطاقة تلقائياً لكل يوم مستحق، ولا تتكرر البطاقة نفسها.', routineSaved: 'تم حفظ المهمة المتكررة على جهازك.',
      pointsTemplate: 'نقاط المتابعة التي ستُنسخ لكل بطاقة', none: 'بدون',
      noNotes: 'لا توجد ملاحظات موجهة إليك.', newNote: 'ملاحظة جديدة', noteKind: 'النوع', note: 'ملاحظة', rule: 'قاعدة',
      announcement: 'إعلان', pinned: 'مثبتة', expires: 'تنتهي في (اختياري)', noteText: 'نص الملاحظة', archiveNoteAsk: 'أرشفة هذه الملاحظة؟',
      audience: 'من يراها؟', noteSaved: 'تم حفظ الملاحظة على جهازك.',
      teamTitle: 'نظرة عامة على الفريق', openCards: 'بطاقات نشطة', doneCards: 'مكتملة', overdueCards: 'متأخرة', completion: 'نسبة الإنجاز',
      byTeacher: 'المتابعة حسب المعلم', noTeam: 'لا توجد بيانات فريق بعد.', roles: 'الأدوار والمشرفون',
      rolesHint: 'حدد من هو المشرف العام (كل المواد في مراحله) ومشرف المادة (مادة محددة). المدير يأتي من شيت Teacher.',
      role: 'الدور', stages: 'المراحل (مفصولة بفاصلة)', subjects: 'المواد (لمشرف المادة)', saveRoles: 'حفظ الأدوار',
      rolesSaved: 'تم حفظ الأدوار.', teacher: 'معلم', gsup: 'مشرف عام', ssup: 'مشرف مادة', admin: 'مدير',
      pickWho: 'المستهدفون — اختر بسهولة', pickHint: 'اختر معلمين، أو صفوفاً/مراحل/أنواعاً/مواد؛ يمكن الجمع والتصفية والبحث.',
      teachers: 'المعلمون', grades: 'المراحل', gradeTypes: 'أنواع الصفوف', classes: 'الفصول', subjects: 'المواد',
      searchTeachers: 'ابحث باسم المعلم…', searchClasses: 'ابحث بالفصل…', selected: 'المختار', clear: 'مسح',
      nonePicked: 'لم يُختر أحد — بطاقة عامة غير موجهة.', reach: 'ستصل إلى {t} معلم في {c} فصل.',
      sessionPreview: 'أيام الحصص القادمة:', noSessions: 'لا توجد حصص مطابقة في الجدول لهذا الاختيار.', needTarget: 'اختر مستهدفاً واحداً على الأقل.',
      requestHint: 'اختر الشخص أو الفريق الذي تريد إرسال الطلب إليه (مثل مسؤول الـ IT).', pickPeople: 'المستلمون',
      savedLocal: 'تم الحفظ على جهازك', savedErr: 'تعذر الحفظ', savedErrSync: 'تم الحفظ محلياً لكن الخادم رفض العملية: {e}',
      archived: 'تمت الأرشفة', error: 'حدث خطأ', requestTitle: 'طلب جديد', reqTo: 'إلى',
      listTodo: 'بالانتظار', listDoing: 'قيد التنفيذ', listDone: 'تم', noTarget: 'غير موجه', yes: 'نعم', no: 'لا',
      members: 'الأعضاء', checkAll: 'المكتمل', noComments: 'لا توجد تعليقات بعد.', targetSummary: 'التوجيه',
      syncedAt: 'آخر مزامنة', offlineEdit: 'تعديلاتك محفوظة وستُرسل تلقائياً عند عودة الاتصال.', serverBusy: 'الخادم مشغول، حاول بعد قليل.',
      monthNames: 'يناير,فبراير,مارس,أبريل,مايو,يونيو,يوليو,أغسطس,سبتمبر,أكتوبر,نوفمبر,ديسمبر',
      dayNames: 'الأحد,الاثنين,الثلاثاء,الأربعاء,الخميس,الجمعة,السبت', todayShort: 'اليوم', tomorrow: 'غداً',
      removePointAsk: 'حذف نقطة المتابعة هذه؟', deleteCard: 'أرشفة', editSaved: 'تم تحديث البطاقة', viewAll: 'عرض الكل',
      changeCode: 'تغيير الكود', more: 'المزيد', noAccess: 'هذا الحساب غير متاح — تحقق من الكود.'
    },
    en: {
      appTitle: 'School Workspace', syncSaved: 'Saved and synced', syncWait: 'changes waiting to sync',
      syncSyncing: 'Syncing…', syncOffline: 'Offline — saved on this device', syncErr: 'Sync issue — tap refresh',
      refresh: 'Refresh', close: 'Close', loading: 'Loading…', noCode: 'Add your teacher code first from Settings.',
      serverOld: 'The server needs an update: add Trello.js and deploy a new version.', loadErr: 'Could not load tasks — check your connection',
      retry: 'Retry', tabMy: 'My Work', tabBoard: 'Board', tabRoutines: 'Routines', tabNotes: 'Notes', tabTeam: 'Team',
      hello: 'Hello {n}', myIntro: 'Everything assigned to you today in one place.', newCard: 'New task', newRequest: 'New request',
      overdue: 'Overdue', today: 'Today', upcoming: 'Upcoming', completed: 'Completed', noMyCards: 'Nothing is assigned to you right now.',
      doneConfirm: 'Some checkpoints are still unchecked. Complete this task anyway?', sentReq: 'Request sent', assignedTo: 'To: {n}',
      markDone: 'Mark done', reopen: 'Reopen', boardSearch: 'Search cards…', all: 'All', mine: 'Mine',
      requests: 'Requests', addCard: 'Add card', noCards: 'No cards here yet.', boardEmpty: 'No cards are visible to you.',
      cardDetails: 'Card details', edit: 'Edit', moveTo: 'Move to', assignees: 'Audience', checkpoints: 'Checkpoints',
      addPoint: 'Add a checkpoint…', editPoint: 'Edit checkpoint', noPoints: 'No checkpoints.', comments: 'Comments',
      addComment: 'Write a comment…', send: 'Send', archive: 'Archive', archiveAsk: 'Archive this card?', due: 'Due',
      noDue: 'No date', createdBy: 'Created by {n}', recurringCard: 'From a routine', requestCard: 'Request', progress: 'Progress',
      pendingBy: 'Pending', doneBy: 'Done', save: 'Save', cancel: 'Cancel', title: 'Title', titlePh: 'Write a clear title…',
      detailsLbl: 'Details (optional)', priority: 'Priority', color: 'Color', labels: 'Labels (comma separated)',
      labelsPh: 'e.g. exam, important', dueTime: 'Due time (optional)', kindTask: 'Task', kindRequest: 'Request',
      prioNormal: 'Normal', prioHigh: 'Important', prioUrgent: 'Urgent', pointsEditor: 'Card checkpoints (teachers tick what they finish)',
      newRoutine: 'New routine', editRoutine: 'Edit routine', noRoutines: 'No routines yet.',
      paused: 'Paused', active: 'Active', pause: 'Pause', resume: 'Resume', archiveRoutineAsk: 'Archive this routine and remove its unstarted cards?',
      schedule: 'Schedule', nextDates: 'Next dates', noDates: 'No upcoming dates with these settings.',
      kindSession: 'On real session days (timetable)', kindWeekdays: 'Every week on selected days', kindOnce: 'One time',
      kindDaily: 'Daily / every N days', kindWeekly: 'Every N weeks', kindMonthly: 'Monthly', every: 'Every', days: 'days',
      weeks: 'weeks', onDate: 'Date', start: 'Start', end: 'End (optional)', time: 'Time (optional)',
      skipBreak: 'Skip Friday and Saturday', sessionHint: 'A card is created only on days when the target teacher actually has a session in the chosen subject/classes.',
      scheduleHint: 'A card is generated automatically for each due day; the same occurrence is never duplicated.', routineSaved: 'Routine saved on your device.',
      pointsTemplate: 'Checkpoints copied into every generated card', none: 'None',
      noNotes: 'No notes for you yet.', newNote: 'New note', noteKind: 'Type', note: 'Note', rule: 'Rule',
      announcement: 'Announcement', pinned: 'Pinned', expires: 'Expires (optional)', noteText: 'Note text', archiveNoteAsk: 'Archive this note?',
      audience: 'Who sees it?', noteSaved: 'Note saved on your device.',
      teamTitle: 'Team overview', openCards: 'Active cards', doneCards: 'Completed', overdueCards: 'Overdue', completion: 'Completion',
      byTeacher: 'Follow-up by teacher', noTeam: 'No team data yet.', roles: 'Roles & supervisors',
      rolesHint: 'Set general supervisor (all subjects in their stages) and subject supervisor (specific subject). Admin comes from the Teacher sheet.',
      role: 'Role', stages: 'Stages (comma separated)', subjects: 'Subjects (for subject supervisor)', saveRoles: 'Save roles',
      rolesSaved: 'Roles saved.', teacher: 'Teacher', gsup: 'General supervisor', ssup: 'Subject supervisor', admin: 'Admin',
      pickWho: 'Audience — pick easily', pickHint: 'Pick teachers, classes, grades, grade types or subjects. Combine, refine and search.',
      teachers: 'Teachers', grades: 'Grades', gradeTypes: 'Grade types', classes: 'Classes', subjects: 'Subjects',
      searchTeachers: 'Search teacher name…', searchClasses: 'Search class…', selected: 'Selected', clear: 'Clear',
      nonePicked: 'Nobody picked — an unassigned general card.', reach: 'Reaches {t} teachers in {c} classes.',
      sessionPreview: 'Upcoming session days:', noSessions: 'No matching timetable sessions for this selection.', needTarget: 'Pick at least one target.',
      requestHint: 'Pick the person or team who should receive the request (for example IT support).', pickPeople: 'Recipients',
      savedLocal: 'Saved on your device', savedErr: 'Could not save', savedErrSync: 'Saved locally, but the server rejected an action: {e}',
      archived: 'Archived', error: 'Something went wrong', requestTitle: 'New request', reqTo: 'To',
      listTodo: 'Waiting', listDoing: 'In progress', listDone: 'Done', noTarget: 'Unassigned', yes: 'Yes', no: 'No',
      members: 'Members', checkAll: 'Completed', noComments: 'No comments yet.', targetSummary: 'Audience',
      syncedAt: 'Last sync', offlineEdit: 'Your edits are saved and will sync automatically when you are back online.', serverBusy: 'Server busy, try again shortly.',
      monthNames: 'January,February,March,April,May,June,July,August,September,October,November,December',
      dayNames: 'Sunday,Monday,Tuesday,Wednesday,Thursday,Friday,Saturday', todayShort: 'Today', tomorrow: 'Tomorrow',
      removePointAsk: 'Delete this checkpoint?', deleteCard: 'Archive', editSaved: 'Card updated', viewAll: 'View all',
      changeCode: 'Change code', more: 'More', noAccess: 'This account is not available — check the code.'
    }
  };
  function tr(k, vars) {
    var d = TR_L[lang()] || TR_L.ar;
    var s = (d[k] != null) ? d[k] : (TR_L.ar[k] != null ? TR_L.ar[k] : k);
    if (vars) Object.keys(vars).forEach(function (kk) { s = s.split('{' + kk + '}').join(String(vars[kk] == null ? '' : vars[kk])); });
    return s;
  }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function $(id) { return document.getElementById(id); }
  function qsa(sel, root) { try { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); } catch (e) { return []; } }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function uid(p) { return (p || 'x') + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function hash(s) { var h = 5381; s = String(s || ''); for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); }
  function nowIso() { try { return new Date().toISOString(); } catch (e) { return String(Date.now()); } }
  function todayStr(d) { d = d || new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseDate(s) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '')); return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12) : null; }
  function addDays(s, n) { var d = parseDate(s); if (!d) return s; d.setDate(d.getDate() + n); return todayStr(d); }
  function diffDays(a, b) { var da = parseDate(a), db = parseDate(b); return (da && db) ? Math.round((db - da) / 86400000) : 0; }
  function uniq(arr) { var seen = {}, out = []; (arr || []).forEach(function (x) { var s = String(x == null ? '' : x).trim(); if (!s) return; var k = s.toLowerCase(); if (seen[k]) return; seen[k] = 1; out.push(s); }); return out; }
  function dayNames() { return tr('dayNames').split(','); }
  function dayName(n) { return dayNames()[n] || ''; }
  function months() { return tr('monthNames').split(','); }
  function fmtDate(ds, withDay) {
    var d = parseDate(ds); if (!d) return ds || '';
    var s = d.getDate() + ' ' + (months()[d.getMonth()] || '');
    if (d.getFullYear() !== new Date().getFullYear()) s += ' ' + d.getFullYear();
    if (withDay) s = dayName(d.getDay()) + ' · ' + s;
    if (ds === todayStr()) s = tr('todayShort') + (withDay ? ' · ' + s : '');
    return s;
  }
  function fmtWhen(iso) {
    if (!iso) return ''; var d = new Date(iso); if (isNaN(d.getTime())) return '';
    try { return d.toLocaleDateString(isAr() ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString(isAr() ? 'ar-EG' : 'en-GB', { hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; }
  }
  function toast(msg, type) {
    var host = $('trToast'), made = false;
    if (!host) {
      host = document.createElement('div'); host.id = 'trToast'; host.className = 'tr-toast';
      document.body.appendChild(host); made = true;
    }
    host.innerHTML = '<div class="' + (type || '') + '">' + esc(msg) + '</div>';
    clearTimeout(toast._t);
    toast._t = setTimeout(function () {
      if (!host) return;
      if (made) { try { host.remove(); } catch (e) {} } else host.innerHTML = '';
    }, 3200);
  }
  function confirmBox(msg) { try { return window.confirm(msg); } catch (e) { return true; } }

  /* ------------------------------------------------------------- IndexedDB */
  function openDB() {
    return new Promise(function (res, rej) {
      if (!window.indexedDB) { rej(new Error('no indexedDB')); return; }
      var r = indexedDB.open(TR_DB, 1);
      r.onupgradeneeded = function () { if (!r.result.objectStoreNames.contains('kv')) r.result.createObjectStore('kv'); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error || new Error('db')); };
    });
  }
  function dbGet(key) {
    return new Promise(function (res) {
      try {
        var tx = T.db.transaction('kv', 'readonly'), rq = tx.objectStore('kv').get(key);
        rq.onsuccess = function () { res(rq.result); }; rq.onerror = function () { res(null); };
      } catch (e) { res(null); }
    });
  }
  function dbPut(obj) {
    return new Promise(function (res) {
      try {
        var tx = T.db.transaction('kv', 'readwrite'), st = tx.objectStore('kv');
        Object.keys(obj).forEach(function (k) { st.put(obj[k], k); });
        tx.oncomplete = function () { res(true); }; tx.onerror = function () { res(false); }; tx.onabort = function () { res(false); };
      } catch (e) { res(false); }
    });
  }
  function mirrorOutbox() {
    try { if (T.code) localStorage.setItem('rls_tr_ob_' + hash(String(T.code).toLowerCase()), JSON.stringify(T.outbox || [])); } catch (e) {}
  }
  function readOutboxMirror() {
    try {
      var s = localStorage.getItem('rls_tr_ob_' + hash(String(T.code).toLowerCase()));
      var a = s ? JSON.parse(s) : null; return Array.isArray(a) ? a : [];
    } catch (e) { return []; }
  }
  function persistNow() {
    if (!T.db || !T.uk || !T.state) return Promise.resolve(false);
    try { localStorage.setItem('rls_tr_last_' + hash(String(T.code).toLowerCase()), String(Date.now())); } catch (e) {}
    mirrorOutbox();
    var o = {}; o[T.uk + 'state'] = T.state; o[T.uk + 'outbox'] = T.outbox;
    return dbPut(o);
  }
  function persistSoon() {
    mirrorOutbox();
    clearTimeout(T.saveTimer);
    T.saveTimer = setTimeout(function () { persistNow(); }, 60);
  }

  /* --------------------------------------------------------------- data helpers */
  function S() { return T.state || (T.state = blankState()); }
  function blankState() {
    return { rev: 0, me: null, data: { staff: [], classes: [], stages: [], types: [], subjects: [], teach: [], lists: [] },
      cards: [], people: [], routines: [], notes: [], comments: [], loaded: false };
  }
  function D() {
    var d = S().data || {};
    if (!d._idx || d._idxRev !== d._stamp) {
      var idx = { staffByLower: {}, classById: {}, teachByTeacher: {}, teachByClass: {} };
      (d.staff || []).forEach(function (s) { idx.staffByLower[String(s.id).toLowerCase()] = s; });
      (d.classes || []).forEach(function (c) { idx.classById[c.id] = c; });
      (d.teach || []).forEach(function (r) {
        (idx.teachByTeacher[String(r[2]).toLowerCase()] = idx.teachByTeacher[String(r[2]).toLowerCase()] || []).push(r);
        (idx.teachByClass[r[0]] = idx.teachByClass[r[0]] || []).push(r);
      });
      d._idx = idx; d._idxRev = d._stamp;
    }
    return d;
  }
  function idx() { return D()._idx; }
  function me() { return S().me; }
  function isAdmin() { var m = me(); return !!m && m.role === 'admin'; }
  function isManager() { var m = me(); return !!m && (m.role === 'admin' || m.role === 'gsup' || m.role === 'ssup'); }
  function staffName(id) { var s = idx().staffByLower[String(id || '').toLowerCase()]; return s ? s.name : id; }
  function listTitle(id) {
    var lists = D().lists || []; for (var i = 0; i < lists.length; i++) if (lists[i].id === id) return lists[i].title;
    var m = { todo: 'listTodo', doing: 'listDoing', done: 'listDone' }; return tr(m[id] || id);
  }
  function rawTargets(t) {
    t = (t && typeof t === 'object') ? t : {};
    var ctx = (t.context && typeof t.context === 'object') ? t.context : {};
    return { users: (t.users || []).slice(), classes: (t.classes || []).slice(), stages: (t.stages || []).slice(),
      types: (t.types || []).slice(), subjects: (t.subjects || []).slice(),
      context: { classes: (ctx.classes || []).slice(), stages: (ctx.stages || []).slice(), types: (ctx.types || []).slice(), subjects: (ctx.subjects || []).slice() } };
  }
  function hasGroup(t) { return !!(t && ((t.classes && t.classes.length) || (t.stages && t.stages.length) || (t.types && t.types.length) || (t.subjects && t.subjects.length))); }
  function teachRowsFor(t, dayNum) {
    var out = [], d = D(), hasG = hasGroup(t), users = {};
    (t.users || []).forEach(function (u) { users[String(u).toLowerCase()] = 1; });
    (d.teach || []).forEach(function (r) {
      var cid = r[0], sub = r[1], tid = r[2], dn = r[3];
      if (dayNum != null && dn !== dayNum) return;
      if (hasG) {
        var cls = idx().classById[cid];
        if (t.classes && t.classes.length && t.classes.indexOf(cid) < 0) return;
        if (t.stages && t.stages.length && !(cls && t.stages.indexOf(cls.level) >= 0)) return;
        if (t.types && t.types.length && !(cls && t.types.indexOf(cls.typeKey) >= 0)) return;
        if (t.subjects && t.subjects.length && t.subjects.indexOf(sub) < 0) return;
      }
      if (t.users && t.users.length && !users[String(tid).toLowerCase()]) return;
      out.push(r);
    });
    return out;
  }
  function resolveTargets(t, dayNum) {
    t = rawTargets(t); var out = [], seen = {}, st = idx().staffByLower;
    function add(id) { var s = st[String(id || '').toLowerCase()]; if (!s || seen[s.id.toLowerCase()]) return; seen[s.id.toLowerCase()] = 1; out.push(s.id); }
    if (hasGroup(t)) teachRowsFor(t, dayNum).forEach(function (r) { add(r[2]); });
    else (t.users || []).forEach(add);
    return out.sort();
  }
  function targetInfo(t) {
    t = rawTargets(t); var ctx = t.context || {};
    var o = { classes: t.classes.length ? t.classes : ctx.classes, stages: t.stages.length ? t.stages : ctx.stages,
      types: t.types.length ? t.types : ctx.types, subjects: t.subjects.length ? t.subjects : ctx.subjects, users: t.users };
    return o;
  }
  function targetLabel(trg) {
    var t = rawTargets(trg), i = targetInfo(t), parts = [];
    if (t.users.length && !hasGroup(t)) parts.push(t.users.slice(0, 3).map(staffName).join(isAr() ? '، ' : ', ') + (t.users.length > 3 ? ' +' + (t.users.length - 3) : ''));
    if (hasGroup(t)) {
      if (t.users.length) parts.push(t.users.slice(0, 2).map(staffName).join(', ') + (t.users.length > 2 ? ' +' + (t.users.length - 2) : ''));
      if (i.stages && i.stages.length) parts.push(i.stages.join(', '));
      if (i.types && i.types.length) parts.push(i.types.map(function (x) { return String(x).replace('_', ' · '); }).join(', '));
      if (i.classes && i.classes.length) parts.push(i.classes.slice(0, 4).join(', ') + (i.classes.length > 4 ? ' +' + (i.classes.length - 4) : ''));
      if (i.subjects && i.subjects.length) parts.push(i.subjects.join(', '));
    }
    if (!parts.length) parts.push(tr('noTarget'));
    return parts.join(' · ');
  }
  function cardAssigneeIds(c) { return resolveTargets(c.targets, null); }
  function cardDone(c) { return String(c.listId) === 'done'; }
  function personOf(cardId, userId) {
    userId = String(userId || '').toLowerCase();
    for (var i = 0; i < S().people.length; i++) {
      var p = S().people[i];
      if (p.cardId === cardId && String(p.userId).toLowerCase() === userId) return p;
    }
    return null;
  }
  function myTick(cardId, itemId) { var m = me(); if (!m) return false; var p = personOf(cardId, m.id); return !!(p && p.ticks && p.ticks[itemId]); }
  function myDone(cardId) { var m = me(); if (!m) return false; var p = personOf(cardId, m.id); return !!(p && p.done); }
  function tickCount(cardId, userId) {
    var c = cardById(cardId); if (!c) return 0;
    var p = personOf(cardId, userId); var n = 0; (c.checklist || []).forEach(function (it) { if (p && p.ticks && p.ticks[it.id]) n++; }); return n;
  }
  function commentsOf(cardId) { return S().comments.filter(function (c) { return c.cardId === cardId; }).sort(function (a, b) { return String(a.createdAt).localeCompare(String(b.createdAt)); }); }
  function cardById(id) { var a = S().cards; for (var i = 0; i < a.length; i++) if (a[i].id === id) return a[i]; return null; }
  function routineById(id) { var a = S().routines; for (var i = 0; i < a.length; i++) if (a[i].id === id) return a[i]; return null; }
  function noteById(id) { var a = S().notes; for (var i = 0; i < a.length; i++) if (a[i].id === id) return a[i]; return null; }
  function activeCards() { return S().cards.filter(function (c) { return !c.archived; }); }
  function myCards() {
    var m = me(); if (!m) return [];
    var mid = m.id.toLowerCase();
    return activeCards().filter(function (c) {
      if (cardAssigneeIds(c).some(function (x) { return x.toLowerCase() === mid; })) return true;
      return c.kind === 'request' && String(c.createdBy).toLowerCase() === mid;
    });
  }
  function pendingCardIds() {
    var o = {}; (T.outbox || []).forEach(function (op) { var d = op.d || {}; if (d.id) o[d.id] = 1; if (d.cardId) o[d.cardId] = 1; if (d.card && d.card.id) o[d.card.id] = 1; }); return o;
  }
  function staffCanEditCard(c) {
    var m = me(); if (!m || !c) return false;
    if (m.role === 'admin') return true;
    if (isManager() && canManageTargets(c.targets)) return true;
    if (c.kind === 'request' && String(c.createdBy).toLowerCase() === m.id.toLowerCase()) return true;
    return false;
  }

  /* ----------------------------------------------------------------- sync */
  function pendingCount() { return (T.outbox || []).length; }
  function statusText() {
    var n = pendingCount();
    if (T.syncing) return tr('syncSyncing');
    if (T.syncStatus === 'error') return tr('syncErr');
    if (!navigator.onLine || T.syncStatus === 'offline') return tr('syncOffline') + (n ? ' · ' + n : '');
    if (n) return n + ' ' + tr('syncWait');
    return tr('syncSaved');
  }
  function renderSync() {
    var el = $('trSync'); if (!el) return;
    var n = pendingCount(), cls = 'tr-sync', txt = statusText();
    if (T.syncing) cls += ' busy'; else if (T.syncStatus === 'error') cls += ' err';
    else if (!navigator.onLine || T.syncStatus === 'offline') cls += ' off';
    el.className = cls; el.innerHTML = '<span class="dot"></span><span>' + esc(txt) + '</span>';
    var tabs = $('trTabs'); if (tabs) { var badge = $('trTabMyN'); if (badge) badge.textContent = String(myCards().filter(function (c) { return !myDone(c.id); }).length); }
  }
  function scheduleSync(delay) {
    if (!T.code) return;
    clearTimeout(T.timer);
    T.timer = setTimeout(function () { syncNow(false); }, delay == null ? 1800 : delay);
    renderSync();
  }
  function mergeById(arr, incoming) {
    if (!Array.isArray(incoming)) return;
    var map = {};
    (arr || []).forEach(function (x, i) { map[x.id] = i; });
    incoming.forEach(function (x) { if (!x || !x.id) return; if (map[x.id] != null) arr[map[x.id]] = x; else { map[x.id] = arr.length; arr.push(x); } });
  }
  function applyDelta(r) {
    var s = S();
    if (r.me) s.me = r.me;
    if (r.data) { r.data._stamp = (D()._stamp || 0) + 1; s.data = r.data; }
    if (r.reset) {
      s.cards = r.cards || []; s.people = r.people || []; s.routines = r.routines || [];
      s.notes = r.notes || []; s.comments = r.comments || [];
      var resetCards = {}; s.cards.forEach(function (c) { resetCards[c.id] = 1; });
      s.comments = s.comments.filter(function (cm) { return resetCards[cm.cardId]; });
    } else {
      var ids = {}; (r.cardIds || []).forEach(function (id) { ids[id] = 1; });
      s.cards = (s.cards || []).filter(function (c) { return ids[c.id]; });
      mergeById(s.cards, r.cards);
      mergeById(s.people, r.people);
      s.people = (s.people || []).filter(function (p) { return ids[p.cardId]; });
      var rids = {}; (r.routineIds || []).forEach(function (id) { rids[id] = 1; });
      s.routines = (s.routines || []).filter(function (x) { return rids[x.id]; }); mergeById(s.routines, r.routines);
      var nids = {}; (r.noteIds || []).forEach(function (id) { nids[id] = 1; });
      s.notes = (s.notes || []).filter(function (x) { return nids[x.id]; }); mergeById(s.notes, r.notes);
      mergeById(s.comments, r.comments);
      var liveCards = {}; (s.cards || []).forEach(function (c) { liveCards[c.id] = 1; });
      s.comments = (s.comments || []).filter(function (cm) { return liveCards[cm.cardId]; });
    }
    s.rev = Number(r.rev) || 0; s.loaded = true; s.today = r.today || todayStr(); s.syncedAt = Date.now();
    /* If a visibility change gave us new ids we do not have yet, ask once for a full snapshot. */
    if (!r.reset) {
      var have = {}; s.cards.forEach(function (c) { have[c.id] = 1; });
      var hr = {}; s.routines.forEach(function (x) { hr[x.id] = 1; });
      var hn = {}; s.notes.forEach(function (x) { hn[x.id] = 1; });
      var miss = (r.cardIds || []).some(function (id) { return !have[id]; }) ||
        (r.routineIds || []).some(function (id) { return !hr[id]; }) ||
        (r.noteIds || []).some(function (id) { return !hn[id]; });
      if (miss) T.needFull = true;
    }
  }
  var syncPromise = null;
  function syncNow(forceFull) {
    if (syncPromise) { T.again = true; return syncPromise; }
    if (!T.code) return Promise.resolve();
    if (T.appOpen && !T.state) {
      /* still loading the local snapshot: wait for it, then sync once */
      var waiting = T.ready;
      if (!waiting) return Promise.resolve();
      return waiting.then(function () {
        if (T.appOpen && T.code && T.state && !syncPromise && !T.syncing) return syncNow(forceFull);
      });
    }
    if (!navigator.onLine) { T.syncStatus = 'offline'; renderSync(); if (T.appOpen) renderBody(); return Promise.resolve(); }
    var code = T.code, seq = T.openSeq;
    T.syncing = true; T.err = ''; renderSync();
    var since = (forceFull || T.needFull) ? 0 : (Number(S().rev) || 0);
    var ops = (T.outbox || []).slice(0, 100);
    T.needFull = false;
    var sentIds = {}; ops.forEach(function (o) { T.inFlight[o.opId] = 1; sentIds[o.opId] = 1; });
    var p = Promise.resolve().then(function () {
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 35000) : null;
      var body = JSON.stringify({ action: 'trellosync', code: code, since: since, ops: ops });
      var url = (typeof notifGasUrl === 'function' ? notifGasUrl() : '') + '?view=notify';
      return fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: body, signal: ctrl ? ctrl.signal : undefined })
        .then(function (res) { return res.json(); })
        .finally(function () { if (timer) clearTimeout(timer); });
    }).then(function (r) {
      if (!r || !r.ok) {
        var msg = (r && r.error) || 'error';
        if (/Unknown action|upgraded/i.test(msg)) msg = tr('serverOld');
        throw new Error(msg);
      }
      var curId = (typeof notifTeacherId === 'function') ? notifTeacherId() : code;
      if (String(curId).trim().toLowerCase() !== String(code).trim().toLowerCase()) {
        /* the saved code changed while this request was in flight: discard the answer */
        if (seq === T.openSeq) { T.again = false; T.inFlight = {}; syncPromise = null; }
        return;
      }
      var sameSession = (seq === T.openSeq);
      var sameUser = String(T.code || '').trim().toLowerCase() === String(code).trim().toLowerCase();
      if (!sameSession && (T.appOpen || !sameUser)) { syncPromise = null; return; }
      /* drop acknowledged (or rejected) operations that were sent; keep newer ones added meanwhile */
      var errs = [];
      (r.results || []).forEach(function (res) { if (res && res.ok === false) errs.push(res.error || 'error'); });
      T.outbox = (T.outbox || []).filter(function (o) { return !sentIds[o.opId]; });
      T.inFlight = {};
      if (sameSession && T.appOpen) {
        applyDelta(r);
        T.syncStatus = 'ok'; T.lastSync = Date.now();
        if (errs.length) {
          /* a rejected op means optimistic local state may differ: take a clean full snapshot */
          T.needFull = true; T.again = true;
          toast(tr('savedErrSync', { e: errs[0] }), 'er');
        }
        if (T.needFull) T.again = true;
        if (T.outbox.length > 100) T.again = true;
        persistNow();
        renderAll();
      } else {
        /* app was closed while syncing: just keep the durable outbox in sync */
        persistNow();
      }
    }).catch(function (e) {
      if (T.appOpen && seq === T.openSeq) {
        T.syncStatus = navigator.onLine ? 'error' : 'offline';
        T.err = String((e && e.message) || e || '');
        T.inFlight = {};
      }
    }).finally(function () {
      if (syncPromise === p) syncPromise = null;
      if (seq === T.openSeq) {
        T.syncing = false;
        if (T.appOpen) { renderSync(); if (!S().loaded) renderBody(); }
      }
      if (T.again && T.appOpen) {
        T.again = false;
        if (seq === T.openSeq) scheduleSync(T.syncStatus === 'error' ? 5000 : 250);
        else syncNow(false);
      }
    });
    syncPromise = p; return p;
  }

  /* ----------------------------------------------------- local op engine */
  function inFlight(opId) { return !!T.inFlight[opId]; }
  function enqueue(t, d, compact) {
    var op = { opId: uid('o'), t: t, d: d, at: Date.now() };
    if (compact) {
      for (var i = T.outbox.length - 1; i >= 0; i--) {
        var old = T.outbox[i]; if (inFlight(old.opId)) continue;
        if (compact(old, op)) { T.outbox[i] = op; persistSoon(); scheduleSync(); return op; }
      }
    }
    T.outbox.push(op);
    if (T.outbox.length > 400) { /* keep order, sync immediately in chunks */ scheduleSync(50); }
    else scheduleSync();
    persistSoon();
    return op;
  }
  function localPerson(cardId, userId, create) {
    var p = personOf(cardId, userId);
    if (!p && create) { p = { cardId: cardId, userId: userId, done: false, doneAt: '', ticks: {}, updatedAt: nowIso(), rev: 0 }; S().people.push(p); }
    return p;
  }
  function localRecompute(card) {
    var ids = cardAssigneeIds(card), total = ids.length, done = 0;
    ids.forEach(function (id) { var p = personOf(card.id, id); if (p && p.done) done++; });
    if (total > 0 && done === total) card.listId = 'done';
    else if (card.listId === 'done') card.listId = 'doing';
  }
  function localSetDone(card, done, userId) {
    userId = userId || (me() && me().id);
    var p = localPerson(card.id, userId, true); p.done = !!done; p.doneAt = done ? nowIso() : ''; p.updatedAt = nowIso();
    localRecompute(card);
  }
  function queueError(localMsg) { /* silent helper for optimistic paths */ }

  function addCardFlow(card) {
    var s = S(), m = me();
    var maxOrder = 0; s.cards.forEach(function (c) { if ((c.order || 0) > maxOrder) maxOrder = c.order || 0; });
    card.order = maxOrder + 1; card.createdBy = m ? m.id : ''; card.createdByName = m ? m.name : '';
    card.createdAt = nowIso(); card.updatedAt = nowIso(); card.archived = false; card.rev = 0;
    card.labels = card.labels || []; card.checklist = card.checklist || []; card.targets = rawTargets(card.targets);
    s.cards.push(card);
    enqueue('card.add', { card: card });
    return card;
  }
  function updateCardFlow(id, patch) {
    var c = cardById(id); if (!c) return;
    Object.keys(patch).forEach(function (k) { c[k] = patch[k]; });
    c.updatedAt = nowIso();
    enqueue('card.update', { id: id, patch: patch }, function (old, op) {
      if (old.t !== 'card.update' || old.d.id !== op.d.id) return false;
      old.d.patch = Object.assign({}, old.d.patch, op.d.patch); old.opId = op.opId; old.at = op.at; return true;
    });
  }
  function moveCardFlow(id, listId) {
    var c = cardById(id); if (!c) return; var m = me(), manager = isManager();
    var ids = cardAssigneeIds(c), now = nowIso();
    if (listId === 'done') {
      if (manager) {
        ids.forEach(function (u) { var p = localPerson(id, u, true); p.done = true; p.doneAt = now; p.updatedAt = now; });
        c.listId = 'done';
      } else localSetDone(c, true, m.id);
    } else if (manager) {
      ids.forEach(function (u) { var p = personOf(id, u); if (p) { p.done = false; p.doneAt = ''; p.updatedAt = now; } });
      c.listId = listId;
    } else {
      var mp = personOf(id, m.id); if (mp && mp.done) { mp.done = false; mp.doneAt = ''; mp.updatedAt = now; }
      c.listId = listId; localRecompute(c);
    }
    c.updatedAt = now;
    enqueue('card.move', { id: id, listId: listId }, function (old, op) {
      if (old.t !== 'card.move' || old.d.id !== op.d.id) return false;
      old.d.listId = op.d.listId; old.opId = op.opId; old.at = op.at; return true;
    });
  }
  function doneCardFlow(id, done) {
    var c = cardById(id); if (!c) return; var m = me(); if (!m) return;
    localSetDone(c, done, m.id);
    enqueue('card.done', { id: id, done: !!done }, function (old, op) {
      if (old.t !== 'card.done' || old.d.id !== op.d.id) return false;
      old.d.done = op.d.done; old.opId = op.opId; old.at = op.at; return true;
    });
  }
  function tickFlow(cardId, itemId, done) {
    var c = cardById(cardId); if (!c) return; var m = me(); if (!m) return;
    var p = localPerson(cardId, m.id, true); p.ticks = p.ticks || {};
    if (done) p.ticks[itemId] = true; else delete p.ticks[itemId];
    if (!done && p.done) { p.done = false; p.doneAt = ''; }
    p.updatedAt = nowIso(); localRecompute(c);
    enqueue('card.tick', { cardId: cardId, itemId: itemId, done: !!done }, function (old, op) {
      if (old.t !== 'card.tick' || old.d.cardId !== op.d.cardId || old.d.itemId !== op.d.itemId) return false;
      old.d.done = op.d.done; old.opId = op.opId; old.at = op.at; return true;
    });
  }
  function checkpointFlow(cardId, action, p) {
    var c = cardById(cardId); if (!c) return; p = p || {};
    c.checklist = c.checklist || [];
    if (action === 'add') {
      c.checklist.push({ id: p.itemId, text: p.text });
      var any = false; var now = nowIso();
      S().people.forEach(function (pp) { if (pp.cardId === cardId && pp.done && !(pp.ticks && pp.ticks[p.itemId])) { pp.done = false; pp.doneAt = ''; pp.updatedAt = now; any = true; } });
      if (any && c.listId === 'done') c.listId = 'doing';
    } else if (action === 'update') { c.checklist.forEach(function (x) { if (x.id === p.itemId) x.text = p.text; }); }
    else if (action === 'del') { c.checklist = c.checklist.filter(function (x) { return x.id !== p.itemId; }); }
    else if (action === 'move') {
      var i = -1; c.checklist.forEach(function (x, ii) { if (x.id === p.itemId) i = ii; });
      if (i >= 0) { var it = c.checklist.splice(i, 1)[0]; c.checklist.splice(Math.max(0, Math.min(c.checklist.length, p.toIndex)), 0, it); }
    }
    c.updatedAt = nowIso();
    enqueue('checkpoint', { cardId: cardId, action: action, itemId: p.itemId, text: p.text, toIndex: p.toIndex });
  }
  function archiveCardFlow(id) {
    var c = cardById(id); if (!c) return;
    c.archived = true; c.updatedAt = nowIso();
    enqueue('card.archive', { id: id });
  }
  function commentFlow(cardId, text) {
    var m = me(); if (!m) return;
    var c = { id: uid('cm'), cardId: cardId, authorId: m.id, authorName: m.name, text: String(text || '').trim(), createdAt: nowIso(), rev: 0 };
    if (!c.text) return;
    S().comments.push(c);
    enqueue('comment.add', { id: c.id, cardId: cardId, text: c.text });
  }
  function addRoutineFlow(r) {
    var m = me(); r.createdBy = m ? m.id : ''; r.createdByName = m ? m.name : ''; r.createdAt = nowIso(); r.updatedAt = nowIso();
    r.paused = false; r.archived = false; r.rev = 0; r.targets = rawTargets(r.targets);
    S().routines.push(r);
    enqueue('routine.add', { routine: r });
  }
  function updateRoutineFlow(id, patch) {
    var r = routineById(id); if (!r) return;
    Object.keys(patch).forEach(function (k) { r[k] = patch[k]; });
    r.updatedAt = nowIso();
    enqueue('routine.update', { id: id, patch: patch }, function (old, op) {
      if (old.t !== 'routine.update' || old.d.id !== op.d.id) return false;
      old.d.patch = Object.assign({}, old.d.patch, op.d.patch); old.opId = op.opId; old.at = op.at; return true;
    });
  }
  function archiveRoutineFlow(id) {
    var r = routineById(id); if (!r) return;
    r.archived = true; r.paused = true; r.updatedAt = nowIso();
    var today = todayStr();
    S().cards.forEach(function (c) {
      if (!c.archived && c.routineId === id && (c.originDate || '') >= today) {
        var anyDone = S().people.some(function (p) { return p.cardId === c.id && p.done; });
        if (!anyDone) c.archived = true;
      }
    });
    enqueue('routine.archive', { id: id });
  }
  function addNoteFlow(n) {
    var m = me(); n.createdBy = m ? m.id : ''; n.createdByName = m ? m.name : ''; n.createdAt = nowIso(); n.archived = false; n.rev = 0; n.targets = rawTargets(n.targets);
    S().notes.push(n);
    enqueue('note.add', { note: n });
  }
  function archiveNoteFlow(id) {
    var n = noteById(id); if (!n) return; n.archived = true; enqueue('note.archive', { id: id });
  }
  function saveRolesFlow(rows) { enqueue('staff.save', { rows: rows }); scheduleSync(400); }

  /* -------------------------------------------------------- sheet manager */
  function layerCount() { return ($('trApp') ? 1 : 0) + qsa('.tr-ov', $('trSheets') || document.body).length; }
  function pushHistoryLayer() {
    if (!T.appOpen || T.histBroken) return;
    try { history.pushState({ tr: 1, d: layerCount() }, ''); } catch (e) { T.histBroken = true; }
  }
  function openSheet(title, bodyHtml, footHtml, opts) {
    opts = opts || {};
    var ov = document.createElement('div'); ov.className = 'tr-ov';
    ov.innerHTML = '<div class="tr-sheet" role="dialog" aria-modal="true" aria-label="' + esc(title) + '">' +
      '<div class="tr-sh-hd"><b>' + esc(title) + '</b>' +
      (opts.headBtn || '') +
      '<button type="button" class="tr-ib tr-x" aria-label="' + esc(tr('close')) + '">✕</button></div>' +
      '<div class="tr-sh-bd">' + bodyHtml + '</div>' +
      (footHtml ? '<div class="tr-sh-ft">' + footHtml + '</div>' : '') + '</div>';
    ($('trSheets') || document.body).appendChild(ov);
    ov.addEventListener('click', function (e) { if (e.target === ov) closeSheet(ov); });
    ov.querySelector('.tr-x').addEventListener('click', function () { closeSheet(ov); });
    T.openSheet = ov;
    ov._onClose = opts.onClose || null;
    pushHistoryLayer();
    ov._hist = !T.histBroken;
    return ov;
  }
  function closeSheet(ov, fromPop) {
    ov = ov || T.openSheet; if (!ov) return;
    var wasTop = (T.openSheet === ov);
    try { if (ov._onClose) ov._onClose(); } catch (e) {}
    try { ov.remove(); } catch (e) {}
    var left = qsa('.tr-ov', $('trSheets') || document.body);
    T.openSheet = left.length ? left[left.length - 1] : null;
    if (ov._cardId && T.openCardId === ov._cardId) { T.openCardId = null; T.editPoint = null; }
    if (!fromPop && ov._hist && wasTop && T.appOpen && !T.histBroken) {
      ov._hist = false;
      try { history.back(); } catch (e) {}
    }
  }

  /* ---------------------------------------------------------- app shell */
  function tabsList() {
    var tabs = [['my', tr('tabMy')], ['board', tr('tabBoard')]];
    if (isManager()) tabs.push(['routines', tr('tabRoutines')]);
    tabs.push(['notes', tr('tabNotes')]);
    if (isManager()) tabs.push(['team', tr('tabTeam')]);
    return tabs;
  }
  function renderTabs() {
    var host = $('trTabs'); if (!host) return;
    var tabs = tabsList(); var ids = tabs.map(function (x) { return x[0]; });
    if (ids.indexOf(T.tab) < 0) T.tab = 'my';
    var openMine = myCards().filter(function (c) { return !myDone(c.id); }).length;
    host.innerHTML = tabs.map(function (t) {
      var n = '';
      if (t[0] === 'my') n = '<span class="n" id="trTabMyN">' + openMine + '</span>';
      else if (t[0] === 'notes') n = '<span class="n">' + S().notes.length + '</span>';
      else if (t[0] === 'routines') n = '<span class="n">' + S().routines.filter(function (r) { return !r.archived && !r.paused; }).length + '</span>';
      return '<button type="button" class="tr-tab' + (T.tab === t[0] ? ' on' : '') + '" data-tab="' + t[0] + '">' + esc(t[1]) + n + '</button>';
    }).join('');
  }
  function errText() {
    var e = String(T.err || '');
    if (/unknown teacher code|not available/i.test(e)) return tr('noAccess');
    if (/failed to fetch|network|abort/i.test(e)) return tr('loadErr');
    return e || tr('loadErr');
  }
  function renderBody() {
    var body = $('trBody'); if (!body) return;
    if (!S().loaded && !(S().data && S().data.lists && S().data.lists.length)) {
      var note = '';
      if (T.syncStatus === 'error') {
        note = '<div style="color:#b91c1c;max-width:520px">' + esc(errText()) + '</div>' +
          '<div class="tr-rowbtns" style="justify-content:center;margin:0"><button type="button" class="tr-btn pri sm" data-act="retry">' + esc(tr('retry')) + '</button>' +
          '<button type="button" class="tr-btn sm" data-change-code="1">' + esc(tr('changeCode')) + '</button></div>';
      } else if (!navigator.onLine || T.syncStatus === 'offline') {
        note = '<div>' + esc(tr('syncOffline')) + '</div>';
      }
      body.innerHTML = '<div class="tr-load">' + (T.syncStatus === 'error' ? '' : '<div class="tr-spin"></div>') +
        '<div>' + esc(tr('loading')) + '</div>' + note + '</div>';
      bindView();
      return;
    }
    var html = '';
    if (T.syncStatus === 'error') {
      html += '<div class="tr-prev bad" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px">' +
        '<span style="flex:1;min-width:150px">' + esc(errText()) + '</span>' +
        '<button type="button" class="tr-btn sm" data-act="retry">' + esc(tr('retry')) + '</button>' +
        '<button type="button" class="tr-btn sm" data-change-code="1">' + esc(tr('changeCode')) + '</button></div>';
    }
    if (T.tab === 'my') html += viewMy();
    else if (T.tab === 'board') html += viewBoard();
    else if (T.tab === 'routines') html += viewRoutines();
    else if (T.tab === 'notes') html += viewNotes();
    else if (T.tab === 'team') html += viewTeam();
    body.innerHTML = '<div class="tr-wrap">' + html + '</div>';
    bindView();
  }
  function renderAll() {
    if (!$('trApp')) return;
    renderTabs(); renderBody(); renderSync();
    refreshOpenSheetAfterSync();
  }
  function switchTab(t) {
    if (T.tab === t && $('trBody')) return;
    T.tab = t;
    var body = $('trBody'); if (body) body.scrollTop = 0;
    renderTabs(); renderBody(); renderSync();
  }
  function refreshOpenSheetAfterSync() {
    if (!T.openCardId) return;
    var ov = T.openSheet;
    if (!ov || ov._cardId !== T.openCardId) return;
    var active = document.activeElement;
    var tag = active && active.tagName ? active.tagName : '';
    var typing = false;
    if (tag === 'TEXTAREA' || tag === 'SELECT') typing = true;
    else if (tag === 'INPUT') { var ty = String(active.type || '').toLowerCase(); typing = (ty !== 'checkbox' && ty !== 'radio' && ty !== 'button'); }
    if (typing) return;
    if (!cardById(T.openCardId) || !activeCards().some(function (c) { return c.id === T.openCardId; })) { closeSheet(ov); return; }
    fillCard(ov, T.openCardId);
  }

  /* ---------------------------------------------------------- My Work */
  function chipPriority(p) {
    if (p === 'urgent') return '<span class="tr-chip ur">' + esc(tr('prioUrgent')) + '</span>';
    if (p === 'high') return '<span class="tr-chip hi">' + esc(tr('prioHigh')) + '</span>';
    return '';
  }
  function myRow(c) {
    var m = me(), mid = m ? m.id.toLowerCase() : '', pend = pendingCardIds();
    var amAssignee = cardAssigneeIds(c).some(function (x) { return x.toLowerCase() === mid; });
    var done = amAssignee ? myDone(c.id) : cardDone(c);
    var total = c.checklist ? c.checklist.length : 0, mine = amAssignee ? tickCount(c.id, m.id) : 0;
    var today = todayStr(), late = c.due && c.due < today && !done;
    var chips = '';
    if (c.kind === 'request') chips += '<span class="tr-chip req">' + esc(tr('requestCard')) + '</span>';
    if (c.routineId) chips += '<span class="tr-chip rou">↻ ' + esc(tr('recurringCard')) + '</span>';
    chips += chipPriority(c.priority);
    if (c.due) chips += '<span class="tr-chip ' + (late ? 'late' : 'due') + '">' + esc(fmtDate(c.due)) + (c.dueTime ? ' · ' + esc(c.dueTime) : '') + '</span>';
    if (total) chips += '<span class="tr-chip ' + (mine === total ? 'dn' : '') + '">✓ ' + mine + '/' + total + '</span>';
    if (c.kind === 'request' && String(c.createdBy).toLowerCase() === mid && !amAssignee) {
      var to = cardAssigneeIds(c).map(staffName).slice(0, 2).join(isAr() ? '، ' : ', ');
      chips += '<span class="tr-chip">' + esc(tr('assignedTo', { n: to })) + '</span>';
    }
    (c.labels || []).slice(0, 2).forEach(function (l) { chips += '<span class="tr-chip">' + esc(l) + '</span>'; });
    return '<div class="tr-mrow' + (done ? ' done' : '') + '" data-open-card="' + esc(c.id) + '" style="border-inline-start-color:' + barColor(c) + '">' +
      (amAssignee
        ? '<button type="button" class="tr-check' + (done ? ' on' : '') + '" data-done-card="' + esc(c.id) + '" aria-label="' + esc(done ? tr('reopen') : tr('markDone')) + '">✓</button>'
        : '<span class="tr-chip req" style="margin-top:5px">' + esc(tr('sentReq')) + '</span>') +
      '<div class="tr-mmain"><div class="tr-mtitle">' + esc(c.title) + (pend[c.id] ? '<span class="tr-pend">' + esc(isAr() ? 'بالانتظار' : 'pending') + '</span>' : '') + '</div>' +
      (c.details ? '<div class="tr-mdesc">' + esc(c.details) + '</div>' : '') +
      '<div class="tr-chips">' + chips + '</div></div></div>';
  }
  function viewMy() {
    var m = me(); if (!m) return '';
    var cards = myCards(), today = todayStr();
    var open = cards.filter(function (c) {
      var amA = cardAssigneeIds(c).some(function (x) { return x.toLowerCase() === m.id.toLowerCase(); });
      var done = amA ? myDone(c.id) : cardDone(c);
      return !done;
    });
    var doneList = cards.filter(function (c) {
      var amA = cardAssigneeIds(c).some(function (x) { return x.toLowerCase() === m.id.toLowerCase(); });
      var done = amA ? myDone(c.id) : cardDone(c);
      return done;
    });
    function sortFn(a, b) { return String(a.due || '9999').localeCompare(String(b.due || '9999')) || (a.order || 0) - (b.order || 0); }
    var over = open.filter(function (c) { return c.due && c.due < today; }).sort(sortFn);
    var tod = open.filter(function (c) { return c.due === today; }).sort(sortFn);
    var up = open.filter(function (c) { return !c.due || c.due > today; }).sort(sortFn);
    var html = '<div class="tr-h2"><span>' + esc(tr('hello', { n: m.name || '' })) + '</span><span class="sp"></span>' +
      (isManager() ? '<button type="button" class="tr-btn pri sm" data-new-card="todo">＋ ' + esc(tr('newCard')) + '</button>' : '') +
      '<button type="button" class="tr-btn soft sm" data-new-request="1">＋ ' + esc(tr('newRequest')) + '</button></div>' +
      '<div class="tr-sub">' + esc(tr('myIntro')) + (!navigator.onLine ? ' ' + esc(tr('offlineEdit')) : '') + '</div>';
    if (!cards.length) html += '<div class="tr-empty">' + esc(tr('noMyCards')) + '</div>';
    if (over.length) html += '<div class="tr-sec" style="color:#b91c1c">' + esc(tr('overdue')) + '<span class="cnt">' + over.length + '</span></div>' + over.map(myRow).join('');
    if (tod.length) html += '<div class="tr-sec">' + esc(tr('today')) + '<span class="cnt">' + tod.length + '</span></div>' + tod.map(myRow).join('');
    if (up.length) html += '<div class="tr-sec">' + esc(tr('upcoming')) + '<span class="cnt">' + up.length + '</span></div>' + up.map(myRow).join('');
    if (doneList.length) html += '<div class="tr-sec">' + esc(tr('completed')) + '<span class="cnt">' + doneList.length + '</span></div>' + doneList.slice(0, 20).map(myRow).join('');
    return html;
  }

  /* ----------------------------------------------------------- Board */
  function colorHex(c) {
    if (c.color) {
      var map = { red: '#ef4444', orange: '#f97316', amber: '#f59e0b', green: '#22c55e', teal: '#14b8a6', blue: '#3b82f6', violet: '#8b5cf6', pink: '#ec4899' };
      if (map[c.color]) return map[c.color];
    }
    if (c.priority === 'urgent') return '#ef4444';
    if (c.priority === 'high') return '#f59e0b';
    if (c.routineId) return '#8b5cf6';
    if (c.kind === 'request') return '#7c3aed';
    var t = rawTargets(c.targets); var subs = (t.subjects || []).concat((t.context && t.context.subjects) || []);
    var arr = ['#3b82f6', '#14b8a6', '#22c55e', '#f97316', '#8b5cf6', '#ec4899', '#0ea5e9'];
    var key = subs[0] || 'x'; var h = 0; for (var i = 0; i < key.length; i++) h = (h + key.charCodeAt(i)) % arr.length;
    return arr[h];
  }
  function barColor(c) { return colorHex(c); }
  function initials(name) {
    var p = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!p.length) return '?'; return (p[0][0] || '') + (p.length > 1 ? (p[p.length - 1][0] || '') : '');
  }
  function boardCardHtml(c) {
    var m = me(), mid = m ? m.id.toLowerCase() : '';
    var ids = cardAssigneeIds(c); var done = cardDone(c);
    var amA = ids.some(function (x) { return x.toLowerCase() === mid; });
    var total = (c.checklist || []).length, mine = amA ? tickCount(c.id, m.id) : 0;
    var late = c.due && c.due < todayStr() && !done;
    var html = '<div class="tr-card' + (done ? ' done' : '') + '" draggable="true" data-open-card="' + esc(c.id) + '" data-card-id="' + esc(c.id) + '">' +
      '<span class="bar" style="background:' + barColor(c) + '"></span><div class="ttl">' + esc(c.title) + '</div><div class="meta">';
    if (c.kind === 'request') html += '<span class="tr-chip req">' + esc(tr('requestCard')) + '</span>';
    if (c.routineId) html += '<span class="tr-chip rou">↻</span>';
    html += chipPriority(c.priority);
    (c.labels || []).slice(0, 2).forEach(function (l) { html += '<span class="tr-chip">' + esc(l) + '</span>'; });
    if (c.due) html += '<span class="tr-chip ' + (late ? 'late' : 'due') + '">' + esc(fmtDate(c.due)) + '</span>';
    if (total) html += '<span class="tr-chip ' + (amA && mine === total ? 'dn' : '') + '">✓ ' + (amA ? mine : '·') + '/' + total + '</span>';
    html += '</div>';
    if (ids.length) {
      html += '<div class="tr-avatars">' + ids.slice(0, 4).map(function (id) { var n = staffName(id); return '<span class="tr-av" title="' + esc(n) + '">' + esc(initials(n)) + '</span>'; }).join('') +
        (ids.length > 4 ? '<span class="tr-av more">+' + (ids.length - 4) + '</span>' : '') + '</div>';
    }
    return html + '</div>';
  }
  function viewBoard() {
    var m = me(), mid = m ? m.id.toLowerCase() : '';
    var q = String(T.boardQ || '').trim().toLowerCase();
    var cards = activeCards().filter(function (c) {
      if (T.boardFilter === 'mine') {
        var mine = cardAssigneeIds(c).some(function (x) { return x.toLowerCase() === mid; }) || String(c.createdBy).toLowerCase() === mid;
        if (!mine) return false;
      } else if (T.boardFilter === 'requests') { if (c.kind !== 'request') return false; }
      if (q) {
        var hay = (c.title + ' ' + c.details + ' ' + (c.labels || []).join(' ') + ' ' + cardAssigneeIds(c).map(staffName).join(' ')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    var lists = (D().lists || []).slice().sort(function (a, b) { return (a.pos || 0) - (b.pos || 0); });
    if (!lists.length) lists = [{ id: 'todo', title: tr('listTodo') }, { id: 'doing', title: tr('listDoing') }, { id: 'done', title: tr('listDone') }];
    var html = '<div class="tr-fbar"><input id="trBoardQ" class="tr-in" type="search" placeholder="' + esc(tr('boardSearch')) + '" value="' + esc(T.boardQ || '') + '">' +
      '<button type="button" class="tr-btn sm" data-board-filter="all" style="' + (T.boardFilter === 'all' ? 'border-color:var(--bl);color:var(--bl)' : '') + '">' + esc(tr('all')) + '</button>' +
      '<button type="button" class="tr-btn sm" data-board-filter="mine" style="' + (T.boardFilter === 'mine' ? 'border-color:var(--bl);color:var(--bl)' : '') + '">' + esc(tr('mine')) + '</button>' +
      '<button type="button" class="tr-btn sm" data-board-filter="requests" style="' + (T.boardFilter === 'requests' ? 'border-color:var(--bl);color:var(--bl)' : '') + '">' + esc(tr('requests')) + '</button></div>';
    if (!activeCards().length) return html + '<div class="tr-empty">' + esc(tr('boardEmpty')) + '</div>';
    html += '<div class="tr-cols">';
    lists.forEach(function (l) {
      var inList = cards.filter(function (c) { return c.listId === l.id; }).sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
      html += '<div class="tr-col" data-list="' + esc(l.id) + '"><div class="tr-col-h"><span>' + esc(l.title) + '</span><span class="cnt tr-badge">' + inList.length + '</span><span class="sp"></span></div>' +
        (inList.length ? inList.map(boardCardHtml).join('') : '<div class="tr-empty" style="padding:14px 4px;font-size:.76rem">' + esc(tr('noCards')) + '</div>') +
        (isManager() ? '<button type="button" class="tr-addcol" data-add-list="' + esc(l.id) + '">＋ ' + esc(tr('addCard')) + '</button>' : '') + '</div>';
    });
    return html + '</div>';
  }
  function bindBoard() {
    var inp = $('trBoardQ'); if (inp) {
      var timer = null;
      inp.addEventListener('input', function () {
        clearTimeout(timer); timer = setTimeout(function () {
          T.boardQ = inp.value; var pos = inp.selectionStart; renderBody();
          var ni = $('trBoardQ'); if (ni) { ni.focus(); try { ni.setSelectionRange(pos, pos); } catch (e) {} }
        }, 180);
      });
    }
    qsa('.tr-col', $('trBody')).forEach(function (col) {
      col.addEventListener('dragover', function (e) { e.preventDefault(); col.classList.add('over'); });
      col.addEventListener('dragleave', function () { col.classList.remove('over'); });
      col.addEventListener('drop', function (e) {
        e.preventDefault(); col.classList.remove('over');
        var id = ''; try { id = e.dataTransfer.getData('text/plain'); } catch (er) {}
        if (id) { moveCardFlow(id, col.getAttribute('data-list')); renderBody(); }
      });
    });
    qsa('.tr-card', $('trBody')).forEach(function (el) {
      el.addEventListener('dragstart', function (e) { try { e.dataTransfer.setData('text/plain', el.getAttribute('data-card-id')); e.dataTransfer.effectAllowed = 'move'; } catch (er) {} });
    });
  }

  /* --------------------------------------------------------- routines */
  function scheduleLabel(sch) {
    sch = sch || {}; var k = sch.kind || 'once';
    if (k === 'session') return '↻ ' + tr('kindSession');
    if (k === 'weekdays') return '↻ ' + tr('kindWeekdays') + ': ' + (sch.weekdays || []).map(dayName).join(isAr() ? '، ' : ', ');
    if (k === 'weekly') return '↻ ' + tr('every') + ' ' + (sch.everyN || 1) + ' ' + tr('weeks') + ' · ' + (sch.weekdays || []).map(dayName).join(isAr() ? '، ' : ', ');
    if (k === 'daily') return '↻ ' + tr('every') + ' ' + (sch.everyN || 1) + ' ' + tr('days');
    if (k === 'monthly') return '↻ ' + tr('kindMonthly') + ' · ' + (sch.start || '');
    return tr('kindOnce') + ' · ' + (sch.date || sch.start || '');
  }
  function schedActive(sch, ds, dobj, t) {
    if (!sch) return false;
    if (sch.start && ds < sch.start) return false;
    if (sch.end && ds > sch.end) return false;
    if (sch.skipBreak && (dobj.getDay() === 5 || dobj.getDay() === 6)) return false;
    if (sch.kind === 'once') return ds === (sch.date || sch.start);
    var diff = diffDays(sch.start || ds, ds); if (diff < 0) return false;
    if (sch.kind === 'daily') return diff % (sch.everyN || 1) === 0;
    if (sch.kind === 'weekdays') return (sch.weekdays || []).indexOf(dobj.getDay()) >= 0;
    if (sch.kind === 'weekly') return diff % (7 * (sch.everyN || 1)) === 0 && (sch.weekdays || []).indexOf(dobj.getDay()) >= 0;
    if (sch.kind === 'monthly') { var st = parseDate(sch.start || ds) || dobj; return dobj.getDate() === Math.min(st.getDate(), 28); }
    if (sch.kind === 'session') return true;
    return false;
  }
  function schedNext(sch, t, count) {
    sch = sch || {}; t = rawTargets(t); var out = [], start = todayStr();
    if (sch.kind === 'once') {
      var od = sch.date || sch.start || '';
      var dobj0 = parseDate(od); if (!dobj0 || od < start) return out;
      if (!schedActive(sch, od, dobj0)) return out;
      var r0 = sch.kind === 'session' ? resolveTargets(t, dobj0.getDay()) : resolveTargets(t);
      if (r0.length) out.push({ date: od, count: r0.length, day: dobj0.getDay() });
      return out;
    }
    for (var i = 0; i < 60 && out.length < (count || 5); i++) {
      var ds = addDays(start, i), dobj = parseDate(ds);
      if (!schedActive(sch, ds, dobj)) continue;
      var roster = sch.kind === 'session' ? resolveTargets(t, dobj.getDay()) : resolveTargets(t);
      if (roster.length) out.push({ date: ds, count: roster.length, day: dobj.getDay() });
    }
    return out;
  }
  function viewRoutines() {
    var list = S().routines.filter(function (r) { return !r.archived; }).sort(function (a, b) {
      if (!!a.paused !== !!b.paused) return a.paused ? 1 : -1; return String(b.updatedAt).localeCompare(String(a.updatedAt));
    });
    var html = '<div class="tr-h2"><span>' + esc(tr('tabRoutines')) + '</span><span class="sp"></span>' +
      '<button type="button" class="tr-btn pri sm" data-new-routine="1">＋ ' + esc(tr('newRoutine')) + '</button></div>' +
      '<div class="tr-sub">' + esc(tr('scheduleHint')) + '</div>';
    if (!list.length) return html + '<div class="tr-empty">' + esc(tr('noRoutines')) + '</div>';
    list.forEach(function (r) {
      var next = r.paused ? [] : schedNext(r.schedule, r.targets, 3);
      var roster = resolveTargets(r.targets, null);
      html += '<div class="tr-rcard' + (r.paused ? ' paused' : '') + '">' +
        '<h4>' + esc(r.title) + '</h4>' +
        (r.details ? '<div class="desc">' + esc(r.details) + '</div>' : '') +
        '<div class="tr-chips"><span class="tr-chip rou">' + esc(scheduleLabel(r.schedule)) + '</span>' +
        (r.paused ? '<span class="tr-chip">' + esc(tr('paused')) + '</span>' : '<span class="tr-chip dn">' + esc(tr('active')) + '</span>') +
        '<span class="tr-chip">' + esc(roster.length) + ' ' + esc(tr('teachers')) + '</span>' +
        ((r.checklist || []).length ? '<span class="tr-chip">✓ ' + r.checklist.length + '</span>' : '') + '</div>' +
        '<div class="tr-meta" style="margin-top:6px">' + esc(targetLabel(r.targets)) + '</div>' +
        '<div class="tr-meta" style="margin-top:4px">' + (next.length ? esc(tr('nextDates')) + ': ' + next.map(function (x) { return esc(dayName(x.day) + ' ' + fmtDate(x.date)); }).join(' · ') : (r.paused ? '' : esc(tr('noDates')))) + '</div>' +
        '<div class="row"><button type="button" class="tr-btn sm" data-edit-routine="' + esc(r.id) + '">✎ ' + esc(tr('edit')) + '</button>' +
        '<button type="button" class="tr-btn sm" data-pause-routine="' + esc(r.id) + '">' + esc(r.paused ? '▶ ' + tr('resume') : '⏸ ' + tr('pause')) + '</button>' +
        '<button type="button" class="tr-btn sm dng" data-archive-routine="' + esc(r.id) + '">' + esc(tr('archive')) + '</button></div></div>';
    });
    return html;
  }

  /* ------------------------------------------------------------ notes */
  function viewNotes() {
    var notes = S().notes.filter(function (n) { return !n.archived; }).sort(function (a, b) {
      if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1; return String(b.createdAt).localeCompare(String(a.createdAt));
    });
    var html = '<div class="tr-h2"><span>' + esc(tr('tabNotes')) + '</span><span class="sp"></span>' +
      (isManager() ? '<button type="button" class="tr-btn pri sm" data-new-note="1">＋ ' + esc(tr('newNote')) + '</button>' : '') + '</div>';
    if (!notes.length) return html + '<div class="tr-empty">' + esc(tr('noNotes')) + '</div>';
    notes.forEach(function (n) {
      var canArch = isAdmin() || String(n.createdBy).toLowerCase() === String(me().id).toLowerCase() || isManager();
      var kindLbl = n.kind === 'rule' ? tr('rule') : n.kind === 'announcement' ? tr('announcement') : tr('note');
      html += '<div class="tr-note ' + esc(n.kind || 'note') + (n.pinned ? ' pinned' : '') + '">' +
        '<div class="tr-chips" style="margin:0 0 5px"><span class="tr-chip">' + esc(kindLbl) + '</span>' +
        (n.pinned ? '<span class="tr-chip due">📌 ' + esc(tr('pinned')) + '</span>' : '') +
        (n.expiresAt ? '<span class="tr-chip">⏳ ' + esc(fmtDate(n.expiresAt)) + '</span>' : '') + '</div>' +
        '<div class="desc">' + esc(n.text) + '</div>' +
        '<div class="row"><span class="tr-meta" style="flex:1">' + esc(n.createdByName || '') + ' · ' + esc(fmtWhen(n.createdAt)) + '<br>' + esc(targetLabel(n.targets)) + '</span>' +
        (canArch ? '<button type="button" class="tr-btn sm dng" data-archive-note="' + esc(n.id) + '">' + esc(tr('archive')) + '</button>' : '') + '</div></div>';
    });
    return html;
  }

  /* ------------------------------------------------------------- team */
  function viewTeam() {
    var m = me(); if (!m) return '';
    var cards = activeCards(), today = todayStr();
    var total = cards.length, done = cards.filter(cardDone).length;
    var over = cards.filter(function (c) { return c.due && c.due < today && !cardDone(c); }).length;
    var pct = total ? Math.round(done * 100 / total) : 0;
    var per = {};
    (D().staff || []).forEach(function (s) { per[s.id.toLowerCase()] = { id: s.id, name: s.name, role: s.role, active: 0, done: 0, overdue: 0, requests: 0 }; });
    cards.forEach(function (c) {
      var ids = cardAssigneeIds(c);
      ids.forEach(function (uid) {
        var k = String(uid).toLowerCase(), p = per[k]; if (!p) return;
        p.active++;
        if (cardDone(c)) p.done++;
        else if (c.due && c.due < today) p.overdue++;
        if (c.kind === 'request') p.requests++;
      });
    });
    var rows = Object.keys(per).map(function (k) { return per[k]; }).filter(function (p) { return p.active > 0; })
      .sort(function (a, b) { return (b.active - b.done) - (a.active - a.done) || b.active - a.active || a.name.localeCompare(b.name); });
    var html = '<div class="tr-h2"><span>' + esc(tr('teamTitle')) + '</span><span class="sp"></span>' +
      (isAdmin() ? '<button type="button" class="tr-btn soft sm" data-roles="1">⚙ ' + esc(tr('roles')) + '</button>' : '') + '</div>' +
      '<div class="tr-stats"><div class="tr-stat"><b>' + total + '</b><span>' + esc(tr('openCards')) + '</span></div>' +
      '<div class="tr-stat"><b style="color:#059669">' + done + '</b><span>' + esc(tr('doneCards')) + '</span></div>' +
      '<div class="tr-stat"><b style="color:#b91c1c">' + over + '</b><span>' + esc(tr('overdueCards')) + '</span></div>' +
      '<div class="tr-stat"><b>' + pct + '%</b><span>' + esc(tr('completion')) + '</span></div></div>' +
      '<div class="tr-sec">' + esc(tr('byTeacher')) + '<span class="cnt">' + rows.length + '</span></div>';
    if (!rows.length) html += '<div class="tr-empty">' + esc(tr('noTeam')) + '</div>';
    rows.forEach(function (p) {
      var pc = p.active ? Math.round(p.done * 100 / p.active) : 0;
      var roleKey = p.role === 'admin' ? 'admin' : p.role === 'gsup' ? 'gsup' : p.role === 'ssup' ? 'ssup' : '';
      html += '<div class="tr-trow"><div class="top"><span class="name">' + esc(p.name) + '</span>' +
        (roleKey ? '<span class="tr-chip">' + esc(tr(roleKey)) + '</span>' : '') +
        '<span class="tr-chip dn">' + p.done + '/' + p.active + '</span>' +
        (p.overdue ? '<span class="tr-chip late">' + p.overdue + ' ' + esc(tr('overdue')) + '</span>' : '') + '</div>' +
        '<div class="tr-bar"><i style="width:' + pc + '%"></i></div></div>';
    });
    return html;
  }

  /* --------------------------------------------------- view events */
  function bindView() {
    var body = $('trBody'); if (!body) return;
    if (T.tab === 'board') bindBoard();
    qsa('[data-new-card]', body).forEach(function (b) { b.addEventListener('click', function () { openComposer({ mode: 'card', listId: b.getAttribute('data-new-card') || 'todo' }); }); });
    qsa('[data-new-request]', body).forEach(function (b) { b.addEventListener('click', function () { openComposer({ mode: 'request' }); }); });
    qsa('[data-add-list]', body).forEach(function (b) { b.addEventListener('click', function () { openComposer({ mode: 'card', listId: b.getAttribute('data-add-list') || 'todo' }); }); });
    qsa('[data-board-filter]', body).forEach(function (b) { b.addEventListener('click', function () { T.boardFilter = b.getAttribute('data-board-filter'); renderBody(); }); });
    qsa('[data-new-routine]', body).forEach(function (b) { b.addEventListener('click', function () { openComposer({ mode: 'routine' }); }); });
    qsa('[data-edit-routine]', body).forEach(function (b) { b.addEventListener('click', function () { openComposer({ mode: 'routine-edit', editId: b.getAttribute('data-edit-routine') }); }); });
    qsa('[data-pause-routine]', body).forEach(function (b) {
      b.addEventListener('click', function () {
        var r = routineById(b.getAttribute('data-pause-routine')); if (!r) return;
        updateRoutineFlow(r.id, { paused: !r.paused }); renderAll();
      });
    });
    qsa('[data-archive-routine]', body).forEach(function (b) {
      b.addEventListener('click', function () {
        if (!confirmBox(tr('archiveRoutineAsk'))) return;
        archiveRoutineFlow(b.getAttribute('data-archive-routine')); renderAll(); toast(tr('archived'), 'ok');
      });
    });
    qsa('[data-new-note]', body).forEach(function (b) { b.addEventListener('click', function () { openComposer({ mode: 'note' }); }); });
    qsa('[data-archive-note]', body).forEach(function (b) {
      b.addEventListener('click', function () {
        if (!confirmBox(tr('archiveNoteAsk'))) return;
        archiveNoteFlow(b.getAttribute('data-archive-note')); renderAll(); toast(tr('archived'), 'ok');
      });
    });
    qsa('[data-roles]', body).forEach(function (b) { b.addEventListener('click', openRolesEditor); });
    qsa('[data-act="retry"]', body).forEach(function (b) {
      b.addEventListener('click', function () { T.err = ''; T.syncStatus = 'idle'; renderAll(); syncNow(true); });
    });
    qsa('[data-change-code]', body).forEach(function (b) {
      b.addEventListener('click', function () {
        closeApp();
        if (typeof teacherCodeDialog === 'function') teacherCodeDialog(function () { trelloOpen(); });
      });
    });
  }

  /* ------------------------------------------------------ audience picker */
  function emptyPick() { return { users: [], classes: [], stages: [], types: [], subjects: [] }; }
  function pickFromTargets(t) {
    t = rawTargets(t || {});
    return { users: t.users.slice(), classes: t.classes.slice(), stages: t.stages.slice(), types: t.types.slice(), subjects: t.subjects.slice() };
  }
  function pickTargets(pick, includeContext) {
    return { users: pick.users.slice(), classes: pick.classes.slice(), stages: pick.stages.slice(), types: pick.types.slice(),
      subjects: pick.subjects.slice(), context: includeContext && includeContext.context ? includeContext.context : { classes: [], stages: [], types: [], subjects: [] } };
  }
  function pickerHtml(pick, opts) {
    opts = opts || {}; var d = D();
    var users = d.staff || [], stages = d.stages || [], types = d.types || [], classes = d.classes || [], subjects = d.subjects || [];
    function sec(kind, title, arr, searchable, searchPh) {
      if (!arr.length) return '';
      var chips = arr.map(function (x) {
        var val = typeof x === 'string' ? x : x.id, lbl = typeof x === 'string' ? x : (x.name || x.id), sub = '';
        if (kind === 'types') lbl = String(x).replace('_', ' · ');
        if (kind === 'classes' && typeof x === 'object') sub = (x.level || '') + (x.type ? ' · ' + x.type : '');
        if (kind === 'users' && typeof x === 'object') sub = x.role && x.role !== 'teacher' ? tr(x.role) : '';
        var on = (pick[kind] || []).indexOf(val) >= 0;
        return '<button type="button" class="tr-pchip' + (on ? ' on' : '') + '" data-pkind="' + kind + '" data-pval="' + esc(val) + '">' + esc(lbl) + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</button>';
      }).join('');
      return '<details' + (searchable ? ' open' : '') + '><summary>' + esc(title) + ' <span class="tr-badge" data-cnt="' + kind + '">' + (pick[kind] || []).length + '</span></summary>' +
        (searchable ? '<input class="tr-in" type="search" data-search="' + kind + '" placeholder="' + esc(searchPh || '') + '">' : '') +
        '<div class="tr-pchips" data-chips="' + kind + '">' + chips + '</div></details>';
    }
    var groups = '';
    if (!opts.peopleOnly) {
      groups += sec('stages', tr('grades'), stages, false);
      groups += sec('types', tr('gradeTypes'), types, false);
      groups += sec('subjects', tr('subjects'), subjects, false);
      groups += sec('classes', tr('classes'), classes, true, tr('searchClasses'));
    }
    groups += sec('users', opts.peopleOnly ? tr('pickPeople') : tr('teachers'), users, true, tr('searchTeachers'));
    return '<div class="tr-pick" id="trPick">' +
      '<div class="tr-lbl">' + esc(opts.peopleOnly ? tr('pickPeople') : tr('pickWho')) + '</div>' +
      '<div class="tr-meta" style="margin:-2px 2px 6px">' + esc(opts.peopleOnly ? tr('requestHint') : tr('pickHint')) + '</div>' +
      '<div class="tr-selchips" data-sel></div>' + groups +
      '<div class="tr-prev" data-prev></div></div>';
  }
  function pickName(kind, val) {
    if (kind === 'users') return staffName(val);
    if (kind === 'types') return String(val).replace('_', ' · ');
    return String(val);
  }
  function updatePicker(root, pick, opts) {
    if (!root) return;
    var sel = root.querySelector('[data-sel]');
    var all = [];
    ['users', 'stages', 'types', 'classes', 'subjects'].forEach(function (k) {
      (pick[k] || []).forEach(function (v) { all.push({ k: k, v: v }); });
    });
    if (sel) sel.innerHTML = all.length
      ? all.map(function (x) { return '<span class="tr-selchip">' + esc(pickName(x.k, x.v)) + '<button type="button" data-prm="' + x.k + '" data-rval="' + esc(x.v) + '" aria-label="remove">×</button></span>'; }).join('') +
        '<button type="button" class="tr-btn sm" data-pclear="1">' + esc(tr('clear')) + '</button>'
      : '<span class="tr-meta">' + esc(tr('selected')) + ': ' + esc(tr('none')) + '</span>';
    ['users', 'stages', 'types', 'classes', 'subjects'].forEach(function (k) {
      var c = root.querySelector('[data-cnt="' + k + '"]'); if (c) c.textContent = String((pick[k] || []).length);
    });
    var prev = root.querySelector('[data-prev]'); if (!prev) return;
    var t = pickTargets(pick), info = targetInfo(t), roster = resolveTargets(t);
    if (!roster.length && !hasGroup(t)) { prev.className = 'tr-prev bad'; prev.textContent = tr('nonePicked'); return; }
    if (!roster.length) { prev.className = 'tr-prev bad'; prev.textContent = tr('noSessions'); return; }
    var clsSet = {};
    if (t.classes.length) t.classes.forEach(function (c) { clsSet[c] = 1; });
    else {
      var rows = hasGroup(t) ? teachRowsFor(t) : (D().teach || []).filter(function (r) { return roster.some(function (u) { return u.toLowerCase() === String(r[2]).toLowerCase(); }); });
      rows.forEach(function (r) { clsSet[r[0]] = 1; });
    }
    var countCls = Object.keys(clsSet).length;
    var html = esc(tr('reach', { t: roster.length, c: countCls }));
    var sk = opts && opts.scheduleKind ? opts.scheduleKind() : '';
    if (sk === 'session') {
      var days = [];
      for (var i = 0; i < 7; i++) {
        var ds = addDays(todayStr(), i), dobj = parseDate(ds), dn = dobj.getDay();
        if (resolveTargets(t, dn).length) days.push(dayName(dn));
      }
      days = uniq(days);
      html += '<br>' + esc(tr('sessionPreview')) + ' ' + (days.length ? esc(days.join(isAr() ? '، ' : ', ')) : esc(tr('noSessions')));
    } else {
      html += '<br>' + esc(roster.slice(0, 6).map(staffName).join(isAr() ? '، ' : ', ')) + (roster.length > 6 ? ' +' + (roster.length - 6) : '');
    }
    prev.className = 'tr-prev'; prev.innerHTML = html;
  }
  function bindPicker(root, pick, opts) {
    if (!root) return;
    opts = opts || {};
    function refresh() { updatePicker(root, pick, opts); if (typeof opts.onChange === 'function') { try { opts.onChange(); } catch (e) {} } }
    root.addEventListener('click', function (e) {
      var t = e.target;
      var rm = t.closest ? t.closest('[data-prm]') : null;
      if (rm) { var k = rm.getAttribute('data-prm'), v = rm.getAttribute('data-rval'); pick[k] = (pick[k] || []).filter(function (x) { return String(x) !== String(v); }); refresh(); return; }
      var cl = t.closest ? t.closest('[data-pclear]') : null;
      if (cl) { pick.users = []; pick.classes = []; pick.stages = []; pick.types = []; pick.subjects = []; qsa('.tr-pchip', root).forEach(function (b) { b.classList.remove('on'); }); refresh(); return; }
      var btn = t.closest ? t.closest('[data-pkind]') : null;
      if (!btn) return;
      var kind = btn.getAttribute('data-pkind'), val = btn.getAttribute('data-pval');
      var arr = pick[kind] || (pick[kind] = []);
      var i = arr.indexOf(val);
      if (i >= 0) { arr.splice(i, 1); btn.classList.remove('on'); }
      else { arr.push(val); btn.classList.add('on'); }
      refresh();
    });
    qsa('input[data-search]', root).forEach(function (inp) {
      inp.addEventListener('input', function () {
        var kind = inp.getAttribute('data-search'), q = inp.value.trim().toLowerCase();
        qsa('.tr-pchip[data-pkind="' + kind + '"]', root).forEach(function (b) {
          if (!q) { b.classList.remove('hide'); return; }
          var txt = (b.textContent + ' ' + b.getAttribute('data-pval')).toLowerCase();
          if (txt.indexOf(q) >= 0) b.classList.remove('hide'); else b.classList.add('hide');
        });
      });
    });
    refresh();
  }

  /* ------------------------------------------------------- composer */
  function chkEditorHtml(items) {
    items = items || [];
    return '<div class="tr-chk-list" data-chklist>' + items.map(function (it) {
      return '<div class="tr-addrow" data-pid="' + esc(it.id) + '"><input class="tr-in" data-ptext maxlength="240" placeholder="' + esc(tr('addPoint')) + '" value="' + esc(it.text) + '"><button type="button" class="del" data-ptdel="1" aria-label="delete">×</button></div>';
    }).join('') + '</div><button type="button" class="tr-btn sm" data-ptadd="1">＋ ' + esc(tr('addPoint')) + '</button>';
  }
  function schedHtml(sch) {
    sch = sch || {};
    var kind = sch.kind || 'session';
    var opts = [['session', tr('kindSession')], ['weekdays', tr('kindWeekdays')], ['weekly', tr('kindWeekly')], ['daily', tr('kindDaily')],
      ['monthly', tr('kindMonthly')], ['once', tr('kindOnce')]];
    var h = '<div class="tr-field"><span>' + esc(tr('schedule')) + '</span><select id="trSchKind" class="tr-in">' +
      opts.map(function (o) { return '<option value="' + o[0] + '"' + (kind === o[0] ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select></div>';
    h += '<div class="tr-dayrow" id="trSchDays" style="margin-bottom:10px">' + [0, 1, 2, 3, 4, 5, 6].map(function (n) {
      return '<button type="button" class="tr-day' + ((sch.weekdays || []).indexOf(n) >= 0 ? ' on' : '') + '" data-day="' + n + '" data-sched-show="weekdays weekly">' + esc(dayName(n)) + '</button>';
    }).join('') + '</div>';
    h += '<div class="tr-grid2" data-sched-show="once"><label class="tr-field"><span>' + esc(tr('onDate')) + '</span><input id="trSchDate" class="tr-in" type="date" value="' + esc(sch.date || todayStr()) + '"></label><div></div></div>';
    h += '<div class="tr-grid2" data-sched-show="daily weekly monthly"><label class="tr-field"><span>' + esc(tr('every')) + '</span><input id="trSchEvery" class="tr-in" type="number" min="1" max="90" value="' + esc(sch.everyN || 1) + '"></label>' +
      '<label class="tr-field"><span>' + esc(tr('time')) + '</span><input id="trSchTime" class="tr-in" type="time" value="' + esc(sch.time || '') + '"></label></div>';
    h += '<div class="tr-grid2" data-sched-show="daily weekdays weekly session monthly"><label class="tr-field"><span>' + esc(tr('start')) + '</span><input id="trSchStart" class="tr-in" type="date" value="' + esc(sch.start || todayStr()) + '"></label>' +
      '<label class="tr-field"><span>' + esc(tr('end')) + '</span><input id="trSchEnd" class="tr-in" type="date" value="' + esc(sch.end || '') + '"></label></div>';
    h += '<label class="tr-chk" data-sched-show="daily weekdays weekly monthly"><input id="trSchSkip" type="checkbox"' + (sch.skipBreak ? ' checked' : '') + '> ' + esc(tr('skipBreak')) + '</label>';
    h += '<div class="tr-meta" data-sched-show="session" style="margin:2px 2px 8px;line-height:1.6">' + esc(tr('sessionHint')) + '</div>';
    h += '<div class="tr-prev" id="trSchPrev" style="margin-top:4px"></div>';
    return '<div class="tr-pick" id="trSchedBox">' + h + '</div>';
  }

  function openComposer(opts) {
    opts = opts || {}; var mode = opts.mode || 'card';
    var isEdit = /-edit$/.test(mode), isRoutine = (mode === 'routine' || mode === 'routine-edit');
    var isNote = mode === 'note', isRequest = mode === 'request';
    var editCard = null, editRoutine = null, editNote = null;
    if (mode === 'card-edit') editCard = cardById(opts.editId);
    if (mode === 'routine-edit') editRoutine = routineById(opts.editId);
    if ((mode === 'card-edit' && !editCard) || (mode === 'routine-edit' && !editRoutine)) { toast(tr('error'), 'er'); return; }
    var pick = emptyPick(), tickState = null;
    var cur = null;
    if (editCard) {
      pick = pickFromTargets(editCard.targets);
      cur = { id: editCard.id, title: editCard.title, details: editCard.details, priority: editCard.priority || 'normal', color: editCard.color || '',
        labels: (editCard.labels || []).join(', '), due: editCard.due || '', dueTime: editCard.dueTime || '', listId: editCard.listId, kind: editCard.kind };
    } else if (isRequest) {
      cur = { id: uid('c'), title: '', details: '', priority: 'normal', color: '', labels: '', due: '', dueTime: '', listId: 'todo', kind: 'request', checklist: [] };
      tickState = 'checklist';
    } else if (isRoutine) {
      if (editRoutine) {
        pick = pickFromTargets(editRoutine.targets);
        cur = { id: editRoutine.id, title: editRoutine.title, details: editRoutine.details, priority: editRoutine.priority || 'normal', color: editRoutine.color || '',
          labels: (editRoutine.labels || []).join(', '), schedule: editRoutine.schedule || {}, paused: editRoutine.paused };
      } else {
        cur = { id: uid('r'), title: '', details: '', priority: 'normal', color: '', labels: '', schedule: { kind: 'session', weekdays: [0, 3], everyN: 1, start: todayStr(), end: '', date: todayStr(), time: '', dueMode: 'eod', skipBreak: false } };
      }
    } else if (isNote) {
      cur = { id: uid('n'), text: '', kind: 'note', pinned: false, expiresAt: '', targets: {} };
    } else {
      cur = { id: uid('c'), title: '', details: '', priority: 'normal', color: '', labels: '', due: '', dueTime: '', listId: opts.listId || 'todo', kind: 'task', checklist: [] };
      tickState = 'checklist';
    }
    var title = isRoutine ? (editRoutine ? tr('editRoutine') : tr('newRoutine')) : isNote ? tr('newNote') : isRequest ? tr('requestTitle') : mode === 'card-edit' ? tr('edit') : (isManager() ? tr('newCard') : tr('newRequest'));
    var reqKind = isRequest || !!(editCard && editCard.kind === 'request');
    var peopleOnly = reqKind && !isManager();
    var colors = ['', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'violet', 'pink'];
    var body = '<div id="trCompose">';
    if (isNote) {
      body += '<label class="tr-field"><span>' + esc(tr('noteText')) + '</span><textarea id="trfText" class="tr-in" maxlength="2000" placeholder="' + esc(tr('noteText')) + '…">' + esc(cur.text || '') + '</textarea></label>' +
        '<div class="tr-grid2"><label class="tr-field"><span>' + esc(tr('noteKind')) + '</span><select id="trfNoteKind" class="tr-in">' +
        [['note', tr('note')], ['rule', tr('rule')], ['announcement', tr('announcement')]].map(function (o) { return '<option value="' + o[0] + '"' + (cur.kind === o[0] ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select></label>' +
        '<label class="tr-field"><span>' + esc(tr('expires')) + '</span><input id="trfExpires" class="tr-in" type="date" value="' + esc(cur.expiresAt || '') + '"></label></div>' +
        '<label class="tr-chk"><input id="trfPinned" type="checkbox"' + (cur.pinned ? ' checked' : '') + '> ' + esc(tr('pinned')) + '</label>' +
        '<div class="tr-sec">' + esc(tr('audience')) + '</div>' + pickerHtml(pick, { peopleOnly: false });
    } else {
      body += '<label class="tr-field"><span>' + esc(tr('title')) + '</span><input id="trfTitle" class="tr-in" maxlength="160" placeholder="' + esc(tr('titlePh')) + '" value="' + esc(cur.title || '') + '"></label>' +
        '<label class="tr-field"><span>' + esc(tr('detailsLbl')) + '</span><textarea id="trfDetails" class="tr-in" maxlength="4000">' + esc(cur.details || '') + '</textarea></label>' +
        '<div class="tr-grid2"><label class="tr-field"><span>' + esc(tr('priority')) + '</span><select id="trfPrio" class="tr-in">' +
        [['normal', tr('prioNormal')], ['high', tr('prioHigh')], ['urgent', tr('prioUrgent')]].map(function (o) { return '<option value="' + o[0] + '"' + (cur.priority === o[0] ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select></label>' +
        '<label class="tr-field"><span>' + esc(tr('color')) + '</span><select id="trfColor" class="tr-in">' + colors.map(function (c) { return '<option value="' + c + '"' + (cur.color === c ? ' selected' : '') + '>' + esc(c ? c : tr('none')) + '</option>'; }).join('') + '</select></label></div>' +
        '<label class="tr-field"><span>' + esc(tr('labels')) + '</span><input id="trfLabels" class="tr-in" placeholder="' + esc(tr('labelsPh')) + '" value="' + esc(cur.labels || '') + '"></label>';
      if (isRoutine) {
        body += schedHtml(cur.schedule) +
          '<div class="tr-sec">' + esc(tr('pointsTemplate')) + '</div>' + chkEditorHtml(editRoutine ? editRoutine.checklist : []) +
          '<div class="tr-sec">' + esc(tr('pickWho')) + '</div>' + pickerHtml(pick, { peopleOnly: false, scheduleKind: function () { return cur.schedule.kind; } });
      } else {
        if (!reqKind) {
          body += '<div class="tr-grid2"><label class="tr-field"><span>' + esc(tr('due')) + '</span><input id="trfDue" class="tr-in" type="date" value="' + esc(cur.due || '') + '"></label>' +
            '<label class="tr-field"><span>' + esc(tr('dueTime')) + '</span><input id="trfDueTime" class="tr-in" type="time" value="' + esc(cur.dueTime || '') + '"></label></div>';
          if (mode === 'card') {
            body += '<label class="tr-field"><span>' + esc(tr('moveTo')) + '</span><select id="trfList" class="tr-in">' + (D().lists || []).map(function (l) { return '<option value="' + esc(l.id) + '"' + (cur.listId === l.id ? ' selected' : '') + '>' + esc(l.title) + '</option>'; }).join('') + '</select></label>';
          }
        }
        if (mode === 'card' || isRequest) body += '<div class="tr-sec">' + esc(tr('pointsEditor')) + '</div>' + chkEditorHtml([]);
        body += '<div class="tr-sec">' + esc(reqKind ? tr('pickPeople') : tr('pickWho')) + '</div>' + pickerHtml(pick, { peopleOnly: peopleOnly });
      }
    }
    body += '</div>';
    var foot = '<button type="button" class="tr-btn" id="trCompCancel">' + esc(tr('cancel')) + '</button><button type="button" class="tr-btn pri" id="trCompSave">' + esc(tr('save')) + '</button>';
    var ov = openSheet(title, body, foot);
    var root = $('trCompose', ov);
    var pickRoot = root.querySelector('#trPick');
    function getSchedule() {
      if (!isRoutine) return null;
      var box = $('trSchedBox', root); if (!box) return cur.schedule;
      var kind = $('trSchKind', box).value;
      var days = qsa('.tr-day.on', box).map(function (b) { return Number(b.getAttribute('data-day')); });
      var date = $('trSchDate', box) ? $('trSchDate', box).value : '';
      var every = $('trSchEvery', box) ? Math.max(1, Math.min(90, Number($('trSchEvery', box).value) || 1)) : 1;
      var time = $('trSchTime', box) ? $('trSchTime', box).value : '';
      var start = $('trSchStart', box) ? $('trSchStart', box).value : todayStr();
      var end = $('trSchEnd', box) ? $('trSchEnd', box).value : '';
      var skip = $('trSchSkip', box) ? $('trSchSkip', box).checked : false;
      if (kind === 'once') { date = date || start; start = date; }
      return { kind: kind, weekdays: (kind === 'weekdays' || kind === 'weekly') ? days : [], everyN: every, date: date || start, start: start || todayStr(), end: end || '',
        time: time || '', dueMode: time ? 'time' : 'eod', skipBreak: skip };
    }
    function updateSchedUI() {
      if (!isRoutine) return;
      var box = $('trSchedBox', root); if (!box) return;
      var kind = $('trSchKind', box).value;
      cur.schedule = getSchedule();
      qsa('[data-sched-show]', box).forEach(function (el) {
        var kinds = (el.getAttribute('data-sched-show') || '').split(/\s+/);
        el.style.display = kinds.indexOf(kind) >= 0 ? '' : 'none';
      });
      var pv = $('trSchPrev', box); if (pv) {
        var nx = schedNext(cur.schedule, pickTargets(pick), 5);
        if (!nx.length) { pv.className = 'tr-prev bad'; pv.textContent = tr('noDates'); }
        else { pv.className = 'tr-prev'; pv.innerHTML = esc(tr('nextDates')) + ': ' + nx.map(function (x) { return esc(dayName(x.day) + ' ' + fmtDate(x.date)) + ' <span style="opacity:.75">(' + x.count + ')</span>'; }).join(' · '); }
      }
    }
    if (isRoutine) {
      var box = $('trSchedBox', root);
      $('trSchKind', box).addEventListener('change', function () { updateSchedUI(); if (pickRoot) updatePicker(pickRoot, pick, { peopleOnly: false, scheduleKind: function () { return getSchedule().kind; } }); });
      qsa('.tr-day', box).forEach(function (b) { b.addEventListener('click', function () { b.classList.toggle('on'); updateSchedUI(); if (pickRoot) updatePicker(pickRoot, pick, { peopleOnly: false, scheduleKind: function () { return getSchedule().kind; } }); }); });
      qsa('input', box).forEach(function (i) { i.addEventListener('input', function () { updateSchedUI(); }); i.addEventListener('change', function () { updateSchedUI(); }); });
    }
    if (pickRoot) {
      bindPicker(pickRoot, pick, {
        peopleOnly: peopleOnly,
        scheduleKind: function () { return isRoutine ? (cur.schedule.kind || 'session') : ''; },
        onChange: function () { if (isRoutine) updateSchedUI(); }
      });
      if (isRoutine) updateSchedUI();
    }
    // checklist editor (cards, requests and routine templates)
    if (!isNote) {
      root.addEventListener('click', function (e) {
        var add = e.target.closest ? e.target.closest('[data-ptadd]') : null;
        if (add) {
          var list = root.querySelector('[data-chklist]');
          var div = document.createElement('div'); div.className = 'tr-addrow';
          div.innerHTML = '<input class="tr-in" data-ptext maxlength="240" placeholder="' + esc(tr('addPoint')) + '"><button type="button" class="del" data-ptdel="1" aria-label="delete">×</button>';
          list.appendChild(div); try { div.querySelector('input').focus(); } catch (er) {}
        }
        var del = e.target.closest ? e.target.closest('[data-ptdel]') : null;
        if (del) { var row = del.closest('.tr-addrow'); if (row) row.remove(); }
      });
    }
    $('trCompCancel', ov).addEventListener('click', function () { closeSheet(ov); });
    $('trCompSave', ov).addEventListener('click', function () {
      var target = pickTargets(pick);
      function readLabels() { return String(($('trfLabels', root) || {}).value || '').split(/[,\u060C]/).map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 12); }
      function readChecklist() {
        var listEl = root.querySelector('[data-chklist]'); if (!listEl) return [];
        var out = [];
        qsa('.tr-addrow', listEl).forEach(function (row) {
          var inp = row.querySelector('input'); var txt = inp ? inp.value.trim() : ''; if (!txt) return;
          out.push({ id: row.getAttribute('data-pid') || uid('p'), text: txt.slice(0, 240) });
        });
        return out;
      }
      if (isNote) {
        var text = String($('trfText', root).value || '').trim();
        if (!text) { toast(tr('noteText'), 'er'); return; }
        if (!hasGroup(target) && !target.users.length) { toast(tr('needTarget'), 'er'); return; }
        addNoteFlow({ id: cur.id, text: text.slice(0, 2000), kind: $('trfNoteKind', root).value, pinned: $('trfPinned', root).checked,
          expiresAt: $('trfExpires', root).value || '', targets: target });
        closeSheet(ov); T.tab = 'notes'; renderAll(); toast(tr('noteSaved'), 'ok'); return;
      }
      var titleV = String($('trfTitle', root).value || '').trim();
      if (!titleV) { toast(tr('title'), 'er'); return; }
      if (isRoutine) {
        var sch = getSchedule();
        if ((sch.kind === 'weekdays' || sch.kind === 'weekly') && !sch.weekdays.length) { toast(tr('schedule'), 'er'); return; }
        if (!hasGroup(target) && !target.users.length) { toast(tr('needTarget'), 'er'); return; }
        var rdata = { title: titleV.slice(0, 160), details: String($('trfDetails', root).value || '').slice(0, 4000), priority: $('trfPrio', root).value,
          color: $('trfColor', root).value, labels: readLabels(), checklist: readChecklist(), targets: target, schedule: sch };
        if (mode === 'routine-edit') updateRoutineFlow(cur.id, rdata); else addRoutineFlow(Object.assign({ id: cur.id }, rdata));
        closeSheet(ov); T.tab = 'routines'; renderAll(); toast(tr('routineSaved'), 'ok'); return;
      }
      var isCardEdit = mode === 'card-edit';
      if (reqKind && !target.users.length) { toast(tr('needTarget'), 'er'); return; }
      if (reqKind && !isManager()) {
        if (hasGroup(target)) { toast(tr('requestHint'), 'er'); return; }
      }
      if (isCardEdit) {
        var patch = { title: titleV.slice(0, 160), details: String($('trfDetails', root).value || '').slice(0, 4000), priority: $('trfPrio', root).value,
          color: $('trfColor', root).value, labels: readLabels(), targets: target };
        if (editCard.kind !== 'request') { patch.due = $('trfDue', root).value || ''; patch.dueTime = $('trfDueTime', root).value || ''; }
        updateCardFlow(cur.id, patch);
        closeSheet(ov); renderAll(); toast(tr('editSaved'), 'ok'); return;
      }
      var card = { id: cur.id, title: titleV.slice(0, 160), details: String($('trfDetails', root).value || '').slice(0, 4000),
        priority: $('trfPrio', root).value, color: $('trfColor', root).value, labels: readLabels(),
        due: isRequest ? '' : ($('trfDue', root) ? $('trfDue', root).value : ''),
        dueTime: isRequest ? '' : ($('trfDueTime', root) ? $('trfDueTime', root).value : ''),
        listId: isRequest ? 'todo' : (($('trfList', root) || {}).value || cur.listId || 'todo'),
        kind: isRequest ? 'request' : 'task', checklist: readChecklist(), targets: target };
      addCardFlow(card);
      closeSheet(ov);
      if (isRequest) T.tab = 'my';
      renderAll(); toast(tr('savedLocal'), 'ok');
    });
  }

  /* ------------------------------------------------------ scope (UI mirror) */
  function canManageTargets(t) {
    var m = me(); if (!m) return false;
    if (m.role === 'admin') return true;
    if (!isManager()) return false;
    t = rawTargets(t); var hasG = hasGroup(t);
    function stageIn(scope, stage) {
      if (!scope || !scope.length || !stage) return true;
      var s = String(stage).toLowerCase();
      for (var i = 0; i < scope.length; i++) {
        var x = String(scope[i]).toLowerCase();
        if (s === x || s.indexOf(x + '-') === 0 || s.indexOf(x + '_') === 0 || s.indexOf(x) === 0) return true;
      }
      return false;
    }
    function subjIn(scope, sub) {
      if (!scope || !scope.length || !sub) return true;
      for (var i = 0; i < scope.length; i++) if (String(scope[i]).toLowerCase() === String(sub).toLowerCase()) return true;
      return false;
    }
    if (m.stages && m.stages.length) {
      for (var i = 0; i < t.stages.length; i++) if (!stageIn(m.stages, t.stages[i])) return false;
      for (var j = 0; j < t.classes.length; j++) { var cls = idx().classById[t.classes[j]]; if (!cls || !stageIn(m.stages, cls.level)) return false; }
      for (var k = 0; k < t.types.length; k++) if (!stageIn(m.stages, String(t.types[k]).split('_')[0])) return false;
    }
    if (m.role === 'ssup') {
      if (t.subjects.length) {
        for (var a = 0; a < t.subjects.length; a++) if (!subjIn(m.subjects || [], t.subjects[a])) return false;
      } else {
        if (!t.users.length) return false;
        var rows = teachRowsFor({ users: t.users, classes: t.classes, stages: t.stages, types: t.types, subjects: [] }, null);
        if (!rows.length) return false;
        var ownSubject = false;
        for (var b = 0; b < rows.length; b++) {
          var tid2 = String(rows[b][2]).toLowerCase();
          if (!t.users.some(function (u) { return String(u).toLowerCase() === tid2; })) continue;
          if (subjIn(m.subjects || [], rows[b][1])) ownSubject = true; else return false;
        }
        if (!ownSubject) return false;
        for (var u = 0; u < t.users.length; u++) {
          var has = rows.some(function (r) { return String(r[2]).toLowerCase() === t.users[u].toLowerCase() && subjIn(m.subjects || [], r[1]); });
          if (!has) return false;
        }
        return true;
      }
    }
    if (hasG) return true;
    var resolved = resolveTargets(t);
    if (!resolved.length) return false;
    for (var p = 0; p < resolved.length; p++) {
      var rid = resolved[p].toLowerCase(), found = false;
      for (var q = 0; q < D().teach.length; q++) {
        var row = D().teach[q];
        if (String(row[2]).toLowerCase() !== rid) continue;
        var c2 = idx().classById[row[0]];
        if (m.stages && m.stages.length && !(c2 && stageIn(m.stages, c2.level))) continue;
        if (m.role === 'ssup' && !subjIn(m.subjects || [], row[1])) continue;
        found = true; break;
      }
      if (!found) return false;
    }
    return true;
  }

  /* -------------------------------------------------- card detail sheet */
  function toggleMyDone(c) {
    var m = me(); if (!m || !c) return;
    var cur = myDone(c.id);
    if (!cur) {
      var total = (c.checklist || []).length, n = tickCount(c.id, m.id);
      if (total && n < total && !confirmBox(tr('doneConfirm'))) return;
    }
    doneCardFlow(c.id, !cur);
  }
  function assigneeStatusHtml(c, ids) {
    if (!ids.length) return '<div class="tr-meta">' + esc(tr('noTarget')) + '</div>';
    var total = (c.checklist || []).length;
    var shown = ids.slice(0, 14);
    var h = '<div style="display:flex;flex-direction:column;gap:6px">' + shown.map(function (id) {
      var p = personOf(c.id, id), n = staffName(id), ticks = 0;
      if (p && p.ticks) (c.checklist || []).forEach(function (it) { if (p.ticks[it.id]) ticks++; });
      return '<div style="display:flex;align-items:center;gap:8px">' +
        '<span class="tr-av">' + esc(initials(n)) + '</span>' +
        '<span style="flex:1;min-width:0;font-weight:800;font-size:.82rem;overflow-wrap:anywhere">' + esc(n) + '</span>' +
        (total ? '<span class="tr-chip' + (ticks === total ? ' dn' : '') + '">✓ ' + ticks + '/' + total + '</span>' : '') +
        (p && p.done ? '<span class="tr-chip dn">' + esc(tr('listDone')) + '</span>' : '') +
        '</div>';
    }).join('') + '</div>';
    if (ids.length > shown.length) h += '<div class="tr-meta" style="margin-top:5px">+' + (ids.length - shown.length) + '</div>';
    return h;
  }
  function pointsHtml(c, canEdit, isAssignee) {
    var items = c.checklist || [];
    var h = '';
    if (!items.length && !canEdit) h += '<div class="tr-meta">' + esc(tr('noPoints')) + '</div>';
    h += '<div class="tr-points">' + items.map(function (it, idx) {
      var ticked = myTick(c.id, it.id);
      var editing = T.editPoint === it.id;
      var tools = '';
      if (canEdit) {
        tools = '<span class="ptools">' +
          (idx > 0 ? '<button type="button" data-cs-pt-up="' + esc(it.id) + '" aria-label="up">↑</button>' : '') +
          (idx < items.length - 1 ? '<button type="button" data-cs-pt-down="' + esc(it.id) + '" aria-label="down">↓</button>' : '') +
          '<button type="button" data-cs-pt-edit="' + esc(it.id) + '" aria-label="' + esc(tr('edit')) + '">✎</button>' +
          '<button type="button" data-cs-pt-del="' + esc(it.id) + '" aria-label="' + esc(tr('archive')) + '">×</button></span>';
      }
      if (editing) {
        return '<div class="tr-point">' +
          '<span class="tx" style="flex:0 0 auto;font-weight:900">✎</span>' +
          '<input class="tr-in" data-cs-pt-input="' + esc(it.id) + '" maxlength="240" value="' + esc(it.text) + '" style="min-height:34px;padding:5px 8px;font-size:.8rem">' +
          '<span class="ptools"><button type="button" data-cs-pt-save="' + esc(it.id) + '" style="width:auto;padding:0 8px;color:#047857">' + esc(tr('save')) + '</button></span></div>';
      }
      return '<div class="tr-point' + (ticked ? ' on' : '') + '">' +
        '<input type="checkbox" data-cs-tick="' + esc(it.id) + '"' + (ticked ? ' checked' : '') + (isAssignee ? '' : ' disabled') + '>' +
        '<span class="tx">' + esc(it.text) + '</span>' + tools + '</div>';
    }).join('') + '</div>';
    if (canEdit) {
      h += '<div class="tr-padd"><input id="trPtNew" class="tr-in" maxlength="240" placeholder="' + esc(tr('addPoint')) + '">' +
        '<button type="button" class="tr-btn pri sm" data-cs-pt-add="1">＋</button></div>';
    }
    return h;
  }
  function commentsHtml(cardId) {
    var cs = commentsOf(cardId);
    if (!cs.length) return '<div class="tr-meta" style="margin-bottom:6px">' + esc(tr('noComments')) + '</div>';
    return cs.map(function (x) {
      return '<div class="tr-cmt"><div class="who"><span>' + esc(x.authorName || staffName(x.authorId)) + '</span><span>' + esc(fmtWhen(x.createdAt)) + '</span></div>' +
        '<div class="tx">' + esc(x.text) + '</div></div>';
    }).join('');
  }
  function fillCard(ov, id) {
    var c = cardById(id); if (!c) { closeSheet(ov, true); return; }
    var m = me(); if (!m || !ov) return;
    var ids = cardAssigneeIds(c), mid = m.id.toLowerCase();
    var isAssignee = ids.some(function (x) { return String(x).toLowerCase() === mid; });
    var canEdit = staffCanEditCard(c);
    var bd = ov.querySelector('.tr-sh-bd'), ft = ov.querySelector('.tr-sh-ft');
    if (!bd) return;
    var keepScroll = bd.scrollTop;
    var mineDone = isAssignee ? myDone(c.id) : cardDone(c);
    var total = (c.checklist || []).length;
    var today = todayStr();
    var chips = '';
    if (c.kind === 'request') chips += '<span class="tr-chip req">' + esc(tr('requestCard')) + '</span>';
    if (c.routineId) chips += '<span class="tr-chip rou">↻ ' + esc(tr('recurringCard')) + '</span>';
    chips += chipPriority(c.priority);
    if (c.due) chips += '<span class="tr-chip ' + (c.due < today && !cardDone(c) ? 'late' : 'due') + '">' + esc(tr('due')) + ': ' + esc(fmtDate(c.due, true)) + (c.dueTime ? ' · ' + esc(c.dueTime) : '') + '</span>';
    if (c.due && c.due < today && !cardDone(c)) chips += '<span class="tr-chip late">' + esc(tr('overdue')) + '</span>';
    (c.labels || []).forEach(function (l) { chips += '<span class="tr-chip">' + esc(l) + '</span>'; });
    var lists = (D().lists || []).slice().sort(function (a, b) { return (a.pos || 0) - (b.pos || 0); });
    if (!lists.length) lists = [{ id: 'todo', title: tr('listTodo') }, { id: 'doing', title: tr('listDoing') }, { id: 'done', title: tr('listDone') }];
    var h = '';
    h += '<div style="border-inline-start:4px solid ' + barColor(c) + ';padding-inline-start:10px;margin-bottom:10px">' +
      '<div style="font-weight:900;font-size:1.05rem;line-height:1.55;overflow-wrap:anywhere">' + esc(c.title) + '</div>' +
      '<div class="tr-chips" style="margin-top:7px">' + chips + '<span class="tr-chip">' + esc(listTitle(c.listId)) + '</span></div></div>';
    if (c.details) h += '<div style="font-size:.86rem;line-height:1.7;white-space:pre-wrap;overflow-wrap:anywhere;margin-bottom:10px">' + esc(c.details) + '</div>';
    h += '<div class="tr-meta" style="margin-bottom:10px">' + esc(tr('createdBy', { n: c.createdByName || staffName(c.createdBy) })) + ' · ' + esc(fmtWhen(c.createdAt)) + '</div>';
    if (canEdit) {
      h += '<div class="tr-rowbtns">' +
        '<button type="button" class="tr-btn sm" data-cs-edit="1">✎ ' + esc(tr('edit')) + '</button>' +
        '<button type="button" class="tr-btn sm dng" data-cs-archive="1">' + esc(tr('archive')) + '</button></div>';
    }
    h += '<div class="tr-sec" style="margin-top:6px">' + esc(tr('targetSummary')) + '</div>' +
      '<div class="tr-meta" style="margin-bottom:7px">' + esc(targetLabel(c.targets)) + '</div>' + assigneeStatusHtml(c, ids);
    h += '<div class="tr-sep"></div>';
    h += '<div class="tr-sec" style="margin-top:0">' + esc(tr('checkpoints')) + (total ? '<span class="cnt">' + total + '</span>' : '') + '</div>';
    h += pointsHtml(c, canEdit, isAssignee);
    if (isAssignee && total) {
      h += '<div class="tr-meta" style="margin-top:2px">' + esc(tr('progress')) + ': ' + tickCount(c.id, m.id) + '/' + total + '</div>';
    }
    h += '<div class="tr-sep"></div>';
    if (isAssignee || isManager()) {
      h += '<div class="tr-sec" style="margin-top:0">' + esc(tr('moveTo')) + '</div><div class="tr-rowbtns">';
      lists.forEach(function (l) {
        if (l.id === c.listId) return;
        h += '<button type="button" class="tr-btn sm' + (l.id === 'done' ? ' ok' : '') + '" data-cs-move="' + esc(l.id) + '">' + esc(l.title) + '</button>';
      });
      h += '</div>';
    }
    h += '<div class="tr-sep"></div>';
    h += '<div class="tr-sec" style="margin-top:0">' + esc(tr('comments')) + '<span class="cnt">' + commentsOf(c.id).length + '</span></div>';
    h += '<div data-cs-comments>' + commentsHtml(c.id) + '</div>';
    h += '<div class="tr-addrow" style="margin-top:6px"><input id="trCmtIn" class="tr-in" maxlength="1500" placeholder="' + esc(tr('addComment')) + '">' +
      '<button type="button" class="tr-btn pri sm" data-cs-cmt-send="1">' + esc(tr('send')) + '</button></div>';
    bd.innerHTML = h;
    bd.scrollTop = keepScroll;
    if (ft) {
      var fh = '';
      if (isAssignee) fh += '<button type="button" class="tr-btn ' + (mineDone ? '' : 'pri') + '" data-cs-done="1">' + esc(mineDone ? '↺ ' + tr('reopen') : '✓ ' + tr('markDone')) + '</button>';
      else if (canEdit && isManager()) {
        if (c.listId === 'done') fh += '<button type="button" class="tr-btn" data-cs-move="doing">' + esc(tr('reopen')) + '</button>';
        else fh += '<button type="button" class="tr-btn ok" data-cs-move="done">' + esc(tr('markDone')) + '</button>';
      }
      fh += '<button type="button" class="tr-btn" data-cs-close="1">' + esc(tr('close')) + '</button>';
      ft.innerHTML = '<div style="display:flex;gap:8px;width:100%">' + fh + '</div>';
    }
  }
  function openCard(id) {
    var c = cardById(id); if (!c) return;
    if (T.openSheet && T.openSheet._cardId === id) { fillCard(T.openSheet, id); return; }
    var ov = openSheet(tr('cardDetails'), '<div data-cs-body></div>', '<div data-cs-foot></div>');
    ov._cardId = id; T.openCardId = id; T.editPoint = null;
    function after() { fillCard(ov, id); renderBody(); renderSync(); }
    function sendComment() {
      var inp = ov.querySelector('#trCmtIn'); if (!inp) return;
      var txt = String(inp.value || '').trim(); if (!txt) return;
      commentFlow(id, txt); fillCard(ov, id);
      var bd = ov.querySelector('.tr-sh-bd'); if (bd) bd.scrollTop = bd.scrollHeight;
      var ni = ov.querySelector('#trCmtIn'); if (ni) { try { ni.focus(); } catch (e) {} }
    }
    function savePoint(itemId) {
      var inp = ov.querySelector('[data-cs-pt-input="' + itemId + '"]'); if (!inp) return;
      var txt = String(inp.value || '').trim();
      if (!txt) { toast(tr('addPoint'), 'er'); try { inp.focus(); } catch (e) {} return; }
      T.editPoint = null; checkpointFlow(id, 'update', { itemId: itemId, text: txt }); after();
    }
    function addPoint() {
      var inp = ov.querySelector('#trPtNew'); if (!inp) return;
      var txt = String(inp.value || '').trim(); if (!txt) return;
      checkpointFlow(id, 'add', { itemId: uid('p'), text: txt }); after();
      var ni = ov.querySelector('#trPtNew'); if (ni) { try { ni.focus(); } catch (e) {} }
    }
    ov.addEventListener('change', function (e) {
      var t = e.target; if (!t || !t.getAttribute) return;
      var itemId = t.getAttribute('data-cs-tick');
      if (itemId) { tickFlow(id, itemId, !!t.checked); after(); }
    });
    ov.addEventListener('click', function (e) {
      var t = e.target; if (!t || !t.closest) return;
      var b = t.closest('[data-cs-close]'); if (b) { closeSheet(ov); return; }
      b = t.closest('[data-cs-edit]'); if (b) { openComposer({ mode: 'card-edit', editId: id }); return; }
      b = t.closest('[data-cs-archive]');
      if (b) {
        if (!confirmBox(tr('archiveAsk'))) return;
        archiveCardFlow(id); closeSheet(ov); renderAll(); toast(tr('archived'), 'ok'); return;
      }
      b = t.closest('[data-cs-pt-edit]');
      if (b) {
        T.editPoint = b.getAttribute('data-cs-pt-edit'); fillCard(ov, id);
        var pi = ov.querySelector('[data-cs-pt-input]'); if (pi) { try { pi.focus(); pi.select(); } catch (e) {} }
        return;
      }
      b = t.closest('[data-cs-pt-save]'); if (b) { savePoint(b.getAttribute('data-cs-pt-save')); return; }
      b = t.closest('[data-cs-pt-del]');
      if (b) {
        var pid = b.getAttribute('data-cs-pt-del');
        if (!confirmBox(tr('removePointAsk'))) return;
        if (T.editPoint === pid) T.editPoint = null;
        checkpointFlow(id, 'del', { itemId: pid }); after(); return;
      }
      b = t.closest('[data-cs-pt-up]');
      if (b) {
        var cu = cardById(id), iu = -1, upId = b.getAttribute('data-cs-pt-up');
        (cu.checklist || []).forEach(function (x, ii) { if (x.id === upId) iu = ii; });
        if (iu > 0) { checkpointFlow(id, 'move', { itemId: upId, toIndex: iu - 1 }); after(); }
        return;
      }
      b = t.closest('[data-cs-pt-down]');
      if (b) {
        var cd = cardById(id), idn = -1, dnId = b.getAttribute('data-cs-pt-down');
        (cd.checklist || []).forEach(function (x, ii) { if (x.id === dnId) idn = ii; });
        if (idn >= 0 && idn < (cd.checklist || []).length - 1) { checkpointFlow(id, 'move', { itemId: dnId, toIndex: idn + 1 }); after(); }
        return;
      }
      b = t.closest('[data-cs-pt-add]'); if (b) { addPoint(); return; }
      b = t.closest('[data-cs-move]');
      if (b) {
        var cc = cardById(id); if (!cc) return;
        var lid = b.getAttribute('data-cs-move');
        if (lid === 'done' && !isManager()) {
          var mm = me(), tt = (cc.checklist || []).length, nn = mm ? tickCount(cc.id, mm.id) : 0;
          if (tt && nn < tt && !confirmBox(tr('doneConfirm'))) return;
          doneCardFlow(id, true);
        } else moveCardFlow(id, lid);
        after(); return;
      }
      b = t.closest('[data-cs-done]');
      if (b) { var c2 = cardById(id); if (c2) { toggleMyDone(c2); after(); } return; }
      b = t.closest('[data-cs-cmt-send]'); if (b) { sendComment(); return; }
    });
    ov.addEventListener('keydown', function (e) {
      var t = e.target; if (!t) return;
      if (t.id === 'trCmtIn' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendComment(); return; }
      if (t.getAttribute && t.getAttribute('data-cs-pt-input') && e.key === 'Enter') { e.preventDefault(); savePoint(t.getAttribute('data-cs-pt-input')); return; }
      if (t.getAttribute && t.getAttribute('data-cs-pt-input') && e.key === 'Escape') { e.stopPropagation(); T.editPoint = null; fillCard(ov, id); return; }
      if (t.id === 'trPtNew' && e.key === 'Enter') { e.preventDefault(); addPoint(); return; }
    });
    fillCard(ov, id);
  }

  /* ------------------------------------------------------ roles editor */
  function splitCsv(v) {
    return String(v == null ? '' : v).split(/[,\u060C]/).map(function (x) { return x.trim(); }).filter(Boolean);
  }
  function openRolesEditor() {
    if (!isAdmin()) return;
    var all = (D().staff || []).filter(function (s) { return s.role !== 'admin'; });
    var stagesList = (D().stages || []), subjectsList = (D().subjects || []);
    var body = '<div class="tr-meta" style="margin-bottom:8px;line-height:1.65">' + esc(tr('rolesHint')) + '</div>' +
      (stagesList.length ? '<div class="tr-meta" style="margin-bottom:4px">' + esc(tr('grades')) + ': ' + esc(stagesList.join(isAr() ? '، ' : ', ')) + '</div>' : '') +
      (subjectsList.length ? '<div class="tr-meta" style="margin-bottom:8px">' + esc(tr('subjects')) + ': ' + esc(subjectsList.slice(0, 40).join(isAr() ? '، ' : ', ')) + '</div>' : '') +
      '<div class="tr-fbar"><input id="trRoleQ" class="tr-in" type="search" placeholder="' + esc(tr('searchTeachers')) + '"></div>' +
      '<div id="trRoleList">' + all.map(function (s) {
        var role = (s.role === 'gsup' || s.role === 'ssup') ? s.role : 'teacher';
        var stg = (s.stages || []).join(', '), sub = (s.subjects || []).join(', ');
        return '<div class="tr-rcard tr-role-row" data-rid="' + esc(s.id) + '" data-name="' + esc(String(s.name + ' ' + s.id).toLowerCase()) + '" style="padding:10px">' +
          '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
          '<b style="flex:1;min-width:120px;font-size:.86rem;overflow-wrap:anywhere">' + esc(s.name) + ' <span class="tr-meta">' + esc(s.id) + '</span></b>' +
          '<select class="tr-in tr-role-sel" style="width:auto;min-height:36px;padding:5px 8px;font-size:.78rem">' +
          [['teacher', tr('teacher')], ['gsup', tr('gsup')], ['ssup', tr('ssup')]].map(function (o) {
            return '<option value="' + o[0] + '"' + (role === o[0] ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
          }).join('') + '</select></div>' +
          '<div class="tr-grid2 tr-role-extra" style="margin-top:8px' + (role === 'teacher' ? ';display:none' : '') + '">' +
          '<label class="tr-field" style="margin:0"><span>' + esc(tr('stages')) + '</span><input class="tr-in tr-role-stages" style="min-height:36px;padding:6px 9px;font-size:.78rem" value="' + esc(stg) + '" placeholder="' + esc(stagesList.slice(0, 3).join(', ')) + '"></label>' +
          '<label class="tr-field tr-role-subwrap" style="margin:0' + (role === 'ssup' ? '' : ';display:none') + '"><span>' + esc(tr('subjects')) + '</span><input class="tr-in tr-role-subjects" style="min-height:36px;padding:6px 9px;font-size:.78rem" value="' + esc(sub) + '" placeholder="' + esc(subjectsList.slice(0, 3).join(', ')) + '"></label>' +
          '</div></div>';
      }).join('') + '</div>';
    var ov = openSheet(tr('roles'), body, '<button type="button" class="tr-btn" id="trRoleCancel">' + esc(tr('cancel')) + '</button><button type="button" class="tr-btn pri" id="trRoleSave">' + esc(tr('saveRoles')) + '</button>');
    var q = $('trRoleQ', ov);
    if (q) q.addEventListener('input', function () {
      var v = q.value.trim().toLowerCase();
      qsa('.tr-role-row', ov).forEach(function (row) {
        var nm = row.getAttribute('data-name') || '';
        row.style.display = (!v || nm.indexOf(v) >= 0) ? '' : 'none';
      });
    });
    ov.addEventListener('change', function (e) {
      var t = e.target; if (!t || !t.classList || !t.classList.contains('tr-role-sel')) return;
      var row = t.closest('.tr-role-row'); if (!row) return;
      var role = t.value;
      var extra = row.querySelector('.tr-role-extra'); if (extra) extra.style.display = role === 'teacher' ? 'none' : '';
      var subw = row.querySelector('.tr-role-subwrap'); if (subw) subw.style.display = role === 'ssup' ? '' : 'none';
    });
    $('trRoleCancel', ov).addEventListener('click', function () { closeSheet(ov); });
    $('trRoleSave', ov).addEventListener('click', function () {
      var rows = [], newMap = {};
      qsa('.tr-role-row', ov).forEach(function (row) {
        var id = row.getAttribute('data-rid');
        var role = row.querySelector('.tr-role-sel').value;
        var stg = (row.querySelector('.tr-role-stages') || {}).value || '';
        var sub = role === 'ssup' ? ((row.querySelector('.tr-role-subjects') || {}).value || '') : '';
        newMap[String(id).toLowerCase()] = { role: role, stages: splitCsv(stg), subjects: splitCsv(sub) };
        if (role === 'gsup' || role === 'ssup') rows.push({ id: id, taskRole: role, stages: stg, subjects: sub });
      });
      var d = S().data;
      (d.staff || []).forEach(function (s) {
        if (s.role === 'admin') return;
        var nm = newMap[String(s.id).toLowerCase()]; if (!nm) return;
        s.role = nm.role; s.stages = nm.stages; s.subjects = nm.subjects;
      });
      d._stamp = (d._stamp || 0) + 1;
      saveRolesFlow(rows);
      closeSheet(ov); renderAll(); toast(tr('rolesSaved'), 'ok');
    });
  }

  /* ------------------------------------------------------- app lifecycle */
  function buildApp() {
    var old = $('trApp'); if (old) { try { old.remove(); } catch (e) {} }
    var fs = document.createElement('div');
    fs.id = TR_APP_ID; fs.className = 'tr-app'; fs.setAttribute('role', 'dialog'); fs.setAttribute('aria-modal', 'true');
    fs.setAttribute('aria-label', tr('appTitle'));
    fs.innerHTML =
      '<div class="tr-hd">' +
        '<button type="button" class="tr-ib" id="trBack" aria-label="' + esc(tr('close')) + '" title="' + esc(tr('close')) + '">' + (isAr() ? '→' : '←') + '</button>' +
        '<div class="tr-hd-t"><b>' + esc(tr('appTitle')) + '</b><span class="tr-sync" id="trSync"></span></div>' +
        '<button type="button" class="tr-ib" id="trRefresh" aria-label="' + esc(tr('refresh')) + '" title="' + esc(tr('refresh')) + '">⟳</button>' +
      '</div>' +
      '<div class="tr-tabs" id="trTabs"></div>' +
      '<div class="tr-body" id="trBody"></div>' +
      '<div id="trSheets"></div>' +
      '<div class="tr-toast" id="trToast" aria-live="polite"></div>';
    document.body.appendChild(fs);
    $('trBack').addEventListener('click', closeApp);
    $('trRefresh').addEventListener('click', function () {
      if (T.syncing) return;
      T.err = ''; T.syncStatus = 'idle'; renderSync();
      if (!navigator.onLine) { T.syncStatus = 'offline'; renderSync(); renderBody(); return; }
      syncNow(false);
    });
    $('trTabs').addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('[data-tab]') : null;
      if (b) switchTab(b.getAttribute('data-tab'));
    });
    var bodyEl = $('trBody');
    bodyEl.addEventListener('click', function (e) {
      var t = e.target; if (!t || !t.closest) return;
      var doneBtn = t.closest('[data-done-card]');
      if (doneBtn) {
        e.preventDefault(); e.stopPropagation();
        var c = cardById(doneBtn.getAttribute('data-done-card'));
        if (c) { toggleMyDone(c); renderAll(); }
        return;
      }
      var openEl = t.closest('[data-open-card]');
      if (openEl) openCard(openEl.getAttribute('data-open-card'));
    });
  }
  function closeSheetSilent(ov) {
    try { if (ov._onClose) ov._onClose(); } catch (e) {}
    try { ov.remove(); } catch (e) {}
  }
  function closeAppDom() {
    if (!T.appOpen) return;
    T.appOpen = false; T.openSeq = (T.openSeq || 0) + 1;
    clearTimeout(T.timer);
    var host = $('trSheets');
    if (host) qsa('.tr-ov', host).forEach(closeSheetSilent);
    var app = $('trApp'); if (app) { try { app.remove(); } catch (e) {} }
    try { document.body.style.overflow = T.prevOverflow || ''; } catch (e) {}
    T.openSheet = null; T.openCardId = null; T.editPoint = null;
    try { persistNow(); } catch (e) {}
  }
  function closeApp() {
    if (!T.appOpen) return;
    var layers = layerCount();
    closeAppDom();
    if (!T.histBroken) { try { history.go(-layers); } catch (e) {} }
  }
  function trelloOpen() {
    if (T.appOpen) return;
    var code = (typeof notifTeacherId === 'function') ? String(notifTeacherId() || '').trim() : '';
    if (!code) {
      if (typeof teacherCodeDialog === 'function') teacherCodeDialog(function () { trelloOpen(); });
      else toast(tr('noCode'), 'er');
      return;
    }
    openApp(code);
  }
  function openApp(code) {
    if (T.appOpen) return;
    T.appOpen = true; T.openSeq = (T.openSeq || 0) + 1;
    T.code = code; T.state = null; T.outbox = []; T.ready = null; T.syncing = false; T.syncStatus = 'idle'; T.err = '';
    T.needFull = false; T.again = false; T.inFlight = {}; T.openSheet = null; T.openCardId = null; T.editPoint = null;
    T.boardQ = ''; T.boardFilter = 'all'; T.histBroken = false; T.lastSync = 0; T.tab = 'my';
    clearTimeout(T.timer); clearTimeout(T.saveTimer);
    T.uk = 'u' + hash(String(code).toLowerCase()) + ':';
    try { T.prevOverflow = document.body.style.overflow || ''; document.body.style.overflow = 'hidden'; } catch (e) {}
    buildApp();
    if (!T.histBroken) { try { history.pushState({ tr: 1, d: 1 }, ''); } catch (e) { T.histBroken = true; } }
    var seq = T.openSeq;
    var ready = openDB().then(function (db) {
      T.db = db; return Promise.all([dbGet(T.uk + 'state'), dbGet(T.uk + 'outbox')]);
    }).catch(function () { return [null, null]; }).then(function (res) {
      if (!T.appOpen || seq !== T.openSeq) return;
      var st = (res[0] && typeof res[0] === 'object') ? res[0] : null;
      if (st && !st.data) st.data = blankState().data;
      T.state = st;
      T.outbox = Array.isArray(res[1]) ? res[1] : [];
      var mirror = readOutboxMirror();
      if (mirror.length) {
        var have = {}; T.outbox.forEach(function (o) { if (o && o.opId) have[o.opId] = 1; });
        mirror.forEach(function (o) { if (o && o.opId && !have[o.opId]) { T.outbox.push(o); have[o.opId] = 1; } });
      }
      renderAll();
      if (navigator.onLine) syncNow(false);
      else { T.syncStatus = 'offline'; renderAll(); }
    });
    T.ready = ready;
  }

  /* ------------------------------------------------ global sync lifecycle */
  window.addEventListener('popstate', function (e) {
    if (!T.appOpen) return;
    var st = e.state;
    var d = (st && st.tr) ? Math.max(1, Number(st.d) || 1) : 0;
    if (d <= 0) { closeAppDom(); return; }
    var want = d - 1, guard = 0;
    while (qsa('.tr-ov', $('trSheets') || document.body).length > want && guard++ < 30) {
      var list = qsa('.tr-ov', $('trSheets') || document.body);
      closeSheet(list[list.length - 1], true);
    }
  });
  document.addEventListener('keydown', function (e) {
    if (!T.appOpen) return;
    if (e.key === 'Escape') {
      var host = $('trSheets');
      var list = host ? qsa('.tr-ov', host) : [];
      if (list.length) { e.preventDefault(); closeSheet(list[list.length - 1]); }
      else { e.preventDefault(); closeApp(); }
    }
  });
  window.addEventListener('online', function () {
    if (!T.appOpen) return;
    T.syncStatus = 'idle'; renderSync(); syncNow(false);
  });
  window.addEventListener('offline', function () {
    if (!T.appOpen) return;
    T.syncStatus = 'offline'; renderSync(); renderBody();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible' || !T.appOpen) return;
    if (!navigator.onLine) return;
    if (pendingCount() || Date.now() - (T.lastSync || 0) > 180000) syncNow(false);
  });
  window.addEventListener('focus', function () {
    if (!T.appOpen || !navigator.onLine || T.syncing) return;
    if (Date.now() - (T.lastSync || 0) > 180000) syncNow(false);
  });
  window.addEventListener('pagehide', function () { if (T.appOpen) { try { persistNow(); } catch (e) {} } });
  window.addEventListener('beforeunload', function () { if (T.appOpen) mirrorOutbox(); });

  /* intercept the old tasks button (capture phase) so the legacy UI is unreachable */
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('#tasksBtn') : null;
    if (!t) return;
    e.preventDefault(); e.stopPropagation();
    trelloOpen();
  }, true);

  window.trelloTasksOpen = trelloOpen;
  try { window.tasksOpen = trelloOpen; } catch (e) {}
})();
