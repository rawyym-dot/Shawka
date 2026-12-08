// ملعب الشوكا — منطق الحسابات (بدون أي اعتماد على Firebase أو الواجهة)

export const DEFAULT_SETTINGS = {
  openHour: 8,          // الملعب بيفتح الساعة 8 الصبح
  closeHour: 3,         // وبيقفل 3 الفجر (لو أقل من وقت الفتح يبقى بعد نص الليل)
  dayStart: 8,          // النهار من
  dayEnd: 17,           // لحد (الليل بيبدأ من هنا)
  dayPrice: 200,
  nightPrice: 300,
  defaultHours: 2,
  vipThreshold: 5,
  currency: 'ج',
  remindBefore: 30,     // دقائق
  notify: { upcoming: true, ended: true, unpaid: true, team: true, summary: false, vip: true },
  expenseCategories: ['كهرباء', 'مياه', 'صيانة', 'عمال', 'نجيلة وزراعة', 'كور ومستلزمات', 'أخرى'],
  stadiumName: 'ملعب الشوكا',
};

export function withDefaults(s) {
  const out = { ...DEFAULT_SETTINGS, ...(s || {}) };
  out.notify = { ...DEFAULT_SETTINGS.notify, ...((s && s.notify) || {}) };
  if (!Array.isArray(out.expenseCategories) || !out.expenseCategories.length) out.expenseCategories = DEFAULT_SETTINGS.expenseCategories.slice();
  return out;
}

// نطاق ساعات التشغيل كساعات مطلقة من نص ليل يوم التشغيل (ممكن تعدي 24)
export function opRange(s) {
  const start = s.openHour;
  let end = s.closeHour;
  if (end <= start) end += 24;
  return { start, end };
}

// ساعة نهار ولا ليل
export function periodOf(absHour, s) {
  const h = ((absHour % 24) + 24) % 24;
  const a = s.dayStart, b = s.dayEnd;
  const inDay = a <= b ? (h >= a && h < b) : (h >= a || h < b);
  return inDay ? 'day' : 'night';
}

export function priceHours(start, hours, s) {
  const out = [];
  for (let i = 0; i < hours; i++) {
    const h = start + i;
    const period = periodOf(h, s);
    out.push({ h, period, price: period === 'day' ? Number(s.dayPrice) : Number(s.nightPrice) });
  }
  return out;
}

export function sumBreakdown(br) { return br.reduce((t, x) => t + Number(x.price || 0), 0); }

// تجميع التفصيل: ساعة نهار × 2 ...
export function summarizeBreakdown(br) {
  const g = {};
  br.forEach(x => {
    const k = x.period + '|' + x.price;
    g[k] = g[k] || { period: x.period, price: x.price, count: 0, from: x.h, to: x.h + 1 };
    g[k].count++; g[k].to = x.h + 1;
  });
  return Object.values(g);
}

// ===== تواريخ =====
export function ymd(d) {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}
export function parseYmd(str) { const [y, m, d] = str.split('-').map(Number); return new Date(y, m - 1, d); }
export function addDays(str, n) { const d = parseYmd(str); d.setDate(d.getDate() + n); return ymd(d); }

// يوم التشغيل الحالي: لو الساعة 1 بالليل والملعب بيقفل 3 يبقى لسه يوم امبارح
export function operatingDate(now, s) {
  const r = opRange(s);
  const d = new Date(now);
  if (r.end > 24 && d.getHours() < (r.end - 24) && d.getHours() < s.openHour) d.setDate(d.getDate() - 1);
  return ymd(d);
}

// الساعة المطلقة الحالية بالنسبة ليوم تشغيل معين
export function nowAbs(now, dateStr) {
  const base = parseYmd(dateStr);
  return (now - base) / 3600000;
}

export function absToDate(dateStr, abs) {
  const d = parseYmd(dateStr);
  d.setTime(d.getTime() + abs * 3600000);
  return d;
}

const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
export function dayName(str) { return DAYS[parseYmd(str).getDay()]; }
export function monthName(m) { return MONTHS[m]; }
export function fmtDate(str) { const d = parseYmd(str); return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`; }
export function fmtShortDate(str) { const d = parseYmd(str); return `${d.getDate()} ${MONTHS[d.getMonth()]}`; }

export function fmtHour(abs, withSuffix = true) {
  const h = ((Math.floor(abs) % 24) + 24) % 24;
  const min = Math.round((abs - Math.floor(abs)) * 60);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const suf = h < 12 ? 'ص' : 'م';
  return `${h12}:${String(min).padStart(2, '0')}${withSuffix ? ' ' + suf : ''}`;
}
export function fmtRange(start, hours) { return `${fmtHour(start)} – ${fmtHour(start + hours)}`; }
export function hoursLabel(n) { return n === 1 ? 'ساعة' : n === 2 ? 'ساعتين' : n <= 10 ? `${n} ساعات` : `${n} ساعة`; }

export function money(n, s) {
  const v = Math.round(Number(n) || 0);
  return v.toLocaleString('en-US') + ' ' + (s ? s.currency : 'ج');
}

// ===== الحجوزات والساعات =====
export function activeBookings(bookings) { return bookings.filter(b => b.status !== 'cancelled'); }

// كل ساعات يوم: [{h, booking|null}]
export function daySlots(dateStr, bookings, s) {
  const r = opRange(s);
  const list = activeBookings(bookings).filter(b => b.date === dateStr);
  const slots = [];
  for (let h = r.start; h < r.end; h++) {
    const b = list.find(x => h >= x.start && h < x.start + x.hours) || null;
    slots.push({ h, booking: b, period: periodOf(h, s) });
  }
  return slots;
}

// جدول اليوم: حجوزات + فترات فاضية متجمعة
export function dayTimeline(dateStr, bookings, s) {
  const slots = daySlots(dateStr, bookings, s);
  const out = [];
  slots.forEach(sl => {
    if (sl.booking) {
      if (!out.length || out[out.length - 1].booking !== sl.booking) out.push({ type: 'booking', booking: sl.booking, start: sl.booking.start, hours: sl.booking.hours });
    } else {
      const last = out[out.length - 1];
      if (last && last.type === 'free') last.hours++;
      else out.push({ type: 'free', start: sl.h, hours: 1 });
    }
  });
  return out;
}

export function isFree(dateStr, start, hours, bookings, s, ignoreId) {
  const r = opRange(s);
  if (start < r.start || start + hours > r.end) return false;
  return !activeBookings(bookings).some(b => b.id !== ignoreId && b.date === dateStr && start < b.start + b.hours && b.start < start + hours);
}

// أقرب فترة فاضية بعدد ساعات معين (من دلوقتي ولقدام)
export function findNextFree(fromDate, fromAbs, hours, bookings, s, daysAhead = 14) {
  const r = opRange(s);
  for (let i = 0; i < daysAhead; i++) {
    const d = addDays(fromDate, i);
    const first = i === 0 ? Math.max(r.start, Math.ceil(fromAbs)) : r.start;
    for (let h = first; h + hours <= r.end; h++) {
      if (isFree(d, h, hours, bookings, s)) return { date: d, start: h, hours };
    }
  }
  return null;
}

// ===== الفلوس =====
export function paidFor(bookingId, payments) {
  return payments.filter(p => p.bookingId === bookingId).reduce((t, p) => t + Number(p.amount || 0), 0);
}
export function payState(b, payments) {
  const paid = paidFor(b.id, payments);
  const total = Number(b.total || 0);
  const remaining = Math.max(0, total - paid);
  let state = 'unpaid';
  if (paid >= total && total > 0) state = 'paid';
  else if (paid > 0) state = 'partial';
  else if (total === 0) state = 'paid';
  return { paid, total, remaining, state };
}

export function customerStats(customerId, bookings, payments) {
  const list = activeBookings(bookings).filter(b => b.customerId === customerId);
  let total = 0, paid = 0;
  list.forEach(b => { total += Number(b.total || 0); paid += paidFor(b.id, payments); });
  return { count: list.length, total, paid, remaining: Math.max(0, total - paid), list };
}

export function isVip(customer, count, s) {
  if (!customer) return false;
  if (customer.vipManual === true) return true;
  if (customer.vipManual === false) return false;
  return count >= Number(s.vipThreshold || 5);
}

// ملخص فترة (للتقارير)
export function periodSummary(fromDate, toDate, bookings, payments, expenses) {
  const bs = activeBookings(bookings).filter(b => b.date >= fromDate && b.date <= toDate);
  const ids = new Set(bs.map(b => b.id));
  const revenue = bs.reduce((t, b) => t + Number(b.total || 0), 0);
  const paidOnThese = payments.filter(p => ids.has(p.bookingId)).reduce((t, p) => t + Number(p.amount || 0), 0);
  const collected = payments.filter(p => p.date >= fromDate && p.date <= toDate).reduce((t, p) => t + Number(p.amount || 0), 0);
  const exp = expenses.filter(e => e.date >= fromDate && e.date <= toDate).reduce((t, e) => t + Number(e.amount || 0), 0);
  const hours = bs.reduce((t, b) => t + Number(b.hours || 0), 0);
  let dayHours = 0, nightHours = 0;
  bs.forEach(b => (b.breakdown || []).forEach(x => x.period === 'day' ? dayHours++ : nightHours++));
  return { count: bs.length, revenue, remaining: Math.max(0, revenue - paidOnThese), collected, expenses: exp, net: collected - exp, hours, dayHours, nightHours };
}
