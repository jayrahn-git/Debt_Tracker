'use strict';
/* Debt Paydown Tracker — offline, single-device web app.
   All data lives in this browser's localStorage under STORE_KEY. */
(() => {
  const STORE_KEY = 'debtPaydown.v1';
  const APP_VERSION = 'v35'; // keep in step with VERSION in sw.js
  let onSaved = null; // set by sync: called after every save
  const BACKUP_REMINDER_DAYS = 14;
  const MATERIALITY = 0.05;
  const PALETTE = ['#8FA8FF', '#FFB86B', '#6EE7C8', '#B79CFF', '#FFE27A', '#F78FB3', '#9BE15D', '#FF8F70', '#7FD6FF', '#E0B0FF'];
  const DEFAULT_CATEGORIES = [
    ['paycheck', 'Other Income', 'income'],
    ['rent', 'House Rent', 'expense'],
    ['car', 'Car & Insurance', 'expense'],
    ['phone', 'Phone', 'expense'],
    ['food', 'Food', 'expense'],
    ['gas', 'Gas', 'expense'],
    ['misc', 'Misc (Entertainment, etc.)', 'expense'],
  ];

  // Starting Categories (Settings) and which built-in item goes in which.
  const DEFAULT_GROUPS = [['g_income', 'Income'], ['g_housing', 'Housing'], ['g_transport', 'Transportation'], ['g_util', 'Utilities'], ['g_food', 'Food'], ['g_fun', 'Entertainment']];
  const ITEM_GROUP = { paycheck: 'g_income', rent: 'g_housing', car: 'g_transport', gas: 'g_transport', phone: 'g_util', food: 'g_food', misc: 'g_fun' };

  /* ---------- utilities ---------- */
  const app = document.getElementById('app');
  const layer = document.getElementById('layer');
  const layer2 = document.getElementById('layer2'); // dialogs that can sit above a sheet
  const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0, minimumFractionDigits: 0 });
  const money = (n) => usd.format(n);
  const money0 = (n) => usd0.format(Math.round(n));
  const round2 = (n) => Math.round(n * 100) / 100;
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sum = (arr) => arr.reduce((a, b) => a + b, 0);

  function parseMoney(str) {
    const clean = String(str ?? '').replace(/[$,\s]/g, '');
    if (clean === '' || !/^\d*\.?\d*$/.test(clean)) return NaN;
    const n = Number(clean);
    return Number.isFinite(n) ? round2(n) : NaN;
  }
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const todayStr = () => ymd(new Date());
  const validDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !Number.isNaN(new Date(s + 'T00:00:00').getTime());
  function fmtDate(s) { if (!s) return ''; const [y, m, d] = s.split('-'); return `${m}/${d}/${y}`; }
  function fmtShort(s) { const [y, m, d] = s.split('-'); return `${m}/${d}/${y.slice(2)}`; }
  function addMonths(s, n) {
    const [y, m, d] = s.split('-').map(Number);
    const first = new Date(y, m - 1 + n, 1);
    const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    return ymd(new Date(first.getFullYear(), first.getMonth(), Math.min(d, last)));
  }
  const monthKey = (s) => s.slice(0, 7);
  function shiftMonth(key, n) { const [y, m] = key.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; }
  function lastDayOfMonth(key) { const [y, m] = key.split('-').map(Number); return ymd(new Date(y, m, 0)); }
  function monthsDiff(a, b) { const [ya, ma] = a.split('-').map(Number); const [yb, mb] = b.split('-').map(Number); return (yb - ya) * 12 + (mb - ma); }
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function monthLabel(key, long) { const [y, m] = key.split('-').map(Number); return long ? `${MONTHS_LONG[m - 1]} ${y}` : `${MONTHS[m - 1]} '${String(y).slice(2)}`; }
  function durationText(m) {
    const y = Math.floor(m / 12), mo = m % 12;
    const parts = [];
    if (y) parts.push(`${y} yr${y === 1 ? '' : 's'}`);
    if (mo || !y) parts.push(`${mo} mo${mo === 1 ? '' : 's'}`);
    return parts.join(' ');
  }

  /* ---------- state ---------- */
  function defaultState() {
    return {
      version: 1,
      debts: [],
      incomes: [],
      categories: DEFAULT_CATEGORIES.map(([id, name, type]) => ({ id, name, type, builtin: true, freq: 'once', forecast: true, amount: null, rep: null, desc: '', groupId: ITEM_GROUP[id] || null })),
      groups: DEFAULT_GROUPS.map(([id, name]) => ({ id, name })),
      debtSort: 'apr',
      setDebtSort: 'name', // Settings → Your debts
      entries: [],
      strategy: 'avalanche',
      autoSkipped: [], // auto-pay entries the user deleted; never recreated
      cash: { paydownDate: '', bank: null, bankAsOf: '', revolving: null, revolvingAsOf: '', reserve: null },
      snapshots: [], // { date, bank, revolving }: one per day, saved by Update forecast
      lastExport: null,
    };
  }
  function isValidState(s) {
    return s && typeof s === 'object' && Array.isArray(s.debts) && Array.isArray(s.entries) && Array.isArray(s.categories) && Array.isArray(s.incomes);
  }
  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return defaultState();
      const s = JSON.parse(raw);
      // snapshots: left unset for data saved before snapshots existed, so migrate() seeds them
      return isValidState(s) ? { ...defaultState(), ...s, snapshots: s.snapshots } : defaultState();
    } catch { return defaultState(); }
  }
  let state = load();
  const DEMO_KEY = 'debtPaydown.demo';
  let demo = (() => { try { return JSON.parse(localStorage.getItem(DEMO_KEY) || 'null'); } catch { return null; } })();
  migrate();
  // Older versions kept one total minimum payment; convert it to a fixed $ minimum per debt,
  // split by each debt's share of what is owed today.
  function migrate() {
    if (!state.cash) state.cash = defaultState().cash;
    if (!Array.isArray(state.autoSkipped)) state.autoSkipped = [];
    if (!Array.isArray(state.incomes)) state.incomes = [];
    let changed = false;
    state.categories.forEach((c) => {
      if (c.freq) return;
      changed = true;
      c.freq = 'once'; c.amount = null; c.rep = null; c.desc = c.desc || '';
      c.forecast = true;
      if (c.id === 'paycheck' && c.name === 'Received Paycheck') c.name = 'Other Income';
    });
    // "Expected monthly income" (old Strategy setting) becomes a recurring Salary item on Inputs.
    if (state.incomes.length) {
      const cur = [...state.incomes].sort((a, b) => a.asOf.localeCompare(b.asOf)).filter((i) => i.asOf <= todayStr()).pop() || state.incomes[0];
      let name = 'Salary', n = 2;
      while (state.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) name = `Salary ${n++}`;
      state.categories.push({ id: 'c_' + uid(), name, type: 'income', builtin: false, freq: 'recurring', amount: cur.amount, forecast: true, desc: '',
        rep: { every: 'monthly', mode: 'weekday', day: Number(cur.asOf.slice(8)), weekday: 0, d1: null, d2: null, start: cur.asOf } });
      state.incomes = [];
      changed = true;
    }
    // Categories for grouping items on Home (added with the Item/Category split).
    if (!Array.isArray(state.groups)) state.groups = DEFAULT_GROUPS.map(([id, name]) => ({ id, name }));
    state.categories.forEach((c) => {
      if (c.groupId !== undefined) return;
      const g = ITEM_GROUP[c.id] || (c.type === 'income' && /^salary/i.test(c.name) ? 'g_income' : null);
      c.groupId = g && state.groups.some((x) => x.id === g) ? g : null;
      changed = true;
    });
    if (!state.debtSort) state.debtSort = 'apr';
    if (!state.setDebtSort) state.setDebtSort = 'name';
    // Every input is forecast (the per-item Forecast toggle was removed in v15).
    state.categories.forEach((c) => { if (!c.forecast) { c.forecast = true; changed = true; } });
    state.entries.forEach((e) => { if (e.forecast === false) { e.forecast = true; changed = true; } });
    // Balance snapshots (Forecast → Balance snapshots). Seed with the current cash numbers.
    if (!Array.isArray(state.snapshots)) {
      state.snapshots = [];
      const c = state.cash;
      if (c && c.bank != null && validDate(c.bankAsOf)) state.snapshots.push({ date: c.bankAsOf, bank: c.bank, revolving: c.revolving || 0 });
      changed = true;
    }
    if (changed) save();
    state.debts.forEach((d) => { if (!d.updatedAt) d.updatedAt = d.asOf; if (d.autoPay == null) { d.autoPay = false; d.autoPaySince = null; } });
    const needs = state.debts.some((d) => !d.minType);
    if (!needs) { delete state.minPayment; return; }
    const t = todayStr();
    const bals = state.debts.map((d) => debtBalanceAt(d, t));
    const total = sum(bals);
    state.debts.forEach((d, i) => {
      if (d.minType) return;
      d.minType = '$';
      d.minValue = total && state.minPayment ? round2(state.minPayment * bals[i] / total) : 0;
      d.minFloor = 0;
      d.dueDay = d.dueDay || null;
    });
    delete state.minPayment;
    save();
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); onSaved?.(); return true; }
    catch { toast('Could not save — device storage may be full'); return false; }
  }

  const catById = (id) => state.categories.find((c) => c.id === id);
  const debtById = (id) => state.debts.find((d) => d.id === id);
  const groupById = (id) => state.groups.find((g) => g.id === id);
  const groupName = (id) => groupById(id)?.name ?? 'Uncategorized';
  const groupsAZ = () => [...state.groups].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  const catName = (id) => catById(id)?.name ?? 'Deleted category';
  const debtName = (id) => debtById(id)?.name ?? 'Deleted debt';

  /* ---------- calculations ---------- */
  // Balance of one debt on a date: starts from its "as of" balance, subtracts payments dated after
  // that, and adds one month of interest (APR / 12) at each monthly anniversary of the "as of" date.
  function debtBalanceAt(debt, at) {
    if (debt.paidOff && debt.paidOff <= at) return 0;
    if (at <= debt.asOf) return debt.balance;
    return replayDebt(debt, at).bal;
  }
  // Replays a debt from its "as of" balance to `at`: payments (promo balances first), then a month of
  // interest at each monthly anniversary. Returns { bal, bs } where bs are its promo buckets at `at`.
  function replayDebt(debt, at) {
    const pays = state.entries
      .filter((e) => e.type === 'payment' && e.debtId === debt.id && e.date > debt.asOf && e.date <= at)
      .sort((a, b) => a.date.localeCompare(b.date));
    const bs = promoBuckets(debt);
    let bal = debt.balance, i = 0;
    const payOne = (a) => { promoPay(bs, a, null, bal); bal -= a; };
    for (let k = 1; k < 1200; k++) {
      const end = addMonths(debt.asOf, k);
      if (end > at) break;
      while (i < pays.length && pays[i].date <= end) payOne(pays[i++].amount);
      if (bal < 0) bal = 0;
      bal += promoMonth(bs, bal, debt.apr, end);
    }
    while (i < pays.length) payOne(pays[i++].amount);
    return { bal: Math.max(0, round2(bal)), bs };
  }

  /* 0% promo balances (e.g. CareCredit). debt.promos = [{ id, label, bal, start, end, kind }]:
     bal = promo balance on the debt's "as of" date; kind 'deferred' = deferred interest (all interest
     since `start` is charged if any of it is left on `end`), 'zero' = true 0% (no catch-up).
     Payments go to the card's regular balance first (like the card does with the higher-APR part), then to
     deferred promos soonest-ending first, then true 0% promos. Promo balances are interest-free until they end.
     kind 'install' = fixed installment plan (e.g. CareCredit 48-month): pay = monthly installment, n = number of
     payments, apr = the plan's own APR (often 0%), end = start + n months. It builds interest at its own APR and
     its installment is part of the card's minimum. */
  const promosOf = (d) => (Array.isArray(d.promos) ? d.promos : []).filter((p) => validDate(p.end) && p.bal > 0).sort((a, b) => a.end.localeCompare(b.end));
  const monthsApart = (a, b) => Math.max(0, daysBetween(a, b) / 30.4375);
  function promoBuckets(d) {
    return promosOf(d).map((p) => ({ p, rem: p.bal, done: p.end <= d.asOf, charged: 0, cleared: null,
      acc: p.kind === 'deferred' && validDate(p.start) && p.start < d.asOf ? round2(p.bal * d.apr / 1200 * monthsApart(p.start, d.asOf)) : 0 }));
  }
  const copyBuckets = (bs) => bs.map((b) => ({ ...b }));
  // `bal` = the debt's whole balance before this payment (its regular part is paid first); left out, all goes to promos.
  function promoPay(bs, amt, date, bal) {
    if (bal != null) amt -= Math.min(Math.max(0, amt), Math.max(0, bal - promoLeft(bs)));
    for (const b of promoOrder(bs)) {
      if (b.done || amt <= 0.004 || b.rem <= 0.004) continue;
      const x = Math.min(b.rem, amt); b.rem -= x; amt -= x;
      if (b.rem <= 0.004 && !b.cleared) b.cleared = date || true;
    }
  }
  const promoOrder = (bs) => [...bs.filter((b) => b.p.kind === 'deferred'), ...bs.filter((b) => b.p.kind === 'install'), ...bs.filter((b) => b.p.kind !== 'deferred' && b.p.kind !== 'install')];
  const isInst = (b) => b.p.kind === 'install' && !b.done && b.rem > 0.004;
  // Installment-plan amounts still owed in `bs`, and this month's installments (never more than what's left).
  const instLeft = (bs) => sum((bs || []).filter(isInst).map((b) => b.rem));
  const instDue = (bs) => round2(sum((bs || []).filter(isInst).map((b) => Math.min(Number(b.p.pay) || 0, b.rem))));
  const promoLeft = (bs) => sum(bs.filter((b) => !b.done).map((b) => Math.max(0, b.rem)));
  // One month of interest on `bal` at interest date `date`: none on active promo balances; a deferred
  // promo that ends with a balance left adds the interest it built up since its start.
  function promoMonth(bs, bal, apr, date) {
    let extra = 0;
    const inst = [];
    for (const b of bs) {
      if (b.done) continue;
      if (b.p.end <= date) {
        b.done = true;
        if (b.rem > 0.5 && b.p.kind === 'deferred') { extra += b.acc; b.charged = round2(b.acc); }
        continue;
      }
      if (b.p.kind === 'deferred') b.acc += Math.max(0, b.rem) * apr / 1200;
      if (b.p.kind === 'install' && b.rem > 0.004 && b.p.apr > 0) inst.push([b, Math.max(0, b.rem) * b.p.apr / 1200]);
    }
    const reg = Math.max(0, bal - promoLeft(bs)) * apr / 1200;
    for (const [b, i] of inst) { b.rem += i; extra += i; } // an installment plan builds interest at its own APR
    return reg + extra;
  }
  // A deferred-interest promo should be fully paid 60 days before it ends.
  const promoBy = (p) => addDaysU(p.end, -60);
  // Monthly paydowns left until that cut-off, counting this one (at least 1).
  const promoPaysLeft = (date, p) => Math.max(1, Math.floor(monthsApart(date, promoBy(p))) + 1);
  // Deadline groups for a debt's active deferred promos, soonest-ending first. The card's regular balance is paid
  // before any promo, so it joins the first group: [{ b, regular, amt }], amt = promo left + regular (first only).
  function promoGroups(bs, bal) {
    const ds = bs.filter((b) => !b.done && b.p.kind === 'deferred');
    const regular = bal == null ? 0 : round2(Math.max(0, bal - promoLeft(bs)));
    return ds.map((b, i) => ({ b, regular: i ? 0 : regular, amt: round2(Math.max(0, b.rem) + (i ? 0 : regular)) }));
  }
  // What a debt needs this month (minimum included) so each deferred-promo group is paid 60 days before its promo
  // ends: each group's balance spread evenly over the paydowns until then, added up. No catch-up: re-spread each
  // month from what is left.
  function promoNeed(bs, date, bal) {
    return round2(sum(promoGroups(bs, bal).filter((g) => g.b.p.end > date).map((g) => g.amt / promoPaysLeft(date, g.b.p))));
  }
  // Effective APR for payoff ordering: a balance that is all promo counts as 0%.
  const effApr = (x) => (x.bs && x.bs.length && promoLeft(x.bs) >= x.bal - 0.5 ? Math.max(0, ...x.bs.filter(isInst).map((b) => Number(b.p.apr) || 0)) : x.apr);
  const totalBalanceAt = (at) => round2(sum(state.debts.map((d) => debtBalanceAt(d, at))));
  const startingDebt = () => round2(sum(state.debts.map((d) => d.balance)));
  const isOpen = (d, at = todayStr()) => !(d.paidOff && d.paidOff <= at) && debtBalanceAt(d, at) > 0.004;

  /* Schedules for recurring Inputs items. rep = { every: 'monthly'|'biweekly'|'weekly'|'annual' (yearly on the start
     date's month and day), mode: 'weekday'|'dom'
     (every 2 weeks only), day (monthly day of month), weekday (0 = Monday), d1, d2 (twice-a-month days), start } */
  const DOW = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const dowOf = (s) => (new Date(s + 'T00:00:00').getDay() + 6) % 7;
  const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 864e5);
  const dayIn = (key, day) => `${key}-${pad(Math.min(day, Number(lastDayOfMonth(key).slice(8))))}`;
  const isRec = (c) => c?.freq === 'recurring';
  const byWeekday = (r) => r.every === 'weekly' || (r.every === 'biweekly' && r.mode === 'weekday');
  // First date on/after `s` that falls on weekday `w`.
  const alignTo = (s, w) => addDaysU(s, (w - dowOf(s) + 7) % 7);
  function addDaysU(s, n) { const [y, m, d] = s.split('-').map(Number); return ymd(new Date(y, m - 1, d + n)); }
  // Posting dates of a recurring item after `from` and on or before `to`.
  function occurrences(c, from, to) {
    const r = c.rep;
    if (!isRec(c) || !r || !validDate(r.start)) return [];
    const lo = from < addDaysU(r.start, -1) ? addDaysU(r.start, -1) : from; // exclusive lower bound
    const out = [];
    if (r.every === 'annual') {
      const md = r.start.slice(5);
      for (let y = Number(addDaysU(lo, 1).slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
        const k = `${y}-${md.slice(0, 2)}`, d = dayIn(k, Number(md.slice(3)));
        if (d > lo && d <= to) out.push(d);
      }
    } else if (byWeekday(r)) {
      const step = r.every === 'weekly' ? 7 : 14;
      let d = alignTo(r.start, r.weekday);
      if (d <= lo) d = addDaysU(d, Math.floor(daysBetween(d, lo) / step) * step);
      while (d <= lo) d = addDaysU(d, step);
      for (; d <= to; d = addDaysU(d, step)) out.push(d);
    } else {
      const days = r.every === 'monthly' ? [r.day] : [r.d1, r.d2];
      for (let k = monthKey(addDaysU(lo, 1)); k <= monthKey(to); k = shiftMonth(k, 1)) {
        for (const d of [...new Set(days.filter(Boolean).map((x) => dayIn(k, x)))].sort()) if (d > lo && d <= to) out.push(d);
      }
    }
    return out;
  }
  function perMonth(c) {
    if (!isRec(c) || !c.rep) return 0;
    const r = c.rep;
    const k = r.every === 'annual' ? 1 / 12 : r.every === 'monthly' ? 1 : r.every === 'weekly' ? 52 / 12 : r.mode === 'dom' ? 2 : 26 / 12;
    return round2((c.amount || 0) * k);
  }
  function scheduleText(c) {
    const r = c.rep;
    if (!r) return '';
    const dom = (n) => (n >= 31 ? 'last day' : ordinal(n));
    if (r.every === 'annual' && validDate(r.start)) return `Yearly on ${MONTHS[Number(r.start.slice(5, 7)) - 1]} ${Number(r.start.slice(8))}`;
    if (r.every === 'monthly') return `Monthly on the ${dom(r.day)}`;
    if (r.every === 'weekly') return `Weekly · ${DOW[r.weekday].slice(0, 3)}`;
    if (r.mode === 'dom') return `Twice a month · ${dom(r.d1)} & ${dom(r.d2)}`;
    return `Every 2 weeks · ${DOW[r.weekday].slice(0, 3)}`;
  }
  const nextOcc = (c, from = todayStr()) => occurrences(c, addDaysU(from, -1), addDaysU(from, 400))[0] || null;
  const recurringMonthly = (type) => round2(sum(state.categories.filter((c) => isRec(c) && c.type === type).map(perMonth)));

  // Totals per category key. One-time postings with no category ("Add New Category" → One-time)
  // are grouped by name: key "adhoc:<type>:<name>".
  const keyOf = (e) => e.categoryId || `adhoc:${e.type}:${e.groupId || ''}:${e.name || 'One-time'}`;
  const keyName = (k) => (k.startsWith('adhoc:') ? k.split(':').slice(3).join(':') : catName(k));
  const keyGroup = (k) => (k.startsWith('adhoc:') ? k.split(':')[2] || null : catById(k)?.groupId || null);
  // Sums item-keyed totals into Category totals, keyed "<groupId>|<type>".
  function byGroup(totals) {
    const out = {};
    for (const [k, v] of Object.entries(totals)) { const g = `${keyGroup(k) || ''}|${keyType(k)}`; out[g] = (out[g] || 0) + v; }
    return out;
  }
  const keyType = (k) => (k.startsWith('adhoc:') ? k.split(':')[1] : catById(k)?.type ?? 'expense');
  const keyRecurring = (k) => isRec(catById(k));

  // Completed calendar months that have income/expense history (first entry month .. last month).
  function priorMonths() {
    const cur = monthKey(todayStr());
    const months = state.entries.filter((e) => e.type !== 'payment').map((e) => monthKey(e.date)).filter((m) => m < cur);
    if (!months.length) return [];
    const first = months.reduce((a, b) => (a < b ? a : b));
    const out = [];
    for (let m = first; m < cur; m = shiftMonth(m, 1)) out.push(m);
    return out;
  }
  function categoryTotals(filterFn) {
    const totals = {};
    for (const e of state.entries) {
      if (e.type === 'payment' || !filterFn(e)) continue;
      const k = keyOf(e);
      totals[k] = (totals[k] || 0) + e.amount;
    }
    return totals;
  }
  // Average per month of one-time postings over completed months (recurring items use their own amount).
  function runRates() {
    const months = priorMonths();
    if (!months.length) return null;
    const set = new Set(months);
    const totals = categoryTotals((e) => set.has(monthKey(e.date)) && !keyRecurring(keyOf(e)));
    const avg = {};
    for (const id in totals) avg[id] = totals[id] / months.length;
    return { months: months.length, avg };
  }
  const sumOfType = (obj, type) => sum(Object.entries(obj).filter(([k]) => keyType(k) === type).map(([, v]) => v));
  function thisMonthOnce() {
    const t = todayStr(), cur = monthKey(t);
    return categoryTotals((e) => monthKey(e.date) === cur && e.date <= t && !keyRecurring(keyOf(e)));
  }
  // Typical month: recurring items at their monthly amount + one-time categories at their average
  // (or, before the first full month, what's been entered this month so far).
  function monthlyModel() {
    const rr = runRates();
    const once = rr ? rr.avg : thisMonthOnce();
    const recInc = recurringMonthly('income'), recExp = recurringMonthly('expense');
    return { rr, recInc, recExp, income: round2(recInc + sumOfType(once, 'income')), expense: round2(recExp + sumOfType(once, 'expense')), basis: rr ? 'avg' : 'early', once };
  }
  const currentIncome = () => monthlyModel().income;

  // Monthly amount assumed to go toward debt: income − expenses from the monthly model,
  // raised to the total of minimum payments if lower.
  function paymentCapacity() {
    const m = monthlyModel();
    const min = totalMin();
    let surplus = null, basis = null;
    if (m.income > 0 && (m.basis === 'avg' || m.expense > 0)) { surplus = m.income - m.expense; basis = m.basis === 'avg' ? 'surplus' : 'early'; }
    if (surplus != null && surplus > min) return { amount: surplus, basis };
    if (min > 0) return { amount: min, basis: 'min' };
    return { amount: 0, basis: 'none' };
  }

  // Minimum payment for a debt with a given balance: a fixed $ amount, or a % of the balance
  // with an optional $ floor (whichever is higher). Never more than the balance itself.
  function ruleMin(d, bal, bs) {
    if (bal <= 0) return 0;
    const due = instDue(bs);
    if (due > 0) return round2(Math.min(bal, due + ruleMin(d, Math.max(0, bal - instLeft(bs)))));
    const v = Number(d.minValue) || 0;
    const m = d.minType === '%' ? Math.max(bal * v / 100, Number(d.minFloor) || 0) : v;
    return round2(Math.min(m, bal));
  }
  const debtMin = (d, at = todayStr()) => { if (!isOpen(d, at)) return 0; const r = replayDebt(d, at); return ruleMin(d, r.bal, r.bs); };
  const totalMin = () => round2(sum(state.debts.map((d) => debtMin(d))));
  function minRuleText(d) {
    const v = Number(d.minValue) || 0;
    const ins = promosOf(d).filter((q) => q.kind === 'install' && q.end > todayStr());
    if (ins.length) return `${ins.map((q) => `${money(q.pay)}/mo installment`).join(' + ')} + ${d.minType === '%' ? `${v}% of the rest` : `${money0(v)} fixed`}`;
    if (d.minType === '%') return `${v}% of balance${Number(d.minFloor) ? `, min ${money0(d.minFloor)}` : ''}`;
    return `${money0(v)} fixed`;
  }
  const ordinal = (n) => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
  // Due date of a debt in a given month (day clamped to the month's length).
  function dueInMonth(d, key) {
    const last = Number(lastDayOfMonth(key).slice(8));
    return `${key}-${pad(Math.min(d.dueDay, last))}`;
  }
  function nextDue(d, from = todayStr()) {
    if (!d.dueDay) return null;
    let key = monthKey(from);
    let due = dueInMonth(d, key);
    if (due < from) due = dueInMonth(d, shiftMonth(key, 1));
    return due;
  }
  // Highest APR first, then highest current balance.
  function sortByApr(list, at = todayStr()) {
    return [...list].sort((a, b) => b.apr - a.apr || debtBalanceAt(b, at) - debtBalanceAt(a, at));
  }

  const sortByAprPlain = (xs) => [...xs].sort((a, b) => b.apr - a.apr || b.bal - a.bal);
  // Order for money above the minimums: Avalanche = highest APR (then balance); Snowball = smallest balance.
  // Payoff order for extra money: the strategy for regular debts, then "last in line" debts by highest APR.
  const isLast = (x) => !!(x.d || x.rule || x).lastInLine;
  const strategyOrder = (xs) => {
    const main = xs.filter((x) => !isLast(x)), last = xs.filter(isLast);
    const byApr = (a, b) => effApr(b) - effApr(a) || a.bal - b.bal;
    return (state.strategy === 'snowball' ? [...main].sort((a, b) => a.bal - b.bal || effApr(b) - effApr(a)) : [...main].sort(byApr)).concat([...last].sort(byApr));
  };
  // Pays promo deadlines first: each debt with a promo gets what keeps it on schedule (less what it
  // already got this month). Returns what is left of `left`; calls give(x, amount) for each top-up.
  function promoTopUps(xs, date, left, paidThisMonth, give) {
    for (const x of [...xs].filter((y) => y.bs && y.bs.some((q) => !q.done && q.p.kind === 'deferred') && y.bal > 0.004).sort((a, b) => (a.bs.find((q) => !q.done && q.rem > 0.004)?.p.end || '9').localeCompare(b.bs.find((q) => !q.done && q.rem > 0.004)?.p.end || '9'))) {
      if (left <= 0.004) break;
      // The month's minimum counts toward it, unless this is a group's last paydown before its 60-day mark
      // (the minimum may land after that mark).
      const last = promoGroups(x.bs, x.bal).some((g) => g.b.p.end > date && g.amt > 0.004 && promoPaysLeft(date, g.b.p) === 1);
      const need = Math.min(x.bal, Math.max(0, promoNeed(x.bs, date, x.bal) - (last ? 0 : paidThisMonth(x) || 0)));
      const p = round2(Math.min(need, left));
      if (p > 0) { give(x, p); left = round2(left - p); }
    }
    return left;
  }

  // Month-by-month forecast from today. series[k] = principal left after k months,
  // ints[k] = interest charged in month k+1.
  function project() {
    const t = todayStr();
    const debts = state.debts.filter((d) => isOpen(d, t)).map((d) => { const r = replayDebt(d, t); return { bal: r.bal, apr: d.apr, rule: d, bs: r.bs }; });
    const cap = paymentCapacity();
    const series = [sum(debts.map((x) => x.bal))];
    const ints = [];
    if (!debts.length) return { months: 0, series, ints, cap };
    if (cap.amount <= 0) return { never: true, noPlan: true, series, ints, cap };
    for (let m = 1; m <= 600; m++) {
      let interest = 0;
      const md = addMonths(t, m);
      debts.forEach((x) => { const i = promoMonth(x.bs, x.bal, x.apr, md); x.bal += i; interest += i; });
      ints.push(interest);
      const total = sum(debts.map((x) => x.bal));
      let pay = Math.min(cap.amount, total);
      const paid = new Map();
      const give = (x, p) => { promoPay(x.bs, p, md, x.bal); x.bal -= p; pay -= p; paid.set(x, (paid.get(x) || 0) + p); };
      for (const x of sortByAprPlain(debts)) give(x, Math.min(ruleMin(x.rule, x.bal, x.bs), pay));
      pay = promoTopUps(debts, md, pay, (x) => paid.get(x), (x, p) => { promoPay(x.bs, p, md, x.bal); x.bal -= p; paid.set(x, (paid.get(x) || 0) + p); });
      const order = strategyOrder(debts);
      for (const x of order) { if (pay <= 0) break; const p = Math.min(x.bal, pay); promoPay(x.bs, p, md, x.bal); x.bal -= p; pay -= p; }
      debts.forEach((x) => { if (x.bal < 0.005) x.bal = 0; });
      const after = sum(debts.map((x) => x.bal));
      series.push(after);
      if (after <= 0) return { months: m, series, ints, cap, promos: debts };
      if (m >= 12 && after >= series[m - 12]) return { never: true, series, ints, cap };
    }
    return { never: true, series, ints, cap };
  }

  /* ---------- dialogs & toast ---------- */
  let toastTimer;
  function toast(msg) {
    document.querySelector('.toast')?.remove();
    const el = document.createElement('div');
    el.className = 'toast'; el.setAttribute('role', 'status'); el.textContent = msg;
    document.body.appendChild(el);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.remove(), 2600);
  }
  function openLayer(html, onKey, el = layer) {
    const prev = document.activeElement;
    el.innerHTML = html;
    const close = () => { el.innerHTML = ''; document.removeEventListener('keydown', key); prev?.focus?.(); };
    const key = (e) => { if (e.key === 'Escape' && !(el === layer && layer2.innerHTML)) { onKey?.(); close(); } };
    document.addEventListener('keydown', key);
    return close;
  }
  function ask({ title, message, ok = 'Confirm', cancel = 'Cancel', danger = false }) {
    return new Promise((resolve) => {
      const close = openLayer(`
        <div class="overlay" data-bg>
          <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="dlg-t">
            <h2 id="dlg-t">${esc(title)}</h2>
            <div class="msg">${message}</div>
            <div class="acts"><button class="d-cancel" data-no>${esc(cancel)}</button><button class="${danger ? 'd-danger-solid' : 'd-ok'}" data-yes>${esc(ok)}</button></div>
          </div>
        </div>`, () => resolve(false), layer2);
      const done = (v) => { close(); resolve(v); };
      layer2.querySelector('[data-yes]').onclick = () => done(true);
      layer2.querySelector('[data-no]').onclick = () => done(false);
      layer2.querySelector('[data-bg]').onclick = (e) => { if (e.target.hasAttribute('data-bg')) done(false); };
      layer2.querySelector('[data-yes]').focus();
    });
  }

  /* ---------- rendering helpers ---------- */
  const moneyField = (id, value = '', label = '') =>
    `<div class="fld"><span class="pre" aria-hidden="true">$</span><input id="${id}" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${esc(value)}"${label ? ` aria-label="${esc(label)}"` : ''}></div>`;
  function signed(e) {
    if (e.type === 'income') return `<span class="good">+${money(e.amount)}</span>`;
    if (e.type === 'expense') return `−${money(e.amount)}`;
    return money(e.amount);
  }
  function entryLabel(e) {
    const base = e.type === 'payment' ? `Payment · ${debtName(e.debtId)}` : e.categoryId ? catName(e.categoryId) : (e.name || 'One-time');
    return e.description && !e.auto ? `${base} · ${e.description}` : base;
  }
  const SCHED = '<span class="tag sched">SCHEDULED</span>';
  const byNewest = (a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0);

  function backupBanner() {
    if (demo) return demoBanner();
    if (!state.debts.length && !state.entries.length) return '';
    const last = state.lastExport;
    const days = last ? (Date.now() - new Date(last).getTime()) / 864e5 : Infinity;
    if (days < BACKUP_REMINDER_DAYS) return '';
    return `<div class="banner" role="note"><span>Back up your data. Last export: <b>${last ? fmtDate(ymd(new Date(last))) : 'never'}</b></span><button class="btn" data-export>Export</button></div>`;
  }

  /* ---------- views ---------- */
  // Sticky tab row at the top of a view: each tab shows its group of cards. The first tab opens by default.
  const subTab = {};
  const tabOf = (key, items) => (items.some(([id]) => id === subTab[key]) ? subTab[key] : items[0][0]);
  const subnav = (key, items) => `<nav class="subnav" aria-label="Sections" data-tabkey="${key}"><div class="subnav-in" role="tablist">${items.map(([id, label]) => `<button type="button" role="tab" data-tab="${id}" aria-selected="${tabOf(key, items) === id}">${label}</button>`).join('')}</div></nav>`;
  const paneOpen = (key, items, id) => `<div class="tabpane" role="tabpanel" data-pane="${id}"${tabOf(key, items) === id ? '' : ' hidden'}>`;
  const SET_TABS = [['debts', 'Debts'], ['categories', 'Categories'], ['sync', 'Sync'], ['exports', 'Exports'], ['whatsnew', 'What’s new']];
  const INP_TABS = [['recurring', 'Recurring'], ['onetime', 'One-time'], ['addnew', 'Add new']];
  const FC_TABS = [['cashfc', 'Forecast'], ['avail', 'Sugg. paydown'], ['upcoming', 'Upcoming activity']];
  function bindSubnav() {
    const nav = app.querySelector('.subnav');
    if (!nav) return;
    nav.querySelectorAll('[data-tab]').forEach((b) => b.onclick = () => {
      subTab[nav.dataset.tabkey] = b.dataset.tab;
      nav.querySelectorAll('[data-tab]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
      app.querySelectorAll('[data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== b.dataset.tab; });
      const top = nav.getBoundingClientRect().top + window.scrollY;
      if (window.scrollY > top) window.scrollTo(0, top);
    });
  }

  function viewHome() {
    const t = todayStr();
    if (!state.debts.length) {
      return `<header class="page"><div class="stack"><h1>Debt Paydown</h1><span class="sub">${monthLabel(monthKey(t), true)}</span></div></header>
        <section class="card"><div class="empty"><b style="color:#fff;font-size:16px">Welcome</b>Start by adding your debts (with minimum payments and due days) in Settings, then your income and bills on Inputs. Your dashboard appears here once debts are added.<a class="btn" href="#settings" style="display:inline-flex;align-items:center;text-decoration:none">Go to Settings</a></div></section>`;
    }
    ensurePlan();
    const start = state.plan?.base || startingDebt();
    const remaining = totalBalanceAt(t);
    const paid = Math.max(0, start - remaining);
    const pct = start > 0 ? Math.min(100, Math.max(0, (paid / start) * 100)) : 0;
    const sf = sweepForecast();
    let freeKey = sf?.free ? monthKey(sf.free) : null;
    if (!freeKey) { const proj = project(); freeKey = proj.never || proj.noPlan ? null : monthKey(addMonths(t, proj.months)); }
    const ticks = [25, 50, 75].map((p) => `<i class="tick" style="left:${p}%"></i>`).join('');
    const tickLbl = [25, 50, 75].map((p) => `<span style="left:${p}%">${p}%</span>`).join('');

    return `
      <header class="page"><div class="stack"><h1>Debt Paydown</h1><span class="sub">${monthLabel(monthKey(t), true)}</span></div></header>
      ${backupBanner()}
      <section class="card light">
        <span class="lbl">Remaining debt</span>
        <div class="row" style="align-items:baseline"><span class="big">${money0(remaining)}</span><span style="font-size:14px;color:var(--ink-muted)">of ${money0(start)}</span></div>
        <div class="bar ticked" role="img" aria-label="${pct.toFixed(0)} percent paid off"><div style="width:${pct}%"></div>${ticks}</div>
        <div class="tick-lbls" aria-hidden="true">${tickLbl}</div>
        <div class="between" style="font-size:13px;color:var(--ink-muted);flex-wrap:wrap"><span><b style="color:var(--ink)">${pct.toFixed(0)}%</b> paid off · ${money0(paid)}</span><span>Debt-free <b style="color:var(--ink)">${remaining <= 0 ? 'now' : freeKey ? monthLabel(freeKey, true) : '—'}</b></span></div>
        ${progressRow()}
      </section>
      <section class="grid2">
        ${cashTile()}
        ${interestTile()}
      </section>
      ${cashflowCard()}
      ${next14Tile()}
      ${pieCard()}
      ${promoCard()}
      ${debtsCard()}`;
  }

  // Home: deferred-interest deadlines (true 0% promos left out), soonest first, with the forecast's verdict for each.
  function promoStatus() {
    const t = todayStr();
    const open = state.debts.filter((d) => isOpen(d, t) && promosOf(d).some((q) => q.end > t));
    if (!open.length) return [];
    const sf = sweepForecast();
    const sim = sf?.promos || project().promos || [];
    const out = [];
    for (const d of open) {
      const now = replayDebt(d, t);
      const simX = sim.find((x) => (x.d || x.rule) === d);
      const gs = promoGroups(now.bs, now.bal);
      for (const b of now.bs) {
        if (b.done || b.p.end <= t) continue;
        const g = gs.find((y) => y.b === b) || { regular: 0, amt: Math.max(0, b.rem) };
        const need = round2(g.amt / promoPaysLeft(t, b.p));
        const sb = simX?.bs.find((y) => y.p.id === b.p.id && y.p.end === b.p.end);
        const stake = b.p.kind === 'deferred' ? round2(b.acc + Math.max(0, b.rem) * d.apr / 1200 * monthsApart(t, b.p.end)) : 0;
        out.push({ d, b, rem: round2(Math.max(0, b.rem)), regular: g.regular, group: g.amt, need, by: promoBy(b.p), cleared: sb?.cleared && sb.cleared !== true ? sb.cleared : (b.rem <= 0.004 ? t : null), charged: sb?.charged || 0, stake, min: ruleMin(d, now.bal, now.bs), known: !!sb });
      }
    }
    return out.sort((a, b) => a.b.p.end.localeCompare(b.b.p.end));
  }
  function promoCard() {
    const ps = promoStatus().filter((x) => x.b.p.kind === 'deferred');
    if (!ps.length) return '';
    const md = (x) => fmtDate(x).slice(0, 5);
    const f = cashForecast();
    const rows = ps.map((x) => {
      const a = f.alloc?.find((y) => y.promo && y.promo.p.id === x.b.p.id);
      const withPay = a && a.promoAfter - minsBetween(f.end, x.by > f.end ? x.by : x.b.p.end, [x.d]).length * x.min <= 0.5;
      const ok = x.group <= 0.004 || (x.cleared && x.cleared <= x.by && !x.charged);
      const name = `${esc(x.d.name)}${x.b.p.label ? ` · ${esc(x.b.p.label)}` : ''}`;
      const zero = x.b.p.kind !== 'deferred';
      const verdict = x.group <= 0.004 ? '<span class="chip up">✓ Paid off</span>'
        : zero ? `<span class="chip">Interest starts ${md(x.b.p.end)} at ${x.d.apr}% · ≈${money0(x.rem * x.d.apr / 1200)}/mo if unpaid · no catch-up</span>`
        : ok ? `<span class="chip up">✓ On track · cleared ${md(x.cleared)} in the forecast</span>`
          : withPay ? `<span class="chip up">✓ On track with the ${md(f.end)} paydown (${money0(a.amount)} here)</span>`
          : `<span class="chip down">▼ At risk${x.b.p.kind === 'deferred' ? ` · ≈${money0(x.charged || x.stake)} back interest on ${md(x.b.p.end)}` : ` · ${x.d.apr}% APR from ${md(x.b.p.end)}`}</span>`;
      return `<li class="promo-row">
        <div class="between" style="align-items:baseline;gap:8px"><b style="font-size:15px">${name}</b><b style="font-size:16px">${money0(x.rem)} <span class="small" style="font-weight:400">left</span></b></div>
        ${x.regular > 0.004 ? `<div class="promo-group small">${esc(x.b.p.label || 'Promo')} ${money0(x.rem)} + regular balance ${money0(x.regular)} = <b style="color:#fff">${money0(x.group)}</b> to clear by ${md(x.by)}<span class="promo-why">Payments go to the regular balance first, so it has to be paid before this promo can be.</span></div>` : ''}
        <div class="promo-time" aria-hidden="true"><i style="width:${Math.max(3, Math.min(100, 100 * (1 - x.rem / x.b.p.bal)))}%"></i></div>
        <div class="between small" style="gap:8px;flex-wrap:wrap"><span>Ends <b style="color:#fff">${fmtDate(x.b.p.end)}</b> · ${zero ? 'true 0%' : 'deferred interest'}</span>${zero ? '' : x.by < todayStr() && x.rem > 0.004 ? `<span>Past the 60-day mark (${md(x.by)}) · pay by ${md(x.b.p.end)}</span>` : `<span>Aim to clear by ${md(x.by)}</span>`}</div>
        ${zero ? '' : `<div class="between small" style="gap:8px;flex-wrap:wrap"><span>Needs <b style="color:#fff">${money0(x.need)}${promoPaysLeft(todayStr(), x.b.p) > 1 ? `/mo × ${promoPaysLeft(todayStr(), x.b.p)}` : ' now'}</b> · minimum ${money0(x.min)}</span>${x.group > 0.004 ? `<span>Interest at stake ≈${money0(x.stake)}</span>` : ''}</div>`}
        ${verdict}
        ${a && !withPay && !ok ? `<span class="small">The ${md(f.end)} suggested paydown puts ${money0(a.amount)} here; it still needs more before ${md(x.b.p.end)}.</span>` : ''}
      </li>`;
    }).join('');
    return `<section class="card" id="promos" style="gap:8px">
      <div class="between" style="align-items:baseline"><h2>Deferred Interest Deadlines</h2><span class="small">soonest first</span></div>
      <span class="small">Paydowns aim to clear each balance 60 days before its deadline, as a safety buffer.</span>
      <ul class="promo-list">${rows}</ul>
    </section>`;
  }

  function noPlanHint() {
    return currentIncome()
      ? 'To see a forecast, add each debt’s Min. pmt in <a href="#settings">Settings</a> or your expenses on <a href="#inputs">Inputs</a>.'
      : 'To see a forecast, add each debt’s Min. pmt in <a href="#settings">Settings</a> or your income on <a href="#inputs">Inputs</a>.';
  }

  // Home: expected cash flow per calendar month: Inputs income and expenses on their real dates (a month with five
  // Fridays gets five weekly paychecks), plus each auto-pay debt's minimum at today's balance.
  let cfSel = 0, cfAll = false;
  function cashflowMonth(k) {
    const first = `${k}-01`, last = lastDayOfMonth(k), t = todayStr();
    const ev = forecastEvents(addDaysU(first, -1), last).filter((e) => e.date >= first && e.date <= last);
    const inc = round2(sum(ev.filter((e) => e.amount > 0).map((e) => e.amount)));
    const exp = round2(-sum(ev.filter((e) => e.amount < 0).map((e) => e.amount)));
    const open = state.debts.filter((d) => isOpen(d, t) && d.dueDay);
    const auto = open.filter((d) => d.autoPay).map((d) => ({ d, amt: debtMin(d) })).filter((x) => x.amt > 0);
    const other = open.filter((d) => !d.autoPay).map((d) => ({ d, amt: debtMin(d) })).filter((x) => x.amt > 0);
    const ap = round2(sum(auto.map((x) => x.amt))), om = round2(sum(other.map((x) => x.amt)));
    return { k, inc, exp, ap, om, auto, other, net: round2(inc - exp - ap - om) };
  }
  function cashflowCard() {
    const t = todayStr(); const ms = Array.from({ length: cfAll ? 18 : 3 }, (_, i) => cashflowMonth(shiftMonth(monthKey(t), i)));
    let run = 0; const runs = ms.map((m) => (run = round2(run + m.net)));
    const low = runs.reduce((a, v, i) => (v < a.v ? { v, i } : a), { v: Infinity, i: 0 });
    const sg = (v) => `${v >= 0 ? '+' : '−'}${money0(Math.abs(v))}`;
    if (!ms.some((m) => m.inc || m.exp || m.ap)) return '';
    const sel = ms[Math.min(cfSel, ms.length - 1)];
    const out = sel.exp + sel.ap + sel.om; const base = Math.max(sel.inc, out) || 1;
    const w = (v) => `${(v / base * 100).toFixed(1)}%`;
    const row = (label, v, color, extra = '') => `<div class="between" style="font-size:13px"><span class="row" style="gap:6px"><i class="sw" style="background:${color}"></i>${label}</span><b>${money0(v)}${extra}</b></div>`;
    return `
      <section class="card" id="cashflow">
        <div class="between"><span class="lbl">Income vs. expenses &amp; debt auto-pay</span><span class="small">by month</span></div>
        <div class="between" style="align-items:baseline"><b style="font-size:16px">${monthLabel(sel.k, true)}</b><span class="small">${cfSel ? 'expected' : 'this month · actual + expected'}</span></div>
        <div class="stack" style="gap:5px">
          ${row('Income', sel.inc, '#8FA8FF')}
          <div class="bar"><div style="width:${w(sel.inc)};background:#8FA8FF"></div></div>
        </div>
        <div class="stack" style="gap:5px">
          ${row('Expenses', sel.exp, '#FFB86B')}
          <div class="bar"><div style="width:${w(sel.exp)};background:#FFB86B"></div></div>
        </div>
        <div class="between cf-sub"><span>${sel.inc - sel.exp >= 0 ? 'Left over for debt' : 'Short before debt'}</span><b class="${sel.inc - sel.exp >= 0 ? '' : 'bad'}">${sel.inc - sel.exp >= 0 ? '' : '−'}${money0(Math.abs(sel.inc - sel.exp))}</b></div>
        <div class="stack" style="gap:5px">
          ${row(`Debt auto-pay <span class="small">· ${sel.auto.length} debt${sel.auto.length === 1 ? '' : 's'}</span>`, sel.ap, '#B79CFF')}
          ${sel.om ? row(`Other minimums <span class="small">· not on auto-pay</span>`, sel.om, '#F78FB3') : ''}
          <div class="bar cf-stack"><div style="width:${w(sel.exp)};background:#FFB86B"></div><div style="width:${w(sel.ap)};background:#B79CFF"></div>${sel.om ? `<div style="width:${w(sel.om)};background:#F78FB3"></div>` : ''}</div>
          <span class="small" style="text-align:right">${sel.inc ? `Expenses + debt: ${(out / sel.inc * 100).toFixed(0)}% of income` : ''}</span>
        </div>
        <div class="between" style="padding-top:8px;border-top:1px solid var(--line);font-size:14px"><span>${sel.net >= 0 ? 'Left for extra paydowns' : 'Short this month'}</span><b class="${sel.net >= 0 ? 'good' : 'bad'}" style="font-size:18px">${sel.net >= 0 ? '' : '−'}${money0(Math.abs(sel.net))}</b></div>
        <table class="cf-tbl"><thead><tr><th>Month</th><th>In</th><th>Out</th><th>Net</th>${cfAll ? '<th>Running</th>' : ''}</tr></thead><tbody>
          ${ms.map((m, i) => `<tr data-cfm="${i}"${i === cfSel ? ' class="on"' : ''}><td>${monthLabel(m.k)}</td><td>${money0(m.inc)}</td><td>${money0(m.exp + m.ap + m.om)}</td><td class="${m.net >= 0 ? 'good' : 'bad'}">${sg(m.net)}</td>${cfAll ? `<td class="${runs[i] >= 0 ? '' : 'bad'}">${sg(runs[i])}</td>` : ''}</tr>`).join('')}
        </tbody></table>
        ${cfAll ? `<div class="cf-sum"><div class="between"><span>18-month total</span><b class="${run >= 0 ? 'good' : 'bad'}">${sg(run)}</b></div><div class="between"><span>Lowest running total</span><b class="${low.v >= 0 ? '' : 'bad'}">${sg(low.v)} <span class="small">· ${monthLabel(ms[low.i].k)}</span></b></div></div>` : ''}
        <button type="button" class="cf-more" data-cfall aria-expanded="${cfAll}">${cfAll ? 'Show 3 months' : 'Show 18-month forecast'}<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${cfAll ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'}"/></svg></button>
        <span class="small">${cfAll ? 'Next 18 months · Running adds up each month’s net from this month on' : 'Next 3 months'} · tap one to see it above. Out = expenses + debt auto-pay. Income and bills from Inputs, on their scheduled dates. Auto-pay uses each debt’s minimum at today’s balance.</span>
      </section>`;
  }
  function chartCard(proj) {
    const t = todayStr();
    const firstAsOf = state.debts.map((d) => d.asOf).reduce((a, b) => (a < b ? a : b));
    const startKey = monthKey(firstAsOf);
    const nNow = Math.max(0, monthsDiff(startKey, monthKey(t)));
    const actual = [];
    for (let j = 0; j <= nNow; j++) {
      const date = j === 0 ? firstAsOf : j === nNow ? t : lastDayOfMonth(shiftMonth(startKey, j));
      actual.push([j, totalBalanceAt(date > t ? t : date)]);
    }
    const now = actual[actual.length - 1];
    // Forecast: principal left (bottom layer) + interest still to be paid (top layer).
    const hasForecast = !proj.never && proj.months > 0;
    const prin = hasForecast ? proj.series : [];
    const futureInt = prin.map((_, k) => sum(proj.ints.slice(k)));
    const span = Math.max(1, hasForecast ? nNow + proj.months : nNow);
    const maxV = Math.max(1, ...actual.map((p) => p[1]), ...prin.map((v, k) => v + futureInt[k]));
    const X = (i) => (10 + (320 * i) / span).toFixed(1);
    const Y = (v) => (150 - (140 * v) / maxV).toFixed(1);
    const pt = (i, v) => `${X(i)},${Y(v)}`;
    const line = (pts) => pts.map(([i, v]) => pt(i, v)).join(' ');
    const endKey = shiftMonth(startKey, span);
    let layers = '';
    if (hasForecast) {
      const top = prin.map((v, k) => [nNow + k, v + futureInt[k]]);
      const bottom = prin.map((v, k) => [nNow + k, v]);
      const principalPoly = [...bottom.map(([i, v]) => pt(i, v)), pt(span, 0), pt(nNow, 0)].join(' ');
      const interestPoly = [...top.map(([i, v]) => pt(i, v)), ...[...bottom].reverse().map(([i, v]) => pt(i, v))].join(' ');
      layers = `<polygon points="${principalPoly}" fill="#8FA8FF" fill-opacity=".55"/>
          <polygon points="${interestPoly}" fill="#FFB86B" fill-opacity=".8"/>
          <polyline points="${line(top)}" fill="none" stroke="#fff" stroke-width="2" stroke-dasharray="5 4"/>`;
    }
    let ticks = [];
    for (let i = 0; i <= span; i++) if (shiftMonth(startKey, i).endsWith('-01')) ticks.push(i);
    if (!ticks.length) ticks = [0];
    const step = Math.ceil(ticks.length / 4);
    ticks = ticks.filter((_, k) => k % step === 0);
    const nowX = Number(X(now[0]));
    const totalToPay = hasForecast ? prin[0] + futureInt[0] : 0;
    const labelY = Math.max(12, Number(Y(hasForecast ? totalToPay : now[1])) - 8);
    const labelTxt = hasForecast ? `${money0(totalToPay)} to pay incl. interest` : `${money0(now[1])} today`;
    const aria = `Debt balance: ${money0(actual[0][1])} in ${monthLabel(startKey)}, ${money0(now[1])} today.` +
      (hasForecast ? ` Forecast: ${money0(prin[0])} principal plus ${money0(futureInt[0])} future interest, paid off ${monthLabel(endKey, true)}.` : ' No payoff forecast yet.');
    return `
      <section class="card">
        <div class="head"><h2>Balance over time</h2><span class="small">${monthLabel(startKey)} – ${monthLabel(endKey)}</span></div>
        <svg viewBox="0 0 340 175" width="100%" role="img" aria-label="${esc(aria)}">
          <g stroke="rgba(255,255,255,.12)"><line x1="10" y1="10" x2="330" y2="10"/><line x1="10" y1="57" x2="330" y2="57"/><line x1="10" y1="103" x2="330" y2="103"/><line x1="10" y1="150" x2="330" y2="150"/></g>
          ${layers}
          ${actual.length > 1 ? `<polyline points="${line(actual)}" fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>` : ''}
          <circle cx="${X(now[0])}" cy="${Y(now[1])}" r="5" fill="#fff"/>
          <text x="${nowX > 200 ? nowX - 6 : nowX + 8}" y="${labelY}" fill="#fff" font-size="11" font-weight="700" text-anchor="${nowX > 200 ? 'end' : 'start'}">${labelTxt}</text>
          <g fill="#C9D0F0" font-size="10">${ticks.map((i) => `<text x="${X(i)}" y="168" text-anchor="${i === 0 ? 'start' : 'middle'}">${monthLabel(shiftMonth(startKey, i))}</text>`).join('')}</g>
        </svg>
        <div class="row small" style="gap:8px 14px;flex-wrap:wrap">
          <span class="row" style="gap:6px"><span style="width:16px;height:3px;background:#fff"></span>Actual balance</span>
          ${hasForecast ? `<span class="row" style="gap:6px"><span style="width:16px;border-top:2px dashed #fff"></span>Total forecast payoff</span>
          <span class="row" style="gap:6px"><span style="width:12px;height:12px;border-radius:3px;background:#FFB86B"></span>Interest</span>
          <span class="row" style="gap:6px"><span style="width:12px;height:12px;border-radius:3px;background:rgba(143,168,255,.75)"></span>Principal</span>` : ''}
        </div>
        ${hasForecast ? `<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px" class="small">
          <div class="stack" style="gap:2px"><span>Principal left</span><b style="font-size:15px;color:#fff">${money0(prin[0])}</b></div>
          <div class="stack" style="gap:2px"><span>Future interest</span><b style="font-size:15px;color:#FFB86B">${money0(futureInt[0])}</b></div>
          <div class="stack" style="gap:2px"><span>Total to pay</span><b style="font-size:15px;color:#fff">${money0(totalToPay)}</b></div>
        </div>` : `<p class="small" style="margin:0">${proj.noPlan ? noPlanHint() : 'At the current monthly amount the balance doesn’t shrink, so there’s no payoff forecast.'}</p>`}
      </section>`;
  }

  function pieCard() {
    const m = monthlyModel();
    const g = {};
    state.categories.filter((c) => isRec(c) && c.type === 'expense').forEach((c) => { g[c.groupId || ''] = (g[c.groupId || ''] || 0) + perMonth(c); });
    Object.entries(m.once).filter(([k]) => keyType(k) === 'expense').forEach(([k, v]) => { const id = keyGroup(k) || ''; g[id] = (g[id] || 0) + v; });
    const items = Object.entries(g).map(([id, v]) => ({ name: groupName(id || null), v })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
    const total = sum(items.map((x) => x.v));
    if (!total) return `<section class="card"><h2>Spending by category</h2><p class="small" style="margin:0">No expenses yet. Add them on the Inputs tab.</p></section>`;
    const C = 2 * Math.PI * 60;
    let off = 0;
    const arcs = items.map((x, i) => {
      const len = (x.v / total) * C;
      const s = `<circle cx="80" cy="80" r="60" stroke="${PALETTE[i % PALETTE.length]}" stroke-dasharray="${len.toFixed(2)} ${C.toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}"/>`;
      off += len; return s;
    }).join('');
    const pctTxt = (v) => `${((v / total) * 100).toFixed(0)}%`;
    return `
      <section class="card">
        <div class="head"><h2>Spending by category</h2><span class="small">${m.basis === 'avg' ? 'Typical month' : 'This month so far'}</span></div>
        <div class="row" style="gap:16px;align-items:center">
          <svg viewBox="0 0 160 160" width="140" height="140" role="img" aria-label="${esc('Spending split: ' + items.map((x) => `${x.name} ${pctTxt(x.v)}`).join(', '))}" style="flex:none">
            <g transform="rotate(-90 80 80)" fill="none" stroke-width="26">${arcs}</g>
            <text x="80" y="78" text-anchor="middle" fill="#fff" font-size="17" font-weight="900">${money0(total)}</text>
            <text x="80" y="95" text-anchor="middle" fill="#C9D0F0" font-size="10">per month</text>
          </svg>
          <ul class="legend">${items.map((x, i) => `<li><span class="sw" style="background:${PALETTE[i % PALETTE.length]}"></span><span style="flex:1">${esc(x.name)}</span><b>${pctTxt(x.v)}</b></li>`).join('')}</ul>
        </div>
        <span class="small">Items are grouped by their Category (set on Inputs, managed in <a href="#settings">Settings</a>).</span>
      </section>`;
  }

  function varianceCard() {
    const cur = monthKey(todayStr());
    const rr = runRates();
    const head = `<div class="stack"><h2>${MONTHS_LONG[Number(cur.slice(5)) - 1]} vs. monthly average</h2><span class="small">One-time items by Category, month to date vs. average of prior months · within ±5% = neutral. Recurring items are fixed, so they’re left out.</span></div>`;
    if (!rr) return `<section class="card">${head}<p class="small" style="margin:0">The comparison starts after your first full calendar month of entries.</p></section>`;
    const curTotals = byGroup(thisMonthOnce());
    const avgs = byGroup(rr.avg);
    const ids = [...new Set([...Object.keys(curTotals), ...Object.keys(avgs)])].filter((k) => (curTotals[k] || 0) || (avgs[k] || 0));
    const both = (gid) => ids.filter((k) => k.split('|')[0] === gid).length > 1;
    const label = (k) => { const [gid, type] = k.split('|'); return groupName(gid || null) + (both(gid) ? ` (${type})` : ''); };
    ids.sort((a, b) => (a.endsWith('income') === b.endsWith('income') ? label(a).localeCompare(label(b)) : a.endsWith('income') ? -1 : 1));
    const rows = ids.map((id) => {
      const type = id.split('|')[1];
      const c = curTotals[id] || 0, a = avgs[id] || 0, diff = c - a;
      const p = a ? diff / a : null;
      let cls = '';
      if (p != null && Math.abs(p) > MATERIALITY) cls = (type === 'income' ? diff > 0 : diff < 0) ? 'good' : 'bad';
      const sign = diff > 0.004 ? '+' : diff < -0.004 ? '−' : '';
      const pTxt = p == null ? '—' : `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p * 100).toFixed(1)}%`;
      return `<tr><td>${esc(label(id))}</td><td>${money0(c)}</td><td>${money0(a)}</td><td class="${cls}">${sign}${money0(Math.abs(diff))}</td><td class="${cls}">${pTxt}</td></tr>`;
    }).join('');
    return `
      <section class="card">${head}
        <table class="t"><thead><tr><th>Category</th><th>${MONTHS[Number(cur.slice(5)) - 1]}</th><th>Avg</th><th>$ Var</th><th>% Var</th></tr></thead><tbody>${rows || '<tr><td colspan="5">No entries yet.</td></tr>'}</tbody></table>
        <div class="row small" style="gap:14px;flex-wrap:wrap"><span><span class="good">■</span> Favorable &gt;5%</span><span><span class="bad">■</span> Unfavorable &gt;5%</span><span>■ Within ±5%</span></div>
      </section>`;
  }

  const DEBT_SORTS = { name: ['Name', 'A–Z'], apr: ['APR %', 'Highest APR first'], left: ['Amount left', 'Largest amount left first'] };
  function sortDebts(by, t) {
    return [...state.debts].sort((a, b) => by === 'name' ? a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
      : by === 'apr' ? b.apr - a.apr || debtBalanceAt(b, t) - debtBalanceAt(a, t)
        : debtBalanceAt(b, t) - debtBalanceAt(a, t) || b.apr - a.apr);
  }
  const sortBox = (by, attr) => `<div class="row" style="gap:8px"><span class="small">Sort</span><div class="segbox" role="group" aria-label="Sort debts by">${Object.entries(DEBT_SORTS).map(([k, [l]]) => `<button type="button" aria-pressed="${k === by}" ${attr}="${k}">${l}</button>`).join('')}</div></div>`;
  function bindSort(attr, key) {
    app.querySelectorAll(`[${attr}]`).forEach((b) => b.onclick = () => { state[key] = b.getAttribute(attr); if (save()) { render(true); app.querySelector(`[${attr}="${state[key]}"]`)?.focus(); } });
  }
  function debtsCard() {
    const t = todayStr();
    const by = DEBT_SORTS[state.debtSort] ? state.debtSort : 'apr';
    const list = sortDebts(by, t);
    const rows = list.map((d) => {
      const bal = debtBalanceAt(d, t);
      const pct = d.balance > 0 ? Math.min(100, Math.max(0, (1 - bal / d.balance) * 100)) : 100;
      const right = d.paidOff && d.paidOff <= t ? `<span class="good">Paid off ${fmtDate(d.paidOff)}</span>` : `${money0(bal)} left`;
      return `<div class="stack" style="gap:5px"><div class="between" style="font-size:13px"><span><b>${esc(d.name)}</b> · ${d.apr}% APR</span><span>${right}</span></div><div class="bar thin"><div style="width:${pct}%"></div></div></div>`;
    }).join('');
    return `<section class="card">
      <div class="between" style="align-items:baseline"><h2>Debts</h2><span class="small">${DEBT_SORTS[by][1]}</span></div>
      ${sortBox(by, 'data-dsort')}
      <div class="stack" style="gap:10px">${rows}</div>
    </section>`;
  }
  function bindHome() {
    app.querySelectorAll('[data-cfm]').forEach((r) => { r.onclick = () => { cfSel = Number(r.dataset.cfm); render(true); document.getElementById('cashflow')?.scrollIntoView({ block: 'start' }); }; });
    const cfa = app.querySelector('[data-cfall]');
    if (cfa) cfa.onclick = () => { cfAll = !cfAll; if (!cfAll && cfSel > 2) cfSel = 0; render(true); };
    bindSort('data-dsort', 'debtSort');
  }

  /* Inputs */
  const CHEV = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#C9D0F0" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
  const pills = (c) => `<span class="tag ${c.type === 'income' ? 'income' : ''}">${c.type === 'income' ? 'Income' : 'Expense'}</span>`;
  const cardDates = {}; // posting date chosen on each one-time card
  const blankCat = () => ({ name: '', groupId: '', type: 'expense', freq: 'once', amount: '', date: todayStr(), desc: '', forecast: true,
    every: 'monthly', mode: 'weekday', day: '', weekday: dowOf(todayStr()), d1: '', d2: '', start: todayStr() });
  const catToForm = (c) => {
    const r = c.rep || {};
    return { name: c.name, groupId: c.groupId || '', type: c.type, freq: c.freq || 'once', amount: c.amount ? c.amount.toFixed(2) : '', date: todayStr(), desc: c.desc || '', forecast: true,
      every: r.every || 'monthly', mode: r.mode || 'weekday', day: r.day ? String(r.day) : '', weekday: r.weekday ?? dowOf(todayStr()),
      d1: r.d1 ? String(r.d1) : '', d2: r.d2 ? String(r.d2) : '', start: r.start || todayStr() };
  };
  let ncForm = blankCat();

  // Fields for "Add New Item" and the edit sheet. `posting`: one-time shows amount + posting date
  // (a single History posting); in the edit sheet a one-time category has no amount of its own.
  function catFields(p, f, posting) {
    const rec = f.freq === 'recurring';
    const seg = (key, opts) => `<div class="segbox" role="group" aria-label="${key}">${opts.map(([v, l]) => `<button type="button" aria-pressed="${String(f[key]) === String(v)}" data-set="${key}:${v}">${l}</button>`).join('')}</div>`;
    const date = (key, label) => `<div class="stack"><label class="f" for="${p}-${key}">${label}</label><div class="fld"><input id="${p}-${key}" data-f="${key}" type="date" value="${esc(f[key])}"></div></div>`;
    const dom = (key, label) => `<div class="stack"><label class="f" for="${p}-${key}">${label}</label><div class="fld"><input id="${p}-${key}" data-f="${key}" inputmode="numeric" placeholder="1–31" value="${esc(f[key])}"><span class="pre">of month</span></div></div>`;
    const wd = `<div class="wd" role="group" aria-label="Day of week">${DOW.map((d, i) => `<button type="button" aria-pressed="${Number(f.weekday) === i}" aria-label="${d}" data-set="weekday:${i}">${d[0]}</button>`).join('')}</div>`;
    let rep = '';
    if (rec) {
      let body;
      if (f.every === 'monthly') body = `<div class="grid2" style="gap:8px">${dom('day', 'Day of month')}${date('start', 'Starts on')}</div><span class="small" style="font-size:11px">Months without that day (e.g. 31st) use the last day.</span>`;
      else if (f.every === 'weekly') body = `<span class="f">Day of week</span>${wd}${date('start', 'Starts on')}`;
      else if (f.every === 'annual') body = `${date('start', 'Date each year')}<span class="small" style="font-size:11px">${validDate(f.start) ? `Posts every year on ${MONTHS_LONG[Number(f.start.slice(5, 7)) - 1]} ${Number(f.start.slice(8))}, starting ${fmtDate(f.start)}.` : 'Pick the first date it’s due.'} Counted as 1/12 of the amount per month in averages.</span>`;
      else if (f.mode === 'weekday') body = `${seg('mode', [['weekday', 'Day of week'], ['dom', 'Days of month']])}${wd}${date('start', 'First payday')}<span class="small" style="font-size:11px">Every other ${DOW[f.weekday]} from the first payday.</span>`;
      else body = `${seg('mode', [['weekday', 'Day of week'], ['dom', 'Days of month']])}<div class="grid2" style="gap:8px">${dom('d1', '1st day')}${dom('d2', '2nd day')}</div>${date('start', 'Starts on')}<span class="small" style="font-size:11px">Twice a month on these days. Use 31 for the last day of the month.</span>`;
      rep = `<div class="rep-panel"><span class="f">Repeats</span>${seg('every', [['annual', 'Annual'], ['monthly', 'Monthly'], ['biweekly', 'Every 2 weeks'], ['weekly', 'Weekly']])}${body}</div>`;
    }
    const showAmt = rec || posting;
    return `
      <div class="stack"><label class="f" for="${p}-name">Item</label><div class="fld"><input id="${p}-name" data-f="name" maxlength="40" placeholder="Item name, e.g. Gym membership" value="${esc(f.name)}"></div></div>
      <div class="stack"><div class="between" style="align-items:baseline"><label class="f" for="${p}-grp">Category</label><a href="#settings" style="font-size:12px" data-tosettings>Manage in Settings</a></div>
        <div class="fld"><select id="${p}-grp" data-f="groupId">${groupsAZ().map((g) => `<option value="${g.id}"${g.id === f.groupId ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}<option value=""${!f.groupId ? ' selected' : ''}>Uncategorized</option></select><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#C9D0F0" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></div></div>
      <div class="row" style="gap:8px">${seg('type', [['income', 'Income'], ['expense', 'Expense']])}${seg('freq', [['once', 'One-time'], ['recurring', 'Recurring']])}</div>
      ${showAmt ? `<div class="grid2" style="gap:8px">
        <div class="stack"><label class="f" for="${p}-amt">Amount</label>${moneyField(p + '-amt', f.amount).replace('<input ', '<input data-f="amount" ')}</div>
        ${!rec ? date('date', 'Posting date') : ''}
      </div>` : ''}
      ${rep}
      ${showAmt ? `<div class="stack"><label class="f" for="${p}-desc">Description (optional)</label><div class="fld"><input id="${p}-desc" data-f="desc" maxlength="60" placeholder="Optional note" value="${esc(f.desc)}"></div></div>` : ''}`;
  }
  function bindCatFields(root, f, rerender) {
    root.querySelectorAll('[data-f]').forEach((el) => { el.addEventListener('input', () => { f[el.dataset.f] = el.value; }); el.addEventListener('change', () => { f[el.dataset.f] = el.value; }); });
    root.querySelector('[data-tosettings]')?.addEventListener('click', () => { layer.innerHTML = ''; });
    // A weekday schedule keeps its start date on the chosen weekday.
    root.querySelector('[data-f="start"]')?.addEventListener('change', (ev) => {
      if (validDate(ev.target.value) && byWeekday(f)) { f.weekday = dowOf(ev.target.value); rerender(); }
      else if (validDate(ev.target.value) && f.every === 'annual') { f.start = ev.target.value; rerender(); }
    });
    root.querySelectorAll('[data-set]').forEach((b) => b.onclick = () => {
      const [k, v] = b.dataset.set.split(':');
      if (k === 'weekday') { f.weekday = Number(v); if (validDate(f.start)) f.start = alignTo(f.start, f.weekday); }
      else {
        f[k] = v;
        if ((k === 'every' || k === 'mode') && byWeekday(f) && validDate(f.start)) f.weekday = dowOf(f.start);
      }
      rerender();
    });
  }
  function validateCat(f, posting, self) {
    const name = f.name.trim();
    const label = name || 'This item';
    if (!name) return { error: 'Enter an item name' };
    if (state.categories.some((c) => c !== self && c.name.toLowerCase() === name.toLowerCase())) return { error: `${name} already exists — use its card` };
    const out = { name, groupId: f.groupId || null, type: f.type, freq: f.freq, forecast: true };
    if (f.freq === 'once') {
      if (!posting) return { cat: { ...out, amount: null, rep: null, desc: '' } };
      const amt = parseMoney(f.amount);
      if (!(amt > 0)) return { error: `${label}: enter an amount greater than $0` };
      if (!validDate(f.date)) return { error: `${label}: pick a posting date` };
      return { posting: { ...out, amount: amt, date: f.date, desc: f.desc.trim() } };
    }
    const amt = parseMoney(f.amount);
    if (!(amt > 0)) return { error: `${label}: enter an amount greater than $0` };
    if (!validDate(f.start)) return { error: `${label}: pick the start date` };
    const dayOk = (v) => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 31 ? n : null; };
    const rep = { every: f.every, mode: f.mode, day: null, weekday: Number(f.weekday), d1: null, d2: null, start: f.start };
    if (f.every === 'monthly') { rep.day = dayOk(f.day); if (!rep.day) return { error: `${label}: day of month must be 1–31` }; }
    else if (f.every === 'annual') { /* yearly on the start date */ }
    else if (f.every === 'biweekly' && f.mode === 'dom') {
      rep.d1 = dayOk(f.d1); rep.d2 = dayOk(f.d2);
      if (!rep.d1 || !rep.d2) return { error: `${label}: both days of month must be 1–31` };
      if (rep.d1 === rep.d2) return { error: `${label}: pick two different days` };
      if (rep.d1 > rep.d2) [rep.d1, rep.d2] = [rep.d2, rep.d1];
    } else rep.start = alignTo(f.start, rep.weekday);
    return { cat: { ...out, amount: amt, rep, desc: f.desc.trim() } };
  }

  function viewInputs() {
    const t = todayStr();
    const order = (a, b) => (a.type === b.type ? a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) : a.type === 'income' ? -1 : 1);
    // Recurring: income before expenses, then by Category, then item name.
    const recs = state.categories.filter(isRec).sort((a, b) => (a.type === b.type ? 0 : a.type === 'income' ? -1 : 1)
      || groupName(a.groupId).localeCompare(groupName(b.groupId), undefined, { sensitivity: 'base' }) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    const onces = state.categories.filter((c) => !isRec(c)).sort((a, b) => (a.type === b.type ? 0 : a.type === 'income' ? -1 : 1));
    const recent = state.entries.filter((e) => e.type !== 'payment').sort(byNewest).slice(0, 6);
    const rr = runRates();
    const net = recurringMonthly('income') - recurringMonthly('expense');
    const recRow = (c) => {
      const nx = nextOcc(c);
      return `<li><button class="rec-row" data-editcat="${c.id}" aria-label="Edit ${esc(c.name)}, ${esc(groupName(c.groupId))}">
        <span class="stack" style="gap:3px;min-width:0"><b style="font-size:15px">${esc(c.name)}</b><span class="row" style="gap:5px;flex-wrap:wrap;margin-top:2px">${pills(c)}</span></span>
        <span class="stack r" style="gap:3px;align-items:flex-end"><b style="font-size:15px" class="${c.type === 'income' ? 'good' : ''}">${c.type === 'income' ? '+' : '−'}${money(c.amount)}</b><span class="small" style="font-size:11px">${scheduleText(c)}<br>${nx ? `Next ${fmtDate(nx).slice(0, 5)}` : 'Ended'}</span></span>
        ${CHEV}</button></li>`;
    };
    // Collapsible Category groups, in the same order as before (income first, then by Category name).
    const shut = new Set(Array.isArray(state.inpCollapsed) ? state.inpCollapsed : []);
    const grps = [];
    for (const c of recs) { const k = c.groupId || 'none'; let g = grps.find((x) => x.k === k); if (!g) grps.push(g = { k, items: [] }); g.items.push(c); }
    const recRows = grps.map((g) => {
      const open = !shut.has(g.k);
      const mo = round2(sum(g.items.map((c) => (c.type === 'income' ? 1 : -1) * perMonth(c))));
      return `<li class="rg${open ? ' open' : ''}"><button type="button" class="rg-head" data-rg="${esc(g.k)}" aria-expanded="${open}">
          <svg class="rg-chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
          <span class="stack" style="gap:1px;min-width:0"><b>${esc(g.k === 'none' ? 'Uncategorized' : groupName(g.k))}</b><span class="small" style="font-size:11px">${g.items.length} item${g.items.length === 1 ? '' : 's'}</span></span>
          <span class="stack r" style="gap:1px;align-items:flex-end"><b class="${mo >= 0 ? 'good' : ''}">${mo >= 0 ? '+' : '−'}${money0(Math.abs(mo))}</b><span class="small" style="font-size:11px">per month</span></span>
        </button>${open ? `<ul class="rg-items">${g.items.map(recRow).join('')}</ul>` : ''}</li>`;
    }).join('');
    const allShut = grps.length && grps.every((g) => shut.has(g.k)), allOpen = grps.every((g) => !shut.has(g.k));
    const onceCard = (c) => {
      const avg = rr?.avg[c.id];
      const note = 'Future-dated postings count in the cash forecast on their date';
      return `
        <div class="card" style="gap:8px">
          <div class="between"><span class="stack" style="gap:2px"><label for="amt-${c.id}" style="font-size:15px;font-weight:700">${esc(c.name)}</label><span class="small">${esc(groupName(c.groupId))}</span></span><span class="row" style="gap:5px">${pills(c)}<button class="icon-btn" style="min-width:32px" data-editcat="${c.id}" aria-label="Edit ${esc(c.name)}">${CHEV}</button></span></div>
          ${c.type === 'income' ? `<div class="fld"><input id="desc-${c.id}" maxlength="60" placeholder="Description, e.g. Year-end bonus" aria-label="Description for ${esc(c.name)}"></div>` : ''}
          <div class="row">${moneyField('amt-' + c.id).replace('class="fld"', 'class="fld" style="flex:1;min-width:0"')}<div class="fld" style="width:136px;flex:none"><input id="date-${c.id}" type="date" value="${cardDates[c.id] || t}" aria-label="Posting date for ${esc(c.name)}"></div><button class="btn" style="padding:0 12px;flex:none" data-submit="${c.id}">Submit</button></div>
          <span class="small" style="font-size:11px">${note}${avg ? ` · avg ${money0(avg)}/mo` : ''}</span>
        </div>`;
    };
    return `
      <header class="page"><div class="stack"><h1>Inputs</h1><span class="sub">Recurring items post themselves. Enter one-time amounts below.</span></div></header>
      ${subnav('inputs', INP_TABS)}
      ${paneOpen('inputs', INP_TABS, 'recurring')}
      <section class="card" style="gap:2px" id="recurring">
        <div class="between" style="align-items:center;margin-bottom:6px"><h2>Recurring</h2>${recs.length ? `<span class="row" style="gap:6px"><button type="button" class="rg-all" data-rgall="0"${allOpen ? ' disabled' : ''}>Expand all</button><button type="button" class="rg-all" data-rgall="1"${allShut ? ' disabled' : ''}>Collapse all</button></span>` : ''}</div>
        <span class="small" style="margin-bottom:4px">No posting needed. These amounts are used everywhere: Home averages, payoff timeline and the cash forecast on the Forecast tab.</span>
        ${recs.length ? '<span class="small" style="font-size:11px;margin-bottom:4px">Grouped by category, income first · tap a category to open or close it · tap an item to edit</span>' : ''}
        ${recs.length ? `<ul style="list-style:none;margin:0;padding:0">${recRows}</ul>
        <div class="between" style="padding:10px 12px;margin-top:6px;border-radius:12px;background:var(--field);font-size:13px"><span style="color:var(--muted)">Net recurring per month</span><b style="font-size:15px">${net >= 0 ? '+' : '−'}${money0(Math.abs(net))}</b></div>`
        : '<p class="small" style="margin:6px 0 0">No recurring items yet. Add one below with <b>Recurring</b> selected (e.g. Salary every 2 weeks, or House Rent monthly), or tap ⟩ on a one-time card to switch it.</p>'}
      </section>
      </div>
      ${paneOpen('inputs', INP_TABS, 'onetime')}
      <div class="stack" style="gap:2px;margin-top:6px" id="onetime"><h2 style="margin:0;font-size:16px;font-weight:900">One-time</h2><span class="small">Each Submit records a posting in All activity. Postings dated after today count in the cash forecast on that exact date.</span></div>
      ${onces.map(onceCard).join('')}
      </div>
      ${paneOpen('inputs', INP_TABS, 'addnew')}
      <section class="card dashed" id="addnew">
        <div class="row"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><h2>Add New Item</h2></div>
        <div data-ncform style="display:flex;flex-direction:column;gap:10px">${catFields('nc', ncForm, true)}</div>
        <span class="small" data-ncnote style="color:#FFD88A">${ncNote(ncForm)}</span>
        <button class="btn block" data-newcat>Submit</button>
      </section>
      </div>
      <section class="card">
        <div class="head"><h2>Recent postings</h2><a href="#payments/history" style="font-size:13px">All activity</a></div>
        ${recent.length ? `<ul class="list">${recent.map((e) => `<li><span>${esc(entryLabel(e))} ${e.date > t ? SCHED : ''}<br><span class="small">${fmtDate(e.date)}</span></span><b>${signed(e)}</b></li>`).join('')}</ul>` : '<p class="small" style="margin:0">Nothing recorded yet.</p>'}
      </section>`;
  }
  const ncNote = (f) => (f.freq === 'once'
    ? 'One-time: records a single posting in All activity. It won’t be kept as an item. Choose Recurring to keep it in the list above.'
    : 'Recurring: kept in the list above and used every period. Nothing is posted to All activity.');
  function bindInputs() {
    const t = todayStr();
    app.querySelectorAll('[id^="date-"]').forEach((el) => el.onchange = () => { cardDates[el.id.slice(5)] = el.value; });
    app.querySelectorAll('[data-submit]').forEach((b) => b.onclick = async () => {
      const cat = catById(b.dataset.submit);
      const input = app.querySelector('#amt-' + cat.id);
      const amt = parseMoney(input.value);
      const date = app.querySelector('#date-' + cat.id).value;
      const desc = app.querySelector('#desc-' + cat.id)?.value.trim() || '';
      if (!(amt > 0)) { toast('Enter an amount greater than $0'); input.focus(); return; }
      if (!validDate(date)) { toast('Pick a posting date'); return; }
      const future = date > t ? `<p style="margin-top:8px;font-size:14px">It’s dated after today, so it shows as <b>Scheduled</b> until then and counts in the cash forecast on the Forecast tab on that date.</p>` : '';
      const ok = await ask({ title: 'Confirm entry', message: `Confirming to record <b>${money(amt)}</b> for <b>${esc(cat.name)}</b>${desc ? ` (${esc(desc)})` : ''} on ${fmtDate(date)}.${future}` });
      if (!ok) return;
      state.entries.push({ id: uid(), type: cat.type, categoryId: cat.id, amount: amt, date, description: desc, createdAt: Date.now() });
      delete cardDates[cat.id];
      if (save()) { toast(`Recorded ${money(amt)} for ${cat.name}`); render(true); }
    });
    app.querySelectorAll('[data-editcat]').forEach((b) => b.onclick = () => openCatSheet(b.dataset.editcat));
    const setShut = (keys) => { state.inpCollapsed = [...new Set(keys)]; save(); render(true); };
    app.querySelectorAll('[data-rg]').forEach((b) => b.onclick = () => {
      const cur = Array.isArray(state.inpCollapsed) ? state.inpCollapsed : [], k = b.dataset.rg;
      setShut(cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k]);
    });
    app.querySelectorAll('[data-rgall]').forEach((b) => b.onclick = () => setShut(b.dataset.rgall === '1' ? [...app.querySelectorAll('[data-rg]')].map((x) => x.dataset.rg) : []));
    const formEl = app.querySelector('[data-ncform]');
    const noteEl = app.querySelector('[data-ncnote]');
    const redraw = () => { formEl.innerHTML = catFields('nc', ncForm, true); noteEl.textContent = ncNote(ncForm); bindCatFields(formEl, ncForm, redraw); };
    bindCatFields(formEl, ncForm, redraw);
    app.querySelector('[data-newcat]').onclick = async () => {
      const r = validateCat(ncForm, true, null);
      if (r.error) return toast(r.error);
      if (r.posting) {
        const p = r.posting;
        const ok = await ask({ title: 'Confirm entry', message: `Confirming to record <b>${money(p.amount)}</b> for <b>${esc(p.name)}</b>${p.desc ? ` (${esc(p.desc)})` : ''} on <b>${fmtDate(p.date)}</b>.
          <ul><li><span>Type</span><b>${p.type === 'income' ? 'Income' : 'Expense'} · One-time</b></li><li><span>Category</span><b>${esc(groupName(p.groupId))}</b></li></ul>
          <p style="font-size:14px">This adds one posting to All activity. ${esc(p.name)} won’t be kept as an item; it counts toward ${esc(groupName(p.groupId))} on Home.</p>` });
        if (!ok) return;
        state.entries.push({ id: uid(), type: p.type, categoryId: null, name: p.name, groupId: p.groupId, forecast: p.forecast, amount: p.amount, date: p.date, description: p.desc, createdAt: Date.now() });
        ncForm = blankCat();
        if (save()) { toast(`Recorded ${money(p.amount)} for ${p.name}`); render(true); }
        return;
      }
      const c = { id: 'c_' + uid(), builtin: false, ...r.cat };
      const nx = nextOcc(c);
      const ok = await ask({ title: 'Add recurring item', message: `Add <b>${esc(c.name)}</b> (${esc(groupName(c.groupId))}): ${c.type === 'income' ? 'income' : 'expense'} of <b>${money(c.amount)}</b>, ${scheduleText(c).toLowerCase()}${nx ? `, next on ${fmtDate(nx)}` : ''}.
        <p style="margin-top:8px;font-size:14px">Nothing is posted to All activity. It’s used in Home averages and the payoff timeline, and in the cash forecast.</p>` });
      if (!ok) return;
      state.categories.push(c);
      ncForm = blankCat();
      if (save()) { toast(`Added ${c.name} — timeline recalculated`); render(true); }
    };
  }
  function openCatSheet(id) {
    const c = catById(id);
    if (!c) return;
    const f = catToForm(c);
    const nx = nextOcc(c);
    const close = openLayer(`
      <div class="overlay sheet-wrap" data-bg>
        <div class="sheet dark" role="dialog" aria-modal="true" aria-labelledby="cs-t">
          <div class="grab" aria-hidden="true"></div>
          <div class="between" style="align-items:baseline"><h2 id="cs-t" style="margin:0;font-size:20px;font-weight:900">Edit item</h2><span class="small">${isRec(c) && nx ? `Next posting ${fmtDate(nx)}` : ''}</span></div>
          <div data-cform style="display:flex;flex-direction:column;gap:10px">${catFields('ce', f, false)}</div>
          <span class="small" data-cnote></span>
          <button class="btn block" data-csave>Save changes &amp; recalculate</button>
          <div class="seg"><button class="btn2" data-ccancel>Cancel</button><button class="btn-danger" data-cdel>Delete item</button></div>
        </div>
      </div>`);
    const q = (s) => layer.querySelector(s);
    const formEl = q('[data-cform]');
    const note = () => { q('[data-cnote]').textContent = f.freq === 'once' && isRec(c) ? 'Switching to One-time keeps the item for manual postings; past months stay as they were.' : f.freq === 'recurring' && !isRec(c) ? 'Switching to Recurring: past postings stay in All activity; from now on the recurring amount is used.' : ''; };
    const redraw = () => { formEl.innerHTML = catFields('ce', f, false); bindCatFields(formEl, f, redraw); note(); };
    bindCatFields(formEl, f, redraw); note();
    q('[data-bg]').onclick = (ev) => { if (ev.target.hasAttribute('data-bg')) close(); };
    q('[data-ccancel]').onclick = close;
    q('[data-csave]').onclick = () => {
      const r = validateCat(f, false, c);
      if (r.error) return toast(r.error);
      Object.assign(c, r.cat);
      state.entries.forEach((e) => { if (e.categoryId === c.id && e.type !== c.type && e.type !== 'payment') e.type = c.type; });
      close();
      if (save()) { toast(`Saved ${c.name} — timeline recalculated`); render(true); }
    };
    q('[data-cdel]').onclick = async () => {
      const posts = state.entries.filter((e) => e.categoryId === c.id);
      const ok = await ask({ title: 'Delete item?', message: `Delete <b>${esc(c.name)}</b>?${posts.length ? ` Its ${posts.length === 1 ? 'posting stays' : `${posts.length} postings stay`} in All activity as ${posts.length === 1 ? 'a one-time entry' : 'one-time entries'}.` : ''}`, ok: 'Delete', danger: true });
      if (!ok) return;
      posts.forEach((e) => { e.categoryId = null; e.name = c.name; e.groupId = c.groupId || null; e.forecast = !!c.forecast; });
      state.categories = state.categories.filter((x) => x.id !== c.id);
      close();
      if (save()) { toast(`Deleted ${c.name}`); render(true); }
    };
  }

  /* Payments */
  let payDate = todayStr();
  let payPreset = null; // { debtId, amount } set from Strategy's suggested paydown
  function viewPayments() {
    const t = todayStr();
    const open = sortByApr(state.debts.filter((d) => isOpen(d, t)));
    const closedDebts = state.debts.filter((d) => !isOpen(d, t));
    const head = `<header class="page"><div class="stack"><h1>Payments</h1><span class="sub">Record a payment toward a specific debt</span></div></header>`;
    if (!state.debts.length) return head + `<section class="card"><div class="empty">Add your debts in Settings first.<a class="btn" href="#settings" style="display:inline-flex;align-items:center;text-decoration:none">Go to Settings</a></div></section>`;
    const cur = monthKey(t);
    const monthPays = state.entries.filter((e) => e.type === 'payment' && monthKey(e.date) === cur);
    const paidMonth = sum(monthPays.map((e) => e.amount));
    const min = totalMin();
    const recent = state.entries.filter((e) => e.date <= todayStr()).sort(byNewest).slice(0, 5);
    const diff = paidMonth - min;
    return head + `
      <section class="card">
        <h2>Record a payment</h2>
        ${open.length ? `
        <div class="stack"><label class="f" for="p-debt">Debt <span style="color:#9EA7D6">· highest APR first</span></label><div class="fld"><select id="p-debt">${open.map((d) => `<option value="${d.id}"${payPreset?.debtId === d.id ? ' selected' : ''}>${esc(d.name)} · ${d.apr}% · ${money0(debtBalanceAt(d, t))} left</option>`).join('')}</select></div></div>
        <div class="grid2">
          <div class="stack"><label class="f" for="p-amt">Amount</label>${moneyField('p-amt', payPreset ? payPreset.amount.toFixed(2) : '')}</div>
          <div class="stack"><label class="f" for="p-date">Date</label><div class="fld"><input id="p-date" type="date" value="${payDate}"></div></div>
        </div>
        <button class="btn block" data-pay>Submit payment</button>` : '<p class="small" style="margin:0">All debts are paid off.</p>'}
      </section>
      <section class="card light">
        <span class="lbl">Paid toward debt · ${MONTHS_LONG[Number(cur.slice(5)) - 1]}</span>
        <div class="row" style="align-items:baseline"><span class="big" style="font-size:30px">${money0(paidMonth)}</span><span style="font-size:14px;color:var(--ink-muted)">vs. ${money0(min)} minimum</span></div>
        <span style="font-size:13px;font-weight:700;color:${diff >= 0 ? '#2F7A50' : '#A8322B'}">${min ? (diff >= 0 ? `${money0(diff)} above minimum this month` : `${money0(-diff)} to go to reach the minimum`) : 'Add each debt’s Min. pmt in Settings'}</span>
      </section>
      <section class="card" style="gap:0">
        <div class="between" style="margin-bottom:8px;align-items:baseline"><h2>By debt</h2><span class="small">Highest APR, then balance</span></div>
        ${[...open, ...closedDebts].map((d) => {
          const bal = debtBalanceAt(d, t);
          const pct = d.balance > 0 ? Math.min(100, Math.max(0, (1 - bal / d.balance) * 100)) : 100;
          const paid = sum(monthPays.filter((e) => e.debtId === d.id).map((e) => e.amount));
          const closed = !isOpen(d, t);
          const share = debtMin(d);
          const due = nextDue(d);
          return `<div class="stack" style="gap:6px;padding:10px 0;border-top:1px solid var(--line)">
            <div class="between" style="font-size:14px"><span><b>${esc(d.name)}</b> · ${d.apr}% APR</span><span>${closed ? '<span class="good">Paid off</span>' : `${money0(bal)} left`}</span></div>
            <div class="bar thin"><div style="width:${pct}%"></div></div>
            ${closed ? '' : `<div class="between small"><span>Paid this month <b style="color:#fff">${money0(paid)}</b></span><span>Min. ${money0(share)}${due ? ` due ${fmtDate(due).slice(0, 5)}` : ''} ${paid >= share - 0.5 && share > 0 ? '<span class="good">✓ met</span>' : ''}</span></div>`}
          </div>`;
        }).join('')}
      </section>
      <section class="card">
        <div class="head"><h2>Recent activity</h2><span class="small">payments, income &amp; expenses</span></div>
        ${recent.length ? `<ul style="list-style:none;margin:0;padding:0">${recent.map((e) => `<li><button class="hist-row" data-edit="${e.id}" aria-label="${esc(`Edit ${entryLabel(e)}, ${money(e.amount)}, ${fmtDate(e.date)}`)}"><span class="name"><span class="dot" style="background:${DOT[e.type]}"></span><span>${esc(entryLabel(e))}</span>${e.auto ? '<span class="tag income" style="font-size:10px;padding:2px 6px">AUTO</span>' : ''}</span><b class="r">${signed(e)}</b><span class="r small" style="font-size:13px">${fmtShort(e.date)}</span></button></li>`).join('')}</ul>` : '<p class="small" style="margin:0">Nothing recorded yet.</p>'}
        <a class="btn2 block linkbtn" href="#payments/history" style="margin-top:6px">All activity ›</a>
      </section>`;
  }
  function bindPayments() {
    app.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => openEdit(b.dataset.edit));
    const btn = app.querySelector('[data-pay]');
    if (!btn) return;
    app.querySelector('#p-date').onchange = (e) => { payDate = validDate(e.target.value) ? e.target.value : todayStr(); };
    btn.onclick = async () => {
      const debt = debtById(app.querySelector('#p-debt').value);
      const amtEl = app.querySelector('#p-amt');
      const amt = parseMoney(amtEl.value);
      if (!(amt > 0)) { toast('Enter an amount greater than $0'); amtEl.focus(); return; }
      if (!validDate(payDate)) { toast('Pick a payment date'); return; }
      const bal = debtBalanceAt(debt, payDate);
      const over = amt > bal + 0.004 ? `<br><br>Note: this is more than the ${money(bal)} balance on that date.` : '';
      const early = payDate <= debt.asOf ? `<br><br>Note: this date is on or before the balance “as of” date (${fmtDate(debt.asOf)}), so it won’t change the balance.` : '';
      const ok = await ask({ title: 'Confirm payment', message: `Confirming to record a <b>${money(amt)}</b> payment to <b>${esc(debt.name)}</b> on ${fmtDate(payDate)}.${over}${early}` });
      if (!ok) return;
      state.entries.push({ id: uid(), type: 'payment', debtId: debt.id, amount: amt, date: payDate, description: '', createdAt: Date.now() });
      payPreset = null;
      if (save()) { toast(`Recorded ${money(amt)} payment to ${debt.name}`); render(); }
    };
  }

  /* History */
  let histFilter = 'all';
  let histLimit = 60;
  const DOT = { income: '#7EEBB0', expense: '#C9D0F0', payment: '#8FA8FF' };
  function viewHistory() {
    const filtered = state.entries.filter((e) => histFilter === 'all' || e.type === histFilter).sort(byNewest);
    const shown = filtered.slice(0, histLimit);
    const chip = (v, l) => `<button class="chip" aria-pressed="${histFilter === v}" data-filter="${v}">${l}</button>`;
    return `
      <a class="back" href="#payments"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>Payments</a>
      <header class="page" style="margin-top:-6px"><div class="stack"><h1>All activity</h1><span class="sub">Tap an entry to edit or delete it</span></div></header>
      <div class="chips" role="group" aria-label="Filter">${chip('all', 'All')}${chip('income', 'Income')}${chip('expense', 'Expenses')}${chip('payment', 'Payments')}</div>
      <section class="card" style="gap:4px;padding:10px 16px">
        <div class="hist-head lbl" aria-hidden="true"><span>Item</span><span class="r">Amount</span><span class="r">Date</span></div>
        ${shown.length ? `<ul style="list-style:none;margin:0;padding:0">${shown.map((e) => `<li><button class="hist-row" data-edit="${e.id}" aria-label="${esc(`Edit ${entryLabel(e)}, ${money(e.amount)}, ${fmtDate(e.date)}`)}"><span class="name"><span class="dot" style="background:${DOT[e.type]}"></span><span>${esc(entryLabel(e))}</span>${e.auto ? '<span class="tag income" style="font-size:10px;padding:2px 6px">AUTO</span>' : ''}${e.date > todayStr() ? SCHED : ''}</span><b class="r">${signed(e)}</b><span class="r small" style="font-size:13px">${fmtShort(e.date)}</span></button></li>`).join('')}</ul>` : '<p class="small" style="margin:8px 0">No entries yet.</p>'}
        ${filtered.length > shown.length ? `<button class="btn2" style="margin:8px 0 4px" data-more>Load older entries (${filtered.length - shown.length} more)</button>` : ''}
      </section>`;
  }
  function bindHistory() {
    app.querySelectorAll('[data-filter]').forEach((b) => b.onclick = () => { histFilter = b.dataset.filter; histLimit = 60; render(); });
    app.querySelector('[data-more]')?.addEventListener('click', () => { histLimit += 60; render(true); });
    app.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => openEdit(b.dataset.edit));
  }
  function openEdit(id) {
    const e = state.entries.find((x) => x.id === id);
    if (!e) return;
    const isPay = e.type === 'payment';
    const opts = isPay
      ? state.debts.map((d) => `<option value="${d.id}"${d.id === e.debtId ? ' selected' : ''}>${esc(d.name)}</option>`).join('')
      : (e.categoryId ? '' : `<option value="" selected>${esc(e.name || 'One-time')} (one-time)</option>`) + ['income', 'expense'].map((ty) => `<optgroup label="${ty === 'income' ? 'Income' : 'Expense'}">${state.categories.filter((c) => c.type === ty).map((c) => `<option value="${c.id}"${c.id === e.categoryId ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</optgroup>`).join('');
    const close = openLayer(`
      <div class="overlay sheet-wrap" data-bg>
        <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="ed-t">
          <div class="grab" aria-hidden="true"></div>
          <div class="between"><h2 id="ed-t" style="margin:0;font-size:20px;font-weight:900">Edit entry</h2><span class="tag" style="background:#E3E6F5;color:#323D7A">${isPay ? 'Payment' : e.type === 'income' ? 'Income' : 'Expense'}</span></div>
          <div class="stack"><label for="ed-sel">${isPay ? 'Debt' : 'Item / category'}</label><div class="lfld"><select id="ed-sel">${opts}</select></div></div>
          <div class="stack"><label for="ed-desc">Description (optional)</label><div class="lfld"><input id="ed-desc" maxlength="60" value="${esc(e.description || '')}"></div></div>
          <div class="grid2">
            <div class="stack"><label for="ed-amt">Amount</label><div class="lfld"><span aria-hidden="true">$</span><input id="ed-amt" inputmode="decimal" value="${e.amount.toFixed(2)}"></div></div>
            <div class="stack"><label for="ed-date">Date</label><div class="lfld"><input id="ed-date" type="date" value="${e.date}"></div></div>
          </div>
          <button class="d-ok" style="min-height:48px;border-radius:10px;font-weight:700;font-size:16px" data-save>Save changes</button>
          <div class="dialog" style="padding:0;max-width:none"><div class="acts"><button class="d-cancel" data-cancel>Cancel</button><button class="d-danger" data-del>Delete</button></div></div>
        </div>
      </div>`);
    const q = (s) => layer.querySelector(s);
    q('[data-bg]').onclick = (ev) => { if (ev.target.hasAttribute('data-bg')) close(); };
    q('[data-cancel]').onclick = close;
    q('[data-save]').onclick = () => {
      const amt = parseMoney(q('#ed-amt').value);
      const date = q('#ed-date').value;
      if (!(amt > 0)) { toast('Enter an amount greater than $0'); return; }
      if (!validDate(date)) { toast('Pick a valid date'); return; }
      if (isPay) e.debtId = q('#ed-sel').value;
      else if (q('#ed-sel').value) { e.categoryId = q('#ed-sel').value; e.type = catById(e.categoryId).type; delete e.name; delete e.forecast; }
      e.amount = amt; e.date = date; e.description = q('#ed-desc').value.trim();
      if (save()) { close(); toast('Entry updated'); render(true); }
    };
    q('[data-del]').onclick = async () => {
      const label = entryLabel(e);
      close();
      const ok = await ask({ title: 'Delete entry?', message: `Delete <b>${money(e.amount)}</b> for <b>${esc(label)}</b> on ${fmtDate(e.date)}? This can’t be undone.`, ok: 'Delete', danger: true });
      if (!ok) return;
      state.entries = state.entries.filter((x) => x.id !== e.id);
      if (e.autoKey && !state.autoSkipped.includes(e.autoKey)) state.autoSkipped.push(e.autoKey);
      if (save()) { toast('Entry deleted'); render(true); }
    };
    q('#ed-amt').focus();
  }

  /* Auto-pay */
  // Records each auto-pay debt's minimum on its due dates, from the auto-pay start date up to today.
  // One entry per debt and due date (autoKey), so toggling or reopening never duplicates.
  // Due dates on or before the debt's "Balance as of" date are skipped (hard cutoff).
  function runAutopay() {
    const t = todayStr();
    let added = 0;
    const have = new Set(state.entries.filter((e) => e.autoKey).map((e) => e.autoKey));
    const skipped = new Set(state.autoSkipped || []);
    for (const d of state.debts) {
      if (!d.autoPay || !d.dueDay || !validDate(d.autoPaySince)) continue;
      for (let k = monthKey(d.autoPaySince); k <= monthKey(t); k = shiftMonth(k, 1)) {
        const due = dueInMonth(d, k);
        if (due < d.autoPaySince || due <= d.asOf || due > t) continue;
        if (d.paidOff && due >= d.paidOff) continue;
        const key = `${d.id}|${due}`;
        if (have.has(key) || skipped.has(key)) continue;
        const rd = replayDebt(d, due), amount = d.paidOff && d.paidOff <= due ? 0 : ruleMin(d, rd.bal, rd.bs);
        if (amount <= 0) continue;
        state.entries.push({ id: uid(), type: 'payment', debtId: d.id, amount, date: due, description: 'Auto-pay', auto: true, autoKey: key, createdAt: Date.now() });
        have.add(key);
        added++;
      }
    }
    return added;
  }
  const autoEntries = (debtId) => state.entries.filter((e) => e.auto && e.debtId === debtId).sort((a, b) => a.date.localeCompare(b.date));
  function confirmAutopayOff(debt) {
    const list = autoEntries(debt.id);
    if (!list.length) return Promise.resolve(true);
    const total = sum(list.map((e) => e.amount));
    return ask({
      title: `Turn off auto-pay for ${debt.name}?`,
      message: `<b>${list.length} auto-pay entr${list.length === 1 ? 'y has' : 'ies have'}</b> already been recorded${debt.autoPaySince ? ` since ${fmtDate(debt.autoPaySince)}` : ''}:
        <ul>${list.map((e) => `<li><span>${fmtDate(e.date)}</span><b>${money(e.amount)}</b></li>`).join('')}<li class="tot"><span>Total</span><span>${money(total)}</span></li></ul>
        They’ll stay in All activity. No new entries will be recorded after today. You can edit or delete any of them in All activity (Payments).`,
      ok: 'Turn off', cancel: 'Keep on',
    });
  }

  /* Settings */
  const TRASH = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>';
  const blankForm = () => ({ name: '', balance: '', apr: '', asOf: todayStr(), paidOff: '', dueDay: '', minType: '$', minValue: '', minFloor: '', autoPay: false, autoPaySince: todayStr(), promos: [], lastInLine: false });
  const toForm = (d) => ({
    name: d.name, balance: d.balance.toFixed(2), apr: String(d.apr), asOf: d.asOf, paidOff: d.paidOff || '', dueDay: d.dueDay ? String(d.dueDay) : '',
    minType: d.minType || '$', minValue: d.minValue ? String(d.minValue) : '', minFloor: d.minFloor ? String(d.minFloor) : '',
    autoPay: !!d.autoPay, autoPaySince: d.autoPaySince || todayStr(),
    lastInLine: !!d.lastInLine,
    promos: (d.promos || []).map((p) => ({ id: p.id, label: p.label || '', bal: p.bal ? p.bal.toFixed(2) : '', start: p.start || '', end: p.end || '', kind: p.kind || 'deferred', pay: p.pay ? String(p.pay) : '', n: p.n ? String(p.n) : '', apr: p.apr != null && p.kind === 'install' ? String(p.apr) : '' })),
  });
  let addForm = blankForm();

  // Shared debt fields for the "Add a debt" form and the edit sheet. `p` prefixes element ids.
  function debtFields(p, f, light) {
    const fld = light ? 'lfld' : 'fld';
    const lab = light ? '' : ' class="f"';
    const pre = (x) => `<span class="pre" aria-hidden="true">${x}</span>`;
    const tog = (v) => `<button type="button" class="mtog" aria-pressed="${f.minType === v}" data-mt="${v}">${v}</button>`;
    return `
      <div class="${fld}"><input id="${p}-name" data-f="name" maxlength="40" placeholder="Debt name, e.g. Visa" aria-label="Debt name" value="${esc(f.name)}"></div>
      <div class="grid2" style="gap:8px">
        <div class="stack"><label${lab} for="${p}-bal">Balance</label><div class="${fld}">${pre('$')}<input id="${p}-bal" data-f="balance" inputmode="decimal" placeholder="0.00" value="${esc(f.balance)}"></div></div>
        <div class="stack"><label${lab} for="${p}-apr">APR %</label><div class="${fld}"><input id="${p}-apr" data-f="apr" inputmode="decimal" placeholder="0.0" value="${esc(f.apr)}"></div></div>
        <div class="stack"><label${lab} for="${p}-asof">Balance as of</label><div class="${fld}"><input id="${p}-asof" data-f="asOf" type="date" value="${esc(f.asOf)}"></div></div>
        <div class="stack"><label${lab} for="${p}-paid">Paid off on</label><div class="${fld}"><input id="${p}-paid" data-f="paidOff" type="date" value="${esc(f.paidOff)}"></div></div>
        <div class="stack"><label${lab} for="${p}-due">Payment due day</label><div class="${fld}"><input id="${p}-due" data-f="dueDay" inputmode="numeric" placeholder="1–31" value="${esc(f.dueDay)}">${pre('of month')}</div></div>
        <div class="stack"><div class="between"><label${lab} for="${p}-min">Min. pmt</label><div class="seg-mini" role="group" aria-label="Minimum payment type">${tog('$')}${tog('%')}</div></div>
          <div class="${fld}">${f.minType === '$' ? pre('$') : ''}<input id="${p}-min" data-f="minValue" inputmode="decimal" placeholder="${f.minType === '$' ? '0.00' : '0.0'}" value="${esc(f.minValue)}">${f.minType === '%' ? pre('%') : ''}</div></div>
      </div>
      ${f.minType === '%' ? `<div class="between"><label${lab} for="${p}-floor">…but at least (floor)</label><div class="${fld}" style="width:140px">${pre('$')}<input id="${p}-floor" data-f="minFloor" inputmode="decimal" placeholder="0.00" value="${esc(f.minFloor)}"></div></div>` : ''}
      ${promoFields(p, f, fld, lab, light)}
      <div class="between" style="gap:12px;padding:10px 12px;border-radius:10px;background:${light ? '#EEF0FA' : 'var(--field)'}">
        <div class="stack" style="gap:2px"><span style="font-size:14px;font-weight:700" id="${p}-lilbl">Last in line</span><span class="small">Extra payments skip this debt until the others are paid off; it just gets its minimum. Last-in-line debts are paid highest APR first.</span></div>
        <button type="button" class="switch" role="switch" aria-checked="${!!f.lastInLine}" aria-labelledby="${p}-lilbl" data-lil></button>
      </div>
      <div class="stack" style="gap:8px;padding:10px 12px;border-radius:10px;background:${light ? '#EEF0FA' : 'var(--field)'}">
        <div class="between" style="gap:12px">
          <div class="stack" style="gap:2px"><span style="font-size:14px;font-weight:700" id="${p}-aplbl">Auto-pay</span><span class="small">Records the minimum as a payment on each due date.</span></div>
          <button type="button" class="switch" role="switch" aria-checked="${f.autoPay}" aria-labelledby="${p}-aplbl" data-ap></button>
        </div>
        ${f.autoPay ? `<div class="between"><label${lab} for="${p}-since">Starting from</label><div class="${fld}" style="width:170px"><input id="${p}-since" data-f="autoPaySince" type="date" value="${esc(f.autoPaySince)}"></div></div>` : ''}
      </div>`;
  }
  // APR that makes `left` payments of `pay` pay off `bal` (0 if they cover it with no interest; null if they can't).
  function impliedApr(bal, pay, left) {
    if (pay * left < bal - 0.5) return null;
    if (pay * left <= bal + 0.5) return 0;
    let lo = 0, hi = 2;
    for (let k = 0; k < 80; k++) { const r = (lo + hi) / 2 / 12, pv = pay * (1 - Math.pow(1 + r, -left)) / r; if (pv > bal) lo = (lo + hi) / 2; else hi = (lo + hi) / 2; }
    return round2(lo * 100);
  }
  function promoFields(p, f, fld, lab, light) {
    const pre = (x) => `<span class="pre" aria-hidden="true">${x}</span>`;
    const rows = f.promos.map((q, i) => `
      <div class="promo-edit">
        <div class="between"><b style="font-size:13px">Promo ${i + 1}</b><button type="button" class="icon-btn" data-prm="${i}" aria-label="Remove promo ${i + 1}">${TRASH}</button></div>
        <div class="${fld}"><input id="${p}-pl${i}" data-pf="${i}:label" maxlength="30" placeholder="Label, e.g. Dental 12-mo" aria-label="Promo ${i + 1} label" value="${esc(q.label)}"></div>
        <div class="grid2" style="gap:8px">
          <div class="stack" style="grid-column:1 / -1"><span${lab}>Type</span><div class="seg-mini" role="group" aria-label="Promo ${i + 1} type" style="align-self:flex-start;margin-top:4px">${[['deferred', 'Deferred'], ['zero', 'True 0%'], ['install', 'Installments']].map(([k, l]) => `<button type="button" class="mtog" style="width:auto;padding:0 10px" aria-pressed="${q.kind === k}" data-pk="${i}:${k}">${l}</button>`).join('')}</div></div>
          <div class="stack"><label${lab} for="${p}-ps${i}">${q.kind === 'install' ? 'Plan started' : 'Promo started'}</label><div class="${fld}"><input id="${p}-ps${i}" data-pf="${i}:start" type="date" value="${esc(q.start)}"></div></div>
          ${q.kind === 'install' ? `<div class="stack"><label${lab} for="${p}-pp${i}">Monthly installment</label><div class="${fld}">${pre('$')}<input id="${p}-pp${i}" data-pf="${i}:pay" inputmode="decimal" placeholder="0.00" value="${esc(q.pay)}"></div></div>
          <div class="stack"><label${lab} for="${p}-pn${i}">Number of payments</label><div class="${fld}"><input id="${p}-pn${i}" data-pf="${i}:n" inputmode="numeric" placeholder="48" value="${esc(q.n)}"></div></div>
          <div class="stack"><label${lab} for="${p}-pa${i}">Plan APR</label><div class="${fld}"><input id="${p}-pa${i}" data-pf="${i}:apr" inputmode="decimal" placeholder="auto" value="${esc(q.apr)}">${pre('%')}</div></div>`
          : `<div class="stack"><label${lab} for="${p}-pe${i}">Promo ends</label><div class="${fld}"><input id="${p}-pe${i}" data-pf="${i}:end" type="date" value="${esc(q.end)}"></div></div>`}
          <div class="stack"><label${lab} for="${p}-pb${i}">${q.kind === 'install' ? 'Plan balance' : 'Promo balance'}</label><div class="${fld}">${pre('$')}<input id="${p}-pb${i}" data-pf="${i}:bal" inputmode="decimal" placeholder="0.00" value="${esc(q.bal)}"></div></div>
        </div>
        <span class="small" style="font-size:11px">${q.kind === 'install' && validDate(q.start) && Number.isInteger(Number(q.n)) && Number(q.n) > 0 ? `<b style="color:inherit">Ends ${fmtDate(addMonths(q.start, Number(q.n)))}</b> · ` : ''}${q.kind === 'install' ? 'Installments: a fixed payment every month until the plan ends (e.g. CareCredit 48 months). The installment is part of the card’s minimum. Leave Plan APR blank to work it out from the balance, payment and payments left; use 0 for a 0% plan.' : q.kind === 'zero' ? 'True 0%: no interest until it ends; anything left then starts at the APR above.' : 'Deferred interest: if any of it is left on the end date, all interest since it started (at the APR above) is charged.'}</span>
      </div>`).join('');
    return `
      <div class="stack" style="gap:8px;padding:10px 12px;border-radius:10px;background:${light ? '#EEF0FA' : 'var(--field)'}">
        <div class="stack" style="gap:2px"><span style="font-size:14px;font-weight:700">Promo balances &amp; installment plans</span><span class="small">From your statement, as of the “balance as of” date. Payments go to the promo that ends soonest first. Deferred-interest promos are targeted to be paid off 60 days before they end.</span></div>
        ${rows}
        <button type="button" class="btn2" style="min-height:38px;font-size:13px" data-padd>+ Add a promo balance</button>
      </div>`;
  }
  // Wires a debtFields block. `rerender` redraws it (min type and auto-pay change the layout).
  function bindDebtFields(root, f, rerender, existing) {
    root.querySelectorAll('[data-f]').forEach((el) => el.addEventListener('input', () => { f[el.dataset.f] = el.value; }));
    root.querySelectorAll('[data-mt]').forEach((b) => b.onclick = () => { f.minType = b.dataset.mt; rerender(); });
    root.querySelectorAll('[data-pf]').forEach((el) => { const [i, k] = el.dataset.pf.split(':'); const set = () => { f.promos[i][k] = el.value; }; el.addEventListener('input', set); el.addEventListener('change', () => { set(); if (f.promos[i].kind === 'install' && (k === 'start' || k === 'n')) rerender(); }); });
    root.querySelectorAll('[data-pk]').forEach((b) => b.onclick = () => { const [i, k] = b.dataset.pk.split(':'); f.promos[i].kind = k; rerender(); });
    root.querySelectorAll('[data-prm]').forEach((b) => b.onclick = () => { f.promos.splice(Number(b.dataset.prm), 1); rerender(); });
    root.querySelector('[data-lil]').onclick = () => { f.lastInLine = !f.lastInLine; rerender(); };
    root.querySelector('[data-padd]').onclick = () => { f.promos.push({ id: 'p_' + uid(), label: '', bal: '', start: '', end: '', kind: 'deferred', pay: '', n: '', apr: '' }); rerender(); };
    root.querySelector('[data-ap]').onclick = async () => {
      if (f.autoPay && existing?.autoPay) {
        const ok = await confirmAutopayOff(existing);
        if (!ok) return;
      }
      f.autoPay = !f.autoPay;
      if (f.autoPay && !(existing?.autoPay)) f.autoPaySince = todayStr();
      rerender();
    };
  }
  function validateDebt(f) {
    const num = (v) => Number(String(v ?? '').replace(/[$,%\s]/g, ''));
    const label = f.name.trim() || 'This debt';
    const bal = parseMoney(f.balance), apr = num(f.apr);
    if (!f.name.trim()) return { error: 'Enter a name for the debt' };
    if (!(bal >= 0)) return { error: `${label}: enter a valid balance` };
    if (String(f.apr).trim() === '' || !Number.isFinite(apr) || apr < 0 || apr > 100) return { error: `${label}: APR must be between 0 and 100` };
    if (!validDate(f.asOf)) return { error: `${label}: enter the “balance as of” date` };
    if (f.paidOff && !validDate(f.paidOff)) return { error: `${label}: “paid off on” date is invalid` };
    const due = String(f.dueDay).trim() === '' ? null : num(f.dueDay);
    if (due !== null && !(Number.isInteger(due) && due >= 1 && due <= 31)) return { error: `${label}: payment due day must be 1–31` };
    const mv = String(f.minValue).trim() === '' ? 0 : num(f.minValue);
    if (!Number.isFinite(mv) || mv < 0) return { error: `${label}: enter a valid Min. pmt` };
    if (f.minType === '%' && mv > 100) return { error: `${label}: Min. pmt % must be 100 or less` };
    const fl = f.minType === '%' && String(f.minFloor).trim() !== '' ? num(f.minFloor) : 0;
    if (!Number.isFinite(fl) || fl < 0) return { error: `${label}: enter a valid floor amount` };
    if (f.autoPay && due === null) return { error: `${label}: auto-pay needs a payment due day` };
    if (f.autoPay && !(mv > 0)) return { error: `${label}: auto-pay needs a Min. pmt` };
    if (f.autoPay && !validDate(f.autoPaySince)) return { error: `${label}: pick the auto-pay start date` };
    const promos = [];
    for (const [i, q] of (f.promos || []).entries()) {
      const pb = parseMoney(q.bal), pl = q.label.trim() || `Promo ${i + 1}`;
      if (!(pb > 0)) return { error: `${label} · ${pl}: enter the ${q.kind === 'install' ? 'plan' : 'promo'} balance` };
      if (q.kind === 'install') {
        const pay = parseMoney(q.pay), n = Number(String(q.n).trim());
        if (!validDate(q.start)) return { error: `${label} · ${pl}: enter the date the plan started` };
        if (!(pay > 0)) return { error: `${label} · ${pl}: enter the monthly installment` };
        if (!(Number.isInteger(n) && n >= 1 && n <= 360)) return { error: `${label} · ${pl}: number of payments must be 1–360` };
        const end = addMonths(q.start, n);
        const left = Math.max(1, n - Math.max(0, monthsDiff(monthKey(q.start), monthKey(f.asOf))));
        let pa = String(q.apr).trim() === '' ? impliedApr(pb, pay, left) : num(q.apr);
        if (pa == null) return { error: `${label} · ${pl}: ${left} payments of ${money(pay)} don’t cover ${money(pb)}. Check the amounts, or enter the plan APR.` };
        if (!Number.isFinite(pa) || pa < 0 || pa > 99) return { error: `${label} · ${pl}: plan APR must be 0–99%` };
        promos.push({ id: q.id || 'p_' + uid(), label: q.label.trim(), bal: round2(pb), start: q.start, end, kind: 'install', pay: round2(pay), n, apr: round2(pa) });
        continue;
      }
      if (!validDate(q.end)) return { error: `${label} · ${pl}: enter the promo end date` };
      if (q.start && !validDate(q.start)) return { error: `${label} · ${pl}: promo start date is invalid` };
      if (q.start && q.start >= q.end) return { error: `${label} · ${pl}: the promo must start before it ends` };
      promos.push({ id: q.id || 'p_' + uid(), label: q.label.trim(), bal: round2(pb), start: q.start || null, end: q.end, kind: q.kind === 'zero' ? 'zero' : 'deferred' });
    }
    if (sum(promos.map((q) => q.bal)) > bal + 0.5) return { error: `${label}: promo balances add up to more than the balance` };
    return { debt: { name: f.name.trim(), balance: bal, apr: round2(apr), asOf: f.asOf, paidOff: f.paidOff || null, dueDay: due,
      minType: f.minType, minValue: round2(mv), minFloor: round2(fl), autoPay: !!f.autoPay, autoPaySince: f.autoPay ? f.autoPaySince : null, promos, lastInLine: !!f.lastInLine } };
  }
  function afterDebtChange(msg) {
    const n = runAutopay();
    if (save()) { toast(n ? `${msg} · auto-pay recorded ${n} payment${n === 1 ? '' : 's'}` : msg); render(true); }
  }

  function viewSettings() {
    const t = todayStr();
    const sby = DEBT_SORTS[state.setDebtSort] ? state.setDebtSort : 'name';
    const list = sortDebts(sby, t);
    return `
      <header class="page"><div class="stack"><h1>Settings</h1><span class="sub">Your debts and data</span><span class="app-ver">App version ${APP_VERSION}</span></div></header>
      ${subnav('settings', SET_TABS)}
      ${backupBanner()}
      ${paneOpen('settings', SET_TABS, 'debts')}
      <section class="card" style="gap:4px" id="debts">
        <div class="between" style="align-items:baseline"><h2>Your debts</h2><span class="small">${DEBT_SORTS[sby][1]} · tap to edit</span></div>
        ${sortBox(sby, 'data-ssort')}
        <span class="small" style="margin-bottom:4px">Owed = current balance after recorded payments and interest. Min. pmt and due day drive the minimums and the cash forecast.</span>
        ${list.length ? `
        <div class="dm-row dm-head lbl" aria-hidden="true"><span>Debt</span><span class="r">APR</span><span class="r">Owed</span><span class="r">Min.</span><span class="r">Due</span><span></span></div>
        <ul style="list-style:none;margin:0;padding:0">${list.map((d) => {
          const closed = !isOpen(d, t);
          return `<li><button class="dm-row" data-editdebt="${d.id}" aria-label="Edit ${esc(d.name)}">
            <span class="stack" style="gap:3px;min-width:0"><b>${esc(d.name)}</b>${d.autoPay || d.lastInLine || promosOf(d).some((q) => q.end > t) ? `<span class="row" style="gap:4px;flex-wrap:wrap">${d.autoPay ? '<span class="tag income" style="font-size:10px;padding:2px 6px">AUTO-PAY</span>' : ''}${promosOf(d).filter((q) => q.end > t).slice(0, 1).map((q) => `<span class="tag promo" style="font-size:10px;padding:2px 6px">${q.kind === 'install' ? `INSTALLMENTS · ENDS ${fmtShort(q.end)}` : `0% PROMO · ENDS ${fmtShort(q.end)}`}</span>`).join('')}${d.lastInLine ? '<span class="tag last" style="font-size:10px;padding:2px 6px">LAST IN LINE</span>' : ''}</span>` : ''}<span class="small" style="font-size:11px">${minRuleText(d)}<br>Updated ${fmtShort(d.updatedAt || d.asOf)}</span></span>
            <span class="r">${d.apr}%</span>
            <b class="r">${closed ? '<span class="good">Paid off</span>' : money0(debtBalanceAt(d, t))}</b>
            <b class="r">${closed ? '—' : money0(debtMin(d))}</b>
            <span class="r">${d.dueDay ? ordinal(d.dueDay) : '—'}</span>
            ${CHEV}
          </button></li>`;
        }).join('')}</ul>
        <div class="dm-row dm-total"><b>Total</b><span></span><b class="r">${money0(totalBalanceAt(t))}</b><b class="r">${money0(totalMin())}</b><span></span><span></span></div>
        <div class="between" style="padding:10px 12px;margin-top:6px;border-radius:12px;background:var(--field);font-size:14px"><span style="color:var(--muted)">Starting debt (total of entered balances)</span><b style="font-size:16px">${money0(startingDebt())}</b></div>`
        : '<p class="small" style="margin:0">No debts yet. Add your first one below.</p>'}
      </section>

      <section class="card" id="add-debt">
        <div class="stack"><h2>Add a debt</h2><span class="small">Enter the balance with the date it was taken (e.g. from a statement). Interest is added monthly from that date.</span></div>
        <div data-form>${debtFields('nd', addForm)}</div>
        <span class="small">Min. pmt: a fixed $ amount, or a % of the current balance with an optional floor (e.g. 2% or $35, whichever is higher). Due day and Min. pmt drive the minimums and cash forecast on Strategy.</span>
        <button class="btn block" data-adddebt>Add debt &amp; recalculate</button>
      </section>
      </div>
      ${paneOpen('settings', SET_TABS, 'categories')}
      <section class="card" style="gap:6px" id="categories">
        <div class="between" style="align-items:baseline"><h2>Categories</h2><span class="small">A–Z · tap to rename</span></div>
        <span class="small">Group your Inputs items for the Home charts. Pick one for each item on Inputs.</span>
        <div class="row"><div class="fld" style="flex:1"><input id="grp-new" maxlength="30" placeholder="New category, e.g. Insurance" aria-label="New category name" autocomplete="off"></div><button class="btn" style="padding:0 16px" data-addgrp>Add</button></div>
        ${state.groups.length ? `<ul style="list-style:none;margin:0;padding:0">${groupsAZ().map((g) => {
          const items = state.categories.filter((c) => c.groupId === g.id);
          return `<li><button class="rec-row" data-editgrp="${g.id}" aria-label="Edit category ${esc(g.name)}"><span class="stack" style="gap:2px;min-width:0"><b style="font-size:14px">${esc(g.name)}</b><span class="small" style="font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${items.length ? esc(items.map((c) => c.name).join(', ')) : 'No items yet'}</span></span><span class="small">${items.length} item${items.length === 1 ? '' : 's'}</span>${CHEV}</button></li>`;
        }).join('')}</ul>` : '<p class="small" style="margin:0">No categories yet.</p>'}
        ${state.categories.some((c) => !c.groupId) ? `<span class="small" style="font-size:11px">Uncategorized: ${esc(state.categories.filter((c) => !c.groupId).map((c) => c.name).join(', '))}</span>` : ''}
        <span class="small" style="font-size:11px">Deleting a category moves its items to Uncategorized.</span>
      </section>

      </div>
      ${paneOpen('settings', SET_TABS, 'sync')}
      ${syncCard()}
      ${marketCard()}

      <section class="card">
        <h2>Backup</h2>
        <span class="small">Last export: ${state.lastExport ? fmtDate(ymd(new Date(state.lastExport))) : 'never'}. Save the file somewhere safe (e.g. Google Drive or email). Import replaces everything on this device.</span>
        <div class="seg"><button class="btn2" data-export>Export data</button><button class="btn2" data-import>Import data</button></div>
        <input type="file" id="imp-file" accept="application/json,.json" hidden>
      </section>

      ${sampleCard()}
      <section class="card">
        <h2>Erase all data</h2>
        <span class="small">Deletes all debts, entries and settings from this device. Export a backup first if you might need it.</span>
        <button class="btn-danger block" data-erase>Erase all data</button>
        <span class="small" id="persist-note"></span>
      </section>
      </div>
      ${paneOpen('settings', SET_TABS, 'exports')}
      ${exportsView()}
      </div>
      ${paneOpen('settings', SET_TABS, 'whatsnew')}
      ${whatsNewCards()}
      </div>`;
  }

  /* ---------- CSV exports (Settings → Exports) ----------
     Each table is built on demand from what the app already shows. Numbers are plain (no $ or commas) so
     spreadsheets can add them up; dates are mm/dd/yyyy. Nothing private beyond the table itself is included
     (no sync or market data keys). */
  const csvNum = (v, dp = 2) => (v == null || !Number.isFinite(Number(v)) ? '' : Number(v).toFixed(dp));
  const csvCell = (v) => { const x = v == null ? '' : String(v); return /[",\n\r]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
  const toCsv = (rows) => '\ufeff' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  const EXPORTS = [
    { id: 'inv-transactions', group: 'Investments', name: 'Transactions', desc: 'Every buy and sell: shares, price, amount and realized gain on sells.', rows() {
      const c = invCfg(), L = invLedger(c);
      const bs = [...(c.buys || [])].sort((a, b) => a.date.localeCompare(b.date));
      return [['Date', 'Type', 'Ticker', 'Shares', 'Price per share', 'Amount', 'Realized gain/loss', 'Note'],
        ...bs.map((b) => [fmtDate(b.date), b.type === 'sell' ? 'Sell' : 'Buy', b.ticker, csvNum(txShares(b), 6), csvNum(b.price, 4), csvNum(b.amount), b.type === 'sell' ? csvNum(L.realized[b.id]?.gain) : '', b.note || ''])];
    } },
    { id: 'inv-closes', group: 'Investments', name: 'Daily closing prices', desc: 'Saved market closes, one column per ticker (from Sync market data).', rows() {
      const pr = invCfg().prices || {}, tks = Object.keys(pr).sort();
      const days = [...new Set(tks.flatMap((tk) => Object.keys(pr[tk].d || {})))].sort();
      return [['Date', ...tks], ...days.map((d) => [fmtDate(d), ...tks.map((tk) => csvNum(pr[tk].d?.[d], 4))])];
    } },
    { id: 'inv-holdings', group: 'Investments', name: 'Holdings', desc: 'What you own now: shares, cost, last close, value and gain/loss per ticker.', rows() {
      const c = invCfg(), m = invMarket(c), total = m.value || 1;
      const real = {}; (c.buys || []).forEach((b) => { const r = m.L.realized[b.id]; if (r) real[b.ticker] = (real[b.ticker] || 0) + r.gain; });
      return [['Ticker', 'Shares', 'Avg cost per share', 'Cost', 'Last close', 'Close date', 'Market value', 'Unrealized gain/loss', 'Unrealized %', '% of portfolio', 'Realized gain/loss'],
        ...m.rows.map((r) => { const lc = lastClose(c, r.tk); return [r.tk, csvNum(r.shares, 6), csvNum(r.avg, 4), csvNum(r.cost), csvNum(r.price, 4), lc ? fmtDate(lc.date) : '', csvNum(r.value), csvNum(r.gain), r.gain != null && r.cost ? csvNum(r.gain / r.cost * 100) : '', csvNum((r.value ?? r.cost) / total * 100), csvNum(real[r.tk] || 0)]; })];
    } },
    { id: 'inv-performance', group: 'Investments', name: 'Performance history', desc: 'Daily amount invested vs. market value (the My Performance chart).', rows() {
      const ps = invPerfSeries(invCfg());
      return [['Date', 'Invested', 'Market value', 'Gain/loss'], ...(ps?.pts || []).map((x) => [fmtDate(x.d), csvNum(x.put), csvNum(x.val), csvNum(x.val - x.put)])];
    } },
    { id: 'debts', group: 'Debts & activity', name: 'Debts', desc: 'Each debt: APR, balance today, minimum, due day, promos and expected payoff month.', rows() {
      const t = todayStr(), sf = sweepForecast(), off = {};
      (sf?.months || []).forEach((m) => (m.off || []).forEach((id) => { off[id] ||= m.date; }));
      const pr = (d) => promosOf(d).map((q) => `${q.label || 'Promo'}: ${q.kind === 'install' ? `installments ${money(q.pay)}/mo × ${q.n} @ ${q.apr}%` : q.kind === 'zero' ? 'true 0%' : 'deferred'} ${money0(q.bal)}, ends ${fmtDate(q.end)}`).join('; ');
      return [['Debt', 'APR %', 'Balance as of', 'As-of date', 'Owed today', 'Minimum', 'Min. rule', 'Due day', 'Auto-pay', 'Last in line', 'Promos', 'Paid off on', 'Expected payoff'],
        ...state.debts.map((d) => [d.name, csvNum(d.apr), csvNum(d.balance), fmtDate(d.asOf), csvNum(debtBalanceAt(d, t)), csvNum(debtMin(d)), minRuleText(d), d.dueDay || '', d.autoPay ? 'Yes' : 'No', d.lastInLine ? 'Yes' : 'No', pr(d), d.paidOff ? fmtDate(d.paidOff) : '', isOpen(d, t) && off[d.id] ? monthLabel(monthKey(off[d.id]), true) : ''])];
    } },
    { id: 'activity', group: 'Debts & activity', name: 'All activity', desc: 'Every payment, income and expense posting (as in All activity), newest first.', rows() {
      const t = todayStr();
      return [['Date', 'Type', 'Item / debt', 'Category', 'Amount', 'Description', 'Auto-pay', 'Scheduled'],
        ...[...state.entries].sort(byNewest).map((e) => [fmtDate(e.date), e.type === 'payment' ? 'Payment' : e.type === 'income' ? 'Income' : 'Expense', e.type === 'payment' ? debtName(e.debtId) : e.categoryId ? catName(e.categoryId) : (e.name || 'One-time'),
          e.type === 'payment' ? 'Debt payment' : groupName(e.categoryId ? catById(e.categoryId)?.groupId : e.groupId), csvNum(e.type === 'income' ? e.amount : -e.amount), e.description || '', e.auto ? 'Yes' : '', e.date > t ? 'Yes' : ''])];
    } },
    { id: 'recurring', group: 'Cash flow & plan', name: 'Recurring inputs', desc: 'Recurring income and bills with their schedule, monthly equivalent and next date.', rows() {
      const recs = state.categories.filter(isRec).sort((a, b) => (a.type === b.type ? 0 : a.type === 'income' ? -1 : 1) || groupName(a.groupId).localeCompare(groupName(b.groupId)) || a.name.localeCompare(b.name));
      return [['Category', 'Item', 'Type', 'Amount', 'Schedule', 'Per month', 'Next date', 'In forecast', 'Description'],
        ...recs.map((c) => { const nx = nextOcc(c); return [groupName(c.groupId), c.name, c.type === 'income' ? 'Income' : 'Expense', csvNum(c.type === 'income' ? c.amount : -c.amount), scheduleText(c), csvNum((c.type === 'income' ? 1 : -1) * perMonth(c)), nx ? fmtDate(nx) : '', c.forecast ? 'Yes' : 'No', c.desc || '']; })];
    } },
    { id: 'cashflow', group: 'Cash flow & plan', name: 'Cash flow · 18 months', desc: 'Income, expenses, debt auto-pay and net by month, with a running total.', rows() {
      const t = todayStr(); let run = 0;
      return [['Month', 'Income', 'Expenses', 'Left over for debt', 'Debt auto-pay', 'Other minimums', 'Net', 'Running total'],
        ...Array.from({ length: 18 }, (_, i) => cashflowMonth(shiftMonth(monthKey(t), i))).map((m) => [monthLabel(m.k, true), csvNum(m.inc), csvNum(m.exp), csvNum(m.inc - m.exp), csvNum(m.ap), csvNum(m.om), csvNum(m.net), csvNum(run = round2(run + m.net))])];
    } },
    { id: 'schedule', group: 'Cash flow & plan', name: 'Paydown schedule', desc: 'Each 1st-of-month sweep from the forecast: extra paydown, minimums, interest, debt and bank after.', rows() {
      const sf = sweepForecast();
      return [['Date', 'Extra paydown', 'Minimums paid', 'Interest added', 'Debt after', 'Bank after', 'Paid off'],
        ...(sf?.months || []).filter((m) => !sf.free || m.date <= sf.free).map((m) => [fmtDate(m.date), csvNum(m.sweep), csvNum(m.mins), csvNum(m.interest), csvNum(m.debt), csvNum(m.bank), (m.off || []).map(debtName).join('; ')])];
    } },
    { id: 'milestones', group: 'Cash flow & plan', name: 'Milestones', desc: 'Plan date vs. expected date for each milestone (Progress vs plan).', rows() {
      if (!state.plan) return [['Milestone', 'Plan', 'Expected', 'Months later (+) / early (−)', 'Done']];
      return [['Milestone', 'Plan', 'Expected', 'Months later (+) / early (−)', 'Done'],
        ...milestones(state.plan).map((m) => [m.title.replace(/\s*🎉/, ''), m.plan ? monthLabel(monthKey(m.plan), true) : 'Not in plan', m.done ? '' : m.now ? monthLabel(monthKey(m.now), true) : 'Over 10 years', !m.done && m.plan && m.now ? monthsDiff(monthKey(m.plan), monthKey(m.now)) : '', m.done ? fmtDate(m.when) : ''])];
    } },
  ];
  const expFile = (x) => `debt-paydown-${x.id}-${todayStr()}.csv`;
  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  // Minimal .zip (stored, no compression) so "Download all" is one file, even on phones.
  const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (b) => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  function zipFiles(files) {
    const enc = new TextEncoder(), parts = [], central = []; let off = 0;
    const now = new Date(), dosT = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), dosD = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    for (const f of files) {
      const name = enc.encode(f.name), data = enc.encode(f.text), crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30));
      [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, dosT, 2], [12, dosD, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, name.length, 2], [28, 0, 2]].forEach(([o, v, n]) => (n === 4 ? h.setUint32(o, v, true) : h.setUint16(o, v, true)));
      const cd = new DataView(new ArrayBuffer(46));
      [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, dosT, 2], [14, dosD, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, name.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, off, 4]].forEach(([o, v, n]) => (n === 4 ? cd.setUint32(o, v, true) : cd.setUint16(o, v, true)));
      parts.push(h, name, data); central.push(cd, name);
      off += 30 + name.length + data.length;
    }
    const cdSize = central.reduce((a, x) => a + x.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    [[0, 0x06054b50, 4], [4, 0, 2], [6, 0, 2], [8, files.length, 2], [10, files.length, 2], [12, cdSize, 4], [16, off, 4], [20, 0, 2]].forEach(([o, v, n]) => (n === 4 ? end.setUint32(o, v, true) : end.setUint16(o, v, true)));
    return new Blob([...parts, ...central, end], { type: 'application/zip' });
  }
  function exportsView() {
    const groups = [...new Set(EXPORTS.map((x) => x.group))];
    const count = (x) => { try { return Math.max(0, x.rows().length - 1); } catch { return 0; } };
    const DL = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>';
    return `
      <section class="card" id="exports" style="gap:6px">
        <div class="stack"><h2>Export to CSV</h2><span class="small">Download a table to review in Excel, Google Sheets or Numbers. Amounts are plain numbers; dates are mm/dd/yyyy. Files are made on this device and never leave it unless you share them. To restore data, use the full backup on Sync instead.</span></div>
        <button class="btn block" data-expall style="margin-top:6px">${DL} Download all (${EXPORTS.length} tables, .zip)</button>
      </section>
      ${groups.map((g) => `<section class="card" style="gap:0"><h2 style="margin-bottom:4px">${esc(g)}</h2>
        ${EXPORTS.filter((x) => x.group === g).map((x) => { const n = count(x); return `<div class="exp-row"><span class="stack" style="gap:2px;min-width:0"><b style="font-size:14px">${esc(x.name)}</b><span class="small" style="font-size:12px">${esc(x.desc)}</span><span class="small" style="font-size:11px;color:#FFD88A">${n} row${n === 1 ? '' : 's'}</span></span><button type="button" class="exp-btn" data-exp="${x.id}"${n ? '' : ' disabled'} aria-label="Download ${esc(x.name)} as CSV">${DL}CSV</button></div>`; }).join('')}
      </section>`).join('')}`;
  }
  function bindExports() {
    app.querySelectorAll('[data-exp]').forEach((b) => b.onclick = () => {
      const x = EXPORTS.find((y) => y.id === b.dataset.exp);
      saveBlob(new Blob([toCsv(x.rows())], { type: 'text/csv;charset=utf-8' }), expFile(x));
      toast(`Downloaded ${x.name}`);
    });
    const all = app.querySelector('[data-expall]');
    if (all) all.onclick = () => {
      const files = EXPORTS.map((x) => ({ name: expFile(x), text: toCsv(x.rows()) }));
      saveBlob(zipFiles(files), `debt-paydown-exports-${todayStr()}.zip`);
      toast(`Downloaded ${files.length} tables`);
    };
  }

  /* What's new (Settings → What's new): one card per recap from whatsnew.js, each opening its full breakdown. */
  // Newest first, whatever order whatsnew.js lists them in.
  const NEWS = () => (Array.isArray(window.WHATS_NEW) ? [...window.WHATS_NEW] : []).sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.id).localeCompare(String(a.id)));
  const longDate = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  function whatsNewCards() {
    const list = NEWS();
    if (!list.length) return '<section class="card"><p class="small" style="margin:0">No updates yet.</p></section>';
    return list.map((r, i) => `
      <a class="card wn-card" href="#settings/whatsnew?${encodeURIComponent(r.id)}" aria-label="What’s new, ${esc(r.versions)}, updated ${longDate(r.date)}. Open the full update">
        <div class="between" style="gap:8px;flex-wrap:wrap"><span class="wn-when"><i></i>Updated ${longDate(r.date)}</span>${i === 0 ? '<span class="tag promo" style="font-size:10px;padding:2px 7px">LATEST</span>' : ''}</div>
        <div class="stack" style="gap:2px"><h2 style="margin:0">What’s new · ${esc(r.versions)}</h2>${r.intro ? `<span class="small">${esc(r.intro)}</span>` : ''}</div>
        <ol class="wn-toc">${r.highlights.map(([t, sub], k) => `<li><b>${k + 1}</b><span><span class="t">${esc(t)}</span><span class="small">${esc(sub)}</span></span></li>`).join('')}</ol>
        <span class="row" style="gap:6px;font-size:13px;font-weight:700;color:#FFD88A">Read the full update${CHEV.replace('#C9D0F0', '#FFD88A')}</span>
      </a>`).join('');
  }
  function viewWhatsNew(id) {
    const back = '<a class="back" href="#settings"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>Settings</a>';
    const r = NEWS().find((x) => x.id === decodeURIComponent(id || '')) || NEWS()[0];
    if (!r) return back + '<section class="card"><p class="small" style="margin:0">No updates yet.</p></section>';
    const img = (f, alt, cap) => `<figure class="wn-fig"><img src="whatsnew/${r.id}/${f}" alt="${esc(alt)}" loading="lazy"><figcaption>${esc(cap)}</figcaption></figure>`;
    return `${back}<header class="page" style="margin-top:-6px"><div class="stack"><h1>What’s new</h1><span class="sub">Updated ${longDate(r.date)} · ${esc(r.versions)}</span></div></header>
      <section class="card wn-card" style="cursor:default">
        ${r.intro ? `<span class="small">${esc(r.intro)}</span>` : ''}
        <ol class="wn-toc">${r.highlights.map(([t, sub], k) => `<li><b>${k + 1}</b><span><span class="t">${esc(t)}</span><span class="small">${esc(sub)}</span></span></li>`).join('')}</ol>
      </section>
      ${r.body(img)}`;
  }
  function bindSettings() {
    bindSort('data-ssort', 'setDebtSort');
    bindExports();
    const formEl = app.querySelector('[data-form]');
    const redrawAdd = () => { formEl.innerHTML = debtFields('nd', addForm); bindDebtFields(formEl, addForm, redrawAdd, null); };
    bindDebtFields(formEl, addForm, redrawAdd, null);
    app.querySelector('[data-adddebt]').onclick = () => {
      const r = validateDebt(addForm);
      if (r.error) return toast(r.error);
      state.debts.push({ id: 'd_' + uid(), ...r.debt, updatedAt: todayStr() });
      addForm = blankForm();
      afterDebtChange(`Added ${r.debt.name} — payoff timeline recalculated`);
    };
    app.querySelectorAll('[data-editdebt]').forEach((b) => b.onclick = () => openDebtSheet(b.dataset.editdebt));
    const addGrp = () => {
      const el = app.querySelector('#grp-new');
      const name = el.value.trim();
      if (!name) { toast('Enter a category name'); el.focus(); return; }
      if (state.groups.some((g) => g.name.toLowerCase() === name.toLowerCase())) { toast(`${name} already exists`); el.focus(); return; }
      state.groups.push({ id: 'g_' + uid(), name });
      if (save()) { toast(`Added ${name}`); render(true); }
    };
    app.querySelector('[data-addgrp]').onclick = addGrp;
    app.querySelector('#grp-new').onkeydown = (e) => { if (e.key === 'Enter') addGrp(); };
    app.querySelectorAll('[data-editgrp]').forEach((b) => b.onclick = () => openGroupSheet(b.dataset.editgrp));
    bindSyncCard();
    bindMarketCard();
    const file = app.querySelector('#imp-file');
    app.querySelector('[data-import]').onclick = () => file.click();
    file.onchange = () => importFile(file.files[0]);
    app.querySelector('[data-erase]').onclick = async () => {
      const ok = await ask({ title: 'Erase all data?', message: 'This permanently deletes all debts, entries and settings on this device. Export a backup first if you might need it.', ok: 'Erase everything', danger: true });
      if (!ok) return;
      state = defaultState(); addForm = blankForm();
      if (save()) { toast('All data erased'); location.hash = '#home'; render(); }
    };
    navigator.storage?.persisted?.().then((p) => {
      const el = app.querySelector('#persist-note');
      if (el) el.textContent = p ? 'Storage is protected from automatic cleanup by the browser.' : 'Note: the browser hasn’t granted protected storage. Export backups regularly.';
    }).catch(() => {});
  }
  function openGroupSheet(id) {
    const g = groupById(id);
    if (!g) return;
    const items = state.categories.filter((c) => c.groupId === g.id);
    const close = openLayer(`
      <div class="overlay sheet-wrap" data-bg>
        <div class="sheet dark" role="dialog" aria-modal="true" aria-labelledby="gs-t">
          <div class="grab" aria-hidden="true"></div>
          <h2 id="gs-t" style="margin:0;font-size:20px;font-weight:900">Edit category</h2>
          <div class="stack"><label class="f" for="gs-name">Name</label><div class="fld"><input id="gs-name" maxlength="30" value="${esc(g.name)}"></div></div>
          <span class="small">${items.length ? `Items: ${esc(items.map((c) => c.name).join(', '))}` : 'No items use this category yet.'}</span>
          <button class="btn block" data-gsave>Save</button>
          <div class="seg"><button class="btn2" data-gcancel>Cancel</button><button class="btn-danger" data-gdel>Delete category</button></div>
        </div>
      </div>`);
    const q = (s) => layer.querySelector(s);
    q('[data-bg]').onclick = (ev) => { if (ev.target.hasAttribute('data-bg')) close(); };
    q('[data-gcancel]').onclick = close;
    q('[data-gsave]').onclick = () => {
      const name = q('#gs-name').value.trim();
      if (!name) return toast('Enter a category name');
      if (state.groups.some((x) => x !== g && x.name.toLowerCase() === name.toLowerCase())) return toast(`${name} already exists`);
      g.name = name;
      close();
      if (save()) { toast(`Saved ${name}`); render(true); }
    };
    q('[data-gdel]').onclick = async () => {
      const ok = await ask({ title: 'Delete category?', message: `Delete <b>${esc(g.name)}</b>?${items.length ? ` Its ${items.length} item${items.length === 1 ? '' : 's'} (${esc(items.map((c) => c.name).join(', '))}) move to Uncategorized.` : ''}`, ok: 'Delete', danger: true });
      if (!ok) return;
      state.categories.forEach((c) => { if (c.groupId === g.id) c.groupId = null; });
      state.entries.forEach((e) => { if (e.groupId === g.id) e.groupId = null; });
      state.groups = state.groups.filter((x) => x.id !== g.id);
      close();
      if (save()) { toast(`Deleted ${g.name}`); render(true); }
    };
    q('#gs-name').focus();
  }
  function openDebtSheet(id) {
    const debt = debtById(id);
    if (!debt) return;
    const f = toForm(debt);
    const close = openLayer(`
      <div class="overlay sheet-wrap" data-bg>
        <div class="sheet dark" role="dialog" aria-modal="true" aria-labelledby="ds-t">
          <div class="grab" aria-hidden="true"></div>
          <div class="between" style="align-items:baseline"><h2 id="ds-t" style="margin:0;font-size:20px;font-weight:900">Edit debt</h2><span class="small">Last updated ${fmtDate(debt.updatedAt || debt.asOf)}</span></div>
          <div data-sform style="display:flex;flex-direction:column;gap:10px">${debtFields('ed', f)}</div>
          <button class="btn block" data-dsave>Save changes &amp; recalculate</button>
          <div class="seg"><button class="btn2" data-dcancel>Cancel</button><button class="btn-danger" data-ddel>Delete debt</button></div>
        </div>
      </div>`);
    const q = (s) => layer.querySelector(s);
    const formEl = q('[data-sform]');
    const redraw = () => { formEl.innerHTML = debtFields('ed', f); bindDebtFields(formEl, f, redraw, debt); };
    bindDebtFields(formEl, f, redraw, debt);
    q('[data-bg]').onclick = (ev) => { if (ev.target.hasAttribute('data-bg')) close(); };
    q('[data-dcancel]').onclick = close;
    q('[data-dsave]').onclick = () => {
      const r = validateDebt(f);
      if (r.error) return toast(r.error);
      const turnedOn = r.debt.autoPay && !debt.autoPay;
      Object.assign(debt, r.debt, { updatedAt: todayStr() });
      if (!r.debt.autoPay) debt.autoPaySince = null;
      else if (!turnedOn) debt.autoPaySince = r.debt.autoPaySince;
      close();
      afterDebtChange(`Saved ${debt.name} — payoff timeline recalculated`);
    };
    q('[data-ddel]').onclick = async () => {
      const n = state.entries.filter((e) => e.type === 'payment' && e.debtId === debt.id).length;
      const ok = await ask({ title: 'Delete debt?', message: `Delete <b>${esc(debt.name)}</b>?${n ? ` Its ${n} recorded payment${n === 1 ? '' : 's'} will also be deleted.` : ''} This can’t be undone.`, ok: 'Delete', danger: true });
      if (!ok) return;
      state.debts = state.debts.filter((x) => x.id !== debt.id);
      state.entries = state.entries.filter((e) => !(e.type === 'payment' && e.debtId === debt.id));
      close();
      if (save()) { toast(`Deleted ${debt.name}`); render(true); }
    };
  }

  /* Strategy */
  const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return ymd(new Date(y, m - 1, d + n)); };
  const daysInMonthOf = (s) => Number(lastDayOfMonth(monthKey(s)).slice(8));
  // Minimum payments due after `from` and on or before `to`.
  function minsBetween(from, to, debts) {
    const ev = [];
    for (const d of debts) {
      if (!d.dueDay) continue;
      for (let k = monthKey(from); k <= monthKey(to); k = shiftMonth(k, 1)) {
        const due = dueInMonth(d, k);
        if (due > from && due <= to) ev.push({ date: due, debt: d, amount: debtMin(d) });
      }
    }
    return ev.sort((a, b) => a.date.localeCompare(b.date));
  }
  // Forecast-on cash events after `from` and on or before `to`: recurring items on each posting date,
  // and one-time postings (with Forecast on) on their own date. amount is signed (+ income, − expense).
  function forecastEvents(from, to) {
    const ev = [];
    for (const c of state.categories) {
      if (!c.forecast || !isRec(c)) continue;
      for (const d of occurrences(c, from, to)) ev.push({ date: d, name: c.name, amount: c.type === 'income' ? c.amount : -c.amount, kind: 'rec', type: c.type, sub: scheduleText(c) });
    }
    for (const e of state.entries) {
      if (e.type === 'payment' || e.date <= from || e.date > to) continue;
      const c = e.categoryId ? catById(e.categoryId) : null;
      if (c && isRec(c)) continue; // recurring categories are forecast from their schedule
      if (!(c ? c.forecast : e.forecast)) continue;
      ev.push({ date: e.date, name: entryLabel(e), amount: e.type === 'income' ? e.amount : -e.amount, kind: 'once', type: e.type, sub: e.date > todayStr() ? 'one-time · scheduled' : 'one-time' });
    }
    return ev.sort((a, b) => a.date.localeCompare(b.date));
  }
  // Lowest running total (relative to 0) over dated changes; each day's changes are applied together.
  function lowPoint(changes, from) {
    const byDay = {};
    for (const c of changes) byDay[c.date] = (byDay[c.date] || 0) + c.amount;
    let run = 0, low = { v: 0, date: from };
    for (const d of Object.keys(byDay).sort()) { run += byDay[d]; if (run < low.v - 0.004) low = { v: run, date: d }; }
    return low;
  }
  // How much can go toward debt on the paydown date without the bank balance dropping below the reserve.
  // Only Inputs with Forecast on are used, each on its own date; minimums come out on their due days.
  const GUARD_MONTHS = 12;
  function cashForecast() {
    const c = state.cash;
    const need = [];
    if (!validDate(c.paydownDate)) need.push('estimated paydown date');
    if (c.bank == null) need.push('current bank balance');
    if (!validDate(c.bankAsOf)) need.push('bank balance “as of” date');
    if (c.reserve == null) need.push('bank reserve amount');
    if (need.length) return { need };
    const start = c.bankAsOf, end = c.paydownDate;
    if (end <= start) return { error: 'The estimated paydown date must be after the bank balance date.' };
    const t = todayStr();
    const open = state.debts.filter((d) => isOpen(d, t));
    const preEv = forecastEvents(start, end);
    const preMins = minsBetween(start, end, open);
    const minsSum = sum(preMins.map((e) => e.amount));
    const recInc = preEv.filter((e) => e.kind === 'rec' && e.amount > 0);
    const recExp = preEv.filter((e) => e.kind === 'rec' && e.amount < 0);
    const once = preEv.filter((e) => e.kind === 'once');
    const base = c.bank - (c.revolving || 0) - c.reserve; // cash above the reserve today
    const minCh = (ms) => ms.map((e) => ({ date: e.date, amount: -e.amount }));
    const lp = lowPoint([...preEv, ...minCh(preMins)], start);
    const lowPre = { v: base + lp.v, date: lp.date };
    const subtotal = base + sum(preEv.map((e) => e.amount)) - minsSum;
    const owed = open.map((d) => {
      const r = replayDebt(d, t), pm = sum(preMins.filter((e) => e.debt === d).map((e) => e.amount));
      promoPay(r.bs, pm, null, r.bal);
      return { d, apr: d.apr, bal: Math.max(0, r.bal - pm), bs: r.bs, minNext: d.dueDay ? ruleMin(d, r.bal, r.bs) : 0 };
    });
    // After paying down, keep the balance at or above the reserve for the next GUARD_MONTHS months
    // (Inputs and minimums only, no further paydowns), so a paydown never causes a later shortfall.
    // Two passes: a debt paid off by the suggestion has no later minimum.
    const guard = addMonths(end, GUARD_MONTHS);
    const postEvAll = forecastEvents(end, guard);
    let closed = new Set(), hold = 0, low = { v: 0, date: end }, alloc = [], available = 0, postMins = [];
    for (let pass = 0; pass < 2; pass++) {
      postMins = minsBetween(end, guard, open.filter((d) => !closed.has(d.id)));
      low = lowPoint([...postEvAll, ...minCh(postMins)], end);
      hold = Math.max(0, -low.v);
      available = Math.max(0, round2(subtotal - hold));
      let left = available; alloc = [];
      const ws = owed.map((o) => ({ ...o, bs: copyBuckets(o.bs), orig: o.bal }));
      const add = (x, p, promo) => {
        const a = alloc.find((y) => y.d === x.d);
        if (a) a.amount = round2(a.amount + p); else alloc.push({ d: x.d, amount: p, promo: promo ? promoOrder(x.bs).find((q) => !q.done && q.rem > 0.004) : null, regular: promo ? (promoGroups(x.bs, x.bal)[0]?.regular || 0) : 0 });
        promoPay(x.bs, p, end, x.bal); x.bal = round2(x.bal - p);
      };
      // Promo deadlines first, then the payoff strategy.
      left = promoTopUps(ws, end, left, (x) => x.minNext, (x, p) => add(x, p, true));
      for (const x of strategyOrder(ws)) {
        if (left <= 0.004) break;
        const p = round2(Math.min(x.bal, left));
        if (p <= 0) continue;
        add(x, p, false);
        left = round2(left - p);
      }
      alloc.forEach((a) => { const x = ws.find((y) => y.d === a.d); a.payoff = x.bal <= 0.005; a.leftAfter = round2(Math.max(0, x.bal)); if (a.promo) a.promoAfter = round2(promoGroups(x.bs, x.bal).find((g) => g.b.p.id === a.promo.p.id)?.amt ?? Math.max(0, x.bs.find((q) => q.p.id === a.promo.p.id)?.rem || 0)); });
      closed = new Set(alloc.filter((a) => a.payoff).map((a) => a.d.id));
    }
    // Shown: the month after the paydown, or through the low point if that is later.
    const horizon = [addMonths(end, 1), low.date].sort()[1];
    const postEv = postEvAll.filter((e) => e.date <= horizon);
    const postShown = postMins.filter((e) => e.date <= horizon).concat(minsBetween(end, horizon, open.filter((d) => closed.has(d.id))).map((e) => ({ ...e, closed: true })));
    // Timeline: cash events, minimums and the paydown itself.
    const mins = (ms) => ms.map((e) => ({ date: e.date, name: e.debt.name, amount: e.closed ? 0 : -e.amount, sub: e.closed ? 'closed after paydown' : `minimum, due ${ordinal(e.debt.dueDay)}`, kind: 'min' }));
    const timeline = [...preEv, ...mins(preMins)].sort((a, b) => a.date.localeCompare(b.date))
      .concat([{ date: end, name: 'Paydown', amount: -available, sub: 'suggested below', kind: 'pay' }])
      .concat([...postEv, ...mins(postShown)].sort((a, b) => a.date.localeCompare(b.date)));
    if (hold > 0.5) { const last = [...timeline].reverse().find((e) => e.date === low.date && e.kind !== 'pay'); if (last) last.low = true; }
    return { start, end, base, preEv, recInc, recExp, once, preMins, minsSum, hold, lowDate: low.date, lowPost: low.v, available, alloc, lowPre, subtotal, horizon, timeline };
  }

  // Every dated cash event after `from` and on or before `to`: Forecast-on Inputs, minimums (none after
  // the paydown for debts the suggestion pays off) and the suggested paydown itself.
  const fcOk = (f) => f && !f.need && !f.error;
  function cashEvents(from, to, f) {
    const t = todayStr();
    const ok = fcOk(f);
    const closed = new Set(ok ? f.alloc.filter((a) => a.payoff).map((a) => a.d.id) : []);
    const ev = forecastEvents(from, to).map((e) => ({ ...e, kind: e.amount > 0 ? 'inc' : 'exp' }));
    for (const m of minsBetween(from, to, state.debts.filter((d) => isOpen(d, t)))) {
      if (ok && m.date > f.end && closed.has(m.debt.id)) continue;
      ev.push({ date: m.date, name: `${m.debt.name} minimum`, amount: -m.amount, kind: 'min' });
    }
    if (ok && f.end > from && f.end <= to) for (const a of f.alloc) ev.push({ date: f.end, name: `Paydown · ${a.d.name}`, amount: -a.amount, kind: 'pay' });
    return ev.sort((a, b) => a.date.localeCompare(b.date));
  }
  const DOTC = { inc: '#7EEBB0', exp: '#C9D0F0', min: '#8FA8FF', pay: '#FFD88A' };
  const sgn0 = (n) => (n > 0.004 ? '+' : n < -0.004 ? '−' : '') + money0(Math.abs(n));
  const cashStart = () => state.cash.bank - (state.cash.revolving || 0);

  let calMonth = null; // 'YYYY-MM' shown in the calendar
  let calSel = null;   // range start
  let calEnd = null;   // range end
  let calPick = false; // waiting for the second click
  let cfWeeks = 8;     // cash flow chart range
  function calendarCard(f) {
    const t = todayStr();
    if (!calMonth) calMonth = monthKey(t);
    if (!calSel) { calSel = fcOk(f) && monthKey(f.end) === calMonth ? f.end : calMonth === monthKey(t) ? t : `${calMonth}-01`; calEnd = calSel; calPick = false; }
    const rEnd = calEnd || calSel;
    const first = `${calMonth}-01`, last = lastDayOfMonth(calMonth);
    const ev = cashEvents(addDays(first, -1), last, f);
    const byDay = {};
    ev.forEach((e) => (byDay[e.date] = byDay[e.date] || []).push(e));
    const lead = new Date(first + 'T00:00:00').getDay(); // Sunday-first grid
    let cells = '<span></span>'.repeat(lead);
    for (let d = first; d <= last; d = addDays(d, 1)) {
      const evs = byDay[d] || [];
      const kinds = [...new Set(evs.map((e) => e.kind))];
      const ends = d === calSel || d === rEnd, inside = d > calSel && d < rEnd;
      const cls = ['cal-day', d < t ? 'past' : '', d === t ? 'today' : '', ends ? 'sel' : '', inside ? 'inrange' : '', d === calSel && rEnd > calSel ? 'rs' : '', d === rEnd && rEnd > calSel ? 're' : ''].join(' ');
      const lbl = `${fmtDate(d)}${evs.length ? ': ' + evs.map((e) => `${e.name} ${sgn0(e.amount)}`).join(', ') : ''}`;
      cells += `<button class="${cls}" data-calday="${d}" aria-pressed="${ends || inside}" aria-label="${esc(lbl)}"><span>${Number(d.slice(8))}</span><span class="dots">${kinds.map((k) => `<i style="background:${DOTC[k]}"></i>`).join('')}</span></button>`;
    }
    const one = rEnd === calSel;
    const sel = cashEvents(addDays(calSel, -1), rEnd, f);
    const balAfter = fcOk(f) && rEnd >= f.start ? cashStart() + sum(cashEvents(f.start, rEnd, f).map((e) => e.amount)) : null;
    const dname = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    const rangeTxt = calPick ? `${fmtDate(calSel)} to <span style="color:#FFD88A">tap an end date</span>` : `${fmtDate(calSel)} to ${fmtDate(rEnd)}`;
    const tin = sum(sel.filter((e) => e.amount > 0).map((e) => e.amount)), tout = -sum(sel.filter((e) => e.amount < 0).map((e) => e.amount));
    let lastD = null;
    const rows = sel.map((e) => { const h = !one && e.date !== lastD ? `<li class="cal-dayhead">${dname(e.date)}</li>` : ''; lastD = e.date; return `${h}<li><span class="row" style="gap:8px"><i class="dot" style="background:${DOTC[e.kind]}"></i>${esc(e.name)}</span><b class="${e.amount > 0 ? 'good' : ''}">${sgn0(e.amount)}</b></li>`; }).join('');
    const arrow = (dir) => `<button class="cal-nav" data-calnav="${dir}" aria-label="${dir < 0 ? 'Previous' : 'Next'} month"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${dir < 0 ? 'm15 6-6 6 6 6' : 'm9 6 6 6-6 6'}"/></svg></button>`;
    return `
      <section class="card" id="upcoming">
        <div class="stack"><h2>Upcoming activity</h2><span class="small">Forecast items, minimums${fcOk(f) ? ' and the suggested paydown' : ''}. Tap a start day, then an end day.</span><b class="cal-range" aria-live="polite">${rangeTxt}</b></div>
        <div class="between">${arrow(-1)}<b style="font-size:15px">${monthLabel(calMonth, true)}</b>${arrow(1)}</div>
        <div class="cal" role="group" aria-label="${monthLabel(calMonth, true)}">${'SMTWTFS'.split('').map((x) => `<span class="dow">${x}</span>`).join('')}${cells}</div>
        <div class="row small" style="gap:12px;flex-wrap:wrap;font-size:11px">${[['Income', 'inc'], ['Expense', 'exp'], ['Minimum', 'min'], ['Paydown', 'pay']].map(([l, k]) => `<span class="row" style="gap:5px"><i class="dot" style="background:${DOTC[k]}"></i>${l}</span>`).join('')}</div>
        <div class="stack" style="gap:0;padding:10px 12px;border-radius:12px;background:var(--field)">
          <div class="between" style="align-items:baseline;margin-bottom:4px"><b style="font-size:14px">${one ? dname(calSel) : `${dname(calSel)} – ${dname(rEnd)}`}</b>${balAfter != null ? `<span class="small">Bank after: ${money0(balAfter)}</span>` : ''}</div>
          ${sel.length ? `<ul class="list">${rows}</ul>${one ? '' : `<div class="between small" style="padding-top:8px;border-top:1px solid var(--line);font-size:13px"><span>In <b class="good">+${money0(tin)}</b> · Out <b style="color:#fff">−${money0(tout)}</b></span><span>Net <b style="color:#fff">${sgn0(tin - tout)}</b></span></div>`}` : '<span class="small">Nothing scheduled.</span>'}
        </div>
      </section>`;
  }

  function cashFlowCard(f) {
    const seg = `<div class="segbox" role="group" aria-label="Range">${[4, 8, 12].map((w) => `<button type="button" aria-pressed="${cfWeeks === w}" data-weeks="${w}">${w} weeks</button>`).join('')}</div>`;
    const head = `<div class="stack"><h2>Cash flow forecast</h2><span class="small">Projected bank balance (after the revolving card) with your Inputs, minimums and the suggested paydown</span></div>`;
    if (!fcOk(f)) return `<section class="card">${head}<p class="small" style="margin:0">Fill in the cash forecast above to see the chart.</p></section>`;
    const start = f.start, end = addDays(start, cfWeeks * 7);
    const reserve = state.cash.reserve;
    const ev = cashEvents(start, end, f);
    const pts = [[start, cashStart()]];
    let b = pts[0][1];
    const byDay = {};
    ev.forEach((e) => (byDay[e.date] = (byDay[e.date] || 0) + e.amount));
    for (const d of Object.keys(byDay).sort()) { b += byDay[d]; pts.push([d, round2(b)]); }
    const vals = pts.map((p) => p[1]);
    const step = 2000;
    const ymax = Math.max(step, Math.ceil(Math.max(...vals, reserve) * 1.03 / step) * step);
    const ymin = Math.min(0, Math.floor(Math.min(...vals) / step) * step);
    const W = 340, L = 44, R = W - 6, T = 14, B = 160, span = cfWeeks * 7;
    const X = (d) => L + (R - L) * daysBetween(start, d) / span;
    const Y = (v) => T + (B - T) * (1 - (v - ymin) / (ymax - ymin));
    let path = `M${X(start).toFixed(1)},${Y(pts[0][1]).toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) path += ` H${X(pts[i][0]).toFixed(1)} V${Y(pts[i][1]).toFixed(1)}`;
    path += ` H${R}`;
    const yz = Y(Math.max(ymin, 0)).toFixed(1);
    let grid = '';
    for (let v = ymin; v <= ymax; v += step) grid += `<line x1="${L}" x2="${R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="rgba(255,255,255,.1)"/><text x="${L - 6}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#C9D0F0">${v < 0 ? '−' : ''}$${Math.abs(v) / 1000}k</text>`;
    const tickEvery = cfWeeks / 4;
    let ticks = '';
    for (let w = 0; w <= cfWeeks; w += tickEvery) { const d = addDays(start, w * 7); ticks += `<text x="${X(d).toFixed(1)}" y="${B + 16}" text-anchor="${w === 0 ? 'start' : w === cfWeeks ? 'end' : 'middle'}" font-size="10" fill="#C9D0F0">${fmtDate(d).slice(0, 5)}</text>`; }
    const after = pts.slice(1);
    const low = after.length ? after.reduce((a, p) => (p[1] < a[1] ? p : a)) : pts[0];
    const below = pts.find((p) => p[1] < reserve - 0.004);
    const rY = Y(reserve);
    const t = todayStr();
    const payPt = fcOk(f) && f.end <= end ? pts.find((p) => p[0] === f.end) : null;
    const tX = t > start && t <= end ? X(t) : null;
    const aria = `Projected bank balance over ${cfWeeks} weeks from ${fmtDate(start)}: starts ${money0(pts[0][1])}, lowest ${money0(low[1])} on ${fmtDate(low[0])}, ends ${money0(b)} on ${fmtDate(end)}. Reserve line at ${money0(reserve)}.${below ? ` Drops below the reserve on ${fmtDate(below[0])}.` : ''}`;
    return `
      <section class="card">${head}
        ${seg}
        <svg viewBox="0 0 ${W} 180" width="100%" role="img" aria-label="${esc(aria)}">
          ${grid}
          <rect x="${L}" y="${Math.min(rY, B).toFixed(1)}" width="${R - L}" height="${Math.max(0, B - rY).toFixed(1)}" fill="rgba(255,90,90,.12)"/>
          <path d="${path} V${yz} H${L} Z" fill="rgba(143,168,255,.22)"/>
          <path d="${path}" fill="none" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/>
          <line x1="${L}" x2="${R}" y1="${rY.toFixed(1)}" y2="${rY.toFixed(1)}" stroke="#FF5A5A" stroke-width="2"/>
          <text x="${R - 2}" y="${(rY + 14).toFixed(1)}" text-anchor="end" font-size="10" font-weight="700" fill="#FF9E9E">Reserve ${money0(reserve)}</text>
          ${tX != null ? `<line x1="${tX.toFixed(1)}" x2="${tX.toFixed(1)}" y1="${T}" y2="${B}" stroke="rgba(255,255,255,.35)" stroke-dasharray="3 3"/><text x="${(tX + 3).toFixed(1)}" y="${T + 8}" font-size="9" fill="#C9D0F0">Today</text>` : ''}
          ${payPt ? (() => { const px = X(payPt[0]), py = Y(payPt[1]), ly = Y((payPt[1] + f.available + payPt[1]) / 2 + 400); const lab = px - L < 70
            ? `<text x="${(px + 7).toFixed(1)}" y="${(py - 9).toFixed(1)}" stroke="#3B4585" stroke-width="3" paint-order="stroke" font-size="10" font-weight="700" fill="#FFD88A">Paydown −${money0(f.available)}</text>`
            : `<text x="${(px - 5).toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="end" font-size="10" font-weight="700" fill="#FFD88A">Paydown</text><text x="${(px - 5).toFixed(1)}" y="${(ly + 12).toFixed(1)}" text-anchor="end" font-size="10" font-weight="700" fill="#FFD88A">−${money0(f.available)}</text>`;
            return `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="4.5" fill="#FFD88A"/>${lab}`; })() : ''}
          <circle cx="${X(low[0]).toFixed(1)}" cy="${Y(low[1]).toFixed(1)}" r="4" fill="#FF5A5A" stroke="#fff" stroke-width="1.5"/>
          ${ticks}
        </svg>
        <div class="row small" style="gap:14px;flex-wrap:wrap;font-size:11px">
          <span class="row" style="gap:5px"><span style="width:16px;height:3px;background:#fff"></span>Bank balance</span>
          <span class="row" style="gap:5px"><span style="width:16px;height:2px;background:#FF5A5A"></span>Reserve (critical)</span>
          ${payPt ? '<span class="row" style="gap:5px"><i class="dot" style="background:#FFD88A"></i>Paydown</span>' : ''}
        </div>
        <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px" class="small">
          <div class="stack" style="gap:2px"><span>Lowest</span><b style="font-size:15px;color:#fff">${money0(low[1])}</b><span>${fmtDate(low[0]).slice(0, 5)}${Math.abs(low[1] - reserve) < 0.5 ? ' · at reserve' : ''}</span></div>
          <div class="stack" style="gap:2px"><span>Ends</span><b style="font-size:15px;color:#fff">${money0(b)}</b><span>${fmtDate(end).slice(0, 5)}</span></div>
          <div class="stack" style="gap:2px"><span>Below reserve</span><b style="font-size:15px" class="${below ? 'bad' : 'good'}">${below ? fmtDate(below[0]).slice(0, 5) : 'Never'}</b><span>${below ? `dips to ${money0(low[1])}` : `in ${cfWeeks} weeks`}</span></div>
        </div>
      </section>`;
  }


  /* Sweep forecast (Home → Est. cash balance). Day 0 = bank − revolving card on the bank "as of" date
     (the latest snapshot). Each day: Forecast-on items, then card payments (recorded payments up to today,
     minimums after). On each 1st from today on: a month of interest, then the cash not needed to stay at or
     above the reserve until the next 1st is swept to debt in payoff-strategy order. */
  const nextFirst = (d) => `${shiftMonth(monthKey(d), 1)}-01`;
  // Card payments that left the bank after `from` and on or before `to`: recorded payments, plus the minimum
  // for any due date with no payment recorded for that debt in the window.
  function paidOut(from, to) {
    const pays = state.entries.filter((e) => e.type === 'payment' && e.date > from && e.date <= to);
    const out = pays.map((e) => ({ date: e.date, debtId: e.debtId, amount: e.amount }));
    for (const m of minsBetween(from, to, state.debts.filter((d) => isOpen(d, from)))) {
      if (!pays.some((p) => p.debtId === m.debt.id)) out.push({ date: m.date, debtId: m.debt.id, amount: m.amount });
    }
    return out;
  }
  const sweepCache = {};
  function sweepForecast(extraMo = 0) {
    const c = state.cash;
    if (c.bank == null || !validDate(c.bankAsOf) || c.reserve == null) return null;
    const key = JSON.stringify([c, state.debts, state.entries, state.categories, state.strategy, todayStr()]);
    const hit = sweepCache[extraMo];
    if (hit && hit.key === key) return hit.v;
    const start = c.bankAsOf, reserve = c.reserve, t = todayStr();
    const H = 91; // 13 weeks
    const last = addMonths(start > t ? start : t, 120 + GUARD_MONTHS);
    const flows = {};
    for (const e of forecastEvents(start, last)) flows[e.date] = (flows[e.date] || 0) + e.amount;
    // What-if: extra take-home pay arrives on each 1st from next month on.
    if (extraMo > 0) for (let d = nextFirst(start > t ? start : t); d <= last; d = nextFirst(d)) flows[d] = (flows[d] || 0) + extraMo;
    const past = {};
    for (const p of paidOut(start, t < start ? start : t)) (past[p.date] ||= []).push(p);
    const debts = state.debts.filter((d) => isOpen(d, start)).map((d) => { const r = replayDebt(d, start); return { d, apr: d.apr, bal: r.bal, bs: r.bs }; });
    const owed = (ds) => sum(ds.map((x) => Math.max(0, x.bal)));
    const minsOn = (ds, d) => ds.filter((x) => x.bal > 0.004 && x.d.dueDay && dueInMonth(x.d, monthKey(d)) === d).map((x) => ({ x, amount: ruleMin(x.d, x.bal, x.bs) }));
    const pay = (ds, d, run) => { // card payments on day d; returns cash out
      let outv = 0;
      if (d <= t) {
        for (const p of past[d] || []) { const x = ds.find((y) => y.d.id === p.debtId); if (x) { promoPay(x.bs, p.amount, d, x.bal); x.bal = Math.max(0, x.bal - p.amount); } outv += p.amount; }
      } else {
        for (const m of minsOn(ds, d)) { promoPay(m.x.bs, m.amount, d, m.x.bal); m.x.bal -= m.amount; outv += m.amount; if (run) run.mins += m.amount; }
      }
      return outv;
    };
    let bal = c.bank - (c.revolving || 0);
    const series = [[start, round2(bal)]], months = [];
    const run = { mins: 0, interest: 0 };
    let free = owed(debts) <= 0.004 ? start : null;
    for (let i = 1, d = addDays(start, 1); d <= last; i++, d = addDays(d, 1)) {
      const first = d.endsWith('-01');
      if (first && d >= t) for (const x of debts) if (x.bal > 0) { const it = promoMonth(x.bs, x.bal, x.apr, d); x.bal += it; run.interest += it; }
      bal += flows[d] || 0;
      bal -= pay(debts, d, run);
      if (first && d >= t && owed(debts) > 0.004) {
        // lowest balance over the next GUARD_MONTHS months with no further sweeps, so a sweep never causes a later shortfall
        const tmp = debts.map((x) => ({ ...x, bs: copyBuckets(x.bs) })); let b = bal, lo = bal;
        for (let e = addDays(d, 1), ge = addMonths(d, GUARD_MONTHS); e <= ge; e = addDays(e, 1)) { if (e.endsWith('-01')) for (const x of tmp) if (x.bal > 0) x.bal += promoMonth(x.bs, x.bal, x.apr, e); b += flows[e] || 0; b -= pay(tmp, e); lo = Math.min(lo, b); }
        const sweep = round2(Math.max(0, Math.min(lo - reserve, owed(debts))));
        let left = sweep;
        left = promoTopUps(debts, d, left, (x) => (x.d.dueDay ? ruleMin(x.d, x.bal, x.bs) : 0), (x, p) => { promoPay(x.bs, p, d, x.bal); x.bal -= p; });
        for (const x of strategyOrder(debts.filter((y) => y.bal > 0.004))) { if (left <= 0.004) break; const p = Math.min(left, x.bal); promoPay(x.bs, p, d, x.bal); x.bal -= p; left -= p; }
        bal -= sweep;
        const off = debts.filter((x) => !x.off && x.bal <= 0.5).map((x) => { x.off = d; return x.d.id; });
        months.push({ date: d, sweep, mins: round2(run.mins), interest: round2(run.interest), debt: round2(owed(debts)), bank: round2(bal), off });
        run.mins = 0; run.interest = 0;
        if (!free && owed(debts) <= 0.5) free = d;
      }
      if (i <= H || d <= t) series.push([d, round2(bal)]);
      if (i >= H && d >= t && (free || months.length >= 120)) break;
    }
    const at = (day) => { let v = series[0][1]; for (const p of series) { if (p[0] > day) break; v = p[1]; } return v; };
    const v = { promos: debts, start, end: addDays(start, H), reserve, series: series.filter((p) => p[0] <= addDays(start, H)), months, free, today: start > t ? series[0][1] : at(t), todayDate: start > t ? start : t };
    sweepCache[extraMo] = { key, v };
    return v;
  }
  function cashTile() {
    const sf = sweepForecast();
    const more = `<span class="row" style="gap:4px;font-size:12px;font-weight:700;color:#FFD88A">Click to expand<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></span>`;
    if (!sf) return `<a class="tile tile-link" href="#strategy"><span class="lbl">Est. cash balance</span><span class="small">Add your bank balance and reserve on Forecast to see it.</span>${more.replace('Click to expand', 'Go to Forecast')}</a>`;
    return `<a class="tile tile-link" href="#home/forecast" aria-label="Estimated cash balance ${money0(sf.today)} today. Open the cash and paydown forecast"><span class="lbl">Est. cash balance</span><span class="v">${money0(sf.today)}</span><span class="small">today · sweep forecast</span>${more}</a>`;
  }
  let schedAll = false;
  function viewHomeForecast() {
    const sf = sweepForecast();
    const back = '<a class="back" href="#home"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>Home</a>';
    const head = `${back}<header class="page" style="margin-top:-6px"><div class="stack"><h1>Cash &amp; paydown forecast</h1><span class="sub">${sf ? `Sweep forecast from your ${fmtDate(sf.start)} balance` : 'Sweep forecast'}</span></div></header>`;
    if (!sf) return head + `<section class="card"><p class="small" style="margin:0">Enter your bank balance, its “as of” date and your reserve in the cash forecast on <a href="#strategy">Forecast</a> to see this.</p></section>`;
    const c = state.cash, md = (d) => fmtDate(d).slice(0, 5);
    // 13-week chart
    const pts = sf.series, reserve = sf.reserve;
    const vals = pts.map((p) => p[1]);
    const step = 2000;
    const ymax = Math.max(step, Math.ceil(Math.max(...vals, reserve) * 1.05 / step) * step);
    const ymin = Math.min(0, Math.floor(Math.min(...vals) / step) * step);
    const W = 340, L = 44, R = W - 6, T = 14, B = 160;
    const X = (d) => L + (R - L) * daysBetween(sf.start, d) / 91;
    const Y = (v) => T + (B - T) * (1 - (v - ymin) / (ymax - ymin));
    let path = `M${X(pts[0][0]).toFixed(1)},${Y(pts[0][1]).toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) path += ` H${X(pts[i][0]).toFixed(1)} V${Y(pts[i][1]).toFixed(1)}`;
    let grid = '';
    for (let v = ymin; v <= ymax; v += step) grid += `<line x1="${L}" x2="${R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="rgba(255,255,255,.1)"/><text x="${L - 6}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#C9D0F0">${v < 0 ? '−' : ''}$${Math.abs(v) / 1000}k</text>`;
    const sw = sf.months.filter((m) => m.date <= sf.end);
    let ticks = `<text x="${L}" y="${B + 16}" font-size="10" fill="#C9D0F0">${md(sf.start)}</text>`;
    for (const m of sw) if (X(m.date) - L > 30) ticks += `<text x="${X(m.date).toFixed(1)}" y="${B + 16}" text-anchor="middle" font-size="10" fill="#C9D0F0">${md(m.date)}</text>`;
    if (!sw.length || R - X(sw[sw.length - 1].date) > 34) ticks += `<text x="${R}" y="${B + 16}" text-anchor="end" font-size="10" fill="#C9D0F0">${md(sf.end)}</text>`;
    let marks = '';
    for (const m of sw) {
      if (m.sweep < 0.5) continue;
      const x = X(m.date), y1 = Y(m.bank + m.sweep), y2 = Y(m.bank), right = x > R - 60;
      marks += `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${y1.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#FFD88A" stroke-width="2.5"/><circle cx="${x.toFixed(1)}" cy="${y2.toFixed(1)}" r="4" fill="#FFD88A"/><text x="${(right ? x - 5 : x + 5).toFixed(1)}" y="${(y1 - 4).toFixed(1)}" text-anchor="${right ? 'end' : 'start'}" font-size="10" font-weight="700" fill="#FFD88A" stroke="#3B4585" stroke-width="3" paint-order="stroke">−${money0(m.sweep)}</text>`;
    }
    const after = pts.slice(1);
    const low = after.length ? after.reduce((a, p) => (p[1] < a[1] ? p : a)) : pts[0];
    const below = pts.find((p) => p[1] < reserve - 0.5);
    const t = todayStr(), rY = Y(reserve);
    const tX = t > sf.start && t <= sf.end ? X(t) : null;
    const endV = pts[pts.length - 1][1];
    const swept = sum(sw.map((m) => m.sweep));
    const aria = `Expected bank balance for 13 weeks from ${fmtDate(sf.start)}: starts ${money0(pts[0][1])}, lowest ${money0(low[1])} on ${fmtDate(low[0])}, ${money0(endV)} on ${fmtDate(sf.end)}. ${money0(swept)} swept to debt. Reserve ${money0(reserve)}.`;
    const chart = `
      <section class="card">
        <div class="stack"><h2>Expected bank balance · 13 weeks</h2><span class="small">Daily, from bank − revolving card on ${md(sf.start)} (${money0(c.bank)} − ${money0(c.revolving || 0)}). Inputs and minimums; extra cash goes to debt on each 1st.</span></div>
        <svg viewBox="0 0 ${W} 180" width="100%" role="img" aria-label="${esc(aria)}">
          ${grid}
          <path d="${path} H${R} V${Y(Math.max(ymin, 0)).toFixed(1)} H${L} Z" fill="rgba(143,168,255,.22)"/>
          <path d="${path} H${R}" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/>
          ${tX != null ? `<line x1="${tX.toFixed(1)}" x2="${tX.toFixed(1)}" y1="${T}" y2="${B}" stroke="rgba(255,255,255,.35)" stroke-dasharray="3 3"/><text x="${(tX + 3).toFixed(1)}" y="${T + 8}" font-size="9" fill="#C9D0F0">Today</text>` : ''}
          <line x1="${L}" x2="${R}" y1="${rY.toFixed(1)}" y2="${rY.toFixed(1)}" stroke="#FF5A5A" stroke-width="2"/>
          <text x="${R - 2}" y="${(rY + 14).toFixed(1)}" text-anchor="end" font-size="10" font-weight="700" fill="#FF9E9E">Reserve ${money0(reserve)}</text>
          ${marks}
          <circle cx="${X(low[0]).toFixed(1)}" cy="${Y(low[1]).toFixed(1)}" r="4" fill="#FF5A5A" stroke="#fff" stroke-width="1.5"/>
          ${ticks}
        </svg>
        <div class="row small" style="gap:14px;flex-wrap:wrap;font-size:11px">
          <span class="row" style="gap:5px"><span style="width:16px;height:3px;background:#fff"></span>Bank balance</span>
          <span class="row" style="gap:5px"><span style="width:16px;height:2px;background:#FF5A5A"></span>Reserve (critical)</span>
          <span class="row" style="gap:5px"><i class="dot" style="background:#FFD88A"></i>1st-of-month sweep</span>
        </div>
        <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px" class="small">
          <div class="stack" style="gap:2px"><span>Lowest</span><b style="font-size:15px;color:#fff">${money0(low[1])}</b><span>${md(low[0])}${Math.abs(low[1] - reserve) < 0.5 ? ' · at reserve' : ''}</span></div>
          <div class="stack" style="gap:2px"><span>On ${md(sf.end)}</span><b style="font-size:15px;color:#fff">${money0(endV)}</b><span>end of 13 weeks</span></div>
          <div class="stack" style="gap:2px"><span>Swept to debt</span><b style="font-size:15px;color:#FFD88A">${money0(swept)}</b><span>${sw.filter((m) => m.sweep >= 0.5).length} sweep${sw.filter((m) => m.sweep >= 0.5).length === 1 ? '' : 's'}</span></div>
        </div>
        ${below ? `<p style="margin:0;font-size:13px;color:#FF9E9E;font-weight:700">Heads up: the balance is projected to drop below your reserve on ${fmtDate(below[0])}, before any sweep can help. Check your Inputs and the reserve.</p>` : ''}
      </section>`;
    // Paydown schedule
    const sched = [];
    for (const m of sf.months) { sched.push(m); if (m.debt <= 0.5) break; }
    const order = state.strategy === 'snowball' ? 'Snowball, smallest balance first' : 'Avalanche, highest APR first';
    let schedCard;
    if (!sched.length) schedCard = `<section class="card"><h2>Expected paydown schedule</h2><p class="small" style="margin:0">${state.debts.some((d) => isOpen(d)) ? 'No sweep is due yet.' : 'No open debts — nothing to pay down.'}</p></section>`;
    else {
      const first = Math.max(...sched.map((m) => m.debt + m.sweep), 1);
      const bw = (W - 40) / sched.length;
      const BH = 110, BB = 124;
      const bars = sched.map((m, i) => `<rect x="${(40 + i * bw + Math.min(1, bw * 0.1)).toFixed(1)}" y="${(BB - BH * m.debt / first).toFixed(1)}" width="${Math.max(1, bw - Math.min(2, bw * 0.2)).toFixed(1)}" height="${(BH * m.debt / first).toFixed(1)}" rx="${bw > 6 ? 2 : 0}" fill="#8FA8FF"/>`).join('');
      const stepK = first > 60000 ? 30000 : first > 20000 ? 10000 : first > 6000 ? 2000 : 1000;
      let yl = '';
      for (let v = 0; v <= first; v += stepK) yl += `<line x1="40" x2="${W}" y1="${(BB - BH * v / first).toFixed(1)}" y2="${(BB - BH * v / first).toFixed(1)}" stroke="rgba(255,255,255,.1)"/><text x="34" y="${(BB - BH * v / first + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#C9D0F0">$${v / 1000}k</text>`;
      const every = sched.length > 36 ? 12 : sched.length > 12 ? 6 : sched.length > 6 ? 3 : 1;
      let xl = '';
      sched.forEach((m, i) => {
        const lastOne = i === sched.length - 1;
        if (i % every && !lastOne) return;
        if (!lastOne && i > 0 && sched.length - 1 - i < every / 2) return;
        xl += `<text x="${(lastOne && i ? W : 40 + i * bw + bw / 2).toFixed(1)}" y="140" text-anchor="${lastOne && i ? 'end' : i ? 'middle' : 'start'}" font-size="10" fill="#C9D0F0">${monthLabel(monthKey(m.date))}</text>`;
      });
      const done = sched[sched.length - 1].debt <= 0.5;
      const rows = (schedAll ? sched : sched.slice(0, 6)).map((m) => `<tr><td>${MONTHS[Number(m.date.slice(5, 7)) - 1]} 1, ${m.date.slice(0, 4)}</td><td style="color:#FFD88A">${money0(m.sweep)}</td><td>${money0(m.mins)}</td><td><b>${money0(m.debt)}</b></td></tr>`).join('');
      schedCard = `
      <section class="card">
        <div class="stack"><h2>Expected paydown schedule</h2><span class="small">Total debt after each 1st-of-month sweep · ${order}</span></div>
        <div class="between" style="align-items:flex-end"><div class="stack" style="gap:0"><span class="small">Debt-free</span><b style="font-size:26px;font-weight:900">${done ? monthLabel(monthKey(sf.free), true) : 'Not within 10 years'}</b></div><div class="stack r" style="gap:0;align-items:flex-end"><span class="small">Sweeps</span><b style="font-size:17px">${sched.length} month${sched.length === 1 ? '' : 's'}</b></div></div>
        <svg viewBox="0 0 ${W} 146" width="100%" role="img" aria-label="${esc(`Total debt after each 1st-of-month sweep, from ${money0(sched[0].debt)} on ${fmtDate(sched[0].date)} to ${money0(sched[sched.length - 1].debt)} on ${fmtDate(sched[sched.length - 1].date)}`)}">${yl}${bars}${xl}</svg>
        <table class="t sched" style="font-size:13px"><thead><tr><th>1st of</th><th>Sweep</th><th>Minimums</th><th>Debt after</th></tr></thead><tbody>${rows}</tbody></table>
        ${sched.length > 6 ? `<button class="btn2 block" data-schedall>${schedAll ? 'Show fewer' : `Show all ${sched.length} months`}</button>` : ''}
        <span class="small" style="font-size:11px">Minimums = paid since the previous 1st. Interest is added monthly at each card’s APR. Each sweep keeps the bank at or above the ${money0(reserve)} reserve until the next 1st.</span>
      </section>`;
    }
    const todayCard = `
      <section class="card light" style="gap:4px">
        <span class="lbl">Estimated cash balance today</span>
        <span class="big">${money0(sf.today)}</span>
        <span class="small">${fmtDate(sf.todayDate).slice(0, 5)} · bank − revolving card on ${md(sf.start)}, rolled forward by the forecast</span>
      </section>`;
    return head + todayCard + chart + schedCard;
  }
  function bindHomeForecast() {
    const b = app.querySelector('[data-schedall]');
    if (b) b.onclick = () => { schedAll = !schedAll; render(true); };
  }

  /* Balance snapshots (Forecast → Balance snapshots) */
  const snapsAsc = () => [...state.snapshots].sort((a, b) => a.date.localeCompare(b.date));
  const snapNet = (x) => round2(x.bank - (x.revolving || 0));
  // Expected net for `cur`, from the snapshot before it rolled forward by Forecast-on items and card payments.
  function snapExpected(prev, curDate) {
    return round2(snapNet(prev) + sum(forecastEvents(prev.date, curDate).map((e) => e.amount)) - sum(paidOut(prev.date, curDate).map((p) => p.amount)));
  }
  function upsertSnapshot(snap, oldDate) {
    state.snapshots = state.snapshots.filter((x) => x.date !== snap.date && x.date !== oldDate);
    state.snapshots.push(snap);
  }
  const PEN = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/></svg>';
  const BIN = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';
  function deltaChip(dl, exp) {
    const up = dl >= -0.004;
    const pct = Math.abs(exp) > 0.5 ? `${up ? '+' : '−'}${(Math.abs(dl) / Math.abs(exp) * 100).toFixed(1)}%` : '';
    return `<span class="chip ${up ? 'up' : 'down'}">${up ? '▲' : '▼'} ${up ? '+' : '−'}${money0(Math.abs(dl))}${pct ? ` · ${pct}` : ''}</span>`;
  }
  function viewSnapshots() {
    const head = `${backLink}<header class="page" style="margin-top:-6px"><div class="stack"><h1>Balance snapshots</h1><span class="sub">Bank − revolving card, saved by Update forecast · 1 per day</span></div></header>`;
    return head + snapshotsBody();
  }
  // Snapshot summary + full history; shown under the cash forecast on Forecast → Forecast.
  function snapshotsBody() {
    const list = snapsAsc();
    if (!list.length) return `<section class="card" id="snapshots"><div class="stack"><h2>Balance snapshots</h2><span class="small">Bank − revolving card · 1 per day</span></div><p class="small" style="margin:0">No snapshots yet. Enter your bank balance above and tap Update forecast — each day you do saves one.</p></section>`;
    const rows = list.map((x, i) => ({ x, prev: list[i - 1] || null })).map((r) => ({ ...r, exp: r.prev ? snapExpected(r.prev, r.x.date) : null }));
    const cmp = rows.filter((r) => r.prev);
    const on = cmp.filter((r) => snapNet(r.x) - r.exp >= -0.004).length;
    const drift = round2(sum(cmp.map((r) => snapNet(r.x) - r.exp)));
    const dayTxt = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: d.slice(0, 4) === todayStr().slice(0, 4) ? undefined : 'numeric' });
    const summary = cmp.length ? `
      <section class="card light" style="gap:6px">
        <span class="lbl">Since ${fmtDate(list[0].date)}</span>
        <div class="between" style="align-items:baseline;flex-wrap:wrap"><span style="font-size:15px"><b style="font-size:22px;font-weight:900">${on} of ${cmp.length}</b> on par or better</span><span style="font-size:14px;color:var(--ink-muted)">Net drift <b style="color:${drift >= 0 ? '#2F7A50' : '#A8322B'}">${drift >= 0 ? '+' : '−'}${money0(Math.abs(drift))}</b></span></div>
        <span class="small">Each snapshot is compared with the one before it, rolled forward by your Inputs, minimums and recorded payments.</span>
      </section>` : '';
    const items = [...rows].reverse().map((r, i) => `
        <li class="snap">
          <div class="between" style="align-items:flex-start;gap:8px">
            <div class="stack" style="gap:2px;min-width:0"><b style="font-size:15px">${dayTxt(r.x.date)}${i === 0 ? ' <span class="tag latest">LATEST</span>' : ''}</b><span class="small">Bank ${money0(r.x.bank)} − card ${money0(r.x.revolving || 0)}</span></div>
            <div class="row" style="gap:6px"><b style="font-size:18px;margin-right:4px">${money0(snapNet(r.x))}</b><button class="icon-btn" data-snapedit="${r.x.date}" aria-label="Edit snapshot ${fmtDate(r.x.date)}">${PEN}</button><button class="icon-btn" data-snapdel="${r.x.date}" aria-label="Remove snapshot ${fmtDate(r.x.date)}">${BIN}</button></div>
          </div>
          ${r.prev ? `<div class="between" style="gap:8px;flex-wrap:wrap">${deltaChip(snapNet(r.x) - r.exp, r.exp)}<span class="small">expected ${money0(r.exp)} from ${fmtDate(r.prev.date).slice(0, 5)}</span></div>` : '<span class="small">First snapshot · baseline for the next one</span>'}
        </li>`).join('');
    return summary + `
      <section class="card" id="snapshots" style="gap:0">
        <div class="stack" style="padding-bottom:8px"><div class="between" style="align-items:baseline"><h2>Balance snapshots</h2><span class="small">${list.length} saved · newest first</span></div><span class="small">Bank − revolving card, saved by Update forecast · 1 per day</span></div>
        <ul class="snaps">${items}</ul>
      </section>
      <div class="row small" style="gap:14px;flex-wrap:wrap"><span><b class="good">▲ green</b> at or above expected</span><span><b style="color:#FF8A8A">▼ red</b> below expected</span></div>`;
  }
  function bindSnapshots() {
    app.querySelectorAll('[data-snapedit]').forEach((b) => b.onclick = () => openSnapSheet(b.dataset.snapedit));
    app.querySelectorAll('[data-snapdel]').forEach((b) => b.onclick = () => removeSnapshot(b.dataset.snapdel));
  }
  async function removeSnapshot(date, closeSheet) {
    const ok = await ask({ title: 'Remove snapshot?', message: `Remove the snapshot from <b>${fmtDate(date)}</b>? The next snapshot will be compared with the one before it.`, ok: 'Remove', danger: true });
    if (!ok) return;
    state.snapshots = state.snapshots.filter((x) => x.date !== date);
    if (closeSheet) closeSheet();
    if (save()) { toast(`Removed the ${fmtDate(date)} snapshot`); render(true); }
  }
  function openSnapSheet(date) {
    const snap = state.snapshots.find((x) => x.date === date);
    if (!snap) return;
    const close = openLayer(`
      <div class="overlay sheet-wrap" data-bg>
        <div class="sheet dark" role="dialog" aria-modal="true" aria-labelledby="sn-t">
          <div class="grab" aria-hidden="true"></div>
          <div class="stack" style="gap:2px"><h2 id="sn-t" style="margin:0;font-size:20px;font-weight:900">Edit snapshot</h2><span class="small">One snapshot per day. Changing the date to a day that already has one replaces it.</span></div>
          <div class="stack"><label class="f" for="sn-date">Date</label><div class="fld"><input id="sn-date" type="date" value="${esc(snap.date)}"></div></div>
          <div class="grid2" style="gap:8px">
            <div class="stack"><label class="f" for="sn-bank">Bank balance</label>${moneyField('sn-bank', Number(snap.bank).toFixed(2))}</div>
            <div class="stack"><label class="f" for="sn-rcc">Revolving card</label>${moneyField('sn-rcc', Number(snap.revolving || 0).toFixed(2))}</div>
          </div>
          <button class="btn block" data-snsave>Save changes</button>
          <div class="seg"><button class="btn2" data-sncancel>Cancel</button><button class="btn-danger" data-sndel>Remove snapshot</button></div>
          <span class="small" style="font-size:11px">Editing the latest snapshot also updates the bank and card balances in the cash forecast.</span>
        </div>
      </div>`);
    const q = (s) => layer.querySelector(s);
    q('[data-bg]').onclick = (ev) => { if (ev.target.hasAttribute('data-bg')) close(); };
    q('[data-sncancel]').onclick = close;
    q('[data-sndel]').onclick = () => removeSnapshot(snap.date, close);
    q('[data-snsave]').onclick = async () => {
      const d = q('#sn-date').value, bank = parseMoney(q('#sn-bank').value), rcc = q('#sn-rcc').value.trim() === '' ? 0 : parseMoney(q('#sn-rcc').value);
      if (!validDate(d)) return toast('Enter a valid date');
      if (Number.isNaN(bank) || Number.isNaN(rcc)) return toast('Check the dollar amounts');
      if (d !== snap.date && state.snapshots.some((x) => x.date === d)) {
        const ok = await ask({ title: 'Replace snapshot?', message: `There’s already a snapshot on <b>${fmtDate(d)}</b>. Replace it with this one?`, ok: 'Replace', danger: true });
        if (!ok) return;
      }
      const wasLatest = snapsAsc().pop().date === snap.date;
      upsertSnapshot({ date: d, bank, revolving: rcc }, snap.date);
      const latest = snapsAsc().pop();
      if (wasLatest || latest.date === d) Object.assign(state.cash, { bank: latest.bank, bankAsOf: latest.date, revolving: latest.revolving, revolvingAsOf: latest.date });
      close();
      if (save()) { toast(`Saved the ${fmtDate(d)} snapshot`); render(true); }
    };
  }


  /* "Held back for after mm/dd" pop-out: the bills that make up the hold, and the bank balance day by day
     for the 5 weeks after the paydown. Each day's items are netted together, as in the forecast (income listed
     first). */
  function openHeldBack(f) {
    if (!fcOk(f)) return;
    const reserve = state.cash.reserve, md = (d) => fmtDate(d).slice(0, 5);
    const span = Math.max(35, daysBetween(f.end, f.lowDate) + 7), to = addDays(f.end, span);
    const startBal = round2(cashStart() + sum(cashEvents(f.start, f.end, f).map((e) => e.amount)));
    const ev = cashEvents(f.end, to, f).filter((e) => Math.abs(e.amount) > 0.004)
      .sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
    let b = startBal;
    const rows = ev.map((e) => ({ ...e, bal: (b = round2(b + e.amount)) }));
    const win = rows.filter((r) => r.date <= f.lowDate);
    const bills = -sum(win.filter((r) => r.amount < 0).map((r) => r.amount)), inc = sum(win.filter((r) => r.amount > 0).map((r) => r.amount));
    const nPay = win.filter((r) => r.amount > 0).length, nBill = win.filter((r) => r.amount < 0).length;
    const big = win.filter((r) => r.amount < 0).reduce((a, r) => (!a || r.amount < a.amount ? r : a), null);
    const lowRow = [...rows].reverse().find((r) => r.date === f.lowDate);
    // chart: balance at the end of each day
    const dayEnd = {}; rows.forEach((r) => (dayEnd[r.date] = r.bal));
    const pts = [[f.end, startBal], ...Object.entries(dayEnd).sort()];
    const minV = Math.min(...pts.map((p) => p[1]));
    const step = 1000, ymax = Math.max(step, Math.ceil(Math.max(...pts.map((p) => p[1]), reserve) * 1.08 / step) * step), ymin = Math.min(0, Math.floor(minV / step) * step);
    const W = 340, L = 40, R = W - 6, T = 12, B = 122;
    const X = (d) => L + (R - L) * daysBetween(f.end, d) / span, Y = (v) => T + (B - T) * (1 - (v - ymin) / (ymax - ymin));
    let path = `M${L},${Y(startBal).toFixed(1)}`;
    for (const [d, v] of pts.slice(1)) path += ` H${X(d).toFixed(1)} V${Y(v).toFixed(1)}`;
    path += ` H${R}`;
    let grid = '';
    const gstep = ymax - ymin > 4000 ? 2000 : step;
    for (let v = ymin; v <= ymax; v += gstep) grid += `<line x1="${L}" x2="${R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="rgba(255,255,255,.1)"/><text x="${L - 6}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#C9D0F0">${v < 0 ? '−' : ''}$${Math.abs(v) / 1000}k</text>`;
    const rY = Y(reserve);
    const low = pts.slice(1).reduce((a, p) => (p[1] < a[1] ? p : a), pts[0]);
    const lx = X(low[0]), ly = Y(low[1]), labLeft = lx > L + 110;
    const mid = addDays(f.end, Math.round(span / 2));
    const ticks = [[f.end, 'start'], [mid, 'middle'], [to, 'end']].map(([d, a]) => `<text x="${X(d).toFixed(1)}" y="${B + 15}" text-anchor="${a}" font-size="10" fill="#C9D0F0">${md(d)}</text>`).join('');
    const neverBelow0 = minV >= -0.004, neverBelowR = minV >= reserve - 0.5;
    const dotOf = (r) => (r.kind === 'inc' ? '#7EEBB0' : r.kind === 'min' ? '#8FA8FF' : '#C9D0F0');
    const li = (r) => { const hl = r === lowRow; return `<li class="hb-row${hl ? ' low' : ''}"><span class="small">${md(r.date)}</span><span class="row" style="gap:6px;min-width:0"><i class="dot" style="background:${dotOf(r)}"></i><span class="ell">${esc(r.name)}</span></span><b class="${r.amount > 0 ? 'good' : ''}">${sgn0(r.amount)}</b><span class="r">${money0(r.bal)}</span></li>`; };
    const close = openLayer(`
      <div class="overlay sheet-wrap" data-bg>
        <div class="sheet dark" role="dialog" aria-modal="true" aria-labelledby="hb-t">
          <div class="grab" aria-hidden="true"></div>
          <div class="between" style="align-items:flex-start;gap:10px">
            <div class="stack" style="gap:2px"><span class="lbl" id="hb-t">Held back for after ${md(f.end)}</span><b style="font-size:30px;font-weight:900">${money0(f.hold)}</b></div>
            <button class="icon-btn" data-hbclose aria-label="Close"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
          </div>
          <span class="small" style="line-height:1.45;margin-top:-6px">Bills due before your paychecks catch up, looking 12 months ahead. Holding this back keeps the bank at or above your ${money0(reserve)} reserve — and never below $0 — through the low point on ${md(f.lowDate)}.</span>
          <div class="hb-math">
            <div class="between"><span>Bills &amp; minimums ${win.length ? `${md(win[0].date)}–${md(f.lowDate)}` : ''}<br><span class="small" style="font-size:11px">${nBill} item${nBill === 1 ? '' : 's'}${big ? ` · largest: ${esc(big.name)} ${md(big.date)}` : ''}</span></span><b>−${money0(bills)}</b></div>
            <div class="between"><span>Income in the same window<br><span class="small" style="font-size:11px">${nPay} deposit${nPay === 1 ? '' : 's'}</span></span><b class="good">+${money0(inc)}</b></div>
            <div class="between total"><b>Short by → held back</b><b style="font-size:18px;color:#FFD88A">${money0(f.hold)}</b></div>
          </div>
          <div class="between" style="align-items:baseline"><h3 style="margin:0;font-size:15px;font-weight:900">Next ${span <= 35 ? '5 weeks' : `${Math.round(span / 7)} weeks`} · ${md(addDays(f.end, 1))}–${md(to)}</h3><span style="font-size:12px;font-weight:700" class="${neverBelow0 ? 'good' : 'bad'}">${neverBelow0 ? 'Never below $0 ✓' : `Below $0 on ${md(pts.find((p) => p[1] < 0)[0])}`}</span></div>
          <svg viewBox="0 0 ${W} 140" width="100%" style="flex:none" role="img" aria-label="${esc(`Bank balance for ${Math.round(span / 7)} weeks after the paydown: ${money0(startBal)} on ${fmtDate(f.end)}, lowest ${money0(low[1])} on ${fmtDate(low[0])}, ${money0(pts[pts.length - 1][1])} by ${fmtDate(to)}. Reserve ${money0(reserve)}.`)}">
            ${grid}
            <rect x="${L}" y="${Math.min(rY, B).toFixed(1)}" width="${R - L}" height="${Math.max(0, B - rY).toFixed(1)}" fill="rgba(255,90,90,.14)"/>
            <path d="${path} V${Y(Math.max(0, ymin)).toFixed(1)} H${L} Z" fill="rgba(143,168,255,.22)"/>
            <path d="${path}" fill="none" stroke="#fff" stroke-width="2"/>
            <line x1="${L}" x2="${R}" y1="${rY.toFixed(1)}" y2="${rY.toFixed(1)}" stroke="#FF5A5A" stroke-width="2"/>
            <text x="${lx > R - 150 && ly - rY < 30 ? L + 4 : R - 2}" y="${(rY - 5).toFixed(1)}" text-anchor="${lx > R - 150 && ly - rY < 30 ? 'start' : 'end'}" font-size="10" font-weight="700" fill="#FF9E9E" stroke="#3E4A8C" stroke-width="3" paint-order="stroke">Reserve ${money0(reserve)}</text>
            <circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="4.5" fill="#FF5A5A" stroke="#fff" stroke-width="1.5"/>
            <text x="${(labLeft ? lx - 7 : lx + 7).toFixed(1)}" y="${(ly - 8).toFixed(1)}" text-anchor="${labLeft ? 'end' : 'start'}" font-size="10" font-weight="700" fill="#fff" stroke="#3E4A8C" stroke-width="3" paint-order="stroke">Low ${md(low[0])} · ${money0(low[1])}</text>
            ${ticks}
          </svg>
          <div>
            <div class="hb-row head"><span>Date</span><span>Item</span><span>Amount</span><span class="r">Bank after</span></div>
            <div class="between hb-start"><span><span class="small" style="display:inline-block;width:48px">${md(f.end)}</span>After paying ${money0(f.available)} to cards</span><b>${money0(startBal)}</b></div>
            <ul class="hb-list">${rows.map(li).join('')}</ul>
            <div class="between hb-end"><b>On ${md(to)}, end of 5 weeks</b><b>${money0(rows.length ? rows[rows.length - 1].bal : startBal)}</b></div>
          </div>
          ${neverBelowR ? '' : `<p style="margin:0;font-size:13px;color:#FF9E9E;font-weight:700">Heads up: after the one-month look-ahead the balance drops below your reserve (lowest ${money0(minV)}). The next paydown will hold more back.</p>`}
          <div class="row small" style="gap:12px;flex-wrap:wrap;font-size:11px"><span class="row" style="gap:5px"><i class="dot" style="background:#7EEBB0"></i>Income</span><span class="row" style="gap:5px"><i class="dot" style="background:#C9D0F0"></i>Bill</span><span class="row" style="gap:5px"><i class="dot" style="background:#8FA8FF"></i>Card minimum</span><span class="row" style="gap:5px"><span style="width:12px;height:8px;border-radius:2px;background:rgba(255,90,90,.35)"></span>Low point</span></div>
        </div>
      </div>`);
    const q = (sel) => layer.querySelector(sel);
    q('[data-bg]').onclick = (e) => { if (e.target.hasAttribute('data-bg')) close(); };
    q('[data-hbclose]').onclick = close;
    q('[data-hbclose]').focus();
  }

  function viewStrategy() {
    const t = todayStr();
    const c = state.cash;
    const open = sortByApr(state.debts.filter((d) => isOpen(d, t)));
    const s = state.strategy;
    const f = cashForecast();
    const mval = (v) => (v == null ? '' : Number(v).toFixed(2));
    const wf = (label, sub, amt, cls = '', strong = false) => `<div class="between" style="align-items:baseline;padding:8px 0;border-top:${strong ? '2px solid var(--ink)' : '1px solid #E3E6F5'};font-size:14px"><span>${strong ? `<b>${label}</b>` : label}${sub ? `<br><span class="small">${sub}</span>` : ''}</span><b style="white-space:nowrap;${strong ? 'font-size:18px;' : ''}${cls}">${amt}</b></div>`;
    const wfl = (sec, label, sub, amt, cls = '') => `<a class="wf-link" href="#strategy/inputs?${sec}" aria-label="${esc(label)}: ${esc(amt)}. See what feeds it"><span style="flex:1"><u>${label}</u><br><span class="small">${sub}</span></span><b style="white-space:nowrap;${cls}">${amt}</b>${CHEV.replace('#C9D0F0', '#4A5275')}</a>`;
    const neg = (n) => `−${money0(n)}`;
    let result = '';
    if (f.need) result = `<section class="card" id="avail"><h2>Available for paydown</h2><p class="small" style="margin:0">Enter the ${f.need.join(', ')} above to see how much you can pay down.</p></section>`;
    else if (f.error) result = `<section class="card" id="avail"><h2>Available for paydown</h2><p class="small" style="margin:0">${f.error}</p></section>`;
    else {
      const names = (evs) => evs.map((e) => `${esc(e.name)} ${fmtDate(e.date).slice(0, 5)}`).join(', ');
      const preNames = f.preMins.map((e) => `${esc(e.debt.name)} ${fmtDate(e.date).slice(0, 5)}`).join(', ');
      const lastN = state.debts.filter((d) => d.lastInLine && isOpen(d)).map((d) => d.name);
      const order = (s === 'snowball' ? 'Snowball: smallest balance first' : 'Avalanche: highest APR first') + (lastN.length ? ` · last in line: ${lastN.map(esc).join(', ')}` : '');
      const onceSum = sum(f.once.map((e) => e.amount));
      result = `
      <section class="card light" style="gap:4px" id="avail">
        <span class="lbl">Available for paydown on ${fmtDate(f.end)}</span>
        <span class="big" style="margin:2px 0 0">${money0(f.available)}</span>
        <span class="small" style="margin-bottom:6px">Tap a forecast line to see what feeds it.</span>
        ${wf('Current bank balance', `as of ${fmtDate(f.start)}`, money0(c.bank))}
        ${wf('Revolving credit card', validDate(c.revolvingAsOf) ? `as of ${fmtDate(c.revolvingAsOf)}` : '', neg(c.revolving || 0))}
        ${wf('Bank reserve', '', neg(c.reserve))}
        ${wfl('income', 'Recurring income', names(f.recInc) || 'none in this window', '+' + money0(sum(f.recInc.map((e) => e.amount))), 'color:#2F7A50')}
        ${wfl('expenses', 'Recurring expenses', names(f.recExp) || 'none in this window', neg(-sum(f.recExp.map((e) => e.amount))))}
        ${wfl('onetime', 'One-time postings', names(f.once) || 'none scheduled in this window', sgn0(onceSum), onceSum > 0 ? 'color:#2F7A50' : '')}
        ${wf(`Minimums due by ${fmtDate(f.end).slice(0, 5)}`, preNames || 'none due', neg(f.minsSum))}
        ${f.hold > 0.5 ? `<button type="button" class="wf-link held" data-heldback aria-label="Held back for after ${fmtDate(f.end).slice(0, 5)}: ${neg(f.hold)}. See the bills and the next 5 weeks"><span style="flex:1;text-align:left"><u>Held back for after ${fmtDate(f.end).slice(0, 5)}</u><br><span class="small">keeps the bank at or above the reserve through the low point (${fmtDate(f.lowDate).slice(0, 5)}) · tap for the bills</span></span><b style="white-space:nowrap">${neg(f.hold)}</b>${CHEV.replace('#C9D0F0', '#4A5275')}</button>` : ''}
        ${wf('Available to pay down', '', money0(f.available), '', true)}
        ${f.lowPre.v < 0 ? `<p style="margin:8px 0 0;font-size:13px;color:#A8322B;font-weight:700">Heads up: before the paydown date the balance is projected to dip ${money0(-f.lowPre.v)} below your reserve on ${fmtDate(f.lowPre.date)}.</p>` : ''}
      </section>
      <section class="card">
        <div class="stack"><h2>Suggested paydown · ${fmtDate(f.end)}</h2><span class="small">${order}</span></div>
        ${f.alloc.length ? f.alloc.map((a, i) => `
          <div class="stack" style="gap:6px;padding:10px 12px;border-radius:12px;background:var(--panel-2)">
            <div class="between" style="font-size:15px"><span><b>${i + 1}. ${esc(a.d.name)}</b> · ${a.promo ? '0% promo' : `${a.d.apr}%`}</span><b>${money0(a.amount)}</b></div>
            ${a.promo ? `<span class="tag promo" style="align-self:flex-start;font-size:10px;padding:2px 6px">PROMO DEADLINE · ENDS ${fmtShort(a.promo.p.end)}</span><span class="small" style="margin-top:-2px">Keeps ${a.promo.p.label ? esc(a.promo.p.label) : 'the promo'}${a.regular > 0.004 ? ` + the ${money0(a.regular)} regular balance` : ''} ${promoBy(a.promo.p) > f.end ? `on pace to be paid off by ${fmtDate(promoBy(a.promo.p)).slice(0, 5)} (60 days early)` : `paid off before it ends ${fmtDate(a.promo.p.end).slice(0, 5)} (past the 60-day mark)`}</span>` : ''}
            <div class="between"><span class="small ${a.payoff ? 'good' : ''}">${a.payoff ? 'Pays it off in full ✓ closes the debt' : `${money0(a.leftAfter)} left after this payment`}</span><button class="btn2" style="min-height:36px;padding:0 12px;font-size:13px" data-recpay="${a.d.id}" data-amt="${a.amount}">Record</button></div>
          </div>`).join('') + `<div class="between" style="font-size:14px;padding-top:4px"><span>Total paydown</span><b>${money0(f.available)}</b></div>
          <span class="small">Lowest projected bank balance afterward: ${money0(c.reserve + Math.max(0, f.lowPost + f.hold))} on ${fmtDate(f.lowDate)}. “Record” opens Payments with the amount filled in.</span>`
          : '<p class="small" style="margin:0">There’s nothing extra available on that date. Try a later paydown date or a smaller reserve.</p>'}
      </section>`;
    }
    return `
      <header class="page"><div class="stack"><h1>Forecast</h1><span class="sub">Cash forecast and your next paydown</span></div></header>
      ${subnav('strategy', FC_TABS)}
      ${paneOpen('strategy', FC_TABS, 'cashfc')}
      <section class="card" id="cashfc">
        <div class="stack"><h2>Cash forecast</h2><span class="small">Finds how much you can put toward debt on your next paydown date without dropping below your reserve.</span></div>
        <div class="stack"><label class="f" for="cf-pd">Estimated paydown date</label><div class="fld"><input id="cf-pd" type="date" value="${esc(c.paydownDate)}"></div></div>
        <div class="grid2" style="gap:8px">
          <div class="stack"><label class="f" for="cf-bank">Current bank balance</label>${moneyField('cf-bank', mval(c.bank))}</div>
          <div class="stack"><label class="f" for="cf-bankd">As of</label><div class="fld"><input id="cf-bankd" type="date" value="${esc(c.bankAsOf || t)}"></div></div>
          <div class="stack"><label class="f" for="cf-rcc">Revolving credit card balance</label>${moneyField('cf-rcc', mval(c.revolving))}</div>
          <div class="stack"><label class="f" for="cf-rccd">As of</label><div class="fld"><input id="cf-rccd" type="date" value="${esc(c.revolvingAsOf || t)}"></div></div>
        </div>
        <div class="stack"><label class="f" for="cf-rsv">Bank reserve amount (never go below)</label>${moneyField('cf-rsv', mval(c.reserve))}</div>
        <span class="small">The revolving card is treated as already spent from the bank, since you pay it off right away.</span>
        <button class="btn block" data-savecash>Update forecast</button>
        <span class="small" style="margin-top:-2px">Also saves a balance snapshot for the bank “as of” date (replaces one already saved that day).</span>
      </section>
      ${snapshotsBody()}
      </div>
      ${paneOpen('strategy', FC_TABS, 'avail')}
      ${result}
      </div>
      ${paneOpen('strategy', FC_TABS, 'upcoming')}
      ${calendarCard(f)}
      ${cashFlowCard(f)}

      <section class="card">
        <h2>Payoff strategy</h2>
        <div class="seg" role="group" aria-label="Payoff strategy">
          <button class="${s === 'avalanche' ? 'btn' : 'btn2'}" aria-pressed="${s === 'avalanche'}" data-strat="avalanche">Avalanche</button>
          <button class="${s === 'snowball' ? 'btn' : 'btn2'}" aria-pressed="${s === 'snowball'}" data-strat="snowball">Snowball</button>
        </div>
        <span class="small">Used for the suggested paydown and the payoff forecast. Avalanche pays the highest APR first and costs the least interest. Snowball pays the smallest balance first for quicker wins.</span>
      </section>
      </div>
      <a class="link-btn" href="#strategy/how"><span class="row" style="gap:10px"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01"/></svg>How the cash forecast works</span>${CHEV}</a>`;
  }
  function bindStrategy() {
    const q = (sel) => app.querySelector(sel);
    bindSnapshots();
    q('[data-savecash]').onclick = () => {
      const opt = (sel) => { const v = q(sel).value.trim(); return v === '' ? null : parseMoney(v); };
      const bank = opt('#cf-bank'), rcc = opt('#cf-rcc'), rsv = opt('#cf-rsv');
      if (Number.isNaN(bank) || Number.isNaN(rcc) || Number.isNaN(rsv)) return toast('Check the dollar amounts');
      state.cash = { paydownDate: q('#cf-pd').value, bank, bankAsOf: q('#cf-bankd').value, revolving: rcc, revolvingAsOf: q('#cf-rccd').value, reserve: rsv };
      if (bank != null && validDate(state.cash.bankAsOf)) upsertSnapshot({ date: state.cash.bankAsOf, bank, revolving: rcc || 0 });
      calSel = null; calEnd = null; calPick = false;
      if (save()) { toast('Forecast updated'); render(true); }
    };
    app.querySelectorAll('[data-recpay]').forEach((b) => b.onclick = () => {
      payPreset = { debtId: b.dataset.recpay, amount: Number(b.dataset.amt) };
      payDate = state.cash.paydownDate || todayStr();
      location.hash = '#payments';
    });
    app.querySelectorAll('[data-strat]').forEach((b) => b.onclick = () => { state.strategy = b.dataset.strat; if (save()) render(true); });
    const hb = q('[data-heldback]');
    if (hb) hb.onclick = () => openHeldBack(cashForecast());
    app.querySelectorAll('[data-calnav]').forEach((b) => b.onclick = () => { calMonth = shiftMonth(calMonth, Number(b.dataset.calnav)); render(true); });
    app.querySelectorAll('[data-calday]').forEach((b) => b.onclick = () => {
      const d = b.dataset.calday;
      if (!calPick) { calSel = d; calEnd = d; calPick = true; }
      else { if (d < calSel) { calEnd = calSel; calSel = d; } else calEnd = d; calPick = false; }
      render(true); app.querySelector(`[data-calday="${d}"]`)?.focus();
    });
    app.querySelectorAll('[data-weeks]').forEach((b) => b.onclick = () => { cfWeeks = Number(b.dataset.weeks); render(true); });
  }

  /* Strategy sub-pages */
  const backLink = '<a class="back" href="#strategy"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>Forecast</a>';
  function viewForecastInputs(sec) {
    const f = cashForecast();
    const ok = fcOk(f);
    const from = ok ? f.start : (validDate(state.cash.bankAsOf) ? state.cash.bankAsOf : todayStr());
    const end = ok ? f.end : addMonths(from, 1);
    const to = ok ? f.horizon : end;
    const md = (d) => fmtDate(d).slice(0, 5);
    const whenTxt = (dates) => { const pre = dates.filter((d) => d <= end), post = dates.filter((d) => d > end); return [pre.map(md).join(', '), post.length ? `after: ${post.map(md).join(', ')}` : ''].filter(Boolean).join(' · ') || 'none in this window'; };
    const amt = (n, type) => `${type === 'income' ? '+' : '−'}${money(n)}`;
    const row = (name, sub, a, when, good) => `<li><span>${esc(name)}<br><span class="small" style="font-size:11px">${esc(sub)}</span></span><span class="stack r" style="gap:1px;align-items:flex-end"><b style="white-space:nowrap" class="${good ? 'good' : ''}">${a}</b><span class="small" style="font-size:11px">${esc(when)}</span></span></li>`;
    const recOf = (type) => state.categories.filter((c) => c.forecast && isRec(c) && c.type === type);
    const recRows = (type) => recOf(type).map((c) => row(c.name, scheduleText(c), amt(c.amount, type), whenTxt(occurrences(c, from, to)), type === 'income')).join('');
    const recTot = (type) => sum(recOf(type).map((c) => c.amount * occurrences(c, from, end).length));
    const onceEv = forecastEvents(from, to).filter((e) => e.kind === 'once');
    const onceRows = onceEv.map((e) => row(e.name, e.date > todayStr() ? 'Scheduled' : 'Posted', `${e.amount > 0 ? '+' : '−'}${money(Math.abs(e.amount))}`, md(e.date), e.amount > 0)).join('')
      + state.categories.filter((c) => c.forecast && !isRec(c) && !onceEv.some((e) => state.entries.some((x) => x.categoryId === c.id && x.date === e.date && entryLabel(x) === e.name)))
        .map((c) => row(c.name, 'nothing scheduled', '—', '', false)).join('');
    const onceTot = sum(onceEv.filter((e) => e.date <= end).map((e) => e.amount));
    const S = [
      ['income', 'Recurring income', recRows('income'), ok || recTot('income') ? `+${money0(recTot('income'))} by ${md(end)}` : ''],
      ['expenses', 'Recurring expenses', recRows('expense'), `−${money0(recTot('expense'))} by ${md(end)}`],
      ['onetime', 'One-time postings', onceRows, `${sgn0(onceTot)} by ${md(end)}`],
    ];
    return `
      ${backLink}
      <header class="page" style="margin-top:-6px"><div class="stack"><h1>Forecast inputs</h1><span class="sub">What the cash forecast uses through the paydown date (${md(end)}) and the month after it (to ${md(to)})</span></div></header>
      <div class="chips" role="group" aria-label="Jump to">${S.map(([k, title]) => `<button class="chip" aria-pressed="${k === sec}" data-jump="${k}">${title.replace(' (Forecast off)', '').replace('One-time postings', 'One-time')}</button>`).join('')}</div>
      ${S.map(([k, title, rows, tot]) => `
      <section class="card fi-sec${k === sec ? ' hl' : ''}${k === 'off' ? ' dim' : ''}" id="fi-${k}" style="gap:4px">
        <div class="between" style="align-items:baseline;margin-bottom:4px"><h2>${title}</h2>${tot ? `<b style="font-size:15px">${tot}</b>` : ''}</div>
        <ul class="list">${rows || '<li class="small">None</li>'}</ul>
      </section>`).join('')}
      <a class="btn block" href="#inputs" style="display:flex;align-items:center;justify-content:center;text-decoration:none">Change these in Inputs</a>`;
  }
  function bindForecastInputs(sec) {
    app.querySelectorAll('[data-jump]').forEach((b) => b.onclick = () => {
      app.querySelectorAll('[data-jump]').forEach((x) => x.setAttribute('aria-pressed', x === b));
      app.querySelectorAll('.fi-sec').forEach((s) => s.classList.toggle('hl', s.id === 'fi-' + b.dataset.jump));
      app.querySelector('#fi-' + b.dataset.jump).scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    if (sec) requestAnimationFrame(() => app.querySelector('#fi-' + sec)?.scrollIntoView({ block: 'start' }));
  }
  function viewHow() {
    const f = cashForecast();
    const c = state.cash;
    const head = `${backLink}<header class="page" style="margin-top:-6px"><div class="stack"><h1>How the cash forecast works</h1><span class="sub">${fcOk(f) ? `For the paydown on ${fmtDate(f.end)}` : 'Fill in the cash forecast on Forecast to see your numbers'}</span></div></header>`;
    const n = (v) => money0(v);
    const steps = fcOk(f) ? [
      ['Start with cash above your reserve', `Bank ${n(c.bank)} − revolving card ${n(c.revolving || 0)} − reserve ${n(c.reserve)} = <b>${n(f.base)}</b>`],
      ['Add what’s coming in and going out', 'All your Inputs, each on its own date: recurring items on their schedule, one-time postings on their posting date.'],
      ['Take out minimums due by the paydown date', `From each debt’s Min. pmt and due day in Settings: ${n(f.minsSum)} by ${fmtDate(f.end).slice(0, 5)}.`],
      ['Hold back for the next 12 months', f.hold > 0.5 ? `The paydown can’t push the balance below the reserve later. Looking 12 months ahead, the lowest point after ${fmtDate(f.end).slice(0, 5)} is ${fmtDate(f.lowDate).slice(0, 5)}, so ${n(f.hold)} is held back.` : 'The paydown can’t push the balance below the reserve later. Nothing needs holding back this time.'],
      ['What’s left is available', `<b>${n(f.available)}</b>, split by your payoff strategy (${state.strategy === 'snowball' ? 'Snowball' : 'Avalanche'}).`],
    ] : [
      ['Start with cash above your reserve', 'Bank balance − revolving card − reserve.'],
      ['Add what’s coming in and going out', 'All your Inputs, each on its own date.'],
      ['Take out minimums due by the paydown date', 'From each debt’s Min. pmt and due day in Settings.'],
      ['Hold back for the next 12 months', 'So the paydown can’t push the balance below the reserve at any point in the next 12 months.'],
      ['What’s left is available', 'Split by your payoff strategy.'],
    ];
    return `${head}
      <section class="card" style="gap:2px">
        <h2 style="margin-bottom:4px">The steps</h2>
        <ol class="steps">${steps.map(([t, d], i) => `<li><span class="num">${i + 1}</span><span class="stack" style="gap:3px"><b style="font-size:14px">${t}</b><span class="small" style="font-size:13px">${d}</span></span></li>`).join('')}</ol>
      </section>
      ${fcOk(f) ? `<section class="card" style="gap:4px">
        <div class="stack" style="margin-bottom:4px"><h2>Day by day</h2><span class="small">Every dated item from the bank balance date to a month after the paydown (or through the low point, if later).</span></div>
        <ul class="list">${f.timeline.map((e) => `<li style="font-size:13px"><span style="display:flex;gap:10px"><span class="small" style="width:40px;flex:none">${fmtDate(e.date).slice(0, 5)}</span><span>${esc(e.name)}${e.low ? ' · low point' : ''}<br><span class="small">${esc(e.kind === 'pay' ? 'suggested on Forecast' : e.sub)}${e.low ? ` · bank at reserve ${money0(c.reserve)}` : ''}</span></span></span><b style="white-space:nowrap" class="${e.kind === 'pay' ? 'warn' : e.amount > 0 ? 'good' : ''}">${e.kind === 'min' && e.amount === 0 ? '$0' : sgn0(e.amount)}</b></li>`).join('')}</ul>
      </section>` : ''}
      <section class="card" style="gap:6px">
        <h2>Good to know</h2>
        <span class="small" style="font-size:13px">Everyday spending you haven’t scheduled isn’t included, so the reserve is your cushion for it. To include it, schedule it on <a href="#inputs">Inputs</a> or add a recurring estimate (e.g. Groceries $150 weekly).</span>
      </section>`;
  }

  /* ---------- backup ---------- */
  function exportData() {
    state.lastExport = new Date().toISOString();
    save();
    const blob = new Blob([JSON.stringify({ app: 'debt-paydown', exportedAt: state.lastExport, data: state }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `debt-paydown-backup-${todayStr()}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('Backup exported');
    render(true);
  }
  function importFile(f) {
    if (!f) return;
    const reader = new FileReader();
    reader.onload = async () => {
      let parsed;
      try { parsed = JSON.parse(reader.result); } catch { return toast('That file isn’t a valid backup'); }
      const data = parsed?.data ?? parsed;
      if (!isValidState(data)) return toast('That file isn’t a valid backup');
      const when = parsed.exportedAt ? ` from ${fmtDate(ymd(new Date(parsed.exportedAt)))}` : '';
      const ok = await ask({ title: 'Import backup?', message: `Replace all data on this device with the backup${when}? It has ${data.debts.length} debt(s) and ${data.entries.length} entries.`, ok: 'Replace data', danger: true });
      if (!ok) return;
      state = { ...defaultState(), ...data, snapshots: data.snapshots }; addForm = blankForm(); migrate(); runAutopay();
      if (save()) { toast('Backup imported'); render(); }
    };
    reader.readAsText(f);
  }

  /* ---------- sync (private GitHub repository) ---------- */
  // Per-device settings, never exported or synced: { repo, token, pass, device, sha, version, lastSynced, base, status, tokenExp }
  const SYNC_KEY = 'debtPaydown.sync';
  const SYNC_FILE = 'data.json';
  const SYNC_PAGE = 25;
  let sync = (() => { try { return JSON.parse(localStorage.getItem(SYNC_KEY)) || null; } catch { return null; } })();
  let syncBusy = false, syncAgain = false, syncTimer = null, syncApplying = false;
  const syncOn = () => !demo && !!(sync && sync.repo && sync.token && sync.sha !== undefined);
  function saveSync() { try { sync ? localStorage.setItem(SYNC_KEY, JSON.stringify(sync)) : localStorage.removeItem(SYNC_KEY); } catch { /* full */ } }
  // What is synced: everything except device-only fields.
  const syncData = (s = state) => { const { lastExport, ...rest } = s; return rest; };
  const syncDirty = () => syncOn() && JSON.stringify(syncData()) !== sync.base;

  // base64 <-> bytes / UTF-8 text
  function b64(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); }
  const unb64 = (str) => Uint8Array.from(atob(str.replace(/\s/g, '')), (c) => c.charCodeAt(0));
  const b64text = (t) => b64(new TextEncoder().encode(t));
  const unb64text = (s) => new TextDecoder().decode(unb64(s));

  // Passphrase encryption: PBKDF2 (SHA-256) -> AES-GCM 256
  async function cryptKey(pass, salt) {
    const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' }, raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function encrypt(pass, text) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await cryptKey(pass, salt), new TextEncoder().encode(text));
    return { s: b64(salt), i: b64(iv), c: b64(new Uint8Array(ct)) };
  }
  async function decrypt(pass, box) {
    try {
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.i) }, await cryptKey(pass, unb64(box.s)), unb64(box.c));
      return new TextDecoder().decode(pt);
    } catch { throw syncErr('pass', 'Wrong passphrase — it doesn’t match the one used to save this data.'); }
  }
  const syncErr = (code, message) => Object.assign(new Error(message), { code });

  // GitHub REST
  async function gh(path, opts = {}, cfg = sync) {
    let res;
    try {
      res = await fetch(`https://api.github.com/repos/${cfg.repo}${path}`, {
        cache: 'no-store', ...opts,
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${cfg.token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
      });
    } catch { throw syncErr('offline', 'Can’t reach GitHub — you may be offline. Your changes are saved on this device.'); }
    const exp = res.headers.get('github-authentication-token-expiration');
    if (exp && cfg === sync) sync.tokenExp = exp;
    if (res.ok) return res.status === 204 ? null : res.json();
    if (res.status === 401) throw syncErr('token', 'The access token is invalid or has expired.');
    if (res.status === 404) throw syncErr('404', 'Not found');
    if (res.status === 409 || res.status === 422) throw syncErr('stale', 'The synced copy changed while saving.');
    if (res.status === 403) {
      const limited = res.headers.get('x-ratelimit-remaining') === '0';
      throw syncErr(limited ? 'rate' : 'perm', limited ? 'GitHub’s hourly limit was reached. Sync will try again later.' : 'The token can’t save to this repository. Give it Contents: Read and write.');
    }
    throw syncErr('http', `GitHub answered ${res.status}.`);
  }
  const repoMiss = (repo) => syncErr('repo', `This token can’t open ${repo}. Check the repository name, and that the token was made for this repository.`);

  // Read data.json (at a commit, optionally). Returns null when it doesn't exist yet.
  async function readRemote(cfg = sync, ref) {
    let f;
    try { f = await gh(`/contents/${SYNC_FILE}${ref ? `?ref=${ref}` : ''}`, {}, cfg); } catch (e) { if (e.code === '404') return null; throw e; }
    const file = JSON.parse(unb64text(f.content));
    let body = file;
    if (file.enc) {
      if (!cfg.pass) throw syncErr('pass', 'This data is encrypted. Enter the passphrase used on the other device.');
      body = JSON.parse(await decrypt(cfg.pass, file.enc));
    }
    if (!body || !isValidState(body.data)) throw syncErr('bad', 'The synced file isn’t valid debt tracker data.');
    return { sha: f.sha, meta: body.meta || {}, data: body.data };
  }
  async function writeRemote(meta, data, prevSha) {
    const body = { meta, data };
    const file = sync.pass ? { app: 'debt-paydown', format: 1, enc: await encrypt(sync.pass, JSON.stringify(body)) } : { app: 'debt-paydown', format: 1, ...body };
    const m = sync.pass ? 'enc:' + JSON.stringify(await encrypt(sync.pass, JSON.stringify(meta))) : b64text(JSON.stringify(meta));
    const res = await gh(`/contents/${SYNC_FILE}`, { method: 'PUT', body: JSON.stringify({
      message: `Debt tracker · version ${meta.v}\n\nmeta:${m}`, content: b64text(JSON.stringify(file, null, 1)), ...(prevSha ? { sha: prevSha } : {}),
    }) });
    return res.content.sha;
  }
  async function readMeta(message) {
    const i = message.indexOf('meta:');
    if (i < 0) return null;
    const s = message.slice(i + 5).trim();
    try {
      if (s.startsWith('enc:')) return sync.pass ? JSON.parse(await decrypt(sync.pass, JSON.parse(s.slice(4)))) : null;
      return JSON.parse(unb64text(s));
    } catch { return null; }
  }

  // A short "what changed" line for the version history.
  function whatChanged(prev, cur) {
    if (!prev) return 'First upload';
    const out = [];
    const ids = (xs) => new Map((xs || []).map((x) => [x.id, x]));
    const pe = ids(prev.entries), ce = ids(cur.entries);
    const added = cur.entries.filter((e) => !pe.has(e.id)), gone = prev.entries.filter((e) => !ce.has(e.id));
    const edited = cur.entries.filter((e) => pe.has(e.id) && JSON.stringify(pe.get(e.id)) !== JSON.stringify(e));
    if (added.length === 1) { const e = added[0]; out.push(`${e.type === 'payment' ? `Payment: ${debtName(e.debtId)}` : entryLabel(e)} ${money0(e.amount)}`); }
    else if (added.length) out.push(`${added.length} entries added`);
    if (gone.length) out.push(gone.length === 1 ? `Entry deleted: ${entryLabel(gone[0])}` : `${gone.length} entries deleted`);
    if (edited.length) out.push(edited.length === 1 ? `Entry edited: ${entryLabel(edited[0])}` : `${edited.length} entries edited`);
    const pd = ids(prev.debts), cd = ids(cur.debts);
    cur.debts.filter((d) => !pd.has(d.id)).forEach((d) => out.push(`Debt added: ${d.name}`));
    prev.debts.filter((d) => !cd.has(d.id)).forEach((d) => out.push(`Debt removed: ${d.name}`));
    cur.debts.filter((d) => pd.has(d.id) && JSON.stringify(pd.get(d.id)) !== JSON.stringify(d)).forEach((d) => out.push(`Debt updated: ${d.name}`));
    const ps = new Map((prev.snapshots || []).map((x) => [x.date, JSON.stringify(x)]));
    const snaps = (cur.snapshots || []).filter((x) => ps.get(x.date) !== JSON.stringify(x));
    if (snaps.length) out.push(`Snapshot ${fmtDate(snaps[snaps.length - 1].date).slice(0, 5)} saved`);
    else if ((cur.snapshots || []).length < (prev.snapshots || []).length) out.push('Snapshot removed');
    if (JSON.stringify(prev.categories) !== JSON.stringify(cur.categories)) out.push('Inputs changed');
    if (JSON.stringify(prev.cash) !== JSON.stringify(cur.cash) && !snaps.length) out.push('Forecast inputs changed');
    if (JSON.stringify(prev.groups) !== JSON.stringify(cur.groups)) out.push('Categories changed');
    if (!out.length) out.push('Settings changed');
    return out.length > 2 ? `${out.slice(0, 2).join(' · ')} · +${out.length - 2} more` : out.join(' · ');
  }
  const payCount = (s) => s.entries.filter((e) => e.type === 'payment').length;
  function metaFor(v, what, extra = {}) {
    return { v, at: new Date().toISOString(), device: sync.device, what, debt: round2(totalBalanceAt(todayStr())), payments: payCount(state), ...extra };
  }

  // Replace this device's data with synced data, without pushing it back.
  function applyRemote(r) {
    const keepExport = state.lastExport;
    syncApplying = true;
    state = { ...defaultState(), ...r.data, snapshots: r.data.snapshots, lastExport: keepExport };
    addForm = blankForm(); migrate(); runAutopay(); save();
    syncApplying = false;
    sync.sha = r.sha; sync.version = r.meta.v || 0; sync.base = JSON.stringify(syncData(r.data));
  }
  async function push(r, what, extra) {
    const v = (r ? r.meta.v || sync.version || 0 : 0) + 1;
    const prev = sync.base ? JSON.parse(sync.base) : r ? r.data : null; // what this device changed since its last sync
    const data = syncData();
    sync.sha = await writeRemote(metaFor(v, what ?? whatChanged(prev, data), extra), data, r ? r.sha : undefined);
    sync.version = v; sync.base = JSON.stringify(data);
    return v;
  }
  function syncDone(status = 'ok') {
    sync.status = status; sync.error = '';
    if (status === 'ok') sync.lastSynced = new Date().toISOString();
    saveSync();
  }
  function syncFail(e) {
    if (!sync) return;
    sync.status = e.code === 'offline' ? 'offline' : 'paused';
    sync.error = e.code === '404' ? repoMiss(sync.repo).message : e.message;
    saveSync();
  }

  // Pull, then push if this device has changes. Asks when both sides changed.
  async function syncNow(manual) {
    if (!syncOn()) return;
    if (syncBusy) { syncAgain = true; return; }
    syncBusy = true; clearTimeout(syncTimer);
    try {
      const r = await readRemote();
      const dirty = syncDirty();
      if (!r) { await push(null, 'First upload'); syncDone(); if (manual) toast('Synced'); }
      else if (r.sha === sync.sha) {
        if (dirty) await push(r);
        syncDone(); if (manual) toast(dirty ? 'Synced · changes saved' : 'Synced · up to date');
      } else if (!dirty) {
        applyRemote(r); syncDone(); toast(`Synced · ${r.meta.device || 'other device'} changes loaded`); render(true);
      } else {
        const pick = await choose({ title: 'Changes on two devices', message: `<p>Both devices changed the data since they last synced:</p><ul><li><span>This device · ${esc(sync.device)}</span><b>${esc(clock(sync.changedAt))}</b></li><li><span>Synced copy · ${esc(r.meta.device || 'other device')}</span><b>${esc(clock(r.meta.at))}</b></li></ul><p>Pick the one to keep everywhere. The other version stays in the version history, so nothing is lost for good.</p>`, a: 'Keep this device’s', b: 'Load the other device’s' });
        if (!pick) { sync.status = 'ok'; saveSync(); return; }
        if (pick === 'a') { await push(r); toast('Synced · this device’s data kept'); }
        else { applyRemote(r); toast(`Loaded the data from ${r.meta.device || 'the other device'}`); }
        syncDone(); render(true);
      }
    } catch (e) {
      if (e.code === 'stale') syncAgain = true;
      else { syncFail(e); if (manual) toast(e.code === '404' ? 'Sync paused — can’t open the repository' : `Sync paused — ${e.message}`); }
    } finally {
      syncBusy = false;
      if (lastView === 'settings') refreshSyncCard();
      if (syncAgain) { syncAgain = false; syncSoon(1500); }
    }
  }
  function syncSoon(ms = 4000) { if (!syncOn()) return; clearTimeout(syncTimer); syncTimer = setTimeout(() => syncNow(false), ms); }
  onSaved = () => { if (syncApplying || !syncOn()) return; if (syncDirty()) { sync.changedAt = new Date().toISOString(); saveSync(); syncSoon(); } };

  // Two-choice dialog; tapping outside or Escape decides later (null).
  function choose({ title, message, a, b }) {
    return new Promise((resolve) => {
      const close = openLayer(`
        <div class="overlay" data-bg>
          <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="ch-t">
            <h2 id="ch-t">${esc(title)}</h2>
            <div class="msg">${message}</div>
            <div class="stack" style="gap:10px"><button class="d-ok big" data-a>${esc(a)}</button><button class="d-cancel big" data-b>${esc(b)}</button></div>
          </div>
        </div>`, () => resolve(null), layer2);
      const done = (v) => { close(); resolve(v); };
      layer2.querySelector('[data-a]').onclick = () => done('a');
      layer2.querySelector('[data-b]').onclick = () => done('b');
      layer2.querySelector('[data-bg]').onclick = (e) => { if (e.target.hasAttribute('data-bg')) done(null); };
      layer2.querySelector('[data-a]').focus();
    });
  }
  function refreshSyncCard() { const el = app.querySelector('#sync'); if (el) { el.outerHTML = syncCard(); bindSyncCard(); } }
  const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');
  function whenText(iso) {
    if (!iso) return 'never';
    const d = new Date(iso), t = todayStr(), day = ymd(d);
    if (Date.now() - d.getTime() < 60000) return 'just now';
    return day === t ? `Today ${clock(iso)}` : day === addDaysU(t, -1) ? `Yesterday ${clock(iso)}` : `${fmtDate(day)} ${clock(iso)}`;
  }
  function expText(s) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? `${m[2]}/${m[3]}/${m[1]}` : ''; }

  /* Settings → Sync card */
  const EYE = '<button type="button" class="fld-btn" data-reveal aria-label="Show">Show</button>';
  let syncForm = null;
  function syncCard() {
    if (demo) return `<section class="card" id="sync"><div class="between"><h2>Sync</h2><span class="tag goldbg">Paused</span></div><span class="small">Sync is paused while sample data is loaded, so your other devices keep your real data. It turns back on when you restore your data.</span><button class="btn block" data-mine>Restore my data</button></section>`;
    if (!syncOn()) {
      const f = syncForm || (syncForm = { repo: sync?.repo || '', token: '', pass: '', device: sync?.device || '' });
      return `<section class="card" id="sync">
        <div class="between"><h2>Sync</h2><span class="tag">Not connected</span></div>
        <span class="small">Keep the same data on all your devices, using a private repository on GitHub.</span>
        <a class="how-link" href="#settings/sync-help"><span class="row" style="gap:8px"><span class="qmark" aria-hidden="true">?</span>How to set it up</span><span class="small">4 steps · 10 min ›</span></a>
        <div class="stack"><label for="sy-repo" class="small">Data repository</label><div class="fld"><input id="sy-repo" value="${esc(f.repo)}" placeholder="owner/debt-data-name" autocomplete="off" autocapitalize="off" spellcheck="false"></div><span class="small">owner / repository name</span></div>
        <div class="stack"><label for="sy-token" class="small">Access token</label><div class="fld"><input id="sy-token" type="password" value="${esc(f.token)}" placeholder="github_pat_…" autocomplete="off" autocapitalize="off" spellcheck="false" class="mono">${EYE}</div><span class="small">Stored only on this device.</span></div>
        <div class="stack"><label for="sy-pass" class="small">Passphrase (optional)</label><div class="fld"><input id="sy-pass" type="password" value="${esc(f.pass)}" placeholder="Leave blank for none" autocomplete="new-password">${EYE}</div><span class="small">Encrypts the data before it leaves this device. Use the same one on every device of this person; it can’t be recovered if lost.</span></div>
        <div class="stack"><label for="sy-dev" class="small">This device</label><div class="fld"><input id="sy-dev" value="${esc(f.device)}" placeholder="e.g. Will’s phone" maxlength="30" autocomplete="off"></div><span class="small">Shown on other devices when they see your changes.</span></div>
        <button class="btn block" data-syconnect>Connect</button>
      </section>`;
    }
    const paused = sync.status === 'paused', off = sync.status === 'offline';
    const row = (a, b) => `<div class="between kv"><span class="small" style="font-size:14px">${a}</span><b>${b}</b></div>`;
    return `<section class="card" id="sync">
      <div class="between"><h2>Sync</h2>${paused ? '<span class="tag warnbg">Paused</span>' : off ? '<span class="tag">Offline</span>' : '<span class="tag onbg">✓ On</span>'}</div>
      ${paused || off ? `<div class="sync-warn" role="alert">${esc(sync.error || '')}</div>` : ''}
      ${paused && /token/i.test(sync.error || '') ? `<div class="stack"><label for="sy-newtok" class="small">New access token</label><div class="row"><div class="fld" style="flex:1"><input id="sy-newtok" type="password" placeholder="github_pat_…" autocomplete="off" class="mono">${EYE}</div><button class="btn" data-sytok>Save</button></div></div>` : ''}
      <div class="stack" style="gap:0">
        ${row('Last synced', esc(whenText(sync.lastSynced)))}
        ${row('Data repository', `🔒 ${esc(sync.repo)}`)}
        ${row('This device', esc(sync.device))}
        ${row('Encryption', sync.pass ? 'Passphrase on' : 'Off')}
        ${row('Version', sync.version ? `Version ${sync.version}` : '—')}
        ${sync.tokenExp && expText(sync.tokenExp) ? row('Token expires', expText(sync.tokenExp)) : ''}
      </div>
      <div class="seg"><button class="btn" data-synow>Sync now</button><button class="btn2" data-syoff>Disconnect</button></div>
      <div class="between"><a class="lnk" href="#settings/versions">Version history ›</a><a class="lnk" href="#settings/sync-help">How sync works</a></div>
    </section>`;
  }
  function bindSyncCard() {
    app.querySelectorAll('[data-reveal]').forEach((b) => b.onclick = () => {
      const i = b.parentElement.querySelector('input'); const show = i.type === 'password';
      i.type = show ? 'text' : 'password'; b.textContent = show ? 'Hide' : 'Show'; b.setAttribute('aria-label', show ? 'Hide' : 'Show');
    });
    const c = app.querySelector('[data-syconnect]');
    if (c) {
      ['repo', 'token', 'pass', 'device'].forEach((k) => { const el = app.querySelector(`#sy-${k === 'device' ? 'dev' : k}`); el.oninput = () => { syncForm[k] = el.value; }; });
      c.onclick = () => connectSync(c);
    }
    const now = app.querySelector('[data-synow]');
    if (now) now.onclick = () => { now.disabled = true; now.textContent = 'Syncing…'; syncNow(true); };
    const off = app.querySelector('[data-syoff]');
    if (off) off.onclick = async () => {
      const ok = await ask({ title: 'Disconnect sync?', message: `<p>This device stops syncing with <b>${esc(sync.repo)}</b> and forgets the token. Your data stays on this device, and the synced copy stays on GitHub.</p>`, ok: 'Disconnect', danger: true });
      if (!ok) return;
      syncForm = { repo: sync.repo, token: '', pass: '', device: sync.device };
      sync = null; saveSync(); toast('Sync disconnected'); render(true);
    };
    const tk = app.querySelector('[data-sytok]');
    if (tk) tk.onclick = () => {
      const v = app.querySelector('#sy-newtok').value.trim();
      if (!v) return toast('Paste the new token');
      sync.token = v; sync.tokenExp = ''; saveSync(); syncNow(true);
    };
  }
  async function connectSync(btn) {
    const f = syncForm;
    const repo = f.repo.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$|\/$/g, '');
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return toast('Enter the repository as owner/name');
    if (!f.token.trim()) return toast('Paste the access token');
    if (!f.device.trim()) return toast('Name this device, e.g. Will’s phone');
    const cfg = { repo, token: f.token.trim(), pass: f.pass, device: f.device.trim() };
    if (cfg.pass && !crypto?.subtle) return toast('Passphrase encryption needs the app’s https address');
    btn.disabled = true; btn.textContent = 'Connecting…';
    const reset = () => { btn.disabled = false; btn.textContent = 'Connect'; };
    try {
      let info;
      try { info = await gh('', {}, cfg); } catch (e) { throw e.code === '404' ? repoMiss(repo) : e; }
      if (!info.private) { reset(); return ask({ title: 'That repository is public', message: `<p>Anyone on the internet could read <b>${esc(repo)}</b>. Make a <b>private</b> repository for your data (Step 1 in How to set it up), or change this one to private on GitHub.</p>`, ok: 'OK', cancel: 'Close' }); }
      const r = await readRemote(cfg);
      const t = todayStr();
      if (!r) {
        const ok = await ask({ title: 'Upload this device’s data?', message: `<p><b>${esc(repo.split('/')[1])}</b> is empty. This device’s data becomes the shared copy:</p><ul><li><span>Debts</span><b>${state.debts.length} · ${money0(totalBalanceAt(t))}</b></li><li><span>Payments recorded</span><b>${payCount(state)}</b></li><li><span>Snapshots</span><b>${state.snapshots.length}</b></li></ul><p>Other devices will download it when they connect.</p>`, ok: 'Upload and turn on sync' });
        if (!ok) return reset();
        sync = { ...cfg, sha: null, version: 0 };
        await push(null, 'First upload');
      } else {
        const ok = await ask({ title: 'Load your synced data?', message: `<p>Found data in <b>${esc(repo.split('/')[1])}</b>:</p><ul>${r.meta.device ? `<li><span>Saved by</span><b>${esc(r.meta.device)}</b></li>` : ''}${r.meta.at ? `<li><span>Last saved</span><b>${esc(whenText(r.meta.at))}</b></li>` : ''}<li><span>Debts</span><b>${r.data.debts.length}${r.meta.debt != null ? ` · ${money0(r.meta.debt)}` : ''}</b></li></ul><p>This <b>replaces everything on this device</b> (it has ${state.debts.length} debt${state.debts.length === 1 ? '' : 's'} now).</p>`, ok: 'Load and turn on sync', danger: true });
        if (!ok) return reset();
        sync = { ...cfg, sha: null, version: 0 };
        applyRemote(r);
      }
      syncForm = null; syncDone(); toast('Sync is on'); render(true);
    } catch (e) {
      if (sync && !sync.base) sync = null;
      reset(); toast(e.message);
    }
  }

  /* Help: set up sync (#settings/sync-help?0..4, ?hub) */
  const syncBack = '<a class="back" href="#settings"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>Settings</a>';
  function viewSyncHelp(arg) {
    const hub = arg === 'hub';
    const i = hub ? 4 : Math.min(4, Math.max(0, Number(arg) || 0));
    const owner = sync?.repo?.split('/')[0] || 'your-username';
    const steps = (xs) => `<ol class="steps">${xs.map(([t, d], k) => `<li><span class="num">${k + 1}</span><span class="stack" style="gap:3px"><b style="font-size:14px">${t}</b><span class="small" style="font-size:13px">${d}</span></span></li>`).join('')}</ol>`;
    const tip = (t, warn) => `<div class="tipbox${warn ? ' warn' : ''}">${t}</div>`;
    const kv = (rows) => rows.map(([a, b]) => `<div class="between kv"><span class="small" style="font-size:14px">${a}</span><b style="text-align:right">${b}</b></div>`).join('');
    const nav = (prev, next, label = 'Next') => `<div class="seg">${prev != null ? `<a class="btn2 linkbtn" href="#settings/sync-help?${prev}">‹ Back</a>` : ''}<a class="btn linkbtn" href="${next}">${label} ›</a></div>`;
    const gh = (href, label) => `<a class="ghbtn" href="${href}" target="_blank" rel="noopener"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>${label}</a>`;
    const head = (title, sub) => `${syncBack}<header class="page" style="margin-top:-6px"><div class="stack" style="gap:8px">
      <span class="lbl" style="color:#FFD88A">Set up sync · ${hub ? 'Owner’s guide' : i === 0 ? 'Overview' : `Step ${i} of 4`}</span>
      <div class="progress" aria-hidden="true">${[0, 1, 2, 3, 4].map((k) => `<span${k <= i ? ' class="on"' : ''}></span>`).join('')}</div>
      <h1>${title}</h1><span class="sub">${sub}</span></div></header>`;
    if (hub) return head('Looking after the hub', 'For the owner of the GitHub account. All of this happens on GitHub, not in the app.') + `
      <section class="card" style="gap:2px"><h2 style="margin-bottom:4px">Common jobs</h2>${steps([
        ['Add a person', 'Steps 1–3 again: a new private repository, a new token, then connect their phone.'],
        ['Two people, shared data', 'Both phones use the same repository. Give each person their own token for it, so you can replace one without affecting the other.'],
        ['Token expiring', 'GitHub emails you before it expires. Open the token → <b>Regenerate</b>, then paste the new one on that person’s devices (Settings → Sync). Until then their app says “Sync paused” but keeps working.'],
        ['Lost phone', 'Delete that person’s token on GitHub right away. Make a new one and enter it on their other devices.'],
        ['Remove a person', 'Delete their token, then archive or delete their repository.'],
        ['Undo a bad change', 'In the app: Settings → Sync → Version history → Restore. Nothing is ever deleted.'],
      ])}</section>
      ${tip('<b>Privacy:</b> as the owner you can open anyone’s repository. If someone wants their numbers private even from you, they set a passphrase only they know.', true)}
      ${gh('https://github.com/settings/personal-access-tokens', 'Open your tokens on GitHub')}
      <div class="seg"><a class="btn2 linkbtn" href="#settings/sync-help?4">‹ Back</a><a class="btn linkbtn" href="#settings">Back to Settings</a></div>`;
    if (i === 0) return head('Your GitHub is the hub', 'All the data lives in private repositories on your GitHub account, one per person. Each person’s devices sync only with their own repository.') + `
      <section class="card" style="gap:2px"><h2 style="margin-bottom:4px">What you’ll do</h2>${steps([
        ['Create a private repository for each person', 'On your GitHub. One repository = one person’s data.'],
        ['Create a token for each person', 'A key that opens only that person’s repository.'],
        ['Connect each person’s first device', 'Settings → Sync on their phone. Their data uploads.'],
        ['Connect their other devices', 'Same repository and token. They download and stay in step.'],
      ])}</section>
      <section class="card" style="gap:2px"><h2 style="margin-bottom:4px">How it works</h2>${kv([['Every sync', 'saved as a new version'], ['Restore', 'Settings → Sync → Version history'], ['Offline', 'keeps working, syncs later'], ['Others', 'need no GitHub account']])}</section>
      ${tip('<b>You only need GitHub.</b> The other people just need the repository name and the token you give them.')}
      ${nav(null, '#settings/sync-help?1', 'Start')}`;
    if (i === 1) return head('Create a private repository for each person', 'On GitHub: <b>+</b> (top right) → <b>New repository</b>. Start with yours.') + `
      <section class="card" style="gap:2px">${steps([
        ['Repository name', 'debt-data- plus the person’s name, e.g. <b>debt-data-will</b>.'],
        ['Visibility: Private 🔒', 'The app refuses a public repository.'],
        ['Tick “Add a README file”', 'The app adds data.json itself the first time you connect.'],
        ['Create repository', 'Then repeat for each person: debt-data-briana, …'],
      ])}</section>
      ${tip('<b>Sharing one set of numbers?</b> If two people track the same household debts, use <b>one</b> repository for both, and give each their own token for it (Step 2). Their phones then stay in step automatically.')}
      ${tip('<b>Never one shared repository.</b> A token can be limited to a repository, not a folder, so a shared one would let every token read everyone’s data. Add no collaborators.', true)}
      ${gh('https://github.com/new', 'Open “New repository” on GitHub')}
      ${nav(0, '#settings/sync-help?2')}`;
    if (i === 2) return head('Create a token for each person', 'Profile picture → <b>Settings</b> → <b>Developer settings</b> → <b>Personal access tokens</b> → <b>Fine-grained tokens</b> → <b>Generate new token</b>.') + `
      <section class="card" style="gap:2px">${steps([
        ['Token name', 'Name it after the person, e.g. <b>Debt tracker – Will</b>.'],
        ['Expiration', 'Up to 1 year. When it expires, regenerate it and paste the new one in the app.'],
        ['Repository access', '<b>Only select repositories</b> → that person’s repository only.'],
        ['Permissions → Repository permissions', '<b>Contents: Read and write</b>. Leave everything else on “No access”.'],
        ['Generate token, then copy it', 'GitHub shows it only once. Keep it in your password manager.'],
      ])}</section>
      ${tip('<b>Handing a token over:</b> share it through a password manager, or type it into their phone yourself. Don’t send it by text, email or group chat — anyone holding it can read and change that person’s data.', true)}
      ${gh('https://github.com/settings/personal-access-tokens/new', 'Open “New token” on GitHub')}
      ${nav(1, '#settings/sync-help?3')}`;
    if (i === 3) return head('Connect each person’s first device', 'On the device that has that person’s current data: <b>Settings</b> → <b>Sync</b>.') + `
      <section class="card" style="gap:2px"><h2 style="margin-bottom:4px">Fill in the Sync card</h2>${steps([
        ['Data repository', `That person’s own, e.g. <b>${esc(owner)}/debt-data-will</b>.`],
        ['Access token', 'Paste that person’s token. It stays on this device only.'],
        ['Passphrase (optional)', 'If set, only that person can read their data — you included. It must be the same on all their devices.'],
        ['This device', 'A name like “Will’s phone”.'],
        ['Tap Connect', 'The repository is empty, so the app offers to upload this device’s data.'],
      ])}</section>
      ${tip('<b>Check:</b> the Sync card turns <b>On</b> and shows “Last synced: just now”. On GitHub, the repository now has a <b>data.json</b> file.')}
      <div class="seg"><a class="btn2 linkbtn" href="#settings/sync-help?2">‹ Back</a><a class="btn linkbtn" href="#settings">Go to Sync ›</a></div>
      <a class="lnk" href="#settings/sync-help?4" style="align-self:center">Next: their other devices ›</a>`;
    return head('Connect their other devices', 'On a person’s second phone or laptop: open the app link → <b>Settings</b> → <b>Sync</b>.') + `
      <section class="card" style="gap:2px">${steps([
        ['Same repository and token', 'The ones that person used on their first device.'],
        ['Same passphrase', 'If they set one.'],
        ['New device name', 'e.g. “Laptop”.'],
        ['Tap Connect, then Load', 'The app downloads their data. From then on all their devices stay in step.'],
      ])}</section>
      ${tip('<b>Mixing people up is blocked:</b> a token only opens the repository it was made for, so the wrong pair is refused.')}
      ${nav(3, '#settings/sync-help?hub', 'Owner’s guide')}`;
  }

  /* Version history (#settings/versions) */
  let verList = null, verPage = 0, verMore = false, verErr = '', verLoading = false;
  async function loadVersions(more) {
    if (!syncOn() || verLoading) return;
    verLoading = true; verErr = '';
    try {
      const page = more ? verPage + 1 : 1;
      const rows = await gh(`/commits?path=${SYNC_FILE}&per_page=${SYNC_PAGE}&page=${page}`);
      const metas = await Promise.all(rows.map((c) => readMeta(c.commit.message)));
      const list = rows.map((c, k) => ({ sha: c.sha, at: metas[k]?.at || c.commit.committer?.date, meta: metas[k] }));
      verList = more ? [...(verList || []), ...list] : list;
      verPage = page; verMore = rows.length === SYNC_PAGE;
    } catch (e) { verErr = e.code === '404' ? repoMiss(sync.repo).message : e.message; }
    verLoading = false;
    if (lastView === 'settings/versions') render(true);
  }
  function viewVersions() {
    if (!syncOn()) return `${syncBack}<header class="page" style="margin-top:-6px"><div class="stack"><h1>Version history</h1><span class="sub">Turn on sync in Settings first.</span></div></header>`;
    const head = `${syncBack}<header class="page" style="margin-top:-6px"><div class="stack"><h1>Version history</h1><span class="sub">🔒 ${esc(sync.repo)} · every sync is saved · newest first</span></div></header>`;
    if (verErr && !verList) return `${head}<div class="sync-warn" role="alert">${esc(verErr)}</div><button class="btn2 block" data-vretry>Try again</button>`;
    if (!verList) return `${head}<section class="card"><span class="small">Loading versions…</span></section>`;
    const t = todayStr();
    const dayLabel = (d) => (d === t ? 'Today' : d === addDaysU(t, -1) ? 'Yesterday' : `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(d + 'T00:00:00').getDay()]} ${fmtDate(d).slice(0, 5)}${d.slice(0, 4) !== t.slice(0, 4) ? '/' + d.slice(2, 4) : ''}`);
    let lastDay = null, html = '';
    verList.forEach((x, k) => {
      const d = ymd(new Date(x.at));
      if (d !== lastDay) { html += `<li class="vday">${dayLabel(d)}</li>`; lastDay = d; }
      const m = x.meta;
      const cur = k === 0;
      const line2 = m ? [m.device, m.debt != null ? `debt ${money0(m.debt)}` : '', m.payments != null ? `${m.payments} payment${m.payments === 1 ? '' : 's'}` : '', m.v ? `<span style="white-space:nowrap">Version ${m.v}</span>` : ''].filter(Boolean).join(' · ') : 'Details are encrypted with a passphrase this device doesn’t have';
      html += `<li class="vrow"><span class="stack" style="gap:2px;min-width:0;flex:1">
        <span class="row" style="gap:6px;flex-wrap:wrap"><b style="font-size:14px">${esc(clock(x.at))}</b>${cur ? '<span class="tag onbg">Current</span>' : ''}${m?.restoredFrom ? '<span class="tag goldbg">Restore</span>' : ''}${m?.beforeDemo ? '<span class="tag goldbg">Your data · before sample</span>' : ''}</span>
        <span style="font-size:13px">${esc(m?.what || 'Update')}</span>
        <span class="small" style="font-size:13px">${line2}</span></span>
        ${cur ? '' : `<button class="btn2 small-btn" data-restore="${x.sha}" data-v="${m?.v || ''}" data-at="${esc(x.at)}">Restore</button>`}</li>`;
    });
    return `${head}
      <section class="card" style="gap:0"><ul class="vlist">${html}</ul>
        ${verMore ? `<button class="btn2 block" style="margin-top:12px" data-vmore>${verLoading ? 'Loading…' : 'Show older versions'}</button>` : ''}
        ${verErr ? `<div class="sync-warn" style="margin-top:10px">${esc(verErr)}</div>` : ''}
      </section>
      <div class="tipbox">${verList.length && verList[0].meta?.restoredFrom ? `Restoring never deletes anything: the versions after ${verList[0].meta.restoredFrom} are still here. Restore one of them to go forward again.` : '<b>Restoring never deletes anything.</b> It saves the old version again as a new one at the top. Newer versions stay here, so you can always go forward again.'}</div>`;
  }
  function bindVersions() {
    if (!syncOn()) return;
    if (!verList && !verLoading && !verErr) loadVersions(false);
    app.querySelector('[data-vretry]')?.addEventListener('click', () => { verErr = ''; verList = null; render(true); loadVersions(false); });
    app.querySelector('[data-vmore]')?.addEventListener('click', () => { loadVersions(true); render(true); });
    app.querySelectorAll('[data-restore]').forEach((b) => b.onclick = () => restoreVersion(b.dataset.restore, Number(b.dataset.v) || null, b.dataset.at));
  }
  async function restoreVersion(sha, v, at) {
    let old;
    try { old = await readRemote(sync, sha); } catch (e) { return toast(e.message); }
    if (!old) return toast('That version can’t be found');
    const curDebt = totalBalanceAt(todayStr());
    const name = v ? `version ${v}` : 'this version';
    const latest = verList?.[0]?.meta?.v;
    const ok = await ask({ title: `Restore ${name}?`, message: `<p>Your data goes back to how it was on <b>${esc(whenText(at))}</b>:</p><ul>${old.meta.device ? `<li><span>Saved by</span><b>${esc(old.meta.device)}</b></li>` : ''}${old.meta.debt != null ? `<li><span>Total debt</span><b>${money0(old.meta.debt)} (now ${money0(curDebt)})</b></li>` : ''}<li><span>Payments</span><b>${payCount(old.data)} (now ${payCount(state)})</b></li></ul><p>It’s saved as ${latest ? `<b>version ${latest + 1}</b>` : 'a new version'}, and the other devices load it on their next sync. ${v && latest && latest > v ? `<b>Version${latest - v > 1 ? `s ${v + 1}${latest - v > 2 ? '–' : ' and '}${latest}` : ` ${latest}`} stay${latest - v > 1 ? '' : 's'} in the history</b> — you can restore ${latest - v > 1 ? 'them' : 'it'} later.` : 'Newer versions stay in the history.'}</p>`, ok: `Restore ${name}` });
    if (!ok) return;
    try {
      const r = await readRemote();
      syncApplying = true;
      const keepExport = state.lastExport;
      state = { ...defaultState(), ...old.data, snapshots: old.data.snapshots, lastExport: keepExport };
      addForm = blankForm(); migrate(); save();
      syncApplying = false;
      const nv = await push(r, v ? `Restored from version ${v}` : 'Restored an earlier version', { restoredFrom: v ? `version ${v}` : 'an earlier version' });
      syncDone(); toast(`Restored ${name} · saved as version ${nv}`);
      verList = null; render(true); loadVersions(false);
    } catch (e) { syncApplying = false; syncFail(e); toast(e.message); render(true); }
  }

  // Sync when the app opens, comes back to the front, or goes back online.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && syncOn()) syncNow(false); });
  window.addEventListener('online', () => { if (syncOn()) syncNow(false); });
  // While the app is open, check for the other devices' changes every minute.
  setInterval(() => { if (document.visibilityState === 'visible' && syncOn() && !syncBusy && sync.status !== 'paused') syncNow(false); }, 60000);

  /* ---------- progress vs plan, interest, next 14 days ---------- */
  const NEWCHEV = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
  const expand = '<span class="row" style="gap:4px;font-size:12px;font-weight:700;color:#FFD88A">Click to expand' + NEWCHEV + '</span>';
  const homeBack = '<a class="back" href="#home"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>Home</a>';
  const monthYear = (d) => monthLabel(monthKey(d), true).replace(/^(\w{3})\w*/, '$1');

  // The plan: the sweep schedule frozen on the day it was saved, so progress can be measured against it.
  function makePlan() {
    const sf = sweepForecast();
    if (!sf || !sf.months.length) return null;
    const t = todayStr();
    const offs = {};
    sf.months.forEach((m) => (m.off || []).forEach((id) => { offs[id] = m.date; }));
    return { savedAt: t, start: totalBalanceAt(t), base: startingDebt(), months: sf.months.map((m) => ({ date: m.date, debt: m.debt })), free: sf.free, offs };
  }
  function ensurePlan() {
    if (state.plan || !state.debts.length) return;
    const p = makePlan();
    if (p) { state.plan = p; save(); }
  }
  const planDebtAt = (plan, d) => plan.months.find((m) => m.date === d)?.debt;
  function planChecks(plan, t = todayStr()) {
    return plan.months.filter((m) => m.date > plan.savedAt && m.date <= t).map((m) => ({ date: m.date, plan: m.debt, actual: totalBalanceAt(m.date) }));
  }
  function milestones(plan) {
    const t = todayStr(), base = plan.base || startingDebt();
    const checks = planChecks(plan);
    const pctAt = (debt) => (base > 0 ? (base - debt) / base * 100 : 0);
    const out = [];
    // The current forecast (same as Home's sweeps), so each milestone also shows when it's expected now.
    const sf = sweepForecast(), offNow = {};
    (sf?.months || []).forEach((m) => (m.off || []).forEach((id) => { offNow[id] ||= m.date; }));
    const nowOf = (ids) => { const ds = ids.map((id) => offNow[id]); return ds.every(Boolean) ? ds.sort().pop() : null; };
    // debts, grouped by the month the plan pays them off
    const groups = {};
    for (const [id, d] of Object.entries(plan.offs || {})) { const debt = debtById(id); if (debt) (groups[d] ||= []).push(debt); }
    for (const debt of state.debts) if (!(debt.id in (plan.offs || {})) && isOpen(debt, t)) out.push({ title: `${debt.name} paid off`, plan: null, now: offNow[debt.id] || null, done: false, when: null, added: true });
    for (const [d, ds] of Object.entries(groups)) {
      const done = ds.every((x) => !isOpen(x, t));
      let when = null;
      if (done) {
        const offDates = ds.map((x) => x.paidOff || checks.find((c) => debtBalanceAt(x, c.date) <= 0.004)?.date || t);
        when = offDates.sort().pop();
      }
      const names = ds.map((x) => x.name);
      out.push({ title: `${names.length > 2 ? `${names.slice(0, -1).join(', ')} & ${names.at(-1)}` : names.join(' & ')} paid off`, plan: d, done, when, now: nowOf(ds.map((x) => x.id)) });
    }
    for (const p of [25, 50, 75]) {
      const pm = plan.months.find((m) => pctAt(m.debt) >= p);
      if (!pm) continue;
      const hit = checks.find((c) => pctAt(c.actual) >= p);
      const nowHit = pctAt(totalBalanceAt(t)) >= p;
      out.push({ title: `${p}% paid off`, plan: pm.date, done: nowHit, when: nowHit ? (hit ? hit.date : t) : null, now: sf?.months.find((m) => pctAt(m.debt) >= p)?.date || null });
    }
    if (plan.free) out.push({ title: 'Debt-free 🎉', plan: plan.free, done: totalBalanceAt(t) <= 0.004, when: totalBalanceAt(t) <= 0.004 ? t : null, last: true, now: sf?.free || null });
    const key = (m) => (m.done ? m.when : m.now || m.plan || '9999');
    out.sort((a, b) => (a.last ? 1 : 0) - (b.last ? 1 : 0) || key(a).localeCompare(key(b)));
    return out;
  }
  function progressRow() {
    const plan = state.plan;
    if (!plan) return `<a class="prog-row" href="#strategy/inputs"><span class="stack" style="gap:2px;flex:1"><b style="font-size:14px">Progress vs plan</b><span>Fill in the cash forecast on Forecast to set your plan</span></span>${NEWCHEV}</a>`;
    const checks = planChecks(plan);
    const last = checks.at(-1);
    const next = plan.months.find((m) => m.date > todayStr());
    const ms = milestones(plan).find((m) => !m.done);
    const diff = last ? round2(last.plan - last.actual) : 0;
    const status = last ? `<span class="${diff >= 0 ? 'good-ink' : 'bad-ink'}"><b>${diff >= 0 ? 'Ahead' : 'Behind'} by ${money0(Math.abs(diff))}</b> on ${fmtDate(last.date).slice(0, 5)}</span>` : next ? `<span>First check ${fmtDate(next.date)} · plan target ${money0(next.debt)}</span>` : '';
    return `<a class="prog-row" href="#home/progress"><span class="stack" style="gap:2px;flex:1;min-width:0"><b style="font-size:14px">Progress vs plan</b>${status}${ms ? `<span>Next milestone: <b>${esc(ms.title)}</b> · ${ms.now ? `expected ${monthYear(ms.now)}` : ms.plan ? `plan ${monthYear(ms.plan)}` : ''}</span>` : ''}</span>${NEWCHEV}</a>`;
  }

  function viewProgress() {
    const plan = state.plan;
    const head = (sub) => `${homeBack}<header class="page" style="margin-top:-6px"><div class="stack"><h1>Progress vs plan</h1><span class="sub">${sub}</span></div></header>`;
    if (!plan) return head('No plan yet') + `<section class="card"><span class="small" style="font-size:14px">Your plan is the monthly paydown schedule from the cash forecast. Fill in the bank balance, revolving card and reserve on Forecast, then come back.</span><a class="btn linkbtn" href="#strategy/inputs">Go to forecast inputs</a></section>`;
    const t = todayStr(), checks = planChecks(plan), last = checks.at(-1), base = plan.base || startingDebt();
    const now = totalBalanceAt(t);
    const pct = base > 0 ? Math.max(0, (base - now) / base * 100) : 0;
    const next = plan.months.find((m) => m.date > t);
    let hero;
    if (last) {
      const diff = round2(last.plan - last.actual);
      hero = `<span class="lbl">On ${fmtDate(last.date)}</span><span class="big" style="font-size:30px;color:${diff >= 0 ? '#2F7A50' : '#B3261E'}">${diff >= 0 ? 'Ahead' : 'Behind'} by ${money0(Math.abs(diff))}</span><span class="small">Debt ${money0(last.actual)} · plan said ${money0(last.plan)}. ${pct.toFixed(0)}% paid off.</span>`;
    } else {
      hero = `<span class="lbl">Plan saved ${fmtDate(plan.savedAt)}</span><span class="big" style="font-size:30px">${next ? `First check ${fmtDate(next.date).slice(0, 5)}` : 'On plan'}</span><span class="small">${next ? `On ${fmtDate(next.date)} the plan expects ${money0(next.debt)} owed (now ${money0(now)}). Progress is checked on the 1st of each month.` : ''}</span>`;
    }
    // chart: plan line + actual line
    const pts = [{ date: plan.savedAt, debt: plan.start }, ...plan.months];
    const act = [{ date: plan.savedAt, debt: plan.start }, ...checks.map((c) => ({ date: c.date, debt: c.actual }))];
    if (act.at(-1).date < t) act.push({ date: t, debt: now });
    const W = 326, L = 44, R = 318, T = 12, B = 150;
    const d0 = new Date(plan.savedAt + 'T00:00:00').getTime(), d1 = new Date(pts.at(-1).date + 'T00:00:00').getTime();
    const ymax = Math.max(plan.start, ...act.map((a) => a.debt)) * 1.02 || 1;
    const step = ymax > 40000 ? 20000 : ymax > 20000 ? 10000 : ymax > 8000 ? 5000 : ymax > 4000 ? 2000 : 1000;
    const X = (d) => L + (R - L) * ((new Date(d + 'T00:00:00').getTime() - d0) / Math.max(1, d1 - d0));
    const Y = (v) => T + (B - T) * (1 - v / ymax);
    const line = (xs) => 'M' + xs.map((p) => `${X(p.date).toFixed(1)},${Y(p.debt).toFixed(1)}`).join(' L');
    let grid = '';
    for (let v = 0; v <= ymax; v += step) grid += `<line x1="${L}" x2="${R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="rgba(255,255,255,.1)"/><text x="${L - 6}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#C9D0F0">$${Math.round(v / 1000)}k</text>`;
    const mid = pts[Math.floor(pts.length / 2)].date;
    const xt = [[plan.savedAt, 'start'], [mid, 'middle'], [pts.at(-1).date, 'end']].map(([d, a]) => `<text x="${X(d).toFixed(1)}" y="${B + 15}" text-anchor="${a}" font-size="10" fill="#C9D0F0">${monthLabel(monthKey(d))}</text>`).join('');
    const la = act.at(-1);
    const chart = `<svg viewBox="0 0 ${W} 170" width="100%" role="img" aria-label="Planned debt falls from ${money0(plan.start)} to $0 by ${monthLabel(monthKey(pts.at(-1).date), true)}. Actual debt now ${money0(now)}.">${grid}
      <path d="${line(pts)}" fill="none" stroke="#C9D0F0" stroke-width="2" stroke-dasharray="5 4"/>
      <path d="${line(act)}" fill="none" stroke="#7EEBB0" stroke-width="3" stroke-linejoin="round"/>
      <circle cx="${X(la.date).toFixed(1)}" cy="${Y(la.debt).toFixed(1)}" r="4.5" fill="#7EEBB0" stroke="#fff" stroke-width="1.5"/>${xt}</svg>`;
    const rows = [...checks].reverse().map((c) => { const d = round2(c.plan - c.actual); return `<li class="pv-row"><span>${fmtDate(c.date).slice(0, 5)}</span><span class="small">${money0(c.plan)}</span><span>${money0(c.actual)}</span><b class="${d >= 0 ? 'good' : 'bad'}">${d >= 0 ? '▲ ahead' : '▼ behind'} ${money0(Math.abs(d))}</b></li>`; }).join('');
    const ms = milestones(plan);
    const nextIdx = ms.findIndex((m) => !m.done);
    const msWhen = (m) => {
      if (m.done) return `Done ${monthYear(m.when)}${m.plan && monthKey(m.when) < monthKey(m.plan) ? ' · early' : ''}`;
      const now = m.now ? `Expected ${monthYear(m.now)}` : 'Expected: over 10 years';
      if (!m.plan) return `${now} · added after this plan`;
      const off = m.now ? monthsDiff(monthKey(m.plan), monthKey(m.now)) : null;
      const tag = off == null ? '' : off > 0 ? ` <span class="bad">· ${off} mo later</span>` : off < 0 ? ` <span class="good">· ${-off} mo early</span>` : ' <span class="good">· on track</span>';
      return `${now} · plan ${monthYear(m.plan)}${tag}`;
    };
    const msHtml = ms.map((m, i) => `<li class="ms-row"><span class="ms-dot${m.done ? ' done' : i === nextIdx ? ' next' : ''}" aria-hidden="true">${m.done ? '✓' : ''}</span><span class="stack" style="gap:1px"><b style="font-size:14px">${esc(m.title)}${i === nextIdx ? ' <span class="small" style="font-size:11px;font-weight:700">· next</span>' : ''}</b><span class="small" style="font-size:12px">${msWhen(m)}</span></span></li>`).join('');
    return head(`Plan saved ${fmtDate(plan.savedAt)} · checked on each 1st`) + `
      <section class="card light" style="gap:6px">${hero}</section>
      <section class="card" style="gap:6px">
        <div class="between" style="align-items:baseline"><h2>Debt: plan vs actual</h2><span class="row small" style="gap:10px;font-size:11px"><span class="row" style="gap:4px"><span style="width:14px;border-top:2px dashed #C9D0F0"></span>Plan</span><span class="row" style="gap:4px"><span style="width:14px;height:3px;background:#7EEBB0"></span>Actual</span></span></div>
        ${chart}
      </section>
      <section class="card" style="gap:0">
        <h2 style="margin-bottom:6px">Each 1st of the month</h2>
        ${rows ? `<div class="pv-row head small"><span>Date</span><span>Plan</span><span>Actual</span><span>Difference</span></div><ul class="plain">${rows}</ul>` : `<span class="small">The first check is on ${next ? fmtDate(next.date) : 'the next 1st'}.</span>`}
      </section>
      <section class="card" style="gap:0" id="milestones"><div class="stack" style="margin-bottom:6px"><h2>Milestones</h2><span class="small">Expected = your current forecast, updated as your balances and Inputs change. Plan = the plan saved ${fmtDate(plan.savedAt)}.</span></div><ul class="plain">${msHtml}</ul></section>
      ${whatIfCard()}
      <div class="tipbox stack" style="gap:8px"><span><b>The plan</b> is the sweep schedule saved on <b>${fmtDate(plan.savedAt)}</b>. It stays fixed so you can measure against it. Start a fresh plan after a big change, like a new debt or a raise.</span><button class="btn2" data-newplan>Start a new plan from today</button></div>`;
  }
  // What if you earned more? Extra yearly income, taxed at an estimated rate, spread evenly over the months
  // and swept to debt by the same forecast as Home (keeps the reserve, 12-month look-ahead).
  const WI_STEPS = [10000, 20000, 30000, 50000];
  const wiTaxPct = () => { const v = Number(state.whatIf?.tax); return Number.isFinite(v) && v >= 0 && v < 100 ? v : 15; };
  const wiTake = (yr) => round2(yr * (1 - wiTaxPct() / 100) / 12);
  function wiRun(yr) {
    const sf = sweepForecast(wiTake(yr));
    if (!sf) return null;
    return { yr, mo: wiTake(yr), free: sf.free, months: sf.months, interest: round2(sum(sf.months.filter((m) => !sf.free || m.date <= sf.free).map((m) => m.interest))) };
  }
  function whatIfCard() {
    const base = wiRun(0);
    const yr = Math.max(0, Number(state.whatIf?.extra) || 0);
    const head = `<div class="stack"><h2>What if you earned more?</h2><span class="small">Add yearly income to see how much sooner you could be debt-free.</span></div>`;
    if (!base || !base.months.length) return `<section class="card" id="whatif">${head}<span class="small">Fill in the cash forecast on <a href="#strategy">Forecast</a> first.</span></section>`;
    const t = todayStr(), now = totalBalanceAt(t);
    const mo = (r) => (r.free ? monthsDiff(monthKey(t), monthKey(r.free)) : null);
    const sooner = (r) => (r.free && base.free ? monthsDiff(monthKey(r.free), monthKey(base.free)) : null);
    const freeTxt = (r) => (r.free ? monthLabel(monthKey(r.free), true) : 'over 10 years');
    const cur = yr > 0 ? wiRun(yr) : null;
    const yrs = (n) => (n == null ? '' : n >= 12 ? `${Math.floor(n / 12)} yr${n >= 24 ? 's' : ''}${n % 12 ? ` ${n % 12} mo` : ''}` : `${n} mo`);
    let result;
    if (cur) {
      const s = sooner(cur), saved = round2(base.interest - cur.interest);
      result = `<div class="wi-res"><span class="lbl">With +${money0(yr)} a year</span><b class="wi-big">Debt-free ${freeTxt(cur)}</b>
        <span class="small">${s != null ? (s > 0 ? `<b class="good">${s} month${s === 1 ? '' : 's'} sooner</b> than ${freeTxt(base)}` : `Same month as now (${freeTxt(base)})`) : ''}${saved > 0.5 ? ` · about <b class="good">${money0(saved)}</b> less interest` : ''}</span></div>`;
    } else result = `<div class="wi-res"><span class="lbl">Now</span><b class="wi-big">Debt-free ${freeTxt(base)}</b><span class="small">${base.free ? `${yrs(mo(base))} from now` : ''} · enter an amount above or tap a row below</span></div>`;
    // chart: debt over time, now vs with the extra income
    const series = (r) => [[t, now], ...r.months.filter((m) => !r.free || m.date <= r.free).map((m) => [m.date, m.debt])];
    const a = series(base), b = cur ? series(cur) : null;
    const endD = a.at(-1)[0], W = 326, L = 44, R = 318, T = 10, B = 132;
    const d0 = new Date(t + 'T00:00:00').getTime(), d1 = Math.max(d0 + 1, new Date(endD + 'T00:00:00').getTime());
    const ymax = Math.max(now, ...a.map((p) => p[1])) * 1.04 || 1;
    const step = ymax > 40000 ? 20000 : ymax > 20000 ? 10000 : ymax > 8000 ? 5000 : 1000;
    const X = (d) => L + (R - L) * ((new Date(d + 'T00:00:00').getTime() - d0) / (d1 - d0)), Y = (v) => T + (B - T) * (1 - v / ymax);
    const path = (xs) => 'M' + xs.map((p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' L');
    let grid = '';
    for (let v = 0; v <= ymax; v += step) grid += `<line x1="${L}" x2="${R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="rgba(255,255,255,.1)"/><text x="${L - 6}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#C9D0F0">$${Math.round(v / 1000)}k</text>`;
    const xt = [[t, 'start'], [endD, 'end']].map(([d, an]) => `<text x="${X(d).toFixed(1)}" y="${B + 15}" text-anchor="${an}" font-size="10" fill="#C9D0F0">${monthLabel(monthKey(d))}</text>`).join('');
    const endDot = (xs, col) => `<circle cx="${X(xs.at(-1)[0]).toFixed(1)}" cy="${Y(xs.at(-1)[1]).toFixed(1)}" r="4" fill="${col}" stroke="#fff" stroke-width="1.5"/>`;
    const chart = `<svg viewBox="0 0 ${W} 152" width="100%" role="img" aria-label="${esc(`Debt over time. Now: debt-free ${freeTxt(base)}.${cur ? ` With ${money0(yr)} more a year: debt-free ${freeTxt(cur)}.` : ''}`)}">${grid}
      <path d="${path(a)}" fill="none" stroke="#C9D0F0" stroke-width="2" stroke-dasharray="5 4"/>${endDot(a, '#C9D0F0')}
      ${b ? `<path d="${path(b)}" fill="none" stroke="#FFD88A" stroke-width="3" stroke-linejoin="round"/>${endDot(b, '#FFD88A')}` : ''}${xt}</svg>
      <div class="row small" style="gap:12px;font-size:11px;justify-content:flex-end"><span class="row" style="gap:4px"><span style="width:14px;border-top:2px dashed #C9D0F0"></span>Now</span>${b ? `<span class="row" style="gap:4px"><span style="width:14px;height:3px;background:#FFD88A"></span>+${money0(yr)}/yr</span>` : ''}</div>`;
    // table: now, the steps and the entered amount
    const amts = [0, ...WI_STEPS]; if (yr > 0 && !amts.includes(yr)) amts.push(yr);
    amts.sort((x, y) => x - y);
    const rows = amts.map((v) => { const r = v === 0 ? base : v === yr ? cur : wiRun(v); const s = sooner(r);
      return `<button type="button" class="wi-row${v === yr && yr > 0 ? ' on' : ''}" data-wi="${v}"><span>${v ? `+${money0(v)}` : 'Now'}</span><span>${v ? `+${money0(r.mo)}` : '—'}</span><span>${r.free ? monthLabel(monthKey(r.free)) : '10+ yrs'}</span><b class="${s > 0 ? 'good' : ''}">${v === 0 ? '—' : s == null ? '—' : s > 0 ? `${s} mo` : '0 mo'}</b></button>`; }).join('');
    return `<section class="card" id="whatif" style="gap:10px">${head}
      <div class="wi-flds"><div class="stack" style="gap:6px"><label for="wi-amt">Additional income per year (before tax)</label>${moneyField('wi-amt', yr ? String(yr) : '', 'Additional income per year')}</div>
        <div class="stack" style="gap:6px"><label for="wi-tax">Est. tax rate</label><div class="fld"><input id="wi-tax" inputmode="decimal" autocomplete="off" placeholder="15" value="${wiTaxPct()}" aria-label="Estimated tax rate, percent"><span class="pre" aria-hidden="true">%</span></div></div></div>
        <span class="small">${yr ? `${money0(yr)} − ${wiTaxPct()}% est. tax = ${money0(yr * (1 - wiTaxPct() / 100))} a year → <b>+${money0(wiTake(yr))} a month</b>, received evenly each month and swept to debt on the 1st.` : `Taxed at your estimated rate (${wiTaxPct()}%), then spread evenly over 12 months.`}</span>
      ${result}
      ${chart}
      <div><div class="wi-row head small"><span>Extra / yr</span><span>Take-home / mo</span><span>Debt-free</span><span>Sooner</span></div>${rows}</div>
      <span class="small">Compared with your current forecast (same as Home’s sweeps: keeps your reserve, looks 12 months ahead). Tap a row to try it. This doesn’t change your plan.</span>
    </section>`;
  }
  function bindProgress() {
    const wi = app.querySelector('#wi-amt');
    const setWi = (v) => { const n = Math.max(0, Math.round(Number(String(v).replace(/[^0-9.]/g, '')) || 0)); state.whatIf = { ...state.whatIf, extra: n }; save(); render(true); };
    if (wi) { wi.onchange = () => setWi(wi.value); wi.onkeydown = (e) => { if (e.key === 'Enter') wi.blur(); }; }
    const wt = app.querySelector('#wi-tax');
    if (wt) {
      wt.onchange = () => {
        const raw = String(wt.value).replace(/[^0-9.]/g, ''), n = raw === '' ? 15 : Number(raw);
        if (!Number.isFinite(n) || n >= 100) { toast('Enter a tax rate from 0 to 99%'); wt.value = wiTaxPct(); return; }
        state.whatIf = { ...state.whatIf, tax: round2(n) }; save(); render(true);
      };
      wt.onkeydown = (e) => { if (e.key === 'Enter') wt.blur(); };
    }
    app.querySelectorAll('[data-wi]').forEach((b) => { b.onclick = () => setWi(b.dataset.wi); });
    app.querySelector('[data-newplan]')?.addEventListener('click', async () => {
      const p = makePlan();
      if (!p) return toast('Fill in the cash forecast on Forecast first');
      const ok = await ask({ title: 'Start a new plan?', message: `<p>The plan becomes today’s schedule: debt-free <b>${p.free ? monthLabel(monthKey(p.free), true) : '—'}</b>. Progress and milestones are measured from today. The old plan is replaced.</p>`, ok: 'Start new plan' });
      if (!ok) return;
      state.plan = p;
      if (save()) { toast('New plan saved'); render(true); }
    });
  }

  // Interest: estimates using balance × APR ÷ 12, the same monthly step the balances use.
  const monthInterest = (d, at = todayStr()) => { if (!isOpen(d, at)) return 0; const r = replayDebt(d, at); return round2(Math.max(0, r.bal - promoLeft(r.bs)) * (d.apr || 0) / 1200 + sum(r.bs.filter(isInst).map((b) => b.rem * (Number(b.p.apr) || 0) / 1200))); };
  function interestBetween(debt, from, to) { // interest added at each monthly anniversary in (from, to]
    if (!(debt.apr > 0)) return 0;
    if (debt.paidOff && debt.paidOff <= debt.asOf) return 0;
    const pays = state.entries.filter((e) => e.type === 'payment' && e.debtId === debt.id && e.date > debt.asOf && e.date <= to).sort((a, b) => a.date.localeCompare(b.date));
    const bs = promoBuckets(debt);
    let bal = debt.balance, i = 0, total = 0;
    for (let k = 1; k < 1200; k++) {
      const end = addMonths(debt.asOf, k);
      if (end > to) break;
      if (debt.paidOff && debt.paidOff <= end) break;
      while (i < pays.length && pays[i].date <= end) { promoPay(bs, pays[i].amount, null, bal); bal -= pays[i++].amount; }
      if (bal < 0) bal = 0;
      const it = promoMonth(bs, bal, debt.apr, end); bal += it;
      if (end > from) total += it;
    }
    return total;
  }
  function interestSummary() {
    const t = todayStr();
    const per = state.debts.filter((d) => isOpen(d, t)).map((d) => ({ d, bal: debtBalanceAt(d, t), amt: monthInterest(d, t) })).sort((a, b) => b.amt - a.amt || b.d.apr - a.d.apr);
    const month = round2(sum(per.map((x) => x.amt)));
    const earliest = state.debts.map((d) => d.asOf).sort()[0] || t;
    const dflt = state.plan?.savedAt || earliest;
    const since = validDate(state.interestFrom) && state.interestFrom <= t ? (state.interestFrom < earliest ? earliest : state.interestFrom) : dflt;
    const paid = round2(sum(state.debts.map((d) => interestBetween(d, since, t))));
    const sf = sweepForecast();
    const months = sf ? sf.months.filter((m) => m.date >= t) : [];
    const lastInt = [...months].reverse().find((m) => m.interest > 0.5);
    const toCome = sf ? round2(sum(months.map((m) => m.interest))) : null;
    return { per, month, since, paid, toCome, months, lastInt, earliest, dflt };
  }
  function interestTile() {
    const s = interestSummary();
    return `<a class="tile tile-link" href="#home/interest" aria-label="Interest ${money0(s.month)} a month. Open interest cost"><span class="lbl">Interest</span><span class="v">${money0(s.month)}<span style="font-size:13px;color:var(--muted)"> /mo</span></span><span class="small">≈ ${money0(s.month * 12 / 365)} a day${s.toCome != null ? ` · ${money0(s.toCome)} left on plan` : ''}</span>${expand}</a>`;
  }
  function viewInterest() {
    const s = interestSummary();
    const top = [...s.per].filter((x) => x.amt > 0).sort((a, b) => b.d.apr - a.d.apr)[0];
    const maxAmt = Math.max(1, ...s.per.map((x) => x.amt));
    const rows = s.per.map((x) => `<li class="int-row"><div class="between" style="gap:8px"><span><b style="font-size:14px">${esc(x.d.name)}</b> <span class="small" style="font-size:13px">· ${x.d.apr}% on ${money0(x.bal)}</span></span><b>${x.amt ? money(x.amt) : '$0'}</b></div><div class="int-bar"><div style="width:${(x.amt / maxAmt * 100).toFixed(1)}%"></div></div></li>`).join('');
    let chart = '';
    const ms = s.lastInt ? s.months.slice(0, s.months.indexOf(s.lastInt) + 1).slice(0, 36) : [];
    if (ms.length) {
      const L = 40, R = 318, T = 12, H = 110, top2 = Math.max(...ms.map((m) => m.interest)) * 1.1 || 1;
      const stepV = top2 > 1500 ? 500 : top2 > 600 ? 200 : top2 > 300 ? 100 : 50;
      const bw = (R - L) / ms.length;
      const Yv = (v) => T + H * (1 - v / top2);
      let g = '';
      for (let v = 0; v <= top2; v += stepV) g += `<line x1="${L}" x2="${R}" y1="${Yv(v).toFixed(1)}" y2="${Yv(v).toFixed(1)}" stroke="rgba(255,255,255,.1)"/><text x="${L - 6}" y="${(Yv(v) + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#C9D0F0">$${v}</text>`;
      const bars = ms.map((m, k) => `<rect x="${(L + k * bw + 1).toFixed(1)}" y="${Yv(m.interest).toFixed(1)}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${(H * m.interest / top2).toFixed(1)}" rx="2" fill="#FFB86B"><title>${monthLabel(monthKey(m.date))}: ${money0(m.interest)}</title></rect>`).join('');
      const lab = [[0, 'start'], [Math.floor(ms.length / 2), 'middle'], [ms.length - 1, 'end']].map(([k, a]) => `<text x="${(a === 'start' ? L : a === 'end' ? R : L + k * bw + bw / 2).toFixed(1)}" y="${T + H + 16}" text-anchor="${a}" font-size="10" fill="#C9D0F0">${monthLabel(monthKey(ms[k].date))}</text>`).join('');
      chart = `<section class="card" style="gap:6px"><h2>Monthly interest on the plan</h2><svg viewBox="0 0 326 ${T + H + 24}" width="100%" role="img" aria-label="Monthly interest on the plan falls from ${money0(ms[0].interest)} to ${money0(ms.at(-1).interest)} by ${monthLabel(monthKey(ms.at(-1).date), true)}.">${g}${bars}${lab}</svg><span class="small">Falls as the sweeps clear the debts in your strategy order (${state.strategy === 'snowball' ? 'Snowball' : 'Avalanche: highest APR first'}).</span></section>`;
    }
    return `${homeBack}<header class="page" style="margin-top:-6px"><div class="stack"><h1>Interest cost</h1><span class="sub">Estimates · as of ${fmtDate(todayStr())}</span></div></header>
      <section class="card" style="gap:6px">
        <div class="between" style="align-items:center;gap:10px"><label class="f" for="int-from" style="margin:0">Count interest from</label><div class="fld" style="width:160px;flex:none"><input id="int-from" type="date" value="${s.since}" min="${s.earliest}" max="${todayStr()}"></div></div>
        <div class="row" style="gap:6px;flex-wrap:wrap">${[['plan', 'Plan start', state.plan?.savedAt], ['ytd', 'This year', `${todayStr().slice(0, 4)}-01-01`], ['all', 'All', s.earliest]].filter((x) => x[2]).map(([k, l, d]) => `<button type="button" class="chip" data-intfrom="${d}" aria-pressed="${s.since === (d < s.earliest ? s.earliest : d)}">${l}</button>`).join('')}</div>
        <span class="small" style="font-size:11px">Sets the start of “Paid so far”. Earliest is ${fmtDate(s.earliest)}, your first balance date.</span>
      </section>
      <section class="card light" style="gap:4px"><span class="lbl">Interest this month</span><span class="big">${money0(s.month)}</span><span class="small" style="font-size:13px">About <b style="color:var(--ink)">${money0(s.month * 12 / 365)} a day</b> across ${s.per.filter((x) => x.amt > 0).length} debt${s.per.filter((x) => x.amt > 0).length === 1 ? '' : 's'}.${top ? ` Every $100 paid off ${esc(top.d.name)} saves about ${money(top.d.apr / 12)} a month.` : ''}</span></section>
      <section class="grid2">
        <div class="tile"><span class="lbl">Paid so far</span><span class="v">${money0(s.paid)}</span><span class="small">${fmtDate(s.since)} – today</span></div>
        <div class="tile"><span class="lbl">Still to come</span><span class="v">${s.toCome != null ? money0(s.toCome) : '—'}</span><span class="small">${s.toCome == null ? 'fill in the cash forecast on Forecast' : s.lastInt ? `on the plan · last interest ${monthYear(s.lastInt.date)}` : 'on the plan'}</span></div>
      </section>
      <section class="card" style="gap:0"><div class="between" style="align-items:baseline;margin-bottom:4px"><h2>By debt, this month</h2><span class="small">most first</span></div><ul class="plain">${rows || '<li class="small">No open debts.</li>'}</ul></section>
      ${chart}
      <span class="small">Estimate: balance × APR ÷ 12. Statements use daily balances, so they can differ by a few dollars. “Paid so far” adds up each month’s estimate from your recorded balances and payments.</span>`;
  }

  function bindInterest() {
    const setFrom = (d) => { state.interestFrom = d; if (save()) render(true); };
    const inp = app.querySelector('#int-from');
    if (inp) inp.onchange = () => { if (validDate(inp.value)) setFrom(inp.value); };
    app.querySelectorAll('[data-intfrom]').forEach((b) => b.onclick = () => setFrom(b.dataset.intfrom));
  }

  // Next 14 days: Forecast-on items, card minimums and the suggested paydown.
  function next14() {
    const t = todayStr(), from = addDays(t, -1), to = addDays(t, 13);
    const items = forecastEvents(from, to).map((e) => ({ date: e.date, name: e.name, amount: e.amount, kind: e.amount > 0 ? 'inc' : 'bill', sub: e.amount > 0 ? 'income' : 'bill' }));
    const paidByDue = (d, due) => state.entries.some((e) => e.type === 'payment' && e.debtId === d.id && monthKey(e.date) === monthKey(due) && e.date <= due && e.date >= t);
    for (const m of minsBetween(from, to, state.debts.filter((d) => isOpen(d)))) {
      if (!m.amount || paidByDue(m.debt, m.date)) continue;
      items.push({ date: m.date, name: m.debt.name, amount: -m.amount, kind: 'min', sub: m.debt.autoPay ? 'card minimum · auto-pay' : 'card minimum' });
    }
    const f = cashForecast();
    let pay = null;
    if (fcOk(f) && f.end >= t && f.end <= to && f.available > 0.5) { pay = { date: f.end, amount: f.available }; items.push({ date: f.end, name: 'Paydown', amount: -f.available, kind: 'pay', sub: 'suggested · Forecast' }); }
    const order = { inc: 0, bill: 1, min: 2, pay: 3 };
    items.sort((a, b) => a.date.localeCompare(b.date) || order[a.kind] - order[b.kind]);
    const tin = round2(sum(items.filter((x) => x.amount > 0).map((x) => x.amount)));
    const tout = round2(-sum(items.filter((x) => x.amount < 0 && x.kind !== 'pay').map((x) => x.amount)));
    // running bank balance (bank − revolving card), from the cash forecast's starting balance
    let base = null;
    if (fcOk(f)) {
      const b0 = f.start >= t ? f.start : addDays(t, -1);
      let bal = cashStart() + sum(cashEvents(f.start, b0, f).map((e) => e.amount));
      base = { date: b0, bal };
      for (const x of items) if (x.date > b0) { bal += x.amount; x.bal = bal; }
    }
    return { t, to, items, tin, tout, pay, base };
  }
  function recapCells(n) {
    return `<div class="recaps"><div><span>Coming in</span><b class="good">+${money0(n.tin)}</b></div><div><span>Bills &amp; minimums</span><b>−${money0(n.tout)}</b></div><div><span>${n.pay ? `Paydown ${fmtDate(n.pay.date).slice(0, 5)}` : 'Paydown'}</span><b class="warn">${n.pay ? `−${money0(n.pay.amount)}` : 'none'}</b></div></div>`;
  }
  function next14Tile() {
    const n = next14();
    return `<a class="card tile-link next14" href="#home/next14" aria-label="Next 14 days: ${n.items.length} items. Open the full list">
      <div class="between" style="align-items:baseline"><span class="lbl">Next 14 days</span><span class="small">${fmtDate(n.t).slice(0, 5)} – ${fmtDate(n.to).slice(0, 5)} · ${n.items.length} item${n.items.length === 1 ? '' : 's'}</span></div>
      ${recapCells(n)}${expand}</a>`;
  }
  const DOT14 = { inc: '#7EEBB0', bill: '#C9D0F0', min: '#8FA8FF', pay: '#FFD88A' };
  function viewNext14() {
    const n = next14();
    const dow = (d) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(d + 'T00:00:00').getDay()];
    let last = null;
    const rows = n.items.map((x) => {
      const show = x.date !== last; last = x.date;
      return `<li class="n14-row${n.base ? ' wbal' : ''}${show ? '' : ' same'}"><span class="small" style="line-height:1.2">${show ? `${dow(x.date)}<br>${fmtDate(x.date).slice(0, 5)}` : ''}</span><span class="row" style="gap:8px;min-width:0"><span class="dot" style="background:${DOT14[x.kind]}"></span><span class="stack" style="gap:0;min-width:0"><span class="ell">${esc(x.name)}</span><span class="small" style="font-size:11px">${x.sub}</span></span></span><b class="${x.amount > 0 ? 'good' : x.kind === 'pay' ? 'warn' : ''}">${x.amount > 0 ? '+' : '−'}${money0(Math.abs(x.amount))}</b>${n.base ? `<span class="n14-bal${x.bal != null && x.bal < state.cash.reserve - 0.5 ? ' low' : ''}">${x.bal != null ? money0(x.bal) : '—'}</span>` : ''}</li>`;
    }).join('');
    const key = [['inc', 'Income'], ['bill', 'Bill'], ['min', 'Card minimum'], ['pay', 'Suggested paydown']].map(([k, l]) => `<span class="row" style="gap:5px"><span class="dot" style="background:${DOT14[k]}"></span>${l}</span>`).join('');
    return `${homeBack}<header class="page" style="margin-top:-6px"><div class="stack"><h1>Next 14 days</h1><span class="sub">${fmtDate(n.t).slice(0, 5)} – ${fmtDate(n.to).slice(0, 5)} · your Inputs, card minimums and the suggested paydown</span></div></header>
      <section class="card" style="gap:8px">${recapCells(n)}<div class="between" style="font-size:13px"><span class="small" style="font-size:13px">Net over the 14 days</span><b>${(n.tin - n.tout - (n.pay?.amount || 0)) < 0 ? '−' : ''}${money0(Math.abs(n.tin - n.tout - (n.pay?.amount || 0)))}</b></div></section>
      <section class="card" style="gap:4px"><h2>Upcoming charges &amp; income</h2>
        ${n.base && rows ? `<div class="n14-row wbal n14-head small"><span></span><span>Starting bank balance <span style="font-size:11px">(${fmtDate(n.base.date).slice(0, 5)}, after revolving card)</span></span><span></span><b class="n14-bal">${money0(n.base.bal)}</b></div>
        <div class="n14-row wbal n14-cols lbl"><span>Date</span><span>Item</span><span class="r">Amount</span><span class="r">Bank</span></div>` : ''}
        ${rows ? `<ul class="plain">${rows}</ul>` : '<span class="small">Nothing scheduled. Turn on Forecast for items on Inputs to see them here.</span>'}
        <a class="lnk row" href="#strategy" style="gap:4px;padding-top:4px">Full calendar on Forecast ${NEWCHEV}</a></section>
      <div class="row small" style="gap:12px;flex-wrap:wrap;font-size:11px">${key}</div>`;
  }

  /* ---------- router ---------- */
  // ---- Invest (prototype) ----
  const INV_RATES = [['cons', 'Conservative', 5], ['mod', 'Moderate', 8], ['aggr', 'Aggressive', 11]];
  // Average cash left each month after bills and debt minimums (the monthly model's averages).
  function invAvail() { const m = monthlyModel(); return { amt: Math.max(0, Math.round(m.income - m.expense - totalMin())), m }; }
  const invCfg = () => { state.invest = Object.assign({ monthly: null, rate: 'mod', custom: 8, start: 0 }, state.invest || {}); if (!INV_RATES.some((r) => r[0] === state.invest.rate) && state.invest.rate !== 'custom') state.invest.rate = 'mod'; return state.invest; };
  const invRate = (c) => (c.rate === 'custom' ? Number(c.custom) || 0 : INV_RATES.find((r) => r[0] === c.rate)[2]);
  const invMonths = (a, b) => { const [y1, m1] = a.split('-').map(Number), [y2, m2] = b.split('-').map(Number); return (y2 - y1) * 12 + (m2 - m1); };
  function invGrow(monthly, rate, years, start = 0, startPut = start) {
    const r = rate / 1200; let bal = start; const pts = [[0, startPut, start]]; let put = startPut; const mo = [[Math.round(startPut), Math.round(start)]];
    for (let m = 1; m <= years * 12; m++) { bal = bal * (1 + r) + monthly; put += monthly; mo.push([Math.round(put), Math.round(bal)]); if (m % 12 === 0) pts.push([m / 12, put, bal]); }
    return { bal, put, gain: bal - put, pts, mo };
  }
  function invFree() {
    const t = todayStr(); const sf = sweepForecast();
    if (sf?.free) return sf.free;
    const p = project(); return p.never || p.noPlan ? null : addMonths(t, p.months);
  }
  /* ---- Sample data (prototype) ----
     Replaces everything with made-up data that shows every feature, with ~10 weeks of history.
     The real data is synced first (labelled "Before sample data") and also kept on this device;
     sync is paused while sample data is loaded, so other devices never get it. */
  function sampleData(t = todayStr()) {
    const S = addDaysU(t, -70); // history starts here
    const id = (k) => 'demo_' + k;
    const day = (n) => addDaysU(S, n);
    const debts = [
      { id: id('cc'), name: 'CareCredit', balance: 2400, apr: 26.99, asOf: S, dueDay: 15, minType: '%', minValue: 3, minFloor: 35, autoPay: false,
        promos: [{ id: 'p1', label: 'Vet visit · 6-mo', bal: 600, start: addMonths(t, -5), end: addMonths(t, 1), kind: 'deferred' },
          { id: 'p2', label: 'Dental · 12-mo', bal: 1200, start: addMonths(t, -8), end: addMonths(t, 4), kind: 'deferred' }] },
      { id: id('bofa'), name: 'BOFA Balance Transfer', balance: 12500, apr: 19.24, asOf: S, dueDay: 20, minType: '$', minValue: 250, autoPay: true, autoPaySince: S,
        promos: [{ id: 'p3', label: 'Balance transfer', bal: 12500, start: addMonths(t, -10), end: addMonths(t, 2), kind: 'zero' }] },
      { id: id('summit'), name: 'Summit Rewards Visa', balance: 4800, apr: 24.99, asOf: S, dueDay: 5, minType: '%', minValue: 2, minFloor: 40, autoPay: false },
      { id: id('lake'), name: 'Lakeside Store Card', balance: 1150, apr: 29.99, asOf: S, dueDay: 12, minType: '$', minValue: 40, autoPay: false },
      { id: id('north'), name: 'Northwind Personal Loan', balance: 9600, apr: 11.5, asOf: S, dueDay: 1, minType: '$', minValue: 310, autoPay: true, autoPaySince: S },
      { id: id('harbor'), name: 'Harbor Credit Union', balance: 6200, apr: 13.9, asOf: S, dueDay: 22, minType: '$', minValue: 150, autoPay: true, autoPaySince: S, lastInLine: true },
      { id: id('sparrow'), name: 'Sparrow Student Loan', balance: 14000, apr: 4.5, asOf: S, dueDay: 28, minType: '$', minValue: 165, autoPay: true, autoPaySince: S },
      { id: id('maple'), name: 'Maple Gas Card', balance: 420, apr: 22, asOf: S, dueDay: 8, minType: '$', minValue: 25, autoPay: false, paidOff: day(18) },
    ].map((d) => ({ paidOff: null, minFloor: null, updatedAt: S, promos: [], lastInLine: false, autoPaySince: S, ...d }));
    const rep = (every, o) => ({ every, mode: 'weekday', day: null, weekday: 5, d1: null, d2: null, start: S, ...o });
    const g = (k) => k;
    const categories = [
      { id: 'paycheck', name: 'Other Income', type: 'income', builtin: true, freq: 'once', amount: null, rep: null, groupId: 'g_income' },
      { id: 'c_salary', name: 'Salary', type: 'income', freq: 'recurring', amount: 2650, rep: rep('biweekly', { weekday: 5, start: day(4) }), groupId: 'g_income' },
      { id: 'c_side', name: 'Side gig', type: 'income', freq: 'recurring', amount: 400, rep: rep('monthly', { mode: 'dom', day: 25 }), groupId: 'g_income' },
      { id: 'rent', name: 'Rent', type: 'expense', builtin: true, freq: 'recurring', amount: 1950, rep: rep('monthly', { mode: 'dom', day: 1 }), groupId: g('g_housing') },
      { id: 'car', name: 'Car & Insurance', type: 'expense', builtin: true, freq: 'recurring', amount: 389, rep: rep('monthly', { mode: 'dom', day: 17 }), groupId: 'g_transport' },
      { id: 'phone', name: 'Phone', type: 'expense', builtin: true, freq: 'recurring', amount: 85, rep: rep('monthly', { mode: 'dom', day: 10 }), groupId: 'g_util' },
      { id: 'c_power', name: 'Electric & water', type: 'expense', freq: 'recurring', amount: 160, rep: rep('monthly', { mode: 'dom', day: 14 }), groupId: 'g_util' },
      { id: 'c_net', name: 'Internet', type: 'expense', freq: 'recurring', amount: 70, rep: rep('monthly', { mode: 'dom', day: 19 }), groupId: 'g_util' },
      { id: 'food', name: 'Groceries', type: 'expense', builtin: true, freq: 'recurring', amount: 140, rep: rep('weekly', { weekday: 6 }), groupId: 'g_food' },
      { id: 'gas', name: 'Gas', type: 'expense', builtin: true, freq: 'recurring', amount: 55, rep: rep('weekly', { weekday: 1 }), groupId: 'g_transport' },
      { id: 'c_stream', name: 'Streaming', type: 'expense', freq: 'recurring', amount: 23, rep: rep('monthly', { mode: 'dom', day: 3 }), groupId: 'g_fun' },
      { id: 'misc', name: 'Misc (Entertainment, etc.)', type: 'expense', builtin: true, freq: 'once', amount: null, rep: null, groupId: 'g_fun' },
    ].map((c) => ({ builtin: false, desc: '', forecast: true, ...c }));
    let n = 0;
    const e = (o) => ({ id: 'demo_e' + (n++), description: '', createdAt: Date.now(), forecast: true, ...o });
    const entries = [];
    // Manual payments (cards without auto-pay), plus two extra paydowns
    [['summit', 5, 120], ['lake', 12, 40], ['cc', 15, 75]].forEach(([k, dd, amt]) => {
      for (let m = 0; m < 3; m++) { const d = addMonths(S.slice(0, 8) + String(dd).padStart(2, '0'), m); if (d > S && d <= t) entries.push(e({ type: 'payment', debtId: id(k), amount: amt, date: d })); }
    });
    entries.push(e({ type: 'payment', debtId: id('maple'), amount: 420, date: day(18), description: 'Paid off' }));
    entries.push(e({ type: 'payment', debtId: id('lake'), amount: 500, date: day(32), description: 'Extra paydown' }));
    entries.push(e({ type: 'payment', debtId: id('cc'), amount: 350, date: day(46), description: 'Extra paydown · Vet promo' }));
    // Spending already posted (shows on Home's spending split) and one-time items coming up
    [['misc', 64, 'Concert tickets', -8], ['misc', 38, 'Birthday gift', -3], ['paycheck', 180, 'Sold old bike', -12]].forEach(([c, amt, d, off]) =>
      entries.push(e({ type: c === 'paycheck' ? 'income' : 'expense', categoryId: c, amount: amt, date: addDaysU(t, off), description: d })));
    entries.push(e({ type: 'income', categoryId: null, name: 'Tax refund', groupId: 'g_income', amount: 1240, date: addDaysU(t, 24), description: '' }));
    entries.push(e({ type: 'expense', categoryId: null, name: 'Car registration', groupId: 'g_transport', amount: 310, date: addDaysU(t, 17), description: '' }));
    const snapshots = [0, 14, 28, 42, 56, 70].map((k, i) => ({ date: day(k), bank: [2850, 3420, 2980, 3610, 3150, 3380][i], revolving: [520, 610, 480, 390, 455, 410][i] }));
    return {
      ...defaultState(),
      debts, categories, entries, snapshots,
      groups: DEFAULT_GROUPS.map(([gid, name]) => ({ id: gid, name })),
      strategy: 'avalanche', debtSort: 'apr', setDebtSort: 'name',
      cash: { paydownDate: addDaysU(t, 4), bank: 3380, bankAsOf: t, revolving: 410, revolvingAsOf: t, reserve: 500 },
      invest: { monthly: 250, rate: 'mod', custom: 8, start: 0,
        buys: [['b1', -66, 'VTI', 1000, 268.40, 'Starter'], ['b2', -60, 'VXUS', 300, 63.20, ''], ['b3', -52, 'TSLA', 500, 412.75, ''], ['b4', -36, 'VTI', 250, 271.10, 'Monthly'], ['b5', -30, 'VXUS', 150, 64.05, ''], ['b6', -21, 'AAPL', 400, 231.60, ''], ['b7', -6, 'VTI', 250, 279.85, 'Monthly'], ['b8', -2, 'TSLA', 200, 398.10, 'Dip buy']].map(([bid, off, ticker, amount, price, note]) => ({ id: bid, type: 'buy', date: addDaysU(t, off), ticker, amount, price, note }))
          .concat([{ id: 's1', type: 'sell', date: addDaysU(t, -12), ticker: 'TSLA', shares: 0.5, price: 438.20, amount: 219.10, note: 'Took some profit' }]) },
      interestFrom: S, lastExport: new Date().toISOString(),
    };
  }
  // Rebuild the sample snapshots so each lands close to what the forecast expected (small, realistic misses).
  function sampleSnaps() {
    const s = snapsAsc(); const dev = [0, 45, -80, 30, 120, -25];
    for (let i = 1; i < s.length; i++) { const net = snapExpected(s[i - 1], s[i].date) + dev[i]; s[i].bank = Math.round(net + s[i].revolving); }
    const last = s[s.length - 1]; state.snapshots = s; state.cash.bank = last.bank; state.cash.revolving = last.revolving; state.cash.bankAsOf = state.cash.revolvingAsOf = last.date;
  }
  async function loadSample() {
    const hasSync = !!(sync && sync.repo && sync.token);
    const ok = await ask({ title: 'Load sample data?', message: hasSync
      ? 'First your data is synced and saved as a version labelled <b>“Before sample data”</b>. Then everything on this device is replaced with made-up data. Sync pauses until you tap <b>Restore my data</b>, so your other devices keep your real data.'
      : 'Sync isn’t set up, so a backup file of your data is downloaded first (and a copy is kept on this device). Then everything is replaced with made-up data until you tap <b>Restore my data</b>.', ok: 'Sync & load sample data' });
    if (!ok) return;
    let v = null;
    if (syncOn()) {
      await syncNow(true); // brings in other devices' changes first (asks if both sides changed)
      if (sync.status !== 'ok') { toast('Couldn’t sync, so nothing was changed'); return; }
      try { const r = await readRemote(); if (r && r.sha !== sync.sha) { toast('Your data changed on another device. Try again.'); return; } v = await push(r, 'Before sample data · your data', { beforeDemo: true }); syncDone(); }
      catch (err) { syncFail(err); toast('Couldn’t sync, so nothing was changed'); return; }
    } else exportData();
    demo = { at: new Date().toISOString(), v, backup: JSON.stringify(state) };
    localStorage.setItem(DEMO_KEY, JSON.stringify(demo));
    state = sampleData(); migrate(); sampleSnaps(); save();
    toast(v ? `Your data saved as version ${v} · sample data loaded` : 'Sample data loaded');
    location.hash = '#home'; render();
  }
  async function restoreMine() {
    if (!demo) return;
    const ok = await ask({ title: 'Restore your data?', message: `This removes the sample data and puts back your data from ${esc(whenText(demo.at))}${demo.v ? ` (synced as version ${demo.v})` : ''}. Sync turns back on.`, ok: 'Restore my data' });
    if (!ok) return;
    state = JSON.parse(demo.backup); demo = null; localStorage.removeItem(DEMO_KEY); migrate(); save();
    toast('Your data is back · sync is on'); render(); syncNow(false);
  }
  const demoBanner = () => (demo ? `<div class="banner demo" role="note"><span><b>Sample data</b> · nothing here is real. Sync is paused.</span><button class="btn" data-mine>Restore my data</button></div>` : '');
  function sampleCard() {
    return demo ? `<section class="card" id="sample-card"><div class="between"><h2>Sample data</h2><span class="tag goldbg">ON</span></div>
        <span class="small">Made-up data loaded ${esc(whenText(demo.at))}. Sync is paused so your other devices keep your real data.</span>
        <button class="btn block" data-mine>Restore my data</button></section>`
      : `<section class="card" id="sample-card"><h2>Try sample data</h2>
        <span class="small">See every feature with made-up debts, bills and 2+ months of history. Your data is synced first (or downloaded if sync is off) and comes back with one tap.</span>
        <button class="btn2 block" data-sample>Load sample data</button></section>`;
  }
  document.addEventListener('click', (ev) => { if (ev.target.closest('[data-mine]')) restoreMine(); else if (ev.target.closest('[data-sample]')) loadSample(); });
  // Market data key: kept in its own localStorage entry, so it is never synced or exported.
  const MD_KEY = 'debtPaydown.mdkey', MD_PROV = 'debtPaydown.mdprov';
  async function testMarketKey(prov, key) {
    const url = prov === 'alphavantage'
      ? `https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=IBM&apikey=${encodeURIComponent(key)}`
      : `https://api.twelvedata.com/quote?symbol=AAPL&apikey=${encodeURIComponent(key)}`;
    const r = await fetch(url, { cache: 'no-store' }); const j = await r.json();
    if (prov === 'alphavantage') return j['Global Quote'] && Object.keys(j['Global Quote']).length ? '' : (j['Error Message'] || j.Information || j.Note || 'The key was not accepted');
    return j.status === 'error' || j.code ? (j.message || 'The key was not accepted') : '';
  }
  function bindMarketCard() {
    const q = (s) => app.querySelector(s); if (!q('#mkt-card')) return;
    const vals = () => ({ prov: q('#mk-prov').value, key: q('#mk-key').value.trim() });
    q('[data-mksave]').onclick = () => {
      const { prov, key } = vals();
      if (key) { localStorage.setItem(MD_KEY, key); localStorage.setItem(MD_PROV, prov); toast('Market data key saved on this device'); }
      else { localStorage.removeItem(MD_KEY); toast('Market data key removed'); }
      render(true);
    };
    q('[data-tkdl]').onclick = async () => {
      const prov = localStorage.getItem(MD_PROV) || 'twelvedata', key = localStorage.getItem(MD_KEY);
      if (!key) return toast('Save your API key first');
      const b = q('[data-tkdl]'); b.disabled = true; b.textContent = 'Downloading…';
      try { const n = await downloadTickers(prov, key); toast(`Ticker list saved · ${n.toLocaleString()} tickers`); render(true); }
      catch (err) { toast(`Couldn’t download the ticker list: ${err.message || 'check your connection'}`); b.disabled = false; b.textContent = 'Download'; }
    };
    q('[data-mktest]').onclick = async () => {
      const { prov, key } = vals(); if (!key) return toast('Paste your API key first');
      const b = q('[data-mktest]'); b.disabled = true; b.textContent = 'Testing…';
      try { const err = await testMarketKey(prov, key); toast(err ? `Key didn’t work: ${err}` : 'Key works ✓ Tap Save key to keep it'); }
      catch { toast('Couldn’t reach the market data service. Check your connection.'); }
      finally { b.disabled = false; b.textContent = 'Test key'; }
    };
  }
  function marketCard() {
    const k = localStorage.getItem(MD_KEY) || '';
    return `<section class="card" id="mkt-card">
      <div class="between"><h2>Market data API key</h2><span class="tag${k ? ' onbg' : ''}">${k ? 'Saved' : 'Not set'}</span></div>
      <span class="small">Lets Invest look up tickers and fetch daily closing prices when you tap <b>Sync market data</b>. Only ticker symbols are sent, never your amounts or debts.</span>
      <div class="tipbox" style="margin:0"><b>Recommended: Twelve Data.</b> The free plan includes ticker search and daily price history and works right from this app. Sign up at twelvedata.com, then copy your API key from the dashboard.</div>
      <div class="stack" style="gap:6px"><label class="f" for="mk-prov">Provider</label><div class="fld"><select id="mk-prov">${[['twelvedata', 'Twelve Data (recommended)'], ['alphavantage', 'Alpha Vantage']].map(([v, l]) => `<option value="${v}"${(localStorage.getItem(MD_PROV) || 'twelvedata') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div></div>
      <div class="stack" style="gap:6px"><label class="f" for="mk-key">API key</label><div class="fld"><input id="mk-key" type="password" placeholder="Paste your API key" value="${esc(k)}">${EYE}</div><span class="small">Stored only on this device. Not synced or included in exports.</span></div>
      <div class="seg"><button class="btn2" data-mktest>Test key</button><button class="btn" data-mksave>Save key</button></div>
      ${(() => { const d = tkDict(); return `<div class="between tk-status"><span class="stack" style="gap:2px"><b style="font-size:14px">Ticker list</b><span class="small">${d ? `${d.list.length.toLocaleString()} tickers · updated ${fmtDate(ymd(new Date(d.at)))} · on this device only` : 'Not downloaded yet. Lets Buy and Sell search tickers and company names.'}</span></span><button class="btn2" data-tkdl ${k ? '' : 'disabled'} style="min-height:36px;padding:0 12px;font-size:13px;flex:none">${d ? 'Update' : 'Download'}</button></div>`; })()}
    </section>`;
  }
  const INV_CUTOFF = 7; // When to consider investing: debts above this APR are paid off first
  const INV_TABS = [['mine', 'Your investments'], ['plan', 'Build a plan']];
  function invSeg(c) {
    return `<div class="segbox inv-seg" role="group" aria-label="Yearly growth estimate">${INV_RATES.map(([k, l, r]) => `<button type="button" aria-pressed="${c.rate === k}" data-irate="${k}">${l}<br><span style="font-weight:400;font-size:11px">~${r}%/yr</span></button>`).join('')}<button type="button" aria-pressed="${c.rate === 'custom'}" data-irate="custom">Custom<br><span style="font-weight:400;font-size:11px">${c.custom}%/yr</span></button></div>${c.rate === 'custom' ? `
      <div class="inv-custom"><label class="small" style="font-weight:700">Custom yearly growth</label><div class="fld"><input data-icustom inputmode="decimal" value="${c.custom}" aria-label="Custom yearly growth percent"><span class="post" aria-hidden="true">%</span></div><span class="small">−20% to 30%</span></div>` : ''}`;
  }
  // Stacked "put in" vs growth chart for an invGrow() result over `yrs` years.
  // Growth chart with a draggable year line: markers where it meets the top of the growth (total value) and
  // put-in (invested) areas, each with a call-out. The slider under it does the same from the keyboard.
  const IC = { W: 330, H: 150, top: 10 };
  function invChart(g, yrs, note) {
    const X = (y) => 10 + (y / yrs) * (IC.W - 10), max = g.bal || 1, Y = (v) => IC.top + IC.H - (v / max) * IC.H;
    const area = (i) => `M${X(0)},${Y(0)} ` + g.pts.map((p) => `L${X(p[0])},${Y(p[i])}`).join(' ') + ` L${X(yrs)},${Y(0)} Z`;
    const n = yrs * 12;
    return `<div class="inv-ch" data-yrs="${yrs}" data-max="${max}" data-mo='${JSON.stringify(g.mo)}'>
        <div class="inv-ch-read" aria-live="polite"></div>
        <svg viewBox="0 0 340 185" width="100%" role="img" aria-label="${esc(note)}">
          <g stroke="rgba(255,255,255,.12)"><line x1="10" y1="10" x2="330" y2="10"/><line x1="10" y1="85" x2="330" y2="85"/><line x1="10" y1="160" x2="330" y2="160"/></g>
          <path d="${area(2)}" fill="#4CC38A" opacity=".85"/><path d="${area(1)}" fill="#7C8CF8"/>
          <g fill="#C9D0F0" font-size="10">${[0, 5, 10, 15].filter((y) => y <= yrs).map((y) => `<text x="${X(y)}" y="176" text-anchor="${y ? (y === yrs ? 'end' : 'middle') : 'start'}">${y ? 'Yr ' + y : 'Now'}</text>`).join('')}</g>
          <g class="ch-scrub">
            <line class="ch-line" y1="6" y2="160" stroke="#fff" stroke-width="1.5" stroke-dasharray="3 3"/>
            <g class="ch-tot"><rect rx="4" height="17" fill="#1E7A52"/><text font-size="10.5" font-weight="900" fill="#fff"></text></g>
            <g class="ch-put"><rect rx="4" height="17" fill="#3F4FC4"/><text font-size="10.5" font-weight="900" fill="#fff"></text></g>
            <circle class="ch-dot-tot" r="5" fill="#4CC38A" stroke="#fff" stroke-width="2"/>
            <circle class="ch-dot-put" r="5" fill="#7C8CF8" stroke="#fff" stroke-width="2"/>
          </g>
          <rect class="ch-hit" x="0" y="0" width="340" height="168" fill="transparent"/>
        </svg>
        <input class="inv-ch-range" type="range" min="0" max="${n}" step="1" value="${n}" aria-label="Pick a point in time">
        <div class="row small" style="gap:14px;flex-wrap:wrap"><span class="row" style="gap:6px"><span style="width:12px;height:12px;border-radius:3px;background:#7C8CF8"></span>Money you put in</span><span class="row" style="gap:6px"><span style="width:12px;height:12px;border-radius:3px;background:#4CC38A"></span>Growth</span><span style="margin-left:auto">Drag the line to explore</span></div>
      </div>`;
  }
  function bindInvCharts(root) {
    root.querySelectorAll('.inv-ch').forEach((el) => {
      const yrs = Number(el.dataset.yrs), max = Number(el.dataset.max), mo = JSON.parse(el.dataset.mo), n = yrs * 12;
      const X = (m) => 10 + (m / n) * (IC.W - 10), Y = (v) => IC.top + IC.H - (v / max) * IC.H;
      const svg = el.querySelector('svg'), range = el.querySelector('.inv-ch-range'), q = (s) => el.querySelector(s);
      const label = (sel, x, y, txt) => {
        const g = q(sel), t = g.querySelector('text'), r = g.querySelector('rect');
        t.textContent = txt; const w = txt.length * 5.9 + 10; const left = x > 200;
        const bx = Math.max(2, Math.min(338 - w, left ? x - w - 9 : x + 9)), by = Math.max(0, Math.min(150, y - 8.5));
        r.setAttribute('x', bx); r.setAttribute('y', by); r.setAttribute('width', w); t.setAttribute('x', bx + 5); t.setAttribute('y', by + 12.5);
        return by;
      };
      const set = (m) => {
        m = Math.max(0, Math.min(n, Math.round(m))); const [put, bal] = mo[m]; const x = X(m);
        q('.ch-line').setAttribute('x1', x); q('.ch-line').setAttribute('x2', x);
        const yt = Y(bal), yp = Y(put);
        q('.ch-dot-tot').setAttribute('cx', x); q('.ch-dot-tot').setAttribute('cy', yt);
        q('.ch-dot-put').setAttribute('cx', x); q('.ch-dot-put').setAttribute('cy', yp);
        // keep the two call-outs apart: total above, invested below when they'd overlap
        const close = yp - yt < 20;
        label('.ch-tot', x, close ? Math.min(yt, yp) - 11 : yt, `${money0(bal)} total`);
        label('.ch-put', x, close ? Math.max(yt, yp) + 11 : yp, `${money0(put)} invested`);
        const when = m ? monthLabel(monthKey(addMonths(todayStr(), m)), true) : 'Today';
        const yy = Math.floor(m / 12), mm = m % 12;
        q('.inv-ch-read').innerHTML = `<b>${when}</b> <span class="small">${m ? `· ${yy ? `${yy} yr` : ''}${yy && mm ? ' ' : ''}${mm ? `${mm} mo` : ''} from now` : ''}</span><span class="inv-ch-nums"><span>Total <b class="inv-gain">${money0(bal)}</b></span><span>Invested <b>${money0(put)}</b></span><span>Growth <b>${bal - put >= 0 ? '+' : '−'}${money0(Math.abs(bal - put))}</b></span></span>`;
        range.value = m; range.setAttribute('value', m);
      };
      const fromEvent = (ev) => { const r = svg.getBoundingClientRect(); const vx = (ev.clientX - r.left) / r.width * 340; return (vx - 10) / (IC.W - 10) * n; };
      let drag = false;
      const hit = q('.ch-hit');
      hit.addEventListener('pointerdown', (ev) => { drag = true; hit.setPointerCapture(ev.pointerId); set(fromEvent(ev)); });
      hit.addEventListener('pointermove', (ev) => { if (drag) set(fromEvent(ev)); });
      hit.addEventListener('pointerup', () => { drag = false; });
      hit.addEventListener('pointercancel', () => { drag = false; });
      range.addEventListener('input', () => set(Number(range.value)));
      set(n);
    });
  }
  /* Investment register: buys and sells. A buy stores amount + price (shares = amount / price);
     a sell stores shares + price (amount = shares × price). Realized gains use average cost. */
  const TK_KEY = 'debtPaydown.tickers'; // ticker dictionary, on this device only: { at, prov, list: [[symbol, name], …] }
  const tkDict = () => { try { return JSON.parse(localStorage.getItem(TK_KEY) || 'null'); } catch { return null; } };
  const txShares = (b) => (b.type === 'sell' ? Number(b.shares) || 0 : b.price > 0 ? b.amount / b.price : 0);
  const fmtShares = (n) => (n >= 100 ? n.toFixed(1) : n.toFixed(3));
  // Shares held per ticker on `at` (after that day's transactions), leaving out transaction `skipId`.
  function heldOn(c, ticker, at, skipId) {
    return sum((c.buys || []).filter((b) => b.ticker === ticker && b.date <= at && b.id !== skipId).map((b) => (b.type === 'sell' ? -1 : 1) * txShares(b)));
  }
  // Walk the register oldest first: holdings by ticker, average cost and realized gain per sell.
  function invLedger(c) {
    const pos = {}; const realized = {};
    [...(c.buys || [])].sort((x, y) => x.date.localeCompare(y.date) || (x.type === 'sell') - (y.type === 'sell')).forEach((b) => {
      const p = pos[b.ticker] || (pos[b.ticker] = { shares: 0, cost: 0 });
      if (b.type === 'sell') {
        const avg = p.shares > 0 ? p.cost / p.shares : 0; const s = Math.min(txShares(b), p.shares);
        realized[b.id] = { gain: (b.price - avg) * s, avg };
        p.cost -= avg * s; p.shares -= s;
      } else { p.shares += txShares(b); p.cost += b.amount; }
    });
    return { pos, realized };
  }
  // Saved market prices are kept only for tickers still in the register.
  function pruneInvest(c) {
    if (!c.prices) return;
    const keep = new Set((c.buys || []).map((b) => b.ticker));
    Object.keys(c.prices).forEach((tk) => { if (!keep.has(tk)) delete c.prices[tk]; });
  }
  function invHoldings(rate) {
    const c = invCfg(); const t = todayStr(); const buys = (c.buys || []).slice().sort((x, y) => y.date.localeCompare(x.date) || String(y.id).localeCompare(String(x.id)));
    const grow = (amt, d, r = rate) => amt * Math.pow(1 + r / 100, Math.max(0, (new Date(t) - new Date(d)) / 864e5) / 365);
    const val = (b, r = rate) => (b.type === 'sell' ? -1 : 1) * grow(b.amount, b.date, r);
    const L = invLedger(c);
    return { buys, val, L, put: sum(buys.map((b) => (b.type === 'sell' ? -1 : 1) * b.amount)), now: sum(buys.map((b) => val(b))), realized: sum(Object.values(L.realized).map((x) => x.gain)) };
  }
  const invRow = (b, h) => {
    const sell = b.type === 'sell'; const v = h.val(b); const r = h.L.realized[b.id]; const lc = !sell && b.price > 0 ? lastClose(invCfg(), b.ticker) : null; const mv = lc ? txShares(b) * lc.close : null;
    return `<tr class="tx" data-tx="${b.id}"><td>${fmtShort(b.date)}</td><td><b>${esc(b.ticker || '—')}</b>${sell ? ' <span class="tag sell">SELL</span>' : ''}</td><td class="${sell ? 'neg' : ''}">${sell ? '−' : ''}${money(b.amount)}</td><td>${b.price ? money(b.price) : '—'}${b.priceAuto ? '<span class="tag auto" title="Filled in from that day’s close">close</span>' : ''}</td><td>${txShares(b) ? fmtShares(txShares(b)) : '—'}</td></tr>
      <tr class="sub" data-tx="${b.id}"><td colspan="5"><span class="small">${b.note ? esc(b.note) + ' · ' : ''}${sell && r ? `realized <span class="${r.gain >= 0 ? 'inv-gain' : 'neg'}">${r.gain >= 0 ? '+' : '−'}${money(Math.abs(r.gain))}</span> vs avg cost ${money(r.avg)}` : mv != null ? `now ${money(mv)} <span class="${mv >= b.amount ? 'inv-gain' : 'neg'}">(${sgn(mv - b.amount)})</span>` : `benchmark today ${money(v)} <span class="inv-gain">(+${money(v - b.amount)})</span>`}</span></td></tr>`;
  };
  const invLogHead = '<table class="inv-log"><thead><tr><th>Date</th><th>Ticker</th><th>Amount</th><th>Price / sh</th><th>Shares</th></tr></thead><tbody>';
  function invTracker(rate) {
    const h = invHoldings(rate); const c = invCfg(); const m = invMarket(c);
    const key = !!localStorage.getItem(MD_KEY); const bench = h.now - h.put; const real = m.unreal + m.realized;
    const lastSync = c.pricesAt ? new Date(c.pricesAt) : null;
    const tks = [...new Set((c.buys || []).map((b) => b.ticker))];
    const boxes = !h.buys.length ? '' : m.live
      ? `<div class="inv-sum"><div><span class="small">Put in (net)</span><b>${money0(h.put)}</b></div><div><span class="small">Market value</span><b>${money0(m.value)}</b></div><div><span class="small">Gain / loss</span><b class="${real >= 0 ? 'inv-gain' : 'neg'}">${sgn(real)}</b></div></div>
      <span class="small inv-explain"><b>Market value</b> = shares you hold × the ${fmtDate(m.asOf).slice(0, 5)} closing price. <b>Gain / loss</b> = market value + what you got from sells − what you bought${m.realized ? ` (includes ${sgn(m.realized)} realized)` : ''}. Benchmark at ~${rate}%: ${money0(h.now)} · ${Math.abs(m.value - h.now) < Math.max(5, h.now * 0.005) ? 'you’re about even with it' : `you’re <b class="${h.now <= m.value ? 'inv-gain' : 'neg'}">${h.now <= m.value ? 'ahead' : 'behind'} by ${money0(Math.abs(m.value - h.now))}</b>`}.</span>`
      : `<div class="inv-sum"><div><span class="small">Put in (net)</span><b>${money0(h.put)}</b></div><div><span class="small">Benchmark value</span><b>${money0(h.now)}</b></div><div><span class="small">Assumed gain</span><b class="${bench >= 0 ? 'inv-gain' : 'bad'}">${sgn(bench)}</b></div></div>
      <span class="small inv-explain"><b>Put in</b> = your buys minus your sells. <b>Benchmark value</b> = each buy grown at ~${rate}% a year from its date (less sells). <b>Assumed gain</b> = the difference. Tap <b>Sync market data</b> to switch these to your real value and gain.</span>`;
    return `<section class="card" id="inv-track">
      <div class="head"><h2>Your investments</h2><span class="small">${m.live ? `${fmtDate(m.asOf).slice(0, 5)} close` : `benchmark ~${rate}%/yr`}</span></div>
      ${boxes}
      ${!m.live && m.L && Object.keys(m.L.realized).length ? `<span class="small">Realized from sells: <b class="${m.realized >= 0 ? 'inv-gain' : 'neg'}">${sgn(m.realized)}</b></span>` : ''}
      <div class="inv-bs"><button class="btn-buy" data-txnew="buy">+ Buy</button><button class="btn-sell" data-txnew="sell" ${Object.values(m.L.pos).some((p) => p.shares > 0.0001) ? '' : 'disabled'}>− Sell</button></div>
      <button class="btn block" data-imkt ${key && tks.length && !mktBusy ? '' : 'disabled'}>${mktBusy ? 'Syncing…' : 'Sync market data'}</button>
      <span class="small" id="imkt-note" style="margin-top:-4px">${!key ? 'Add a market data API key in <a href="#settings">Settings → Sync</a> to fetch daily closing prices.' : !tks.length ? 'Log a buy first, then sync to fetch its prices.' : lastSync ? `Last synced ${fmtDate(ymd(lastSync)).slice(0, 5)} ${lastSync.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · ${tks.length} ticker${tks.length > 1 ? 's' : ''}${m.missing ? ` · ${m.missing} without prices yet` : ''}. Only ticker symbols are sent.` : `Fetches daily closes for ${tks.map(esc).join(', ')} since your first purchase. Only ticker symbols are sent.`}</span>
      ${h.buys.length ? `<div class="stack" id="inv-recent" style="gap:4px"><div class="between"><h3 style="margin:6px 0 0;font-size:15px">Recent transactions</h3><span class="small">latest ${Math.min(5, h.buys.length)} of ${h.buys.length} · tap to edit</span></div>
      ${invLogHead}${h.buys.slice(0, 5).map((b) => invRow(b, h)).join('')}</tbody></table>
      ${h.buys.length > 5 ? `<button class="btn2 block" data-iall>See all ${h.buys.length} transactions</button>` : ''}</div>` : '<span class="small">Tap Buy to log your first purchase: ticker, date, amount and the price per share you paid.</span>'}
    </section>`;
  }
  function openAllTx() {
    const rate = invRate(invCfg()); const h = invHoldings(rate);
    const close = openLayer(`
      <div class="overlay sheet-wrap" data-bg>
        <div class="sheet dark" role="dialog" aria-modal="true" aria-labelledby="tx-t">
          <div class="grab" aria-hidden="true"></div>
          <div class="between"><h2 id="tx-t" style="margin:0;font-size:20px;font-weight:900">All transactions</h2><span class="small">${h.buys.length} · ${money0(h.put)} net put in · tap to edit</span></div>
          ${invLogHead}${h.buys.map((b) => invRow(b, h)).join('')}</tbody></table>
          <span class="small">Benchmark = what each purchase would be worth at ~${rate}% a year since its date. Realized = sale price vs your average cost.</span>
          <button class="btn block" data-txclose>Done</button>
        </div>
      </div>`);
    layer.querySelector('[data-bg]').onclick = (ev) => { if (ev.target.hasAttribute('data-bg')) close(); };
    layer.querySelector('[data-txclose]').onclick = close;
    layer.querySelectorAll('[data-tx]').forEach((r) => { r.onclick = () => { close(); openTx(null, r.dataset.tx); }; });
  }
  // Buy / sell sheet. kind = 'buy' | 'sell' for a new one, or id to edit an existing transaction.
  function openTx(kind, id) {
    const c = invCfg(); const t = todayStr();
    const ex = id ? (c.buys || []).find((b) => b.id === id) : null;
    const sell = (ex ? ex.type : kind) === 'sell';
    const f = ex ? { ticker: ex.ticker || '', date: ex.date, amount: ex.amount, shares: ex.type === 'sell' ? ex.shares : '', price: ex.price || '', note: ex.note || '' } : { ticker: '', date: t, amount: '', shares: '', price: '', note: '' };
    const dict = tkDict();
    const held = Object.entries(invLedger(c).pos).filter(([, p]) => p.shares > 0.0001).map(([tk]) => tk);
    const close = openLayer(`
      <div class="overlay sheet-wrap" data-bg>
        <div class="sheet dark" role="dialog" aria-modal="true" aria-labelledby="txs-t">
          <div class="grab" aria-hidden="true"></div>
          <div class="between"><h2 id="txs-t" style="margin:0;font-size:20px;font-weight:900">${ex ? 'Edit ' : ''}${sell ? 'Sell' : 'Buy'}</h2><span class="tag ${sell ? 'sell' : 'buy'}">${sell ? 'SELL' : 'BUY'}</span></div>
          <div class="stack" style="gap:6px"><label class="f" for="tx-tk">Ticker</label><div class="fld"><input id="tx-tk" autocomplete="off" autocapitalize="characters" placeholder="${dict ? 'Search ticker or company' : 'e.g. TSLA'}" value="${esc(f.ticker)}"></div>
            <ul class="tk-list" id="tx-sug" hidden></ul><span class="small" id="tx-tkn"></span></div>
          ${sell && held.length ? `<div class="row" style="gap:6px;flex-wrap:wrap">${held.map((tk) => `<button type="button" class="chip tk-chip" data-pick="${tk}">${esc(tk)}</button>`).join('')}</div>` : ''}
          <div class="stack" style="gap:6px"><label class="f" for="tx-d">Date</label><div class="fld"><input id="tx-d" type="date" value="${f.date}"></div></div>
          <div class="grid2" style="gap:8px">
            ${sell ? `<div class="stack" style="gap:6px"><label class="f" for="tx-sh">Shares sold</label><div class="fld"><input id="tx-sh" inputmode="decimal" placeholder="0" value="${f.shares}"></div></div>`
              : `<div class="stack" style="gap:6px"><label class="f" for="tx-a">Amount</label><div class="fld"><span class="pre" aria-hidden="true">$</span><input id="tx-a" inputmode="decimal" placeholder="0.00" value="${f.amount}"></div></div>`}
            <div class="stack" style="gap:6px"><label class="f" for="tx-p">Price / share</label><div class="fld"><span class="pre" aria-hidden="true">$</span><input id="tx-p" inputmode="decimal" placeholder="0.00" value="${f.price}"></div></div>
          </div>
          <div class="tx-calc" id="tx-calc"></div>
          <div class="stack" style="gap:6px"><label class="f" for="tx-n">Note (optional)</label><div class="fld"><input id="tx-n" maxlength="40" value="${esc(f.note)}"></div></div>
          <button class="${sell ? 'btn-sell' : 'btn-buy'} block" data-txsave>${ex ? 'Save changes' : sell ? 'Record sell' : 'Record buy'}</button>
          <div class="seg"><button class="btn2" data-txcancel>Cancel</button>${ex ? '<button class="btn-danger" data-txdel>Delete</button>' : ''}</div>
        </div>
      </div>`);
    const q = (s) => layer.querySelector(s);
    const num = (s) => { const el = q(s); if (!el) return NaN; const v = parseMoney(el.value); return el.value.trim() === '' ? NaN : v; };
    const name = (tk) => dict?.list.find((x) => x[0] === tk)?.[1];
    const calc = () => {
      const tk = q('#tx-tk').value.trim().toUpperCase(), d = q('#tx-d').value, p = num('#tx-p');
      const nm = name(tk);
      const typing = !q('#tx-sug').hidden;
      q('#tx-tkn').innerHTML = !tk ? '' : nm ? `<span class="inv-gain">✓</span> ${esc(nm)}` : dict && !typing ? `<span class="neg">Not in the ticker list.</span> Check the symbol.` : '';
      let html = '';
      if (sell) {
        const have = tk && validDate(d) ? heldOn(c, tk, d, ex?.id) : 0, s = num('#tx-sh');
        const L = invLedger({ buys: (c.buys || []).filter((b) => b.id !== ex?.id && b.date <= d) }).pos[tk];
        const avg = L && L.shares > 0 ? L.cost / L.shares : 0;
        html = tk ? `<span>You hold <b>${fmtShares(have)}</b> ${esc(tk)} shares on ${fmtDate(d).slice(0, 5)}${avg ? ` · avg cost ${money(avg)}` : ''}</span>` : '<span>Pick a ticker you own.</span>';
        if (s > 0 && p > 0) html += `<span>Sale ${money(s * p)}${avg ? ` · realized <b class="${(p - avg) >= 0 ? 'inv-gain' : 'neg'}">${p - avg >= 0 ? '+' : '−'}${money(Math.abs((p - avg) * s))}</b>` : ''}</span>`;
        if (s > have + 0.0001) html += '<span class="neg">That’s more shares than you hold on that date.</span>';
      } else {
        const a = num('#tx-a');
        if (a > 0 && p > 0) html = `<span>= <b>${fmtShares(a / p)}</b> shares</span>`;
        else if (a > 0) html = '<span>Leave price blank and it fills in from that day’s close once market data is synced.</span>';
      }
      q('#tx-calc').innerHTML = html;
    };
    const sug = () => {
      const v = q('#tx-tk').value.trim().toLowerCase(), ul = q('#tx-sug');
      if (!dict || v.length < 1) { ul.hidden = true; return calc(); }
      const m = dict.list.filter(([s, n]) => s.toLowerCase().startsWith(v)).concat(dict.list.filter(([s, n]) => !s.toLowerCase().startsWith(v) && n.toLowerCase().includes(v))).slice(0, 6);
      ul.innerHTML = m.map(([s, n]) => `<li><button type="button" data-pick="${esc(s)}"><b>${esc(s)}</b><span>${esc(n)}</span></button></li>`).join('');
      ul.hidden = !m.length || (m.length === 1 && m[0][0].toLowerCase() === v);
      ul.querySelectorAll('[data-pick]').forEach((b) => { b.onclick = () => pick(b.dataset.pick); });
      calc();
    };
    const pick = (s) => { q('#tx-tk').value = s; q('#tx-sug').hidden = true; calc(); };
    layer.querySelectorAll('.tk-chip').forEach((b) => { b.onclick = () => pick(b.dataset.pick); });
    q('#tx-tk').oninput = sug;
    ['#tx-d', '#tx-a', '#tx-sh', '#tx-p'].forEach((s) => { const el = q(s); if (el) el.oninput = calc; });
    calc();
    q('[data-bg]').onclick = (ev) => { if (ev.target.hasAttribute('data-bg')) close(); };
    q('[data-txcancel]').onclick = close;
    q('[data-txdel]')?.addEventListener('click', async () => {
      const rest = c.buys.filter((b) => b.id !== ex.id);
      const short = rest.filter((b) => b.type === 'sell').find((s) => heldOn({ buys: rest }, s.ticker, s.date) < -0.0001);
      if (short) return toast(`Can’t delete: your ${short.ticker} sell on ${fmtDate(short.date)} needs these shares. Delete or edit that sell first.`);
      const ok = await ask({ title: 'Delete this transaction?', message: `${esc(ex.ticker)} ${sell ? 'sell' : 'buy'} on ${fmtDate(ex.date)} for ${money(ex.amount)}.`, ok: 'Delete', danger: true });
      if (!ok) return;
      c.buys = rest; pruneInvest(c); save(); close(); toast('Transaction deleted'); render(true);
    });
    q('[data-txsave]').onclick = () => {
      const tk = q('#tx-tk').value.trim().toUpperCase(), d = q('#tx-d').value, p = num('#tx-p'), note = q('#tx-n').value.trim();
      if (!tk) return toast('Enter a ticker');
      if (!validDate(d)) return toast('Enter a date');
      let rec;
      if (sell) {
        const s = num('#tx-sh');
        if (!(s > 0)) return toast('Enter the shares sold');
        if (!(p > 0)) return toast('Enter the sale price per share');
        if (s > heldOn(c, tk, d, ex?.id) + 0.0001) return toast(`You hold fewer ${tk} shares than that on ${fmtDate(d)}`);
        rec = { type: 'sell', ticker: tk, date: d, shares: s, price: p, amount: round2(s * p), note };
      } else {
        const a = num('#tx-a');
        if (!(a > 0)) return toast('Enter the amount');
        rec = { type: 'buy', ticker: tk, date: d, amount: a, price: p > 0 ? p : null, note };
      }
      // A buy edited later must not leave an existing sell short of shares.
      const after = (c.buys || []).map((b) => (b.id === ex?.id ? { ...b, ...rec } : b)).concat(ex ? [] : [{ id: '_new', ...rec }]);
      const short = after.filter((b) => b.type === 'sell').find((s) => heldOn({ buys: after }, s.ticker, s.date) < -0.0001);
      if (short) return toast(`That would leave your ${short.ticker} sell on ${fmtDate(short.date)} without enough shares`);
      if (!sell) { rec.priceAuto = false; if (!(rec.price > 0)) { const x = closeOn(c, tk, d); if (x) { rec.price = round2(x.close); rec.priceAuto = true; } } }
      if (ex) Object.assign(ex, rec); else (c.buys = c.buys || []).push({ id: uid(), ...rec });
      pruneInvest(c); save(); close(); toast(ex ? 'Transaction updated' : sell ? 'Sell recorded' : 'Buy recorded'); render(true);
    };
  }
  // Ticker dictionary: downloaded with the user's key, kept on this device, refreshed about monthly.
  async function downloadTickers(prov, key) {
    let list = [];
    if (prov === 'alphavantage') {
      const txt = await (await fetch(`https://www.alphavantage.co/query?function=LISTING_STATUS&apikey=${encodeURIComponent(key)}`)).text();
      list = txt.split('\n').slice(1).map((l) => l.split(',')).filter((r) => r[0] && r[1]).map((r) => [r[0].trim(), r[1].trim()]);
    } else {
      for (const ep of ['stocks?country=United%20States', 'etfs?country=United%20States']) {
        const j = await (await fetch(`https://api.twelvedata.com/${ep}&apikey=${encodeURIComponent(key)}`)).json();
        if (j.status === 'error') throw new Error(j.message || 'The key was not accepted');
        (j.data || []).forEach((r) => list.push([r.symbol, r.name]));
      }
    }
    const seen = new Set(); list = list.filter(([s]) => s && !seen.has(s) && seen.add(s)).sort((a, b) => a[0].localeCompare(b[0]));
    if (!list.length) throw new Error('No tickers came back');
    localStorage.setItem(TK_KEY, JSON.stringify({ at: new Date().toISOString(), prov, list }));
    return list.length;
  }
  /* Market data: daily closes per ticker, kept in the synced data as c.prices[ticker] = { last, d: { date: close } }
     (last = the latest close saved). Each sync re-fetches from that day, so a close fetched mid-day is replaced. Only tickers in the register are fetched and kept (see pruneInvest). */
  const pxDates = (c, tk) => Object.keys(c.prices?.[tk]?.d || {}).sort();
  // Close on `date`, or the last close before it (weekends, holidays), once the data reaches that date.
  function closeOn(c, tk, date) {
    const P = c.prices?.[tk]; if (!P || !P.last || (P.last < date && !(date < todayStr() && P.last >= addDays(date, -3) && ![1, 2, 3, 4, 5].includes(new Date(date + 'T12:00:00').getDay())))) return null;
    const ds = pxDates(c, tk).filter((d) => d <= date); if (!ds.length) return null;
    const d = ds[ds.length - 1]; return daysBetween(d, date) <= 7 ? { date: d, close: P.d[d] } : null;
  }
  function lastClose(c, tk) { const ds = pxDates(c, tk); return ds.length ? { date: ds[ds.length - 1], close: c.prices[tk].d[ds[ds.length - 1]] } : null; }
  // Fill a buy's blank price per share from that day's close.
  function fillPrices(c) {
    let n = 0;
    (c.buys || []).forEach((b) => { if (b.type !== 'sell' && !(b.price > 0)) { const x = closeOn(c, b.ticker, b.date); if (x) { b.price = round2(x.close); b.priceAuto = true; n++; } } });
    return n;
  }
  class RateErr extends Error {}
  async function fetchCloses(prov, key, tk, from, to) {
    const out = {};
    if (prov === 'alphavantage') {
      let j;
      for (const size of ['full', 'compact']) {
        j = await (await fetch(`https://www.alphavantage.co/query?function=TIME_SERIES_DAILY&symbol=${encodeURIComponent(tk)}&outputsize=${size}&apikey=${encodeURIComponent(key)}`, { cache: 'no-store' })).json();
        const info = j.Information || j.Note || '';
        if (/premium/i.test(info) && size === 'full') continue;
        if (/per (minute|second)|rate limit/i.test(info)) throw new RateErr(info);
        if (info || j['Error Message']) throw new Error(j['Error Message'] || info);
        break;
      }
      Object.entries(j['Time Series (Daily)'] || {}).forEach(([d, v]) => { if (d >= from && d <= to) out[d] = Number(v['4. close']); });
      return out;
    }
    const j = await (await fetch(`https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(tk)}&interval=1day&start_date=${from}&end_date=${addDays(to, 1)}&outputsize=5000&order=ASC&apikey=${encodeURIComponent(key)}`, { cache: 'no-store' })).json();
    if (j.status === 'error') {
      if (j.code === 429 || /credits|limit/i.test(j.message || '')) throw new RateErr(j.message);
      if (/no data/i.test(j.message || '')) return out;
      throw new Error(j.message || 'The request was refused');
    }
    (j.values || []).forEach((v) => { const d = String(v.datetime).slice(0, 10); if (d >= from && d <= to) out[d] = Number(v.close); });
    return out;
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let mktBusy = false;
  // Fetches what's missing for every ticker in the register: from 7 days before its first transaction the first time,
  // then only the days since the last sync. Paced for free plans (Twelve Data: 8 calls a minute).
  async function syncMarket(progress) {
    const c = invCfg(); const prov = localStorage.getItem(MD_PROV) || 'twelvedata', key = localStorage.getItem(MD_KEY);
    if (!key) throw new Error('Add a market data API key in Settings → Sync first');
    const t = todayStr(); const per = prov === 'alphavantage' ? 5 : 8; const calls = [];
    const tks = [...new Set((c.buys || []).map((b) => b.ticker).filter(Boolean))].sort();
    c.prices = c.prices || {}; const res = { updated: 0, days: 0, failed: [] };
    for (const [i, tk] of tks.entries()) {
      const P = c.prices[tk] || { last: null, d: {} };
      const first = (c.buys || []).filter((b) => b.ticker === tk).map((b) => b.date).sort()[0];
      const from = P.last || addDays(first, -7);
      for (let attempt = 0; attempt < 2; attempt++) {
        while (calls.length >= per && Date.now() - calls[calls.length - per] < 61e3) {
          progress?.(`Waiting for the free-plan limit · ${Math.ceil((61e3 - (Date.now() - calls[calls.length - per])) / 1e3)}s`);
          await sleep(1000);
        }
        progress?.(`Fetching ${tk} · ${i + 1} of ${tks.length}`); calls.push(Date.now());
        try {
          const got = await fetchCloses(prov, key, tk, from, t);
          const n = Object.keys(got).filter((d) => !(d in P.d)).length; Object.assign(P.d, got);
          const ds = Object.keys(P.d).sort(); P.last = ds[ds.length - 1] || null; c.prices[tk] = P;
          if (n) { res.updated++; res.days += n; }
          break;
        } catch (err) {
          if (err instanceof RateErr && attempt === 0) { calls.length = 0; for (let w = 61; w > 0; w--) { progress?.(`Waiting for the free-plan limit · ${w}s`); await sleep(1000); } continue; }
          res.failed.push(`${tk}: ${err.message || 'no answer'}`); break;
        }
      }
    }
    res.filled = fillPrices(c); pruneInvest(c); c.pricesAt = new Date().toISOString(); save();
    return res;
  }
  // Real figures from saved closes: per holding shares, cost (average cost basis), value, gain.
  function invMarket(c) {
    const L = invLedger(c); const rows = []; let missing = 0, unpriced = 0, asOf = null;
    Object.entries(L.pos).forEach(([tk, p]) => {
      if (p.shares <= 0.0001 && p.cost <= 0.01) return;
      if (p.shares <= 0.0001) { unpriced++; return; } // only buys with no price per share yet
      const lc = lastClose(c, tk);
      if (!lc) missing++; else if (!asOf || lc.date < asOf) asOf = lc.date;
      rows.push({ tk, shares: p.shares, cost: p.cost, avg: p.cost / p.shares, price: lc?.close ?? null, value: lc ? p.shares * lc.close : null, gain: lc ? p.shares * lc.close - p.cost : null });
    });
    rows.sort((a, b) => (b.value ?? b.cost) - (a.value ?? a.cost));
    const realized = sum(Object.values(L.realized).map((x) => x.gain));
    const live = rows.length > 0 && !missing;
    const value = sum(rows.map((r) => r.value ?? r.cost)), cost = sum(rows.map((r) => r.cost));
    return { rows, live, missing, unpriced, asOf, value, cost, unreal: value - cost, realized, L };
  }
  const sgn = (v, f = money) => `${v >= 0 ? '+' : '−'}${f(Math.abs(v))}`;
  function invMixCard(m) {
    if (!m.rows.length) return '';
    const items = m.rows.map((r) => ({ name: r.tk, v: r.value ?? r.cost })).filter((x) => x.v > 0);
    const total = sum(items.map((x) => x.v)); if (!total) return '';
    const C = 2 * Math.PI * 60; let off = 0;
    const arcs = items.map((x, i) => { const len = x.v / total * C; const a = `<circle cx="80" cy="80" r="60" stroke="${PALETTE[i % PALETTE.length]}" stroke-dasharray="${len.toFixed(2)} ${C.toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}"/>`; off += len; return a; }).join('');
    const pct = (v) => `${(v / total * 100).toFixed(0)}%`;
    return `<section class="card" id="inv-mix">
      <div class="head"><h2>Portfolio mix</h2><span class="small">${m.live ? `market value · ${fmtDate(m.asOf).slice(0, 5)} close` : 'by cost · sync for market value'}</span></div>
      <div class="row" style="gap:16px;align-items:center">
        <svg viewBox="0 0 160 160" width="140" height="140" role="img" aria-label="${esc('Portfolio split: ' + items.map((x) => `${x.name} ${pct(x.v)}`).join(', '))}" style="flex:none">
          <g transform="rotate(-90 80 80)" fill="none" stroke-width="26">${arcs}</g>
          <text x="80" y="78" text-anchor="middle" fill="#fff" font-size="17" font-weight="900">${money0(total)}</text>
          <text x="80" y="95" text-anchor="middle" fill="#C9D0F0" font-size="10">${m.live ? 'value' : 'cost'}</text>
        </svg>
        <ul class="legend">${items.map((x, i) => `<li><span class="sw" style="background:${PALETTE[i % PALETTE.length]}"></span><b style="flex:1">${esc(x.name)}</b><span class="small" style="color:#fff">${money0(x.v)}</span><b style="min-width:34px;text-align:right">${pct(x.v)}</b></li>`).join('')}</ul>
      </div>
    </section>`;
  }
  function invHoldCard(m) {
    if (!m.rows.length) return '';
    const scale = Math.max(...m.rows.map((r) => Math.max(r.cost, r.value ?? 0)));
    const w = (v) => `${Math.max(0, v / scale * 100).toFixed(1)}%`;
    const rows = m.rows.map((r) => {
      const up = (r.gain ?? 0) >= 0;
      const bar = r.value == null ? `<i class="hb-cost" style="width:${w(r.cost)}"></i>`
        : up ? `<i class="hb-cost" style="width:${w(r.cost)}"></i><i class="hb-gain" style="width:${w(r.gain)}"></i>` : `<i class="hb-cost" style="width:${w(r.value)}"></i><i class="hb-loss" style="width:${w(-r.gain)}"></i>`;
      return `<li class="hold-row">
        <div class="between" style="align-items:baseline;gap:8px"><b style="font-size:15px">${esc(r.tk)}</b><b>${r.value == null ? '—' : money(r.value)}</b></div>
        <div class="hold-bar" role="img" aria-label="${esc(`${r.tk}: cost ${money(r.cost)}${r.value == null ? '' : `, value ${money(r.value)}, ${up ? 'gain' : 'loss'} ${money(Math.abs(r.gain))}`}`)}">${bar}</div>
        <div class="between small" style="gap:8px;flex-wrap:wrap"><span>${fmtShares(r.shares)} sh · avg ${money(r.avg)}${r.price != null ? ` · now ${money(r.price)}` : ''}</span>${r.value == null ? '<span>no price yet</span>' : `<b class="${up ? 'inv-gain' : 'neg'}">${sgn(r.gain)} (${sgn(r.gain / r.cost * 100, (v) => v.toFixed(v < 1 ? 2 : 1))}%)</b>`}</div>
      </li>`;
    }).join('');
    return `<section class="card" id="inv-hold">
      <div class="head"><h2>Holdings · gains &amp; losses</h2><span class="small">${m.live ? `${fmtDate(m.asOf).slice(0, 5)} close` : 'cost only until synced'}</span></div>
      <div class="row small" style="gap:12px;flex-wrap:wrap"><span class="row" style="gap:5px"><i class="sw hb-cost"></i>Cost</span><span class="row" style="gap:5px"><i class="sw hb-gain"></i>Gain</span><span class="row" style="gap:5px"><i class="sw hb-loss"></i>Loss</span></div>
      <ul class="hold-list">${rows}</ul>
      <div class="between" style="border-top:1px solid var(--line);padding-top:8px;font-size:14px"><b>Total</b><span><b>${money(m.value)}</b>${m.live ? ` · <b class="${m.unreal >= 0 ? 'inv-gain' : 'neg'}">${sgn(m.unreal)}</b>` : ''}</span></div>
      ${Object.keys(m.L.realized).length ? `<span class="small">Realized from sells (not in the bars): <b class="${m.realized >= 0 ? 'inv-gain' : 'neg'}">${sgn(m.realized)}</b></span>` : ''}
      ${m.unpriced ? `<span class="small">${m.unpriced} ticker${m.unpriced > 1 ? 's' : ''} with buys that have no price per share yet. Sync fills it in from that day’s close.</span>` : ''}
    </section>`;
  }
  /* My Performance: net amount invested (buys − sells) vs. what the holdings were worth at each day's close.
     Range keys: 6m, 1y, 3y, 5y, all. */
  const PERF_R = [['6m', '6 months', 6], ['1y', '1 year', 12], ['3y', '3 years', 36], ['5y', '5 years', 60], ['all', 'All', 0]];
  function invPerfSeries(c) {
    const buys = [...(c.buys || [])].sort((x, y) => x.date.localeCompare(y.date));
    if (!buys.length) return null;
    const t = todayStr(), first = buys[0].date;
    const tks = [...new Set(buys.map((b) => b.ticker))];
    const pd = Object.fromEntries(tks.map((tk) => [tk, pxDates(c, tk)]));
    const days = [...new Set([first, ...tks.flatMap((tk) => pd[tk]), t])].filter((d) => d >= first && d <= t).sort();
    const out = []; const sh = {}, cost = {}, last = {}, idx = Object.fromEntries(tks.map((tk) => [tk, 0])); let put = 0, i = 0;
    for (const d of days) {
      while (i < buys.length && buys[i].date <= d) {
        const b = buys[i++]; const s0 = sh[b.ticker] || 0;
        if (b.type === 'sell') { const avg = s0 > 0 ? (cost[b.ticker] || 0) / s0 : 0; const n = Math.min(txShares(b), s0); sh[b.ticker] = s0 - n; cost[b.ticker] = (cost[b.ticker] || 0) - avg * n; put -= b.amount; }
        else { sh[b.ticker] = s0 + txShares(b); cost[b.ticker] = (cost[b.ticker] || 0) + b.amount; put += b.amount; }
      }
      let val = 0;
      for (const tk of tks) {
        const ds = pd[tk]; while (idx[tk] < ds.length && ds[idx[tk]] <= d) last[tk] = c.prices[tk].d[ds[idx[tk]++]];
        if ((sh[tk] || 0) <= 0.0001) { if ((cost[tk] || 0) > 0.01) val += cost[tk]; continue; } // buys with no price per share yet: at cost
        val += last[tk] != null ? sh[tk] * last[tk] : cost[tk] || 0;
      }
      out.push({ d, put: round2(put), val: round2(val) });
    }
    return { pts: out, priced: tks.every((tk) => pd[tk].length) };
  }
  function invPerfCard(c) {
    const S = invPerfSeries(c);
    const head = `<div class="head"><h2>My Performance</h2><span class="small">invested vs. value</span></div>`;
    if (!S) return `<section class="card" id="inv-perf">${head}<span class="small">Log a buy to start tracking how your investments do against what you put in.</span></section>`;
    const key = PERF_R.some((r) => r[0] === c.perfRange) ? c.perfRange : 'all';
    const R = PERF_R.find((r) => r[0] === key), mo = R[2];
    const t = todayStr(), from = mo ? addMonths(t, -mo) : S.pts[0].d;
    let pts = S.pts.filter((q) => q.d >= from);
    const before = S.pts.filter((q) => q.d < from).pop();
    if (before && (!pts.length || pts[0].d > from)) pts = [{ ...before, d: from }, ...pts];
    const seg = `<div class="segbox inv-seg perf-seg" role="group" aria-label="Time range">${PERF_R.map(([k, l]) => `<button type="button" aria-pressed="${k === key}" data-perf="${k}">${l}</button>`).join('')}</div>`;
    if (!S.priced) return `<section class="card" id="inv-perf">${head}${seg}<span class="small">Tap <b>Sync market data</b> above to fetch daily closing prices. This chart then shows what your holdings were worth each day against what you put in.</span></section>`;
    const end = pts[pts.length - 1], start = pts[0];
    const gain = end.val - end.put, chg = gain - (start.val - start.put);
    const pct = end.put > 0 ? gain / end.put * 100 : 0;
    const W = 330, H = 150, L = 10, T = 10;
    const P = pts.length < 2 ? [start, { ...start, d: addDays(start.d, 1) }] : pts;
    const x0 = new Date(P[0].d + 'T12:00:00'), span = Math.max(1, new Date(P[P.length - 1].d + 'T12:00:00') - x0);
    const vs = P.flatMap((q) => [q.put, q.val]); let lo = Math.min(...vs), hi = Math.max(...vs); const pad = Math.max(1, (hi - lo) * 0.08); lo = Math.max(0, lo - pad); hi += pad;
    const X = (d) => (L + (new Date(d + 'T12:00:00') - x0) / span * (W - L)).toFixed(1), Y = (v) => (T + H - (v - lo) / (hi - lo) * H).toFixed(1);
    // invested is a step line: flat until the next buy or sell
    const steps = (arr) => arr.map((q, i) => `L${X(q.d)},${Y(q.put)}${i < arr.length - 1 ? ` L${X(arr[i + 1].d)},${Y(q.put)}` : ''}`).join(' ');
    const putPath = 'M' + steps(P).slice(1);
    const valPath = P.map((q, i) => `${i ? 'L' : 'M'}${X(q.d)},${Y(q.val)}`).join(' ');
    const rev = [...P].reverse();
    const putBack = rev.map((q, i) => `L${X(q.d)},${Y(i ? q.put : q.put)}${i < rev.length - 1 ? ` L${X(q.d)},${Y(rev[i + 1].put)}` : ''}`).join(' ');
    const between = `${valPath} ${putBack} Z`;
    const above = `M${L},0 ${steps(P)} L${W},0 Z`; // region above the invested line
    const id = 'pf' + key;
    const ax = (v) => (v >= 1e4 ? `$${(v / 1e3).toFixed(0)}k` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}k` : money0(v));
    const dl = (d) => fmtDate(d).replace(/\/\d\d(\d\d)$/, '/$1');
    return `<section class="card" id="inv-perf">
      ${head}
      ${seg}
      <div class="inv-sum"><div><span class="small">Invested</span><b>${money0(end.put)}</b></div><div><span class="small">Value</span><b>${money0(end.val)}</b></div><div><span class="small">Gain / loss</span><b class="${gain >= 0 ? 'inv-gain' : 'neg'}">${sgn(gain, money0)}</b><span class="small">${sgn(pct, (v) => v.toFixed(1))}%</span></div></div>
      <svg viewBox="0 0 340 188" width="100%" role="img" aria-label="${esc(`From ${fmtDate(start.d)} to ${fmtDate(end.d)}: invested ${money0(end.put)}, value ${money0(end.val)}, ${gain >= 0 ? 'gain' : 'loss'} ${money0(Math.abs(gain))}`)}">
        <defs><clipPath id="${id}a"><path d="${above}"/></clipPath>
          <mask id="${id}m"><rect x="0" y="0" width="340" height="170" fill="#fff"/><path d="${above}" fill="#000"/></mask></defs>
        <g stroke="rgba(255,255,255,.12)"><line x1="${L}" y1="${T}" x2="${W}" y2="${T}"/><line x1="${L}" y1="${T + H / 2}" x2="${W}" y2="${T + H / 2}"/><line x1="${L}" y1="${T + H}" x2="${W}" y2="${T + H}"/></g>
        <path d="${between}" fill="#4CC38A" fill-opacity=".5" clip-path="url(#${id}a)"/>
        <path d="${between}" fill="#FF8A8A" fill-opacity=".5" mask="url(#${id}m)"/>
        <path d="${putPath}" fill="none" stroke="#8FA8FF" stroke-width="2" stroke-dasharray="5 3"/>
        <path d="${valPath}" fill="none" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/>
        <g fill="#C9D0F0" font-size="9.5"><text x="${L + 2}" y="${T + 11}">${ax(hi)}</text><text x="${L + 2}" y="${T + H / 2 + 11}">${ax((hi + lo) / 2)}</text></g>
        <g fill="#C9D0F0" font-size="10"><text x="${L}" y="${T + H + 18}">${dl(start.d)}</text><text x="${(L + W) / 2}" y="${T + H + 18}" text-anchor="middle">${dl(P[Math.floor(P.length / 2)].d)}</text><text x="${W}" y="${T + H + 18}" text-anchor="end">${end.d === t ? 'Today' : dl(end.d)}</text></g>
      </svg>
      <div class="row small" style="gap:12px;flex-wrap:wrap"><span class="row" style="gap:5px"><span style="width:14px;border-top:2px dashed #8FA8FF"></span>Invested</span><span class="row" style="gap:5px"><span style="width:14px;border-top:2px solid #fff"></span>Value</span><span class="row" style="gap:5px"><i class="sw" style="background:rgba(76,195,138,.7)"></i>Gain</span><span class="row" style="gap:5px"><i class="sw" style="background:rgba(255,138,138,.7)"></i>Loss</span></div>
      <span class="small">${mo && S.pts[0].d < from ? `Over the last ${R[1].toLowerCase()}, your gain/loss changed by <b class="${chg >= 0 ? 'inv-gain' : 'neg'}">${sgn(chg, money0)}</b>. ` : `Since your first buy on ${fmtDate(S.pts[0].d)}. `}Value uses each day’s closing price. Invested = buys − sells.</span>
    </section>`;
  }
  function invMine(c, rate) {
    const m = invMarket(c);
    return `${invTracker(rate)}
      ${invPerfCard(c)}
      ${invMixCard(m)}
      ${invHoldCard(m)}`;
  }
  /* When could holding low-rate debt and investing make sense? Pay down every debt that charges more than a
     conservative return (minimums only on the rest), then compare "hold & invest" with "pay it off first". */
  function invWhen() {
    const t = todayStr(), R = INV_CUTOFF, cap = paymentCapacity().amount;
    const ds = state.debts.filter((d) => isOpen(d, t)).map((d) => ({ d, bal: debtBalanceAt(d, t), apr: d.apr }));
    if (!ds.length || !(cap > 0)) return null;
    const low = ds.filter((x) => x.apr <= R);
    if (!low.length) return { none: true, R, free: invFree() };
    const pay = (list, budget, extra) => {
      list.forEach((x) => { if (x.bal > 0) x.bal += x.bal * x.apr / 1200; });
      let left = budget;
      list.forEach((x) => { if (x.bal > 0) { const p = Math.min(x.bal, ruleMin(x.d, x.bal)); x.bal -= p; left -= p; } });
      extra(list).forEach((x) => { if (left > 0 && x.bal > 0) { const p = Math.min(x.bal, left); x.bal -= p; left -= p; } });
      return left;
    };
    let m = 0;
    while (ds.some((x) => x.apr > R && x.bal > 0.5) && m < 600) { pay(ds, cap, (l) => l.filter((x) => x.apr > R).sort((a, b) => b.apr - a.apr)); m++; }
    const H = 120, r = R / 1200;
    const sim = (hold) => {
      const L = low.map((x) => ({ ...x })); let inv = 0, interest = 0, startInv = null, clear = null;
      for (let k = 1; k <= H; k++) {
        inv *= 1 + r;
        interest += sum(L.map((x) => (x.bal > 0 ? x.bal * x.apr / 1200 : 0)));
        const left = pay(L, cap, (l) => (hold ? [] : [...l].sort((a, b) => b.apr - a.apr)));
        if (left > 0.5 && startInv == null) startInv = k;
        if (clear == null && L.every((x) => x.bal <= 0.5)) clear = k;
        inv += left;
      }
      const debt = sum(L.map((x) => Math.max(0, x.bal)));
      return { inv, debt, interest, nw: inv - debt, startInv, clear };
    };
    const when = addMonths(t, m);
    return { when, m, low, lowBal: sum(low.map((x) => x.bal)), cap, R, hold: sim(true), first: sim(false), end: addMonths(when, H) };
  }
  function invWhenCard() {
    const w = invWhen(); if (!w) return '';
    const ml = (d) => monthLabel(monthKey(d), true);
    if (w.none) return `<section class="card" id="inv-when"><h2>When to consider investing</h2>
      <p style="margin:0;font-size:15px;line-height:1.45"><b>Not yet.</b> Every debt you have charges more than ~${w.R}% a year, which is more than the ~${w.R}% a year investing is assumed to earn. Paying them down is your best “return” for now.</p>
      <span class="small">Revisit when you’re debt-free${w.free ? ` (${ml(w.free)})` : ''}, or if you take on a debt under ~${w.R}%.</span></section>`;
    const h = w.hold, f = w.first, diff = h.nw - f.nw, ahead = diff >= 0;
    const names = w.low.map((x) => `${esc(x.d.name)} · ${x.apr}%`).join(', ');
    const sooner = f.startInv && h.startInv ? f.startInv - h.startInv : 0;
    const col = (title, s, win) => `<div class="${win ? 'win' : ''}"><span class="small"><b>${title}</b></span><span class="small">Invested</span><b>${money0(s.inv)}</b><span class="small">Debt left</span><b>${money0(s.debt)}</b><span class="small">Net</span><b class="${win ? 'inv-gain' : ''}">${money0(s.nw)}</b></div>`;
    return `<section class="card" id="inv-when">
      <div class="head"><h2>When to consider investing</h2><span class="small">cutoff ~${w.R}%/yr</span></div>
      <span class="lbl" style="margin-top:2px">Consider investing from</span>
      <span class="big" style="font-size:30px">${ml(w.when)}</span>
      <span class="small">That’s when every debt charging more than ~${w.R}% is paid off. What’s left: <b>${names}</b> · about ${money0(w.lowBal)} today. From then you could keep paying the minimum on it and invest the rest.</span>
      <div class="inv-vs3">${col('Hold & invest', h, ahead)}${col('Pay it off first', f, !ahead)}</div>
      <span class="small" style="text-align:center">10-year comparison, ${ml(w.when)} – ${ml(w.end)}</span>
      <div class="inv-pc"><div><b class="inv-gain">Pros</b><ul>
        ${sooner > 0 ? `<li>Start investing ${sooner} month${sooner === 1 ? '' : 's'} sooner</li>` : ''}
        ${ahead ? `<li>About ${money0(diff)} ahead after 10 years</li>` : ''}
        <li>More cash on hand instead of locked into the payoff</li></ul></div>
        <div><b style="color:#FF8A8A">Cons</b><ul>
        <li>≈${money0(h.interest - f.interest)} more interest on the held debt</li>
        ${!ahead ? `<li>About ${money0(-diff)} behind after 10 years</li>` : ''}
        <li>${h.clear ? `In debt until ${ml(addMonths(w.when, h.clear))}` : 'Still in debt after 10 years'}</li>
        <li>Growth isn’t guaranteed; the debt’s interest is</li></ul></div></div>
      <span class="small">Assumes investments grow ~${w.R}% a year and that your income, bills and rates stay the same.</span>
    </section>`;
  }
  function viewInvest() {
    const c = invCfg(); const av = invAvail(); const extra = av.amt;
    const monthly = c.monthly == null ? 200 : Number(c.monthly);
    const rate = invRate(c);
    const H = [5, 10, 15].map((y) => [y, invGrow(monthly, rate, y, c.start)]);
    const g15 = H[2][1];
    const free = invFree(); const t = todayStr();
    const yrsLeft = free ? Math.max(1, Math.round(15 - invMonths(t, free) / 12)) : 0;
    const freed = Math.round(paymentCapacity().amount || 0); const after = free && freed > 0 ? invGrow(freed, rate, yrsLeft) : null;
    const top = sortByApr(state.debts.filter((d) => isOpen(d, t) && !(d.promos || []).length))[0];
    const amt = 500; const inv10 = invGrow(0, rate, 10, amt).bal; const saved1 = top ? amt * top.apr / 100 : 0;
    return `
      <header class="page"><div class="stack"><h1>Invest</h1><span class="sub">Track what you invest and plan what it could become</span></div></header>
      ${backupBanner()}
      ${subnav('invest', INV_TABS)}
      ${paneOpen('invest', INV_TABS, 'mine')}
      ${invMine(c, rate)}
      </div>
      ${paneOpen('invest', INV_TABS, 'plan')}
      <section class="card" id="inv-in">
        <h2>Your plan</h2>
        <label class="stack" style="gap:6px"><span class="lbl">Invest each month</span>
          <div class="fld"><span class="pre" aria-hidden="true">$</span><input id="inv-m" inputmode="decimal" value="${monthly}"></div></label>
        <button type="button" class="inv-avail" data-iextra><span class="stack" style="gap:2px;text-align:left"><b>Average available for investing · ${money0(extra)}/mo</b><span class="small">Income ${money0(av.m.income)} − bills ${money0(av.m.expense)} − debt minimums ${money0(totalMin())} · ${av.m.basis === 'avg' ? 'monthly average' : 'this month so far'}</span></span><span class="inv-use">Use</span></button>
        <label class="stack" style="gap:6px"><span class="lbl">Already invested (optional)</span><div class="fld"><span class="pre" aria-hidden="true">$</span><input id="inv-s" inputmode="decimal" value="${c.start || ''}" placeholder="0"></div></label>
      </section>
      <section class="card light" id="inv-snow">
        ${invSeg(c)}
        <span class="lbl" style="margin-top:4px">${money0(monthly)}/month at ~${rate}% a year</span>
        <div class="inv-yrs">${H.map(([y, g]) => `
          <div class="inv-yr"><span class="small">${y} years</span><b class="inv-tot">${money0(g.bal)}</b>
            <div class="inv-bar" aria-hidden="true"><i style="width:${(g.put / g.bal * 100).toFixed(1)}%"></i></div>
            <span class="small">Put in <b>${money0(g.put)}</b></span><span class="small inv-gain">Growth <b>+${money0(g.gain)}</b></span></div>`).join('')}</div>
        <p class="small" style="margin:4px 0 0">Conservative ~5%, Moderate ~8%, Aggressive ~11% a year are planning estimates, not promises. Real markets go up and down from year to year.</p>
      </section>
      <section class="card" id="inv-chart">
        <div class="head"><h2>Estimated growth</h2><span class="small">next 15 years · ~${rate}%/yr</span></div>
        ${invSeg(c)}
        ${invChart(g15, 15, 'Growth over 15 years')}
      </section>
      <section class="card" id="inv-cmp">
        <div class="head"><h2>Compare growth rates</h2><span class="small">tap a row to use it</span></div>
        <table class="inv-tbl"><tr><th></th><th>5 yrs</th><th>10 yrs</th><th>15 yrs</th></tr>
        ${INV_RATES.map(([k, l, r]) => `<tr data-irate="${k}"${k === c.rate ? ' class="on"' : ''}><td>${l}<br><span class="small">~${r}%</span></td>${[5, 10, 15].map((y) => `<td>${money0(invGrow(monthly, r, y, c.start).bal)}</td>`).join('')}</tr>`).join('')}</table>
      </section>
      ${invWhenCard()}
      ${after ? `<section class="card" id="inv-after"><h2>After you’re debt-free</h2>
        <p style="margin:0;font-size:15px;line-height:1.45">You’re forecast to be debt-free in <b>${monthLabel(monthKey(free), true)}</b>. Investing the <b>${money0(freed)}/month</b> that frees up could grow to <b class="inv-gain">${money0(after.bal)}</b> by ${monthLabel(monthKey(addMonths(t, 180)), true)}.</p>
        <span class="small">${money0(after.put)} put in · +${money0(after.gain)} growth · ~${rate}% a year</span></section>` : ''}
      ${top ? `<section class="card" id="inv-choice"><h2>This month: pay down or invest?</h2>
        <div class="inv-vs"><div><span class="small">${money0(amt)} to ${esc(top.name)}</span><b>${top.apr}%</b><span class="small">guaranteed · saves ≈${money0(saved1)} interest a year</span></div>
        <div><span class="small">${money0(amt)} invested</span><b>~${rate}%</b><span class="small">average, not guaranteed · ≈${money0(inv10)} in 10 yrs</span></div></div>
        <p class="small" style="margin:0">${top.apr > rate ? `<b class="inv-gain">Paying down wins.</b> ${top.apr}% guaranteed beats a ~${rate}% average. Keep extra cash on debt until the high-APR cards are gone.` : `<b>Close call.</b> ${esc(top.name)}’s ${top.apr}% is below the ~${rate}% average, but paying it down is risk-free.`} 0% promos with a catch-up deadline always come first.</p></section>` : ''}
      </div>`;
  }
  function bindInvest() {
    const c = invCfg(); const q = (s) => app.querySelector(s);
    app.querySelectorAll('[data-irate]').forEach((b) => { b.onclick = () => { c.rate = b.dataset.irate; save(); render(true); if (c.rate === 'custom') setTimeout(() => app.querySelector('[data-icustom]')?.focus(), 0); }; });
    app.querySelectorAll('[data-icustom]').forEach((i) => { i.onchange = () => { const v = parseFloat(i.value); if (Number.isNaN(v) || v < -20 || v > 30) { toast('Enter a growth rate from −20% to 30%'); i.value = c.custom; return; } c.custom = Math.round(v * 10) / 10; save(); render(true); }; });
    q('[data-iextra]').onclick = () => { c.monthly = invAvail().amt; save(); render(true); };
    q('#inv-m').onchange = (e) => { const v = parseMoney(e.target.value); if (!Number.isNaN(v)) { c.monthly = v; save(); render(true); } };
    q('#inv-s').onchange = (e) => { const v = e.target.value.trim() === '' ? 0 : parseMoney(e.target.value); if (!Number.isNaN(v)) { c.start = v; save(); render(true); } };
    bindInvCharts(app);
    app.querySelectorAll('[data-perf]').forEach((b) => { b.onclick = () => { c.perfRange = b.dataset.perf; save(); render(true); }; });
    q('[data-iall]')?.addEventListener('click', openAllTx);
    q('[data-imkt]')?.addEventListener('click', async () => {
      if (mktBusy) return; mktBusy = true;
      const b = q('[data-imkt]'); b.disabled = true; b.textContent = 'Syncing…';
      const note = (txt) => { const el = app.querySelector('#imkt-note'); if (el) el.textContent = txt; const bb = app.querySelector('[data-imkt]'); if (bb) bb.textContent = 'Syncing…'; };
      try {
        const r = await syncMarket(note);
        toast(r.failed.length ? `Synced with problems · ${r.failed.join(' · ')}` : `Market data synced${r.days ? ` · ${r.days} new closing price${r.days > 1 ? 's' : ''}` : ' · already up to date'}${r.filled ? ` · ${r.filled} price${r.filled > 1 ? 's' : ''} filled in` : ''}`);
      } catch (err) { toast(`Couldn’t sync market data: ${err.message || 'check your connection'}`); }
      finally { mktBusy = false; render(true); }
    });
    app.querySelectorAll('[data-txnew]').forEach((b) => { b.onclick = () => openTx(b.dataset.txnew); });
    app.querySelectorAll('#inv-recent [data-tx]').forEach((r) => { r.onclick = () => openTx(null, r.dataset.tx); });
  }
  const VIEWS = {
    invest: [viewInvest, bindInvest],
    home: [viewHome, bindHome],
    inputs: [viewInputs, bindInputs],
    payments: [viewPayments, bindPayments],
    history: [viewHistory, bindHistory],
    'payments/history': [viewHistory, bindHistory],
    'home/progress': [viewProgress, bindProgress],
    'home/interest': [viewInterest, bindInterest],
    'home/next14': [viewNext14, () => {}],
    strategy: [viewStrategy, bindStrategy],
    'strategy/inputs': [viewForecastInputs, bindForecastInputs],
    'strategy/how': [viewHow, () => {}],
    'strategy/snapshots': [viewSnapshots, bindSnapshots],
    'home/forecast': [viewHomeForecast, bindHomeForecast],
    settings: [viewSettings, bindSettings],
    'settings/sync-help': [viewSyncHelp, () => {}],
    'settings/versions': [viewVersions, bindVersions],
    'settings/whatsnew': [viewWhatsNew, () => {}],
  };
  let lastView = null;
  function render(keepScroll) {
    let [v, arg] = location.hash.slice(1).split('?');
    if (!VIEWS[v]) v = 'home';
    if (v === 'history') v = 'payments/history';
    const base = v.split('/')[0];
    if (v !== 'payments') payPreset = null;
    const y = window.scrollY;
    if (v === 'settings/versions' && lastView !== v) { verList = null; verErr = ''; verMore = false; }
    if (lastView && lastView.split('/')[0] !== base) delete subTab[base];
    app.innerHTML = VIEWS[v][0](arg);
    VIEWS[v][1](arg);
    bindSubnav();
    app.querySelectorAll('[data-export]').forEach((b) => b.onclick = exportData);
    document.querySelectorAll('nav.bottom a').forEach((a) => a.dataset.view === base ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
    document.title = `${{ strategy: 'Forecast', 'strategy/inputs': 'Forecast inputs', 'strategy/how': 'How the forecast works', 'strategy/snapshots': 'Balance snapshots', 'home/forecast': 'Cash & paydown forecast', 'payments/history': 'All activity', 'home/progress': 'Progress vs plan', 'home/interest': 'Interest cost', 'home/next14': 'Next 14 days', 'settings/sync-help': 'Set up sync', 'settings/versions': 'Version history', 'settings/whatsnew': 'What’s new' }[v] || base[0].toUpperCase() + base.slice(1)} · Debt Paydown`;
    if (keepScroll && v === lastView) window.scrollTo(0, y);
    else window.scrollTo(0, 0);
    lastView = v;
  }
  window.addEventListener('hashchange', () => { layer.innerHTML = ''; render(); });

  // Record any auto-pay minimums that came due since the app was last opened.
  { const n = runAutopay(); if (n) { save(); setTimeout(() => toast(`Auto-pay recorded ${n} payment${n === 1 ? '' : 's'}`), 300); } }

  // Always open on Home.
  if (location.hash && location.hash !== '#home') history.replaceState(null, '', '#home');
  render();
  if (syncOn()) setTimeout(() => syncNow(false), 400);

  navigator.storage?.persisted?.().then((p) => p || navigator.storage.persist()).catch(() => {});
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    // Check for a new version on every open and whenever the app comes back to the screen; when one
    // takes over, reload once so the new files are used right away.
    const hadSW = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadSW && !reloaded) { reloaded = true; location.reload(); } });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch(() => {});
  }
})();
