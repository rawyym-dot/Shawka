// ملعب الشوكا — الواجهة
import * as L from './logic.js';
import * as DB from './db.js';

const VERSION = '1.8.0';
const root = document.getElementById('app');
const sheetRoot = document.getElementById('sheet-root');
const toastRoot = document.getElementById('toast-root');

// ===== تخزين محلي آمن (عشان ميوقعش الحفظ لو المساحة خلصت) =====
const ls = {
  get(k, d) { try { const v = localStorage.getItem('shouka.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('shouka.' + k, JSON.stringify(v)); } catch (e) { /* تجاهل */ } },
};

const S = {
  phase: 'loading', me: null, settings: L.withDefaults(null),
  bookings: [], customers: [], payments: [], expenses: [], users: [], activity: [],
  view: 'home', date: null, nb: null, sheet: null,
  custQ: '', custFilter: 'all', expMonth: null, rep: 'month',
  online: navigator.onLine, alerts: [], setupDone: true, unsub: null,
  live: { bookings: [], payments: [], expenses: [] },
  arch: { state: 'none', bookings: [], payments: [], expenses: [] },
};

// ===== المتابعة اللحظية لآخر 6 شهور بس، والأقدم أرشيف بيتحمّل عند الطلب =====
// كده التطبيق يفضل سريع وقراءات Firebase قليلة مهما السنين عدّت
const LIVE_MONTHS = 6;
function liveWindow() {
  const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - LIVE_MONTHS);
  const b = L.ymd(d);
  d.setMonth(d.getMonth() - 2); // الدفعات: شهرين زيادة عشان العربون اللي بيتدفع قبل ميعاد الحجز
  return { bookings: b, payments: L.ymd(d), expenses: b };
}
S.win = liveWindow();
function mergeData() {
  const join = (a, b) => { const m = new Map(); a.forEach(x => m.set(x.id, x)); b.forEach(x => m.set(x.id, x)); return [...m.values()]; };
  S.bookings = join(S.arch.bookings, S.live.bookings);
  S.payments = join(S.arch.payments, S.live.payments);
  S.expenses = join(S.arch.expenses, S.live.expenses);
}
let archPromise = null;
function ensureArchive() {
  if (S.arch.state === 'done') return Promise.resolve();
  if (archPromise) return archPromise;
  S.arch.state = 'loading';
  archPromise = DB.loadArchive(S.win).then(a => {
    Object.assign(S.arch, a, { state: 'done' }); mergeData(); S.alerts = computeAlerts(); render(); if (S.sheet) renderSheet();
  }).catch(e => {
    S.arch.state = 'error'; archPromise = null; render(); toast('معرفتش أجيب البيانات القديمة — اتأكد من النت وجرّب تاني', true); throw e;
  });
  return archPromise;
}
const needsArchive = (from) => from < S.win.bookings;
const archNote = (what) => S.arch.state === 'done' ? '' : S.arch.state === 'loading'
  ? `<div class="small muted" style="text-align:center;margin:8px 0">بيحمّل البيانات القديمة...</div>`
  : `<button class="btn ghost sm block" style="margin:8px 0" data-a="loadArchive">${what}</button>`;

// ===== أدوات =====
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => L.money(n, S.settings);
const today = () => L.operatingDate(Date.now(), S.settings);
const calToday = () => L.ymd(new Date());
const role = () => (S.me ? 'admin' : 'viewer');
const canEdit = () => role() === 'admin' || role() === 'staff';
const isAdmin = () => role() === 'admin';
const METHODS = { cash: 'كاش', vodafone: 'فودافون كاش', instapay: 'إنستاباي', other: 'تحويل' };
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || '';
const initial = (n) => String(n || '؟').trim().charAt(0) || '؟';
const custById = (id) => S.customers.find(c => c.id === id);
const custCount = (id) => L.activeBookings(S.bookings).filter(b => b.customerId === id).length;
// المميزين بس هم اللي بيتحفظوا كعملاء؛ باقي الناس اسمهم ورقمهم بيتكتبوا مع كل حجز
const isVipCust = (c) => !!c && c.vipManual !== false;
const vips = () => S.customers.filter(isVipCust);
const vipOf = (id) => !!id && isVipCust(custById(id));
const normPhone = (p) => String(p || '').replace(/\D/g, '');
const keyOf = (b) => b.customerId && custById(b.customerId) ? 'c:' + b.customerId : normPhone(b.phone) ? 'p:' + normPhone(b.phone) : 'n:' + String(b.customerName || '').trim();
// تجميع الحجوزات حسب الشخص (للناس اللي مش في المميزين)
function peopleGroups() {
  const g = {};
  L.activeBookings(S.bookings).forEach(b => {
    const k = keyOf(b); if (k.startsWith('c:') || k === 'n:') return;
    if (!g[k]) g[k] = { key: k, name: b.customerName || '', phone: b.phone || '', list: [] };
    g[k].list.push(b);
    if (b.customerName) g[k].name = b.customerName;
    if (b.phone) g[k].phone = b.phone;
  });
  return Object.values(g).map(x => { let total = 0, paid = 0; x.list.forEach(b => { total += Number(b.total || 0); paid += L.paidFor(b.id, S.payments); }); return { ...x, count: x.list.length, total, paid, remaining: Math.max(0, total - paid) }; });
}
const nameOf = (b) => { const c = custById(b.customerId); return c ? c.name : (b.customerName || 'بدون اسم'); };
const phoneOf = (b) => { const c = custById(b.customerId); return c ? c.phone : (b.phone || ''); };
const waPhone = (p) => { let x = String(p || '').replace(/[^\d+]/g, ''); if (x.startsWith('+')) return x.slice(1); if (x.startsWith('00')) return x.slice(2); if (x.startsWith('0')) return '2' + x; return x; };
const nowAbsFor = (date) => L.nowAbs(Date.now(), date);
const bStartMs = (b) => L.absToDate(b.date, b.start).getTime();
const bEndMs = (b) => L.absToDate(b.date, b.start + b.hours).getTime();
function untilText(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return `بعد ${m} د`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `بعد ${h} س ${r} د` : `بعد ${h} س`;
}
function agoText(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'دلوقتي';
  if (m < 60) return `من ${m} د`;
  const h = Math.round(m / 60);
  if (h < 24) return `من ${h} س`;
  return L.fmtShortDate(L.ymd(new Date(ms)));
}

// ===== رسايل واتساب جاهزة =====
function waText(b, kind) {
  const ps = L.payState(b, S.payments), st = S.settings.stadiumName, nm = nameOf(b);
  const when = `📅 ${L.fmtDate(b.date)}\n🕒 من ${L.fmtHour(b.start)} لـ ${L.fmtHour(b.start + b.hours)}`;
  if (kind === 'due') return `أهلاً ${nm} 👋\nبنفكّرك إن لسه فيه *${money(ps.remaining)}* متبقي من حجزك في ${st}\n${when}\nشكراً ليك 🙏`;
  if (kind === 'confirm') return `✅ تم تأكيد حجزك في ${st}\n${when}\n💵 الإجمالي: ${money(ps.total)}${ps.paid ? `\n✔️ اتدفع: ${money(ps.paid)}` : ''}${ps.remaining ? `\n⏳ الباقي: ${money(ps.remaining)}` : ''}\nمستنيينك ⚽`;
  return `أهلاً ${nm} 👋\nتذكير بحجزك في ${st}\n${when}${ps.remaining > 0 ? `\n💰 المتبقي: ${money(ps.remaining)}` : ''}\nمستنيينك ⚽`;
}
const waLink = (phone, text) => `https://wa.me/${phone ? waPhone(phone) : ''}?text=${encodeURIComponent(text)}`;
const waKind = (b) => (bEndMs(b) <= Date.now() && L.payState(b, S.payments).remaining > 0 ? 'due' : 'remind');

// شكل ثابت للمبلغ وللوقت عشان ميتلخبطوش
const amtTag = (n, extra = '') => `<span class="amt ${extra}">${I.coin()}${Math.round(Number(n) || 0).toLocaleString('en-US')} <small>${esc(S.settings.currency)}</small></span>`;
const timeTag = (start, hours, big) => `<span class="tm ${big ? 'big' : ''}">${I.clock(big ? 18 : 15)}<span>${L.fmtHour(start)}</span><i class="arr">←</i><span>${L.fmtHour(start + hours)}</span></span>`;
const stateBadge = (ps) => ps.state === 'paid' ? '<span class="badge paid">✓ مدفوع</span>' : ps.state === 'partial' ? '<span class="badge partial">عربون</span>' : '<span class="badge unpaid">لم يدفع</span>';

// ===== أيقونات =====
const svg = (p, sz = 22, sw = 1.9) => `<svg aria-hidden="true" width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
const I = {
  cal: (s) => svg('<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>', s),
  users: (s) => svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c1.8.8 3 2.6 3.5 5.2"/>', s),
  wallet: (s) => svg('<rect x="3" y="6" width="18" height="14" rx="3"/><path d="M3 10h18M16 15h2"/><path d="M7 6V4.5h10V6"/>', s),
  chart: (s) => svg('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>', s),
  plus: (s = 26) => svg('<path d="M12 5v14M5 12h14"/>', s, 2.6),
  bell: (s) => svg('<path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10 20a2 2 0 0 0 4 0"/>', s),
  gear: (s) => svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>', s),
  back: (s) => svg('<path d="M9 6l6 6-6 6"/>', s, 2),
  next: (s) => svg('<path d="M15 6l-6 6 6 6"/>', s, 2),
  close: (s) => svg('<path d="M6 6l12 12M18 6L6 18"/>', s, 2),
  clock: (s) => svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', s, 2),
  search: (s = 18) => svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>', s, 2),
  sun: (s = 18) => svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>', s, 2),
  moon: (s = 18) => svg('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>', s, 2),
  check: (s = 20) => svg('<path d="M5 12l5 5 9-10"/>', s, 2.6),
  phone: (s = 20) => svg('<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>', s),
  wa: (s = 20) => svg('<path d="M3.5 20.5l1.3-4.2A8.5 8.5 0 1 1 8 19.4z"/><path d="M9 8.5c0 3.5 3 6.5 6.5 6.5l1-1.6-2-1-1 .8a4.5 4.5 0 0 1-2.2-2.2l.8-1-1-2z"/>', s, 1.7),
  edit: (s = 18) => svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/>', s),
  trash: (s = 18) => svg('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>', s),
  ban: (s = 18) => svg('<circle cx="12" cy="12" r="9"/><path d="M6 6l12 12"/>', s),
  money: (s = 20) => svg('<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 9v6M18 9v6"/>', s),
  star: (s = 18) => svg('<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>', s),
  userPlus: (s = 20) => svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5"/><path d="M19 8v6M16 11h6"/>', s, 2),
  download: (s = 20) => svg('<path d="M12 4v11M7 10l5 5 5-5M4 20h16"/>', s, 2),
  logout: (s = 20) => svg('<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10"/>', s, 2),
  list: (s) => svg('<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1.2"/><circle cx="4.5" cy="12" r="1.2"/><circle cx="4.5" cy="18" r="1.2"/>', s),
  coin: (s = 15) => svg('<circle cx="12" cy="12" r="8.5"/><path d="M9.5 9.5h4a1.8 1.8 0 0 1 0 3.6h-3a1.8 1.8 0 0 0 0 3.6h4M12 7.5v1.8M12 16.7v1.8"/>', s, 2),
  ball: (s = 26) => svg('<circle cx="12" cy="12" r="9"/><path d="M12 7l4 3-1.5 4.5h-5L8 10z"/><path d="M12 3v4M21 10h-5M3 10h5M15 18l-.5-3.5M9 18l.5-3.5"/>', s, 1.8),
};
const pitchLines = `<svg class="lines" aria-hidden="true" viewBox="0 0 390 230" preserveAspectRatio="xMidYMid slice" fill="none" stroke="#fff" stroke-width="2"><rect x="14" y="10" width="362" height="260" rx="4"/><line x1="195" y1="10" x2="195" y2="270"/><circle cx="195" cy="140" r="50"/><rect x="14" y="80" width="56" height="120"/><rect x="320" y="80" width="56" height="120"/></svg>`;

// ===== رسائل =====
let toastTimer;
function toast(msg, err) {
  msg = String(msg).replace(/\s*✓\s*$/, '');
  toastRoot.innerHTML = `<div class="toast ${err ? 'err' : ''}" role="status"><span class="tico">${err ? '!' : I.check(16)}</span>${esc(msg)}</div>`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastRoot.innerHTML = ''; }, 3200);
}
function errMsg(e) {
  const c = (e && e.code) || '';
  if (e instanceof DB.SlotConflict) return `الساعة ${L.fmtHour(e.hour)} اتحجزت من حد تاني دلوقتي، اختار ميعاد تاني`;
  if (c.includes('unavailable') || c.includes('network')) return 'مفيش إنترنت — جرّب تاني لما النت يرجع';
  if (c.includes('permission')) return 'معندكش صلاحية للعملية دي';
  if (c.includes('wrong-password') || c.includes('invalid-credential') || c.includes('user-not-found')) return 'اسم المستخدم أو كلمة السر غلط';
  if (c.includes('email-already-in-use')) return 'اسم المستخدم ده موجود قبل كده';
  if (c.includes('weak-password')) return 'كلمة السر لازم 6 حروف على الأقل';
  if (c.includes('too-many-requests')) return 'محاولات كتير — استنى شوية وجرّب تاني';
  if (c.includes('requires-recent-login')) return 'اخرج وادخل تاني وبعدين غيّر كلمة السر';
  return 'حصلت مشكلة: ' + (e && e.message ? e.message : c);
}

// ===== الرسم =====
function render() {
  const active = document.activeElement;
  const fid = active && active.id && root.contains(active) ? active.id : null;
  const selStart = fid && active.selectionStart != null ? active.selectionStart : null;
  const y = window.scrollY;
  const strips = {};
  root.querySelectorAll('.datestrip').forEach(el => { strips[el.id] = el.scrollLeft; });
  root.innerHTML = viewHTML();
  Object.entries(strips).forEach(([id, x]) => { const el = document.getElementById(id); if (el) el.scrollLeft = x; });
  window.scrollTo(0, y);
  if (fid) {
    const el = document.getElementById(fid);
    if (el) { el.focus({ preventScroll: true }); if (selStart != null && el.setSelectionRange) try { el.setSelectionRange(selStart, selStart); } catch (e) { /* */ } }
  }
}
function renderSheet() {
  document.body.style.overflow = S.sheet ? 'hidden' : '';
  sheetRoot.innerHTML = S.sheet ? `<div class="overlay" data-a="sheetBg"><div class="sheet" role="dialog" aria-modal="true"><div class="sheet-grip"></div>${sheetHTML()}</div></div>` : '';
}
function openSheet(sh) { S.sheet = sh; renderSheet(); const f = sheetRoot.querySelector('[autofocus]'); if (f) f.focus(); }
function closeSheet() { S.sheet = null; renderSheet(); }
function refresh() { render(); if (S.sheet && S.sheet.live) renderSheet(); }

function viewHTML() {
  const off = !S.online ? '<div class="offline">مفيش إنترنت — التعديلات هتتحفظ لما النت يرجع (تأكيد الحجوزات محتاج نت)</div>' : '';
  if (S.phase === 'loading') return `<div class="loader"><div class="spin"></div>ملعب الشوكا</div>`;
  if (S.phase === 'noconfig') return noConfigView();
  if (S.phase === 'login') return off + loginView();
  if (S.phase === 'blocked') return blockedView();
  if (S.nb) return off + (S.nb.step === 1 ? nbStep1() : nbStep2());
  const v = { home: homeView, cash: cashView, bookings: bookingsView, customers: customersView, expenses: expensesView, reports: reportsView, settings: settingsView, alerts: alertsView }[S.view] || homeView;
  return off + v() + navHTML();
}

function navHTML() {
  const it = (v, label, icon) => `<button class="nav-item" data-a="go" data-v="${v}" ${S.view === v ? 'aria-current="page"' : ''}>${icon}${label}</button>`;
  return `<nav class="nav" aria-label="القائمة">
    ${it('home', 'الرئيسية', I.cal())}${it('bookings', 'الحجوزات', I.list())}
    <div class="fab-wrap">${canEdit() ? `<button class="fab" data-a="newBooking" aria-label="حجز جديد">${I.plus()}</button>` : ''}</div>
    ${it('customers', 'العملاء', I.users())}${it('expenses', 'المصاريف', I.wallet())}
  </nav>`;
}

function compactHero(title, sub, leftBtn = '', backAction = '') {
  return `<header class="hero"><div class="hero-row">
    ${backAction ? `<button class="icon-btn" data-a="${backAction}" aria-label="رجوع">${I.back()}</button>` : ''}
    <div style="flex:1;min-width:0"><div class="hero-title">${title}</div>${sub ? `<div class="hero-sub">${sub}</div>` : ''}</div>${leftBtn}
  </div></header>`;
}

// ===== شاشات الدخول =====
function noConfigView() {
  return `<div class="login"><header class="hero">${pitchLines}<div class="logo">ش</div><div class="hero-title">ملعب الشوكا</div></header>
  <div class="login-card"><h3 style="margin-top:0">محتاج بيانات Firebase</h3><p class="muted small">افتح ملف <b>js/firebase-config.js</b> وحط فيه بيانات مشروع Firebase، وبعدين ارفع التحديث. الخطوات في ملف README.</p></div></div>`;
}
function blockedView() {
  return `<div class="login"><header class="hero">${pitchLines}<div class="logo">ش</div><div class="hero-title">ملعب الشوكا</div></header>
  <div class="login-card"><h3 style="margin-top:0">الحساب ده مش مفعّل</h3><p class="muted small">كلّم مدير التطبيق عشان يفعّل حسابك.</p><button class="btn ghost block" data-a="logout">خروج</button></div></div>`;
}
function loginView() {
  const setup = !S.setupDone;
  return `<div class="login"><header class="hero">${pitchLines}<div class="logo">ش</div><div class="hero-title">ملعب الشوكا</div><div class="hero-sub">${setup ? 'أول تشغيل — اختار اسم المستخدم بتاع التطبيق' : 'إدارة الحجوزات والحسابات'}</div></header>
  <form class="login-card" data-form="enter">
    <div class="field"><label for="lgName">اسمك (عشان يبان مين سجّل إيه)</label><input class="input" id="lgName" autocomplete="name" placeholder="مثلاً: محمد" value="${esc(ls.get('deviceName', ''))}"></div>
    <div class="field"><label for="lgUser">اسم المستخدم</label><input class="input" id="lgUser" autocapitalize="none" autocomplete="username" required placeholder="مثلاً: shouka"></div>
    ${setup ? '<div class="small muted" style="margin-bottom:10px">الاسم ده هو اللي هتدخلوا بيه كلكم بعد كده.</div>' : ''}
    <button class="btn primary block" type="submit" id="lgBtn">دخول</button>
  </form></div>`;
}

// ===== الرئيسية =====
function homeView() {
  const s = S.settings, td = today(), date = S.date || td;
  const unread = S.alerts.filter(a => !isRead(a.id)).length;
  const d = L.parseYmd(date);
  const rel = date === td ? 'النهارده' : date === L.addDays(td, 1) ? 'بكرة' : date === L.addDays(td, -1) ? 'امبارح' : '';
  const st = L.dayStats(date, S.bookings, s);
  let remaining = 0;
  L.activeBookings(S.bookings).filter(b => b.date === date).forEach(b => { remaining += L.payState(b, S.payments).remaining; });
  const month = S.homeMode === 'month';

  return `<div class="screen">
  <header class="whead">
    <div class="whead-row">
      <div class="wlogo" aria-hidden="true"><span>ش</span></div>
      <div style="flex:1;min-width:0"><div class="wtitle">${esc(s.stadiumName)}</div><div class="wsub">${L.dayName(date)} ${d.getDate()} ${L.monthName(d.getMonth())}${rel ? ' · ' + rel : ''}</div></div>
      <button class="sq-btn" data-a="go" data-v="reports" aria-label="التقارير">${I.chart(20)}</button>
      <button class="sq-btn ${unread ? 'ring' : ''}" data-a="go" data-v="alerts" aria-label="التنبيهات">${I.bell(20)}${unread ? `<span class="dot">${unread > 9 ? '9+' : unread}</span>` : ''}</button>
      <button class="sq-btn" data-a="go" data-v="settings" aria-label="الإعدادات">${I.gear(20)}</button>
    </div>
    ${weekStrip(date, month)}
    ${month ? '' : `<div class="wstats"><div><small>حجوزات</small><b>${st.count}</b></div><div><small>محجوز</small><b>${st.booked ? L.hoursLabel(st.booked) : '0'}</b></div><div class="gold"><small>المتبقي</small><b>${Math.round(remaining).toLocaleString('en-US')}</b></div></div>`}
  </header>
  ${liveCard()}
  ${month ? monthView(date) : `<section class="section">${date !== td ? `<button class="link-btn" style="display:block;margin:-6px auto 6px" data-a="setDate" data-d="${td}">رجوع للنهارده</button>` : ''}${railHTML(date)}</section>`}
  </div>`;
}

// شريط الأسبوع (نقطة ذهبي = فيه حجوزات) + زرار الشهر
function weekStrip(sel, month) {
  const td = today();
  const diff = Math.round((L.parseYmd(sel) - L.parseYmd(td)) / 86400000);
  let from = -3; const count = 17;
  if (diff < from || diff >= from + count) from = diff - 3;
  let html = `<div class="datestrip wstrip" id="strip-setDate">`;
  for (let i = from; i < from + count; i++) {
    const dd = L.addDays(td, i);
    const n = L.activeBookings(S.bookings).filter(b => b.date === dd).length;
    const label = i === 0 ? 'النهارده' : i === 1 ? 'بكرة' : L.dayName(dd).replace('ال', '');
    html += `<button class="wday ${n ? 'has' : ''} ${dd < td ? 'old' : ''}" data-a="setDate" data-d="${dd}" aria-pressed="${!month && dd === sel}"><span>${label}</span><b>${L.parseYmd(dd).getDate()}</b>${n ? '<i></i>' : ''}</button>`;
  }
  return html + `<button class="wday mon" data-a="homeMode" data-m="${month ? 'day' : 'month'}" aria-pressed="${month}">${I.cal(18)}<span>${month ? 'يوم' : 'الشهر'}</span></button></div>`;
}

// كارت الحجز الشغال دلوقتي وباقيله قد إيه (أو الحجز الجاي)
function liveCard() {
  const s = S.settings, td = today(), nowA = nowAbsFor(td), now = Date.now();
  const list = L.activeBookings(S.bookings).filter(b => b.date === td && b.start + b.hours > nowA).sort((a, b) => a.start - b.start);
  if (!list.length) {
    const f = L.findNextFree(td, nowA, s.defaultHours, S.bookings, s);
    if (!f) return '';
    return `<div class="section" style="padding-top:12px"><button class="nextc" ${canEdit() ? `data-a="newAt" data-date="${f.date}" data-start="${f.start}" data-hours="${f.hours}"` : 'disabled'}>
      <span class="nextc-ic">${I.ball(22)}</span><div style="flex:1;min-width:0"><small>مفيش حجوزات تانية النهارده</small><b>أقرب ${L.freeLabel(f.hours)}: ${f.date === td ? '' : L.fmtShortDate(f.date) + ' '}${L.fmtRange(f.start, f.hours)}</b></div>${canEdit() ? '<span class="free-add">احجز</span>' : ''}</button></div>`;
  }
  const b = list[0], live = b.start <= nowA;
  if (live) {
    const left = Math.max(0, Math.round((bEndMs(b) - now) / 60000));
    const pct = Math.min(100, Math.max(0, Math.round((now - bStartMs(b)) / (bEndMs(b) - bStartMs(b)) * 100)));
    const big = left < 60 ? `${left}` : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    const ps = L.payState(b, S.payments);
    return `<div class="section" style="padding-top:12px"><button class="livec" data-a="openBooking" data-id="${b.id}">
      <div class="livec-row"><span class="livedot"></span>
        <div style="flex:1;min-width:0"><small>شغّال دلوقتي</small><b>${esc(nameOf(b))}${vipOf(b.customerId) ? ' <span class="star">★</span>' : ''}</b>${timeTag(b.start, b.hours)}</div>
        <div class="livec-left"><b>${big}</b><small>${left < 60 ? 'دقيقة فاضلة' : 'ساعة فاضلة'}</small></div></div>
      <div class="livec-bar"><i style="width:${pct}%"></i></div>
      ${ps.remaining > 0 ? `<div class="livec-due">لسه عليه ${money(ps.remaining)}</div>` : ''}
    </button></div>`;
  }
  return `<div class="section" style="padding-top:12px"><button class="nextc" data-a="openBooking" data-id="${b.id}">
    <span class="nextc-ic">${I.clock(22)}</span><div style="flex:1;min-width:0"><small>الحجز الجاي</small><b>${esc(nameOf(b))}</b>${timeTag(b.start, b.hours)}</div>
    <span class="pill-gold">${untilText(bStartMs(b) - now)}</span></button></div>`;
}

// اليوم كعمود ساعات: كل حجز طوله على قد مدته، والفاضي الطويل بيتصغّر، واللي فات من النهارده بيتشال
const RAIL_H = 64;
function railHTML(date) {
  const s = S.settings, td = today();
  const nowA = date === td ? nowAbsFor(td) : (date < td ? 1e9 : -1e9);
  const segs = [];
  L.dayTimeline(date, S.bookings, s).forEach(it => {
    if (it.type === 'booking') { segs.push(it); return; }
    let st = it.start, hrs = it.hours;
    if (nowA > st) { const c = Math.ceil(nowA / L.STEP) * L.STEP - st; st += c; hrs -= c; }
    if (hrs > 0) segs.push({ type: 'free', start: st, hours: hrs });
  });
  if (!segs.length) return `<div class="empty">${I.ball(40)}<div>${date < td ? 'مكانش فيه حجوزات اليوم ده' : 'مفيش مواعيد متاحة'}</div></div>`;
  let y = 0, nowY = null;
  const rows = segs.map(sg => {
    const comp = sg.type === 'free' && sg.hours > 2;
    const hpx = (comp ? 1.6 : Math.max(sg.hours, 0.5)) * RAIL_H;
    if (nowA >= sg.start && nowA < sg.start + sg.hours) nowY = y + (nowA - sg.start) / sg.hours * hpx;
    y += hpx;
    const size = sg.hours <= 0.5 ? 'xs' : sg.hours <= 1 ? 'sm' : '';
    let block;
    if (sg.type === 'free') {
      const can = canEdit();
      block = `<button class="rfree ${size} ${comp ? 'comp' : ''}" ${can ? `data-a="newAt" data-date="${date}" data-start="${sg.start}" data-hours="${Math.min(sg.hours, Number(s.defaultHours))}"` : 'disabled'}>
        <span class="rfree-t">${L.freeLabel(sg.hours)}<small>${L.fmtHour(sg.start)} ← ${L.fmtHour(sg.start + sg.hours)}</small></span>${can ? `<span class="free-add">${I.plus(14)}احجز</span>` : ''}</button>`;
    } else {
      const b = sg.booking, ps = L.payState(b, S.payments);
      const live = nowA >= b.start && nowA < b.start + b.hours, past = nowA >= b.start + b.hours;
      const nm = `<b class="rb-name">${esc(nameOf(b))}${vipOf(b.customerId) ? ' <span class="star">★</span>' : ''}</b>`;
      const badge = live ? '<span class="pill-live">دلوقتي</span>' : stateBadge(ps);
      const inner = size === 'xs' ? `<div class="rb-row">${nm}${timeTag(b.start, b.hours)}</div>`
        : `<div class="rb-row">${nm}${badge}</div><div class="rb-row">${timeTag(b.start, b.hours)}${amtTag(ps.total)}</div>${ps.state === 'partial' && !size ? `<div class="rb-due">دفع ${money(ps.paid)} · باقي ${money(ps.remaining)}</div>` : ''}`;
      block = `<button class="rblock ${size} ${live ? 'now' : ''} ${past ? 'past' : ''} st-${ps.state}" data-a="openBooking" data-id="${b.id}">${inner}</button>`;
    }
    return `<div class="rseg" style="height:${hpx}px"><span class="rtime">${L.fmtHour(sg.start)}</span>${block}</div>`;
  });
  const last = segs[segs.length - 1];
  rows.push(`<div class="rseg end"><span class="rtime">${L.fmtHour(last.start + last.hours)}</span></div>`);
  const nowLine = nowY != null ? `<div class="rnow" style="top:${nowY}px"><span>دلوقتي ${L.fmtHour(Math.floor(nowA * 12) / 12)}</span></div>` : '';
  return `<div class="rail">${rows.join('')}${nowLine}</div>`;
}

// شريط الأيام: بيفضل ثابت مكانه، والأيام اللي فيها حجوزات بتبان بلون مختلف
function dateStrip(sel, action, withCounts) {
  const td = today();
  const diff = Math.round((L.parseYmd(sel) - L.parseYmd(td)) / 86400000);
  let from = action === 'nbDate' ? 0 : -3; const count = 17;
  if (diff < from || diff >= from + count) from = action === 'nbDate' ? Math.max(0, diff - 3) : diff - 3;
  let html = `<div class="datestrip" id="strip-${action}">`;
  for (let i = from; i < from + count; i++) {
    const d = L.addDays(td, i);
    const n = withCounts ? L.activeBookings(S.bookings).filter(b => b.date === d).length : 0;
    const label = i === 0 ? 'النهارده' : i === 1 ? 'بكرة' : i === -1 ? 'امبارح' : L.dayName(d);
    html += `<button class="day-btn ${n ? 'has' : ''} ${d < td ? 'old' : ''}" data-a="${action}" data-d="${d}" aria-pressed="${d === sel}"><span>${label}</span><b>${L.parseYmd(d).getDate()}</b>${n ? `<span class="cnt">${n}</span>` : ''}</button>`;
  }
  return html + '</div>';
}

// صندوق اليوم: عنوان كبير للتاريخ + ملخص + المواعيد
function dayBox(date) {
  const td = today(), d = L.parseYmd(date), st = L.dayStats(date, S.bookings, S.settings);
  const rel = date === td ? 'النهارده' : date === L.addDays(td, 1) ? 'بكرة' : date === L.addDays(td, -1) ? 'امبارح' : '';
  return `<section class="section"><div class="daybox">
    <div class="daybox-head">
      <button class="icon-btn" data-a="setDate" data-d="${L.addDays(date, -1)}" aria-label="اليوم اللي قبله">${I.back(20)}</button>
      <div class="dh-date"><span class="dh-num">${d.getDate()}</span><div><b>${L.dayName(date)}</b><small>${L.monthName(d.getMonth())} ${d.getFullYear()}${rel ? ' · ' + rel : ''}</small></div></div>
      <button class="icon-btn" data-a="setDate" data-d="${L.addDays(date, 1)}" aria-label="اليوم اللي بعده">${I.next(20)}</button>
    </div>
    <div class="dh-stats"><span class="${st.count ? 'on' : ''}"><b>${st.count}</b> حجز</span><span><b>${st.booked ? L.hoursLabel(st.booked) : '0'}</b> محجوزة</span><span><b>${L.hoursLabel(st.free)}</b> فاضية</span></div>
    ${date !== td ? `<button class="link-btn" style="display:block;margin:0 auto 6px" data-a="setDate" data-d="${td}">رجوع للنهارده</button>` : ''}
    <div class="daybox-body">${timelineHTML(date)}</div>
  </div></section>`;
}

// عرض الشهر: كل يوم في مربع، والمحجوز بيبان بلون وشريط امتلاء
function monthView(sel) {
  const td = today();
  const ym = S.calMonth || sel.slice(0, 7);
  const [y, m] = ym.split('-').map(Number);
  const first = new Date(y, m - 1, 1), days = new Date(y, m, 0).getDate();
  const lead = (first.getDay() + 1) % 7; // الأسبوع بيبدأ السبت
  let cells = '';
  for (let i = 0; i < lead; i++) cells += '<span></span>';
  let mCount = 0, mHours = 0;
  for (let i = 1; i <= days; i++) {
    const d = `${ym}-${String(i).padStart(2, '0')}`;
    const st = L.dayStats(d, S.bookings, S.settings);
    mCount += st.count; mHours += st.booked;
    const pct = st.total ? Math.min(100, Math.round(st.booked / st.total * 100)) : 0;
    cells += `<button class="mday ${st.count ? 'has' : ''} ${d === td ? 'today' : ''} ${d < td ? 'old' : ''}" data-a="pickDay" data-d="${d}" aria-pressed="${d === sel}"><b>${i}</b>${st.count ? `<small>${st.count} حجز</small><span class="mbar"><i style="width:${Math.max(8, pct)}%"></i></span>` : '<small>&nbsp;</small>'}</button>`;
  }
  return `<section class="section"><div class="card" style="padding:12px">
    <div class="between" style="margin-bottom:10px"><button class="icon-btn light" data-a="calMonth" data-n="-1" aria-label="الشهر اللي فات">${I.back(20)}</button><b style="font-size:17px">${L.monthName(m - 1)} ${y}</b><button class="icon-btn light" data-a="calMonth" data-n="1" aria-label="الشهر الجاي">${I.next(20)}</button></div>
    <div class="mgrid mhead">${['سبت', 'أحد', 'اتنين', 'تلات', 'أربع', 'خميس', 'جمعة'].map(x => `<span>${x}</span>`).join('')}</div>
    <div class="mgrid">${cells}</div>
    <div class="between small muted" style="margin-top:10px"><span><i class="lg has"></i>فيه حجوزات · الشريط = قد إيه اليوم اتملى</span><b>${mCount} حجز · ${mHours ? L.hoursLabel(mHours) : '0 ساعة'}</b></div>
  </div></section>`;
}

function timelineHTML(date) {
  const s = S.settings, td = today();
  const nowA = date === td ? nowAbsFor(td) : (date < td ? 1e9 : -1e9);
  const items = L.dayTimeline(date, S.bookings, s);
  const rows = [];
  items.forEach(it => {
    if (it.type === 'free') {
      let st = it.start, hrs = it.hours;
      if (nowA > st) { const cut = Math.ceil(nowA / L.STEP) * L.STEP - st; st += cut; hrs -= cut; }
      if (hrs <= 0) return;
      const take = Math.min(hrs, s.defaultHours);
      rows.push(`<button class="free" ${canEdit() ? `data-a="newAt" data-date="${date}" data-start="${st}" data-hours="${take}"` : 'disabled'}>
        <div>${timeTag(st, hrs)}<div class="small muted" style="margin-top:2px">${L.freeLabel(hrs)}</div></div>${canEdit() ? `<span class="free-add">${I.plus(16)}احجز</span>` : ''}</button>`);
    } else {
      const b = it.booking, ps = L.payState(b, S.payments);
      const live = nowA >= b.start && nowA < b.start + b.hours;
      const past = nowA >= b.start + b.hours;
      rows.push(`<button class="bk ${live ? 'now' : ''} ${past ? 'past' : ''}" data-a="openBooking" data-id="${b.id}">
          <div class="bk-top">${timeTag(b.start, b.hours)}${live ? '<span class="pill-live">دلوقتي</span>' : stateBadge(ps)}</div>
          <div class="bk-top" style="margin-top:6px"><span class="bk-name">${esc(nameOf(b))}${vipOf(b.customerId) ? ' <span class="star">★</span>' : ''}</span>${amtTag(ps.total)}</div>
          ${ps.state === 'partial' ? `<div class="bk-sub" style="margin-top:4px">دفع ${money(ps.paid)} · باقي ${money(ps.remaining)}</div><div class="bar"><span style="width:${Math.min(100, Math.round(ps.paid / ps.total * 100))}%"></span></div>` : ''}
        </button>`);
    }
  });
  if (!rows.length) return `<div class="empty">${I.ball(40)}<div>${date < td ? 'مكانش فيه حجوزات اليوم ده' : 'مفيش مواعيد متاحة'}</div></div>`;
  return `<div class="tl">${rows.join('')}</div>`;
}

// ===== تبويب الحجوزات =====
const BK_FILTERS = [['upcoming', 'الجاية'], ['today', 'النهارده'], ['due', 'عليها فلوس'], ['past', 'اللي فاتت'], ['cancelled', 'ملغية']];
function bookingsFiltered(f) {
  const td = today(), now = Date.now();
  let list = S.bookings.filter(b => (f === 'cancelled' ? b.status === 'cancelled' : b.status !== 'cancelled'));
  if (f === 'upcoming') list = list.filter(b => bEndMs(b) > now);
  if (f === 'today') list = list.filter(b => b.date === td);
  if (f === 'past') list = list.filter(b => bEndMs(b) <= now);
  if (f === 'due') list = list.filter(b => L.payState(b, S.payments).remaining > 0);
  return list;
}
function bookingsView() {
  const f = S.bkFilter || 'upcoming', q = (S.bkQ || '').trim(), qp = normPhone(q), td = today();
  let list = bookingsFiltered(f);
  if (q) list = list.filter(b => nameOf(b).includes(q) || (qp.length >= 3 && normPhone(phoneOf(b)).includes(qp)));
  const asc = f === 'upcoming' || f === 'today';
  list.sort((a, b) => (a.date.localeCompare(b.date) || a.start - b.start) * (asc ? 1 : -1));
  const groups = [];
  list.forEach(b => { const g = groups[groups.length - 1]; if (g && g.date === b.date) g.list.push(b); else groups.push({ date: b.date, list: [b] }); });
  const upcoming = bookingsFiltered('upcoming').length;
  const card = (b) => {
    const ps = L.payState(b, S.payments), ph = phoneOf(b), cancelled = b.status === 'cancelled';
    return `<div class="bcard ${cancelled ? 'cancelled' : ''}">
      <button class="bcard-main" data-a="openBooking" data-id="${b.id}">
        <div class="bk-top">${timeTag(b.start, b.hours, true)}${cancelled ? '<span class="badge muted">ملغي</span>' : stateBadge(ps)}</div>
        <div class="bk-top" style="margin-top:8px"><span class="bk-name">${esc(nameOf(b))}${vipOf(b.customerId) ? ' <span class="star">★</span>' : ''}</span>${amtTag(ps.total, 'lg')}</div>
        <div class="small muted" style="margin-top:2px">${L.hoursLabel(b.hours)}${ps.state === 'partial' ? ` · دفع ${money(ps.paid)} · <b style="color:var(--amber)">باقي ${money(ps.remaining)}</b>` : ''}</div>
      </button>
      ${!cancelled ? `<div class="bcard-actions">
        ${ph ? `<a class="act" href="tel:${esc(ph)}" aria-label="اتصال">${I.phone(19)}<span>اتصال</span></a><a class="act wa" target="_blank" rel="noopener" href="${waLink(ph, waText(b, waKind(b)))}" aria-label="تذكير على واتساب">${I.wa(19)}<span>${waKind(b) === 'due' ? 'تذكير بالباقي' : 'تذكير'}</span></a>` : ''}
        ${canEdit() && ps.remaining > 0 ? `<button class="act pay" data-a="openBooking" data-id="${b.id}">${I.money(19)}<span>دفعة</span></button>` : ''}
        <button class="act" data-a="openBooking" data-id="${b.id}">${I.edit(18)}<span>تفاصيل</span></button>
      </div>` : ''}
    </div>`;
  };
  return `<div class="screen">${compactHero('الحجوزات', `${upcoming} حجز جاي`)}
  <div class="section">
    <div class="search">${I.search()}<input id="bkQ" data-in="bkQ" placeholder="دوّر بالاسم أو الموبايل" value="${esc(S.bkQ || '')}" aria-label="بحث في الحجوزات"></div>
    <div class="chips scrollx" style="margin:10px 0 14px">${BK_FILTERS.map(([k, l]) => `<button class="chip" style="height:36px;flex:none" data-a="bkFilter" data-f="${k}" aria-pressed="${f === k}">${l} <small style="opacity:.7">${bookingsFiltered(k).length}</small></button>`).join('')}</div>
    ${groups.length ? groups.map(g => { const d = L.parseYmd(g.date); const rel = g.date === td ? 'النهارده' : g.date === L.addDays(td, 1) ? 'بكرة' : g.date === L.addDays(td, -1) ? 'امبارح' : '';
      return `<div class="lday"><span class="dh-num sm">${d.getDate()}</span><div style="flex:1"><b>${L.dayName(g.date)}${rel ? ` <span class="rel">${rel}</span>` : ''}</b><small>${L.monthName(d.getMonth())} ${d.getFullYear()}</small></div><span class="badge vip">${g.list.length} حجز</span></div>
      <div class="list" style="margin-bottom:16px">${g.list.map(card).join('')}</div>`; }).join('')
      : `<div class="empty">${I.ball(44)}<div>${q ? 'مفيش حجوزات بالاسم ده' : f === 'upcoming' ? 'مفيش حجوزات جاية — دوس + عشان تحجز' : 'مفيش حجوزات هنا'}</div></div>`}
  </div></div>`;
}

// ===== حجز جديد =====
// أول وقت ينفع يتحجز في اليوم ده (مفيش حجز في وقت فات)
function minBookable(date) {
  const td = today(), r = L.opRange(S.settings);
  if (date < td) return Infinity;
  if (date > td) return r.start;
  return Math.max(r.start, Math.ceil(nowAbsFor(td) / L.STEP) * L.STEP);
}
function isPastSlotRaw(date, start) { return start < minBookable(date); }
// هل الوقت ده فات؟ (الحجز اللي بيتعدّل بنفس ميعاده القديم مسموح)
function isPastSlot(date, start) {
  const ex = S.nb && nbEditing();
  if (ex && ex.date === date && ex.start === start) return false;
  return start < minBookable(date);
}

function startNb(opts = {}) {
  const td = today();
  let d0 = opts.date || S.date || td;
  if (d0 < td && !opts.edit) d0 = td;
  S.nb = { step: 1, date: d0, sel: [], editId: null, customerId: opts.customerId || null, cName: '', cPhone: '', saveVip: false, payMode: 'deposit', amount: null, amountOther: '', method: 'cash', manual: false, manualTotal: '', notes: '', custQ: '', findHours: S.settings.defaultHours };
  if (opts.customerId && custById(opts.customerId)) { S.nb.cName = custById(opts.customerId).name || ''; S.nb.cPhone = custById(opts.customerId).phone || ''; }
  if (opts.name) { S.nb.cName = opts.name; S.nb.cPhone = opts.phone || ''; }
  S.nb.mode = 'manual'; S.nb.mStart = null; S.nb.mEnd = null;
  if (opts.start != null && !isPastSlotRaw(d0, Number(opts.start))) nbSetRange(Number(opts.start), Number(opts.hours || S.settings.defaultHours));
  if (opts.edit) {
    const b = opts.edit;
    nbSetRange(b.start, b.hours);
    Object.assign(S.nb, { date: b.date, editId: b.id, customerId: vipOf(b.customerId) ? b.customerId : null, cName: nameOf(b), cPhone: phoneOf(b), notes: b.notes || '', manual: !!b.manualPrice, manualTotal: b.manualPrice ? String(b.total) : '' });
    // حجز ميعاده فات: يتعدّل في بياناته بس (الاسم والموبايل والسعر والملاحظات)، مش في ميعاده
    if (opts.dataOnly) { S.nb.step = 2; S.nb.dataOnly = true; }
  }
  closeSheet();
  window.scrollTo(0, 0);
  render();
}
// لو الوقت فيه نص ساعة يبقى وقت يدوي، غير كده من الجدول
function nbSetRange(start, hours) {
  const nb = S.nb;
  nb.mode = 'manual'; nb.sel = []; nb.mStart = start; nb.mEnd = start + hours;
}
function nbRange() {
  const nb = S.nb;
  if (nb.mode === 'manual') return nb.mStart != null && nb.mEnd != null && nb.mEnd > nb.mStart ? { start: nb.mStart, hours: nb.mEnd - nb.mStart } : null;
  return nb.sel.length ? { start: Math.min(...nb.sel), hours: nb.sel.length } : null;
}
function nbOthers() { const ex = nbEditing(); return ex ? S.bookings.filter(b => b.id !== ex.id) : S.bookings; }
function nbEditing() { return S.nb.editId ? S.bookings.find(b => b.id === S.nb.editId) : null; }
function nbPricing() {
  const nb = S.nb, s = S.settings;
  const rg = nbRange();
  if (!rg) return { breakdown: [], total: 0, start: 0, hours: 0 };
  const { start, hours } = rg;
  const ex = nbEditing();
  let breakdown = L.priceHours(start, hours, s);
  if (ex && ex.date === nb.date && ex.start === start && ex.hours === hours && ex.breakdown) breakdown = ex.breakdown; // نفس الميعاد: يفضل بسعره القديم
  let total = L.sumBreakdown(breakdown);
  if (nb.manual && nb.manualTotal !== '' && !isNaN(Number(nb.manualTotal))) total = Number(nb.manualTotal);
  return { breakdown, total, start, hours };
}

function nbStep1() {
  const nb = S.nb, s = S.settings, td = today();
  const ex = nbEditing();
  const others = nbOthers();
  const r = L.opRange(s);
  const nowA = nb.date === td ? nowAbsFor(td) : (nb.date < td ? 1e9 : -1e9);
  const rg = nbRange();
  const past = rg ? isPastSlot(nb.date, rg.start) : false;
  const okFree = rg ? !past && L.isFree(nb.date, rg.start, rg.hours, others, s) : false;
  const minS = (ex && ex.date === nb.date) ? Math.min(ex.start, minBookable(nb.date)) : minBookable(nb.date);
  const clash = rg && !okFree && !past ? L.activeBookings(others).filter(b => b.date === nb.date && rg.start < b.start + b.hours && b.start < rg.start + rg.hours) : [];
  const opt = (from, to, val) => { let o = '<option value="">اختار</option>'; for (let h = from; h <= to; h += L.STEP) o += `<option value="${h}" ${val === h ? 'selected' : ''}>${L.fmtHour(h)}</option>`; return o; };
  const f = L.findNextFree(nb.date === td || nb.date < td ? td : nb.date, nb.date === td || nb.date < td ? nowAbsFor(td) : r.start, rg ? rg.hours : Number(s.defaultHours), others, s);

  // مواعيد اليوم: المحجوز والفاضي
  const items = L.dayTimeline(nb.date, others, s).map(it => {
    if (it.type === 'booking') return `<div class="taken">${timeTag(it.start, it.hours)}<span class="taken-name">${esc(nameOf(it.booking))}</span></div>`;
    let st = it.start, hrs = it.hours;
    if (nowA > st) { const c = Math.ceil(nowA / L.STEP) * L.STEP - st; st += c; hrs -= c; }
    if (hrs <= 0) return '';
    return `<button class="free" data-a="nbPickFree" data-date="${nb.date}" data-start="${st}" data-hours="${Math.min(hrs, Number(s.defaultHours))}"><div>${timeTag(st, hrs)}<div class="small muted" style="margin-top:2px">${L.freeLabel(hrs)}</div></div><span class="free-add">اختار</span></button>`;
  }).join('');

  const p = nbPricing();
  const groupsB = L.summarizeBreakdown(p.breakdown);
  const sum = rg ? `<div class="between">${timeTag(p.start, p.hours, true)}${amtTag(p.total, 'xl')}</div>
    <div class="breakdown">${groupsB.map(g => `<span class="${g.period === 'day' ? 'd' : 'n'}">${g.period === 'day' ? I.sun(13) : I.moon(13)} ${L.hoursLabel(g.count)} ${g.period === 'day' ? 'نهار' : 'ليل'} = <b>${money(g.price * g.count)}</b></span>`).join('')}</div>
    <button class="btn primary block" data-a="nbNext" ${okFree ? '' : 'disabled'}>${okFree ? 'التالي: بيانات اللي حاجز' : 'الوقت ده مش فاضي'}</button>`
    : `<div class="muted" style="text-align:center;padding:10px 0 4px">اختار من إمتى لإمتى</div>`;

  return `<div style="padding-bottom:${rg ? 200 : 80}px">
  ${compactHero(ex ? 'تعديل الحجز' : 'حجز جديد', 'خطوة 1 من 2 · اختار اليوم والوقت', '', 'nbCancel')}
  <div style="height:12px"></div>${dateStrip(nb.date, 'nbDate', true)}
  <div class="section" style="padding-top:8px">
    <label class="row small" style="gap:8px"><span class="muted" style="white-space:nowrap">تاريخ تاني:</span><input type="date" class="input" style="height:40px;font-size:14px" data-ch="nbDate" value="${nb.date}" min="${td}" aria-label="اختار تاريخ"></label>
    <div class="card" style="margin-top:12px"><h3>الوقت · ${esc(L.fmtDate(nb.date))}</h3>
      <div class="fromto">
        <div class="ft"><label for="nbFrom">من</label><select class="input" id="nbFrom" data-ch="nbFrom">${opt(Math.min(minS, r.end - L.STEP), r.end - L.STEP, nb.mStart)}</select></div>
        <span class="ft-arrow">←</span>
        <div class="ft"><label for="nbTo">لحد</label><select class="input" id="nbTo" data-ch="nbTo">${opt(nb.mStart != null ? nb.mStart + L.STEP : r.start + L.STEP, r.end, nb.mEnd)}</select></div>
      </div>
      <div class="chips" style="margin-top:10px">${[1, 1.5, 2, 3].map(n => `<button class="chip" style="height:36px;font-size:13px" data-a="nbDur" data-n="${n}" aria-pressed="${!!rg && rg.hours === n}">${L.hoursLabel(n)}</button>`).join('')}</div>
      ${rg ? (okFree ? `<div class="okline">${I.check(16)} الوقت ده فاضي · ${L.hoursLabel(rg.hours)}</div>` : past ? `<div class="badline">✗ الوقت ده فات — اختار وقت جاي</div>` : `<div class="badline">✗ فيه حجز في الوقت ده: ${clash.map(b => esc(nameOf(b)) + ' (' + L.fmtRange(b.start, b.hours) + ')').join('، ') || 'خارج مواعيد الملعب'}</div>`) : ''}
    </div>
    ${f && !(rg && okFree) ? `<button class="find-free" data-a="nbPickFree" data-date="${f.date}" data-start="${f.start}" data-hours="${f.hours}"><span style="color:var(--gold-text)">${I.search()}</span><span style="flex:1;font-size:13px">أقرب ${L.freeLabel(f.hours)}: <b>${f.date === td ? 'النهارده' : esc(L.fmtDate(f.date))} ${L.fmtRange(f.start, f.hours)}</b></span><b class="small" style="color:var(--gold-text)">اختار</b></button>` : ''}
    <div class="card" style="margin-top:12px"><h3>مواعيد اليوم ده</h3><div class="tl">${items || '<div class="small muted">مفيش مواعيد</div>'}</div></div>
  </div></div>
  <div class="sumbar">${sum}</div>`;
}

function nbStep2() {
  const nb = S.nb, ex = nbEditing();
  const p = nbPricing();
  const typed = nb.customerId ? '' : (nb.cName || '').trim();
  const typedPh = nb.customerId ? '' : normPhone(nb.cPhone);
  let list = vips().map(c => ({ c, n: custCount(c.id) }));
  if (typed || typedPh) list = list.filter(({ c }) => (typed && (c.name || '').includes(typed)) || (typedPh.length >= 3 && normPhone(c.phone).includes(typedPh)));
  list.sort((a, b) => b.n - a.n);
  if (nb.customerId && !list.some(x => x.c.id === nb.customerId)) { const c = custById(nb.customerId); if (c) list.unshift({ c, n: custCount(c.id) }); }
  const pick = list.slice(0, 20).map(({ c, n }) => `<button class="cp" data-a="nbCust" data-id="${c.id}" aria-pressed="${nb.customerId === c.id}"><span class="av vip">${esc(initial(c.name))}</span><b>${esc(c.name)}</b><small class="vipt">★ ${n} حجز</small></button>`).join('');
  // حد حجز قبل كده بنفس الرقم؟
  const prev = !nb.customerId && typedPh.length >= 8 ? peopleGroups().find(g => normPhone(g.phone) === typedPh) : null;
  const custCard = `<div class="card"><h3>مين اللي حاجز؟</h3>
      ${vips().length ? `<div class="flabel" style="margin-bottom:6px">★ المميزين${typed || typedPh ? ' (اللي شبه اللي بتكتبه)' : ''}</div>${pick ? `<div class="cust-pick" style="margin-bottom:12px">${pick}</div>` : '<div class="small muted" style="margin-bottom:12px">مفيش مميز بالاسم ده</div>'}` : ''}
      <div class="field"><label for="nbName">الاسم</label><input class="input" id="nbName" data-in="nbName" value="${esc(nb.cName)}" autocomplete="off" placeholder="اسم اللي حاجز"></div>
      <div class="field" style="margin-bottom:${nb.customerId ? 0 : 8}px"><label for="nbPhone">الموبايل (اختياري)</label><input class="input" id="nbPhone" data-in="nbPhone" inputmode="tel" dir="ltr" value="${esc(nb.cPhone)}" placeholder="01xxxxxxxxx" autocomplete="off"></div>
      ${prev ? `<div class="small" style="background:var(--gold-bg);border-radius:10px;padding:6px 10px;margin-bottom:8px">الرقم ده حجز قبل كده ${prev.count} مرة${prev.remaining > 0 ? ` · وعليه ${money(prev.remaining)}` : ''}</div>` : ''}
      ${nb.customerId ? `<div class="small" style="color:var(--gold-text);margin-top:8px">★ عميل مميز · ${custCount(nb.customerId)} حجز قبل كده</div>`
        : `<div class="sw-row"><span>ضيفه للمميزين ★</span><button class="switch" role="switch" aria-checked="${nb.saveVip}" data-a="nbSaveVip" aria-label="ضيفه للمميزين"></button></div>`}
    </div>`;
  const half = Math.round(p.total / 2);
  const amounts = [...new Set([100, 200, half].filter(x => x > 0 && x < p.total))].sort((a, b) => a - b);
  const payHTML = ex ? '' : `<div class="card"><h3>الدفع</h3>
    <div class="seg">${[['full', 'دفع كامل'], ['deposit', 'عربون'], ['later', 'هيدفع بعدين']].map(([k, l]) => `<button data-a="nbPay" data-m="${k}" aria-pressed="${nb.payMode === k}">${l}</button>`).join('')}</div>
    ${nb.payMode === 'deposit' ? `<div class="chips" style="margin-top:10px">${amounts.map(a => `<button class="chip" data-a="nbAmount" data-v="${a}" aria-pressed="${nb.amount === a}">${a === half ? 'نص ' : ''}${a}</button>`).join('')}<button class="chip" data-a="nbAmount" data-v="other" aria-pressed="${nb.amount === 'other'}">مبلغ تاني</button></div>
      ${nb.amount === 'other' ? `<input class="input" id="nbAmountOther" inputmode="numeric" placeholder="اكتب المبلغ" value="${esc(nb.amountOther)}" style="margin-top:10px">` : ''}` : ''}
    ${nb.payMode !== 'later' ? `<div class="flabel" style="margin-top:12px">طريقة الدفع</div><div class="chips" style="margin-top:6px">${Object.entries(METHODS).map(([k, l]) => `<button class="chip green" style="height:36px;font-size:13px" data-a="nbMethod" data-m="${k}" aria-pressed="${nb.method === k}">${l}</button>`).join('')}</div>` : ''}
  </div>`;

  const paidNow = nbPaidNow(p.total);
  const g = L.summarizeBreakdown(p.breakdown);
  return `<div class="screen" style="padding-bottom:110px">
  ${compactHero(nb.dataOnly ? 'تعديل بيانات الحجز' : ex ? 'تعديل الحجز' : 'بيانات الحجز', nb.dataOnly ? `${esc(L.fmtDate(nb.date))} · ${L.fmtRange(p.start, p.hours)} · الميعاد فات ومش بيتغيّر` : `خطوة 2 من 2 · ${esc(L.fmtDate(nb.date))} · ${L.fmtRange(p.start, p.hours)}`, '', nb.dataOnly ? 'nbCancel' : 'nbBack')}
  <div class="section">
    ${custCard}
    ${payHTML}
    <div class="card">
      ${g.map(x => `<div class="kv"><span>${L.hoursLabel(x.count)} ${x.period === 'day' ? 'نهار' : 'ليل بالإضاءة'} (${L.fmtHour(x.from, false)}–${L.fmtHour(x.to)})</span><span>${money(x.price * x.count)}</span></div>`).join('')}
      <div class="kv total"><span>الإجمالي</span><span>${money(p.total)}</span></div>
      ${!ex && paidNow > 0 ? `<div class="kv ok"><span>اتدفع دلوقتي</span><span>${money(paidNow)}</span></div><div class="kv due"><span>الباقي</span><span>${money(Math.max(0, p.total - paidNow))}</span></div>` : ''}
      <div class="sw-row"><span class="small">تعديل السعر يدوي للحجز ده</span><button class="switch" role="switch" aria-checked="${nb.manual}" data-a="nbManual" aria-label="سعر يدوي"></button></div>
      ${nb.manual ? `<input class="input" id="nbManualTotal" inputmode="numeric" placeholder="الإجمالي الجديد" value="${esc(nb.manualTotal)}">` : ''}
    </div>
    <div class="card"><div class="field" style="margin:0"><label for="nbNotes">ملاحظات (اختياري)</label><textarea class="input" id="nbNotes" rows="2">${esc(nb.notes)}</textarea></div></div>
  </div>
  <div class="sumbar"><button class="btn primary block" data-a="nbSave" id="nbSaveBtn">${I.check()}${ex ? 'حفظ التعديل' : 'تأكيد الحجز'}</button></div></div>`;
}

function nbPaidNow(total) {
  const nb = S.nb;
  if (nb.payMode === 'full') return total;
  if (nb.payMode === 'later') return 0;
  if (nb.amount === 'other') return Number(nb.amountOther) || 0;
  return Number(nb.amount) || 0;
}
function captureNb() {
  const nb = S.nb; if (!nb) return;
  const v = (id) => { const el = document.getElementById(id); return el ? el.value : null; };
  if (v('nbName') != null) nb.cName = v('nbName');
  if (v('nbPhone') != null) nb.cPhone = v('nbPhone');
  if (v('nbAmountOther') != null) nb.amountOther = v('nbAmountOther');
  if (v('nbManualTotal') != null) nb.manualTotal = v('nbManualTotal');
  if (v('nbNotes') != null) nb.notes = v('nbNotes');
  // لو غيّر الاسم بعد ما اختار مميز، يبقى ده شخص تاني
  if (nb.customerId) { const c = custById(nb.customerId); if (!c || nb.cName.trim() !== String(c.name || '').trim()) nb.customerId = null; }
}

async function nbSave(btn) {
  captureNb();
  const nb = S.nb, me = S.me, s = S.settings;
  const ex = nbEditing();
  const p = nbPricing();
  if (!p.hours) return toast('اختار الساعات الأول', true);
  if (nb.manual && (nb.manualTotal === '' || isNaN(Number(nb.manualTotal)))) return toast('اكتب السعر اليدوي', true);
  const cName = nb.cName.trim(), cPhone = nb.cPhone.trim();
  if (!cName) return toast('اكتب اسم اللي حاجز', true);
  const paidNow = ex ? 0 : nbPaidNow(p.total);
  if (paidNow < 0 || paidNow > p.total) return toast('المبلغ المدفوع أكبر من الإجمالي', true);
  if (!nb.dataOnly && isPastSlot(nb.date, p.start)) return toast('مينفعش تحجز في وقت فات', true);
  if (!L.isFree(nb.date, p.start, p.hours, nbOthers(), s)) return toast('الوقت ده اتحجز، ارجع واختار وقت تاني', true);
  if (!S.online) return toast('تأكيد الحجز محتاج إنترنت عشان نتأكد إن الميعاد محدش حجزه', true);
  btn.disabled = true;
  const oldLabel = btn.innerHTML;
  btn.innerHTML = '<span class="bspin"></span> بيأكد الحجز...';
  try {
    let customerId = nb.customerId || null;
    if (!customerId && cPhone) { const same = vips().find(c => normPhone(c.phone) && normPhone(c.phone) === normPhone(cPhone)); if (same) customerId = same.id; }
    if (!customerId && nb.saveVip) customerId = await saveAsVip(cName, cPhone);
    const key = customerId ? 'c:' + customerId : normPhone(cPhone) ? 'p:' + normPhone(cPhone) : 'n:' + cName;
    const countBefore = L.activeBookings(S.bookings).filter(b => keyOf(b) === key && (!ex || b.id !== ex.id)).length;
    const data = {
      date: nb.date, start: p.start, hours: p.hours, end: p.start + p.hours, breakdown: p.breakdown, total: p.total,
      manualPrice: !!nb.manual, priceSnapshot: { dayPrice: s.dayPrice, nightPrice: s.nightPrice, dayStart: s.dayStart, dayEnd: s.dayEnd },
      customerId, customerName: cName, phone: cPhone, notes: nb.notes.trim(),
    };
    const payment = paidNow > 0 ? { customerId, amount: paidNow, method: nb.method, date: calToday(), note: nb.payMode === 'full' ? 'دفع كامل' : 'عربون' } : null;
    const id = await DB.saveBooking(me, data, ex, payment);
    DB.logActivity(me, ex ? 'booking_edit' : 'booking_new', `${me.name} ${ex ? 'عدّل حجز' : 'ضاف حجز'}: ${cName} · ${L.fmtShortDate(data.date)} ${L.fmtRange(data.start, data.hours)}`, { bookingId: id });
    if (!ex && !customerId && countBefore + 1 === Number(s.vipThreshold)) DB.logActivity(me, 'vip', `${cName} حجز ${s.vipThreshold} مرات — تضيفه للمميزين؟`, { personKey: key, detail: 'من صفحة العملاء تقدر تضيفه بدوسة' });
    S.date = nb.date; S.nb = null; S.view = 'home';
    render();
    if (!ex) openSheet({ type: 'booked', id, live: true });
    if (ex) toast('اتحفظ التعديل');
  } catch (e) {
    btn.disabled = false; btn.innerHTML = oldLabel;
    if (e instanceof DB.SlotConflict) { nb.step = 1; nb.sel = []; render(); }
    toast(errMsg(e), true);
  }
}

// إضافة شخص للمميزين (لو كان مميز قبل كده وشلناه، بيرجع بنفس بياناته)
async function saveAsVip(name, phone) {
  const ph = normPhone(phone);
  const old = ph ? S.customers.find(c => normPhone(c.phone) === ph) : S.customers.find(c => !normPhone(c.phone) && String(c.name || '').trim() === name.trim());
  if (old) { await DB.updateCustomer(S.me, old.id, { vipManual: null, name, phone: phone || old.phone || '' }); return old.id; }
  return DB.addCustomer(S.me, { name, phone: phone || '', notes: '' });
}

// ===== تفاصيل الحجز (شيت) =====
function bookingSheet(id) {
  const b = S.bookings.find(x => x.id === id);
  if (!b) return `<div class="empty">الحجز ده اتمسح</div>`;
  const ps = L.payState(b, S.payments), vip = vipOf(b.customerId), phone = phoneOf(b);
  const pays = S.payments.filter(p => p.bookingId === b.id).sort((a, b2) => (a.createdAtMs || 0) - (b2.createdAtMs || 0));
  const g = L.summarizeBreakdown(b.breakdown || []);
  const cancelled = b.status === 'cancelled';
  const sh = S.sheet;
  const quick = [...new Set([ps.remaining, Math.round(ps.remaining / 2)].filter(x => x > 0))];
  return `<div class="sheet-head"><h2>${esc(nameOf(b))} ${vip ? '<span class="badge vip">★ مميز</span>' : ''}</h2><button class="icon-btn light" data-a="closeSheet" aria-label="قفل">${I.close(20)}</button></div>
  ${cancelled ? `<div class="card" style="background:var(--red-bg);border-color:var(--red-bg);color:var(--red)"><b>الحجز ده اتلغى</b>${b.cancelReason ? ' · ' + esc(b.cancelReason) : ''}</div>` : ''}
  <div class="card"><div class="between"><b style="font-size:16px">${esc(L.fmtDate(b.date))}</b><span class="badge ${ps.state}">${ps.state === 'paid' ? 'مدفوع' : ps.state === 'partial' ? 'عربون' : 'لم يدفع'}</span></div>
    <div class="muted">${L.fmtRange(b.start, b.hours)} · ${L.hoursLabel(b.hours)}</div>
    ${phone ? `<div class="row" style="margin-top:10px;flex-wrap:wrap"><a class="btn ghost sm" href="tel:${esc(phone)}">${I.phone(18)}اتصال</a><span class="small muted" dir="ltr">${esc(phone)}</span></div>
    <div class="wa-row">${!cancelled && bEndMs(b) > Date.now() ? `<a class="wa-btn" target="_blank" rel="noopener" href="${waLink(phone, waText(b, 'remind'))}">${I.wa(18)}تذكير بالميعاد</a>` : ''}${!cancelled && ps.remaining > 0 ? `<a class="wa-btn due" target="_blank" rel="noopener" href="${waLink(phone, waText(b, 'due'))}">${I.wa(18)}تذكير بالباقي</a>` : ''}${!cancelled ? `<a class="wa-btn light" target="_blank" rel="noopener" href="${waLink(phone, waText(b, 'confirm'))}">${I.wa(18)}تأكيد الحجز</a>` : ''}</div>` : ''}
  </div>
  <div class="card">
    ${g.map(x => `<div class="kv"><span>${L.hoursLabel(x.count)} ${x.period === 'day' ? 'نهار' : 'ليل'} (${L.fmtHour(x.from, false)}–${L.fmtHour(x.to)})</span><span>${money(x.price * x.count)}</span></div>`).join('')}
    <div class="kv total"><span>الإجمالي${b.manualPrice ? ' (سعر يدوي)' : ''}</span><span>${money(ps.total)}</span></div>
    <div class="kv ok"><span>اتدفع</span><span>${money(ps.paid)}</span></div>
    <div class="kv due"><span>الباقي</span><span>${money(ps.remaining)}</span></div>
  </div>
  <div class="card"><h3>الدفعات</h3>
    ${pays.length ? pays.map(p => `<div class="between" style="padding:6px 0;border-bottom:1px solid var(--line)"><div><b>${money(p.amount)}</b> <span class="small muted">· ${METHODS[p.method] || ''} · ${esc(L.fmtShortDate(p.date))}${p.createdByName ? ' · ' + esc(p.createdByName) : ''}</span>${p.note ? `<div class="small muted">${esc(p.note)}</div>` : ''}</div>${isAdmin() ? `<button class="icon-btn light" style="width:36px;height:36px" data-a="delPayment" data-id="${p.id}" aria-label="مسح الدفعة">${I.trash(16)}</button>` : ''}</div>`).join('') : '<div class="small muted">مفيش دفعات لسه</div>'}
    ${canEdit() && !cancelled && ps.remaining > 0 ? `<div style="margin-top:12px"><div class="flabel">سجّل دفعة</div>
      <div class="chips" style="margin-top:6px">${quick.map((a, i) => `<button class="chip" data-a="payAmt" data-v="${a}" aria-pressed="${sh.amt === a}">${i === 0 ? 'الباقي كله ' : 'النص '}${a}</button>`).join('')}<button class="chip" data-a="payAmt" data-v="other" aria-pressed="${sh.amt === 'other'}">مبلغ تاني</button></div>
      ${sh.amt === 'other' ? `<input class="input" id="payOther" inputmode="numeric" placeholder="المبلغ" style="margin-top:8px">` : ''}
      <div class="chips" style="margin-top:8px">${Object.entries(METHODS).map(([k, l]) => `<button class="chip green" style="height:36px;font-size:13px" data-a="payMethod" data-m="${k}" aria-pressed="${(sh.method || 'cash') === k}">${l}</button>`).join('')}</div>
      <button class="btn dark block" style="margin-top:10px" data-a="addPayment" data-id="${b.id}">${I.money()}سجّل الدفعة</button></div>` : ''}
  </div>
  ${b.notes ? `<div class="card"><h3>ملاحظات</h3><div>${esc(b.notes)}</div></div>` : ''}
  <div class="small muted" style="margin:10px 2px">سجّله ${esc(b.createdByName || '')}${b.updatedByName && b.updatedByName !== b.createdByName ? ' · آخر تعديل ' + esc(b.updatedByName) : ''}</div>
  ${canEdit() && !cancelled ? (bStartMs(b) <= Date.now()
    ? `<button class="btn ghost block" data-a="editBookingData" data-id="${b.id}">${I.edit()}تعديل البيانات</button><div class="small muted" style="text-align:center;margin-top:6px">الحجز ده ميعاده بدأ أو فات، فبيتعدّل في بياناته بس</div>`
    : `<div class="grid2"><button class="btn ghost" data-a="editBooking" data-id="${b.id}">${I.edit()}تعديل الميعاد</button><button class="btn danger" data-a="cancelBooking" data-id="${b.id}">${I.ban()}إلغاء الحجز</button></div>`) : ''}
  ${isAdmin() ? `<button class="btn danger block" style="margin-top:10px;height:44px;font-size:14px" data-a="deleteBooking" data-id="${b.id}">${I.trash()}مسح نهائي</button>` : ''}`;
}

// ===== العملاء =====
function customersView() {
  const q = S.custQ.trim(), qp = normPhone(q);
  const match = (name, phone) => !q || String(name || '').includes(q) || (qp.length >= 3 && normPhone(phone).includes(qp));
  let vl = vips().map(c => ({ c, st: L.customerStats(c.id, S.bookings, S.payments) })).filter(x => match(x.c.name, x.c.phone));
  let people = peopleGroups().filter(g => match(g.name, g.phone));
  if (S.custFilter === 'due') { vl = vl.filter(x => x.st.remaining > 0); people = people.filter(g => g.remaining > 0); }
  vl.sort((a, b) => b.st.count - a.st.count);
  const th = Number(S.settings.vipThreshold) || 5;
  const suggest = !q && S.custFilter !== 'due' ? people.filter(g => g.count >= th).sort((a, b) => b.count - a.count) : [];
  const others = q || S.custFilter === 'due' ? people.sort((a, b) => b.count - a.count) : [];
  const vRow = ({ c, st }) => `<button class="lrow" data-a="openCustomer" data-id="${c.id}"><span class="av vip">${esc(initial(c.name))}</span>
      <div class="grow"><div class="t">${esc(c.name)} <span class="star">★</span></div><div class="s">${c.phone ? esc(c.phone) + ' · ' : ''}${st.count} حجز</div></div>
      ${st.remaining > 0 ? `<span class="badge unpaid">عليه ${money(st.remaining)}</span>` : ''}</button>`;
  const pRow = (g) => `<button class="lrow" data-a="openPerson" data-k="${esc(g.key)}"><span class="av">${esc(initial(g.name))}</span>
      <div class="grow"><div class="t">${esc(g.name)}</div><div class="s">${g.phone ? esc(g.phone) + ' · ' : ''}${g.count} حجز</div></div>
      ${g.remaining > 0 ? `<span class="badge unpaid">عليه ${money(g.remaining)}</span>` : ''}</button>`;
  const due = vips().reduce((t, c) => t + L.customerStats(c.id, S.bookings, S.payments).remaining, 0) + peopleGroups().reduce((t, g) => t + g.remaining, 0);
  return `<div class="screen">${compactHero('العملاء', `${vips().length} مميز · عند الناس ${money(due)}`, canEdit() ? `<button class="icon-btn" data-a="addCustomer" aria-label="إضافة مميز">${I.userPlus()}</button>` : '')}
  <div class="section">
    <div class="search">${I.search()}<input id="custQ" data-in="custQ" placeholder="دوّر على أي حد حجز قبل كده" value="${esc(S.custQ)}" aria-label="بحث"></div>
    <div class="chips" style="margin:10px 0 12px">${[['all', 'الكل'], ['due', 'عليهم فلوس']].map(([k, l]) => `<button class="chip" style="height:36px" data-a="custFilter" data-f="${k}" aria-pressed="${S.custFilter === k}">${l}</button>`).join('')}</div>
    ${archNote(`الحسابات دي لآخر ${LIVE_MONTHS} شهور — اعرض الأقدم كمان`)}
    <div class="flabel" style="margin-bottom:8px">★ المميزين</div>
    <div class="list">${vl.length ? vl.map(vRow).join('') : `<div class="small muted">${q ? 'مفيش مميز بالاسم ده' : 'لسه مفيش مميزين — ضيفهم من الزرار اللي فوق أو وإنت بتحجز'}</div>`}</div>
    ${suggest.length ? `<div class="flabel" style="margin:18px 0 8px">بيحجزوا كتير — تضيفهم للمميزين؟</div><div class="list">${suggest.map(pRow).join('')}</div>` : ''}
    ${others.length ? `<div class="flabel" style="margin:18px 0 8px">ناس حجزت قبل كده</div><div class="list">${others.slice(0, 50).map(pRow).join('')}</div>` : (q && !vl.length ? `<div class="empty">${I.users(40)}<div>مفيش حد بالاسم أو الرقم ده</div></div>` : '')}
  </div></div>`;
}

function historyList(list) {
  const sorted = list.slice().sort((a, b) => (b.date + String(b.start).padStart(3, '0')).localeCompare(a.date + String(a.start).padStart(3, '0')));
  return sorted.length ? `<div class="list">${sorted.slice(0, 40).map(b => { const ps = L.payState(b, S.payments); return `<button class="lrow" data-a="openBooking" data-id="${b.id}" style="padding:10px"><div class="grow"><div class="t" style="font-size:14px">${esc(L.fmtDate(b.date))}</div><div class="s">${L.fmtRange(b.start, b.hours)} · ${money(b.total)}</div></div>${b.status === 'cancelled' ? '<span class="badge muted">ملغي</span>' : `<span class="badge ${ps.state}">${ps.state === 'paid' ? 'مدفوع' : ps.state === 'partial' ? 'باقي ' + ps.remaining : 'لم يدفع'}</span>`}</button>`; }).join('')}</div>` : '<div class="small muted">مفيش حجوزات</div>';
}

function customerSheet(id) {
  const c = custById(id);
  if (!c) return `<div class="empty">العميل ده اتمسح</div>`;
  const st = L.customerStats(c.id, S.bookings, S.payments);
  const hist = S.bookings.filter(b => b.customerId === c.id);
  const vip = isVipCust(c);
  return `<div class="sheet-head"><h2>${esc(c.name)} ${vip ? '<span class="badge vip">★ مميز</span>' : ''}</h2><button class="icon-btn light" data-a="closeSheet" aria-label="قفل">${I.close(20)}</button></div>
  <div class="grid2"><div class="kpi"><small>الحجوزات</small><strong>${st.count}</strong></div><div class="kpi"><small>إجمالي</small><strong>${money(st.total)}</strong></div><div class="kpi"><small>اتدفع</small><strong style="color:var(--g700)">${money(st.paid)}</strong></div><div class="kpi"><small>عليه</small><strong style="color:var(--amber)">${money(st.remaining)}</strong></div></div>
  ${c.phone ? `<div class="row" style="margin-top:12px"><a class="btn ghost sm" href="tel:${esc(c.phone)}">${I.phone(18)}اتصال</a><a class="btn ghost sm" target="_blank" rel="noopener" href="https://wa.me/${waPhone(c.phone)}">${I.wa(18)}واتساب</a></div>` : ''}
  ${canEdit() ? `<button class="btn primary block" style="margin-top:12px" data-a="newForCustomer" data-id="${c.id}">${I.plus(20)}حجز جديد ليه</button>
  <div class="card" style="margin-top:12px"><h3>البيانات</h3><div class="field"><label for="cName">الاسم</label><input class="input" id="cName" value="${esc(c.name)}"></div><div class="field"><label for="cPhone">الموبايل</label><input class="input" id="cPhone" dir="ltr" inputmode="tel" value="${esc(c.phone || '')}"></div><div class="field"><label for="cNotes">ملاحظات</label><input class="input" id="cNotes" value="${esc(c.notes || '')}"></div><button class="btn dark block" data-a="saveCustomer" data-id="${c.id}">حفظ</button></div>` : ''}
  <div class="card"><h3>الحجوزات</h3>${historyList(hist)}${archNote('اعرض الحجوزات الأقدم')}</div>
  ${canEdit() && vip ? `<button class="btn danger block" data-a="unVip" data-id="${c.id}">${I.ban()}شيله من المميزين</button>` : ''}`;
}

function personSheet(key) {
  const g = peopleGroups().find(x => x.key === key);
  if (!g) return `<div class="empty">مفيش حجوزات للشخص ده دلوقتي</div>`;
  const all = S.bookings.filter(b => keyOf(b) === key);
  return `<div class="sheet-head"><h2>${esc(g.name)}</h2><button class="icon-btn light" data-a="closeSheet" aria-label="قفل">${I.close(20)}</button></div>
  <div class="grid2"><div class="kpi"><small>الحجوزات</small><strong>${g.count}</strong></div><div class="kpi"><small>عليه</small><strong style="color:var(--amber)">${money(g.remaining)}</strong></div></div>
  ${g.phone ? `<div class="row" style="margin-top:12px"><a class="btn ghost sm" href="tel:${esc(g.phone)}">${I.phone(18)}اتصال</a><a class="btn ghost sm" target="_blank" rel="noopener" href="https://wa.me/${waPhone(g.phone)}">${I.wa(18)}واتساب</a><span class="small muted" dir="ltr">${esc(g.phone)}</span></div>` : ''}
  ${canEdit() ? `<div class="grid2" style="margin-top:12px"><button class="btn primary" data-a="makeVip" data-k="${esc(key)}">${I.star()}ضيفه للمميزين</button><button class="btn ghost" data-a="newForPerson" data-k="${esc(key)}">${I.plus(20)}حجز جديد</button></div>` : ''}
  <div class="card" style="margin-top:12px"><h3>الحجوزات</h3>${historyList(all)}${archNote('اعرض الحجوزات الأقدم')}</div>`;
}

function addCustomerSheet() {
  return `<div class="sheet-head"><h2>إضافة عميل مميز ★</h2><button class="icon-btn light" data-a="closeSheet" aria-label="قفل">${I.close(20)}</button></div>
  <div class="field"><label for="acName">الاسم</label><input class="input" id="acName" autofocus></div>
  <div class="field"><label for="acPhone">الموبايل</label><input class="input" id="acPhone" dir="ltr" inputmode="tel" placeholder="01xxxxxxxxx"></div>
  <button class="btn primary block" data-a="createCustomer">حفظ في المميزين</button>`;
}

// ===== المصاريف =====
function monthRange(ym) { const [y, m] = ym.split('-').map(Number); const last = new Date(y, m, 0).getDate(); return [`${ym}-01`, `${ym}-${String(last).padStart(2, '0')}`]; }
function shiftMonth(ym, n) { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
function expensesView() {
  const ym = S.expMonth || calToday().slice(0, 7);
  const [from, to] = monthRange(ym);
  const list = S.expenses.filter(e => e.date >= from && e.date <= to).sort((a, b) => b.date.localeCompare(a.date) || (b.createdAtMs || 0) - (a.createdAtMs || 0));
  const total = list.reduce((t, e) => t + Number(e.amount || 0), 0);
  const byCat = {};
  list.forEach(e => { byCat[e.category] = (byCat[e.category] || 0) + Number(e.amount || 0); });
  const [y, m] = ym.split('-').map(Number);
  const sum = L.periodSummary(from, to, S.bookings, S.payments, S.expenses);
  return `<div class="screen">${compactHero('المصاريف', `${L.monthName(m - 1)} ${y}`, canEdit() ? `<button class="icon-btn" data-a="addExpense" aria-label="مصروف جديد">${I.plus(22)}</button>` : '')}
  <div class="section">
    <div class="between" style="margin-bottom:12px"><button class="icon-btn light" data-a="expMonth" data-n="-1" aria-label="الشهر اللي فات">${I.back(20)}</button><b>${L.monthName(m - 1)} ${y}</b><button class="icon-btn light" data-a="expMonth" data-n="1" aria-label="الشهر الجاي">${I.next(20)}</button></div>
    ${canEdit() ? quickExpense() : ''}
    <div class="grid2"><div class="kpi dark"><small>مصاريف الشهر</small><strong>${money(total)}</strong></div><div class="kpi"><small>الصافي (المحصّل − المصاريف)</small><strong style="color:${sum.net >= 0 ? 'var(--g700)' : 'var(--red)'}">${money(sum.net)}</strong></div></div>
    ${Object.keys(byCat).length ? `<div class="chips" style="margin-top:12px">${Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<span class="chip" style="height:auto;padding:6px 12px;display:inline-flex;gap:6px;align-items:center">${esc(k)} <b>${money(v)}</b></span>`).join('')}</div>` : ''}
    <div class="list" style="margin-top:14px">${list.length ? list.map(e => `<button class="lrow" data-a="openExpense" data-id="${e.id}"><span class="ico" style="background:var(--red-bg);color:var(--red)">${I.wallet(20)}</span><div class="grow"><div class="t">${esc(e.category)}${e.note ? ' · <span style="font-weight:500">' + esc(e.note) + '</span>' : ''}</div><div class="s">${esc(L.fmtDate(e.date))}${e.createdByName ? ' · ' + esc(e.createdByName) : ''}</div></div><b>${money(e.amount)}</b></button>`).join('') : `<div class="empty">${I.wallet(40)}<div>مفيش مصاريف الشهر ده</div></div>`}</div>
  </div></div>`;
}
function quickExpense() {
  const q = S.qe = S.qe || {};
  const cats = S.settings.expenseCategories;
  if (!q.cat || !cats.includes(q.cat)) q.cat = cats[0];
  return `<div class="card addexp" style="margin-bottom:14px"><h3>${I.plus(18)} سجّل مصروف جديد</h3>
    <div class="flabel">البند</div>
    <div class="chips" style="margin:6px 0 10px">${cats.map(c => `<button class="chip" style="height:36px;font-size:13px" data-a="qeCat" data-c="${esc(c)}" aria-pressed="${q.cat === c}">${esc(c)}</button>`).join('')}</div>
    <div class="grid2"><div class="field" style="margin:0"><label for="qeAmount">المبلغ</label><input class="input" id="qeAmount" data-in="qe" data-k="amount" inputmode="numeric" placeholder="مثلاً 150" value="${esc(q.amount || '')}"></div>
    <div class="field" style="margin:0"><label for="qeDate">التاريخ</label><input class="input" id="qeDate" type="date" data-in="qe" data-k="date" value="${esc(q.date || calToday())}"></div></div>
    <div class="field" style="margin:10px 0 12px"><label for="qeNote">تفاصيل (اختياري)</label><input class="input" id="qeNote" data-in="qe" data-k="note" placeholder="مثلاً: فاتورة كهربا الشهر" value="${esc(q.note || '')}"></div>
    <button class="btn primary block" data-a="qeSave">${I.check()}حفظ المصروف</button>
  </div>`;
}

function expenseSheet(id) {
  const e = id ? S.expenses.find(x => x.id === id) : null;
  const sh = S.sheet;
  const cat = sh.cat || (e ? e.category : S.settings.expenseCategories[0]);
  const ro = !canEdit();
  return `<div class="sheet-head"><h2>${e ? 'مصروف' : 'مصروف جديد'}</h2><button class="icon-btn light" data-a="closeSheet" aria-label="قفل">${I.close(20)}</button></div>
  <div class="flabel">البند</div><div class="chips" style="margin:6px 0 12px">${[...new Set([...S.settings.expenseCategories, ...(e ? [e.category] : [])])].map(c => `<button class="chip" data-a="expCat" data-c="${esc(c)}" aria-pressed="${cat === c}" ${ro ? 'disabled' : ''}>${esc(c)}</button>`).join('')}</div>
  <div class="field"><label for="exAmount">المبلغ</label><input class="input" id="exAmount" inputmode="numeric" value="${e ? esc(e.amount) : ''}" ${ro ? 'readonly' : ''} ${e ? '' : 'autofocus'}></div>
  <div class="field"><label for="exDate">التاريخ</label><input class="input" id="exDate" type="date" value="${e ? esc(e.date) : calToday()}" ${ro ? 'readonly' : ''}></div>
  <div class="field"><label for="exNote">تفاصيل (اختياري)</label><input class="input" id="exNote" value="${e ? esc(e.note || '') : ''}" ${ro ? 'readonly' : ''}></div>
  ${canEdit() ? `<button class="btn primary block" data-a="saveExpense" data-id="${e ? e.id : ''}">حفظ</button>` : ''}
  ${e && isAdmin() ? `<button class="btn danger block" style="margin-top:10px;height:44px" data-a="deleteExpense" data-id="${e.id}">${I.trash()}مسح</button>` : ''}`;
}

// ===== التقارير =====
function reportRange() {
  const td = calToday();
  const d = L.parseYmd(td);
  if (S.rep === 'today') return [today(), today(), 'النهارده'];
  if (S.rep === 'week') return [L.addDays(td, -6), td, 'آخر 7 أيام'];
  if (S.rep === 'lastmonth') { const ym = shiftMonth(td.slice(0, 7), -1); const [a, b] = monthRange(ym); return [a, b, 'الشهر اللي فات']; }
  if (S.rep === 'year') return [`${d.getFullYear()}-01-01`, `${d.getFullYear()}-12-31`, 'السنة دي'];
  if (S.rep === 'all') return ['0000-01-01', '9999-12-31', 'كل السنين'];
  if (String(S.rep).startsWith('y:')) { const y = S.rep.slice(2); return [`${y}-01-01`, `${y}-12-31`, 'سنة ' + y]; }
  const [a, b] = monthRange(td.slice(0, 7)); return [a, b, 'الشهر ده'];
}
function reportYears() {
  const cur = new Date().getFullYear(), ys = new Set([cur]);
  S.bookings.forEach(b => { const y = Number(String(b.date).slice(0, 4)); if (y > 2000) ys.add(y); });
  S.expenses.forEach(e => { const y = Number(String(e.date).slice(0, 4)); if (y > 2000) ys.add(y); });
  for (let y = 2026; y <= cur; y++) ys.add(y);
  return [...ys].sort((a, b) => b - a);
}
// شيت بعد الحجز على طول: تبعت تأكيد للعميل
function bookedSheet(id) {
  const b = S.bookings.find(x => x.id === id);
  if (!b) return `<div class="empty"><div class="spin" style="margin:0 auto 10px"></div>بيحفظ...</div>`;
  const ps = L.payState(b, S.payments), ph = phoneOf(b);
  return `<div class="booked-ok"><span class="booked-ic">${I.check(30)}</span><h2>اتسجل الحجز</h2>
    <div class="muted">${esc(nameOf(b))} · ${esc(L.fmtDate(b.date))}</div><div style="margin:8px 0">${timeTag(b.start, b.hours, true)}</div>${amtTag(ps.total, 'lg')}
    ${ps.paid ? `<div class="small" style="margin-top:6px;color:var(--g700);font-weight:700">اتدفع ${money(ps.paid)}${ps.remaining ? ` · باقي ${money(ps.remaining)}` : ''}</div>` : ''}</div>
  ${ph ? `<a class="btn block wa-big" target="_blank" rel="noopener" href="${waLink(ph, waText(b, 'confirm'))}">${I.wa(22)}ابعت تأكيد على واتساب</a>` : `<div class="small muted" style="text-align:center;margin-bottom:10px">مفيش رقم موبايل عشان نبعت تأكيد</div>`}
  <button class="btn ghost block" style="margin-top:10px" data-a="closeSheet">تمام</button>`;
}

// ===== خزنة اليوم =====
function cashView() {
  const date = S.cashDate || calToday();
  const pays = S.payments.filter(p => p.date === date).sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));
  const exps = S.expenses.filter(e => e.date === date);
  const byM = {}; pays.forEach(p => { byM[p.method || 'cash'] = (byM[p.method || 'cash'] || 0) + Number(p.amount || 0); });
  const total = pays.reduce((t, p) => t + Number(p.amount || 0), 0);
  const expT = exps.reduce((t, e) => t + Number(e.amount || 0), 0);
  const cash = (byM.cash || 0) - expT;
  const bName = (id) => { const b = S.bookings.find(x => x.id === id); return b ? nameOf(b) : '—'; };
  const hm = (ms) => { if (!ms) return ''; const d = new Date(ms); return L.fmtHour(d.getHours() + d.getMinutes() / 60); };
  const share = `💰 خزنة ${S.settings.stadiumName} — ${L.fmtDate(date)}\n` + Object.entries(METHODS).filter(([k]) => byM[k]).map(([k, l]) => `${l}: ${money(byM[k])}`).join('\n') + `\nإجمالي المحصّل: ${money(total)}\nالمصاريف: ${money(expT)}\nالكاش اللي في الإيد: ${money(cash)}`;
  return `<div class="screen">${compactHero('خزنة اليوم', esc(L.fmtDate(date)), '', 'goHome')}
  <div class="section">${repTabs()}
    <div class="between" style="margin-bottom:12px"><button class="icon-btn light" data-a="cashDay" data-n="-1" aria-label="اليوم اللي قبله">${I.back(20)}</button>
      <input type="date" class="input" style="width:auto;height:42px;text-align:center;font-weight:800" data-ch="cashDate" value="${date}" max="${calToday()}" aria-label="اختار اليوم">
      <button class="icon-btn light" data-a="cashDay" data-n="1" aria-label="اليوم اللي بعده" ${date >= calToday() ? 'disabled' : ''}>${I.next(20)}</button></div>
    <div class="cashbox"><small>الكاش اللي المفروض في الإيد</small><b>${money(cash)}</b><span>كاش اتحصّل ${money(byM.cash || 0)} − مصاريف ${money(expT)}</span></div>
    <div class="grid2" style="margin-top:12px">${Object.entries(METHODS).map(([k, l]) => `<div class="kpi"><small>${l}</small><strong style="color:${byM[k] ? 'var(--g700)' : 'var(--muted)'}">${money(byM[k] || 0)}</strong></div>`).join('')}</div>
    <div class="grid2" style="margin-top:10px"><div class="kpi dark"><small>إجمالي المحصّل</small><strong>${money(total)}</strong></div><div class="kpi"><small>المصاريف</small><strong style="color:var(--red)">${money(expT)}</strong></div></div>
    <div class="card" style="margin-top:12px"><h3>الفلوس اللي دخلت (${pays.length})</h3>${pays.length ? pays.map(p => `<button class="kv cashrow" data-a="openBooking" data-id="${esc(p.bookingId)}"><span><b>${esc(bName(p.bookingId))}</b> <span class="small muted">· ${METHODS[p.method] || 'كاش'}${p.createdAtMs ? ' · ' + hm(p.createdAtMs) : ''}${p.createdByName ? ' · ' + esc(p.createdByName) : ''}</span></span>${amtTag(p.amount)}</button>`).join('') : '<div class="small muted">مفيش فلوس دخلت اليوم ده</div>'}</div>
    <div class="card"><h3>المصاريف (${exps.length})</h3>${exps.length ? exps.map(e => `<div class="kv"><span>${esc(e.category)}${e.note ? ` <span class="small muted">· ${esc(e.note)}</span>` : ''}</span><b style="color:var(--red)">${money(e.amount)}</b></div>`).join('') : '<div class="small muted">مفيش مصاريف اليوم ده</div>'}</div>
    <a class="btn block wa-big" style="margin-top:12px" target="_blank" rel="noopener" href="${waLink('', share)}">${I.wa(20)}ابعت ملخص الخزنة على واتساب</a>
  </div></div>`;
}
function repTabs() { return `<div class="seg" style="margin-bottom:12px">${[['reports', 'التقارير'], ['cash', 'خزنة اليوم']].map(([k, l]) => `<button data-a="go" data-v="${k}" aria-pressed="${S.view === k}">${l}</button>`).join('')}</div>`; }

// ===== التقرير الشهري PDF =====
function pdfSheet() {
  const ym = S.pdfMonth || calToday().slice(0, 7);
  const [y, m] = ym.split('-').map(Number);
  return `<div class="sheet-head"><h2>تقرير شهري PDF</h2><button class="icon-btn light" data-a="closeSheet" aria-label="قفل">${I.close(20)}</button></div>
  <div class="between" style="margin-bottom:14px"><button class="icon-btn light" data-a="pdfMonth" data-n="-1" aria-label="الشهر اللي فات">${I.back(20)}</button><b style="font-size:18px">${L.monthName(m - 1)} ${y}</b><button class="icon-btn light" data-a="pdfMonth" data-n="1" aria-label="الشهر الجاي">${I.next(20)}</button></div>
  <div class="small muted" style="margin-bottom:12px">هيفتحلك شاشة الطباعة. اختار منها «حفظ كـ PDF» (Save as PDF) عشان يتحفظ ملف تبعته أو تحتفظ بيه.</div>
  <button class="btn primary block" data-a="makePdf">${I.download()}اعمل التقرير</button>`;
}
function buildMonthReport(ym) {
  const [y, m] = ym.split('-').map(Number);
  const [from, to] = monthRange(ym);
  const s = S.settings;
  const bs = L.activeBookings(S.bookings).filter(b => b.date >= from && b.date <= to).sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
  const sum = L.periodSummary(from, to, S.bookings, S.payments, S.expenses);
  const pays = S.payments.filter(p => p.date >= from && p.date <= to);
  const byM = {}; pays.forEach(p => { byM[p.method || 'cash'] = (byM[p.method || 'cash'] || 0) + Number(p.amount || 0); });
  const exps = S.expenses.filter(e => e.date >= from && e.date <= to).sort((a, b) => a.date.localeCompare(b.date));
  const byC = {}; exps.forEach(e => { byC[e.category] = (byC[e.category] || 0) + Number(e.amount || 0); });
  const cancelled = S.bookings.filter(b => b.status === 'cancelled' && b.date >= from && b.date <= to).length;
  const mo = (n) => Math.round(Number(n) || 0).toLocaleString('en-US') + ' ' + esc(s.currency);
  const rows = bs.map((b, i) => { const ps = L.payState(b, S.payments); return `<tr><td>${i + 1}</td><td>${esc(L.fmtShortDate(b.date))}<br><small>${L.dayName(b.date)}</small></td><td>${L.fmtHour(b.start)} – ${L.fmtHour(b.start + b.hours)}</td><td>${esc(nameOf(b))}</td><td>${mo(ps.total)}</td><td>${mo(ps.paid)}</td><td class="${ps.remaining ? 'due' : ''}">${ps.remaining ? mo(ps.remaining) : '✓'}</td></tr>`; }).join('');
  const now = new Date();
  return `<div class="pr">
    <div class="pr-head"><div><h1>${esc(s.stadiumName)}</h1><div>تقرير شهر ${L.monthName(m - 1)} ${y}</div></div><div class="pr-logo">ش</div></div>
    <div class="pr-kpis">
      <div><small>عدد الحجوزات</small><b>${sum.count}</b></div><div><small>الساعات (نهار / ليل)</small><b>${sum.dayHours} / ${sum.nightHours}</b></div>
      <div><small>قيمة الحجوزات</small><b>${mo(sum.revenue)}</b></div><div><small>اتحصّل فعلاً</small><b>${mo(sum.collected)}</b></div>
      <div><small>المصاريف</small><b>${mo(sum.expenses)}</b></div><div class="net"><small>الصافي</small><b>${mo(sum.net)}</b></div>
      <div><small>لسه عند الناس</small><b>${mo(sum.remaining)}</b></div><div><small>حجوزات اتلغت</small><b>${cancelled}</b></div>
    </div>
    <div class="pr-two">
      <div><h2>التحصيل حسب طريقة الدفع</h2><table>${Object.entries(METHODS).map(([k, l]) => `<tr><td>${l}</td><td>${mo(byM[k] || 0)}</td></tr>`).join('')}</table></div>
      <div><h2>المصاريف حسب البند</h2><table>${Object.keys(byC).length ? Object.entries(byC).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${mo(v)}</td></tr>`).join('') : '<tr><td>مفيش مصاريف</td><td></td></tr>'}</table></div>
    </div>
    <h2>الحجوزات (${bs.length})</h2>
    <table class="pr-list"><thead><tr><th>#</th><th>التاريخ</th><th>الوقت</th><th>الاسم</th><th>الإجمالي</th><th>اتدفع</th><th>الباقي</th></tr></thead><tbody>${rows || '<tr><td colspan="7">مفيش حجوزات</td></tr>'}</tbody></table>
    <h2>المصاريف (${exps.length})</h2>
    <table class="pr-list"><thead><tr><th>التاريخ</th><th>البند</th><th>التفاصيل</th><th>المبلغ</th></tr></thead><tbody>${exps.map(e => `<tr><td>${esc(L.fmtShortDate(e.date))}</td><td>${esc(e.category)}</td><td>${esc(e.note || '')}</td><td>${mo(e.amount)}</td></tr>`).join('') || '<tr><td colspan="4">مفيش مصاريف</td></tr>'}</tbody></table>
    <div class="pr-foot">اتعمل من تطبيق ${esc(s.stadiumName)} · ${now.getDate()} ${L.monthName(now.getMonth())} ${now.getFullYear()}</div>
  </div>`;
}

function reportsView() {
  const [from, to] = reportRange();
  if (needsArchive(from) && S.arch.state === 'none') ensureArchive().catch(() => {});
  const sum = L.periodSummary(from, to, S.bookings, S.payments, S.expenses);
  const isYearish = S.rep === 'year' || S.rep === 'all' || String(S.rep).startsWith('y:');
  // أعمدة يومية
  let bars = '';
  if (S.rep !== 'today' && !isYearish) {
    const days = []; for (let d = from; d <= to; d = L.addDays(d, 1)) days.push(d);
    const vals = days.map(d => L.activeBookings(S.bookings).filter(b => b.date === d).reduce((t, b) => t + Number(b.total || 0), 0));
    const mx = Math.max(1, ...vals);
    bars = `<div class="card"><h3>إيراد كل يوم</h3><div class="bars">${days.map((d, i) => `<div title="${esc(L.fmtShortDate(d))}: ${money(vals[i])}"><span class="b ${d === today() ? 'today' : ''}" style="height:${Math.round(vals[i] / mx * 100)}%"></span>${days.length <= 10 || i % 5 === 0 ? `<small>${L.parseYmd(d).getDate()}</small>` : '<small>&nbsp;</small>'}</div>`).join('')}</div></div>`;
  }
  // كل السنين: ملخص كل سنة لوحدها — سنة معينة: ملخص كل شهر
  let table = '';
  if (S.rep === 'all' || String(S.rep).startsWith('y:') || S.rep === 'year') {
    const rows = S.rep === 'all'
      ? reportYears().map(y => ({ label: String(y), r: L.periodSummary(`${y}-01-01`, `${y}-12-31`, S.bookings, S.payments, S.expenses) }))
      : Array.from({ length: 12 }, (_, m) => { const ym = `${from.slice(0, 4)}-${String(m + 1).padStart(2, '0')}`; const [a, b] = monthRange(ym); return { label: L.monthName(m), r: L.periodSummary(a, b, S.bookings, S.payments, S.expenses) }; }).filter(x => x.r.count || x.r.collected || x.r.expenses);
    table = `<div class="card"><h3>${S.rep === 'all' ? 'كل سنة لوحدها' : 'كل شهر لوحده'}</h3>${rows.length ? rows.map(({ label, r }) => `<div class="kv"><span><b>${esc(label)}</b> · ${r.count} حجز<br><small class="muted">اتحصّل ${money(r.collected)} · مصاريف ${money(r.expenses)}</small></span><b style="color:${r.net < 0 ? 'var(--red)' : 'var(--g700)'}">${money(r.net)}</b></div>`).join('') : '<div class="small muted">مفيش بيانات</div>'}</div>`;
  }
  const due = L.activeBookings(S.bookings).map(b => ({ b, ps: L.payState(b, S.payments) })).filter(x => x.ps.remaining > 0 && bEndMs(x.b) <= Date.now()).sort((a, b) => b.b.date.localeCompare(a.b.date));
  const top = {};
  L.activeBookings(S.bookings).filter(b => b.date >= from && b.date <= to).forEach(b => { const k = keyOf(b); top[k] = top[k] || { n: 0, name: nameOf(b), vip: vipOf(b.customerId) }; top[k].n++; });
  const topList = Object.values(top).sort((a, b) => b.n - a.n).slice(0, 5);
  return `<div class="screen">${compactHero('التقارير', '', `<button class="icon-btn" data-a="openPdf" aria-label="تقرير شهري PDF">${I.download(20)}</button>`, 'goHome')}
  <div class="section">${repTabs()}
    <button class="pdf-cta" data-a="openPdf">${I.download(20)}<span>تقرير شهري PDF<small>كل حجوزات ومصاريف الشهر في ملف واحد</small></span></button>
    <div class="chips" style="margin-bottom:8px">${[['today', 'النهارده'], ['week', 'الأسبوع'], ['month', 'الشهر'], ['lastmonth', 'الشهر اللي فات'], ['year', 'السنة دي'], ['all', 'كل السنين']].map(([k, l]) => `<button class="chip" style="height:36px" data-a="rep" data-r="${k}" aria-pressed="${S.rep === k}">${l}</button>`).join('')}</div>
    <div class="chips" style="margin-bottom:12px">${reportYears().map(y => `<button class="chip" style="height:32px" data-a="rep" data-r="y:${y}" aria-pressed="${S.rep === 'y:' + y}">${y}</button>`).join('')}</div>
    ${needsArchive(from) ? archNote('حمّل البيانات القديمة') : ''}
    <div class="grid2">
      <div class="kpi"><small>قيمة الحجوزات</small><strong>${money(sum.revenue)}</strong></div>
      <div class="kpi"><small>اتحصّل فعلاً</small><strong style="color:var(--g700)">${money(sum.collected)}</strong></div>
      <div class="kpi"><small>المصاريف</small><strong style="color:var(--red)">${money(sum.expenses)}</strong></div>
      <div class="kpi dark"><small>الصافي</small><strong>${money(sum.net)}</strong></div>
      <div class="kpi"><small>عدد الحجوزات</small><strong>${sum.count}</strong></div>
      <div class="kpi"><small>الساعات (نهار / ليل)</small><strong>${sum.dayHours} / ${sum.nightHours}</strong></div>
    </div>
    <div style="height:12px"></div>${bars}${table}
    <div class="card"><h3>فلوس لسه ما اتدفعتش (${due.length})</h3>${S.arch.state !== 'done' ? `<div class="small muted" style="margin-bottom:6px">آخر ${LIVE_MONTHS} شهور — اختار «كل السنين» عشان تشوف الأقدم</div>` : ''}${due.length ? `<div class="list">${due.slice(0, 30).map(({ b, ps }) => `<button class="lrow" data-a="openBooking" data-id="${b.id}" style="padding:10px"><div class="grow"><div class="t" style="font-size:14px">${esc(nameOf(b))}</div><div class="s">${esc(L.fmtShortDate(b.date))}${b.date.slice(0, 4) !== calToday().slice(0, 4) ? ' ' + b.date.slice(0, 4) : ''} · ${L.fmtRange(b.start, b.hours)}</div></div><span class="badge unpaid">${money(ps.remaining)}</span></button>`).join('')}</div>` : '<div class="small muted">كله مدفوع 👌</div>'}</div>
    <div class="card"><h3>أكتر العملاء حجزاً</h3>${topList.length ? topList.map((t, i) => `<div class="kv"><span>${i + 1}. ${esc(t.name)}${t.vip ? ' <span class="star">★</span>' : ''}</span><b>${t.n} حجز</b></div>`).join('') : '<div class="small muted">مفيش بيانات للفترة دي</div>'}</div>
  </div></div>`;
}

// ===== الإعدادات =====
function notifPrefs() { return { ...S.settings.notify }; }
function hourSelect(id, val) { let o = ''; for (let h = 0; h < 24; h++) o += `<option value="${h}" ${Number(val) === h ? 'selected' : ''}>${L.fmtHour(h)}</option>`; return `<select id="${id}">${o}</select>`; }
function settingsView() {
  const s = S.settings, pr = notifPrefs();
  const perm = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
  const nt = [['upcoming', `قبل بداية الحجز بـ ${s.remindBefore} دقيقة`], ['ended', 'لما الحجز يخلص والملعب يفضى'], ['unpaid', 'مبالغ لسه ما اتدفعتش بعد الحجز'], ['team', 'حد من الفريق ضاف أو عدّل أو لغى حجز'], ['vip', 'حد بيحجز كتير وممكن يبقى مميز'], ['summary', 'ملخص امبارح (حجوزات وفلوس)']];
  return `<div class="screen">${compactHero('الإعدادات', '', '', 'goHome')}
  <div class="section">
  ${isAdmin() ? `<div class="card"><h3>أسعار الساعة</h3>
    <div class="price-box day"><div class="row" style="font-weight:800;margin-bottom:6px"><span style="color:var(--gold-deep)">${I.sun()}</span>النهار</div><div class="row">من ${hourSelect('sDayStart', s.dayStart)} لـ ${hourSelect('sDayEnd', s.dayEnd)} <input id="sDayPrice" inputmode="numeric" value="${esc(s.dayPrice)}" aria-label="سعر ساعة النهار"> ${esc(s.currency)}</div></div>
    <div class="price-box night"><div class="row" style="font-weight:800;margin-bottom:6px"><span style="color:var(--gold)">${I.moon()}</span>الليل بالإضاءة</div><div class="row">باقي الساعات <input id="sNightPrice" inputmode="numeric" value="${esc(s.nightPrice)}" aria-label="سعر ساعة الليل"> ${esc(s.currency)}</div></div>
    <div class="small muted">السعر ثابت لحد ما تغيّره، والحجوزات القديمة بتفضل بسعرها وقت الحجز.</div></div>
  <div class="card"><h3>مواعيد الملعب والحجز</h3>
    <div class="price-box day" style="background:var(--bg)"><div class="row">بيفتح ${hourSelect('sOpen', s.openHour)} ويقفل ${hourSelect('sClose', s.closeHour)}</div></div>
    <div class="flabel">مدة الحجز الافتراضية</div><div class="chips" style="margin:6px 0 12px">${[1, 2, 3].map(n => `<button class="chip" data-a="setDefHours" data-n="${n}" aria-pressed="${Number(s.defaultHours) === n}">${L.hoursLabel(n)}</button>`).join('')}</div>
    <div class="grid2"><div class="field"><label for="sVip">اقترح تضيفه للمميزين بعد (حجز)</label><input class="input" id="sVip" inputmode="numeric" value="${esc(s.vipThreshold)}"></div><div class="field"><label for="sRemind">تنبيه قبل الحجز (دقيقة)</label><input class="input" id="sRemind" inputmode="numeric" value="${esc(s.remindBefore)}"></div></div>
    <div class="grid2"><div class="field"><label for="sName">اسم الملعب</label><input class="input" id="sName" value="${esc(s.stadiumName)}"></div><div class="field"><label for="sCur">العملة</label><input class="input" id="sCur" value="${esc(s.currency)}"></div></div>
    <button class="btn primary block" data-a="saveSettings">حفظ الإعدادات</button></div>` : ''}
  <div class="card"><h3>التنبيهات</h3><div class="small muted" style="margin-bottom:6px">الاختيارات دي متشاركة بين كل الموبايلات. إشعارات الموبايل نفسها لازم تتفعّل على كل جهاز لوحده.</div>
    ${perm !== 'granted' && perm !== 'unsupported' ? `<button class="btn dark block" style="margin-bottom:8px" data-a="enableNotif">${I.bell(20)}تفعيل إشعارات الموبايل</button>` : perm === 'granted' ? '<div class="small" style="color:var(--g700);margin-bottom:4px">✓ إشعارات الموبايل شغالة</div>' : '<div class="small muted">الجهاز ده مش بيدعم الإشعارات</div>'}
    ${nt.map(([k, l]) => `<div class="sw-row"><span>${l}</span><button class="switch" role="switch" aria-checked="${!!pr[k]}" data-a="toggleNotif" data-k="${k}" aria-label="${l}"></button></div>`).join('')}
  </div>
  ${isAdmin() ? `<div class="card"><h3>بنود المصاريف</h3><div class="chips">${s.expenseCategories.map((c, i) => `<span class="chip" style="display:inline-flex;align-items:center;gap:6px">${esc(c)}<button data-a="delCat" data-i="${i}" aria-label="مسح ${esc(c)}" style="border:none;background:none;padding:0;color:var(--red);display:flex">${I.close(14)}</button></span>`).join('')}</div>
    <div class="row" style="margin-top:10px"><input class="input" id="newCat" placeholder="بند جديد"><button class="btn dark sm" data-a="addCat">إضافة</button></div></div>
  <div class="card"><h3>نسخة احتياطية</h3><div class="small muted" style="margin-bottom:8px">نزّل ملف فيه كل البيانات (حجوزات، عملاء، دفعات، مصاريف). البيانات المتمسحة بتتحفظ كمان في سلة المحذوفات على Firebase.</div><button class="btn ghost block" data-a="backup">${I.download()}تنزيل نسخة دلوقتي</button></div>` : ''}
  <div class="card"><h3>الدخول</h3><div class="field"><label for="devName">اسمك على الموبايل ده (بيظهر في النشاط)</label><div class="row"><input class="input" id="devName" value="${esc(S.me ? S.me.name : '')}"><button class="btn dark sm" data-a="saveDevName">حفظ</button></div></div><button class="btn danger block" data-a="logout">${I.logout()}خروج</button></div>
  <div class="small muted" style="text-align:center;margin:14px 0">ملعب الشوكا · إصدار ${VERSION}</div>
  </div></div>`;
}
// ===== التنبيهات =====
// المقروء متسجّل على Firebase، فلو قريت تنبيه على موبايل بيتعلّم مقروء على كل الأجهزة
function isRead(id) { return !!(S.reads && S.reads[id]); }
function markRead(ids) {
  S.reads = S.reads || {};
  const add = {};
  ids.forEach(i => { if (!S.reads[i]) { S.reads[i] = Date.now(); add[i] = S.reads[i]; } });
  if (!Object.keys(add).length) return;
  const all = Object.entries(S.reads);
  if (all.length > 400) { const keep = Object.fromEntries(all.sort((a, b) => b[1] - a[1]).slice(0, 300)); S.reads = keep; DB.replaceReads(keep).catch(() => {}); }
  else DB.markReads(add).catch(() => {});
}
function computeAlerts() {
  if (!S.me) return [];
  const s = S.settings, pr = notifPrefs(), now = Date.now(), out = [], td = today();
  const recent = L.activeBookings(S.bookings).filter(b => b.date >= L.addDays(td, -30) && b.date <= L.addDays(td, 1));
  recent.forEach(b => {
    const st = bStartMs(b), en = bEndMs(b), ps = L.payState(b, S.payments), nm = nameOf(b);
    if (pr.upcoming && st > now && st - now <= s.remindBefore * 60000) out.push({ id: `up_${b.id}_${b.date}_${b.start}`, kind: 'upcoming', at: st - s.remindBefore * 60000, title: `حجز ${nm} ${untilText(st - now)}`, sub: `${L.fmtRange(b.start, b.hours)} · ${ps.remaining > 0 ? 'باقي عليه ' + money(ps.remaining) : 'مدفوع'}`, bookingId: b.id });
    if (pr.ended && en <= now && now - en < 3 * 3600000) {
      const nextB = L.activeBookings(S.bookings).filter(x => x.date === b.date && x.start >= b.start + b.hours).sort((x, y) => x.start - y.start)[0];
      out.push({ id: `end_${b.id}_${b.date}_${b.start}`, kind: 'ended', at: en, title: `خلص حجز ${nm}`, sub: nextB && nextB.start === b.start + b.hours ? `بعده على طول: ${nameOf(nextB)}` : `الملعب فاضي ${nextB ? 'لحد ' + L.fmtHour(nextB.start) : 'دلوقتي'}`, bookingId: b.id });
    }
    if (pr.unpaid && en <= now && ps.remaining > 0) out.push({ id: `due_${b.id}`, kind: 'unpaid', at: en, title: `${nm} لسه عليه ${money(ps.remaining)}`, sub: `حجز ${L.fmtShortDate(b.date)} · ${L.fmtRange(b.start, b.hours)}`, bookingId: b.id });
  });
  S.activity.forEach(a => {
    if (!a.atMs || now - a.atMs > 3 * 86400000) return;
    if (a.type === 'vip') { if (pr.vip) out.push({ id: 'act_' + a.id, kind: 'vip', at: a.atMs, title: a.text, sub: a.detail || '', customerId: a.customerId, personKey: a.personKey }); return; }
    if (pr.team && a.by !== S.me.id) out.push({ id: 'act_' + a.id, kind: 'team', at: a.atMs, title: a.text, sub: '', bookingId: a.bookingId });
  });
  if (pr.summary) {
    const y = L.addDays(td, -1), sm = L.periodSummary(y, y, S.bookings, S.payments, S.expenses);
    const at = L.absToDate(td, s.openHour).getTime();
    if (at <= now) out.push({ id: 'sum_' + y, kind: 'summary', at, title: `ملخص يوم ${L.dayName(y)}`, sub: `${sm.count} حجوزات · اتحصّل ${money(sm.collected)} · مصاريف ${money(sm.expenses)}` });
  }
  return out.sort((a, b) => b.at - a.at);
}
const ALERT_ICON = { upcoming: ['var(--gold-bg)', 'var(--gold-text)', 'clock'], ended: ['var(--g100)', 'var(--g700)', 'check'], unpaid: ['var(--red-bg)', 'var(--red)', 'wallet'], team: ['var(--blue-bg)', 'var(--blue)', 'userPlus'], vip: ['var(--gold-bg)', 'var(--gold-text)', 'star'], summary: ['rgba(255,255,255,.14)', 'var(--gold)', 'chart'] };
function activityView() {
  const ic = { booking_new: ['var(--g100)', 'var(--g700)', 'plus'], booking_edit: ['var(--blue-bg)', 'var(--blue)', 'edit'], booking_cancel: ['var(--red-bg)', 'var(--red)', 'ban'], payment: ['var(--gold-bg)', 'var(--gold-text)', 'money'], expense: ['var(--red-bg)', 'var(--red)', 'wallet'], settings: ['var(--soft)', 'var(--muted)', 'gear'], vip: ['var(--gold-bg)', 'var(--gold-text)', 'star'], vip_add: ['var(--gold-bg)', 'var(--gold-text)', 'star'] };
  return S.activity.length ? S.activity.map(a => { const [bg, fg, i] = ic[a.type] || ['var(--soft)', 'var(--muted)', 'bell']; return `<button class="alert" ${a.bookingId ? `data-a="openBooking" data-id="${esc(a.bookingId)}"` : ''}><span class="ico" style="background:${bg};color:${fg}">${(I[i] || I.bell)(18)}</span><div style="flex:1;min-width:0"><div class="t" style="font-weight:600">${esc(a.text)}</div></div><time>${a.atMs ? agoText(a.atMs) : ''}</time></button>`; }).join('') : `<div class="empty">${I.list(40)}<div>لسه مفيش نشاط</div></div>`;
}
function alertsView() {
  if (S.alertTab === 'log') return `<div class="screen">${compactHero('التنبيهات', '', '', 'goHome')}<div class="section">${alertTabs()}<div class="list">${activityView()}</div></div></div>`;
  const al = S.alerts, td = L.parseYmd(calToday()).getTime();
  const todays = al.filter(a => a.at >= td), older = al.filter(a => a.at < td);
  const item = (a) => { const [bg, fg, ic] = ALERT_ICON[a.kind]; return `<button class="alert ${a.kind === 'summary' ? 'dark' : ''} ${isRead(a.id) ? '' : 'unread'}" data-a="openAlert" data-id="${esc(a.id)}"><span class="ico" style="background:${bg};color:${fg}">${I[ic](20)}</span><div style="flex:1;min-width:0"><div class="t">${esc(a.title)}</div>${a.sub ? `<div class="s">${esc(a.sub)}</div>` : ''}</div><time>${agoText(a.at)}</time></button>`; };
  return `<div class="screen">${compactHero('التنبيهات', '', al.length ? '<button class="link-btn" style="color:var(--gold)" data-a="readAll">تعليم الكل كمقروء</button>' : '', 'goHome')}
  <div class="section">${alertTabs()}<div class="list">
    ${todays.length ? '<div class="small muted" style="font-weight:800">النهارده</div>' + todays.map(item).join('') : ''}
    ${older.length ? '<div class="small muted" style="font-weight:800;margin-top:6px">قبل كده</div>' + older.map(item).join('') : ''}
    ${!al.length ? `<div class="empty">${I.bell(40)}<div>مفيش تنبيهات دلوقتي</div></div>` : ''}
  </div></div></div>`;
}

function alertTabs() { return `<div class="seg" style="margin-bottom:12px">${[['alerts', 'التنبيهات'], ['log', 'كل النشاط']].map(([k, l]) => `<button data-a="alertTab" data-t="${k}" aria-pressed="${(S.alertTab || 'alerts') === k}">${l}</button>`).join('')}</div>`; }
let firstAlertPass = true;
function tickAlerts() {
  const prevUnread = S.alerts.filter(a => !isRead(a.id)).length;
  S.alerts = computeAlerts();
  const notified = new Set(ls.get('notified', []));
  const fresh = S.alerts.filter(a => !notified.has(a.id));
  fresh.forEach(a => {
    notified.add(a.id);
    // أول ما التطبيق يفتح منبعتش تنبيهات قديمة على الموبايل غير الحجوزات الجاية
    if (firstAlertPass && a.kind !== 'upcoming') return;
    if (Date.now() - a.at > 30 * 60000 && a.kind !== 'unpaid') return;
    systemNotify(a);
  });
  firstAlertPass = false;
  ls.set('notified', [...notified].slice(-500));
  const unread = S.alerts.filter(a => !isRead(a.id)).length;
  if (unread !== prevUnread || S.view === 'alerts' || S.view === 'home') { if (!S.nb && !isTyping()) render(); }
}
function isTyping() { const a = document.activeElement; return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && root.contains(a); }
function systemNotify(a) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted' || !navigator.serviceWorker) return;
  navigator.serviceWorker.ready.then(reg => reg.showNotification(a.title, { body: a.sub || '', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: a.id, dir: 'rtl', lang: 'ar', data: { bookingId: a.bookingId || null } })).catch(() => {});
}

// ===== الشيتات =====
function sheetHTML() {
  const sh = S.sheet;
  if (sh.type === 'booking') return bookingSheet(sh.id);
  if (sh.type === 'booked') return bookedSheet(sh.id);
  if (sh.type === 'pdf') return pdfSheet();
  if (sh.type === 'customer') return customerSheet(sh.id);
  if (sh.type === 'person') return personSheet(sh.key);
  if (sh.type === 'addCustomer') return addCustomerSheet();
  if (sh.type === 'expense') return expenseSheet(sh.id);
  return '';
}

// ===== الأحداث =====
const val = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
const A = {
  sheetBg: (d, el, e) => { if (e.target === el) closeSheet(); },
  closeSheet: () => closeSheet(),
  pickDate: (d) => { const el = document.getElementById(d.t); if (!el) return; try { el.showPicker(); } catch (e) { el.focus(); el.click(); } },
  go: (d) => { S.view = d.v; S.nb = null; window.scrollTo(0, 0); render(); },
  goHome: () => { S.view = 'home'; window.scrollTo(0, 0); render(); },
  setDate: (d) => { S.date = d.d; render(); centerStrip('setDate'); },
  homeMode: (d) => { S.homeMode = d.m; S.calMonth = null; render(); if (d.m === 'day') centerStrip('setDate', true); },
  pickDay: (d) => { S.date = d.d; S.homeMode = 'day'; render(); centerStrip('setDate', true); },
  calMonth: (d) => { S.calMonth = shiftMonth(S.calMonth || (S.date || today()).slice(0, 7), Number(d.n)); render(); },
  nbDur: (d) => {
    const nb = S.nb, n = Number(d.n), r = L.opRange(S.settings);
    if (nb.mStart == null) { const td = today(); const f = L.findNextFree(nb.date, nb.date === td ? nowAbsFor(td) : r.start, n, nbOthers(), S.settings, 1); nb.mStart = f && f.date === nb.date ? f.start : r.start; }
    nb.mEnd = Math.min(r.end, nb.mStart + n); render();
  },
  bkFilter: (d) => { S.bkFilter = d.f; render(); },
  nbMode: (d) => { const nb = S.nb; const rg = nbRange(); nb.mode = d.m; if (d.m === 'manual' && rg) { nb.mStart = rg.start; nb.mEnd = rg.start + rg.hours; } if (d.m === 'grid') { nb.sel = rg && !(rg.start % 1) && !(rg.hours % 1) ? Array.from({ length: rg.hours }, (_, i) => rg.start + i) : []; } render(); },
  newBooking: () => startNb({}),
  newAt: (d) => startNb({ date: d.date, start: Number(d.start), hours: Number(d.hours) }),
  openBooking: (d) => openSheet({ type: 'booking', id: d.id, live: true, amt: null, method: 'cash' }),

  nbCancel: () => { S.nb = null; render(); },
  nbBack: () => { captureNb(); S.nb.step = 1; render(); },
  nbDate: (d) => { S.nb.date = d.d; S.nb.sel = []; S.nb.mStart = S.nb.mEnd = null; render(); centerStrip('nbDate'); },
  nbFindHours: (d) => { S.nb.findHours = Number(d.n); render(); },
  nbPickFree: (d) => { const nb = S.nb; nb.date = d.date; nbSetRange(Number(d.start), Number(d.hours)); render(); centerStrip('nbDate', true); },
  nbSlot: (d) => {
    const nb = S.nb, h = Number(d.h), s = S.settings;
    const ex = nbEditing();
    const others = ex ? S.bookings.filter(b => b.id !== ex.id) : S.bookings;
    const free = (x) => L.isFree(nb.date, x, 1, others, s);
    const sel = nb.sel.slice().sort((a, b) => a - b);
    const mn = sel[0], mx = sel[sel.length - 1];
    if (!sel.length || h < mn - 1 || h > mx + 1) {
      const block = []; for (let i = 0; i < s.defaultHours; i++) { if (free(h + i)) block.push(h + i); else break; }
      nb.sel = block.length ? block : [h];
    } else if (h === mn - 1 || h === mx + 1) nb.sel = [...sel, h];
    else if ((h === mn || h === mx) && sel.length > 1) nb.sel = sel.filter(x => x !== h);
    else if (sel.length === 1 && h === mn) nb.sel = [];
    else nb.sel = [h];
    render();
  },
  nbNext: () => { const rg = nbRange(); if (rg && isPastSlot(S.nb.date, rg.start)) return toast('مينفعش تحجز في وقت فات', true); if (!rg || !L.isFree(S.nb.date, rg.start, rg.hours, nbOthers(), S.settings)) return toast('الوقت ده مش فاضي', true); S.nb.step = 2; window.scrollTo(0, 0); render(); },
  nbCust: (d) => { captureNb(); const nb = S.nb; if (nb.customerId === d.id) { nb.customerId = null; nb.cName = ''; nb.cPhone = ''; } else { const c = custById(d.id); nb.customerId = d.id; nb.cName = c ? c.name : ''; nb.cPhone = c ? (c.phone || '') : ''; nb.saveVip = false; } render(); },
  nbSaveVip: () => { captureNb(); S.nb.saveVip = !S.nb.saveVip; render(); },
  nbPay: (d) => { captureNb(); S.nb.payMode = d.m; render(); },
  nbAmount: (d) => { captureNb(); S.nb.amount = d.v === 'other' ? 'other' : Number(d.v); render(); if (d.v === 'other') setTimeout(() => { const el = document.getElementById('nbAmountOther'); if (el) el.focus(); }, 30); },
  nbMethod: (d) => { captureNb(); S.nb.method = d.m; render(); },
  nbManual: () => { captureNb(); S.nb.manual = !S.nb.manual; if (S.nb.manual && !S.nb.manualTotal) S.nb.manualTotal = String(L.sumBreakdown(nbPricing().breakdown)); render(); },
  nbSave: (d, el) => nbSave(el),

  payAmt: (d) => { S.sheet.amt = d.v === 'other' ? 'other' : Number(d.v); renderSheet(); if (d.v === 'other') setTimeout(() => { const el = document.getElementById('payOther'); if (el) el.focus(); }, 30); },
  payMethod: (d) => { const o = document.getElementById('payOther'); const keep = o ? o.value : ''; S.sheet.method = d.m; renderSheet(); const n = document.getElementById('payOther'); if (n) n.value = keep; },
  addPayment: async (d, el) => {
    const b = S.bookings.find(x => x.id === d.id); if (!b) return;
    const ps = L.payState(b, S.payments);
    const amt = S.sheet.amt === 'other' ? Number(val('payOther')) : Number(S.sheet.amt);
    if (!amt || amt <= 0) return toast('اختار أو اكتب المبلغ', true);
    if (amt > ps.remaining) return toast(`المبلغ أكبر من الباقي (${money(ps.remaining)})`, true);
    // بيظهر على طول، والرفع للسيرفر بيكمل في الخلفية
    DB.addPayment(S.me, { bookingId: b.id, customerId: b.customerId, amount: amt, method: S.sheet.method || 'cash', date: calToday(), note: amt === ps.remaining ? 'تكملة الحساب' : 'دفعة' }).catch(e => toast(errMsg(e), true));
    DB.logActivity(S.me, 'payment', `${S.me.name} سجّل دفعة ${money(amt)} من ${nameOf(b)}`, { bookingId: b.id });
    S.sheet.amt = null; toast('اتسجلت الدفعة');
  },
  delPayment: async (d) => {
    const p = S.payments.find(x => x.id === d.id); if (!p) return;
    if (!confirm(`مسح الدفعة ${money(p.amount)}؟`)) return;
    try { await DB.deletePayment(S.me, p); toast('اتمسحت الدفعة'); } catch (e) { toast(errMsg(e), true); }
  },
  editBooking: (d) => { const b = S.bookings.find(x => x.id === d.id); if (b) startNb({ edit: b }); },
  editBookingData: (d) => { const b = S.bookings.find(x => x.id === d.id); if (b) startNb({ edit: b, dataOnly: true }); },
  cancelBooking: async (d) => {
    const b = S.bookings.find(x => x.id === d.id); if (!b) return;
    const reason = prompt(`إلغاء حجز ${nameOf(b)}؟\nاكتب السبب (اختياري):`, '');
    if (reason === null) return;
    DB.cancelBooking(S.me, b, reason).catch(e => toast(errMsg(e), true));
    DB.logActivity(S.me, 'booking_cancel', `${S.me.name} لغى حجز ${nameOf(b)} · ${L.fmtShortDate(b.date)} ${L.fmtRange(b.start, b.hours)}`, { bookingId: b.id });
    toast('اتلغى الحجز والميعاد بقى فاضي');
  },
  deleteBooking: async (d) => {
    const b = S.bookings.find(x => x.id === d.id); if (!b) return;
    if (!confirm(`مسح حجز ${nameOf(b)} نهائياً مع دفعاته؟\n(هيتحفظ نسخة في سلة المحذوفات)`)) return;
    try { await DB.deleteBooking(S.me, b, S.payments.filter(p => p.bookingId === b.id)); closeSheet(); toast('اتمسح الحجز'); } catch (e) { toast(errMsg(e), true); }
  },

  custFilter: (d) => { S.custFilter = d.f; render(); },
  openCustomer: (d) => openSheet({ type: 'customer', id: d.id, live: false }),
  addCustomer: () => openSheet({ type: 'addCustomer' }),
  createCustomer: async (d, el) => {
    const name = val('acName'), phone = val('acPhone');
    if (!name) return toast('اكتب الاسم', true);
    el.disabled = true;
    try { const id = await saveAsVip(name, phone); const k = normPhone(phone) ? 'p:' + normPhone(phone) : 'n:' + name; const ids = S.bookings.filter(b => keyOf(b) === k).map(b => b.id); if (ids.length) await DB.linkBookings(S.me, ids, id); openSheet({ type: 'customer', id }); toast('اتضاف للمميزين ★'); } catch (e) { el.disabled = false; toast(errMsg(e), true); }
  },
  saveCustomer: async (d) => {
    const name = val('cName'); if (!name) return toast('الاسم مينفعش يبقى فاضي', true);
    DB.updateCustomer(S.me, d.id, { name, phone: val('cPhone'), notes: val('cNotes') }).catch(e => toast(errMsg(e), true)); toast('اتحفظ');
  },
  unVip: async (d) => {
    const c = custById(d.id); if (!c || !confirm(`تشيل ${c.name} من المميزين؟\n(حجوزاته القديمة هتفضل زي ما هي)`)) return;
    try { await DB.updateCustomer(S.me, c.id, { vipManual: false }); closeSheet(); toast('اتشال من المميزين'); } catch (e) { toast(errMsg(e), true); }
  },
  openPerson: (d) => openSheet({ type: 'person', key: d.k, live: true }),
  newForPerson: (d) => { const g = peopleGroups().find(x => x.key === d.k); startNb(g ? { name: g.name, phone: g.phone } : {}); },
  makeVip: async (d, el) => {
    const g = peopleGroups().find(x => x.key === d.k); if (!g) return;
    el.disabled = true;
    try {
      const id = await saveAsVip(g.name, g.phone);
      await DB.linkBookings(S.me, S.bookings.filter(b => keyOf(b) === d.k).map(b => b.id), id);
      DB.logActivity(S.me, 'vip_add', `${S.me.name} ضاف ${g.name} للمميزين ★`, { customerId: id });
      openSheet({ type: 'customer', id }); toast('اتضاف للمميزين ★');
    } catch (e) { el.disabled = false; toast(errMsg(e), true); }
  },
  newForCustomer: (d) => startNb({ customerId: d.id }),
  deleteCustomer: async (d) => {
    const c = custById(d.id); if (!c || !confirm(`مسح ${c.name}؟`)) return;
    try { await DB.deleteCustomer(S.me, c); closeSheet(); toast('اتمسح'); } catch (e) { toast(errMsg(e), true); }
  },

  qeCat: (d) => { S.qe = S.qe || {}; S.qe.cat = d.c; render(); },
  qeSave: async (d, el) => {
    const q = S.qe || {};
    const amount = Number(q.amount), date = q.date || calToday();
    if (!amount || amount <= 0) { toast('اكتب المبلغ', true); const a = document.getElementById('qeAmount'); if (a) a.focus(); return; }
    DB.addExpense(S.me, { amount, date, note: (q.note || '').trim(), category: q.cat }).catch(e => toast(errMsg(e), true));
    DB.logActivity(S.me, 'expense', `${S.me.name} سجّل مصروف ${q.cat} ${money(amount)}`);
    S.qe = { cat: q.cat }; S.expMonth = date.slice(0, 7); render(); toast('اتسجل المصروف');
  },
  expMonth: (d) => { S.expMonth = shiftMonth(S.expMonth || calToday().slice(0, 7), Number(d.n)); render(); },
  addExpense: () => openSheet({ type: 'expense', id: null }),
  openExpense: (d) => openSheet({ type: 'expense', id: d.id }),
  expCat: (d) => { const keep = { a: val('exAmount'), dt: val('exDate'), n: val('exNote') }; S.sheet.cat = d.c; renderSheet(); document.getElementById('exAmount').value = keep.a; document.getElementById('exDate').value = keep.dt; document.getElementById('exNote').value = keep.n; },
  saveExpense: async (d, el) => {
    const e = d.id ? S.expenses.find(x => x.id === d.id) : null;
    const amount = Number(val('exAmount')), date = val('exDate'), note = val('exNote');
    const category = S.sheet.cat || (e ? e.category : S.settings.expenseCategories[0]);
    if (!amount || amount <= 0) return toast('اكتب المبلغ', true);
    if (!date) return toast('اختار التاريخ', true);
    el.disabled = true;
    try {
      if (e) await DB.updateExpense(S.me, e.id, { amount, date, note, category });
      else { await DB.addExpense(S.me, { amount, date, note, category }); DB.logActivity(S.me, 'expense', `${S.me.name} سجّل مصروف ${category} ${money(amount)}`); }
      closeSheet(); toast('اتحفظ المصروف');
    } catch (err) { el.disabled = false; toast(errMsg(err), true); }
  },
  deleteExpense: async (d) => {
    const e = S.expenses.find(x => x.id === d.id); if (!e || !confirm('مسح المصروف ده؟')) return;
    try { await DB.deleteExpense(S.me, e); closeSheet(); toast('اتمسح'); } catch (err) { toast(errMsg(err), true); }
  },

  rep: (d) => { S.rep = d.r; render(); },

  setDefHours: async (d) => { try { await DB.saveSettings(S.me, { defaultHours: Number(d.n) }); } catch (e) { toast(errMsg(e), true); } },
  saveSettings: async (d, el) => {
    const num = (id) => Number(val(id));
    const patch = {
      dayStart: num('sDayStart'), dayEnd: num('sDayEnd'), dayPrice: num('sDayPrice'), nightPrice: num('sNightPrice'),
      openHour: num('sOpen'), closeHour: num('sClose'), vipThreshold: Math.max(1, num('sVip') || 5), remindBefore: Math.max(5, num('sRemind') || 30),
      stadiumName: val('sName') || 'ملعب الشوكا', currency: val('sCur') || 'ج',
    };
    if (patch.dayStart === patch.dayEnd) return toast('بداية النهار ونهايته مينفعش يبقوا نفس الساعة', true);
    if (patch.openHour === patch.closeHour) return toast('وقت الفتح والقفل مينفعش يبقوا نفس الساعة', true);
    if (!(patch.dayPrice >= 0) || !(patch.nightPrice >= 0)) return toast('اكتب الأسعار صح', true);
    DB.saveSettings(S.me, patch).catch(e => toast(errMsg(e), true));
    DB.logActivity(S.me, 'settings', `${S.me.name} غيّر الإعدادات (نهار ${patch.dayPrice} · ليل ${patch.nightPrice})`);
    toast('اتحفظت الإعدادات');
  },
  enableNotif: async () => {
    try { const r = await Notification.requestPermission(); if (r === 'granted') { toast('اتفعلت الإشعارات ✓'); systemNotify({ id: 'test', title: 'ملعب الشوكا', sub: 'الإشعارات شغالة 👌' }); } else toast('الإشعارات اترفضت — فعّلها من إعدادات المتصفح', true); } catch (e) { toast('الجهاز ده مش بيدعم الإشعارات', true); }
    render();
  },
  toggleNotif: (d) => { const n = { ...notifPrefs(), [d.k]: !notifPrefs()[d.k] }; S.settings.notify = n; S.alerts = computeAlerts(); render(); DB.saveSettings(S.me, { notify: n }).catch(e => toast(errMsg(e), true)); },
  addCat: async () => { const c = val('newCat'); if (!c) return; const list = [...new Set([...S.settings.expenseCategories, c])]; try { await DB.saveSettings(S.me, { expenseCategories: list }); } catch (e) { toast(errMsg(e), true); } },
  delCat: async (d) => { const list = S.settings.expenseCategories.filter((_, i) => i !== Number(d.i)); if (!list.length) return toast('لازم يفضل بند واحد على الأقل', true); try { await DB.saveSettings(S.me, { expenseCategories: list }); } catch (e) { toast(errMsg(e), true); } },
  loadArchive: () => { ensureArchive().catch(() => {}); render(); if (S.sheet) renderSheet(); },
  backup: async () => {
    try { toast('بيجهّز النسخة بكل السنين...'); await ensureArchive(); } catch (e) { return; }
    const data = { app: 'shouka', version: VERSION, exportedAt: new Date().toISOString(), settings: S.settings, customers: S.customers, bookings: S.bookings, payments: S.payments, expenses: S.expenses };
    const blob = new Blob([JSON.stringify(data, (k, v) => (v && typeof v === 'object' && typeof v.toDate === 'function' ? v.toDate().toISOString() : v), 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `shouka-backup-${calToday()}.json`; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  },
  saveDevName: () => { const n = val('devName'); if (!n) return toast('اكتب اسمك', true); ls.set('deviceName', n); S.me.name = n; render(); toast('اتحفظ'); },
  logout: async () => { if (!confirm('تخرج من التطبيق؟')) return; await DB.logout(); },

  openAlert: (d) => {
    const a = S.alerts.find(x => x.id === d.id); if (!a) return;
    markRead([a.id]); render();
    if (a.bookingId && S.bookings.some(b => b.id === a.bookingId)) openSheet({ type: 'booking', id: a.bookingId, live: true, amt: null, method: 'cash' });
    else if (a.personKey && peopleGroups().some(g => g.key === a.personKey)) openSheet({ type: 'person', key: a.personKey, live: true });
    else if (a.customerId && custById(a.customerId)) openSheet({ type: 'customer', id: a.customerId });
  },
  alertTab: (d) => { S.alertTab = d.t; render(); },
  cashDay: (d) => { const cur = S.cashDate || calToday(); const n = L.addDays(cur, Number(d.n)); if (n > calToday()) return; S.cashDate = n; if (needsArchive(n)) ensureArchive().catch(() => {}); render(); },
  openPdf: () => openSheet({ type: 'pdf' }),
  pdfMonth: (d) => { S.pdfMonth = shiftMonth(S.pdfMonth || calToday().slice(0, 7), Number(d.n)); renderSheet(); },
  makePdf: async (d, el) => {
    const ym = S.pdfMonth || calToday().slice(0, 7);
    if (needsArchive(monthRange(ym)[0])) { el.disabled = true; el.textContent = 'بيجيب بيانات الشهر...'; try { await ensureArchive(); } catch (e) { el.disabled = false; return; } }
    let pr = document.getElementById('print-root');
    if (!pr) { pr = document.createElement('div'); pr.id = 'print-root'; document.body.appendChild(pr); }
    pr.innerHTML = buildMonthReport(ym);
    closeSheet();
    const old = document.title; document.title = `تقرير ${S.settings.stadiumName} ${ym}`;
    setTimeout(() => { window.print(); setTimeout(() => { document.title = old; }, 1000); }, 150);
  },
  closeSheetSoon: () => { setTimeout(closeSheet, 400); },
  readAll: () => { markRead(S.alerts.map(a => a.id)); render(); },
};

const IN = {
  bkQ: (v) => { S.bkQ = v; render(); },
  qe: (v, el) => { S.qe = S.qe || {}; S.qe[el.dataset.k] = v; },
  nbName: () => { captureNb(); render(); },
  nbPhone: () => { captureNb(); render(); },
  custQ: (v) => { S.custQ = v; render(); },
};
const CH = {
  cashDate: (v) => { if (v) { S.cashDate = v > calToday() ? calToday() : v; if (needsArchive(S.cashDate)) ensureArchive().catch(() => {}); render(); } },
  nbDate: (v) => { if (v) { S.nb.date = v; S.nb.sel = []; S.nb.mStart = S.nb.mEnd = null; render(); centerStrip('nbDate', true); } },
  nbFrom: (v) => { const nb = S.nb; nb.mStart = v === '' ? null : Number(v); if (nb.mStart != null && (nb.mEnd == null || nb.mEnd <= nb.mStart)) { const r = L.opRange(S.settings); nb.mEnd = Math.min(r.end, nb.mStart + Number(S.settings.defaultHours || 2)); } render(); },
  nbTo: (v) => { S.nb.mEnd = v === '' ? null : Number(v); render(); },
};

function centerStrip(action, force) {
  const strip = document.getElementById('strip-' + action);
  const sel = strip && strip.querySelector('[aria-pressed="true"]');
  if (!sel) return;
  const a = strip.getBoundingClientRect(), b = sel.getBoundingClientRect();
  if (force || b.left < a.left + 20 || b.right > a.right - 20) sel.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'auto' });
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-a]');
  if (!el || el.disabled) return;
  const fn = A[el.dataset.a];
  if (fn) {
    if (el.tagName === 'A' && el.getAttribute('href') && !el.getAttribute('href').startsWith('#')) return;
    e.preventDefault();
    const sel = Object.entries(el.dataset).map(([k, v]) => `[data-${k.replace(/[A-Z]/g, m => '-' + m.toLowerCase())}="${CSS.escape(v)}"]`).join('');
    const r = fn(el.dataset, el, e);
    // حركة خفيفة للزرار اللي اتداس عليه بس
    if (el.dataset.a !== 'sheetBg') requestAnimationFrame(() => { const n = document.querySelector(sel); if (n) { n.classList.remove('tap-pop'); void n.offsetWidth; n.classList.add('tap-pop'); } });
    return r;
  }
});
document.addEventListener('input', (e) => { const el = e.target.closest('[data-in]'); if (el && IN[el.dataset.in]) IN[el.dataset.in](el.value, el); });
document.addEventListener('change', (e) => { const el = e.target.closest('[data-ch]'); if (el && CH[el.dataset.ch]) CH[el.dataset.ch](el.value, el); });
document.addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-form]'); if (!f) return;
  e.preventDefault();
  const u = val('lgUser');
  if (!DB.validUsername(u)) return toast('اكتب اسم المستخدم', true);
  const btn = document.getElementById('lgBtn'); btn.disabled = true;
  // لازم الاسم يتحفظ قبل الدخول، عشان Firebase بيبلّغ بالدخول على طول
  ls.set('username', DB.cleanUser(u));
  ls.set('deviceName', val('lgName'));
  try { await DB.enter(u); }
  catch (err) { ls.set('username', ''); btn.disabled = false; toast(err.code === 'wrong-user' ? 'اسم المستخدم غلط' : errMsg(err), true); }
});
window.addEventListener('online', () => { S.online = true; render(); });
window.addEventListener('offline', () => { S.online = false; render(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.sheet) closeSheet(); });

// ===== التشغيل =====
let alertTimer;
function stopData() { if (S.unsub) { S.unsub(); S.unsub = null; } clearInterval(alertTimer); }
function startData() {
  stopData();
  let first = true;
  const changed = () => { S.alerts = computeAlerts(); if (S.nb) { if (S.nb.step === 1) render(); } else if (!isTyping() || S.view === 'customers') render(); if (S.sheet && S.sheet.live) renderSheet(); };
  S.unsub = DB.listenAll({
    bookings: (l) => { S.live.bookings = l; mergeData(); changed(); },
    customers: (l) => { S.customers = l; changed(); },
    payments: (l) => { S.live.payments = l; mergeData(); changed(); },
    expenses: (l) => { S.live.expenses = l; mergeData(); changed(); },
    activity: (l) => { S.activity = l; tickAlerts(); },
    reads: (m) => { S.reads = m; const prev = S._unread; S.alerts = computeAlerts(); S._unread = S.alerts.filter(a => !isRead(a.id)).length; if (prev !== S._unread && !S.nb && !isTyping()) render(); },
    settings: (d) => { S.settings = L.withDefaults(d); if (first) { first = false; S.date = S.date || today(); } changed(); },
    error: (k, err) => { console.warn(k, err); if (String(err.code).includes('permission')) toast('معندكش صلاحية تشوف ' + k, true); },
  }, S.win);
  alertTimer = setInterval(tickAlerts, 30000);
}

async function boot() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (!DB.configured) { S.phase = 'noconfig'; render(); return; }
  render();
  // مهم: منحمّلش أي بيانات غير بعد ما Firebase Auth يأكد الدخول
  DB.onAuth(async (user) => {
    if (!user) {
      stopData(); S.me = null; S.sheet = null; S.arch = { state: 'none', bookings: [], payments: [], expenses: [] }; archPromise = null; S.live = { bookings: [], payments: [], expenses: [] }; mergeData(); S.nb = null; renderSheet();
      try { S.setupDone = !!(await DB.getSetup()); } catch (e) { S.setupDone = true; }
      S.phase = 'login'; render(); return;
    }
    // مهم: منحمّلش أي بيانات غير بعد ما Firebase Auth يأكد الدخول
    const name = ls.get('username', '');
    if (!name) { await DB.logout(); return; }
    S.me = { id: user.uid, name: ls.get('deviceName', '') || name, role: 'admin' };
    S.phase = 'app'; S.view = 'home'; S.date = today();
    render(); startData();
  });
}

// فتح من إشعار
navigator.serviceWorker && navigator.serviceWorker.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'open-booking' && e.data.bookingId && S.me) openSheet({ type: 'booking', id: e.data.bookingId, live: true, amt: null, method: 'cash' });
});

boot();

// للاختبار فقط
window.__shouka = { S, render, computeAlerts };
