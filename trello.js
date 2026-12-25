/* ============================================================================
 * CALE Trello workspace — PWA module v5.1.1
 * Local-first (IndexedDB + durable outbox), batched revision sync, no polling.
 * Backend: Apps Script Trello.js (actions: trellosync, trelloarchive, trellolibrary)
 * ========================================================================== */
(function () {
  'use strict';

  var TR_DB = 'cale-trello-v1';
  var TR_APP_ID = 'trApp';
  var T = {
    db: null, code: '', uk: '', state: null, outbox: [], tab: 'my', syncing: false, again: false,
    timer: null, saveTimer: null, syncStatus: 'idle', err: '', inFlight: {}, openSheet: null, openCardId: null,
    boardQ: '', boardFilter: 'all', boardCol: 'todo', boardTags: [], boardTagMode: 'all',
    myQ: '', myTags: [], myTagMode: 'all',
    routineQ: '', routineTags: [], routineTagMode: 'all',
    listeners: [], refreshing: false, lastSync: 0, teamScroll: 0, needFull: false,
    teamQ: '', teamStatus: 'all', teamStage: 'all', teamSubject: 'all', teamSort: 'progress',
    teamTags: [], teamTagMode: 'all', teamOpen: null, teamLower: false, teamLowerData: null, teamLowerLoading: false, teamLowerErr: '',
    library: null,
    archive: null, archiveQ: '', archiveTags: [], archiveTagMode: 'all', archiveAssignee: '', archiveFrom: '', archiveTo: '', archiveLower: false,
    pauseId: null, switchTabAfter: null, composeDraft: null
  };

  function lang() { try { return (typeof LANG !== 'undefined' && LANG === 'en') ? 'en' : 'ar'; } catch (e) { return 'ar'; } }
  function isAr() { return lang() === 'ar'; }

  var TR_L = {
    ar: {
      appTitle: 'مساحة العمل المدرسية', syncSaved: 'محفوظ ومتزامن', syncWait: 'تغييرات بانتظار المزامنة',
      syncSyncing: 'جارٍ المزامنة…', syncOffline: 'غير متصل — محفوظ على الجهاز', syncErr: 'تعذرت المزامنة — اضغط تحديث',
      refresh: 'تحديث', close: 'إغلاق', loading: 'جارٍ التحميل…', noCode: 'أضف كود المعلم أولاً من الإعدادات.',
      serverOld: 'الخادم يحتاج تحديثاً: أضف Trello.js ثم انشر نسخة جديدة.', loadErr: 'تعذر تحميل المهام — تحقق من الاتصال',
      retry: 'إعادة المحاولة', tabMy: 'مهامي', tabBoard: 'اللوحة', tabRoutines: 'المهام المتكررة', tabNotes: 'الملاحظات', tabTeam: 'الفريق', tabLibrary: 'المكتبة',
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
      detailsLbl: 'التفاصيل (اختياري)', priority: 'الأولوية', color: 'اللون', labels: 'الوسوم', tags: 'الوسوم',
      labelsPh: 'مثال: امتحان، مهم', tagsPh: 'أضف وسماً ثم اضغط Enter…', tagsHint: 'حتى 12 وسماً — اكتب واسحب من المقترحات',
      dueTime: 'وقت الاستحقاق (اختياري)', kindTask: 'مهمة', kindRequest: 'طلب',
      prioNormal: 'عادية', prioHigh: 'مهمة', prioUrgent: 'عاجلة', pointsEditor: 'نقاط متابعة للبطاقة (المعلم يعلّم ما أنجزه)',
      newRoutine: 'مهمة متكررة جديدة', editRoutine: 'تعديل المهمة المتكررة', noRoutines: 'لا توجد مهام متكررة بعد.',
      paused: 'متوقفة', active: 'نشطة', pause: 'إيقاف مؤقت', resume: 'تشغيل', archiveRoutineAsk: 'أرشفة هذه المهمة المتكررة وإلغاء بطاقاتها غير المبدوءة؟',
      schedule: 'التكرار', nextDates: 'المواعيد القادمة', noDates: 'لا توجد مواعيد قادمة بهذه الإعدادات.',
      kindSession: 'أيام الحصص الفعلية (من الجدول)', kindWeekdays: 'كل أسبوع أيام محددة', kindOnce: 'مرة واحدة',
      kindDaily: 'يومياً / كل عدد أيام', kindWeekly: 'كل عدد أسابيع', kindMonthly: 'شهرياً', every: 'كل', days: 'يوم',
      weeks: 'أسبوع', onDate: 'التاريخ', start: 'البداية', end: 'النهاية (اختياري)', time: 'الوقت (اختياري)',
      skipBreak: 'تجاهل الجمعة والسبت', sessionHint: 'تُنشأ البطاقة فقط في الأيام التي يكون فيها للمعلم المستهدف حصة فعلية بالمادة/الفصول المختارة.',
      scheduleHint: 'ستُولد بطاقة تلقائياً لكل يوم مستحق، ولا تتكرر البطاقة نفسها. تتبع البطاقات أيام العمل الرسمية للفصول/المراحل المستهدفة وتتخطى العطلات.',
      routineSaved: 'تم حفظ المهمة المتكررة على جهازك.',
      pointsTemplate: 'نقاط المتابعة التي ستُنسخ لكل بطاقة', none: 'بدون',
      noNotes: 'لا توجد ملاحظات موجهة إليك.', newNote: 'ملاحظة جديدة', noteKind: 'النوع', note: 'ملاحظة', rule: 'قاعدة',
      announcement: 'إعلان', pinned: 'مثبتة', expires: 'تنتهي في (اختياري)', noteText: 'نص الملاحظة', archiveNoteAsk: 'أرشفة هذه الملاحظة؟',
      audience: 'من يراها؟', noteSaved: 'تم حفظ الملاحظة على جهازك.',
      teamTitle: 'نظرة عامة على الفريق', openCards: 'بطاقات نشطة', doneCards: 'مكتملة', overdueCards: 'متأخرة', completion: 'نسبة الإنجاز',
      byTeacher: 'المتابعة حسب المعلم', noTeam: 'لا توجد بيانات فريق بعد.', roles: 'الأدوار والمشرفون',
      rolesHint: 'حدد المشرف العام (كل المواد في مراحله) ومشرف المادة (مادة محددة ومراحلها). المدير يأتي من شيت Teacher.',
      role: 'الدور', stages: 'المراحل (مفصولة بفاصلة)', subjects: 'المواد (لمشرف المادة — أسماء أو مفصولة بفاصلة)', saveRoles: 'حفظ الأدوار',
      rolesSaved: 'تم حفظ الأدوار.', teacher: 'معلم', gsup: 'مشرف عام', ssup: 'مشرف مادة', admin: 'مدير',
      pickWho: 'المستهدفون — اختر بسهولة', pickHint: 'اختر معلمين أو مجموعات أو صفوفاً/مراحل/أنواعاً/مواد؛ يمكن الجمع والتصفية والبحث.',
      teachers: 'المعلمون', grades: 'المراحل', gradeTypes: 'أنواع الصفوف', classes: 'الفصول', subjects: 'المواد', groups: 'المجموعات',
      searchTeachers: 'ابحث باسم المعلم…', searchClasses: 'ابحث بالفصل…', searchGroups: 'ابحث في المجموعات…', selected: 'المختار', clear: 'مسح',
      nonePicked: 'لم يُختر أحد — بطاقة عامة غير موجهة.', reach: 'ستصل إلى {t} معلم في {c} فصل.',
      sessionPreview: 'أيام الحصص القادمة:', noSessions: 'لا توجد حصص مطابقة في الجدول لهذا الاختيار.', needTarget: 'اختر مستهدفاً واحداً على الأقل.',
      requestHint: 'اختر جهة الطلب المعتمدة من المجموعات المتاحة.', pickPeople: 'جهة الطلب',
      noRequestGroups: 'لا توجد جهات طلب متاحة حالياً. تواصل مع الإدارة.', needRequestGroup: 'اختر جهة طلب من القائمة.',
      savedLocal: 'تم الحفظ على جهازك', savedErr: 'تعذر الحفظ', savedErrSync: 'تم الحفظ محلياً لكن الخادم رفض العملية: {e}',
      archived: 'تمت الأرشفة', error: 'حدث خطأ', requestTitle: 'طلب جديد', reqTo: 'إلى',
      listTodo: 'بالانتظار', listDoing: 'قيد التنفيذ', listDone: 'تم', noTarget: 'غير موجه', yes: 'نعم', no: 'لا',
      members: 'الأعضاء', checkAll: 'المكتمل', noComments: 'لا توجد تعليقات بعد.', targetSummary: 'التوجيه',
      syncedAt: 'آخر مزامنة', offlineEdit: 'تعديلاتك محفوظة وستُرسل تلقائياً عند عودة الاتصال.', serverBusy: 'الخادم مشغول، حاول بعد قليل.',
      monthNames: 'يناير,فبراير,مارس,أبريل,مايو,يونيو,يوليو,أغسطس,سبتمبر,أكتوبر,نوفمبر,ديسمبر',
      dayNames: 'الأحد,الاثنين,الثلاثاء,الأربعاء,الخميس,الجمعة,السبت', todayShort: 'اليوم', tomorrow: 'غداً',
      removePointAsk: 'حذف نقطة المتابعة هذه؟', deleteCard: 'أرشفة', editSaved: 'تم تحديث البطاقة', viewAll: 'عرض الكل',
      changeCode: 'تغيير الكود', more: 'المزيد', noAccess: 'هذا الحساب غير متاح — تحقق من الكود.',
      /* v5.1 */
      tabLibrary: 'المكتبة', groupChips: 'المجموعات', searchMy: 'ابحث في مهامي…', searchRoutines: 'ابحث في المهام المتكررة…',
      tagMatchAll: 'تطابق الكل', tagMatchAny: 'تطابق أي', activeFilters: 'فلاتر نشطة', clearFilters: 'مسح الفلاتر',
      colorDefault: 'افتراضي', colorPreview: 'معاينة اللون', assignMode: 'طريقة التكليف',
      modeIndividual: 'بطاقة مستقلة لكل معلم', modeAll: 'بطاقة مشتركة — يكملها الجميع', modeAny: 'بطاقة مشتركة — يكفي أن يكملها أحدهم',
      assignModeHint: 'الفردي ينشئ بطاقة لكل معلم بمتابعة مستقلة. المشترك يكملها الجميع أو يكفي واحد.',
      modeAnyShort: 'يكفي واحد', modeAllShort: 'الجميع', modeIndividualShort: 'فردي',
      pauseTitle: 'إيقاف مؤقت للمهمة المتكررة', pauseNow: 'إيقاف مؤقت الآن', resumeNow: 'استئناف الآن',
      pauseManualOn: 'متوقفة مؤقتاً — لا تُنشأ بطاقات جديدة حتى الاستئناف.', pauseOneWeek: 'إيقاف أسبوعاً',
      pauseUntil: 'إيقاف حتى تاريخ', pauseAddUntil: 'إيقاف حتى هذا التاريخ', pauseCustom: 'فترة مخصصة',
      pauseFrom: 'من', pauseTo: 'إلى', pauseNote: 'ملاحظة (مثل أسبوع الامتحانات)', pauseAdd: 'إضافة فترة إيقاف',
      pauseRanges: 'فترات الإيقاف', noPauses: 'لا توجد فترات إيقاف.', pausedUntil: 'متوقفة حتى {d}',
      pauseWeekNote: 'إيقاف أسبوع', pauseAdded: 'تمت إضافة فترة الإيقاف', pauseRemoved: 'تم حذف فترة الإيقاف',
      pauseRangeErr: 'تحقق من تواريخ فترة الإيقاف.', pauseNowNote: 'إيقاف مؤقت', duplicate: 'نسخ', routineDuplicated: 'تم إنشاء نسخة من المهمة المتكررة.',
      copySuffix: ' (نسخة)', archiveTitle: 'الأرشيف', archivePreview: 'معاينة مؤرشفة', archiveEmpty: 'لا توجد عناصر مؤرشفة مطابقة.',
      archiveSearch: 'ابحث في الأرشيف…', archiveTag: 'الوسم', archiveAssignee: 'المكلّف', archiveFrom: 'من تاريخ', archiveTo: 'إلى تاريخ',
      anyAssignee: 'الجميع', restore: 'استعادة', restoreReopen: 'استعادة وإعادة فتح', restored: 'تمت الاستعادة', archivedAtLbl: 'أُرشف في', readOnly: 'للقراءة فقط',
      lower: 'نشاط المستويات الأدنى', lowerHint: 'عرض عناصر أنشأها معلمون/مشرفون في نطاقك (للقراءة فقط).',
      notifications: 'التحديثات', notifEmpty: 'لا توجد تحديثات بعد.', notifNewTask: 'مهمة جديدة مسندة إليك', notifNewRequest: 'طلب جديد موجه إليك',
      notifComment: 'تعليق جديد', notifDone: 'تم إنجاز طلبك', markAllRead: 'تحديد الكل كمقروء', unread: 'غير مقروء',
      settings: 'الإعدادات', settingsTitle: 'الإعدادات', notifPrefs: 'إشعارات التطبيق', prefPush: 'تفعيل الإشعارات',
      prefTasks: 'المهام والطلبات الجديدة', prefComments: 'التعليقات على بطاقاتي', prefRequestUpdates: 'اكتمال طلباتي',
      prefDigest: 'ملخص يومي للمهام المتكررة', prefDigestHint: 'رسالة واحدة يومياً بدلاً من إشعار لكل بطاقة متكررة.',
      prefsSaved: 'تم حفظ تفضيلات الإشعارات.', autoArchive: 'الأرشفة التلقائية بعد الإنجاز',
      autoArchiveHint: 'تُطبق على كل البطاقات المكتملة. يمكن للمدير والمشرف العام فقط تعديلها.',
      aa0: 'فوراً', aa1: 'بعد يوم', aa3: 'بعد 3 أيام', aa7: 'بعد 7 أيام', aaNever: 'أبداً', aaSaved: 'تم تحديث إعداد الأرشفة.',
      groupsTitle: 'إدارة المجموعات', groupsHint: 'المجموعات تجمع معلمين من صفوف مختلفة. المجموعات المتاحة للطلبات هي فقط التي يستطيع المعلمون إرسال الطلبات إليها.',
      groupNew: 'مجموعة جديدة', groupMembers: 'الأعضاء', groupRequestable: 'متاحة للطلبات', groupDesc: 'الوصف (اختياري)',
      groupNeedsName: 'اكتب اسم المجموعة.', groupsSaved: 'تم حفظ المجموعات.', groupArchived: 'تمت أرشفة المجموعة.',
      groupArchAsk: 'أرشفة هذه المجموعة؟ لن تظهر للأعضاء بعد الحفظ.', searchTags: 'ابحث في الوسوم…',
      searchMembers: 'ابحث عن عضو…', noMembers: 'لا يوجد أعضاء', remove: 'حذف',
      library: 'مكتبة المشرفين', libraryIntro: 'تصفح بطاقات ومهام المشرفين الآخرين (للقراءة فقط) وانسخ ما يناسب فريقك.',
      libraryEmpty: 'لا توجد عناصر للعرض.', copyForMyTeachers: 'نسخ لمعلمي', copied: 'تم تجهيز نسخة — عدّل المستهدفين ثم احفظ.',
      typeAll: 'الكل', typeRoutine: 'مهام متكررة', typeCard: 'بطاقات', owner: 'المالك', searchLibrary: 'ابحث في المكتبة…', allStaff: 'كل المشرفين',
      teamSearch: 'ابحث باسم المعلم أو بطاقة…', teamAllStages: 'كل المراحل', teamAllSubjects: 'كل المواد', teamAllStatuses: 'كل الحالات',
      statusActive: 'نشطة', statusOverdue: 'متأخرة', statusDone: 'مكتملة', sortProgress: 'الأكثر إنجازاً', sortOverdue: 'الأكثر تأخراً',
      sortName: 'الاسم', sortActive: 'الأكثر بطاقات', assignToTeacher: 'إسناد مهمة له', teamBack: 'رجوع للفريق',
      teacherDetails: 'تفاصيل المعلم', noMembersAssigned: 'لا توجد بطاقات مسندة لهذا المعلم.', lowerEmpty: 'لا يوجد نشاط أدنى مستوى ظاهر.',
      lowerLoading: 'جارٍ تحميل نشاط المستويات الأدنى…', openArchive: 'الأرشيف', archiveApply: 'تطبيق', noResults: 'لا توجد نتائج.',
      cardArchivedNotice: 'هذه البطاقة مؤرشفة (للقراءة فقط).', allSubjects: 'كل المواد', subjectOrigin: 'المادة', publishedAt: 'نُشر في',
      /* v5.2 — keys that were referenced but never defined (showed as raw keys in the UI) */
      subjectSup: 'مشرف مادة', newUnread: 'جديد',
      selfTaskTitle: 'مهمة لنفسي', selfTaskHint: 'بطاقة خاصة بك فقط — يستطيع مشرفوك رؤية تقدمك فيها.',
      dateFmt: 'شكل التاريخ', dateFmtHint: 'يُطبَّق على كل التواريخ داخل مساحة العمل.',
      guideLbl: 'دليل الاستخدام المصوّر', guideIntro: 'الخطوات بالصور — اضغط أي خطوة لفتح صورتها',
      g1: 'الافتتاح — بلاطة مساحة العمل', g2: 'مهامي — أنجز بلمسة واحدة',
      g3: 'اللوحة — أعمدة واضحة وبطاقات ملونة', g4: 'الوسوم — فلترة قوية بأي عدد',
      g5: 'مهمة جديدة — توجيه مرن + ألوان', g6: 'بطاقة العمل — نقاط وتعليقات ونقل',
      g7: 'المهام المتكررة — وأسبوع الامتحانات', g8: 'الفريق — تقدم الجميع بالفلاتر',
      g9: 'المكتبة — انسخ ما يناسب فريقك', g10: 'الإشعارات والأرشيف — كل شيء مقروء',
      kindHintTask: 'المهمة = تكليف معلمين بمتابعة نقاط وإنجاز. الطلب = رسالة إلى جهة أو شخص لشيء تحتاجه.',
      kindHintNote: 'الملاحظة = تذكير عابر · القاعدة = تعليم ثابت يظهر دائماً · الإعلان = خبر مؤقت ينتهي بتاريخ.',
      viewAs: 'تجربة الأدوار', viewAsHint: 'اعرض التطبيق بعيون أي معلم أو مشرف — للتجربة فقط ولا يمكن التعديل أثناء المعاينة.',
      viewAsOn: 'معاينة باسم: {n}', viewAsExit: 'خروج من المعاينة', viewAsOnly: 'وضع المعاينة — التعديل معطّل. اضغط 🎭 للخروج.',
      viewAsFilterAll: 'الكل', viewAsSearch: 'ابحث باسم المعلم…',
      teamByCard: 'حسب البطاقة', teamByTeacher: 'حسب المعلم', teamViewLbl: 'عرض الملخص',
      expandAsk: 'اضغط البطاقة لرؤية حالة كل معلم', tDoneOf: '{d} من {t} أنجزوا',
      pickCountsHint: 'الأرقام على كل اختيار = عدد المعلمين الذين سيصلهم التكليف عبره.',
      reachBreak: 'تفصيل الوصول', reachNames: 'منهم:', reachMore: '+{n} آخرون'
    },
    en: {
      appTitle: 'School Workspace', syncSaved: 'Saved and synced', syncWait: 'changes waiting to sync',
      syncSyncing: 'Syncing…', syncOffline: 'Offline — saved on this device', syncErr: 'Sync issue — tap refresh',
      refresh: 'Refresh', close: 'Close', loading: 'Loading…', noCode: 'Add your teacher code first from Settings.',
      serverOld: 'The server needs an update: add Trello.js and deploy a new version.', loadErr: 'Could not load tasks — check your connection',
      retry: 'Retry', tabMy: 'My Work', tabBoard: 'Board', tabRoutines: 'Routines', tabNotes: 'Notes', tabTeam: 'Team', tabLibrary: 'Library',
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
      detailsLbl: 'Details (optional)', priority: 'Priority', color: 'Color', labels: 'Tags', tags: 'Tags',
      labelsPh: 'e.g. exam, important', tagsPh: 'Add a tag then press Enter…', tagsHint: 'Up to 12 tags — type or pick a suggestion',
      dueTime: 'Due time (optional)', kindTask: 'Task', kindRequest: 'Request',
      prioNormal: 'Normal', prioHigh: 'Important', prioUrgent: 'Urgent', pointsEditor: 'Card checkpoints (teachers tick what they finish)',
      newRoutine: 'New routine', editRoutine: 'Edit routine', noRoutines: 'No routines yet.',
      paused: 'Paused', active: 'Active', pause: 'Pause', resume: 'Resume', archiveRoutineAsk: 'Archive this routine and remove its unstarted cards?',
      schedule: 'Schedule', nextDates: 'Next dates', noDates: 'No upcoming dates with these settings.',
      kindSession: 'On real session days (timetable)', kindWeekdays: 'Every week on selected days', kindOnce: 'One time',
      kindDaily: 'Daily / every N days', kindWeekly: 'Every N weeks', kindMonthly: 'Monthly', every: 'Every', days: 'days',
      weeks: 'weeks', onDate: 'Date', start: 'Start', end: 'End (optional)', time: 'Time (optional)',
      skipBreak: 'Skip Friday and Saturday', sessionHint: 'A card is created only on days when the target teacher actually has a session in the chosen subject/classes.',
      scheduleHint: 'A card is generated automatically for each due day; the same occurrence is never duplicated. Cards follow the official working days of targeted classes/grades and skip holidays.',
      routineSaved: 'Routine saved on your device.',
      pointsTemplate: 'Checkpoints copied into every generated card', none: 'None',
      noNotes: 'No notes for you yet.', newNote: 'New note', noteKind: 'Type', note: 'Note', rule: 'Rule',
      announcement: 'Announcement', pinned: 'Pinned', expires: 'Expires (optional)', noteText: 'Note text', archiveNoteAsk: 'Archive this note?',
      audience: 'Who sees it?', noteSaved: 'Note saved on your device.',
      teamTitle: 'Team overview', openCards: 'Active cards', doneCards: 'Completed', overdueCards: 'Overdue', completion: 'Completion',
      byTeacher: 'Follow-up by teacher', noTeam: 'No team data yet.', roles: 'Roles & supervisors',
      rolesHint: 'Set general supervisor (all subjects in their stages) and subject supervisor (specific subject). Admin comes from the Teacher sheet.',
      role: 'Role', stages: 'Stages (comma separated)', subjects: 'Subjects (for subject supervisor — names or comma separated)', saveRoles: 'Save roles',
      rolesSaved: 'Roles saved.', teacher: 'Teacher', gsup: 'General supervisor', ssup: 'Subject supervisor', admin: 'Admin',
      pickWho: 'Audience — pick easily', pickHint: 'Pick teachers, groups, classes, grades, grade types or subjects. Combine, refine and search.',
      teachers: 'Teachers', grades: 'Grades', gradeTypes: 'Grade types', classes: 'Classes', subjects: 'Subjects', groups: 'Groups',
      searchTeachers: 'Search teacher name…', searchClasses: 'Search class…', searchGroups: 'Search groups…', selected: 'Selected', clear: 'Clear',
      nonePicked: 'Nobody picked — an unassigned general card.', reach: 'Reaches {t} teachers in {c} classes.',
      sessionPreview: 'Upcoming session days:', noSessions: 'No matching timetable sessions for this selection.', needTarget: 'Pick at least one target.',
      requestHint: 'Pick an approved request group from the available list.', pickPeople: 'Request target',
      noRequestGroups: 'No request targets are available right now. Contact admin.', needRequestGroup: 'Pick a request target from the list.',
      savedLocal: 'Saved on your device', savedErr: 'Could not save', savedErrSync: 'Saved locally, but the server rejected an action: {e}',
      archived: 'Archived', error: 'Something went wrong', requestTitle: 'New request', reqTo: 'To',
      listTodo: 'Waiting', listDoing: 'In progress', listDone: 'Done', noTarget: 'Unassigned', yes: 'Yes', no: 'No',
      members: 'Members', checkAll: 'Completed', noComments: 'No comments yet.', targetSummary: 'Audience',
      syncedAt: 'Last sync', offlineEdit: 'Your edits are saved and will sync automatically when you are back online.', serverBusy: 'Server busy, try again shortly.',
      monthNames: 'January,February,March,April,May,June,July,August,September,October,November,December',
      dayNames: 'Sunday,Monday,Tuesday,Wednesday,Thursday,Friday,Saturday', todayShort: 'Today', tomorrow: 'Tomorrow',
      removePointAsk: 'Delete this checkpoint?', deleteCard: 'Archive', editSaved: 'Card updated', viewAll: 'View all',
      changeCode: 'Change code', more: 'More', noAccess: 'This account is not available — check the code.',
      /* v5.1 */
      tabLibrary: 'Library', groupChips: 'Groups', searchMy: 'Search my work…', searchRoutines: 'Search routines…',
      tagMatchAll: 'Match all', tagMatchAny: 'Match any', activeFilters: 'active filters', clearFilters: 'Clear filters',
      colorDefault: 'Default', colorPreview: 'Color preview', assignMode: 'Assignment',
      modeIndividual: 'Separate card per teacher', modeAll: 'Shared card — everyone completes it', modeAny: 'Shared card — anyone can complete it',
      assignModeHint: 'Individual creates one card per teacher with own progress. Shared is completed by everyone or by anyone.',
      modeAnyShort: 'Anyone', modeAllShort: 'Everyone', modeIndividualShort: 'Individual',
      pauseTitle: 'Pause routine', pauseNow: 'Pause now', resumeNow: 'Resume now',
      pauseManualOn: 'Paused — no new cards are generated until resumed.', pauseOneWeek: 'Pause 1 week',
      pauseUntil: 'Pause until date', pauseAddUntil: 'Pause until this date', pauseCustom: 'Custom range',
      pauseFrom: 'From', pauseTo: 'To', pauseNote: 'Note (e.g. exam week)', pauseAdd: 'Add pause range',
      pauseRanges: 'Pause ranges', noPauses: 'No pause ranges.', pausedUntil: 'Paused until {d}',
      pauseWeekNote: '1 week pause', pauseAdded: 'Pause range added', pauseRemoved: 'Pause range removed',
      pauseRangeErr: 'Check the pause range dates.', pauseNowNote: 'Paused', duplicate: 'Duplicate', routineDuplicated: 'Routine duplicated.',
      copySuffix: ' (copy)', archiveTitle: 'Archive', archivePreview: 'Archived item', archiveEmpty: 'No archived items match.',
      archiveSearch: 'Search archive…', archiveTag: 'Tag', archiveAssignee: 'Assignee', archiveFrom: 'From date', archiveTo: 'To date',
      anyAssignee: 'Anyone', restore: 'Restore', restoreReopen: 'Restore & reopen', restored: 'Restored', archivedAtLbl: 'Archived at', readOnly: 'Read only',
      lower: 'Lower-level activity', lowerHint: 'Show items created by teachers/supervisors inside your scope (read only).',
      notifications: 'Updates', notifEmpty: 'No updates yet.', notifNewTask: 'New task assigned to you', notifNewRequest: 'New request sent to you',
      notifComment: 'New comment', notifDone: 'Request completed', markAllRead: 'Mark all read', unread: 'Unread',
      settings: 'Settings', settingsTitle: 'Settings', notifPrefs: 'App notifications', prefPush: 'Enable notifications',
      prefTasks: 'New tasks and requests', prefComments: 'Comments on my cards', prefRequestUpdates: 'My request completed',
      prefDigest: 'Daily routine digest', prefDigestHint: 'One message a day instead of a push per routine card.',
      prefsSaved: 'Notification preferences saved.', autoArchive: 'Auto-archive after completion',
      autoArchiveHint: 'Applies to every completed card. Admin and general supervisor can change it.',
      aa0: 'Immediately', aa1: 'After 1 day', aa3: 'After 3 days', aa7: 'After 7 days', aaNever: 'Never', aaSaved: 'Auto-archive setting updated.',
      groupsTitle: 'Manage groups', groupsHint: 'Groups bring teachers from different classes together. Only groups marked open for requests can receive teacher requests.',
      groupNew: 'New group', groupMembers: 'Members', groupRequestable: 'Open for requests', groupDesc: 'Description (optional)',
      groupNeedsName: 'Write the group name.', groupsSaved: 'Groups saved.', groupArchived: 'Group archived.',
      groupArchAsk: 'Archive this group? Members will no longer see it.', searchTags: 'Search tags…',
      searchMembers: 'Search member…', noMembers: 'No members', remove: 'Remove',
      library: 'Supervisor library', libraryIntro: 'Browse cards and routines from other supervisors (read only) and copy what fits your team.',
      libraryEmpty: 'No items to show.', copyForMyTeachers: 'Copy for my teachers', copied: 'Copy ready — adjust targets then save.',
      typeAll: 'All', typeRoutine: 'Routines', typeCard: 'Cards', owner: 'Owner', searchLibrary: 'Search library…', allStaff: 'All supervisors',
      teamSearch: 'Search teacher or card…', teamAllStages: 'All stages', teamAllSubjects: 'All subjects', teamAllStatuses: 'All statuses',
      statusActive: 'Active', statusOverdue: 'Overdue', statusDone: 'Completed', sortProgress: 'Progress', sortOverdue: 'Most overdue',
      sortName: 'Name', sortActive: 'Most cards', assignToTeacher: 'Assign a task', teamBack: 'Back to team',
      teacherDetails: 'Teacher details', noMembersAssigned: 'No cards assigned to this teacher.', lowerEmpty: 'No lower-level activity visible.',
      lowerLoading: 'Loading lower-level activity…', openArchive: 'Archive', archiveApply: 'Apply', noResults: 'No results.',
      cardArchivedNotice: 'This card is archived (read only).', allSubjects: 'All subjects', subjectOrigin: 'Subject', publishedAt: 'Published',
      /* v5.2 — keys that were referenced but never defined (showed as raw keys in the UI) */
      subjectSup: 'Subject supervisor', newUnread: 'New',
      selfTaskTitle: 'Task for myself', selfTaskHint: 'A private card for you only — your supervisors can see your progress on it.',
      dateFmt: 'Date format', dateFmtHint: 'Applies to every date inside the workspace.',
      guideLbl: 'Photo user guide', guideIntro: 'Steps with screenshots — tap a step to open its image',
      g1: 'Getting in — the workspace tile', g2: 'My Work — finish in one tap',
      g3: 'Board — clear columns, colorful cards', g4: 'Tags — powerful filtering',
      g5: 'New task — flexible targeting + colors', g6: 'Card sheet — checkpoints, comments, moving',
      g7: 'Routines — and exam-week pauses', g8: 'Team — everyone\'s progress with filters',
      g9: 'Library — copy what fits your team', g10: 'Notifications & archive — nothing unread',
      kindHintTask: 'Task = assign teachers checkpoints to complete. Request = a message to a person or desk asking for something.',
      kindHintNote: 'Note = a one-off reminder · Rule = a standing instruction that always shows · Announcement = temporary news that expires.',
      viewAs: 'Role preview', viewAsHint: 'See the app exactly as any teacher or supervisor sees it — preview only, editing is disabled.',
      viewAsOn: 'Previewing as: {n}', viewAsExit: 'Exit preview', viewAsOnly: 'Preview mode — editing is disabled. Tap 🎭 to exit.',
      viewAsFilterAll: 'All', viewAsSearch: 'Search teacher name…',
      teamByCard: 'By card', teamByTeacher: 'By teacher', teamViewLbl: 'Summary view',
      expandAsk: 'Tap a card to see each teacher\'s status', tDoneOf: '{d} of {t} done',
      pickCountsHint: 'The number on every choice = how many teachers it reaches.',
      reachBreak: 'Reach breakdown', reachNames: 'Including:', reachMore: '+{n} more'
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

  /* ---- Arabic-aware search normalization (v5.1.2) ----
     "إبراهيم" must be found by "ابراهيم", "مشروع" by "مشرۆع"-style typos with
     hamza forms, tashkeel, tatweel, ة/ه and ى/ي folded together. Both the
     haystack and the query go through arNorm() so they always meet. */
  var AR_STRIP_RE = /[\u064B-\u065F\u0670\u0640\u06D6-\u06ED]/g;
  function arNorm(v) {
    return String(v == null ? '' : v)
      .replace(AR_STRIP_RE, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .toLowerCase();
  }
  function hayHas(hay, q) {
    q = String(q == null ? '' : q).trim();
    if (!q) return true;
    return arNorm(hay).indexOf(arNorm(q)) >= 0;
  }
  function dayNames() { return tr('dayNames').split(','); }
  function dayName(n) { return dayNames()[n] || ''; }
  function months() { return tr('monthNames').split(','); }

  /* ---- v5.1 unified date/time formatting: "weekday day month · time" ---- */
  function fmtTime(hm) {
    hm = normTime_(hm) || String(hm || '');
    var m = /^(\d{1,2}):(\d{2})/.exec(String(hm || ''));
    if (!m) return String(hm || '');
    var h = Number(m[1]), mi = m[2], ap = h < 12 ? (isAr() ? 'ص' : 'am') : (isAr() ? 'م' : 'pm');
    var h12 = h % 12; if (!h12) h12 = 12;
    return h12 + ':' + mi + ' ' + ap;
  }
  /* Sheets Date cells arrive as "Fri Dec 18 2026 00:00:00 GMT+0200 (…)" /
     "Sat Dec 30 1899 09:30:00 …" — pull the real date / clock out of anything JS can parse.
     A 1899 date is a Sheets TIME cell gone wrong — never present it as a date. */
  function normDateStr_(ds) {
    ds = String(ds || '');
    if (/^(\d{4})-(\d{2})-(\d{2})/.test(ds)) { var yy = Number(ds.slice(0, 4)); return yy >= 1900 ? ds : ''; }
    var d = new Date(ds);
    if (!isNaN(d.getTime()) && d.getFullYear() >= 1900) return todayStr(d);
    return '';
  }
  function normTime_(t) {
    var m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
    if (m) return pad(Number(m[1])) + ':' + m[2];
    var d = new Date(String(t || ''));
    if (!isNaN(d.getTime())) return pad(d.getHours()) + ':' + pad(d.getMinutes());
    return '';
  }
  function fmtDate(ds, withDay) {
    var d = parseDate(ds); if (!d) return ds || '';
    var s = d.getDate() + ' ' + (months()[d.getMonth()] || '');
    if (d.getFullYear() !== new Date().getFullYear()) s += ' ' + d.getFullYear();
    if (withDay) s = dayName(d.getDay()) + ' ' + s;
    return s;
  }
  function fmtDateTime(ds, time, withDay) {
    var s = fmtDate(ds, withDay);
    if (time) s += ' · ' + fmtTime(time);
    return s;
  }
  function fmtWhen(iso, withDay) {
    if (!iso) return '';
    var d = (iso instanceof Date) ? iso : new Date(iso);
    if (isNaN(d.getTime())) {
      var pd = parseDate(String(iso).slice(0, 10));
      if (!pd) return '';
      return fmtDate(todayStr(pd), withDay !== false);
    }
    return fmtDateTime(todayStr(d), pad(d.getHours()) + ':' + pad(d.getMinutes()), withDay !== false);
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
    return { rev: 0, me: null, data: { staff: [], classes: [], stages: [], types: [], subjects: [], subjectMap: {}, groups: [], calendar: { defaultDays: [0, 1, 2, 3, 4], levels: {}, types: {} }, teach: [], lists: [] },
      cards: [], people: [], routines: [], notes: [], comments: [], loaded: false,
      prefs: { push: true, tasks: true, comments: true, requestUpdates: true, digest: true },
      settings: { autoArchiveDays: '1' }, notif: { a: {}, c: {}, d: {}, seed: false } };
  }
  function D() {
    var d = S().data || (S().data = blankState().data);
    if (!d._idx || d._idxRev !== d._stamp) {
      var idx = { staffByLower: {}, classById: {}, teachByTeacher: {}, teachByClass: {}, groupsById: {} };
      (d.staff || []).forEach(function (s) { idx.staffByLower[String(s.id).toLowerCase()] = s; });
      (d.classes || []).forEach(function (c) { idx.classById[c.id] = c; });
      (d.teach || []).forEach(function (r) {
        (idx.teachByTeacher[String(r[2]).toLowerCase()] = idx.teachByTeacher[String(r[2]).toLowerCase()] || []).push(r);
        (idx.teachByClass[r[0]] = idx.teachByClass[r[0]] || []).push(r);
      });
      (d.groups || []).forEach(function (g) { if (g && g.id) idx.groupsById[String(g.id).toLowerCase()] = g; });
      d._idx = idx; d._idxRev = d._stamp;
    }
    return d;
  }
  function idx() { return D()._idx; }
  /* v5.2 — role preview: an admin can instantly render the whole workspace AS any
     staff member. Purely local + read-only: pushOp() is blocked while previewing
     and the server connection still uses the real account, so nothing leaks. */
  function me() {
    var s = S(); if (!s) return null;
    if (T.viewAs && s.me && s.me.role === 'admin') {
      var st = idx().staffByLower[String(T.viewAs).toLowerCase()];
      if (st) return st;
      T.viewAs = null; /* previewed person vanished — drop preview */
    }
    return s.me;
  }
  function realMe() { var s = T.state; return s ? s.me : null; }
  function isAdmin() { var m = me(); return !!m && m.role === 'admin'; }
  function isGeneral() { var m = me(); return !!m && (m.role === 'admin' || !!m.general || (m.role === 'gsup' && (m.subjects || []).some(function (x) { return String(x).toUpperCase() === 'ALL'; }))); }
  function isManager() { var m = me(); return !!m && (m.role === 'admin' || m.role === 'gsup' || m.role === 'ssup'); }
  function prefs() {
    var p = S().prefs || {};
    var out = { push: true, tasks: true, comments: true, requestUpdates: true, digest: true };
    Object.keys(out).forEach(function (k) { if (typeof p[k] === 'boolean') out[k] = p[k]; });
    return out;
  }
  function autoArchiveDays() { var v = String((S().settings || {}).autoArchiveDays == null ? '1' : (S().settings || {}).autoArchiveDays); return ['0', '1', '3', '7', '-1'].indexOf(v) >= 0 ? v : '1'; }
  function staffName(id) { var s = idx().staffByLower[String(id || '').toLowerCase()]; return s ? s.name : id; }
  function subjectMapObj() { return D().subjectMap || {}; }
  function subjectName(id) {
    if (id == null || id === '') return '';
    if (String(id).toUpperCase() === 'ALL') return tr('allSubjects');
    var sm = subjectMapObj(), keys = Object.keys(sm), low = String(id).toLowerCase();
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === low) { var v = sm[keys[i]] || {}; return isAr() ? (v.nameAr || v.name || id) : (v.name || v.nameAr || id); }
    }
    for (var j = 0; j < keys.length; j++) {
      var x = sm[keys[j]] || {};
      if (String(x.name || '').toLowerCase() === low || String(x.nameAr || '').trim().toLowerCase() === low) return isAr() ? (x.nameAr || x.name || id) : (x.name || x.nameAr || id);
    }
    return String(id);
  }
  function subjectList() {
    var d = D(), ids = [], seen = {}, sm = d.subjectMap || {};
    function add(id) { if (!id) return; var k = String(id).toLowerCase(); if (seen[k]) return; seen[k] = 1; ids.push(String(id)); }
    Object.keys(sm).forEach(add);
    (d.subjects || []).forEach(add);
    (d.staff || []).forEach(function (s) { if (s.role === 'ssup') (s.subjects || []).forEach(function (x) { if (String(x).toUpperCase() !== 'ALL') add(x); }); });
    return ids.map(function (id) { return { id: id, label: subjectName(id) }; });
  }
  function groupsAll() { return (D().groups || []).filter(function (g) { return g && g.id && !g.archived; }); }
  function groupById(id) { return idx().groupsById[String(id || '').toLowerCase()] || null; }
  function groupName(id) { var g = groupById(id); return g ? g.name : String(id || ''); }
  function groupNames(members) { var out = []; groupsAll().forEach(function (g) { if ((g.members || []).some(function (m) { return String(m).toLowerCase() === String(members).toLowerCase(); })) out.push(g.name); }); return out; }
  function listTitle(id) {
    var lists = D().lists || []; for (var i = 0; i < lists.length; i++) if (lists[i].id === id) return lists[i].title;
    var m = { todo: 'listTodo', doing: 'listDoing', done: 'listDone' }; return tr(m[id] || id);
  }
  function rawTargets(t) {
    t = (t && typeof t === 'object') ? t : {};
    var ctx = (t.context && typeof t.context === 'object') ? t.context : {};
    return { users: (t.users || []).slice(), classes: (t.classes || []).slice(), stages: (t.stages || []).slice(),
      types: (t.types || []).slice(), subjects: (t.subjects || []).slice(), groups: (t.groups || []).slice(),
      context: { classes: (ctx.classes || []).slice(), stages: (ctx.stages || []).slice(), types: (ctx.types || []).slice(), subjects: (ctx.subjects || []).slice(), groups: (ctx.groups || []).slice() } };
  }
  function hasGroup(t) { return !!(t && ((t.classes && t.classes.length) || (t.stages && t.stages.length) || (t.types && t.types.length) || (t.subjects && t.subjects.length))); }
  function hasExplicit(t) { return !!(t && ((t.users && t.users.length) || (t.groups && t.groups.length))); }
  function explicitIds(t) {
    t = rawTargets(t); var out = [], seen = {};
    function add(id) { var st = idx().staffByLower[String(id || '').toLowerCase()]; if (!st) return; var k = st.id.toLowerCase(); if (seen[k]) return; seen[k] = 1; out.push(st.id); }
    (t.users || []).forEach(add);
    (t.groups || []).forEach(function (gid) { var g = groupById(gid); if (g) (g.members || []).forEach(add); });
    return out;
  }
  function teachRowsFor(t, dayNum) {
    var out = [], d = D(), hasG = hasGroup(t), needExplicit = hasExplicit(t), users = {};
    if (needExplicit) explicitIds(t).forEach(function (u) { users[String(u).toLowerCase()] = 1; });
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
      if (needExplicit && !users[String(tid).toLowerCase()]) return;
      out.push(r);
    });
    return out;
  }
  function resolveTargets(t, dayNum) {
    t = rawTargets(t); var out = [], seen = {}, st = idx().staffByLower;
    function add(id) { var s = st[String(id || '').toLowerCase()]; if (!s) return; var k = s.id.toLowerCase(); if (seen[k]) return; seen[k] = 1; out.push(s.id); }
    if (hasGroup(t)) teachRowsFor(t, dayNum).forEach(function (r) { add(r[2]); });
    else explicitIds(t).forEach(add);
    return out.sort();
  }
  function targetInfo(t) {
    t = rawTargets(t); var ctx = t.context || {};
    return { classes: t.classes.length ? t.classes : ctx.classes, stages: t.stages.length ? t.stages : ctx.stages,
      types: t.types.length ? t.types : ctx.types, subjects: t.subjects.length ? t.subjects : ctx.subjects,
      groups: t.groups.length ? t.groups : ctx.groups, users: t.users, rawGroups: t.groups };
  }
  function targetLabel(trg) {
    var t = rawTargets(trg), i = targetInfo(t), parts = [];
    var ids = explicitIds(t);
    if (!hasGroup(t)) {
      if (ids.length) parts.push(ids.slice(0, 3).map(staffName).join(isAr() ? '، ' : ', ') + (ids.length > 3 ? ' +' + (ids.length - 3) : ''));
      (t.groups || []).forEach(function (gid) { parts.push('👥 ' + groupName(gid)); });
    } else {
      if (ids.length) parts.push(ids.slice(0, 2).map(staffName).join(', ') + (ids.length > 2 ? ' +' + (ids.length - 2) : ''));
      (t.groups || []).forEach(function (gid) { parts.push('👥 ' + groupName(gid)); });
      if (i.stages && i.stages.length) parts.push(i.stages.join(', '));
      if (i.types && i.types.length) parts.push(i.types.map(function (x) { return String(x).replace('_', ' · '); }).join(', '));
      if (i.classes && i.classes.length) parts.push(i.classes.slice(0, 4).join(', ') + (i.classes.length > 4 ? ' +' + (i.classes.length - 4) : ''));
      if (i.subjects && i.subjects.length) parts.push(i.subjects.map(subjectName).join(', '));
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
  function personTicks(cardId, userId) {
    var p = personOf(cardId, userId), n = 0, c = cardById(cardId);
    if (p && p.ticks && c) (c.checklist || []).forEach(function (it) { if (p.ticks[it.id]) n++; });
    return n;
  }
  function myTick(cardId, itemId) { var m = me(); if (!m) return false; var p = personOf(cardId, m.id); return !!(p && p.ticks && p.ticks[itemId]); }
  function myDone(cardId) { var m = me(); if (!m) return false; var p = personOf(cardId, m.id); return !!(p && p.done); }
  function tickCount(cardId, userId) { return personTicks(cardId, userId); }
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
  function inScope(meObj, uid) {
    if (!meObj) return false;
    if (meObj.role === 'admin') return true;
    var low = String(uid || '').toLowerCase(), general = isGeneralFor(meObj), d = D(), ix = idx();
    for (var q = 0; q < (d.teach || []).length; q++) {
      var r = d.teach[q]; if (String(r[2]).toLowerCase() !== low) continue;
      var c2 = ix.classById[r[0]];
      if (meObj.stages && meObj.stages.length && !(c2 && stageIn(meObj.stages, c2.level))) continue;
      if (!general && !subjIn(meObj.subjects, r[1])) continue;
      return true;
    }
    return false;
  }
  function isGeneralFor(m) { return !!m && (m.role === 'admin' || !!m.general || (m.role === 'gsup' && (m.subjects || []).some(function (x) { return String(x).toUpperCase() === 'ALL'; }))); }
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
  function staffCanEditCard(c) {
    var m = me(); if (!m || !c) return false;
    if (m.role === 'admin') return true;
    if (isManager() && canManageTargets(c.targets)) return true;
    if (c.kind === 'request' && String(c.createdBy).toLowerCase() === m.id.toLowerCase()) return true;
    return false;
  }

  /* ---- tags ---- */
  var TAG_CLASSES = 8;
  function tagColorIdx(tag) { var h = 0, s = String(tag || '').toLowerCase(); for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h % TAG_CLASSES; }
  function tagChips(labels, max) {
    var arr = labels || [];
    var h = arr.slice(0, max || 99).map(function (l) { return '<span class="tr-chip tr-tag tr-tag-' + tagColorIdx(l) + '">' + esc(l) + '</span>'; }).join('');
    if (max && arr.length > max) h += '<span class="tr-chip tr-tag">+' + (arr.length - max) + '</span>';
    return h;
  }
  function allTags() {
    var out = [];
    activeCards().forEach(function (c) { (c.labels || []).forEach(function (l) { out.push(l); }); });
    (S().routines || []).forEach(function (r) { if (!r.archived) (r.labels || []).forEach(function (l) { out.push(l); }); });
    return uniq(out).sort(function (a, b) { return a.localeCompare(b); });
  }
  function matchTags(labels, sel, mode) {
    if (!sel || !sel.length) return true;
    var low = (labels || []).map(function (x) { return arNorm(x); });
    if (mode === 'any') return sel.some(function (t) { return low.indexOf(arNorm(t)) >= 0; });
    return sel.every(function (t) { return low.indexOf(arNorm(t)) >= 0; });
  }
  function targetHayBits(t) {
    var bits = [];
    (t.groups || []).concat(t.context.groups || []).forEach(function (gid) { bits.push(groupName(gid)); });
    var subs = (t.subjects || []).concat(t.context.subjects || []);
    subs.forEach(function (sid) { bits.push(subjectName(sid)); });
    (t.classes || []).concat(t.context.classes || []).forEach(function (cid) { bits.push(cid); });
    (t.stages || []).concat(t.context.stages || []).forEach(function (s) { bits.push(s); });
    (t.types || []).concat(t.context.types || []).forEach(function (s) { bits.push(String(s).replace('_', ' ')); });
    return bits;
  }
  function cardHay(c) {
    var t = rawTargets(c && c.targets || {}), parts = [c && c.title, c && c.details, (c && c.labels || []).join(' '), c && c.createdByName || '', staffName(c && c.createdBy)];
    cardAssigneeIds(c || {}).forEach(function (id) { parts.push(staffName(id)); });
    parts = parts.concat(targetHayBits(t));
    if (c && c.sourceSubject) parts.push(subjectName(c.sourceSubject));
    return arNorm(parts.join(' '));
  }
  function routineHay(r) {
    var t = rawTargets(r && r.targets || {}), parts = [r && r.title, r && r.details, (r && r.labels || []).join(' '), r && r.createdByName || '', staffName(r && r.createdBy)];
    resolveTargets(r && r.targets || {}).forEach(function (id) { parts.push(staffName(id)); });
    parts = parts.concat(targetHayBits(t));
    if (r && r.sourceSubject) parts.push(subjectName(r.sourceSubject));
    return arNorm(parts.join(' '));
  }

  /* ---- notifications (local read/unread feed) ---- */
  function notifRead() { var s = S(); if (!s.notif || typeof s.notif !== 'object') s.notif = { a: {}, c: {}, d: {}, seed: false }; if (!s.notif.a) s.notif.a = {}; if (!s.notif.c) s.notif.c = {}; if (!s.notif.d) s.notif.d = {}; return s.notif; }
  function notifFeed() {
    var m = me(); if (!m) return [];
    var mid = String(m.id).toLowerCase(), rd = notifRead(), out = [];
    activeCards().forEach(function (c) {
      var ids = cardAssigneeIds(c), mine = ids.some(function (x) { return String(x).toLowerCase() === mid; });
      if (mine && String(c.createdBy).toLowerCase() !== mid) {
        var ka = 'a:' + c.id;
        out.push({ key: ka, kind: c.kind === 'request' ? 'request' : 'task', cardId: c.id, title: c.title, at: c.createdAt || c.updatedAt, unread: !rd.a[ka] });
      }
      if (c.kind === 'request' && String(c.createdBy).toLowerCase() === mid && cardDone(c)) {
        var kd = 'd:' + c.id;
        out.push({ key: kd, kind: 'done', cardId: c.id, title: c.title, at: c.updatedAt || c.createdAt, unread: !rd.d[kd] });
      }
    });
    (S().comments || []).forEach(function (cm) {
      if (String(cm.authorId).toLowerCase() === mid) return;
      var c = cardById(cm.cardId); if (!c) return;
      var ids = cardAssigneeIds(c), mine = ids.some(function (x) { return String(x).toLowerCase() === mid; }) || String(c.createdBy).toLowerCase() === mid;
      if (!mine) return;
      var kc = 'c:' + cm.id;
      out.push({ key: kc, kind: 'comment', cardId: cm.cardId, title: c.title, text: cm.text, by: cm.authorName || staffName(cm.authorId), at: cm.createdAt, unread: !rd.c[kc] });
    });
    out.sort(function (a, b) { return String(b.at || '').localeCompare(String(a.at || '')); });
    return out;
  }
  function unreadCount() { try { return notifFeed().filter(function (x) { return x.unread; }).length; } catch (e) { return 0; } }
  function seedNotifRead() {
    var s = S(); var rd = notifRead();
    notifFeed().forEach(function (it) {
      if (it.kind === 'comment') rd.c[it.key] = 1;
      else if (it.kind === 'done') rd.d[it.key] = 1;
      else rd.a[it.key] = 1;
    });
    rd.seed = true; s.notif = rd;
  }
  function markNotifRead(key) {
    var rd = notifRead(); if (!key) return;
    if (key.indexOf('c:') === 0) rd.c[key] = 1; else if (key.indexOf('d:') === 0) rd.d[key] = 1; else rd.a[key] = 1;
    persistSoon();
  }
  function markCardNotifsRead(cardId) {
    var rd = notifRead(); if (!cardId) return;
    rd.a['a:' + cardId] = 1; rd.d['d:' + cardId] = 1;
    (S().comments || []).forEach(function (cm) { if (cm.cardId === cardId) rd.c['c:' + cm.id] = 1; });
    persistSoon();
  }
  function markAllNotifsRead() {
    var rd = notifRead();
    notifFeed().forEach(function (it) {
      if (it.kind === 'comment') rd.c[it.key] = 1; else if (it.kind === 'done') rd.d[it.key] = 1; else rd.a[it.key] = 1;
    });
    persistSoon();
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
    var badge = $('trTabMyN'); if (badge) badge.textContent = String(myCards().filter(function (c) { return !myDone(c.id); }).length);
    var nb = $('trNotifN');
    if (nb) { var un = unreadCount(); nb.textContent = String(un); nb.className = 'tr-nbadge' + (un ? '' : ' off'); }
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
    if (r.data) {
      var prevStamp = (s.data && s.data._stamp) || 0;
      s.data = r.data; s.data._stamp = prevStamp + 1;
      if (!s.data.subjectMap) s.data.subjectMap = {};
      if (!s.data.groups) s.data.groups = Array.isArray(r.groups) ? r.groups : [];
      if (!s.data.calendar) s.data.calendar = { defaultDays: [0, 1, 2, 3, 4], levels: {}, types: {} };
    } else if (r.groups && s.data) { s.data.groups = r.groups; s.data._stamp = (s.data._stamp || 0) + 1; }
    if (r.prefs && typeof r.prefs === 'object') s.prefs = r.prefs;
    if (r.settings && typeof r.settings === 'object') s.settings = r.settings;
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
    /* first sync of this device/user marks existing feed items read */
    if (!s.notif || !s.notif.seed) seedNotifRead();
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
        if (seq === T.openSeq) { T.again = false; T.inFlight = {}; syncPromise = null; }
        return;
      }
      var sameSession = (seq === T.openSeq);
      var sameUser = String(T.code || '').trim().toLowerCase() === String(code).trim().toLowerCase();
      if (!sameSession && (T.appOpen || !sameUser)) { syncPromise = null; return; }
      var errs = [];
      (r.results || []).forEach(function (res) { if (res && res.ok === false) errs.push(res.error || 'error'); });
      T.outbox = (T.outbox || []).filter(function (o) { return !sentIds[o.opId]; });
      T.inFlight = {};
      if (sameSession && T.appOpen) {
        applyDelta(r);
        T.syncStatus = 'ok'; T.lastSync = Date.now();
        if (errs.length) {
          T.needFull = true; T.again = true;
          toast(tr('savedErrSync', { e: errs[0] }), 'er');
        }
        if (T.needFull) T.again = true;
        if (T.outbox.length > 100) T.again = true;
        persistNow();
        renderAll();
      } else {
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
  function postAction(action, payload) {
    var code = T.code;
    var body = JSON.stringify(Object.assign({ action: action, code: code }, payload || {}));
    var url = (typeof notifGasUrl === 'function' ? notifGasUrl() : '') + '?view=notify';
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: body })
      .then(function (res) { return res.json(); })
      .then(function (r) {
        if (!r || !r.ok) {
          var msg = (r && r.error) || 'error';
          if (/Unknown action|upgraded/i.test(msg)) msg = tr('serverOld');
          throw new Error(msg);
        }
        return r;
      });
  }

  /* ================================ PART 2 — UI ================================ */

  /* ---- extra i18n keys used by the UI layer ---- */
  TR_L.ar.selfTaskHint = 'بطاقة خاصة بك — المشرفون الذين يتابعونك سيرون ما أنجزته.';
  TR_L.ar.selfTaskTitle = 'مهمة لنفسي';
  TR_L.ar.dateFmt = 'شكل التاريخ والوقت';
  TR_L.ar.dateFmtHint = 'يظهر على البطاقات وفي الأرشيف. يعدّله المدير أو المشرف العام.';
  TR_L.ar.fmtNice = 'الأحد ٢١ ديسمبر · ٩:٣٠ ص';
  TR_L.ar.fmtNumeric = '21/12/2026 09:30';
  TR_L.ar.fmtIso = '2026-12-21 09:30';
  TR_L.ar.generalShort = 'عام';
  TR_L.ar.subjectSup = 'مشرف مادة';
  TR_L.ar.otherCols = 'أعمدة أخرى — اسحب لرؤيتها';
  TR_L.ar.newUnread = 'جديد';
  TR_L.ar.confirmSelfDone = 'إنهاء هذه المهمة؟';
  TR_L.ar.guideLbl = 'دليل مساحة العمل — خطوة بخطوة';
  TR_L.ar.guideIntro = 'اضغط على أي خطوة لفتح صورتها · الصور مطابقة للتطبيق';
  TR_L.ar.g1 = 'افتح مساحة العمل من بلاطة المهام في الصفحة الرئيسية';
  TR_L.ar.g2 = 'مهامي: أنهِ المهمة بزر ✓ — و«مهمة لنفسي» تُظهر لمشرفك ما تنجز';
  TR_L.ar.g3 = 'اللوحة: الأعمدة الثلاثة ظاهرة أعلى الشاشة بعدّاد — وبدون بحث مخفي';
  TR_L.ar.g4 = 'الوسوم: فلترة بأي عدد من الوسوم (تطابق أي أو الكل)';
  TR_L.ar.g5 = 'مهمة جديدة: اختر معلمين ومجموعات وصفوفاً ومواد معاً + لون البطاقة وطريقة التكليف';
  TR_L.ar.g6 = 'داخل البطاقة: نقاط المتابعة والتعليقات والنقل بين الأعمدة';
  TR_L.ar.g7 = 'المهام المتكررة على أيام الحصص الفعلية — وأوقفها بأسبوع الامتحانات';
  TR_L.ar.g8 = 'الفريق: تقدم كل معلم بالفلاتر — الأدوار والمجموعات من هنا';
  TR_L.ar.g9 = 'المكتبة: انسخ مهام المشرفين الآخرين لمعلميك بضغطة';
  TR_L.ar.g10 = 'الإشعارات والأرشيف: كل شيء يُقرأ ويُستعاد بسهولة';
  TR_L.en.selfTaskHint = 'A private card for you — supervisors who follow your work will see it.';
  TR_L.en.selfTaskTitle = 'Task for myself';
  TR_L.en.dateFmt = 'Date & time format';
  TR_L.en.dateFmtHint = 'Shown on cards and in the archive. Admin or general supervisor can change it.';
  TR_L.en.fmtNice = 'Sunday 21 December · 9:30 am';
  TR_L.en.fmtNumeric = '21/12/2026 09:30';
  TR_L.en.fmtIso = '2026-12-21 09:30';
  TR_L.en.generalShort = 'General';
  TR_L.en.subjectSup = 'Subject supervisor';
  TR_L.en.otherCols = 'More columns — swipe to see them';
  TR_L.en.newUnread = 'New';
  TR_L.en.confirmSelfDone = 'Complete this task?';
  TR_L.en.guideLbl = 'Workspace guide — step by step';
  TR_L.en.guideIntro = 'Tap any step to open its image · shots match the app';
  TR_L.en.g1 = 'Open the workspace from the tasks tile on home';
  TR_L.en.g2 = 'My Work: complete with ✓ — “Task for myself” shows your supervisor what you do';
  TR_L.en.g3 = 'Board: three clear column tabs with counts — nothing hidden';
  TR_L.en.g4 = 'Tags: filter by any number of tags (match any or all)';
  TR_L.en.g5 = 'New task: pick teachers + groups + classes + subjects together, color and assignment mode';
  TR_L.en.g6 = 'Inside a card: checkpoints, comments, move between columns';
  TR_L.en.g7 = 'Routines follow real session days — pause them for exam week';
  TR_L.en.g8 = 'Team: every teacher progress with filters — roles & groups live here';
  TR_L.en.g9 = 'Library: copy other supervisors tasks for your teachers in one tap';
  TR_L.en.g10 = 'Notifications & archive: everything readable and restorable';

  /* ---- palette (mirrors backend TRL_COLORS) + card colors ---- */
  var TR_UI_COLORS = ['red', 'orange', 'amber', 'lime', 'green', 'teal', 'sky', 'blue', 'violet', 'pink', 'rose', 'slate'];
  function colorOk(c) { return TR_UI_COLORS.indexOf(c) >= 0; }
  function nextColor() {
    try {
      var k = 'rls_tr_col_n', n = (Number(localStorage.getItem(k)) || 0) % TR_UI_COLORS.length;
      localStorage.setItem(k, String(n + 1));
      return TR_UI_COLORS[(n + 1) % TR_UI_COLORS.length];
    } catch (e) { return TR_UI_COLORS[Math.floor(Date.now() / 86400000) % TR_UI_COLORS.length]; }
  }
  function swatchRow(sel, act) {
    var h = '<div class="tr-swatches" role="group">';
    h += '<button type="button" data-tr="' + act + '" data-a="" class="tr-swatch tr-swatch-none' + (sel ? '' : ' on') + '" title="' + esc(tr('colorDefault')) + '">✕</button>';
    TR_UI_COLORS.forEach(function (c) {
      h += '<button type="button" data-tr="' + act + '" data-a="' + c + '" class="tr-swatch sw-' + c + (sel === c ? ' on' : '') + '" aria-label="' + c + '"></button>';
    });
    return h + '</div>';
  }

  /* ---- date/time formatting honoring the workspace setting ---- */
  function dateFmtMode() {
    var v = String((S().settings || {}).dateFormat || 'nice');
    return ['nice', 'numeric', 'iso'].indexOf(v) >= 0 ? v : 'nice';
  }
  function whenDate(ds, time, withDay) {
    ds = String(ds || ''); if (!ds) return '';
    ds = normDateStr_(ds);
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ds);
    time = normTime_(time);
    if (dateFmtMode() === 'iso') return ds.slice(0, 10) + (time ? ' ' + time.slice(0, 5) : '');
    if (dateFmtMode() === 'numeric' && m) {
      var s0 = Number(m[3]) + '/' + Number(m[2]) + '/' + m[1];
      if (time) { s0 += ' ' + fmtTime(time); }
      return s0;
    }
    return fmtDateTime(ds, time, withDay !== false);
  }
  function whenIso(iso, withDay) {
    if (!iso) return '';
    var d = (iso instanceof Date) ? iso : new Date(iso);
    if (isNaN(d.getTime())) { var pd = parseDate(String(iso).slice(0, 10)); return pd ? whenDate(todayStr(pd), '', withDay) : ''; }
    return whenDate(todayStr(d), pad(d.getHours()) + ':' + pad(d.getMinutes()), withDay);
  }

  /* ---------------------------------------------------------------- shell */
  function ensureShell() {
    if ($('trApp')) return;
    var app = document.createElement('div');
    app.id = 'trApp'; app.className = 'tr-app';
    app.setAttribute('dir', isAr() ? 'rtl' : 'ltr');
    app.innerHTML =
      '<div class="tr-hd">' +
        '<button class="tr-ib" id="trClose" data-tr="appClose" aria-label="' + esc(tr('close')) + '">✕</button>' +
        '<div class="tr-hd-t"><b id="trTitle">' + esc(tr('appTitle')) + '</b><span class="tr-sync" id="trSync"><span class="dot"></span><span></span></span></div>' +
        '<button class="tr-ib" id="trBell" data-tr="bell" aria-label="' + esc(tr('notifications')) + '">🔔<span class="tr-nbadge off" id="trNotifN">0</span></button>' +
        '<button class="tr-ib" id="trVA" data-tr="viewAsOpen" aria-label="' + esc(tr('viewAs')) + '" style="display:none">🎭</button>' +
        '<button class="tr-ib" id="trCfg" data-tr="cfg" aria-label="' + esc(tr('settings')) + '">⚙</button>' +
        '<button class="tr-ib" id="trRef" data-tr="ref" aria-label="' + esc(tr('refresh')) + '">⟳</button>' +
      '</div>' +
      '<div class="tr-tabs" id="trTabs"></div>' +
      '<div class="tr-vab" id="trVab" style="display:none"></div>' +
      '<div class="tr-body" id="trBody"><div class="tr-wrap" id="trWrap"></div></div>';
    document.body.appendChild(app);
  }
  /* v5.2 — keep the 🎭 button and the preview banner in sync with the real role */
  function renderViewAs() {
    var va = $('trVA');
    var real = realMe();
    if (va) va.style.display = (real && real.role === 'admin') ? '' : 'none';
    var bar = $('trVab');
    if (!bar) return;
    if (T.viewAs && real && real.role === 'admin') {
      var st = idx().staffByLower[String(T.viewAs).toLowerCase()];
      if (!st) { T.viewAs = null; bar.style.display = 'none'; return; }
      bar.style.display = '';
      bar.innerHTML = '<span class="tx">🎭 ' + esc(tr('viewAsOn', { n: st.name })) + '</span>' +
        '<button class="tr-btn sm" data-tr="viewAsExit">' + esc(tr('viewAsExit')) + '</button>';
    } else bar.style.display = 'none';
  }
  function tabDefs() {
    var a = [{ id: 'my', k: 'tabMy' }, { id: 'board', k: 'tabBoard' }];
    if (isManager()) a.push({ id: 'routines', k: 'tabRoutines' });
    a.push({ id: 'notes', k: 'tabNotes' });
    if (isManager()) a.push({ id: 'team', k: 'tabTeam' }, { id: 'library', k: 'tabLibrary' });
    return a;
  }
  function renderTabs() {
    var host = $('trTabs'); if (!host) return;
    var defs = tabDefs();
    if (tabDefs().every(function (d) { return d.id !== T.tab; })) T.tab = 'my';
    host.innerHTML = defs.map(function (d) {
      var badge = d.id === 'my' ? '<span class="n" id="trTabMyN">0</span>' : '';
      return '<button class="tr-tab' + (T.tab === d.id ? ' on' : '') + '" data-tr="tab" data-a="' + d.id + '">' + esc(tr(d.k)) + badge + '</button>';
    }).join('');
  }
  function renderAll() { renderTabs(); renderBody(); renderSync(); renderViewAs(); }
  function renderBody() {
    var host = $('trWrap'); if (!host) return;
    if (!S().loaded) {
      host.innerHTML = '<div class="tr-load"><div class="tr-spin"></div>' + esc(tr('loading')) + '</div>';
      renderSync(); return;
    }
    if (T.tab === 'my') renderMy(host);
    else if (T.tab === 'board') renderBoard(host);
    else if (T.tab === 'routines') renderRoutines(host);
    else if (T.tab === 'notes') renderNotes(host);
    else if (T.tab === 'team') renderTeam(host);
    else if (T.tab === 'library') renderLibrary(host);
    else renderMy(host);
  }
  function scrollTop() { var b = $('trBody'); if (b) b.scrollTop = 0; }

  /* ------------------------------------------------------------- sheets */
  function openSheet(inner, o) {
    o = o || {};
    closeSheet(true);
    var ov = document.createElement('div');
    ov.className = 'tr-ov'; ov.id = 'trOv';
    ov.innerHTML = '<div class="tr-sheet" role="dialog" aria-modal="true">' +
      (o.noHd ? '' : '<div class="tr-sh-hd"><b>' + esc(o.title || '') + '</b>' + (o.hdExtra || '') +
        '<button class="tr-ib" data-tr="sheetClose">✕</button></div>') +
      '<div class="tr-sh-bd" id="trShBody">' + inner + '</div>' +
      (o.footer ? '<div class="tr-sh-ft">' + o.footer + '</div>' : '') + '</div>';
    document.body.appendChild(ov);
    ov.addEventListener('click', function (e) { if (e.target === ov && o.dismiss !== false) closeSheet(); });
    T.openSheet = ov;
    return ov;
  }
  function sheetBody(html) { var b = $('trShBody'); if (b) b.innerHTML = html; }
  function closeSheet(keep) {
    var ov = $('trOv'); if (ov) ov.remove();
    /* keep=true = replace path (openSheet): the caller just set fresh compose state —
       never null it or every composer renders dead. Reset only on a real close. */
    if (!keep) {
      T.openSheet = null; T.compose = null; T.pauseId = null; T.grpEdit = null; T.rolesDraft = null; T._openCard = null;
      if (T.appOpen) { renderAll(); }
    } else if (T.openSheet) { T.openSheet = null; }
  }

  function unreadMap() {
    var m = {}; try { notifFeed().forEach(function (x) { if (x.unread) m[x.cardId] = 1; }); } catch (e) {}
    return m;
  }
  function originChip(c) {
    var m = me(); if (!m) return '';
    var bits = [];
    if (c.sourceSubject) bits.push('<span class="tr-chip tr-ori">' + esc(subjectName(c.sourceSubject)) + '</span>');
    var who = c.createdByName || staffName(c.createdBy);
    var role = (idx().staffByLower[String(c.createdBy || '').toLowerCase()] || {}).role;
    var ico = role === 'admin' ? '👑' : (role === 'gsup' ? '🌟' : (role === 'ssup' ? '📘' : '👤'));
    bits.push('<span class="tr-chip tr-by">' + ico + ' ' + esc(who) + '</span>');
    return bits.join('');
  }
  function roleBadge(st) {
    if (!st) return '';
    if (st.role === 'admin') return '<span class="tr-chip tr-role-adm">👑 ' + esc(tr('admin')) + '</span>';
    if (st.role === 'gsup') return '<span class="tr-chip tr-role-gs">🌟 ' + esc(tr('gsup')) + '</span>';
    if (st.role === 'ssup') {
      var subs = (st.subjects || []).map(subjectName).join(isAr() ? '، ' : ', ');
      return '<span class="tr-chip tr-role-ss">📘 ' + esc(tr('subjectSup')) + (subs ? ' · ' + esc(subs) : '') + '</span>';
    }
    return '<span class="tr-chip">' + esc(tr('teacher')) + '</span>';
  }

  /* --------------------------------------------------------------- open/close */
  function doOpen() {
    if (T.ready) return T.ready;
    T.ready = new Promise(function (res) {
      var fin = function () { res(); };
      try {
        if (!window.indexedDB) { fin(); return; }
        openDB().then(function (db) {
          T.db = db;
          T.uk = 'u' + hash(String(T.code || '').toLowerCase());
          return Promise.all([dbGet(T.uk + 'state'), dbGet(T.uk + 'outbox')]);
        }).then(function (r) {
          var st = r && r[0];
          if (st && st.rev != null) T.state = st;
          var ob = r && r[1];
          if (Array.isArray(ob)) T.outbox = ob;
          else { var m = readOutboxMirror(); if (m.length) T.outbox = m; }
          fin();
        }).catch(function () { fin(); });
      } catch (e) { fin(); }
    });
    return T.ready;
  }
  function openWorkspace() {
    var code = String((typeof notifTeacherId === 'function' ? notifTeacherId() : '') || '').trim();
    if (!code) { toast(tr('noCode'), 'er'); try { var sv = document.getElementById('settingsBtn'); if (sv) sv.click(); } catch (e) {} return; }
    ensureShell();
    T.code = code; T.appOpen = true; T.openSeq = (T.openSeq || 0) + 1;
    if (T.tabDefsOk !== code) { /* fresh code: keep prior local state if same user hash */ T.tabDefsOk = code; }
    if (S().me && String(S().me.id).toLowerCase() !== code.toLowerCase()) { T.state = null; T.outbox = []; }
    doOpen().then(function () {
      renderAll();
      syncNow(false);
    });
    document.body.classList.add('tr-lock');
    var p = new URLSearchParams(location.search);
    if (p.get('open') === 'tasks') { try { history.replaceState(null, '', location.pathname); } catch (e) {} }
  }
  function closeWorkspace() {
    T.appOpen = false; T.openSeq = (T.openSeq || 0) + 1;
    closeSheet(true);
    T.compose = null; T.pauseId = null; T.grpEdit = null; T.viewAs = null; T._vaQ = ''; T._vaRole = 'all';
    var app = $('trApp'); if (app) app.remove();
    var tst = $('trToast'); if (tst) tst.remove();
    document.body.classList.remove('tr-lock');
    try { persistNow(); } catch (e) {}
  }
  window.trelloTasksOpen = openWorkspace;
  try {
    window.addEventListener('DOMContentLoaded', function () {
      var p = new URLSearchParams(location.search);
      if (p.get('open') === 'tasks') setTimeout(function () { try { openWorkspace(); } catch (e) {} }, 300);
    });
  } catch (eDl) {}
  ['online', 'offline'].forEach(function (ev) {
    window.addEventListener(ev, function () { renderSync(); if (T.appOpen && navigator.onLine) syncNow(false); });
  });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && T.appOpen) syncNow(false);
  });
  window.addEventListener('pagehide', function () { try { if (T.appOpen) persistNow(); } catch (e) {} });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && T.appOpen && T.openSheet) closeSheet();
  });

  /* ------------------------------------------------------- event dispatch */
  document.addEventListener('click', function (e) {
    if (!T.appOpen) return;
    var el = e.target.closest('[data-tr]');
    if (!el) return;
    var act = el.getAttribute('data-tr'), a = el.getAttribute('data-a') || '', b = el.getAttribute('data-b') || '';
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return;
    if (el.tagName === 'LABEL' || el.tagName === 'SUMMARY') return;
    e.preventDefault();
    try { TR_ACT[act] && TR_ACT[act](a, b, el); } catch (err) { try { toast(String(err && err.message || err), 'er'); } catch (e2) {} }
  });
  document.addEventListener('input', function (e) {
    if (!T.appOpen) return;
    var el = e.target.closest('[data-q]');
    if (el) {
      var k = el.getAttribute('data-q');
      T[k] = el.value;
      /* tab searches: refresh ONLY the results container so the input keeps
         focus, the caret and the mobile keyboard (v5.1.2) */
      if (RES_Q[k]) refreshResDebounced(); else renderBodyDebounced();
      return;
    }
    var f = e.target.closest('[data-cf]');
    if (f) { composeField(f.getAttribute('data-cf'), f.value, f); return; }
  });
  document.addEventListener('change', function (e) {
    if (!T.appOpen) return;
    var f = e.target.closest('[data-cf]');
    if (f) { composeField(f.getAttribute('data-cf'), f.value, f); return; }
    var s = e.target.closest('[data-sel]');
    if (s) { TR_SEL[s.getAttribute('data-sel')] && TR_SEL[s.getAttribute('data-sel')](s.value, s); return; }
  });
  var _rbT = null;
  function renderBodyDebounced() { clearTimeout(_rbT); _rbT = setTimeout(function () { if (T.appOpen) renderBody(); }, 240); }

  /* ---- results-only refresh: typing in a search box must NEVER rebuild the
     input itself (focus/keyboard/caret loss made search feel dead). Every tab
     renders its results into <div id="trRes">; these fns swap just that. ---- */
  var RES_Q = { myQ: 1, boardQ: 1, routineQ: 1, teamQ: 1, libQ: 1 };
  function refreshRes() {
    if (!T.appOpen) return;
    try {
      if (T.tab === 'my') myResRefresh();
      else if (T.tab === 'board') boardResRefresh();
      else if (T.tab === 'routines') routineResRefresh();
      else if (T.tab === 'team') teamResRefresh();
      else if (T.tab === 'library') libResRefresh();
    } catch (e) { renderBody(); }
  }
  function refreshResDebounced() { clearTimeout(T._resT); T._resT = setTimeout(refreshRes, 140); }

  var TR_SEL = {};

  /* ------------------------------------------------------ tag filter sheet */
  function tagFilterList() {
    var q = String(T._tagQ || '');
    var tags = allTags().filter(function (t) { return hayHas(t, q); });
    var cur = T[(T._tagCtx || 'board') + 'Tags'] || [];
    return tags.length ? tags.map(function (t) {
      return '<button class="tr-pchip' + (cur.indexOf(t) >= 0 ? ' on' : '') + '" data-tr="tagSel" data-a="' + esc(t) + '" data-c="' + esc(T._tagCtx || 'board') + '">' + esc(t) + '</button>';
    }).join('') : '<div class="tr-empty">' + esc(tr('libraryEmpty')) + '</div>';
  }
  function tagListRefresh() { var el = $('trTagFList'); if (el) el.innerHTML = tagFilterList(); }
  function tagFilterSheet(ctx) {
    T.compose = null; T.grpEdit = null; T.rolesDraft = null;
    var cur = T[ctx + 'Tags'] || [], mode = T[ctx + 'TagMode'] || 'all';
    T._tagCtx = ctx; T._tagQ = '';
    var html = '<div class="tr-sub">' + esc(tr('tagsHint')) + '</div>' +
      '<div class="tr-rowbtns"><button class="tr-btn sm' + (mode === 'all' ? ' pri' : '') + '" data-tr="tagMode" data-a="all" data-c="' + ctx + '">' + esc(tr('tagMatchAll')) + '</button>' +
      '<button class="tr-btn sm' + (mode === 'any' ? ' pri' : '') + '" data-tr="tagMode" data-a="any" data-c="' + ctx + '">' + esc(tr('tagMatchAny')) + '</button>' +
      '<button class="tr-btn sm dng" data-tr="tagClear" data-c="' + ctx + '">' + esc(tr('clearFilters')) + '</button></div>' +
      '<input class="tr-in" data-cf="tagQ" value="" placeholder="' + esc(tr('searchTags')) + '">' +
      '<div class="tr-pchips" id="trTagFList">' + tagFilterList() + '</div>';
    openSheet(html, { title: tr('tags'), hdExtra: '<span class="tr-badge">' + cur.length + '</span>' });
  }
  var TR_ACT = {};

  /* ------------------------------------------------------------- ops out */
  function pushOp(t, d) {
    /* v5.2 — read-only guarantee in role-preview mode */
    if (T.viewAs) { toast(tr('viewAsOnly'), 'er'); return null; }
    var op = { opId: uid('op'), t: t, d: d || {} };
    T.outbox.push(op);
    try { applyOpLocal(op); } catch (e) {}
    persistSoon();
    scheduleSync(900);
    return op;
  }
  function recomputeLocal(c) {
    var ids = cardAssigneeIds(c);
    var done = 0;
    ids.forEach(function (id) { var p = personOf(c.id, id); if (p && p.done) done++; });
    var want = c.listId;
    if (c.assignMode === 'any') { if (done > 0) want = 'done'; else if (c.listId === 'done') want = 'doing'; }
    else { if (ids.length > 0 && done === ids.length) want = 'done'; else if (c.listId === 'done') want = 'doing'; }
    if (want !== c.listId) c.listId = want;
    return { total: ids.length, done: done };
  }
  function applyOpLocal(op) {
    var t = op.t, d = op.d || {}, m = me(); if (!m) return;
    var c, i, p;
    if (t === 'card.add') {
      c = d.card || {};
      if (!cardById(c.id)) {
        S().cards.push({ id: c.id, listId: c.listId || 'todo', title: c.title || '', details: c.details || '',
          priority: c.priority || 'normal', color: c.color || '', due: c.due || '', dueTime: c.dueTime || '',
          labels: (c.labels || []).slice(), targets: rawTargets(c.targets), kind: c.kind || 'task',
          checklist: (c.checklist || []).slice(), order: (S().cards.length + 1), createdBy: m.id, createdByName: m.name,
          createdAt: nowIso(), updatedAt: nowIso(), archived: false, rev: 0, routineId: '', occurrenceKey: '', originDate: '',
          assignMode: c.assignMode || 'all', archivedAt: '', sourceSubject: c.sourceSubject || '' });
      }
    } else if (t === 'card.update') {
      c = cardById(d.id); if (!c) return;
      var p2 = d.patch || {};
      ['title', 'details', 'priority', 'color', 'due', 'dueTime', 'assignMode'].forEach(function (k) { if (p2[k] != null) c[k] = p2[k]; });
      if (p2.labels != null) c.labels = (p2.labels || []).slice();
      if (p2.targets != null) c.targets = rawTargets(p2.targets);
      if (p2.listId != null) c.listId = p2.listId;
      if (p2.checklist != null) c.checklist = (p2.checklist || []).slice();
      c.updatedAt = nowIso();
    } else if (t === 'card.move') {
      c = cardById(d.id); if (!c) return;
      var ids = cardAssigneeIds(c);
      if (d.listId === 'done') {
        if (isManager() && staffCanEditCard(c)) ids.forEach(function (id2) { var pp = personOf(c.id, id2) || { cardId: c.id, userId: id2, done: false, ticks: {} }; pp.done = true; pp.doneAt = nowIso(); if (!S().people.some(function (x) { return x.cardId === c.id && String(x.userId).toLowerCase() === String(id2).toLowerCase(); })) S().people.push(pp); });
        else { var mp = personOf(c.id, m.id) || { cardId: c.id, userId: m.id, done: false, ticks: {} }; mp.done = true; mp.doneAt = nowIso(); if (!S().people.some(function (x) { return x.cardId === c.id && String(x.userId).toLowerCase() === String(m.id).toLowerCase(); })) S().people.push(mp); }
      } else {
        S().people.forEach(function (pp) { if (pp.cardId === c.id && pp.done && (isManager() || String(pp.userId).toLowerCase() === String(m.id).toLowerCase())) { pp.done = false; pp.doneAt = ''; } });
        c.listId = d.listId;
      }
      c.updatedAt = nowIso();
    } else if (t === 'card.done') {
      c = cardById(d.id); if (!c) return;
      p = personOf(c.id, m.id) || { cardId: c.id, userId: m.id, done: false, doneAt: '', ticks: {} };
      p.done = !!d.done; p.doneAt = d.done ? nowIso() : '';
      if (!S().people.some(function (x) { return x.cardId === c.id && String(x.userId).toLowerCase() === String(m.id).toLowerCase(); })) S().people.push(p);
      recomputeLocal(c);
    } else if (t === 'card.tick') {
      c = cardById(d.cardId); if (!c) return;
      p = personOf(c.id, m.id) || { cardId: c.id, userId: m.id, done: false, doneAt: '', ticks: {} };
      p.ticks = p.ticks || {};
      if (d.done) p.ticks[d.itemId] = true; else { delete p.ticks[d.itemId]; if (p.done) { p.done = false; p.doneAt = ''; } }
      if (!S().people.some(function (x) { return x.cardId === c.id && String(x.userId).toLowerCase() === String(m.id).toLowerCase(); })) S().people.push(p);
      recomputeLocal(c);
    } else if (t === 'checkpoint') {
      c = cardById(d.cardId); if (!c) return;
      c.checklist = c.checklist || [];
      var idxp = -1;
      for (i = 0; i < c.checklist.length; i++) if (c.checklist[i].id === d.itemId) { idxp = i; break; }
      if (d.action === 'add') c.checklist.push({ id: d.itemId || uid('p'), text: String(d.text || '') });
      else if (d.action === 'update' && idxp >= 0) c.checklist[idxp].text = String(d.text || '');
      else if (d.action === 'del' && idxp >= 0) c.checklist.splice(idxp, 1);
      else if (d.action === 'move' && idxp >= 0) { var mv = c.checklist.splice(idxp, 1)[0]; c.checklist.splice(Math.max(0, Math.min(c.checklist.length, Number(d.toIndex) || 0)), 0, mv); }
      c.updatedAt = nowIso();
    } else if (t === 'card.archive') {
      c = cardById(d.id); if (c) { c.archived = true; c.archivedAt = nowIso(); }
    } else if (t === 'card.restore') {
      c = cardById(d.id); if (c) { c.archived = false; c.archivedAt = ''; if (d.reopen && isManager()) { S().people.forEach(function (pp) { if (pp.cardId === c.id && pp.done) { pp.done = false; pp.doneAt = ''; } }); if (c.listId === 'done') c.listId = 'doing'; } }
    } else if (t === 'comment.add') {
      if (d.id && !S().comments.some(function (x) { return x.id === d.id; })) {
        S().comments.push({ id: d.id, cardId: d.cardId, authorId: m.id, authorName: m.name, text: String(d.text || ''), createdAt: nowIso(), rev: 0 });
      }
    } else if (t === 'routine.add' || t === 'routine.update') {
      var r = routineById(d.id || (d.routine && d.routine.id) || '');
      var x = d.routine || d.patch || {};
      if (!r && t === 'routine.add') {
        r = { id: x.id, title: x.title || '', details: x.details || '', priority: x.priority || 'normal', color: x.color || '',
          labels: (x.labels || []).slice(), targets: rawTargets(x.targets), checklist: (x.checklist || []).slice(),
          schedule: x.schedule || { kind: 'once' }, paused: false, archived: false, createdBy: m.id, createdByName: m.name,
          createdAt: nowIso(), updatedAt: nowIso(), rev: 0, pauses: (x.pauses || []).slice(), assignMode: x.assignMode || 'all', sourceSubject: x.sourceSubject || '' };
        S().routines.push(r);
      } else if (r) {
        ['title', 'details', 'priority', 'color'].forEach(function (k) { if (x[k] != null) r[k] = x[k]; });
        if (x.labels != null) r.labels = (x.labels || []).slice();
        if (x.checklist != null) r.checklist = (x.checklist || []).slice();
        if (x.schedule != null) r.schedule = x.schedule;
        if (x.assignMode != null) r.assignMode = x.assignMode;
        if (x.pauses != null) r.pauses = (x.pauses || []).slice();
        if (x.paused != null) r.paused = !!x.paused;
        if (x.targets != null) r.targets = rawTargets(x.targets);
        r.updatedAt = nowIso();
      }
    } else if (t === 'routine.archive') {
      var r3 = routineById(d.id); if (r3) { r3.archived = true; r3.paused = true; }
    } else if (t === 'routine.restore') {
      var r4 = routineById(d.id); if (r4) { r4.archived = false; r4.paused = false; }
    } else if (t === 'note.add') {
      var nn = d.note || {};
      if (nn.id && !noteById(nn.id)) {
        S().notes.push({ id: nn.id, text: nn.text || '', kind: nn.kind || 'note', targets: rawTargets(nn.targets),
          pinned: !!nn.pinned, expiresAt: nn.expiresAt || '', createdBy: m.id, createdByName: m.name,
          createdAt: nowIso(), archived: false, rev: 0 });
      }
    } else if (t === 'note.archive') {
      var n2 = noteById(d.id); if (n2) n2.archived = true;
    } else if (t === 'note.restore') {
      var n3 = noteById(d.id); if (n3) n3.archived = false;
    } else if (t === 'group.save') {
      var g = d.group || {};
      var gg = groupById(g.id);
      if (!gg) S().data.groups = (S().data.groups || []).concat([{ id: g.id, name: g.name || '', description: g.description || '', members: (g.members || []).slice(), requestable: !!g.requestable, archived: false, rev: 0 }]);
      else { gg.name = g.name || gg.name; if (g.description != null) gg.description = g.description; gg.members = (g.members || []).slice(); if (g.requestable != null) gg.requestable = !!g.requestable; }
      if (S().data._idx) S().data._idxRev = -1;
    } else if (t === 'group.archive') {
      var g2 = groupById(d.id); if (g2) g2.archived = true;
    } else if (t === 'prefs.save') {
      var pr = d.prefs || {}; Object.keys(pr).forEach(function (k) { if (typeof pr[k] === 'boolean') S().prefs[k] = pr[k]; });
    } else if (t === 'settings.save') {
      var st2 = d; Object.keys(st2).forEach(function (k) { if (k !== 'opId' && k !== 't' && k !== 'd') S().settings[k] = st2[k]; });
    }
  }

  /* ------------------------------------------------------------- my work */
  function dueState(c) {
    if (!c.due || cardDone(c)) return 0;
    var t = todayStr();
    if (c.due < t) return -1;
    if (c.due === t) return 1;
    return 2;
  }
  function myRowHtml(c, un) {
    var m = me(); if (!m) return '';
    var done = myDone(c.id) || cardDone(c);
    var pend = 0;
    (c.checklist || []).forEach(function (it) { if (!myTick(c.id, it.id)) pend++; });
    var ds = dueState(c);
    var chips = [];
    if (c.kind === 'request') chips.push('<span class="tr-chip req">' + esc(tr('sentReq')) + '</span>');
    if (c.routineId) chips.push('<span class="tr-chip rou">' + esc(tr('recurringCard')) + '</span>');
    if (c.due) chips.push('<span class="tr-chip ' + (ds < 0 ? 'late' : 'due') + '">' + (ds < 0 ? '⚠ ' : '🗓 ') + esc(whenDate(c.due, c.dueTime)) + '</span>');
    if (c.sourceSubject) chips.push('<span class="tr-chip tr-ori">' + esc(subjectName(c.sourceSubject)) + '</span>');
    if ((c.labels || []).length) chips.push(tagChips(c.labels, 3));
    if (pend && !done) chips.push('<span class="tr-pend">' + pend + '</span>');
    var unDot = un ? '<span class="tr-undot" title="' + esc(tr('newUnread')) + '"></span>' : '';
    var colCls = colorOk(c.color) ? ' tr-c-' + c.color : '';
    var chips2 = chips.slice();
    if (String(c.createdBy || '').toLowerCase() !== m.id.toLowerCase()) {
      var who = c.createdByName || staffName(c.createdBy);
      if (who) chips2.push('<span class="tr-chip tr-by">' + esc(who) + '</span>');
    }
    return '<div class="tr-mrow' + (done ? ' done' : '') + colCls + '" data-tr="cardOpen" data-a="' + esc(c.id) + '">' +
      '<button class="tr-check' + (done ? ' on' : '') + '" data-tr="mydone" data-a="' + esc(c.id) + '" aria-label="' + esc(tr('markDone')) + '">✓</button>' +
      '<div class="tr-mmain">' + unDot + '<div class="tr-mtitle">' + esc(c.title) + '</div>' +
      (c.details ? '<div class="tr-mdesc">' + esc(c.details) + '</div>' : '') +
      '<div class="tr-chips">' + chips2.join('') + '</div></div></div>';
  }
  function myResHtml() {
    var m = me(); if (!m) return '';
    var un = unreadMap();
    var cards = myCards();
    var mid = m.id.toLowerCase();
    var q = String(T.myQ || '');
    if (q) cards = cards.filter(function (c) { return hayHas(cardHay(c), q); });
    cards = cards.filter(function (c) { return matchTags(c.labels, T.myTags, T.myTagMode); });
    var myReq = cards.filter(function (c) { return c.kind === 'request' && String(c.createdBy).toLowerCase() === mid && !cardDone(c); });
    var asg = cards.filter(function (c) { return !(c.kind === 'request' && String(c.createdBy).toLowerCase() === mid); });
    var over = asg.filter(function (c) { return dueState(c) < 0; });
    var tod = asg.filter(function (c) { return dueState(c) === 1; });
    var up = asg.filter(function (c) { return dueState(c) === 2 || (!c.due && !cardDone(c)); });
    var dn = asg.filter(function (c) { return cardDone(c); });
    var filtersOn = q || (T.myTags || []).length;
    var h = (filtersOn ? '<div class="tr-rowbtns"><button class="tr-btn sm dng" data-tr="tagClear" data-c="my">' + esc(tr('clearFilters')) + '</button></div>' : '');
    function sec(key, arr) {
      if (!arr.length) return '';
      return '<div class="tr-sec">' + esc(tr(key)) + '<span class="cnt">' + arr.length + '</span></div>' +
        arr.map(function (c) { return myRowHtml(c, !!un[c.id]); }).join('');
    }
    h += sec('overdue', over) + sec('today', tod) + sec('upcoming', up) + sec('sentReq', myReq) + sec('completed', dn);
    if (!cards.length) h += '<div class="tr-empty">' + esc(tr('noMyCards')) + '</div>';
    return h;
  }
  function myResRefresh() { var el = $('trRes'); if (el) el.innerHTML = myResHtml(); }
  function renderMy(host) {
    var m = me(); if (!m) return;
    var h = '<div class="tr-h2">' + esc(tr('hello', { n: m.name })) + '<span class="sp"></span>' +
      '<button class="tr-btn sm pri" data-tr="composeSelf">' + esc(tr('selfTaskTitle')) + '</button>' +
      '<button class="tr-btn sm" data-tr="composeReq">' + esc(tr('newRequest')) + '</button>' +
      (isManager() ? '<button class="tr-btn sm" data-tr="composeCard">' + esc(tr('newCard')) + '</button>' : '') + '</div>' +
      '<div class="tr-fbar"><input class="tr-in" data-q="myQ" value="' + esc(T.myQ || '') + '" placeholder="' + esc(tr('searchMy')) + '">' +
      '<button class="tr-btn' + ((T.myTags || []).length ? ' pri' : '') + '" data-tr="tagsOpen" data-a="my">#' + ((T.myTags || []).length || '') + '</button></div>';
    host.innerHTML = '<div class="tr-wrap">' + h + '<div id="trRes">' + myResHtml() + '</div></div>';
  }
  TR_ACT.tab = function (a) { T.tab = a; scrollTop(); renderAll(); if (a === 'library') loadLibrary(); };
  TR_ACT.appClose = function () { closeWorkspace(); };
  TR_ACT.sheetClose = function () { closeSheet(); };
  TR_ACT.ref = function () { syncNow(false); toast(tr('refresh')); };
  TR_ACT.tagsOpen = function (a) { tagFilterSheet(a || 'board'); };
  TR_ACT.tagSel = function (a, b, el) {
    var ctx = el.getAttribute('data-c') || T._tagCtx || 'board';
    var arr = T[ctx + 'Tags'] = T[ctx + 'Tags'] || [];
    var i = arr.indexOf(a);
    if (i >= 0) arr.splice(i, 1); else arr.push(a);
    if (el.classList) el.classList.toggle('on');
    var badge = document.querySelector('.tr-sh-hd .tr-badge');
    if (badge) badge.textContent = String(arr.length);
  };
  TR_ACT.tagMode = function (a, b, el) {
    var ctx = el.getAttribute('data-c') || T._tagCtx || 'board';
    T[ctx + 'TagMode'] = a;
    var btns = document.querySelectorAll('.tr-sh-bd [data-tr="tagMode"]');
    Array.prototype.forEach.call(btns, function (x) { x.classList.toggle('pri', x.getAttribute('data-a') === a); });
  };
  TR_ACT.tagClear = function (a, b, el) {
    var ctx = el.getAttribute('data-c') || T._tagCtx || 'board';
    T[ctx + 'Tags'] = [];
    if (T[ctx + 'Q'] != null) T[ctx + 'Q'] = '';
    closeSheet();
  };
  TR_ACT.mydone = function (a) {
    var c = cardById(a); if (!c) return;
    var want = !myDone(a);
    if (want) {
      var pend = (c.checklist || []).filter(function (it) { return !myTick(a, it.id); }).length;
      if (pend && !confirmBox(tr('doneConfirm'))) return;
      markCardNotifsRead(a);
    }
    pushOp('card.done', { id: a, done: want });
    renderAll();
  };
  TR_ACT.bell = function () { openNotifs(); };
  TR_ACT.cfg = function () { openSettings(); };
  TR_ACT.notifAll = function () { markAllNotifsRead(); renderSync(); openNotifs(); };
  TR_ACT.notifOpen = function (a) {
    var key = a, cardId = key.split(':').slice(1).join(':');
    markNotifRead(key);
    renderSync();
    if (cardId && cardById(cardId)) { openCardSheet(cardId); } else { openNotifs(); }
  };

  /* -------------------------------------------------------- notifications */
  function openNotifs() {
    T.compose = null;
    var feed = notifFeed();
    var h = '<div class="tr-rowbtns"><button class="tr-btn sm pri" data-tr="notifAll">' + esc(tr('markAllRead')) + '</button></div>';
    if (!feed.length) h += '<div class="tr-empty">' + esc(tr('notifEmpty')) + '</div>';
    h += feed.slice(0, 120).map(function (x) {
      var ico = x.kind === 'comment' ? '💬' : x.kind === 'done' ? '✅' : x.kind === 'request' ? '📨' : '📋';
      return '<div class="tr-mrow' + (x.unread ? ' tr-unread' : '') + '" data-tr="notifOpen" data-a="' + esc(x.key) + '">' +
        '<div class="tr-nico">' + ico + '</div><div class="tr-mmain"><div class="tr-mtitle">' + esc(x.title) + '</div>' +
        (x.text ? '<div class="tr-mdesc">' + esc(x.text) + '</div>' : '') +
        '<div class="tr-chips"><span class="tr-chip">' + esc(whenIso(x.at)) + '</span>' +
        (x.by ? '<span class="tr-chip tr-by">' + esc(x.by) + '</span>' : '') + '</div></div>' +
        (x.unread ? '<span class="tr-undot"></span>' : '') + '</div>';
    }).join('');
    openSheet(h, { title: tr('notifications'), hdExtra: '<span class="tr-nbadge' + (unreadCount() ? '' : ' off') + '">' + unreadCount() + '</span>' });
  }

  /* ------------------------------------------------- manage targets mirror */
  function canManageTargets(t, mObj) {
    var m = mObj || me(); if (!m) return false;
    if (m.role === 'admin') return true;
    if (!isManager()) return false;
    t = rawTargets(t);
    var hasG = hasGroup(t);
    if (m.stages && m.stages.length) {
      var i;
      for (i = 0; i < t.stages.length; i++) if (!stageIn(m.stages, t.stages[i])) return false;
      for (i = 0; i < t.classes.length; i++) { var cls = idx().classById[t.classes[i]]; if (!cls || !stageIn(m.stages, cls.level)) return false; }
      for (i = 0; i < t.types.length; i++) if (!stageIn(m.stages, String(t.types[i]).split('_')[0])) return false;
    }
    var exp = explicitIds(t);
    if (m.role === 'ssup') {
      var a2;
      for (a2 = 0; a2 < t.subjects.length; a2++) if (!subjIn(m.subjects, t.subjects[a2])) return false;
      if (exp.length) { for (a2 = 0; a2 < exp.length; a2++) if (!inScope(m, exp[a2])) return false; return true; }
      if (!hasG) return false;
      var rows = (D().teach || []).filter(function (r) {
        var c = idx().classById[r[0]];
        if (m.stages && m.stages.length && !(c && stageIn(m.stages, c.level))) return false;
        if (!subjIn(m.subjects, r[1])) return false;
        if (t.classes && t.classes.length && t.classes.indexOf(r[0]) < 0) return false;
        if (t.stages && t.stages.length && !(c && t.stages.indexOf(c.level) >= 0)) return false;
        if (t.types && t.types.length && !(c && t.types.indexOf(c.typeKey) >= 0)) return false;
        if (t.subjects && t.subjects.length && t.subjects.indexOf(r[1]) < 0) return false;
        return true;
      });
      return rows.length > 0;
    }
    if (m.role === 'gsup') {
      if (exp.length) { for (var g2 = 0; g2 < exp.length; g2++) if (!inScope(m, exp[g2])) return false; return true; }
      if (hasG) return true;
      var res = resolveTargets(t);
      if (!res.length) return false;
      for (var p2 = 0; p2 < res.length; p2++) if (!inScope(m, res[p2])) return false;
      return true;
    }
    return false;
  }
  function ownerRoleOf(c) { return (idx().staffByLower[String(c.createdBy || '').toLowerCase()] || {}).role || 'teacher'; }
  function canArchiveCard(c) {
    var m = me(); if (!m || !c) return false;
    if (m.role === 'admin') return true;
    if (String(c.createdBy || '').toLowerCase() === m.id.toLowerCase()) return true;
    if (isManager()) {
      if (['admin', 'gsup', 'ssup'].indexOf(ownerRoleOf(c)) >= 0) return true;
      if (canManageTargets(c.targets, m)) return true;
      return false;
    }
    return cardAssigneeIds(c).some(function (x) { return String(x).toLowerCase() === m.id.toLowerCase(); });
  }
  function canMoveCard(c) {
    var m = me(); if (!m || !c) return false;
    if (c.archived) return false;
    if (staffCanEditCard(c) && isManager()) return true;
    return cardAssigneeIds(c).some(function (x) { return String(x).toLowerCase() === m.id.toLowerCase(); });
  }

  /* ----------------------------------------------------------------- board */
  var TR_LISTS = ['todo', 'doing', 'done'];
  function boardCards() {
    var q = String(T.boardQ || '');
    var arr = activeCards().filter(function (c) {
      if (T.boardFilter === 'mine' && !myCards().some(function (x) { return x.id === c.id; })) return false;
      if (T.boardFilter === 'requests' && c.kind !== 'request') return false;
      if (q && !hayHas(cardHay(c), q)) return false;
      if (!matchTags(c.labels, T.boardTags, T.boardTagMode)) return false;
      return true;
    });
    return arr;
  }
  function cardChipRow(c, forBoard) {
    var chips = [];
    if (c.priority === 'high') chips.push('<span class="tr-chip hi">' + esc(tr('prioHigh')) + '</span>');
    if (c.priority === 'urgent') chips.push('<span class="tr-chip ur">' + esc(tr('prioUrgent')) + '</span>');
    if (c.kind === 'request') chips.push('<span class="tr-chip req">' + esc(tr('requestCard')) + '</span>');
    if (c.routineId) chips.push('<span class="tr-chip rou">' + esc(tr('recurringCard')) + '</span>');
    if (c.due) {
      var ds = dueState(c);
      chips.push('<span class="tr-chip ' + (ds < 0 ? 'late' : 'due') + '">' + esc(whenDate(c.due, c.dueTime)) + '</span>');
    }
    if (c.assignMode === 'any') chips.push('<span class="tr-chip">' + esc(tr('modeAnyShort')) + '</span>');
    if (c.assignMode === 'individual') chips.push('<span class="tr-chip">' + esc(tr('modeIndividualShort')) + '</span>');
    if ((c.labels || []).length) chips.push(tagChips(c.labels, forBoard ? 2 : 99));
    return chips.join('');
  }
  function avatarsHtml(c) {
    var ids = cardAssigneeIds(c);
    if (!ids.length) return '<span class="tr-chip">' + esc(tr('noTarget')) + '</span>';
    var shown = ids.slice(0, 3).map(function (id) { return '<span class="tr-av">' + esc(String(staffName(id)).trim().split(/\s+/).slice(0, 2).map(function (w) { return w.charAt(0); }).join('')) + '</span>'; }).join('');
    var more = ids.length > 3 ? '<span class="tr-av more">+' + (ids.length - 3) + '</span>' : '';
    var doneN = 0;
    ids.forEach(function (id) { var p = personOf(c.id, id); if (p && p.done) doneN++; });
    var prog = (doneN && ids.length) ? '<span class="tr-chip dn">✓ ' + doneN + '/' + ids.length + '</span>' : '';
    return '<div class="tr-avatars">' + shown + more + prog + '</div>';
  }
  function cardHtml(c, un) {
    var colCls = colorOk(c.color) ? ' tr-c-' + c.color : '';
    var drag = canMoveCard(c) ? ' draggable="true"' : '';
    return '<div class="tr-card' + (cardDone(c) ? ' done' : '') + colCls + '"' + drag +
      ' data-tr="cardOpen" data-a="' + esc(c.id) + '" data-drag="' + esc(c.id) + '">' +
      (un ? '<span class="tr-undot"></span>' : '') +
      '<div class="ttl">' + esc(c.title) + '</div>' +
      '<div class="meta">' + cardChipRow(c, true) + (String(c.createdBy || '').toLowerCase() !== String((me() || {}).id || '').toLowerCase() && (c.createdByName || staffName(c.createdBy)) ? '<span class="tr-chip tr-by">' + esc(c.createdByName || staffName(c.createdBy)) + '</span>' : '') + '</div>' + avatarsHtml(c) + '</div>';
  }
  function boardResHtml() {
    var arr = boardCards();
    var counts = {};
    TR_LISTS.forEach(function (l) { counts[l] = arr.filter(function (c) { return c.listId === l; }).length; });
    var un = unreadMap();
    var scopes = [['all', tr('all')], ['mine', tr('mine')], ['requests', tr('requests')]];
    var h =
      '<div class="tr-rowbtns">' + scopes.map(function (s) {
        return '<button class="tr-btn sm' + (T.boardFilter === s[0] ? ' pri' : '') + '" data-tr="bscope" data-a="' + s[0] + '">' + esc(s[1]) + '</button>';
      }).join('') +
      (((T.boardTags || []).length || T.boardQ) ? '<button class="tr-btn sm dng" data-tr="tagClear" data-c="board">' + esc(tr('clearFilters')) + '</button>' : '') + '</div>' +
      '<div class="tr-cseg">' + TR_LISTS.map(function (l) {
        return '<button class="tr-cbtn' + (T.boardCol === l ? ' on' : '') + '" data-tr="bcol" data-a="' + l + '" data-col="' + l + '">' +
          esc(listTitle(l)) + '<span class="n">' + counts[l] + '</span></button>';
      }).join('') + '</div>' +
      '<div class="tr-cdots" aria-hidden="true">' + TR_LISTS.map(function (l) {
        return '<i data-dot="' + l + '"' + (T.boardCol === l ? ' class="on"' : '') + '></i>';
      }).join('') + '</div>' +
      '<div class="tr-cols" id="trCols">' + TR_LISTS.map(function (l) {
        var col = arr.filter(function (c) { return c.listId === l; })
          .sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
        return '<div class="tr-col" data-list="' + l + '">' +
          '<div class="tr-col-h">' + esc(listTitle(l)) + '<span class="cnt">' + col.length + '</span><span class="sp"></span>' +
          (isManager() ? '<button class="tr-btn sm" data-tr="composeCard" data-a="' + l + '">+</button>' : '') + '</div>' +
          col.map(function (c) { return cardHtml(c, !!un[c.id]); }).join('') +
          (col.length ? '' : '<div class="tr-empty" style="padding:14px 6px">' + esc(tr('noCards')) + '</div>') +
          '</div>';
      }).join('') + '</div>';
    return h;
  }
  function boardResRefresh() {
    var el = $('trRes'); if (!el) return;
    el.innerHTML = boardResHtml();
    wireBoardExtras();
  }
  function renderBoard(host) {
    var h =
      '<div class="tr-h2">' + esc(tr('tabBoard')) + '<span class="sp"></span>' +
      '<button class="tr-btn sm" data-tr="composeReq">' + esc(tr('newRequest')) + '</button>' +
      (isManager() ? '<button class="tr-btn sm pri" data-tr="composeCard">' + esc(tr('addCard')) + '</button>' : '') + '</div>' +
      '<div class="tr-fbar"><input class="tr-in" data-q="boardQ" value="' + esc(T.boardQ || '') + '" placeholder="' + esc(tr('boardSearch')) + '">' +
      '<button class="tr-btn' + ((T.boardTags || []).length ? ' pri' : '') + '" data-tr="tagsOpen" data-a="board">#' + ((T.boardTags || []).length || '') + '</button></div>';
    host.innerHTML = '<div class="tr-wrap">' + h + '<div id="trRes">' + boardResHtml() + '</div></div>';
    wireBoardExtras();
  }
  function wireBoardExtras() {
    var cols = $('trCols'); if (!cols) return;
    /* scroll-spy: keep the segmented buttons in sync while swiping columns */
    cols.addEventListener('scroll', function () {
      var kids = cols.querySelectorAll('.tr-col');
      if (!kids.length) return;
      var cb = cols.getBoundingClientRect();
      var best = 0, bestD = 1e9;
      for (var i = 0; i < kids.length; i++) {
        var kb = kids[i].getBoundingClientRect();
        var d = Math.abs((kb.left + kb.width / 2) - (cb.left + cb.width / 2));
        if (d < bestD) { bestD = d; best = i; }
      }
      var id = kids[best] && kids[best].getAttribute('data-list');
      if (id && id !== T.boardCol) {
        T.boardCol = id;
        var seg = document.querySelectorAll('.tr-cseg .tr-cbtn');
        Array.prototype.forEach.call(seg, function (b) { b.classList.toggle('on', b.getAttribute('data-a') === id); });
        var dots = document.querySelectorAll('.tr-cdots i');
        Array.prototype.forEach.call(dots, function (b) { b.classList.toggle('on', b.getAttribute('data-dot') === id); });
      }
    }, { passive: true });
    /* drag & drop between columns (desktop / stylus) */
    var dragId = null;
    cols.querySelectorAll('[data-drag]').forEach(function (el) {
      el.addEventListener('dragstart', function (e) {
        dragId = el.getAttribute('data-drag');
        try { e.dataTransfer.setData('text/plain', dragId); e.dataTransfer.effectAllowed = 'move'; } catch (e2) {}
      });
    });
    cols.querySelectorAll('.tr-col').forEach(function (col) {
      col.addEventListener('dragover', function (e) { e.preventDefault(); col.classList.add('over'); });
      col.addEventListener('dragleave', function () { col.classList.remove('over'); });
      col.addEventListener('drop', function (e) {
        e.preventDefault(); col.classList.remove('over');
        var id = dragId || (() => { try { return e.dataTransfer.getData('text/plain'); } catch (e2) { return ''; } })();
        if (!id) return;
        moveCardOp(id, col.getAttribute('data-list'));
      });
    });
  }
  function moveCardOp(id, listId) {
    var c = cardById(id); if (!c || !listId || c.listId === listId) return;
    if (!canMoveCard(c)) { toast(tr('noAccess'), 'er'); return; }
    if (listId === 'done') {
      var pend = (c.checklist || []).filter(function (it) { return !myTick(id, it.id); }).length;
      if (pend && !isManager() && !confirmBox(tr('doneConfirm'))) return;
    }
    pushOp('card.move', { id: id, listId: listId });
    renderAll();
  }
  TR_ACT.bcol = function (a) {
    T.boardCol = a;
    var seg = document.querySelectorAll('.tr-cseg .tr-cbtn');
    Array.prototype.forEach.call(seg, function (b) { b.classList.toggle('on', b.getAttribute('data-a') === a); });
    var dots = document.querySelectorAll('.tr-cdots i');
    Array.prototype.forEach.call(dots, function (b) { b.classList.toggle('on', b.getAttribute('data-dot') === a); });
    var cols = $('trCols');
    if (cols) {
      var target = cols.querySelector('.tr-col[data-list="' + a + '"]');
      if (target && target.scrollIntoView) { try { target.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); } catch (e) { try { target.scrollIntoView(); } catch (e2) {} } }
    }
  };
  TR_ACT.bscope = function (a) { T.boardFilter = a; renderBody(); };

  /* ------------------------------------------------------------ card sheet */
  function moveSeg(c) {
    return '<div class="tr-lbl">' + esc(tr('moveTo')) + '</div><div class="tr-rowbtns">' + TR_LISTS.map(function (l) {
      return '<button class="tr-btn sm' + (c.listId === l ? ' pri' : '') + '" data-tr="mv" data-a="' + esc(c.id) + '" data-b="' + l + '">' + esc(listTitle(l)) + '</button>';
    }).join('') + '</div>';
  }
  function assigneeRows(c) {
    var ids = cardAssigneeIds(c);
    if (!ids.length) return '<div class="tr-meta">' + esc(tr('noTarget')) + '</div>';
    return '<div class="tr-points">' + ids.map(function (id) {
      var p = personOf(c.id, id);
      var ticks = p && p.ticks ? Object.keys(p.ticks).filter(function (k) { return p.ticks[k]; }).length : 0;
      return '<div class="tr-point' + (p && p.done ? ' on' : '') + '"><span class="tr-av">' + esc(String(staffName(id)).trim().split(/\s+/).slice(0, 2).map(function (w) { return w.charAt(0); }).join('')) + '</span>' +
        '<span class="tx">' + esc(staffName(id)) + (ticks ? ' · ✓ ' + ticks : '') + '</span>' +
        (p && p.done ? '<span class="tr-chip dn">' + esc(tr('doneBy')) + '</span>' : '<span class="tr-chip">' + esc(tr('pendingBy')) + '</span>') + '</div>';
    }).join('') + '</div>';
  }
  function openCardSheet(id) {
    var c = cardById(id); if (!c) return;
    T.compose = null;
    T._openCard = id;
    markCardNotifsRead(id);
    var m = me(); if (!m) return;
    var isEd = staffCanEditCard(c);
    var isArch = !!c.archived;
    var h = '';
    if (isArch) h += '<div class="tr-prev bad">' + esc(tr('cardArchivedNotice')) + '</div>';
    h += '<h3 style="margin:2px 0 8px;font-size:1.05rem;line-height:1.5">' + esc(c.title) + '</h3>';
    h += '<div class="tr-chips" style="margin-bottom:10px">' + cardChipRow(c, false) + originChip(c) + '</div>';
    if (c.details) h += '<div class="tr-sub" style="white-space:pre-line;margin-bottom:10px">' + esc(c.details) + '</div>';
    h += '<div class="tr-kv"><b>' + esc(tr('due')) + '</b><span>' + (c.due ? esc(whenDate(c.due, c.dueTime, true)) : esc(tr('noDue'))) + '</span>' +
      '<b>' + esc(tr('assignees')) + '</b><span>' + esc(targetLabel(c.targets)) + '</span>' +
      '<b>' + esc(tr('publishedAt')) + '</b><span>' + esc(whenIso(c.createdAt)) + '</span></div>';
    if (!isArch) h += moveSeg(c);
    /* checkpoints */
    var myAssigned = cardAssigneeIds(c).some(function (x) { return String(x).toLowerCase() === m.id.toLowerCase(); });
    var pts = c.checklist || [];
    h += '<div class="tr-sec">' + esc(tr('checkpoints')) + '<span class="cnt">' + pts.length + '</span></div>';
    if (pts.length) {
      h += '<div class="tr-points">' + pts.map(function (it) {
        var ticked = myTick(c.id, it.id);
        if (myAssigned && !isArch) {
          return '<label class="tr-point' + (ticked ? ' on' : '') + '"><input type="checkbox" data-trx="ptick" data-a="' + esc(c.id) + '" data-b="' + esc(it.id) + '"' + (ticked ? ' checked' : '') + '><span class="tx">' + esc(it.text) + '</span></label>';
        }
        return '<div class="tr-point' + (ticked ? ' on' : '') + '"><span class="tx">' + (ticked ? '✓ ' : '') + esc(it.text) + '</span>' +
          (isEd ? '<span class="ptools"><button data-tr="pdel" data-a="' + esc(c.id) + '" data-b="' + esc(it.id) + '">🗑</button></span>' : '') + '</div>';
      }).join('') + '</div>';
    } else h += '<div class="tr-meta">' + esc(tr('noPoints')) + '</div>';
    if (isEd && !isArch) {
      h += '<div class="tr-padd"><input class="tr-in" id="trNewPoint" data-cf="ptDraft" value="' + esc(T._dPtFor === id ? (T._dPt || '') : '') + '" placeholder="' + esc(tr('addPoint')) + '"><button class="tr-btn pri" data-tr="padd" data-a="' + esc(c.id) + '">+</button></div>';
    }
    /* progress */
    if (isManager()) h += '<div class="tr-sec">' + esc(tr('progress')) + '</div>' + assigneeRows(c);
    /* comments */
    var cmts = commentsOf(c.id);
    h += '<div class="tr-sec">' + esc(tr('comments')) + '<span class="cnt">' + cmts.length + '</span></div>';
    if (cmts.length) h += cmts.map(function (cm) {
      return '<div class="tr-cmt"><div class="who"><b>' + esc(cm.authorName || staffName(cm.authorId)) + '</b><span>' + esc(whenIso(cm.createdAt)) + '</span></div><div class="tx">' + esc(cm.text) + '</div></div>';
    }).join('');
    else h += '<div class="tr-meta">' + esc(tr('noComments')) + '</div>';
    if (!isArch) h += '<div class="tr-addrow"><input class="tr-in" id="trNewCmt" data-cf="cmtDraft" value="' + esc(T._dCmtFor === id ? (T._dCmt || '') : '') + '" placeholder="' + esc(tr('addComment')) + '"><button class="tr-btn pri" data-tr="cmtSend" data-a="' + esc(c.id) + '">' + esc(tr('send')) + '</button></div>';
    /* actions */
    var acts = [];
    if (!isArch) {
      if (isEd) acts.push('<button class="tr-btn" data-tr="editCard" data-a="' + esc(c.id) + '">✎ ' + esc(tr('edit')) + '</button>');
      if (canArchiveCard(c)) acts.push('<button class="tr-btn dng" data-tr="cardArchive" data-a="' + esc(c.id) + '">' + esc(tr('archive')) + '</button>');
    } else if (canArchiveCard(c) || String(c.createdBy).toLowerCase() === m.id.toLowerCase()) {
      acts.push('<button class="tr-btn ok" data-tr="cardRestore" data-a="' + esc(c.id) + '" data-b="0">' + esc(tr('restore')) + '</button>');
      if (isManager()) acts.push('<button class="tr-btn pri" data-tr="cardRestore" data-a="' + esc(c.id) + '" data-b="1">' + esc(tr('restoreReopen')) + '</button>');
    }
    if (acts.length) h += '<div class="tr-sep"></div><div class="tr-rowbtns">' + acts.join('') + '</div>';
    openSheet(h, { title: tr('cardDetails') });
  }
  TR_ACT.cardOpen = function (a) { openCardSheet(a); };
  TR_ACT.mv = function (a, b) { moveCardOp(a, b); if (cardById(a)) openCardSheet(a); };
  TR_ACT.pdel = function (a, b) {
    if (!confirmBox(tr('removePointAsk'))) return;
    pushOp('checkpoint', { cardId: a, action: 'del', itemId: b });
    openCardSheet(a);
  };
  TR_ACT.padd = function (a) {
    var inp = $('trNewPoint'); var v = inp ? inp.value.trim() : '';
    if (!v) return;
    pushOp('checkpoint', { cardId: a, action: 'add', text: v, itemId: uid('p') });
    T._dPt = ''; T._dPtFor = '';
    openCardSheet(a);
  };
  TR_ACT.cmtSend = function (a) {
    var inp = $('trNewCmt'); var v = inp ? inp.value.trim() : '';
    if (!v) return;
    pushOp('comment.add', { cardId: a, text: v, id: uid('cm') });
    T._dCmt = ''; T._dCmtFor = '';
    openCardSheet(a);
  };
  TR_ACT.editCard = function (a) { var c = cardById(a); if (c) composeCard({ editing: c }); };
  TR_ACT.cardArchive = function (a) {
    if (!confirmBox(tr('archiveAsk'))) return;
    pushOp('card.archive', { id: a });
    T._dCmt = ''; T._dCmtFor = ''; T._dPt = ''; T._dPtFor = ''; T._openCard = null;
    closeSheet();
  };
  TR_ACT.cardRestore = function (a, b) {
    pushOp('card.restore', { id: a, reopen: b === '1' });
    openCardSheet(a);
  };
  document.addEventListener('change', function (e) {
    var cb = e.target.closest('[data-trx="ptick"]');
    if (cb) { pushOp('card.tick', { cardId: cb.getAttribute('data-a'), itemId: cb.getAttribute('data-b'), done: cb.checked }); setTimeout(function () { if (T.openSheet && cardById(cb.getAttribute('data-a'))) openCardSheet(cb.getAttribute('data-a')); }, 60); }
  });

  /* ------------------------------------------------------------ composer */
  function blankTargets() { return { users: [], groups: [], classes: [], stages: [], types: [], subjects: [] }; }
  function composeCard(opts) {
    opts = opts || {};
    var ed = opts.editing || null;
    var pf = opts.prefill || null;
    var m = me(); if (!m) return;
    T.grpEdit = null; T.rolesDraft = null;
    if (ed && !staffCanEditCard(ed)) { toast(tr('noAccess'), 'er'); return; }
    T.compose = {
      kind: opts.kind || (ed ? ed.kind : (pf ? (pf.kind || 'task') : 'task')),
      editing: ed, listId: opts.listId || (ed ? ed.listId : 'todo'),
      title: ed ? ed.title : (pf ? (pf.title || '') : ''),
      details: ed ? ed.details : (pf ? (pf.details || '') : ''),
      priority: ed ? ed.priority : (pf ? (pf.priority || 'normal') : 'normal'),
      color: ed ? ed.color : (pf ? (pf.color || '') : (opts.copy ? '' : nextColor())),
      due: ed ? ed.due : (pf ? (pf.due || '') : ''),
      dueTime: ed ? ed.dueTime : (pf ? (pf.dueTime || '') : ''),
      labels: (ed ? ed.labels : (pf ? (pf.labels || []) : (opts.copy && opts.labels) ? opts.labels.slice() : [])).slice(),
      checklist: (ed ? ed.checklist : (pf ? (pf.checklist || []) : (opts.copy && opts.checklist) ? opts.checklist.slice() : [])).slice(),
      targets: rawTargets(ed ? ed.targets : (pf ? (pf.targets || {}) : (opts.targets || {}))),
      assignMode: ed ? ed.assignMode : (pf ? (pf.assignMode || 'all') : (opts.kind === 'request' ? 'any' : (opts.assignMode || 'all'))),
      self: !!opts.self, q: {}, tagIn: ''
    };
    if (T.compose.kind === 'request' && ed && !isManager()) {
      T.compose.targets = { users: [], groups: (ed.targets && ed.targets.groups || []).slice(), classes: [], stages: [], types: [], subjects: [] };
    }
    var ttl = opts.copy ? tr('newCard') : (ed ? tr('edit') : (T.compose.kind === 'request' ? tr('requestTitle') : (T.compose.self ? tr('selfTaskTitle') : tr('newCard'))));
    openSheet(composeBody(), {
      title: ttl,
      footer: '<button class="tr-btn pri" data-tr="csave">' + esc(tr('save')) + '</button><button class="tr-btn" data-tr="sheetClose">' + esc(tr('cancel')) + '</button>'
    });
  }
  function pickChip(section, id, label, sub, on) {
    /* sub is TRUSTED HTML (badges are built with esc() inside) — never escape it again,
       or the role badge shows as literal "<span class=…>" text on the chip. */
    return '<button type="button" class="tr-pchip' + (on ? ' on' : '') + '" data-tr="cpick" data-a="' + section + '" data-b="' + esc(id) + '">' + esc(label) + (sub ? '<small>' + sub + '</small>' : '') + '</button>';
  }
  function selectedChips() {
    var c = T.compose, t = c.targets;
    var out = [];
    (t.users || []).forEach(function (id) { out.push({ s: 'users', id: id, l: staffName(id) }); });
    (t.groups || []).forEach(function (id) { out.push({ s: 'groups', id: id, l: '👥 ' + groupName(id) }); });
    (t.classes || []).forEach(function (id) { out.push({ s: 'classes', id: id, l: id }); });
    (t.stages || []).forEach(function (id) { out.push({ s: 'stages', id: id, l: id }); });
    (t.types || []).forEach(function (id) { out.push({ s: 'types', id: id, l: String(id).replace('_', ' · ') }); });
    (t.subjects || []).forEach(function (id) { out.push({ s: 'subjects', id: id, l: subjectName(id) }); });
    if (!out.length) return '';
    return '<div class="tr-selchips">' + out.map(function (x) {
      return '<span class="tr-selchip">' + esc(x.l) + '<button type="button" data-tr="cpick" data-a="' + x.s + '" data-b="' + esc(x.id) + '">✕</button></span>';
    }).join('') + '</div>';
  }
  function reachHtml() {
    var c = T.compose, m = me(); if (!c) return '';
    var ids = resolveTargets(c.targets);
    var clsSet = {}, n = 0;
    ids.forEach(function (id) { (idx().teachByTeacher[String(id).toLowerCase()] || []).forEach(function (r) { if (!clsSet[r[0]]) { clsSet[r[0]] = 1; n++; } }); });
    var bad = false, h;
    if (c.kind === 'request') {
      h = (c.targets.groups || []).length ? tr('pickWho') + ': ' + (c.targets.groups || []).map(groupName).join(isAr() ? '، ' : ', ') : '';
      bad = !(c.targets.groups || []).length;
      if (!isManager()) h = (c.targets.groups || []).length ? tr('pickPeople') + ': ' + (c.targets.groups || []).map(groupName).join(isAr() ? '، ' : ', ') : tr('needRequestGroup');
      if (!isManager()) bad = !(c.targets.groups || []).length;
    } else if (c.self) {
      h = esc(tr('selfTaskHint')); bad = false;
    } else {
      h = ids.length ? tr('reach', { t: ids.length, c: n }) : tr('nonePicked');
      bad = !ids.length && isManager();
    }
    var out = '<div class="tr-prev' + (bad ? ' bad' : '') + '">' + esc(h) + '</div>';
    /* v5.2 — WHERE the task goes, in plain sight: one chip per chosen source
       with its own teacher count, plus the first names. Answers "where am I
       assigning to?" without opening anything. */
    if (!bad && c.kind !== 'request' && !c.self && ids.length) {
      var t = rawTargets(c.targets), bits = [];
      (t.users || []).forEach(function (id) { bits.push('👤 ' + staffName(id)); });
      (t.groups || []).forEach(function (gid) { bits.push('👥 ' + groupName(gid) + ' (' + reachCount({ groups: [gid] }) + ')'); });
      (t.classes || []).forEach(function (cid) { bits.push(esc(cid) + ' (' + reachCount({ classes: [cid] }) + ')'); });
      (t.stages || []).forEach(function (sid) { bits.push(esc(sid) + ' (' + reachCount({ stages: [sid] }) + ')'); });
      (t.types || []).forEach(function (tid) { bits.push(esc(String(tid).replace('_', ' · ')) + ' (' + reachCount({ types: [tid] }) + ')'); });
      (t.subjects || []).forEach(function (sid) { bits.push(esc(subjectName(sid)) + ' (' + reachCount({ subjects: [sid] }) + ')'); });
      if (bits.length) {
        var names = ids.slice(0, 3).map(staffName).join(isAr() ? '، ' : ', ');
        var more = ids.length > 3 ? ' · ' + tr('reachMore', { n: ids.length - 3 }) : '';
        out += '<div class="tr-rbrk"><div class="lbl">' + esc(tr('reachBreak')) + '</div>' +
          '<div class="tr-chips">' + bits.map(function (b) { return '<span class="tr-chip">' + b + '</span>'; }).join('') + '</div>' +
          '<div class="tr-meta">' + esc(tr('reachNames')) + ' ' + esc(names) + more + '</div></div>';
      }
    }
    return out;
  }
  /* v5.2 — how many DISTINCT teachers a structural choice resolves to.
     Powers the number on every class/grade/type/subject chip so the manager
     always sees HOW BIG the audience behind a tap is, before tapping it. */
  function reachCount(filter) {
    try { return resolveTargets(filter, null).length; } catch (e) { return 0; }
  }
  function cntBadge(n) {
    var lbl = isAr() ? (n === 1 ? 'معلم واحد' : n === 2 ? 'معلمان' : n + ' معلمين') : (n === 1 ? '1 teacher' : n + ' teachers');
    return '<span class="tr-cnt">' + esc(lbl) + '</span>';
  }
  function pickerChipsInner(key) {
    var c = T.compose; if (!c) return '';
    var t = rawTargets(c.targets), q = c.q || {};
    var isReq = c.kind === 'request';
    if (key === 'groups' && isReq && !isManager()) {
      var rgs = groupsAll().filter(function (g) { return g.requestable; });
      return rgs.length ? rgs.map(function (g) {
        return pickChip('groups', g.id, g.name, esc(tr('members')) + ': ' + (g.members || []).length, (t.groups || []).indexOf(g.id) >= 0);
      }).join('') : '<div class="tr-empty">' + esc(tr('noRequestGroups')) + '</div>';
    }
    if (key === 'users') {
      return (D().staff || []).filter(function (s) { return hayHas(s.name, q.users) || hayHas(s.id, q.users); }).map(function (s) {
        return pickChip('users', s.id, s.name, roleBadge(s) + (isReq ? '' : (groupNames(s.id).length ? ' · 👥 ' + esc(groupNames(s.id).join(', ')) : '')), (t.users || []).indexOf(s.id) >= 0);
      }).join('') || '<div class="tr-empty">' + esc(tr('noMembers')) + '</div>';
    }
    if (key === 'groups') {
      return groupsAll().filter(function (g) { return hayHas(g.name, q.groups); }).map(function (g) {
        return pickChip('groups', g.id, g.name, esc(tr('members')) + ': ' + (g.members || []).length + (g.requestable ? ' · ⭐' : ''), (t.groups || []).indexOf(g.id) >= 0);
      }).join('') || '<div class="tr-empty">' + esc(tr('noMembers')) + '</div>';
    }
    /* v5.2 — structural chips carry a live teacher count (v5.2 clarity) */
    if (key === 'classes') {
      return (D().classes || []).filter(function (x) { return hayHas(x.id, q.classes); }).map(function (x) {
        return pickChip('classes', x.id, x.id, cntBadge(reachCount({ classes: [x.id] })), (t.classes || []).indexOf(x.id) >= 0);
      }).join('') || '<div class="tr-empty">' + esc(tr('noMembers')) + '</div>';
    }
    if (key === 'stages') return (D().stages || []).map(function (s) { return pickChip('stages', s, s, cntBadge(reachCount({ stages: [s] })), (t.stages || []).indexOf(s) >= 0); }).join('');
    if (key === 'types') return (D().types || []).map(function (s) { return pickChip('types', s, String(s).replace('_', ' · '), cntBadge(reachCount({ types: [s] })), (t.types || []).indexOf(s) >= 0); }).join('');
    if (key === 'subjects') return subjectList().map(function (s) { return pickChip('subjects', s.id, s.label, cntBadge(reachCount({ subjects: [s.id] })), (t.subjects || []).indexOf(s.id) >= 0); }).join('');
    return '';
  }
  function pickerChipsRefresh(key) { var el = $('trPk-' + key); if (el) el.innerHTML = pickerChipsInner(key); }
  function pickerBlock(key, titleKey, searchPh) {
    var c = T.compose; if (!c) return '';
    var t = rawTargets(c.targets), q = c.q || {};
    var opened = (t[key] && t[key].length) || (c._openSecs && c._openSecs[key]);
    return '<details' + (opened ? ' open' : '') + ' data-sec="' + key + '"><summary>' + esc(tr(titleKey)) +
      ((t[key] || []).length ? ' <span class="tr-badge">' + t[key].length + '</span>' : '') + '</summary>' +
      (searchPh ? '<input class="tr-in" data-cf="q_' + key + '" value="' + esc(q[key] || '') + '" placeholder="' + esc(searchPh) + '">' : '') +
      '<div class="tr-pchips" id="trPk-' + key + '">' + pickerChipsInner(key) + '</div></details>';
  }
  function pickerHtml() {
    var c = T.compose, m = me(); if (!c || !m) return '';
    if (c.self) return selectedChips() + reachHtml();
    var isReq = c.kind === 'request';
    var defs;
    if (isReq && !isManager()) defs = [['groups', 'pickPeople', tr('searchGroups')]];
    else if (isReq) defs = [['users', 'pickPeople', tr('searchTeachers')], ['groups', 'groups', tr('searchGroups')]];
    else defs = [['users', 'teachers', tr('searchTeachers')], ['groups', 'groups', tr('searchGroups')],
      ['classes', 'classes', tr('searchClasses')], ['stages', 'grades', ''], ['types', 'gradeTypes', ''], ['subjects', 'subjects', '']];
    var sec = defs.map(function (d) { return pickerBlock(d[0], d[1], d[2]); });
    return selectedChips() + (sec.length ? '<div class="tr-pick">' + sec.join('') + '</div>' : '') + reachHtml() +
      (sec.length ? '<div class="tr-meta">' + esc(tr('pickCountsHint')) + '</div>' : '');
  }
  function tagChipsEdit() {
    var c = T.compose; if (!c) return '';
    return '<div class="tr-selchips">' + (c.labels || []).map(function (l) {
      return '<span class="tr-selchip">' + esc(l) + '<button type="button" data-tr="ctagx" data-a="' + esc(l) + '">✕</button></span>';
    }).join('') + '</div>' +
      '<input class="tr-in" data-cf="cfTagIn" value="" placeholder="' + esc(tr('tagsPh')) + '">' +
      '<datalist id="trTagList">' + allTags().map(function (t) { return '<option value="' + esc(t) + '"></option>'; }).join('') + '</datalist>' +
      '<div class="tr-meta">' + esc(tr('tagsHint')) + '</div>';
  }
  function pointsEdit() {
    var c = T.compose; if (!c) return '';
    return '<div id="trPtRows">' + (c.checklist || []).map(function (p) {
      return '<div class="tr-addrow"><input class="tr-in" value="' + esc(p.text) + '" data-cf="cp_' + esc(p.id) + '"><button type="button" class="del" data-tr="cpdel" data-a="' + esc(p.id) + '">✕</button></div>';
    }).join('') + '</div>' +
      '<div class="tr-addrow"><input class="tr-in" id="trCpNew" data-cf="cpNewDraft" value="' + esc(c._ptNew || '') + '" placeholder="' + esc(tr('addPoint')) + '"><button type="button" class="tr-btn pri" data-tr="cpadd">+</button></div>' +
      '<div class="tr-meta">' + esc(tr('pointsTemplate')) + '</div>';
  }
  function modeCards() {
    var c = T.compose;
    var opts = [['individual', 'modeIndividual', 'modeIndividualShort'], ['all', 'modeAll', 'modeAllShort'], ['any', 'modeAny', 'modeAnyShort']];
    return '<div class="tr-grid3">' + opts.map(function (o) {
      return '<button type="button" class="tr-mode' + (c.assignMode === o[0] ? ' on' : '') + '" data-tr="cmode" data-a="' + o[0] + '"><b>' + esc(tr(o[2])) + '</b><small>' + esc(tr(o[1])) + '</small></button>';
    }).join('') + '</div><div class="tr-meta">' + esc(tr('assignModeHint')) + '</div>';
  }
  function composeBody() {
    var c = T.compose; if (!c) return '';
    var m = me();
    var h = '';
    if (c.self) h += '<div class="tr-prev">' + esc(tr('selfTaskHint')) + '</div>';
    if (!c.editing && !c.self && isManager() && !c.copyKindLocked) {
      h += '<label class="tr-field"><span>' + esc(tr('kindTask')) + ' / ' + esc(tr('kindRequest')) + '</span><div class="tr-rowbtns">' +
        '<button type="button" class="tr-btn sm' + (c.kind === 'task' ? ' pri' : '') + '" data-tr="ckind" data-a="task">' + esc(tr('kindTask')) + '</button>' +
        '<button type="button" class="tr-btn sm' + (c.kind === 'request' ? ' pri' : '') + '" data-tr="ckind" data-a="request">' + esc(tr('kindRequest')) + '</button></div>' +
        /* v5.2 — the one-line answer to "what is the difference?" */
        '<div class="tr-meta">' + esc(tr('kindHintTask')) + '</div></label>';
    }
    h += '<label class="tr-field"><span>' + esc(tr('title')) + '</span><input class="tr-in" data-cf="cfTitle" value="' + esc(c.title) + '" placeholder="' + esc(tr('titlePh')) + '"></label>';
    h += '<label class="tr-field"><span>' + esc(tr('detailsLbl')) + '</span><textarea class="tr-in" data-cf="cfDetails" placeholder="">' + esc(c.details) + '</textarea></label>';
    h += '<div class="tr-grid2">' +
      '<label class="tr-field"><span>' + esc(tr('due')) + '</span><input type="date" class="tr-in" data-cf="cfDue" value="' + esc(c.due) + '"></label>' +
      '<label class="tr-field"><span>' + esc(tr('dueTime')) + '</span><input type="time" class="tr-in" data-cf="cfDueTime" value="' + esc(c.dueTime) + '"></label></div>';
    h += '<label class="tr-field"><span>' + esc(tr('priority')) + '</span><div class="tr-rowbtns">' + [['normal', 'prioNormal'], ['high', 'prioHigh'], ['urgent', 'prioUrgent']].map(function (o) {
      return '<button type="button" class="tr-btn sm' + (c.priority === o[0] ? ' pri' : '') + '" data-tr="cprio" data-a="' + o[0] + '">' + esc(tr(o[1])) + '</button>';
    }).join('') + '</div></label>';
    h += '<label class="tr-field"><span>' + esc(tr('color')) + '</span>' + swatchRow(c.color, 'ccolor') + '</label>';
    h += '<label class="tr-field"><span>' + esc(tr('tags')) + '</span>' + tagChipsEdit() + '</label>';
    h += '<label class="tr-field"><span>' + esc(tr('pointsEditor')) + '</span>' + pointsEdit() + '</label>';
    if (c.kind === 'task' && isManager() && !c.self) h += '<label class="tr-field"><span>' + esc(tr('assignMode')) + '</span>' + modeCards() + '</label>';
    h += '<div class="tr-sec">' + esc(tr('pickWho')) + '</div><div class="tr-sub">' + esc(tr('pickHint')) + '</div>' + pickerHtml();
    return h;
  }
  function composeRefresh() {
    if (!T.compose || !T.openSheet) return;
    /* v5.2 dispatch by composer type: the NOTE composer (note/rule/announcement)
       must NEVER re-render as the card composer. v5.1.x bug: every nkind tap
       ("قاعدة"/Rule) and even an audience-chip tap inside a note rebuilt
       composeBody() here — the note sheet visibly turned into the task/request
       composer. isNote keeps each refresh on its own body. */
    sheetBody(T.compose.isNote ? noteBody() : composeBody());
  }
  function composeField(name, val, el) {
    /* ── sheets WITHOUT T.compose must never be eaten by the guard below.
       v5.1.1 bug: the early `if (!T.compose) return;` made the group editor
       lose its typed name (→ endless "اكتب اسم المجموعة"), killed the roles
       editor inputs and every archive filter. ── */
    if (T.grpEdit) {
      if (name === 'grpName') T.grpEdit.name = val;
      else if (name === 'grpDesc') T.grpEdit.desc = val;
      else if (name === 'grpReq') T.grpEdit.req = !!el.checked;
      else if (name === 'grpQ') { T.grpEdit.q = val; grpChipsRefresh(); }
      return;
    }
    if (T.rolesDraft) {
      if (name === 'rolesQ') { T.rolesQ = val; rolesRowsRefresh(); return; }
      if (name.indexOf('stagesOf_') === 0) { var rid = name.slice(9); if (T.rolesDraft[rid]) T.rolesDraft[rid].stages = val; else T.rolesDraft[rid] = { taskRole: 'teacher', stages: val, subjects: '' }; return; }
      if (name.indexOf('subjectsOf_') === 0) { var rid2 = name.slice(11); if (T.rolesDraft[rid2]) T.rolesDraft[rid2].subjects = val; else T.rolesDraft[rid2] = { taskRole: 'ssup', stages: '', subjects: val }; return; }
      return;
    }
    /* archive sheet filters — live search, no full re-render, inputs keep focus */
    if (name === 'afQ') { T.archiveQ = val; clearTimeout(T._afT); T._afT = setTimeout(function () { if ($('trArchList')) fetchArchive(); }, 450); return; }
    if (name === 'afAssignee') { T.archiveAssignee = val; return; }
    if (name === 'afFrom') { T.archiveFrom = val; return; }
    if (name === 'afTo') { T.archiveTo = val; return; }
    /* v5.2 — role-preview picker search */
    if (name === 'vaQ') { T._vaQ = val; vaRowsRefresh(); return; }
    /* tag filter sheet search */
    if (name === 'tagQ') { T._tagQ = val; tagListRefresh(); return; }
    /* groups manager list search */
    if (name === 'grpListQ') { T.grpListQ = val; grpRowsRefresh(); return; }
    /* card sheet comment / checkpoint drafts survive rebuilds */
    if (name === 'cmtDraft') { T._dCmtFor = T._openCard || ''; T._dCmt = val; return; }
    if (name === 'ptDraft') { T._dPtFor = T._openCard || ''; T._dPt = val; return; }
    var c = T.compose; if (!c) return;
    if (name === 'cfTitle') c.title = val;
    else if (name === 'cfDetails') c.details = val;
    else if (name === 'cfDue') c.due = val;
    else if (name === 'cfDueTime') c.dueTime = val;
    else if (name === 'cfTagIn') { c.tagIn = val; }
    else if (name === 'cpNewDraft') { c._ptNew = val; }
    else if (name.indexOf('q_') === 0) { var qk = name.slice(2); c.q = c.q || {}; c.q[qk] = val; pickerChipsRefresh(qk); }
    else if (name.indexOf('cp_') === 0) {
      var pid = name.slice(3);
      (c.checklist || []).forEach(function (p) { if (p.id === pid) p.text = val; });
    }
    /* schedule fields */
    else if (name === 'cfEveryN') { c.sched.everyN = Number(val) || 1; }
    else if (name === 'cfOnceDate') { c.sched.date = val; }
    else if (name === 'cfStart') { c.sched.start = val; }
    else if (name === 'cfEnd') { c.sched.end = val; }
    else if (name === 'cfTime') { c.sched.time = val; }
    else if (name === 'cfSkip') { c.sched.skipBreak = !!el.checked; }
    /* note fields */
    else if (name === 'cfNoteText') { c.text = val; }
    else if (name === 'cfPinned') { c.pinned = !!el.checked; }
    else if (name === 'cfExpires') { c.expiresAt = val; }
  }
  function composeAddTag(v) {
    var c = T.compose; if (!c) return;
    v = String(v || '').trim().slice(0, 40);
    if (!v) return;
    c.labels = c.labels || [];
    if (c.labels.length >= 12) { toast(tr('tagsHint'), 'er'); return; }
    if (c.labels.some(function (x) { return x.toLowerCase() === v.toLowerCase(); })) return;
    c.labels.push(v);
    c.tagIn = '';
    composeRefresh();
  }
  document.addEventListener('keydown', function (e) {
    if (!T.appOpen || e.key !== 'Enter') return;
    var el = e.target.closest('[data-cf]');
    if (!el) return;
    var n = el.getAttribute('data-cf');
    if (n === 'cfTagIn') { e.preventDefault(); composeAddTag(el.value); }
    else if (n === 'q_users' || n === 'q_groups' || n === 'q_classes') { e.preventDefault(); }
  });
  /* picker sections (<details>) must stay open across composeRefresh — remember
     the open/closed state on every tap of a section header (v5.1.2) */
  document.addEventListener('click', function (e) {
    if (!T.appOpen || !T.compose) return;
    var sm = e.target.closest('summary');
    if (!sm) return;
    var d = sm.closest('details[data-sec]');
    if (!d) return;
    var key = d.getAttribute('data-sec');
    setTimeout(function () {
      if (!T.compose) return;
      T.compose._openSecs = T.compose._openSecs || {};
      T.compose._openSecs[key] = !!d.open;
    }, 0);
  });
  TR_ACT.cpick = function (a, b) {
    var c = T.compose; if (!c) return;
    var arr = c.targets[a] = c.targets[a] || [];
    var i = arr.indexOf(b);
    if (i >= 0) arr.splice(i, 1); else arr.push(b);
    composeRefresh();
  };
  TR_ACT.ccolor = function (a) { if (T.compose && !T.compose.isNote) { T.compose.color = a; composeRefresh(); } };
  TR_ACT.cprio = function (a) { if (T.compose && !T.compose.isNote) { T.compose.priority = a; composeRefresh(); } };
  TR_ACT.cmode = function (a) { if (T.compose && !T.compose.isNote) { T.compose.assignMode = a; composeRefresh(); } };
  TR_ACT.ckind = function (a) {
    if (!T.compose || T.compose.isNote) return; /* note kind lives in nkind — never switch a note into a card */
    var t = rawTargets(T.compose.targets);
    T.compose.kind = a;
    if (a === 'request') {
      T.compose.assignMode = 'any';
      /* keep what the user already picked — teachers stay when a manager
         switches a task into a request (v5.1.2: no more silent wipe) */
      T.compose.targets = isManager()
        ? { users: t.users, groups: t.groups, classes: [], stages: [], types: [], subjects: [] }
        : { users: [], groups: t.groups, classes: [], stages: [], types: [], subjects: [] };
    } else {
      T.compose.targets = t;
      if (T.compose.assignMode === 'any') T.compose.assignMode = 'all';
    }
    composeRefresh();
  };
  TR_ACT.ctagx = function (a) {
    var c = T.compose; if (!c || c.isNote) return;
    c.labels = (c.labels || []).filter(function (x) { return x !== a; });
    composeRefresh();
  };
  TR_ACT.cpdel = function (a) {
    var c = T.compose; if (!c || c.isNote) return;
    c.checklist = (c.checklist || []).filter(function (p) { return p.id !== a; });
    composeRefresh();
  };
  TR_ACT.cpadd = function () {
    var c = T.compose; if (!c || c.isNote) return;
    var inp = $('trCpNew'); var v = inp ? inp.value.trim() : '';
    if (!v) return;
    c.checklist = c.checklist || [];
    if (c.checklist.length >= 80) return;
    c.checklist.push({ id: uid('p'), text: v.slice(0, 240) });
    c._ptNew = '';
    composeRefresh();
  };
  TR_ACT.composeCard = function (a) { composeCard({ listId: a || 'todo' }); };
  TR_ACT.composeReq = function () { composeCard({ kind: 'request' }); };
  TR_ACT.composeSelf = function () { composeCard({ self: true }); };
  TR_ACT.csave = function () {
    var c = T.compose, m = me(); if (!c || !m) return;
    var title = String(c.title || '').trim();
    if (!title) { toast(tr('titlePh'), 'er'); return; }
    var t = rawTargets(c.targets);
    if (c.kind === 'task' && c.self) t = { users: [m.id], groups: [], classes: [], stages: [], types: [], subjects: [] };
    if (c.kind === 'task' && isManager() && !c.self) {
      var n = (t.users || []).length + (t.groups || []).length + (t.classes || []).length + (t.stages || []).length + (t.types || []).length + (t.subjects || []).length;
      if (!n) { toast(tr('needTarget'), 'er'); return; }
    }
    if (c.kind === 'request') {
      if (!isManager()) {
        if (!(t.groups || []).length) { toast(tr('needRequestGroup'), 'er'); return; }
        var ok = groupsAll().every(function (g) { if ((t.groups || []).indexOf(g.id) >= 0 && !g.requestable) return false; return true; });
        if (!ok) { toast(tr('needRequestGroup'), 'er'); return; }
      } else if (!(t.users || []).length && !(t.groups || []).length) { toast(tr('needTarget'), 'er'); return; }
    }
    var base = {
      title: title, details: c.details || '', priority: c.priority || 'normal',
      color: colorOk(c.color) ? c.color : '', due: /^\d{4}-\d{2}-\d{2}$/.test(c.due || '') ? c.due : '',
      dueTime: /^\d{2}:\d{2}$/.test(c.dueTime || '') ? c.dueTime : '',
      labels: (c.labels || []).slice(), checklist: (c.checklist || []).filter(function (p) { return String(p.text || '').trim(); }),
      assignMode: c.kind === 'request' ? 'any' : (c.assignMode || 'all'),
      targets: t, kind: c.kind, listId: c.listId || 'todo'
    };
    if (c.editing) {
      pushOp('card.update', { id: c.editing.id, patch: base });
      toast(tr('editSaved'), 'ok');
    } else {
      var id = uid('tr') + (c.self ? 's' : '');
      var card = Object.assign({}, base, { id: id, sourceSubject: '' });
      if (c.self) card.assignMode = 'all';
      pushOp('card.add', { card: card });
      toast(c.kind === 'request' ? tr('sentReq') : tr('savedLocal'), 'ok');
    }
    closeSheet();
  };

  /* ------------------------------------------------- schedule (client mirror) */
  function calConfigsFor(targets) {
    var cal = D().calendar || { defaultDays: [0, 1, 2, 3, 4], levels: {}, types: {} };
    var seen = {}, out = [];
    function add(cfg) { if (cfg && !seen[cfg]) { seen[cfg] = 1; out.push(cfg); } }
    var t = rawTargets(targets || {});
    function addClass(cid) { var c = idx().classById[cid]; if (!c) return; add((cal.types && cal.types[c.typeKey]) || (cal.levels && cal.levels[c.level])); }
    (t.classes || []).forEach(addClass);
    (t.types || []).forEach(function (tk) { add(cal.types && cal.types[tk]); });
    (t.stages || []).forEach(function (st) { add(cal.levels && cal.levels[st]); });
    explicitIds(t).forEach(function (uid2) { (idx().teachByTeacher[String(uid2).toLowerCase()] || []).forEach(function (r) { addClass(r[0]); }); });
    if (!out.length) out.push({ days: cal.defaultDays || [0, 1, 2, 3, 4], holidays: [] });
    return out;
  }
  function isWorkingDay(ds, dobj, configs) {
    var dow = dobj.getDay();
    for (var i = 0; i < configs.length; i++) {
      if ((configs[i].days || []).indexOf(dow) < 0) continue;
      if ((configs[i].holidays || []).indexOf(ds) >= 0) continue;
      return true;
    }
    return false;
  }
  function pauseCovers(pauses, ds) {
    return (pauses || []).some(function (p) { return p.from <= ds && ds <= p.to; });
  }
  function schedActive(s, ds, dobj, targets, pauses) {
    if (!s) return false;
    if (s.start && ds < s.start) return false;
    if (s.end && ds > s.end) return false;
    if (pauseCovers(pauses, ds)) return false;
    if (s.kind === 'once') return ds === (s.date || s.start);
    var configs = calConfigsFor(targets);
    if (configs.length && !isWorkingDay(ds, dobj, configs)) return false;
    else if (s.skipBreak) { var w = dobj.getDay(); if (w === 5 || w === 6) return false; }
    if (s.kind === 'weekdays') return (s.weekdays || []).indexOf(dobj.getDay()) >= 0;
    if (s.kind === 'weekly') return (s.weekdays || []).indexOf(dobj.getDay()) >= 0;
    if (s.kind === 'monthly') { var st = parseDate(s.start || ds); return st && dobj.getDate() === Math.min(st.getDate(), 28); }
    if (s.kind === 'session') return teachRowsFor(rawTargets(targets || {}), dobj.getDay()).length > 0;
    return true; /* daily */
  }
  function schedDates(s, targets, pauses, n) {
    var out = [], t = todayStr();
    for (var i = 0; i < 70 && out.length < n; i++) {
      var ds = addDays(t, i), d = parseDate(ds);
      if (d && schedActive(s, ds, d, targets, pauses)) out.push(ds);
    }
    return out;
  }
  function scheduleLabel(s) {
    s = s || {};
    var bits = [];
    if (s.kind === 'session') bits.push(tr('kindSession'));
    else if (s.kind === 'weekdays') bits.push(tr('kindWeekdays') + ': ' + (s.weekdays || []).map(function (d) { return dayName(d); }).join(isAr() ? '، ' : ', '));
    else if (s.kind === 'daily') bits.push(tr('kindDaily') + (Number(s.everyN) > 1 ? ' (' + tr('every') + ' ' + s.everyN + ' ' + tr('days') + ')' : ''));
    else if (s.kind === 'weekly') bits.push(tr('kindWeekly') + (Number(s.everyN) > 1 ? ' ' + s.everyN : '') + ': ' + (s.weekdays || []).map(function (d) { return dayName(d); }).join(isAr() ? '، ' : ', '));
    else if (s.kind === 'monthly') bits.push(tr('kindMonthly'));
    else bits.push(tr('kindOnce') + (s.date ? ' · ' + whenDate(s.date) : ''));
    if (s.kind !== 'once' && s.start) bits.push(tr('start') + ': ' + whenDate(s.start));
    if (s.time && s.dueMode === 'time') bits.push(whenDate(todayStr(), s.time, false));
    return bits.join(' · ');
  }
  function nextDatesHtml(r) {
    var ds = schedDates(r.schedule, r.targets, r.pauses, 4);
    if (!ds.length) return '<div class="tr-meta">' + esc(tr('noDates')) + '</div>';
    return '<div class="tr-meta">' + esc(tr('nextDates')) + ': ' + ds.map(function (d) { return esc(whenDate(d, '', true)); }).join(isAr() ? '، ' : ' · ') + '</div>';
  }

  /* --------------------------------------------------------------- routines */
  function canViewRoutine(r) {
    var m = me(); if (!m || !r) return false;
    if (m.role === 'admin') return true;
    if (String(r.createdBy || '').toLowerCase() === m.id.toLowerCase()) return true;
    if (isManager() && canManageTargets(r.targets, m)) return true;
    return false;
  }
  function composeRoutine(opts) {
    opts = opts || {};
    var ed = opts.editing || null, cp = opts.copy || null;
    var m = me(); if (!m || !isManager()) return;
    T.grpEdit = null; T.rolesDraft = null;
    if (ed && !canViewRoutine(ed)) { toast(tr('noAccess'), 'er'); return; }
    var src = ed || cp || {};
    T.compose = {
      isRoutine: true, editing: ed, copy: !!cp,
      title: cp ? (src.title || '') + tr('copySuffix') : (src.title || ''),
      details: src.details || '', priority: src.priority || 'normal', color: src.color || (ed ? src.color : nextColor()),
      labels: (src.labels || []).slice(), checklist: (src.checklist || []).slice(),
      targets: cp ? blankTargets() : rawTargets(src.targets || {}),
      assignMode: src.assignMode || 'all',
      sched: JSON.parse(JSON.stringify(src.schedule || { kind: 'session', weekdays: [], everyN: 1, date: '', start: todayStr(), end: '', time: '', dueMode: 'eod', skipBreak: false })),
      pauses: (src.pauses || []).slice(), q: {}, tagIn: ''
    };
    openSheet(routineBody(), {
      title: ed ? tr('editRoutine') : tr('newRoutine'),
      footer: '<button class="tr-btn pri" data-tr="rsave">' + esc(tr('save')) + '</button><button class="tr-btn" data-tr="sheetClose">' + esc(tr('cancel')) + '</button>'
    });
  }
  function schedBody() {
    var c = T.compose, s = c.sched;
    var kinds = [['session', 'kindSession'], ['weekdays', 'kindWeekdays'], ['daily', 'kindDaily'], ['weekly', 'kindWeekly'], ['monthly', 'kindMonthly'], ['once', 'kindOnce']];
    var h = '<div class="tr-rowbtns">' + kinds.map(function (k) {
      return '<button type="button" class="tr-btn sm' + (s.kind === k[0] ? ' pri' : '') + '" data-tr="cskind" data-a="' + k[0] + '">' + esc(tr(k[1])) + '</button>';
    }).join('') + '</div>';
    if (s.kind === 'weekdays' || s.kind === 'weekly') {
      h += '<div class="tr-dayrow">' + [0, 1, 2, 3, 4, 5, 6].map(function (d) {
        return '<button type="button" class="tr-day' + ((s.weekdays || []).indexOf(d) >= 0 ? ' on' : '') + '" data-tr="cday" data-a="' + d + '">' + esc(dayName(d).slice(0, isAr() ? 4 : 3)) + '</button>';
      }).join('') + '</div>';
    }
    if (s.kind === 'daily' || s.kind === 'weekly') {
      h += '<label class="tr-field"><span>' + esc(tr('every')) + ' ' + (s.kind === 'weekly' ? esc(tr('weeks')) : esc(tr('days'))) + '</span><input type="number" min="1" max="90" class="tr-in" data-cf="cfEveryN" value="' + esc(s.everyN || 1) + '"></label>';
    }
    if (s.kind === 'once') {
      h += '<label class="tr-field"><span>' + esc(tr('onDate')) + '</span><input type="date" class="tr-in" data-cf="cfOnceDate" value="' + esc(s.date || s.start || '') + '"></label>';
    } else {
      h += '<div class="tr-grid2">' +
        '<label class="tr-field"><span>' + esc(tr('start')) + '</span><input type="date" class="tr-in" data-cf="cfStart" value="' + esc(s.start || '') + '"></label>' +
        '<label class="tr-field"><span>' + esc(tr('end')) + '</span><input type="date" class="tr-in" data-cf="cfEnd" value="' + esc(s.end || '') + '"></label></div>';
    }
    h += '<div class="tr-grid2">' +
      '<label class="tr-field"><span>' + esc(tr('time')) + '</span><input type="time" class="tr-in" data-cf="cfTime" value="' + esc(s.time || '') + '"></label>' +
      '<label class="tr-field"><span>' + esc(tr('due')) + '</span><div class="tr-rowbtns">' +
      '<button type="button" class="tr-btn sm' + (s.dueMode !== 'time' ? ' pri' : '') + '" data-tr="cdm" data-a="eod">' + esc(tr('listTodo')) + '</button>' +
      '<button type="button" class="tr-btn sm' + (s.dueMode === 'time' ? ' pri' : '') + '" data-tr="cdm" data-a="time">' + esc(tr('dueTime')) + '</button></div></label></div>';
    if (s.kind === 'session') h += '<div class="tr-prev">' + esc(tr('sessionHint')) + '</div>';
    h += '<label class="tr-chk"><input type="checkbox" data-cf="cfSkip"' + (s.skipBreak ? ' checked' : '') + '>' + esc(tr('skipBreak')) + '</label>';
    var prev = schedDates(s, c.targets, c.pauses, 4);
    h += '<div class="tr-sec">' + esc(tr('nextDates')) + '</div>' +
      (prev.length ? '<div class="tr-meta">' + prev.map(function (d) { return esc(whenDate(d, '', true)); }).join(isAr() ? '، ' : ' · ') + '</div>' : '<div class="tr-meta">' + esc(tr('noDates')) + '</div>');
    h += '<div class="tr-meta">' + esc(tr('scheduleHint')) + '</div>';
    return h;
  }
  function routineBody() {
    var c = T.compose; if (!c) return '';
    var h = '';
    h += '<label class="tr-field"><span>' + esc(tr('title')) + '</span><input class="tr-in" data-cf="cfTitle" value="' + esc(c.title) + '" placeholder="' + esc(tr('titlePh')) + '"></label>';
    h += '<label class="tr-field"><span>' + esc(tr('detailsLbl')) + '</span><textarea class="tr-in" data-cf="cfDetails">' + esc(c.details) + '</textarea></label>';
    h += '<label class="tr-field"><span>' + esc(tr('priority')) + '</span><div class="tr-rowbtns">' + [['normal', 'prioNormal'], ['high', 'prioHigh'], ['urgent', 'prioUrgent']].map(function (o) {
      return '<button type="button" class="tr-btn sm' + (c.priority === o[0] ? ' pri' : '') + '" data-tr="cprio" data-a="' + o[0] + '">' + esc(tr(o[1])) + '</button>';
    }).join('') + '</div></label>';
    h += '<label class="tr-field"><span>' + esc(tr('color')) + '</span>' + swatchRow(c.color, 'ccolor') + '</label>';
    h += '<label class="tr-field"><span>' + esc(tr('tags')) + '</span>' + tagChipsEdit() + '</label>';
    h += '<label class="tr-field"><span>' + esc(tr('pointsEditor')) + '</span>' + pointsEdit() + '</label>';
    h += '<label class="tr-field"><span>' + esc(tr('assignMode')) + '</span>' + modeCards() + '</label>';
    h += '<div class="tr-sec">' + esc(tr('schedule')) + '</div>' + schedBody();
    if (c.editing) h += '<div class="tr-sec">' + esc(tr('pauseTitle')) + '</div>' + pauseBody();
    h += '<div class="tr-sec">' + esc(tr('pickWho')) + '</div><div class="tr-sub">' + esc(tr('pickHint')) + '</div>' + pickerHtml();
    return h;
  }
  function pauseBody() {
    var c = T.compose; if (!c) return '';
    var h = '<div class="tr-rowbtns">' +
      '<button type="button" class="tr-btn sm" data-tr="pweek" data-a="0">' + esc(tr('pauseOneWeek')) + '</button>' +
      '<button type="button" class="tr-btn sm" data-tr="pweek" data-a="7">' + esc(tr('pauseOneWeek')) + ' +1</button></div>' +
      '<div class="tr-grid2">' +
      '<label class="tr-field"><span>' + esc(tr('pauseFrom')) + '</span><input type="date" class="tr-in" id="trPFrom" value="' + esc(todayStr()) + '"></label>' +
      '<label class="tr-field"><span>' + esc(tr('pauseTo')) + '</span><input type="date" class="tr-in" id="trPTo" value="' + esc(addDays(todayStr(), 6)) + '"></label></div>' +
      '<label class="tr-field"><span>' + esc(tr('pauseNote')) + '</span><input class="tr-in" id="trPNote" placeholder="' + esc(tr('pauseWeekNote')) + '"></label>' +
      '<div class="tr-rowbtns"><button type="button" class="tr-btn sm pri" data-tr="prangeAdd">' + esc(tr('pauseAdd')) + '</button></div>';
    h += '<div class="tr-sec">' + esc(tr('pauseRanges')) + '</div>';
    h += (c.pauses && c.pauses.length) ? '<div id="trPauses">' + c.pauses.map(function (p, i) {
      return '<div class="tr-addrow"><span class="tr-chip due">' + esc(whenDate(p.from)) + ' → ' + esc(whenDate(p.to)) + (p.note ? ' · ' + esc(p.note) : '') + '</span><button type="button" class="del" data-tr="pdelr" data-a="' + i + '">✕</button></div>';
    }).join('') + '</div>' : '<div class="tr-meta">' + esc(tr('noPauses')) + '</div>';
    return h;
  }
  function routineResHtml() {
    var arr = (S().routines || []).filter(function (r) { return !r.archived && canViewRoutine(r); });
    var q = String(T.routineQ || '');
    if (q) arr = arr.filter(function (r) { return hayHas(routineHay(r), q); });
    arr = arr.filter(function (r) { return matchTags(r.labels, T.routineTags, T.routineTagMode); });
    arr.sort(function (a, b) { return String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')); });
    var filtersOn = q || (T.routineTags || []).length;
    var h = (filtersOn ? '<div class="tr-rowbtns"><button class="tr-btn sm dng" data-tr="tagClear" data-c="routine">' + esc(tr('clearFilters')) + '</button></div>' : '');
    if (!arr.length) h += '<div class="tr-empty">' + esc(tr('noRoutines')) + '</div>';
    arr.forEach(function (r) {
      var colCls = colorOk(r.color) ? ' tr-c-' + r.color : '';
      h += '<div class="tr-rcard' + (r.paused ? ' paused' : '') + colCls + '">' +
        '<h4>' + esc(r.title) + (r.paused ? ' <span class="tr-chip hi">' + esc(tr('paused')) + '</span>' : '') + '</h4>' +
        (r.details ? '<div class="desc">' + esc(r.details) + '</div>' : '') +
        '<div class="row">' +
        '<span class="tr-chip rou">' + esc(scheduleLabel(r.schedule)) + '</span>' +
        (r.assignMode === 'any' ? '<span class="tr-chip">' + esc(tr('modeAnyShort')) + '</span>' : r.assignMode === 'individual' ? '<span class="tr-chip">' + esc(tr('modeIndividualShort')) + '</span>' : '') +
        (r.pauses || []).map(function (p) { return '<span class="tr-chip hi">⏸ ' + esc(whenDate(p.from)) + ' → ' + esc(whenDate(p.to)) + '</span>'; }).join('') +
        ((r.labels || []).length ? tagChips(r.labels, 3) : '') +
        (r.sourceSubject ? '<span class="tr-chip tr-ori">' + esc(subjectName(r.sourceSubject)) + '</span>' : '') +
        '<span class="tr-chip tr-by">' + esc(r.createdByName || staffName(r.createdBy)) + '</span>' +
        '</div>' +
        '<div class="tr-meta" style="margin-top:6px">' + esc(targetLabel(r.targets)) + '</div>' +
        nextDatesHtml(r) +
        '<div class="row" style="margin-top:8px">' +
        '<button class="tr-btn sm" data-tr="editRoutine" data-a="' + esc(r.id) + '">✎ ' + esc(tr('edit')) + '</button>' +
        '<button class="tr-btn sm' + (r.paused ? ' ok' : '') + '" data-tr="rpause" data-a="' + esc(r.id) + '">' + (r.paused ? '▶ ' + esc(tr('resume')) : '⏸ ' + esc(tr('pause'))) + '</button>' +
        '<button class="tr-btn sm" data-tr="dupRoutine" data-a="' + esc(r.id) + '">' + esc(tr('duplicate')) + '</button>' +
        '<button class="tr-btn sm dng" data-tr="archRoutine" data-a="' + esc(r.id) + '">' + esc(tr('archive')) + '</button>' +
        '</div></div>';
    });
    return h;
  }
  function routineResRefresh() { var el = $('trRes'); if (el) el.innerHTML = routineResHtml(); }
  function renderRoutines(host) {
    var h = '<div class="tr-h2">' + esc(tr('tabRoutines')) + '<span class="sp"></span><button class="tr-btn sm pri" data-tr="composeRoutine">' + esc(tr('newRoutine')) + '</button></div>' +
      '<div class="tr-fbar"><input class="tr-in" data-q="routineQ" value="' + esc(T.routineQ || '') + '" placeholder="' + esc(tr('searchRoutines')) + '">' +
      '<button class="tr-btn' + ((T.routineTags || []).length ? ' pri' : '') + '" data-tr="tagsOpen" data-a="routine">#' + ((T.routineTags || []).length || '') + '</button></div>';
    host.innerHTML = '<div class="tr-wrap">' + h + '<div id="trRes">' + routineResHtml() + '</div></div>';
  }
  TR_ACT.composeRoutine = function () { composeRoutine({}); };
  TR_ACT.editRoutine = function (a) { var r = routineById(a); if (r) composeRoutine({ editing: r }); };
  TR_ACT.dupRoutine = function (a) { var r = routineById(a); if (r) composeRoutine({ copy: r }); };
  TR_ACT.cskind = function (a) { if (T.compose) { T.compose.sched.kind = a; composeRefresh(); } };
  TR_ACT.cday = function (a) {
    if (!T.compose) return;
    var s = T.compose.sched, d = Number(a);
    s.weekdays = s.weekdays || [];
    var i = s.weekdays.indexOf(d);
    if (i >= 0) s.weekdays.splice(i, 1); else s.weekdays.push(d);
    s.weekdays.sort();
    composeRefresh();
  };
  TR_ACT.cdm = function (a) { if (T.compose) { T.compose.sched.dueMode = a; composeRefresh(); } };
  TR_ACT.rpause = function (a) { openPauseSheet(a); };
  TR_ACT.pweek = function (a) {
    if (!T.compose) return;
    var from = todayStr(), to = addDays(from, Number(a) === 7 ? 13 : 6);
    T.compose.pauses = (T.compose.pauses || []).concat([{ from: from, to: to, note: tr('pauseWeekNote') }]);
    composeRefresh();
  };
  TR_ACT.prangeAdd = function () {
    if (!T.compose) return;
    var f = ($('trPFrom') || {}).value || '', t = ($('trPTo') || {}).value || f, n = (($('trPNote') || {}).value || '').slice(0, 80);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || !/^\d{4}-\d{2}-\d{2}$/.test(t) || t < f) { toast(tr('pauseRangeErr'), 'er'); return; }
    T.compose.pauses = (T.compose.pauses || []).concat([{ from: f, to: t, note: n }]);
    composeRefresh();
  };
  TR_ACT.pdelr = function (a) {
    if (!T.compose) return;
    T.compose.pauses = (T.compose.pauses || []).filter(function (p, i) { return String(i) !== String(a); });
    composeRefresh();
  };
  TR_ACT.rsave = function () {
    var c = T.compose, m = me(); if (!c || !m || !isManager()) return;
    var title = String(c.title || '').trim();
    if (!title) { toast(tr('titlePh'), 'er'); return; }
    var s = c.sched || {};
    var sched = {
      kind: ['once', 'daily', 'weekdays', 'session', 'weekly', 'monthly'].indexOf(s.kind) >= 0 ? s.kind : 'once',
      everyN: Math.min(90, Math.max(1, Number(s.everyN) || 1)),
      weekdays: (s.weekdays || []).map(Number).sort(),
      date: /^\d{4}-\d{2}-\d{2}$/.test(s.date || '') ? s.date : '',
      start: /^\d{4}-\d{2}-\d{2}$/.test(s.start || '') ? s.start : '',
      end: /^\d{4}-\d{2}-\d{2}$/.test(s.end || '') ? s.end : '',
      time: /^\d{2}:\d{2}$/.test(s.time || '') ? s.time : '',
      dueMode: s.dueMode === 'time' ? 'time' : 'eod',
      skipBreak: !!s.skipBreak
    };
    if (sched.kind === 'once') { sched.date = sched.date || sched.start || todayStr(); sched.start = sched.date; }
    var t = rawTargets(c.targets);
    var cnt = (t.users || []).length + (t.groups || []).length + (t.classes || []).length + (t.stages || []).length + (t.types || []).length + (t.subjects || []).length;
    if (!cnt) { toast(tr('needTarget'), 'er'); return; }
    var body = {
      title: title, details: c.details || '', priority: c.priority || 'normal',
      color: colorOk(c.color) ? c.color : '', labels: (c.labels || []).slice(),
      checklist: (c.checklist || []).filter(function (p) { return String(p.text || '').trim(); }),
      schedule: sched, assignMode: c.assignMode || 'all', targets: t,
      pauses: (c.pauses || []).slice()
    };
    if (c.editing) {
      pushOp('routine.update', { id: c.editing.id, patch: body });
      toast(tr('routineSaved'), 'ok');
    } else {
      pushOp('routine.add', { routine: Object.assign({ id: uid('rt') }, body) });
      toast(tr('routineSaved'), 'ok');
    }
    closeSheet();
  };
  TR_ACT.archRoutine = function (a) {
    if (!confirmBox(tr('archiveRoutineAsk'))) return;
    pushOp('routine.archive', { id: a });
    renderAll();
  };
  TR_ACT.rrestore = function (a) { pushOp('routine.restore', { id: a }); renderAll(); };

  /* pause quick sheet (from routines list) */
  function openPauseSheet(id) {
    T.compose = null;
    var r = routineById(id); if (!r) return;
    T.pauseId = id;
    var h = '<div class="tr-sub">' + esc(tr('pauseTitle')) + ' — ' + esc(r.title) + '</div>' +
      '<div class="tr-rowbtns">' +
      '<button class="tr-btn sm' + (r.paused ? ' pri' : '') + '" data-tr="pnow" data-a="1">' + esc(tr('pauseNow')) + '</button>' +
      '<button class="tr-btn sm' + (!r.paused ? ' pri' : '') + '" data-tr="pnow" data-a="0">' + esc(tr('resumeNow')) + '</button>' +
      '<button class="tr-btn sm" data-tr="pquick" data-a="6">' + esc(tr('pauseOneWeek')) + '</button>' +
      '<button class="tr-btn sm" data-tr="pquick" data-a="13">2 ' + esc(tr('weeks')) + '</button></div>' +
      '<div class="tr-grid2">' +
      '<label class="tr-field"><span>' + esc(tr('pauseFrom')) + '</span><input type="date" class="tr-in" id="trPFrom" value="' + esc(todayStr()) + '"></label>' +
      '<label class="tr-field"><span>' + esc(tr('pauseTo')) + '</span><input type="date" class="tr-in" id="trPTo" value="' + esc(addDays(todayStr(), 6)) + '"></label></div>' +
      '<label class="tr-field"><span>' + esc(tr('pauseNote')) + '</span><input class="tr-in" id="trPNote" placeholder="' + esc(tr('pauseWeekNote')) + '"></label>' +
      '<div class="tr-rowbtns"><button class="tr-btn sm pri" data-tr="pquickRange">' + esc(tr('pauseAdd')) + '</button></div>' +
      '<div class="tr-sec">' + esc(tr('pauseRanges')) + '</div>' +
      ((r.pauses || []).length ? (r.pauses || []).map(function (p, i) {
        return '<div class="tr-addrow"><span class="tr-chip due">' + esc(whenDate(p.from)) + ' → ' + esc(whenDate(p.to)) + (p.note ? ' · ' + esc(p.note) : '') + '</span><button class="del" data-tr="pdelr2" data-a="' + i + '">✕</button></div>';
      }).join('') : '<div class="tr-meta">' + esc(tr('noPauses')) + '</div>');
    openSheet(h, { title: tr('pauseTitle') });
  }
  function patchPauses(r, pauses) { pushOp('routine.update', { id: r.id, patch: { pauses: pauses } }); }
  TR_ACT.pnow = function (a) {
    var r = routineById(T.pauseId); if (!r) return;
    pushOp('routine.update', { id: r.id, patch: { paused: a === '1' } });
    toast(a === '1' ? tr('pauseNowNote') : tr('active'), 'ok');
    closeSheet();
  };
  TR_ACT.pquick = function (a) {
    var r = routineById(T.pauseId); if (!r) return;
    var from = todayStr(), to = addDays(from, Number(a) || 6);
    patchPauses(r, (r.pauses || []).concat([{ from: from, to: to, note: tr('pauseWeekNote') }]));
    toast(tr('pauseAdded'), 'ok');
    closeSheet();
  };
  TR_ACT.pquickRange = function () {
    var r = routineById(T.pauseId); if (!r) return;
    var f = ($('trPFrom') || {}).value || '', t = ($('trPTo') || {}).value || f, n = (($('trPNote') || {}).value || '').slice(0, 80);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || !/^\d{4}-\d{2}-\d{2}$/.test(t) || t < f) { toast(tr('pauseRangeErr'), 'er'); return; }
    patchPauses(r, (r.pauses || []).concat([{ from: f, to: t, note: n }]));
    toast(tr('pauseAdded'), 'ok');
    closeSheet();
  };
  TR_ACT.pdelr2 = function (a) {
    var r = routineById(T.pauseId); if (!r) return;
    patchPauses(r, (r.pauses || []).filter(function (p, i) { return String(i) !== String(a); }));
    toast(tr('pauseRemoved'), 'ok');
    openPauseSheet(r.id);
  };

  /* ----------------------------------------------------------------- notes */
  function noteVisible(n) {
    var m = me(); if (!m || !n) return false;
    if (m.role === 'admin') return true;
    if (String(n.createdBy || '').toLowerCase() === m.id.toLowerCase()) return true;
    if (isManager() && canManageTargets(n.targets, m)) return true;
    return resolveTargets(n.targets, null).some(function (x) { return String(x).toLowerCase() === m.id.toLowerCase(); });
  }
  function renderNotes(host) {
    var today = todayStr();
    var arr = (S().notes || []).filter(function (n) { return !n.archived && !(n.expiresAt && n.expiresAt < today) && noteVisible(n); });
    arr.sort(function (a, b) { return (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')); });
    var h = '<div class="tr-h2">' + esc(tr('tabNotes')) + '<span class="sp"></span>' +
      (isManager() ? '<button class="tr-btn sm pri" data-tr="composeNote">' + esc(tr('newNote')) + '</button>' : '') + '</div>';
    if (!arr.length) h += '<div class="tr-empty">' + esc(tr('noNotes')) + '</div>';
    arr.forEach(function (n) {
      var kindCls = n.kind === 'rule' ? ' rule' : n.kind === 'announcement' ? ' announcement' : '';
      var kindLbl = tr(n.kind === 'rule' ? 'rule' : n.kind === 'announcement' ? 'announcement' : 'note');
      h += '<div class="tr-note' + kindCls + (n.pinned ? ' pinned' : '') + '">' +
        '<h4>' + esc(n.text) + '</h4>' +
        '<div class="row"><span class="tr-chip">' + esc(kindLbl) + '</span>' +
        (n.pinned ? '<span class="tr-chip hi">📌</span>' : '') +
        (n.expiresAt ? '<span class="tr-chip due">' + esc(tr('expires')) + ' ' + esc(whenDate(n.expiresAt)) + '</span>' : '') +
        (n.createdBy ? '<span class="tr-chip tr-by">' + esc(n.createdByName || staffName(n.createdBy)) + '</span>' : '') +
        '<span class="tr-chip">' + esc(whenIso(n.createdAt)) + '</span></div>' +
        '<div class="tr-meta" style="margin-top:5px">' + esc(targetLabel(n.targets)) + '</div>' +
        '<div class="row" style="margin-top:8px">' +
        (String(n.createdBy || '').toLowerCase() === me().id.toLowerCase() || isAdmin() || (isManager() && canManageTargets(n.targets, me())) ?
          '<button class="tr-btn sm dng" data-tr="noteArch" data-a="' + esc(n.id) + '">' + esc(tr('archive')) + '</button>' : '') +
        '</div></div>';
    });
    host.innerHTML = '<div class="tr-wrap">' + h + '</div>';
  }
  function composeNote() {
    var m = me(); if (!m || !isManager()) return;
    T.grpEdit = null; T.rolesDraft = null;
    T.compose = { isNote: true, editing: null, text: '', kind: 'note', pinned: false, expiresAt: '', targets: blankTargets(), q: {}, tagIn: '' };
    openSheet(noteBody(), {
      title: tr('newNote'),
      footer: '<button class="tr-btn pri" data-tr="nsave">' + esc(tr('save')) + '</button><button class="tr-btn" data-tr="sheetClose">' + esc(tr('cancel')) + '</button>'
    });
  }
  function noteBody() {
    var c = T.compose; if (!c) return '';
    var h = '<label class="tr-field"><span>' + esc(tr('noteText')) + '</span><textarea class="tr-in" data-cf="cfNoteText" style="min-height:110px">' + esc(c.text) + '</textarea></label>' +
      '<label class="tr-field"><span>' + esc(tr('noteKind')) + '</span><div class="tr-rowbtns">' +
      [['note', 'note'], ['rule', 'rule'], ['announcement', 'announcement']].map(function (o) {
        return '<button type="button" class="tr-btn sm' + (c.kind === o[0] ? ' pri' : '') + '" data-tr="nkind" data-a="' + o[0] + '">' + esc(tr(o[1])) + '</button>';
      }).join('') + '</div>' +
      /* v5.2 — plain-language difference: note vs rule vs announcement */
      '<div class="tr-meta">' + esc(tr('kindHintNote')) + '</div></label>' +
      '<label class="tr-chk"><input type="checkbox" data-cf="cfPinned"' + (c.pinned ? ' checked' : '') + '>' + esc(tr('pinned')) + '</label>' +
      '<label class="tr-field"><span>' + esc(tr('expires')) + '</span><input type="date" class="tr-in" data-cf="cfExpires" value="' + esc(c.expiresAt) + '"></label>' +
      '<div class="tr-sec">' + esc(tr('audience')) + '</div>' + pickerHtml();
    return h;
  }
  TR_ACT.composeNote = function () { composeNote(); };
  TR_ACT.nkind = function (a) { if (T.compose) { T.compose.kind = a; composeRefresh(); } };
  TR_ACT.noteArch = function (a) {
    if (!confirmBox(tr('archiveNoteAsk'))) return;
    pushOp('note.archive', { id: a });
    renderAll();
  };
  TR_ACT.nsave = function () {
    var c = T.compose, m = me(); if (!c || !m) return;
    var text = String(c.text || '').trim();
    if (!text) { toast(tr('noteText'), 'er'); return; }
    var t = rawTargets(c.targets);
    if (!((t.users || []).length + (t.groups || []).length + (t.classes || []).length + (t.stages || []).length + (t.types || []).length + (t.subjects || []).length)) { toast(tr('needTarget'), 'er'); return; }
    pushOp('note.add', { note: { id: uid('nt'), text: text, kind: c.kind || 'note', targets: t, pinned: !!c.pinned, expiresAt: c.expiresAt || '' } });
    toast(tr('noteSaved'), 'ok');
    closeSheet();
  };

  /* ------------------------------------------------------------------ team */
  function staffCards(id) {
    var low = String(id).toLowerCase();
    return activeCards().filter(function (c) {
      return cardAssigneeIds(c).some(function (x) { return String(x).toLowerCase() === low; });
    });
  }
  function staffProgress(id) {
    var cs = staffCards(id);
    var done = cs.filter(function (c) { return cardDone(c); }).length;
    var over = cs.filter(function (c) { return dueState(c) < 0; }).length;
    return { total: cs.length, done: done, over: over, active: cs.length - done };
  }
  function teamStaff() {
    var m = me(); if (!m) return [];
    var arr = (D().staff || []).slice();
    if (m.role !== 'admin') arr = arr.filter(function (s) { return s.id.toLowerCase() === m.id.toLowerCase() || inScope(m, s.id); });
    return arr;
  }
  function teamResHtml() {
    /* v5.2 — two compact modes: by card (default, one row per card with
       expandable per-teacher status) or the classic by-teacher rows */
    if ((T.teamView || 'card') === 'card') return teamCardsHtml();
    return teamTeachersHtml();
  }
  function teamTeachersHtml() {
    var m = me(); if (!m) return '';
    var arr = teamStaff();
    var q = String(T.teamQ || '');
    if (q) arr = arr.filter(function (s) { return hayHas(s.name, q) || hayHas(s.id, q) || hayHas(cardHay({ targets: { users: [s.id] } }), q); });
    if (T.teamStage !== 'all') arr = arr.filter(function (s) { return (s.stages || []).some(function (st) { return stageIn([T.teamStage], st); }) || staffCards(s.id).some(function (c) { var t = rawTargets(c.targets); return (t.stages || []).indexOf(T.teamStage) >= 0; }); });
    if (T.teamSubject !== 'all') arr = arr.filter(function (s) { return (s.subjects || []).some(function (x) { return String(x).toLowerCase() === String(T.teamSubject).toLowerCase(); }) || staffCards(s.id).some(function (c) { var t = rawTargets(c.targets); return (t.subjects || []).indexOf(T.teamSubject) >= 0; }); });
    var rows = arr.map(function (s) {
      var pr = staffProgress(s.id);
      return { s: s, pr: pr };
    });
    if (T.teamStatus === 'active') rows = rows.filter(function (x) { return x.pr.active > 0; });
    else if (T.teamStatus === 'overdue') rows = rows.filter(function (x) { return x.pr.over > 0; });
    else if (T.teamStatus === 'done') rows = rows.filter(function (x) { return x.pr.done > 0 && x.pr.active === 0; });
    if ((T.teamTags || []).length) rows = rows.filter(function (x) { return staffCards(x.s.id).some(function (c) { return matchTags(c.labels, T.teamTags, T.teamTagMode); }); });
    rows.sort(function (a, b) {
      if (T.teamSort === 'name') return String(a.s.name).localeCompare(String(b.s.name));
      if (T.teamSort === 'overdue') return b.pr.over - a.pr.over;
      if (T.teamSort === 'active') return b.pr.active - a.pr.active;
      return (b.pr.total ? b.pr.done / b.pr.total : 0) - (a.pr.total ? a.pr.done / a.pr.total : 0);
    });
    var h = '';
    if (!rows.length) h += '<div class="tr-empty">' + esc(tr('noTeam')) + '</div>';
    rows.forEach(function (x) {
      var s = x.s, pr = x.pr;
      var pct2 = pr.total ? Math.round((pr.done / pr.total) * 100) : 0;
      var grps = groupNames(s.id);
      h += '<div class="tr-trow" data-tr="teamOpen" data-a="' + esc(s.id) + '" role="button">' +
        '<div class="top"><span class="name">' + esc(s.name) + '</span>' + roleBadge(s) + '</div>' +
        (grps.length ? '<div class="tr-chips" style="margin-top:5px">' + grps.map(function (g) { return '<span class="tr-chip">👥 ' + esc(g) + '</span>'; }).join('') + '</div>' : '') +
        '<div class="tr-chips" style="margin-top:5px">' +
        '<span class="tr-chip">' + esc(tr('openCards')) + ' ' + pr.active + '</span>' +
        (pr.over ? '<span class="tr-chip late">' + esc(tr('overdueCards')) + ' ' + pr.over + '</span>' : '') +
        '<span class="tr-chip dn">' + esc(tr('doneCards')) + ' ' + pr.done + '</span></div>' +
        '<div class="tr-bar"><i style="width:' + pct2 + '%"></i></div></div>';
    });
    return h;
  }
  function teamResRefresh() { var el = $('trRes'); if (el) el.innerHTML = teamResHtml(); }
  /* ── v5.2 COMPACT BY-CARD VIEW ────────────────────────────────────────────
     Managers with 100+ targeted teachers get ONE row per card — title, color,
     ✓ done/total progress bar, due/overdue — tap to expand that card's
     per-teacher checklist inline. No endless scrolling, details on demand. */
  function teamCardsHtml() {
    var m = me(); if (!m) return '';
    var q = String(T.teamQ || '');
    var arr = activeCards().filter(function (c) {
      if (c.kind === 'request' && String(c.createdBy).toLowerCase() === m.id.toLowerCase() && !isManager()) return true;
      var ids = cardAssigneeIds(c);
      if (!ids.length && !cardDone(c)) return false;
      var inTeam = teamStaffIds();
      if (!ids.some(function (x) { return inTeam[String(x).toLowerCase()]; })) return false;
      if (q && !(hayHas(cardHay(c), q) || ids.some(function (x) { return hayHas(staffName(x), q); }))) return false;
      if (T.teamStage !== 'all') {
        var tg = rawTargets(c.targets);
        var ok = (tg.stages || []).indexOf(T.teamStage) >= 0;
        if (!ok) ok = (tg.classes || []).some(function (cid) { var cl = idx().classById[cid]; return cl && stageIn([T.teamStage], cl.level); });
        if (!ok) ok = ids.some(function (x) { return staffStageHit(x, T.teamStage); });
        if (!ok) return false;
      }
      if (T.teamSubject !== 'all') {
        var tg2 = rawTargets(c.targets);
        var ok2 = (tg2.subjects || []).some(function (s) { return subjIn([T.teamSubject], s); });
        if (!ok2) ok2 = ids.some(function (x) { return staffSubjectHit(x, T.teamSubject); });
        if (!ok2) return false;
      }
      if (T.teamStatus === 'active' && cardDone(c)) return false;
      if (T.teamStatus === 'overdue' && dueState(c) >= 0) return false;
      if (T.teamStatus === 'done' && !cardDone(c)) return false;
      if ((T.teamTags || []).length && !matchTags(c.labels, T.teamTags, T.teamTagMode)) return false;
      return true;
    });
    function stat(c) {
      var ids = cardAssigneeIds(c), done = 0;
      ids.forEach(function (id) { var p = personOf(c.id, id); if (p && p.done) done++; });
      return { ids: ids, done: done };
    }
    if (T.teamSort === 'overdue') arr.sort(function (a, b) { return dueState(a) - dueState(b); });
    else if (T.teamSort === 'active') arr.sort(function (a, b) { return stat(b).ids.length - stat(a).ids.length; });
    else if (T.teamSort === 'name') arr.sort(function (a, b) { return String(a.title).localeCompare(String(b.title)); });
    else arr.sort(function (a, b) {
      var sa = stat(a), sb = stat(b);
      return ((sa.ids.length ? sa.done / sa.ids.length : 0) - (sb.ids.length ? sb.done / sb.ids.length : 0)) || dueState(a) - dueState(b);
    });
    if (!arr.length) return '<div class="tr-empty">' + esc(tr('noTeam')) + '</div>';
    var h = '<div class="tr-meta" style="margin:0 0 6px">' + esc(tr('expandAsk')) + '</div>';
    arr.forEach(function (c) {
      var st = stat(c), tot = st.ids.length;
      var pct = tot ? Math.round((st.done / tot) * 100) : 0;
      var ds = dueState(c);
      var colCls = colorOk(c.color) ? ' tr-c-' + c.color : '';
      var open = T._teamOpen === c.id;
      h += '<div class="tr-tcard' + (open ? ' open' : '') + colCls + '">' +
        '<div class="tr-tcrow" data-tr="teamCard" data-a="' + esc(c.id) + '" role="button">' +
        '<div class="top"><span class="name">' + esc(c.title) + '</span>' +
        (c.kind === 'request' ? '<span class="tr-chip req">' + esc(tr('requestCard')) + '</span>' : '') +
        (c.routineId ? '<span class="tr-chip rou">' + esc(tr('recurringCard')) + '</span>' : '') +
        (c.priority === 'urgent' ? '<span class="tr-chip ur">' + esc(tr('prioUrgent')) + '</span>' : '') +
        (ds < 0 ? '<span class="tr-chip late">⚠ ' + esc(tr('overdue')) + '</span>' : '') +
        '</div>' +
        '<div class="tr-chips" style="margin-top:4px">' +
        (c.due ? '<span class="tr-chip ' + (ds < 0 ? 'late' : 'due') + '">🗓 ' + esc(whenDate(c.due, c.dueTime)) + '</span>' : '') +
        (tot ? '<span class="tr-chip dn">✓ ' + st.done + '/' + tot + '</span>' : '<span class="tr-chip">' + esc(tr('noTarget')) + '</span>') +
        ((c.labels || []).length ? tagChips(c.labels, 2) : '') +
        '</div>' +
        '<div class="tr-bar"><i style="width:' + pct + '%"></i></div></div>';
      if (open) {
        h += '<div class="tr-tcdet">';
        if (!tot) h += '<div class="tr-empty">' + esc(tr('noMembersAssigned')) + '</div>';
        st.ids.forEach(function (id) {
          var p = personOf(c.id, id);
          var s = idx().staffByLower[String(id).toLowerCase()] || {};
          var ticks = p && p.ticks && c.checklist ? Object.keys(p.ticks).filter(function (k) { return p.ticks[k]; }).length : 0;
          h += '<div class="tr-tper' + (p && p.done ? ' on' : '') + '">' +
            '<span class="tr-av">' + esc(String(staffName(id)).trim().split(/\s+/).slice(0, 2).map(function (w) { return w.charAt(0); }).join('')) + '</span>' +
            '<div class="nm"><b>' + esc(staffName(id)) + '</b>' + roleBadge(s) + '</div>' +
            (c.checklist && c.checklist.length ? '<span class="tr-chip">' + ticks + '/' + c.checklist.length + '</span>' : '') +
            '<span class="tr-chip ' + (p && p.done ? 'dn' : '') + '">' + (p && p.done ? '✓ ' + esc(tr('doneBy')) : esc(tr('pendingBy'))) + '</span>' +
            '<button class="tr-btn sm" data-tr="cardOpen" data-a="' + esc(c.id) + '">' + esc(tr('viewAll')) + '</button>' +
            '</div>';
        });
        h += '</div>';
      }
      h += '</div>';
    });
    return h;
  }
  function teamStaffIds() {
    var o = {}; teamStaff().forEach(function (s) { o[String(s.id).toLowerCase()] = 1; }); return o;
  }
  function staffStageHit(id, stage) {
    var rows = idx().teachByTeacher[String(id).toLowerCase()] || [];
    for (var i = 0; i < rows.length; i++) { var cl = idx().classById[rows[i][0]]; if (cl && stageIn([stage], cl.level)) return true; }
    return false;
  }
  function staffSubjectHit(id, sub) {
    var s = idx().staffByLower[String(id).toLowerCase()];
    if (s && (s.subjects || []).some(function (x) { return subjIn([sub], x); })) return true;
    var rows = idx().teachByTeacher[String(id).toLowerCase()] || [];
    for (var i = 0; i < rows.length; i++) if (subjIn([sub], rows[i][1])) return true;
    return false;
  }
  function renderTeam(host) {
    var m = me(); if (!m) return;
    var cards = activeCards();
    var doneN = cards.filter(function (c) { return cardDone(c); }).length;
    var overN = cards.filter(function (c) { return dueState(c) < 0; }).length;
    var pct = cards.length ? Math.round((doneN / cards.length) * 100) : 0;
    var stages = ['all'].concat(D().stages || []);
    var subs = ['all'].concat(subjectList().map(function (x) { return x.id; }));
    var h = '<div class="tr-h2">' + esc(tr('teamTitle')) + '<span class="sp"></span>' +
      '<button class="tr-btn sm" data-tr="archOpen">' + esc(tr('openArchive')) + '</button>' +
      (isGeneral() ? '<button class="tr-btn sm" data-tr="grpOpen">' + esc(tr('groupsTitle')) + '</button>' : '') +
      (isAdmin() ? '<button class="tr-btn sm pri" data-tr="rolesOpen">' + esc(tr('roles')) + '</button>' : '') + '</div>' +
      '<div class="tr-stats">' +
      '<div class="tr-stat"><b>' + (cards.length - doneN) + '</b><span>' + esc(tr('openCards')) + '</span></div>' +
      '<div class="tr-stat"><b>' + doneN + '</b><span>' + esc(tr('doneCards')) + '</span></div>' +
      '<div class="tr-stat"><b>' + overN + '</b><span>' + esc(tr('overdueCards')) + '</span></div>' +
      '<div class="tr-stat"><b>' + pct + '%</b><span>' + esc(tr('completion')) + '</span></div></div>' +
      '<div class="tr-fbar"><input class="tr-in" data-q="teamQ" value="' + esc(T.teamQ || '') + '" placeholder="' + esc(tr('teamSearch')) + '">' +
      '<button class="tr-btn' + ((T.teamTags || []).length ? ' pri' : '') + '" data-tr="tagsOpen" data-a="team">#' + ((T.teamTags || []).length || '') + '</button></div>' +
      '<div class="tr-rowbtns">' +
      '<select class="tr-in" data-sel="teamStage" style="max-width:150px">' + stages.map(function (s) { return '<option value="' + esc(s) + '"' + (T.teamStage === s ? ' selected' : '') + '>' + esc(s === 'all' ? tr('teamAllStages') : s) + '</option>'; }).join('') + '</select>' +
      '<select class="tr-in" data-sel="teamSubject" style="max-width:150px">' + subs.map(function (s) { return '<option value="' + esc(s) + '"' + (T.teamSubject === s ? ' selected' : '') + '>' + esc(s === 'all' ? tr('teamAllSubjects') : subjectName(s)) + '</option>'; }).join('') + '</select>' +
      '<select class="tr-in" data-sel="teamStatus" style="max-width:130px">' + [['all', 'teamAllStatuses'], ['active', 'statusActive'], ['overdue', 'statusOverdue'], ['done', 'statusDone']].map(function (o) {
        return '<option value="' + o[0] + '"' + (T.teamStatus === o[0] ? ' selected' : '') + '>' + esc(tr(o[1])) + '</option>';
      }).join('') + '</select>' +
      '<select class="tr-in" data-sel="teamSort" style="max-width:150px">' + [['progress', 'sortProgress'], ['overdue', 'sortOverdue'], ['active', 'sortActive'], ['name', 'sortName']].map(function (o) {
        return '<option value="' + o[0] + '"' + (T.teamSort === o[0] ? ' selected' : '') + '>' + esc(tr(o[1])) + '</option>';
      }).join('') + '</select></div>' +
      (isManager() ? '<div class="tr-rowbtns"><button class="tr-btn sm' + ((T.teamView || 'card') === 'card' ? ' pri' : '') + '" data-tr="teamView" data-a="card">🗂 ' + esc(tr('teamByCard')) + '</button>' +
        '<button class="tr-btn sm' + (T.teamView === 'teacher' ? ' pri' : '') + '" data-tr="teamView" data-a="teacher">👤 ' + esc(tr('teamByTeacher')) + '</button></div>' : '');
    host.innerHTML = '<div class="tr-wrap">' + h + '<div id="trRes">' + teamResHtml() + '</div></div>';
  }
  TR_SEL.teamStage = function (v) { T.teamStage = v; renderBody(); };
  TR_SEL.teamSubject = function (v) { T.teamSubject = v; renderBody(); };
  TR_SEL.teamStatus = function (v) { T.teamStatus = v; renderBody(); };
  TR_SEL.teamSort = function (v) { T.teamSort = v; renderBody(); };
  /* v5.2 — team summary mode + per-card expand/collapse (results-only swap) */
  TR_ACT.teamView = function (a) { T.teamView = (a === 'teacher') ? 'teacher' : 'card'; T._teamOpen = null; renderBody(); };
  TR_ACT.teamCard = function (a) { T._teamOpen = (T._teamOpen === a) ? null : a; teamResRefresh(); };
  function openTeacherDetail(id) {
    T.compose = null;
    var s = idx().staffByLower[String(id).toLowerCase()]; if (!s) return;
    var pr = staffProgress(id);
    var grps = groupNames(id);
    var cs = staffCards(id).sort(function (a, b) { return dueState(b) - dueState(a); });
    var un = unreadMap();
    var h = '<h3 style="margin:2px 0 8px">' + esc(s.name) + '</h3>' +
      '<div class="tr-chips" style="margin-bottom:8px">' + roleBadge(s) +
      (grps.length ? grps.map(function (g) { return '<span class="tr-chip">👥 ' + esc(g) + '</span>'; }).join('') : '') +
      ((s.stages || []).length ? '<span class="tr-chip">' + esc(tr('grades')) + ': ' + esc(s.stages.join(', ')) + '</span>' : '') +
      ((s.subjects || []).length && s.role === 'ssup' ? '<span class="tr-chip tr-ori">' + esc(s.subjects.map(subjectName).join(', ')) + '</span>' : '') +
      '</div>' +
      '<div class="tr-stats">' +
      '<div class="tr-stat"><b>' + pr.active + '</b><span>' + esc(tr('openCards')) + '</span></div>' +
      '<div class="tr-stat"><b>' + pr.over + '</b><span>' + esc(tr('overdueCards')) + '</span></div>' +
      '<div class="tr-stat"><b>' + pr.done + '</b><span>' + esc(tr('doneCards')) + '</span></div>' +
      '<div class="tr-stat"><b>' + (pr.total ? Math.round((pr.done / pr.total) * 100) : 0) + '%</b><span>' + esc(tr('completion')) + '</span></div></div>' +
      (isManager() ? '<div class="tr-rowbtns"><button class="tr-btn sm pri" data-tr="assignTo" data-a="' + esc(s.id) + '">' + esc(tr('assignToTeacher')) + '</button></div>' : '') +
      '<div class="tr-sec">' + esc(tr('openCards')) + '</div>' +
      (cs.length ? cs.map(function (c) { return myRowHtml(c, !!un[c.id]); }).join('') : '<div class="tr-empty">' + esc(tr('noMembersAssigned')) + '</div>');
    openSheet(h, { title: tr('teacherDetails') });
  }
  TR_ACT.teamOpen = function (a) { openTeacherDetail(a); };
  TR_ACT.assignTo = function (a) {
    if (!isManager()) return;
    composeCard({ targets: { users: [a] } });
  };

  /* ----------------------------------------------------------- roles editor */
  function openRoles() {
    if (!isAdmin()) return;
    T.compose = null; T.rolesQ = '';
    T.rolesDraft = {};
    (D().staff || []).forEach(function (s) {
      if (s.role !== 'teacher') T.rolesDraft[s.id] = { taskRole: s.role, stages: (s.stages || []).join(','), subjects: (s.subjects || []).filter(function (x) { return String(x).toUpperCase() !== 'ALL'; }).map(subjectName).join(',') };
    });
    openSheet(rolesBody(), {
      title: tr('roles'),
      footer: '<button class="tr-btn pri" data-tr="rolesSave">' + esc(tr('saveRoles')) + '</button><button class="tr-btn" data-tr="sheetClose">' + esc(tr('cancel')) + '</button>'
    });
  }
  function rolesRows() {
    var q = String(T.rolesQ || '');
    var staff = (D().staff || []).filter(function (s) { return hayHas(s.name, q) || hayHas(s.id, q); });
    return staff.slice(0, 120).map(function (s) {
      var d = T.rolesDraft[s.id] || { taskRole: 'teacher', stages: '', subjects: '' };
      return '<div class="tr-trow"><div class="top"><span class="name">' + esc(s.name) + '</span><span class="tr-chip">' + esc(s.id) + '</span></div>' +
        '<div class="tr-grid2" style="margin-top:8px">' +
        '<label class="tr-field"><span>' + esc(tr('role')) + '</span><select class="tr-in" data-sel="roleOf" data-rid="' + esc(s.id) + '">' +
        [['teacher', 'teacher'], ['gsup', 'gsup'], ['ssup', 'ssup']].map(function (o) {
          return '<option value="' + o[0] + '"' + (d.taskRole === o[0] ? ' selected' : '') + '>' + esc(tr(o[1])) + '</option>';
        }).join('') + '</select></label>' +
        '<label class="tr-field"><span>' + esc(tr('stages')) + '</span><input class="tr-in" data-cf="stagesOf_' + esc(s.id) + '" value="' + esc(d.stages) + '" placeholder="J1,J2"></label></div>' +
        (d.taskRole === 'ssup' ? '<label class="tr-field"><span>' + esc(tr('subjects')) + '</span><input class="tr-in" data-cf="subjectsOf_' + esc(s.id) + '" value="' + esc(d.subjects) + '" placeholder="' + esc(subjectList().slice(0, 4).map(function (x) { return x.label; }).join(', ')) + '"></label>' : '') +
        '</div>';
    }).join('') || '<div class="tr-empty">' + esc(tr('noMembers')) + '</div>';
  }
  function rolesRowsRefresh() { var el = $('trRolesRows'); if (el) el.innerHTML = rolesRows(); }
  function rolesBody() {
    var h = '<div class="tr-sub">' + esc(tr('rolesHint')) + '</div>' +
      '<div class="tr-fbar"><input class="tr-in" data-cf="rolesQ" value="' + esc(T.rolesQ || '') + '" placeholder="' + esc(tr('teamSearch')) + '"></div>';
    h += '<div id="trRolesRows">' + rolesRows() + '</div>';
    return h;
  }
  TR_SEL.roleOf = function (v, el) {
    var id = el.getAttribute('data-rid');
    if (T.rolesDraft && T.rolesDraft[id]) { T.rolesDraft[id].taskRole = v; if (v === 'gsup') T.rolesDraft[id].subjects = ''; }
    rolesRowsRefresh();
  };
  TR_ACT.rolesOpen = function () { openRoles(); };
  TR_ACT.rolesSave = function () {
    if (!isAdmin()) return;
    var rows = [];
    Object.keys(T.rolesDraft || {}).forEach(function (id) {
      var d = T.rolesDraft[id];
      if (d.taskRole === 'teacher' || !d.taskRole) return;
      rows.push({ id: id, taskRole: d.taskRole, stages: d.stages || '', subjects: d.taskRole === 'gsup' ? 'ALL' : (d.subjects || '') });
    });
    if (!rows.length) { toast(tr('rolesSaved'), 'ok'); closeSheet(); return; }
    pushOp('staff.save', { rows: rows });
    toast(tr('rolesSaved'), 'ok');
    T.needFull = true;
    closeSheet();
    scheduleSync(500);
  };

  /* --------------------------------------------------------- groups manager */
  function openGroups() {
    T.compose = null; T.grpEdit = null; T.rolesDraft = null; T.grpListQ = '';
    var h = '<div class="tr-sub">' + esc(tr('groupsHint')) + '</div>' +
      '<div class="tr-rowbtns"><button class="tr-btn sm pri" data-tr="grpNew">' + esc(tr('groupNew')) + '</button></div>' +
      '<div class="tr-fbar"><input class="tr-in" data-cf="grpListQ" value="" placeholder="' + esc(tr('searchGroups')) + '"></div>' +
      '<div id="trGrpRows">' + grpRows() + '</div>';
    openSheet(h, { title: tr('groupsTitle') });
  }
  function grpRows() {
    var q = String(T.grpListQ || '');
    var arr = groupsAll().filter(function (g) {
      return hayHas(g.name, q) || hayHas(g.description, q) || (g.members || []).some(function (mm) { return hayHas(staffName(mm), q); });
    });
    return arr.length ? arr.map(function (g) {
      return '<div class="tr-trow" data-tr="grpEditOpen" data-a="' + esc(g.id) + '" role="button">' +
        '<div class="top"><span class="name">' + esc(g.name) + '</span>' +
        (g.requestable ? '<span class="tr-chip req">⭐ ' + esc(tr('groupRequestable')) + '</span>' : '') +
        '<span class="tr-chip">' + esc(tr('members')) + ': ' + (g.members || []).length + '</span></div>' +
        (g.description ? '<div class="tr-meta" style="margin-top:5px">' + esc(g.description) + '</div>' : '') +
        '<div class="tr-chips" style="margin-top:5px">' + (g.members || []).slice(0, 6).map(function (mm) { return '<span class="tr-chip">' + esc(staffName(mm)) + '</span>'; }).join('') +
        ((g.members || []).length > 6 ? '<span class="tr-chip">+' + ((g.members || []).length - 6) + '</span>' : '') + '</div></div>';
    }).join('') : '<div class="tr-empty">' + esc(tr('noMembers')) + '</div>';
  }
  function grpRowsRefresh() { var el = $('trGrpRows'); if (el) el.innerHTML = grpRows(); }
  function openGrpEdit(id) {
    var m = me(); if (!m || !isManager()) return;
    T.compose = null;
    var g = id ? groupById(id) : null;
    T.grpEdit = { id: g ? g.id : '', name: g ? g.name : '', desc: g ? g.description : '', req: g ? !!g.requestable : false, members: g ? (g.members || []).slice() : [], q: '' };
    openSheet(grpEditBody(), {
      title: g ? g.name : tr('groupNew'),
      footer: '<button class="tr-btn pri" data-tr="grpSave">' + esc(tr('save')) + '</button><button class="tr-btn" data-tr="sheetClose">' + esc(tr('cancel')) + '</button>'
    });
  }
  function grpChipsInner() {
    var e = T.grpEdit; if (!e) return '';
    var q = String(e.q || '');
    var memLow = e.members.map(function (x) { return String(x).toLowerCase(); });
    return (D().staff || []).filter(function (s) { return hayHas(s.name, q) || hayHas(s.id, q); }).map(function (s) {
      var on = memLow.indexOf(String(s.id).toLowerCase()) >= 0;
      return '<button type="button" class="tr-pchip' + (on ? ' on' : '') + '" data-tr="grpMember" data-a="' + esc(s.id) + '">' + esc(s.name) + '</button>';
    }).join('') || '<div class="tr-empty">' + esc(tr('noMembers')) + '</div>';
  }
  function grpChipsRefresh() { var el = $('trGrpChips'); if (el) el.innerHTML = grpChipsInner(); }
  function grpEditBody() {
    var e = T.grpEdit; if (!e) return '';
    var canReq = isAdmin() || isGeneral();
    var h = '<label class="tr-field"><span>' + esc(tr('title')) + '</span><input class="tr-in" data-cf="grpName" value="' + esc(e.name) + '"></label>' +
      '<label class="tr-field"><span>' + esc(tr('groupDesc')) + '</span><input class="tr-in" data-cf="grpDesc" value="' + esc(e.desc) + '"></label>' +
      (canReq ? '<label class="tr-chk"><input type="checkbox" data-cf="grpReq"' + (e.req ? ' checked' : '') + '>' + esc(tr('groupRequestable')) + '</label>' : '') +
      '<label class="tr-field"><span>' + esc(tr('groupMembers')) + '</span>' +
      '<div class="tr-selchips">' + e.members.map(function (mm) {
        return '<span class="tr-selchip">' + esc(staffName(mm)) + '<button type="button" data-tr="grpMember" data-a="' + esc(mm) + '">✕</button></span>';
      }).join('') + '</div>' +
      '<input class="tr-in" data-cf="grpQ" value="' + esc(e.q) + '" placeholder="' + esc(tr('searchMembers')) + '">' +
      '<div class="tr-pchips" id="trGrpChips">' + grpChipsInner() + '</div></label>';
    if (e.id) h += '<div class="tr-rowbtns"><button class="tr-btn sm dng" data-tr="grpArch" data-a="' + esc(e.id) + '">' + esc(tr('archive')) + '</button></div>';
    return h;
  }
  TR_ACT.grpOpen = function () { openGroups(); };
  TR_ACT.grpNew = function () { openGrpEdit(''); };
  TR_ACT.grpEditOpen = function (a) { openGrpEdit(a); };
  TR_ACT.grpMember = function (a) {
    var e = T.grpEdit; if (!e) return;
    var i = e.members.map(function (x) { return String(x).toLowerCase(); }).indexOf(String(a).toLowerCase());
    if (i >= 0) e.members.splice(i, 1); else e.members.push(a);
    sheetBody(grpEditBody());
  };
  TR_ACT.grpSave = function () {
    var e = T.grpEdit, m = me(); if (!e || !m || !isManager()) return;
    if (!String(e.name || '').trim()) { toast(tr('groupNeedsName'), 'er'); return; }
    pushOp('group.save', { group: { id: e.id || uid('gr'), name: e.name.trim().slice(0, 80), description: e.desc || '', members: e.members.slice(), requestable: (isAdmin() || isGeneral()) ? !!e.req : undefined } });
    toast(tr('groupsSaved'), 'ok');
    closeSheet();
  };
  TR_ACT.grpArch = function (a) {
    if (!confirmBox(tr('groupArchAsk'))) return;
    pushOp('group.archive', { id: a });
    toast(tr('groupArchived'), 'ok');
    closeSheet();
  };

  /* --------------------------------------------------------------- library */
  function loadLibrary(lower) {
    if (!isManager()) return;
    T.libLower = lower === true;
    T.libLoading = true; T.libErr = '';
    renderBody();
    postAction('trellolibrary', { lower: T.libLower }).then(function (r) {
      T.library = { routines: r.routines || [], cards: r.cards || [], loaded: true, lower: !!r.lower, isGeneral: !!r.isGeneral };
      T.libLoading = false;
      renderBody();
    }).catch(function (e) {
      T.libLoading = false; T.libErr = String((e && e.message) || e || '');
      renderBody();
    });
  }
  function libItemHtml(it, isRoutine) {
    var owner = idx().staffByLower[String(it.createdBy || '').toLowerCase()] || {};
    var chips = [];
    if (isRoutine) chips.push('<span class="tr-chip rou">' + esc(scheduleLabel(it.schedule)) + '</span>');
    else if (it.due) chips.push('<span class="tr-chip due">' + esc(whenDate(it.due, it.dueTime)) + '</span>');
    if (it.sourceSubject) chips.push('<span class="tr-chip tr-ori">' + esc(subjectName(it.sourceSubject)) + '</span>');
    if (it.ownerRole) chips.push('<span class="tr-chip tr-by">' + (it.ownerRole === 'gsup' ? '🌟' : it.ownerRole === 'ssup' ? '📘' : it.ownerRole === 'admin' ? '👑' : '👤') + ' ' + esc(it.createdByName || staffName(it.createdBy)) + '</span>');
    (it.labels || []).forEach(function (l) { chips.push('<span class="tr-chip tr-tag tr-tag-' + tagColorIdx(l) + '">' + esc(l) + '</span>'); });
    var ids = it.assignees || [];
    chips.push('<span class="tr-chip">' + esc(tr('assignedTo', { n: ids.length ? (ids.slice(0, 2).map(staffName).join(isAr() ? '، ' : ', ') + (ids.length > 2 ? ' +' + (ids.length - 2) : '')) : tr('noTarget') }) ) + '</span>');
    return '<div class="tr-rcard">' +
      '<h4>' + esc(it.title) + '</h4>' +
      (it.details ? '<div class="desc">' + esc(it.details) + '</div>' : '') +
      '<div class="row">' + chips.join('') + '</div>' +
      '<div class="tr-meta" style="margin-top:6px">' + esc(targetLabel(it.targets)) + '</div>' +
      '<div class="row" style="margin-top:8px">' +
      '<button class="tr-btn sm pri" data-tr="libCopy" data-a="' + (isRoutine ? 'r:' : 'c:') + esc(it.id) + '">' + esc(tr('copyForMyTeachers')) + '</button>' +
      '<span class="tr-chip">' + esc(tr('readOnly')) + '</span></div></div>';
  }
  function libResHtml() {
    var lib = T.library;
    var q = String(T.libQ || '');
    var routines = (lib.routines || []).filter(function (r) {
      if (T.libType === 'card') return false;
      if (T.libOwner && String(r.createdBy).toLowerCase() !== T.libOwner) return false;
      if (q && !hayHas(routineHay(r), q)) return false;
      return matchTags(r.labels, T.libTags, T.libTagMode);
    });
    var cards = (lib.cards || []).filter(function (c) {
      if (T.libType === 'routine') return false;
      if (T.libOwner && String(c.createdBy).toLowerCase() !== T.libOwner) return false;
      if (q && !hayHas(cardHay(c), q)) return false;
      return matchTags(c.labels, T.libTags, T.libTagMode);
    });
    var h = (((T.libTags || []).length || T.libQ) ? '<div class="tr-rowbtns"><button class="tr-btn sm dng" data-tr="tagClear" data-c="lib">' + esc(tr('clearFilters')) + '</button></div>' : '');
    if (T.libType !== 'card') {
      h += '<div class="tr-sec">' + esc(tr('typeRoutine')) + '<span class="cnt">' + routines.length + '</span></div>' +
        (routines.length ? routines.map(function (r) { return libItemHtml(r, true); }).join('') : '<div class="tr-empty">' + esc(tr('libraryEmpty')) + '</div>');
    }
    if (T.libType !== 'routine') {
      h += '<div class="tr-sec">' + esc(tr('typeCard')) + '<span class="cnt">' + cards.length + '</span></div>' +
        (cards.length ? cards.map(function (c) { return libItemHtml(c, false); }).join('') : '<div class="tr-empty">' + esc(tr('libraryEmpty')) + '</div>');
    }
    return h;
  }
  function libResRefresh() { var el = $('trRes'); if (el) el.innerHTML = libResHtml(); }
  function renderLibrary(host) {
    var lib = T.library;
    var h = '<div class="tr-h2">' + esc(tr('library')) + '<span class="sp"></span>' +
      (isGeneral() && lib && lib.loaded && !lib.lower ? '<button class="tr-btn sm" data-tr="libLowerOn">' + esc(tr('lower')) + '</button>' : '') +
      '<button class="tr-btn sm" data-tr="libRefresh">⟳</button></div>' +
      '<div class="tr-sub">' + esc(tr('libraryIntro')) + '</div>';
    if (lib && lib.lower) h += '<div class="tr-rowbtns"><button class="tr-btn sm pri" data-tr="libLowerOff">' + esc(tr('lower')) + ' ✕</button></div>';
    if (!isManager()) { host.innerHTML = '<div class="tr-wrap">' + h + '<div class="tr-empty">' + esc(tr('noAccess')) + '</div></div>'; return; }
    if (T.libLoading) { host.innerHTML = '<div class="tr-wrap">' + h + '<div class="tr-load"><div class="tr-spin"></div>' + esc(tr('loading')) + '</div></div>'; return; }
    if (T.libErr) { host.innerHTML = '<div class="tr-wrap">' + h + '<div class="tr-empty">' + esc(T.libErr) + '</div></div>'; return; }
    if (!lib || !lib.loaded) { loadLibrary(T.libLower); return; }
    var owners = {};
    (lib.routines || []).concat(lib.cards || []).forEach(function (x) { if (x.createdBy) owners[String(x.createdBy).toLowerCase()] = x.createdByName || staffName(x.createdBy); });
    h += '<div class="tr-fbar"><input class="tr-in" data-q="libQ" value="' + esc(T.libQ || '') + '" placeholder="' + esc(tr('searchLibrary')) + '">' +
      '<button class="tr-btn' + ((T.libTags || []).length ? ' pri' : '') + '" data-tr="tagsOpen" data-a="lib">#' + ((T.libTags || []).length || '') + '</button></div>' +
      '<div class="tr-rowbtns">' +
      [['all', 'typeAll'], ['routine', 'typeRoutine'], ['card', 'typeCard']].map(function (o) {
        return '<button class="tr-btn sm' + (T.libType === o[0] ? ' pri' : '') + '" data-tr="libType" data-a="' + o[0] + '">' + esc(tr(o[1])) + '</button>';
      }).join('') +
      '<select class="tr-in" data-sel="libOwner" style="max-width:200px">' +
      '<option value="">' + esc(tr('allStaff')) + '</option>' +
      Object.keys(owners).map(function (k) { return '<option value="' + esc(k) + '"' + (T.libOwner === k ? ' selected' : '') + '>' + esc(owners[k]) + '</option>'; }).join('') +
      '</select></div>';
    host.innerHTML = '<div class="tr-wrap">' + h + '<div id="trRes">' + libResHtml() + '</div></div>';
  }
  TR_ACT.libType = function (a) { T.libType = a; renderBody(); };
  TR_ACT.libRefresh = function () { loadLibrary(T.libLower); };
  TR_ACT.libLowerOn = function () { loadLibrary(true); };
  TR_ACT.libLowerOff = function () { loadLibrary(false); };
  TR_SEL.libOwner = function (v) { T.libOwner = v; renderBody(); };
  TR_ACT.libCopy = function (a) {
    var isR = a.charAt(0) === 'r:';
    var id = a.slice(2);
    if (isR) {
      var src = (T.library && T.library.routines || []).filter(function (x) { return x.id === id; })[0];
      if (src) composeRoutine({ copy: src });
    } else {
      var src2 = (T.library && T.library.cards || []).filter(function (x) { return x.id === id; })[0];
      if (src2) composeCard({ prefill: src2, kind: 'task' });
    }
  };

  /* --------------------------------------------------------------- archive */
  function openArchive() {
    T.compose = null; T.grpEdit = null; T.rolesDraft = null;
    T.archive = null;
    var m = me();
    var staffOpts = isManager() ? (D().staff || []).map(function (s) { return '<option value="' + esc(s.id) + '">' + esc(s.name) + '</option>'; }).join('') : '';
    var h = '<div class="tr-fbar"><input class="tr-in" data-cf="afQ" value="' + esc(T.archiveQ || '') + '" placeholder="' + esc(tr('archiveSearch')) + '"></div>' +
      '<div class="tr-grid2">' +
      '<label class="tr-field"><span>' + esc(tr('archiveFrom')) + '</span><input type="date" class="tr-in" data-cf="afFrom" value="' + esc(T.archiveFrom || '') + '"></label>' +
      '<label class="tr-field"><span>' + esc(tr('archiveTo')) + '</span><input type="date" class="tr-in" data-cf="afTo" value="' + esc(T.archiveTo || '') + '"></label></div>' +
      (isManager() ? '<label class="tr-field"><span>' + esc(tr('archiveAssignee')) + '</span><select class="tr-in" data-cf="afAssignee"><option value="">' + esc(tr('anyAssignee')) + '</option>' + staffOpts + '</select></label>' : '') +
      (isGeneral() ? '<label class="tr-chk"><input type="checkbox" data-trx="afLower"' + (T.archiveLower ? ' checked' : '') + '>' + esc(tr('lower')) + '</label>' : '') +
      '<div class="tr-rowbtns"><button class="tr-btn pri" data-tr="archApply">' + esc(tr('archiveApply')) + '</button></div>' +
      '<div id="trArchList"><div class="tr-empty">' + esc(tr('loading')) + '</div></div>';
    openSheet(h, { title: tr('archiveTitle') });
    fetchArchive();
  }
  function fetchArchive() {
    if (!$('trArchList')) return;
    postAction('trelloarchive', {
      q: T.archiveQ || '', tag: (T.archiveTags || [])[0] || '', assignee: T.archiveAssignee || '',
      dateFrom: T.archiveFrom || '', dateTo: T.archiveTo || '', lower: T.archiveLower === true
    }).then(function (r) {
      T.archive = r;
      renderArchList();
    }).catch(function (e) {
      var el = $('trArchList'); if (el) el.innerHTML = '<div class="tr-empty">' + esc(String((e && e.message) || e || '')) + '</div>';
    });
  }
  function renderArchList() {
    var el = $('trArchList'); if (!el) return;
    var r = T.archive;
    if (!r) { el.innerHTML = '<div class="tr-empty">' + esc(tr('loading')) + '</div>'; return; }
    var items = r.items || [];
    if (!items.length) { el.innerHTML = '<div class="tr-empty">' + esc(tr('archiveEmpty')) + '</div>'; return; }
    el.innerHTML = items.map(function (c) {
      var chips = [];
      if (c.archivedAt) chips.push('<span class="tr-chip">' + esc(tr('archivedAtLbl')) + ' ' + esc(whenIso(c.archivedAt)) + '</span>');
      if (c.due) chips.push('<span class="tr-chip due">' + esc(whenDate(c.due, c.dueTime)) + '</span>');
      if (c.sourceSubject) chips.push('<span class="tr-chip tr-ori">' + esc(subjectName(c.sourceSubject)) + '</span>');
      (c.labels || []).forEach(function (l) { chips.push('<span class="tr-chip tr-tag tr-tag-' + tagColorIdx(l) + '">' + esc(l) + '</span>'); });
      chips.push('<span class="tr-chip dn">✓ ' + (c.doneCount || 0) + '/' + (c.totalCount || 0) + '</span>');
      chips.push('<span class="tr-chip tr-by">' + esc(c.createdByName || staffName(c.createdBy)) + '</span>');
      return '<div class="tr-mrow">' +
        '<div class="tr-mmain"><div class="tr-mtitle">' + esc(c.title) + '</div>' +
        '<div class="tr-chips">' + chips.join('') + '</div></div>' +
        '<div class="tr-colbtns"><button class="tr-btn sm ok" data-tr="archRestore" data-a="' + esc(c.id) + '" data-b="0">' + esc(tr('restore')) + '</button>' +
        '<button class="tr-btn sm pri" data-tr="archRestore" data-a="' + esc(c.id) + '" data-b="1">' + esc(tr('restoreReopen')) + '</button></div></div>';
    }).join('');
  }
  TR_ACT.archOpen = function () { openArchive(); };
  TR_ACT.archApply = function () { fetchArchive(); };
  TR_ACT.archRestore = function (a, b) {
    pushOp('card.restore', { id: a, reopen: b === '1' });
    toast(tr('restored'), 'ok');
    fetchArchive();
  };
  document.addEventListener('change', function (e) {
    var cb = e.target.closest('[data-trx="afLower"]');
    if (cb) { T.archiveLower = cb.checked; fetchArchive(); }
  });

  /* -------------------------------------------------------------- settings */
  function openSettings() {
    T.compose = null;
    var m = me(); if (!m) return;
    var p = prefs();
    function tg(key, lbl, hint) {
      return '<label class="tr-set"><span class="tx"><b>' + esc(lbl) + '</b>' + (hint ? '<small>' + esc(hint) + '</small>' : '') + '</span>' +
        '<span class="tr-sw"><input type="checkbox" data-trx="pref" data-a="' + key + '"' + (p[key] ? ' checked' : '') + '><i></i></span></label>';
    }
    var canSet = isAdmin() || isGeneral();
    var aa = String(autoArchiveDays());
    var fmt = dateFmtMode();
    var h =
      tg('push', tr('prefPush'), '') +
      tg('tasks', tr('prefTasks'), '') +
      tg('comments', tr('prefComments'), '') +
      tg('requestUpdates', tr('prefRequestUpdates'), '') +
      tg('digest', tr('prefDigest'), tr('prefDigestHint'));
    if (canSet) {
      h += '<div class="tr-sep"></div>' +
        '<label class="tr-field"><span>' + esc(tr('autoArchive')) + '</span><select class="tr-in" data-sel="setAA">' +
        [['0', 'aa0'], ['1', 'aa1'], ['3', 'aa3'], ['7', 'aa7'], ['-1', 'aaNever']].map(function (o) {
          return '<option value="' + o[0] + '"' + (aa === o[0] ? ' selected' : '') + '>' + esc(tr(o[1])) + '</option>';
        }).join('') + '</select><div class="tr-meta">' + esc(tr('autoArchiveHint')) + '</div></label>' +
        '<label class="tr-field"><span>' + esc(tr('dateFmt')) + '</span><select class="tr-in" data-sel="setFmt">' +
        [['nice', 'fmtNice'], ['numeric', 'fmtNumeric'], ['iso', 'fmtIso']].map(function (o) {
          return '<option value="' + o[0] + '"' + (fmt === o[0] ? ' selected' : '') + '>' + esc(tr(o[1])) + '</option>';
        }).join('') + '</select><div class="tr-meta">' + esc(tr('dateFmtHint')) + '</div></label>';
    }
    h += '<div class="tr-sep"></div><div class="tr-rowbtns"><button class="tr-btn sm" data-tr="guideFromSettings">🖼 ' + esc(tr('guideLbl')) + '</button></div>' +
      '<div class="tr-meta">' + esc(tr('changeCode')) + ' — ' + esc(tr('settings')) + ' (⚙) · ' + esc(tr('syncedAt')) + ': ' + (T.lastSync ? esc(whenIso(new Date(T.lastSync).toISOString())) : '—') + '</div>';
    if (T.err && /upgraded|Unknown action/i.test(T.err)) h += '<div class="tr-prev bad">' + esc(tr('serverOld')) + '</div>';
    openSheet(h, { title: tr('settingsTitle') });
  }
  document.addEventListener('change', function (e) {
    var cb = e.target.closest('[data-trx="pref"]');
    if (cb) {
      var key = cb.getAttribute('data-a');
      var np = prefs(); np[key] = cb.checked;
      S().prefs = np;
      pushOp('prefs.save', { prefs: np });
      toast(tr('prefsSaved'), 'ok');
    }
  });
  TR_SEL.setAA = function (v) {
    S().settings = S().settings || {}; S().settings.autoArchiveDays = v;
    pushOp('settings.save', { autoArchiveDays: v });
    toast(tr('aaSaved'), 'ok');
  };
  TR_SEL.setFmt = function (v) {
    S().settings = S().settings || {}; S().settings.dateFormat = v;
    pushOp('settings.save', { dateFormat: v });
    toast(tr('aaSaved'), 'ok');
    renderAll();
    if (T.openSheet) openSettings();
  };

  /* ---------------------------------------------------------------- guide */
  function openGuide() {
    T.compose = null;
    var steps = ['g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7', 'g8', 'g9', 'g10'];
    var wrap = '<div class="tk-sh" style="background:var(--b3,#f3f4f6);border-radius:12px;padding:9px 12px;font-weight:900;font-size:.86rem;margin-bottom:8px">🖼 ' + esc(tr('guideIntro')) + '</div>';
    steps.forEach(function (k, i) {
      wrap += '<details class="tr-gstep"><summary><span class="tr-gnum">' + (i + 1) + '</span>' + esc(tr(k)) + '<span style="color:var(--bl,#316bff)">▾</span></summary>' +
        '<img alt="' + esc(tr(k)) + '" loading="lazy" data-src="/guide/tasks/' + (i + 1) + '.jpg"></details>';
    });
    openSheet(wrap, { title: tr('guideLbl') });
    /* lazy-load an image the first time its step is opened */
    var body = $('trShBody');
    if (body) body.querySelectorAll('.tr-gstep').forEach(function (d) {
      d.addEventListener('toggle', function () {
        var img = d.querySelector('img');
        if (d.open && img && !img.getAttribute('src')) img.setAttribute('src', img.getAttribute('data-src') || '');
      });
    });
  }
  TR_ACT.guide = function () { openGuide(); };
  TR_ACT.guideFromSettings = function () { openGuide(); };

  /* ────────────────────────────────────────────── v5.2 role preview (admin) */
  function vaRows() {
    var q = String(T._vaQ || ''), role = T._vaRole || 'all';
    return (D().staff || []).filter(function (s) {
      if (role !== 'all' && s.role !== role) return false;
      return !q || hayHas(s.name, q) || hayHas(s.id, q);
    }).slice(0, 200);
  }
  function vaRowsHtml() {
    var rows = vaRows();
    var meId = realMe() ? String(realMe().id).toLowerCase() : '';
    if (!rows.length) return '<div class="tr-empty">' + esc(tr('noResults')) + '</div>';
    return rows.map(function (s) {
      return '<div class="tr-mrow' + (String(s.id).toLowerCase() === meId ? ' done' : '') + '" data-tr="viewAsPick" data-a="' + esc(s.id) + '">' +
        '<div class="tr-mmain"><div class="tr-mtitle">' + esc(s.name) + '</div>' +
        '<div class="tr-chips">' + roleBadge(s) + '<span class="tr-chip">' + esc(s.id) + '</span></div></div>' +
        (String(s.id).toLowerCase() === meId ? '<span class="tr-chip dn">✓</span>' : '<span class="tr-chip">👁</span>') + '</div>';
    }).join('');
  }
  function vaRowsRefresh() { var el = $('trVaRows'); if (el) el.innerHTML = vaRowsHtml(); }
  function openViewAs() {
    var real = realMe(); if (!real || real.role !== 'admin') return;
    T.compose = null; T.grpEdit = null; T.rolesDraft = null;
    T._vaQ = ''; T._vaRole = 'all';
    var h = '<div class="tr-sub">' + esc(tr('viewAsHint')) + '</div>' +
      '<div class="tr-rowbtns">' + [['all', 'viewAsFilterAll'], ['teacher', 'teacher'], ['ssup', 'ssup'], ['gsup', 'gsup']].map(function (o) {
        return '<button class="tr-btn sm' + ((T._vaRole || 'all') === o[0] ? ' pri' : '') + '" data-tr="vaRole" data-a="' + o[0] + '">' + esc(tr(o[1])) + '</button>';
      }).join('') + '</div>' +
      '<input class="tr-in" data-cf="vaQ" value="" placeholder="' + esc(tr('viewAsSearch')) + '">' +
      '<div class="tr-pchips" id="trVaRows">' + vaRowsHtml() + '</div>';
    openSheet(h, { title: '🎭 ' + tr('viewAs') });
  }
  TR_ACT.viewAsOpen = function () { openViewAs(); };
  TR_ACT.vaRole = function (a, b, el) {
    T._vaRole = a;
    var btns = document.querySelectorAll('.tr-sh-bd [data-tr="vaRole"]');
    Array.prototype.forEach.call(btns, function (x) { x.classList.toggle('pri', x.getAttribute('data-a') === a); });
    vaRowsRefresh();
  };
  TR_ACT.viewAsPick = function (a) {
    var real = realMe(); if (!real || real.role !== 'admin') return;
    var st = idx().staffByLower[String(a).toLowerCase()];
    if (!st) return;
    T.viewAs = st.id; T._teamOpen = null; T.tab = 'my';
    closeSheet();
    renderAll(); scrollTop();
    toast(tr('viewAsOn', { n: st.name }), 'ok');
  };
  TR_ACT.viewAsExit = function () {
    T.viewAs = null; T._teamOpen = null;
    renderAll();
    toast(tr('viewAsExit'), 'ok');
  };

})();



