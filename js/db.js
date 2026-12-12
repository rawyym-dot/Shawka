// ملعب الشوكا — طبقة البيانات (Firebase Auth + Firestore)
// كل قسم في collection لوحده: bookings / customers / payments / expenses / slots / settings / users / activity / trash / meta
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInAnonymously, signOut, setPersistence, browserLocalPersistence
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, onSnapshot, setDoc, addDoc, updateDoc, getDoc, runTransaction,
  serverTimestamp, writeBatch, query, orderBy, limit, where, getDocs
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';
import { stepsOf } from './logic.js';

export const configured = !String(firebaseConfig.apiKey || '').startsWith('PUT_');

let app, auth, db;
if (configured) {
  app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  setPersistence(auth, browserLocalPersistence).catch(() => {});
  try {
    db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  } catch (e) {
    db = initializeFirestore(app, {});
  }
}

// دخول بسيط: اسم مستخدم واحد للتطبيق كله، من غير كلمة سر
// (Firebase بيعمل دخول مجهول في الخلفية عشان قواعد الأمان تشتغل)
export const cleanUser = (u) => String(u || '').trim().toLowerCase();
export const validUsername = (u) => cleanUser(u).length >= 2 && cleanUser(u).length <= 30;

export function onAuth(cb) { return onAuthStateChanged(auth, cb); }
export function logout() { return signOut(auth); }

export async function getSetup() {
  const s = await getDoc(doc(db, 'meta', 'setup'));
  return s.exists() ? s.data() : null;
}

export class WrongUser extends Error { constructor() { super('wrong-user'); this.code = 'wrong-user'; } }

export async function enter(username) {
  const u = cleanUser(username);
  const setup = await getSetup();
  if (setup && cleanUser(setup.username) !== u) throw new WrongUser();
  await signInAnonymously(auth);
  if (!setup) await setDoc(doc(db, 'meta', 'setup'), { username: u, at: serverTimestamp() });
  return u;
}

// ===== الاستماع المباشر =====
// التطبيق بيتابع لحظياً آخر كام شهر بس (win)، والأقدم بيتجاب من الأرشيف لما تحتاجه (التقارير / النسخة الاحتياطية)
// win = { bookings: 'YYYY-MM-DD', payments: 'YYYY-MM-DD', expenses: 'YYYY-MM-DD' }
const mapSnap = (snap) => snap.docs.map(d => ({ id: d.id, ...d.data() }));
export function listenAll(handlers, win) {
  const unsubs = [];
  const map = mapSnap;
  const on = (ref, key) => unsubs.push(onSnapshot(ref, (snap) => handlers[key](map(snap), snap.metadata), (err) => handlers.error && handlers.error(key, err)));
  on(query(collection(db, 'bookings'), where('date', '>=', win.bookings)), 'bookings');
  on(collection(db, 'customers'), 'customers');
  on(query(collection(db, 'payments'), where('date', '>=', win.payments)), 'payments');
  on(query(collection(db, 'expenses'), where('date', '>=', win.expenses)), 'expenses');
  on(query(collection(db, 'activity'), orderBy('atMs', 'desc'), limit(80)), 'activity');
  unsubs.push(onSnapshot(doc(db, 'settings', 'reads'), (s) => handlers.reads && handlers.reads(s.exists() ? (s.data().ids || {}) : {}), () => {}));
  unsubs.push(onSnapshot(doc(db, 'settings', 'main'), (s) => handlers.settings(s.exists() ? s.data() : null), (err) => handlers.error && handlers.error('settings', err)));
  return () => unsubs.forEach(u => u());
}

// الأرشيف: كل اللي أقدم من فترة المتابعة اللحظية (بيتقري مرة واحدة لما تطلبه)
export async function loadArchive(win) {
  const get = (name, before) => getDocs(query(collection(db, name), where('date', '<', before))).then(mapSnap);
  const [bookings, payments, expenses] = await Promise.all([get('bookings', win.bookings), get('payments', win.payments), get('expenses', win.expenses)]);
  return { bookings, payments, expenses };
}

const stamp = (me) => ({ updatedAt: serverTimestamp(), updatedBy: me.id, updatedByName: me.name });

export function logActivity(me, type, text, extra = {}) {
  return addDoc(collection(db, 'activity'), { type, text, by: me.id, byName: me.name, at: serverTimestamp(), atMs: Date.now(), ...extra }).catch(() => {});
}

// ===== الحجوزات (مع قفل الساعات لمنع الحجز المزدوج) =====
const slotId = (date, h) => `${date}_${h}`;

export class SlotConflict extends Error { constructor(h) { super('conflict'); this.hour = h; } }

export async function saveBooking(me, data, existing, payment) {
  const ref = existing ? doc(db, 'bookings', existing.id) : doc(collection(db, 'bookings'));
  // كل نص ساعة ليها قفل لوحدها، فمستحيل حجزين يركبوا على بعض حتى لو اتسجلوا في نفس اللحظة
  const newHours = stepsOf(data.start, data.hours);
  const oldHours = existing && existing.status !== 'cancelled' ? stepsOf(existing.start, existing.hours) : [];

  await runTransaction(db, async (tx) => {
    const reads = await Promise.all(newHours.map(h => tx.get(doc(db, 'slots', slotId(data.date, h)))));
    reads.forEach((s, i) => {
      if (s.exists() && s.data().bookingId !== ref.id) throw new SlotConflict(newHours[i]);
    });
    // فك الساعات القديمة اللي مش داخلة في الميعاد الجديد
    if (existing) {
      oldHours.forEach(h => {
        if (!(existing.date === data.date && newHours.includes(h))) tx.delete(doc(db, 'slots', slotId(existing.date, h)));
      });
    }
    newHours.forEach(h => tx.set(doc(db, 'slots', slotId(data.date, h)), { bookingId: ref.id, date: data.date, h }));
    if (existing) tx.update(ref, { ...data, status: 'active', ...stamp(me) });
    else tx.set(ref, { ...data, status: 'active', createdAt: serverTimestamp(), createdAtMs: Date.now(), createdBy: me.id, createdByName: me.name, ...stamp(me) });
    // العربون بيتسجل في نفس العملية عشان التأكيد يبقى رحلة واحدة للسيرفر
    if (payment) tx.set(doc(collection(db, 'payments')), { ...payment, bookingId: ref.id, createdAt: serverTimestamp(), createdAtMs: Date.now(), createdBy: me.id, createdByName: me.name });
  });
  return ref.id;
}

export async function cancelBooking(me, b, reason) {
  const batch = writeBatch(db);
  stepsOf(b.start, b.hours).forEach(h => batch.delete(doc(db, 'slots', slotId(b.date, h))));
  batch.update(doc(db, 'bookings', b.id), { status: 'cancelled', cancelReason: reason || '', cancelledAtMs: Date.now(), ...stamp(me) });
  await batch.commit();
}

// حذف نهائي (للمدير): بينقل الحجز ودفعاته لسلة المحذوفات الأول
export async function deleteBooking(me, b, payments) {
  const batch = writeBatch(db);
  const { id, ...rest } = b;
  batch.set(doc(collection(db, 'trash')), { kind: 'booking', refId: id, data: rest, payments: payments.map(({ id: pid, ...p }) => ({ id: pid, ...p })), deletedBy: me.id, deletedByName: me.name, deletedAtMs: Date.now() });
  if (b.status !== 'cancelled') stepsOf(b.start, b.hours).forEach(h => batch.delete(doc(db, 'slots', slotId(b.date, h))));
  payments.forEach(p => batch.delete(doc(db, 'payments', p.id)));
  batch.delete(doc(db, 'bookings', id));
  await batch.commit();
}

// ===== الدفعات =====
export function addPayment(me, p) {
  return addDoc(collection(db, 'payments'), { ...p, createdAt: serverTimestamp(), createdAtMs: Date.now(), createdBy: me.id, createdByName: me.name });
}
export async function deletePayment(me, p) {
  const batch = writeBatch(db);
  const { id, ...rest } = p;
  batch.set(doc(collection(db, 'trash')), { kind: 'payment', refId: id, data: rest, deletedBy: me.id, deletedByName: me.name, deletedAtMs: Date.now() });
  batch.delete(doc(db, 'payments', id));
  await batch.commit();
}

// ===== العملاء =====
export async function addCustomer(me, c) {
  const ref = await addDoc(collection(db, 'customers'), { ...c, vipManual: null, createdAt: serverTimestamp(), createdAtMs: Date.now(), createdBy: me.id, ...stamp(me) });
  return ref.id;
}
export function updateCustomer(me, id, patch) { return updateDoc(doc(db, 'customers', id), { ...patch, ...stamp(me) }); }
export async function deleteCustomer(me, c) {
  const batch = writeBatch(db);
  const { id, ...rest } = c;
  batch.set(doc(collection(db, 'trash')), { kind: 'customer', refId: id, data: rest, deletedBy: me.id, deletedByName: me.name, deletedAtMs: Date.now() });
  batch.delete(doc(db, 'customers', id));
  await batch.commit();
}

// ===== المصاريف =====
export function addExpense(me, e) { return addDoc(collection(db, 'expenses'), { ...e, createdAt: serverTimestamp(), createdAtMs: Date.now(), createdBy: me.id, createdByName: me.name }); }
export function updateExpense(me, id, patch) { return updateDoc(doc(db, 'expenses', id), { ...patch, ...stamp(me) }); }
export async function deleteExpense(me, e) {
  const batch = writeBatch(db);
  const { id, ...rest } = e;
  batch.set(doc(collection(db, 'trash')), { kind: 'expense', refId: id, data: rest, deletedBy: me.id, deletedByName: me.name, deletedAtMs: Date.now() });
  batch.delete(doc(db, 'expenses', id));
  await batch.commit();
}

// ===== الإعدادات والمستخدمين =====
// التنبيهات المقروءة متشاركة بين كل الأجهزة
export function markReads(map) { return setDoc(doc(db, 'settings', 'reads'), { ids: map }, { merge: true }); }
export function replaceReads(map) { return setDoc(doc(db, 'settings', 'reads'), { ids: map }); }
export function saveSettings(me, s) { return setDoc(doc(db, 'settings', 'main'), { ...s, ...stamp(me) }, { merge: true }); }
export async function linkBookings(me, ids, customerId) {
  for (let i = 0; i < ids.length; i += 400) {
    const batch = writeBatch(db);
    ids.slice(i, i + 400).forEach(id => batch.update(doc(db, 'bookings', id), { customerId }));
    await batch.commit();
  }
}
