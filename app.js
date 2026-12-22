/*
  app.js — the screens and buttons.
  It asks engine.js for routines and rule checks, and storage.js to save.
  Every change goes through commit(), which saves, recalculates the coming days
  and tells you what changed.
*/
(function () {
  'use strict';
  var E = window.Engine;
  var APP_VERSION = '1.1.0';
  var state, today, tab = 'today', productFilter = 'active';
  var editor = null;   // the "I did something else" / edit-a-day editor
  var addForm = null;  // the "add a product" form
  var pending = null;  // a save waiting for "Save anyway"
  var waitingWorker = null; // a downloaded new version of the app, waiting for "Update"
  var $app, $sheet;

  // ---------- small helpers ----------
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function P(id) { return state.products.filter(function (p) { return p.id === id; })[0]; }
  function pname(id) { var p = P(id); return p ? p.name : '(removed product)'; }
  function sessLabel(s) { return s === 'am' ? 'Morning' : 'Evening'; }
  function sessIcon(s) { return s === 'am' ? '☀️' : '🌙'; }
  function status(p) { return E.currentStatus(p, today); }
  function stepLabel(p) { return E.STEP_LABELS[p.step] || p.step; }
  function planFor(d, s) { return E.plansFor(state, today, d, d).plans[d][s]; }
  function logOf(d, s) { return state.log[d] && state.log[d][s]; }
  function uid(prefix) { return prefix + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function sameSet(a, b) { return a.length === b.length && a.every(function (x) { return b.indexOf(x) >= 0; }); }
  function capital(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  // ---------- start ----------
  function init() {
    today = E.todayStr();
    $app = document.getElementById('app');
    $sheet = document.getElementById('sheet');
    var r;
    try { r = Store.load(today); }
    catch (e) {
      $app.innerHTML = '<div class="card warn"><h2>Your data could not be read</h2><p>' + esc(e.message) + '</p><p>Nothing was deleted. Please restore a backup from Settings, or contact the developer.</p></div>';
      return;
    }
    state = r.state;
    Store.requestPersist();
    document.addEventListener('click', onClick);
    document.addEventListener('change', onChange);
    document.addEventListener('input', onInput);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) { var t = E.todayStr(); if (t !== today) { today = t; render(); } }
    });
    render();
    if (r.fresh) openSheet(welcomeHtml());
    registerSW();
  }

  // ---------- saving + "what changed" ----------
  function commit(mutate, opts) {
    opts = opts || {};
    var before = E.snapshot(state, today, 8);
    mutate();
    var after = E.snapshot(state, today, 8);
    var diff = E.diffSnapshots(before, after, state, today);
    if (opts.title || diff.length) {
      state.changes.unshift({ on: today, title: opts.title || 'Change', items: diff, extra: opts.extra || '' });
      state.changes = state.changes.slice(0, 60);
    }
    Store.save(state);
    render();
    if (opts.quiet && !diff.length) { closeSheet(); toast(opts.toast || 'Saved'); return; }
    openSheet(changesHtml(opts.title || 'Saved', opts.extra, diff, opts.extraClass));
  }

  function changesHtml(title, extra, diff, extraClass) {
    var h = '<h2>' + esc(title) + '</h2>';
    if (extra) h += '<div class="note ' + (extraClass || '') + '">' + extra + '</div>';
    h += '<h3>What changed in the coming days</h3>';
    if (diff.length) h += '<ul class="changes">' + diff.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>';
    else h += '<p class="muted">Nothing changed in the next 7 days.</p>';
    h += '<button class="primary wide" data-action="close">OK</button>';
    return h;
  }

  // ---------- render ----------
  var TITLES = { today: 'Today', week: 'Next 7 days', products: 'My products', history: 'History', settings: 'Settings' };
  function render() {
    var y = window.scrollY;
    var html = '<header class="top"><h1>' + TITLES[tab] + '</h1><div class="sub">' + esc(E.dayName(today)) + ' ' + esc(today.split('-').reverse().slice(0, 2).join('/')) + '</div></header>';
    html += '<main>' + ({ today: screenToday, week: screenWeek, products: screenProducts, history: screenHistory, settings: screenSettings })[tab]() + '</main>';
    html += tabbar();
    $app.innerHTML = html;
    window.scrollTo(0, y);
  }

  function tabbar() {
    var items = [
      ['today', 'Today', '<path d="M12 3v2M12 19v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M3 12h2M19 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4"/><circle cx="12" cy="12" r="4"/>'],
      ['week', '7 days', '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'],
      ['products', 'Products', '<path d="M9 3h6v4l2 3v10a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V10l2-3z"/><path d="M7 13h10"/>'],
      ['history', 'History', '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>'],
      ['settings', 'Settings', '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>']
    ];
    return '<nav class="tabbar">' + items.map(function (it) {
      return '<button class="tab' + (tab === it[0] ? ' on' : '') + '" data-action="tab" data-tab="' + it[0] + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + it[2] + '</svg><span>' + it[1] + '</span></button>';
    }).join('') + '</nav>';
  }

  // ---------- Today ----------
  function screenToday() {
    var plan = E.plansFor(state, today, today, today).plans[today];
    var h = alertsHtml();
    h += needsBarHtml();
    h += routineCard(today, 'am', plan.am);
    h += routineCard(today, 'pm', plan.pm);
    return h;
  }

  function alertsHtml() {
    var h = '';
    var active = E.activeNeeds(state, today);
    // urgent symptoms
    active.filter(function (n) { return n.urgent; }).forEach(function (n) {
      h += '<div class="card danger"><h2>⚠️ ' + esc(capital(n.kind)) + ' — please see a doctor</h2>' + doctorText(n) +
        '<div class="btnrow"><button class="secondary" data-action="better" data-need="' + n.id + '">It\'s better</button></div></div>';
    });
    // needs lasting more than 2 weeks
    active.filter(function (n) { return !n.urgent && E.daysBetween(n.start, today) >= 14; }).forEach(function (n) {
      h += '<div class="card danger"><h2>' + esc(capital(n.kind)) + ' for over 2 weeks</h2><p>This has lasted ' + E.daysBetween(n.start, today) + ' days. Adjusting the routine is not enough — please stop the products you think may cause it and contact a doctor or dermatologist.</p>' +
        '<div class="btnrow"><button class="secondary" data-action="better" data-need="' + n.id + '">It\'s better</button></div></div>';
    });
    // 3-day check-ins
    active.filter(function (n) {
      var d = E.daysBetween(n.start, today);
      return !n.urgent && d >= 3 && d < 14 && (!n.lastCheckin || E.daysBetween(n.lastCheckin, today) >= 3);
    }).forEach(function (n) {
      h += '<div class="card ask"><h2>How is the ' + esc(n.kind) + '?</h2><p>You reported it ' + E.daysBetween(n.start, today) + ' days ago.</p>' +
        '<div class="btnrow"><button class="primary" data-action="better" data-need="' + n.id + '">It\'s better</button><button class="secondary" data-action="still" data-need="' + n.id + '">Still there</button></div></div>';
    });
    // routines you didn't record
    var missing = unrecorded();
    if (missing.length) {
      h += '<div class="card ask"><h2>What did you do?</h2><p>You didn\'t record ' + (missing.length === 1 ? 'this routine' : 'these routines') + '. I won\'t assume you followed the plan — for safety I count them as done until you tell me.</p><div class="chips">' +
        missing.slice(0, 8).map(function (m) {
          return '<button class="chip" data-action="ask-day" data-date="' + m.d + '" data-s="' + m.s + '">' + esc(E.prettyDate(m.d, today)) + ' ' + (m.s === 'am' ? 'morning' : 'evening') + '</button>';
        }).join('') + '</div>' + (missing.length > 8 ? '<p class="muted">…and ' + (missing.length - 8) + ' more in History.</p>' : '') + '</div>';
    }
    return h;
  }

  function unrecorded() {
    var out = [];
    var start = state.createdOn > E.addDays(today, -14) ? state.createdOn : E.addDays(today, -14);
    for (var d = E.addDays(today, -1); d >= start; d = E.addDays(d, -1)) {
      ['pm', 'am'].forEach(function (s) { if (!logOf(d, s)) out.push({ d: d, s: s }); });
    }
    return out;
  }

  function doctorText(n) {
    var causes = E.likelyCauses(state, n);
    var t = '<p><b>Stop using the likely cause and contact a doctor.</b> Don\'t only adjust the routine.</p>';
    if (causes.length) t += '<p>Likely causes (strong, vitamin C or new products you used in the 3 days before it started):</p><ul>' + causes.map(function (p) { return '<li>' + esc(p.name) + ' (' + esc(p.brand) + ')</li>'; }).join('') + '</ul><p class="muted">I removed them from your routines.</p>';
    else t += '<p>I can\'t tell which product caused it. Stop any new or strong products until you have seen a doctor.</p>';
    return t;
  }

  function needsBarHtml() {
    var active = E.activeNeeds(state, today).filter(function (n) { return !n.urgent; });
    var h = '<div class="needsbar">';
    if (active.length) {
      h += '<div class="chips">' + active.map(function (n) {
        return '<span class="chip on">' + esc(capital(n.kind)) + ' <button class="x" data-action="better" data-need="' + n.id + '" aria-label="It\'s better">It\'s better</button></span>';
      }).join('') + '</div>';
    }
    var r = E.rampInfo(state, today);
    if (r) h += '<p class="muted small">Strong products are coming back gradually (day ' + r.day + ' of 14).</p>';
    h += '<button class="needbtn" data-action="need">My skin needs something</button></div>';
    return h;
  }

  function routineCard(d, s, plan, compact) {
    var log = logOf(d, s);
    var h = '<section class="card routine"><div class="rhead"><h2>' + sessIcon(s) + ' ' + sessLabel(s) + '</h2>' +
      (plan.main ? '<span class="tag">' + esc(plan.main) + ' day</span>' : '') + (plan.override ? '<span class="tag edit">edited</span>' : '') + '</div>';
    if (plan.notes && plan.notes.length) h += plan.notes.map(function (n) { return '<div class="note">' + esc(n) + '</div>'; }).join('');
    if (log) {
      var label = log.status === 'skipped' ? 'Skipped' : (log.status === 'done' ? '✓ Done as suggested' : '✎ You did something else');
      h += '<div class="done ' + log.status + '">' + label + '</div>';
      if (log.used && log.used.length) h += '<ol class="steps small">' + E.orderIds(log.used, s, byIdMap()).map(function (id) { return '<li>' + esc(pname(id)) + '</li>'; }).join('') + '</ol>';
      h += '<div class="btnrow"><button class="secondary" data-action="other" data-date="' + d + '" data-s="' + s + '">Change what I did</button></div>';
      return h + '</section>';
    }
    h += '<ol class="steps">' + plan.items.map(function (it) {
      var p = P(it.id);
      return '<li><div class="pl"><div class="pn">' + esc(p.name) + ' <span class="pb">' + esc(p.brand) + ' · ' + esc(E.STEP_LABELS[it.slot] || stepLabel(p)) + '</span></div>' +
        '<div class="why">' + esc(it.reason) + '</div></div>' +
        (compact ? '' : '<button class="mini" data-action="ranout" data-id="' + p.id + '">I ran out</button>') + '</li>';
    }).join('') + '</ol>';
    if (plan.warnings && plan.warnings.length) h += plan.warnings.map(function (w) { return '<div class="note warnnote">⚠️ ' + esc(w.text) + '</div>'; }).join('');
    if (!compact) {
      h += '<div class="btnrow"><button class="primary" data-action="done" data-date="' + d + '" data-s="' + s + '">Done as suggested</button>' +
        '<button class="secondary" data-action="other" data-date="' + d + '" data-s="' + s + '">I did something else</button></div>';
    }
    return h + '</section>';
  }

  function byIdMap() { var m = {}; state.products.forEach(function (p) { m[p.id] = p; }); return m; }

  // ---------- Next 7 days ----------
  function screenWeek() {
    var from = E.addDays(today, 1), to = E.addDays(today, 7);
    var plans = E.plansFor(state, today, from, to).plans;
    var h = '<p class="muted pad">Tap “Edit” to change a future routine. Changes adjust the days after it.</p>';
    Object.keys(plans).forEach(function (d) {
      h += '<section class="card day"><h2>' + esc(E.prettyDate(d, today)) + '</h2>';
      ['am', 'pm'].forEach(function (s) {
        var p = plans[d][s];
        h += '<div class="dayrow"><div class="dhead"><b>' + sessIcon(s) + ' ' + sessLabel(s) + '</b>' + (p.main ? ' <span class="tag">' + esc(p.main) + '</span>' : '') +
          (p.override ? ' <span class="tag edit">edited</span>' : '') +
          '<span class="spacer"></span>' + (p.override ? '<button class="mini" data-action="reset-ov" data-date="' + d + '" data-s="' + s + '">Undo edit</button>' : '') +
          '<button class="mini" data-action="edit-future" data-date="' + d + '" data-s="' + s + '">Edit</button></div>';
        h += '<div class="plist">' + p.ids.map(function (id) { var x = P(id); return '<span class="pill' + (x.strong ? ' strong' : '') + '">' + esc(x.name) + '</span>'; }).join('') + '</div>';
        if (p.notes.length) h += '<div class="muted small">' + esc(p.notes.join(' ')) + '</div>';
        if (p.warnings && p.warnings.length) h += p.warnings.map(function (w) { return '<div class="note warnnote small">⚠️ ' + esc(w.text) + '</div>'; }).join('');
        h += '</div>';
      });
      h += '</section>';
    });
    return h;
  }

  // ---------- My products ----------
  function screenProducts() {
    var counts = { active: 0, paused: 0, ranout: 0 };
    state.products.forEach(function (p) { var st = status(p); if (counts[st] != null) counts[st]++; });
    var h = '<div class="seg">' + [['active', 'In use'], ['paused', 'Paused'], ['ranout', 'Ran out']].map(function (f) {
      return '<button class="' + (productFilter === f[0] ? 'on' : '') + '" data-action="pfilter" data-f="' + f[0] + '">' + f[1] + ' (' + counts[f[0]] + ')</button>';
    }).join('') + '</div>';
    h += '<button class="primary wide" data-action="add-product">+ Add a product</button>';
    var list = state.products.filter(function (p) { return status(p) === productFilter; });
    if (!list.length) h += '<p class="muted pad">Nothing here.</p>';
    var groups = {};
    list.forEach(function (p) { (groups[p.brand] = groups[p.brand] || []).push(p); });
    Object.keys(groups).sort().forEach(function (b) {
      h += '<h3 class="group">' + esc(b) + '</h3><div class="card list">';
      groups[b].forEach(function (p) {
        h += '<div class="prow"><button class="ptap" data-action="product" data-id="' + p.id + '"><div class="pn">' + esc(p.name) +
          (p.strong ? ' <span class="tag strong">strong</span>' : '') + (p.optional ? ' <span class="tag">optional</span>' : '') +
          (p.favorite && (p.favorite.am || p.favorite.pm) ? ' <span class="tag">★ favourite</span>' : '') +
          (introNow(p) ? ' <span class="tag edit">introducing</span>' : '') + '</div>' +
          '<div class="pb">' + esc(stepLabel(p)) + ' · ' + esc(freqText(p)) + '</div></button>';
        if (productFilter === 'active') h += '<button class="mini" data-action="ranout" data-id="' + p.id + '">I ran out</button>';
        if (productFilter === 'ranout') h += '<button class="mini primary" data-action="bought" data-id="' + p.id + '">I bought it again</button>';
        if (productFilter === 'paused') h += '<button class="mini" data-action="resume" data-id="' + p.id + '">Resume</button>';
        h += '</div>';
      });
      h += '</div>';
    });
    return h;
  }
  function freqText(p) {
    if (p.optional) return 'whenever you want';
    var a = p.perWeek.am, b = p.perWeek.pm, t = [];
    if (a) t.push('AM ' + a + '×/wk');
    if (b) t.push('PM ' + b + '×/wk');
    return t.join(', ') || 'not scheduled';
  }

  // ---------- History ----------
  function screenHistory() {
    var h = '<p class="muted pad">Tap a routine to correct it.</p>';
    var start = state.createdOn > E.addDays(today, -30) ? state.createdOn : E.addDays(today, -30);
    var plans = E.plansFor(state, today, start, today).plans;
    for (var d = today; d >= start; d = E.addDays(d, -1)) {
      h += '<section class="card day"><h2>' + esc(E.prettyDate(d, today)) + '</h2>';
      ['am', 'pm'].forEach(function (s) {
        var log = logOf(d, s);
        var txt, cls;
        if (log) {
          cls = log.status;
          txt = log.status === 'skipped' ? 'Skipped' : E.orderIds(log.used, s, byIdMap()).map(pname).join(', ');
        } else if (d === today) { cls = 'later'; txt = 'Not recorded yet'; }
        else { cls = 'missing'; txt = 'Not recorded — tap to tell me'; }
        h += '<button class="hrow ' + cls + '" data-action="' + (log || d === today ? 'other' : 'ask-day') + '" data-date="' + d + '" data-s="' + s + '"><b>' + sessIcon(s) + ' ' + sessLabel(s) + '</b>' +
          (log ? ' <span class="tag">' + (log.status === 'done' ? 'as suggested' : log.status === 'skipped' ? 'skipped' : 'changed') + '</span>' : '') +
          '<div class="small">' + esc(txt) + '</div></button>';
      });
      h += '</section>';
    }
    if (state.changes.length) {
      h += '<h3 class="group">Recent changes</h3><div class="card list">' + state.changes.slice(0, 20).map(function (c) {
        return '<div class="change"><b>' + esc(E.prettyDate(c.on, today)) + ': ' + esc(c.title) + '</b>' +
          (c.items.length ? '<ul>' + c.items.slice(0, 6).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '') + '</div>';
      }).join('') + '</div>';
    }
    return h;
  }

  // ---------- Settings ----------
  var SKIN_TYPES = ['Normal', 'Normal, tends to dry', 'Dry', 'Oily', 'Combination', 'Sensitive'];
  function screenSettings() {
    var S = state.settings;
    var h = '<section class="card form"><h2>My skin</h2>' +
      '<label>Skin type<select data-setting="type">' + SKIN_TYPES.map(function (t) { return '<option' + (S.skin.type === t ? ' selected' : '') + '>' + t + '</option>'; }).join('') + '</select></label>' +
      '<label>Sensitivities<input data-setting="sensitivities" value="' + esc(S.skin.sensitivities) + '" placeholder="e.g. redness, fragrance"></label>' +
      '<label>Goals<input data-setting="goals" value="' + esc(S.skin.goals) + '" placeholder="e.g. glow, firmness"></label>' +
      '<label>Ingredients to avoid <span class="muted small">(comma-separated)</span><textarea data-setting="avoid" rows="2" placeholder="e.g. linalool, peppermint">' + esc((S.skin.avoid || []).join(', ')) + '</textarea></label>' +
      '<p class="muted small">Products containing these are never suggested.</p></section>';
    h += '<section class="card form"><h2>Routine size</h2>' +
      stepper('Morning steps', 'am', S.steps.am) + stepper('Evening steps', 'pm', S.steps.pm) +
      '<label>Recovery nights between strong products<select data-setting="recovery">' + [1, 2, 3].map(function (n) { return '<option value="' + n + '"' + (S.recoveryNights === n ? ' selected' : '') + '>' + n + '</option>'; }).join('') + '</select></label>' +
      '<p class="muted small">How often each product is used: My products → tap a product.</p></section>';
    h += '<section class="card form"><h2>Backup</h2><p class="muted small">Everything is saved on this phone only. Back up now and then: on iPhone choose “Save to Files”.' +
      (state.lastBackup ? ' Last backup: ' + esc(state.lastBackup) + '.' : ' No backup yet.') + '</p>' +
      '<div class="btnrow"><button class="primary" data-action="backup">Back up</button><label class="secondary filebtn">Restore<input type="file" accept="application/json,.json" data-action="restore-file" hidden></label></div></section>';
    h += '<p class="muted small pad">Skincare planner ' + APP_VERSION + ' · data format ' + Store.CURRENT_VERSION + ' · no accounts, no tracking.</p>';
    return h;
  }
  function stepper(label, s, val) {
    return '<div class="stepper"><span>' + label + '</span><button data-action="steps" data-s="' + s + '" data-d="-1" aria-label="fewer">−</button><b>' + val + '</b><button data-action="steps" data-s="' + s + '" data-d="1" aria-label="more">+</button></div>';
  }

  // ---------- Sheets (panels that slide up) ----------
  function openSheet(html) {
    $sheet.innerHTML = '<div class="backdrop" data-action="close"></div><div class="panel" role="dialog" aria-modal="true"><div class="grab"></div>' + html + '</div>';
    $sheet.classList.add('open');
    document.body.classList.add('noscroll');
  }
  function closeSheet() {
    $sheet.classList.remove('open');
    $sheet.innerHTML = '';
    document.body.classList.remove('noscroll');
    editor = null; addForm = null; pending = null;
  }
  function toast(msg) {
    var t = document.createElement('div');
    t.className = 'toast'; t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 2200);
  }

  function welcomeHtml() {
    return '<h2>Welcome 👋</h2><p>This planner builds your morning and evening routine from your own products, following your rules.</p>' +
      '<ul><li>Tap <b>Done as suggested</b> or <b>I did something else</b> after each routine.</li><li>Use <b>My skin needs something</b> when your skin acts up.</li><li>Your data stays on this phone. Back it up from Settings.</li></ul>' +
      '<p class="muted small">Starting settings: skin “Normal, tends to dry”, 5 morning and 5 evening steps, 1 recovery night between strong products. Change them any time in Settings.</p>' +
      '<button class="primary wide" data-action="close">Let\'s start</button>';
  }

  // "What did you do?" for an unrecorded routine
  function askDayHtml(d, s) {
    var plan = planFor(d, s);
    return '<h2>' + esc(E.prettyDate(d, today)) + ' — ' + sessLabel(s) + '</h2><p>The plan was:</p><ol class="steps small">' +
      plan.ids.map(function (id) { return '<li>' + esc(pname(id)) + '</li>'; }).join('') + '</ol>' +
      '<div class="stack"><button class="primary" data-action="done" data-date="' + d + '" data-s="' + s + '">Done as suggested</button>' +
      '<button class="secondary" data-action="other" data-date="' + d + '" data-s="' + s + '">I did something else</button>' +
      '<button class="secondary" data-action="skip" data-date="' + d + '" data-s="' + s + '">I skipped it</button></div>';
  }

  // ---------- Editor: "I did something else" / edit a future day ----------
  function openEditor(mode, d, s) {
    var plan = planFor(d, s);
    var start;
    if (mode === 'log') { var l = logOf(d, s); start = l ? (l.used || []) : plan.ids; }
    else start = (state.overrides[d] && state.overrides[d][s]) || plan.ids;
    editor = { mode: mode, d: d, s: s, ids: start.slice(), planIds: plan.ids.slice() };
    openSheet(editorHtml());
  }
  function editorHtml() {
    var ed = editor, s = ed.s;
    var map = byIdMap();
    var ids = E.orderIds(ed.ids, s, map);
    var h = '<h2>' + esc(E.prettyDate(ed.d, today)) + ' — ' + sessLabel(s) + '</h2>';
    h += ed.mode === 'log' ? '<p class="muted small">Change the list to what you actually used.</p>' : '<p class="muted small">Change this future routine. The days after it will adjust.</p>';
    if (ed.mode === 'log') h += '<button class="secondary wide" data-action="skip" data-date="' + ed.d + '" data-s="' + s + '">I skipped the whole routine</button>';
    h += '<div class="card list">';
    if (!ids.length) h += '<p class="muted pad">No products.</p>';
    ids.forEach(function (id) {
      var p = map[id];
      var alts = state.products.filter(function (q) {
        return q.id !== id && E.isAvailable(q, ed.d) && status(q) !== 'deleted' && E.slotOfProduct(q) === E.slotOfProduct(p) && ed.ids.indexOf(q.id) < 0;
      });
      h += '<div class="erow"><div class="pl"><div class="pn">' + esc(p.name) + '</div><div class="pb">' + esc(p.brand) + ' · ' + esc(stepLabel(p)) + '</div></div>' +
        (alts.length ? '<select class="swap" data-action="ed-swap" data-id="' + id + '"><option value="">Swap…</option>' + alts.map(function (q) { return '<option value="' + q.id + '">' + esc(q.name) + ' (' + esc(q.brand) + ')</option>'; }).join('') + '</select>' : '') +
        '<button class="mini" data-action="ed-remove" data-id="' + id + '">Skip</button></div>';
    });
    h += '</div>';
    var addable = state.products.filter(function (q) { return E.isAvailable(q, ed.d) && status(q) !== 'deleted' && ed.ids.indexOf(q.id) < 0; });
    var byStep = {};
    addable.forEach(function (q) { (byStep[q.step] = byStep[q.step] || []).push(q); });
    h += '<label>Add a product<select data-action="ed-add"><option value="">Choose…</option>' + E.STEP_CHOICES.filter(function (st) { return byStep[st]; }).map(function (st) {
      return '<optgroup label="' + esc(E.STEP_LABELS[st]) + '">' + byStep[st].map(function (q) { return '<option value="' + q.id + '">' + esc(q.name) + ' (' + esc(q.brand) + ')</option>'; }).join('') + '</optgroup>';
    }).join('') + '</select></label>';
    h += '<div class="btnrow"><button class="secondary" data-action="close">Cancel</button><button class="primary" data-action="ed-save">Save</button></div>';
    return h;
  }

  function saveEditor(force) {
    var ed = editor;
    var warnings = E.checkRoutine(state, today, ed.d, ed.s, ed.ids);
    if (warnings.length && !force) {
      pending = { kind: 'editor' };
      openSheet(warningsHtml(warnings));
      return;
    }
    var d = ed.d, s = ed.s, ids = ed.ids.slice(), mode = ed.mode, planIds = ed.planIds;
    var label = E.prettyDate(d, today) + ' ' + (s === 'am' ? 'morning' : 'evening');
    commit(function () {
      if (mode === 'log') {
        state.log[d] = state.log[d] || {};
        state.log[d][s] = { status: !ids.length ? 'skipped' : (sameSet(ids, planIds) ? 'done' : 'changed'), used: ids, at: new Date().toISOString() };
      } else {
        state.overrides[d] = state.overrides[d] || {};
        state.overrides[d][s] = ids;
      }
    }, { title: (mode === 'log' ? 'Recorded ' : 'Edited ') + label, extra: warnings.length ? 'Saved even though it breaks a rule: ' + esc(warnings.map(function (w) { return w.text; }).join(' ')) : '', extraClass: warnings.length ? 'warnnote' : '' });
  }

  function warningsHtml(warnings) {
    return '<h2>⚠️ This breaks a rule</h2>' + warnings.map(function (w) { return '<div class="note warnnote">' + esc(w.text) + '</div>'; }).join('') +
      '<p>It\'s your decision.</p><div class="btnrow"><button class="secondary" data-action="warn-back">Go back</button><button class="primary" data-action="warn-save">Save anyway</button></div>';
  }

  // ---------- Recording ----------
  function markDone(d, s) {
    var plan = planFor(d, s);
    commit(function () {
      state.log[d] = state.log[d] || {};
      state.log[d][s] = { status: 'done', used: plan.ids.slice(), at: new Date().toISOString() };
    }, { title: 'Recorded ' + E.prettyDate(d, today).toLowerCase() + ' ' + (s === 'am' ? 'morning' : 'evening'), quiet: true, toast: '✓ Saved' });
  }
  function markSkipped(d, s) {
    commit(function () {
      state.log[d] = state.log[d] || {};
      state.log[d][s] = { status: 'skipped', used: [], at: new Date().toISOString() };
    }, { title: 'Skipped ' + E.prettyDate(d, today).toLowerCase() + ' ' + (s === 'am' ? 'morning' : 'evening') });
  }

  // ---------- Skin needs ----------
  function needHtml() {
    return '<h2>My skin needs something</h2><p class="muted small">I\'ll adjust today and the coming days using only your products.</p><div class="grid2">' +
      E.NEEDS.map(function (k) { return '<button class="choice" data-action="add-need" data-kind="' + k + '">' + capital(k) + '</button>'; }).join('') + '</div>' +
      '<h3>Something more serious?</h3><div class="grid2">' +
      E.URGENT.map(function (k) { return '<button class="choice danger" data-action="add-need" data-kind="' + k + '">' + capital(k) + '</button>'; }).join('') + '</div>' +
      '<button class="secondary wide" data-action="close">Cancel</button>';
  }
  function addNeed(kind) {
    if (E.activeNeeds(state, today).some(function (n) { return n.kind === kind; })) { closeSheet(); toast(capital(kind) + ' is already active'); return; }
    var urgent = E.URGENT.indexOf(kind) >= 0;
    var need = { id: uid('need'), kind: kind, start: today, urgent: urgent };
    var extra;
    if (urgent) {
      extra = doctorText(need);
    } else if (E.GENTLE_NEEDS.indexOf(kind) >= 0) {
      extra = 'I made your routines shorter and gentler and paused retinol, peels and other strong products. I\'ll check in with you in 3 days. Tap “It\'s better” when it is.';
    } else {
      var helpers = state.products.filter(function (p) { return status(p) === 'active' && !p.optional && (p.goodFor || []).indexOf(kind) >= 0; });
      extra = helpers.length ? 'I now prefer products the brands recommend for ' + kind + ': ' + esc(helpers.map(function (p) { return p.name; }).join(', ')) + '.'
        : 'None of your products is described by its brand as helping with ' + kind + ', so the routine changes little.';
      var opt = state.products.filter(function (p) { return status(p) === 'active' && p.optional && (p.goodFor || []).indexOf(kind) >= 0; });
      if (opt.length) extra += ' Optional masks that may help: ' + esc(opt.map(function (p) { return p.name; }).join(', ')) + '.';
    }
    commit(function () { state.needs.push(need); }, { title: (urgent ? '⚠️ ' : '') + 'Skin need: ' + kind, extra: extra, extraClass: urgent ? 'dangernote' : '' });
  }
  function needBetter(id) {
    var n = state.needs.filter(function (x) { return x.id === id; })[0];
    if (!n) return;
    var gentle = E.GENTLE_NEEDS.indexOf(n.kind) >= 0 || n.urgent;
    var extra = 'Great! ';
    if (gentle) {
      var strongs = state.products.filter(function (p) { return p.strong && !p.optional && status(p) === 'active'; })
        .sort(function (a, b) { return (a.strong === 'retinol' ? 0 : 1) - (b.strong === 'retinol' ? 0 : 1); });
      extra += 'Strong products come back gradually, one at a time, at half their usual nights for 2 weeks: ' +
        esc(strongs.map(function (p, i) { return p.name + ' from ' + E.prettyDate(E.addDays(today, 1 + 4 * i), today).toLowerCase(); }).join(', ')) + '.';
    }
    commit(function () { n.betterOn = today; }, { title: capital(n.kind) + ' is better', extra: extra });
  }

  // ---------- Products: ran out / bought again / pause / delete ----------
  function ranOutHtml(id) {
    var p = P(id);
    return '<h2>Ran out of ' + esc(p.name) + '?</h2><p>It moves to the “Ran out” list and leaves your upcoming routines. Its details and history are kept.</p>' +
      '<div class="btnrow"><button class="secondary" data-action="close">Cancel</button><button class="primary" data-action="ranout-yes" data-id="' + id + '">Yes, I ran out</button></div>';
  }
  function doRanOut(id) {
    var p = P(id);
    var slot = E.slotOfProduct(p);
    var subs = state.products.filter(function (q) {
      return q !== p && status(q) === 'active' && !q.optional && !q.strong && E.slotOfProduct(q) === slot;
    });
    if (p.strong) subs = state.products.filter(function (q) { return q !== p && q.strong && !q.optional && status(q) === 'active'; });
    var beforePlan = E.plansFor(state, today, today, today).plans[today];
    commit(function () {
      p.offPeriods.push({ from: today, to: null, reason: 'ranout' });
      Object.keys(state.overrides).forEach(function (d) {
        if (d < today) return;
        ['am', 'pm'].forEach(function (s) {
          var o = state.overrides[d][s];
          if (o) state.overrides[d][s] = o.filter(function (x) { return x !== id; });
        });
      });
    }, { title: 'Ran out: ' + p.name, extra: ranOutMessage(p, subs, beforePlan), extraClass: subs.length ? '' : 'dangernote' });
  }
  function ranOutMessage(p, subs, beforePlan) {
    var label = E.STEP_LABELS[p.step].toLowerCase();
    if (!subs.length) {
      if (p.step === 'sunscreen') return '⚠️ <b>You have no other sunscreen.</b> Please buy one as soon as you can. Until then, stay out of strong sun and cover up (shade, hat). Your morning routine will warn you every day.';
      if (p.strong) return 'You have no other ' + (p.strong === 'retinol' ? 'retinol' : 'exfoliating') + ' product. Strong nights will simply be skipped until you buy it again.';
      return '<b>You have no other ' + esc(label) + '.</b> That step is left out of your routines until you buy one.';
    }
    var after = E.plansFor(state, today, today, today).plans[today];
    var msg = [];
    ['am', 'pm'].forEach(function (s) {
      if (logOf(today, s)) return;
      if (beforePlan[s].ids.indexOf(p.id) < 0) return;
      var added = after[s].ids.filter(function (x) { return beforePlan[s].ids.indexOf(x) < 0; });
      if (added.length) msg.push('Today ' + (s === 'am' ? 'morning' : 'evening') + ': use <b>' + esc(added.map(pname).join(', ')) + '</b> instead.');
    });
    if (!msg.length) msg.push('Replacements from what you have: ' + esc(subs.map(function (q) { return q.name; }).join(', ')) + '.');
    return msg.join(' ');
  }
  function closeOff(id, reason, title) {
    var p = P(id);
    commit(function () {
      p.offPeriods.forEach(function (o) { if (!o.to && o.reason === reason) o.to = today; });
    }, { title: title + ': ' + p.name, extra: reason === 'ranout' ? 'Back in your rotation from today.' : '' });
  }
  function openOff(id, reason, title, extra) {
    var p = P(id);
    commit(function () { p.offPeriods.push({ from: today, to: null, reason: reason }); }, { title: title + ': ' + p.name, extra: extra || '' });
  }

  // product details + edit
  function productHtml(id) {
    var p = P(id);
    var st = status(p);
    var h = '<h2>' + esc(p.name) + '</h2><p class="muted small">' + esc(p.brand) + ' · ' + esc(p.fullName || p.name) + '</p>';
    h += '<dl class="info">' +
      row('Main use', p.mainUse) + row('Active ingredients', (p.actives || []).map(function (a) { return a.name + ' — ' + a.does; }).join('\n')) +
      row('When', (p.time === 'both' ? 'Morning and evening' : p.time === 'AM' ? 'Morning' : 'Evening') + (p.timeWhy ? ' — ' + p.timeWhy : '')) +
      row('Brand says how often', p.brandFrequency) + row('May help', p.helps) + row('May make worse', p.mayWorsen) + row('Notes', p.notes) +
      (p.url ? '<dt>Source</dt><dd><a href="' + esc(p.url) + '" target="_blank" rel="noopener">Brand page</a></dd>' : '') + '</dl>';
    h += '<div class="form"><h3>Edit</h3>' +
      '<label>Name<input id="pf-name" value="' + esc(p.name) + '"></label>' +
      '<label>Brand<input id="pf-brand" value="' + esc(p.brand) + '"></label>' +
      '<label>Step<select id="pf-step">' + E.STEP_CHOICES.map(function (s) { return '<option value="' + s + '"' + (p.step === s ? ' selected' : '') + '>' + E.STEP_LABELS[s] + '</option>'; }).join('') + '</select></label>' +
      '<label>When<select id="pf-time">' + [['both', 'Morning and evening'], ['AM', 'Morning only'], ['PM', 'Evening only']].map(function (t) { return '<option value="' + t[0] + '"' + (p.time === t[0] ? ' selected' : '') + '>' + t[1] + '</option>'; }).join('') + '</select></label>' +
      '<div class="two"><label>Mornings / week<input id="pf-am" type="number" min="0" max="7" inputmode="numeric" value="' + p.perWeek.am + '"></label>' +
      '<label>Evenings / week<input id="pf-pm" type="number" min="0" max="7" inputmode="numeric" value="' + p.perWeek.pm + '"></label></div>' +
      '<p class="muted small">Brand: ' + esc(p.brandFrequency || 'not stated') + '</p>' +
      '<label class="check"><input id="pf-optional" type="checkbox"' + (p.optional ? ' checked' : '') + '> Optional — never scheduled, I add it myself</label>' +
      '<label>Strength<select id="pf-strong">' + [['', 'Normal'], ['retinol', 'Strong: retinol / retinoid'], ['acid', 'Strong: exfoliating acid / peel']].map(function (t) { return '<option value="' + t[0] + '"' + ((p.strong || '') === t[0] ? ' selected' : '') + '>' + t[1] + '</option>'; }).join('') + '</select></label>' +
      '<label class="check"><input id="pf-vitc" type="checkbox"' + (p.vitC ? ' checked' : '') + '> Vitamin C serum</label>' +
      '<h3>My preferences</h3>' +
      '<label class="check"><input id="pf-fav-am" type="checkbox"' + (p.favorite && p.favorite.am ? ' checked' : '') + '> Favourite for mornings (used whenever possible on normal days)</label>' +
      '<label class="check"><input id="pf-fav-pm" type="checkbox"' + (p.favorite && p.favorite.pm ? ' checked' : '') + '> Favourite for evenings</label>' +
      '<label>Goes well with <span class="muted small">(preferred in the same routine)</span><select id="pf-pair" multiple size="4">' +
      state.products.filter(function (q) { return q.id !== p.id && status(q) !== 'deleted' && !q.optional && E.slotOfProduct(q) !== E.slotOfProduct(p); })
        .sort(function (a, b) { return (E.STEP_LABELS[a.step] + a.name) < (E.STEP_LABELS[b.step] + b.name) ? -1 : 1; })
        .map(function (q) { return '<option value="' + q.id + '"' + ((p.pairWith || []).indexOf(q.id) >= 0 ? ' selected' : '') + '>' + esc(E.STEP_LABELS[q.step] + ': ' + q.name + ' (' + q.brand + ')') + '</option>'; }).join('') +
      '</select></label>' +
      '<label class="check"><input id="pf-intro" type="checkbox"' + (introNow(p) ? ' checked' : '') + '> Introduce slowly (3 weeks: 2×, then 4×, then daily)</label>' +
      (introNow(p) ? '<p class="muted small">' + esc(introText(p)) + '</p>' : '') +
      '<label>Ingredient list<textarea id="pf-ing" rows="4">' + esc(p.ingredients) + '</textarea></label>' +
      '<button class="primary wide" data-action="product-save" data-id="' + id + '">Save changes</button></div>';
    h += '<div class="stack">';
    if (st === 'active') h += '<button class="secondary" data-action="ranout" data-id="' + id + '">I ran out</button><button class="secondary" data-action="pause" data-id="' + id + '">Pause</button>';
    if (st === 'paused') h += '<button class="secondary" data-action="resume" data-id="' + id + '">Resume</button>';
    if (st === 'ranout') h += '<button class="primary" data-action="bought" data-id="' + id + '">I bought it again</button>';
    h += '<button class="danger-btn" data-action="delete" data-id="' + id + '">Delete product</button><button class="secondary" data-action="close">Close</button></div>';
    return h;
  }
  function introNow(p) { return !!(p.intro && E.daysBetween(p.intro.start, today) < 21); }
  function introText(p) {
    var i = E.introInfo(p, today);
    if (!i) return 'Starts ' + E.prettyDate(p.intro.start, today).toLowerCase() + '.';
    return 'Week ' + i.week + ' of 3: up to ' + i.max + ' times this week' + (i.spaced ? ', never two days in a row' : '') + '. Not on strong nights or while your skin needs something.';
  }
  function row(k, v) { return v ? '<dt>' + esc(k) + '</dt><dd>' + esc(v).replace(/\n/g, '<br>') + '</dd>' : ''; }

  function readProductForm() {
    function v(id) { return document.getElementById(id); }
    var num = function (x) { var n = parseInt(v(x).value, 10); return isNaN(n) ? 0 : Math.max(0, Math.min(7, n)); };
    return {
      name: v('pf-name').value.trim(), brand: v('pf-brand').value.trim(), step: v('pf-step').value, time: v('pf-time').value,
      perWeek: { am: num('pf-am'), pm: num('pf-pm') }, optional: v('pf-optional').checked, strong: v('pf-strong').value || null,
      vitC: v('pf-vitc').checked, ingredients: v('pf-ing').value.trim(),
      favorite: { am: v('pf-fav-am').checked, pm: v('pf-fav-pm').checked },
      pairWith: Array.prototype.filter.call(v('pf-pair').options, function (o) { return o.selected; }).map(function (o) { return o.value; }),
      intro: v('pf-intro').checked
    };
  }
  function productSave(id, force) {
    var p = P(id), f = readProductForm();
    if (!f.name) { toast('Please enter a name'); return; }
    var warn = [];
    ['am', 'pm'].forEach(function (s) {
      var b = p.brandPerWeek && p.brandPerWeek[s];
      if (b != null && f.perWeek[s] > b) warn.push({ text: (s === 'am' ? 'Mornings' : 'Evenings') + ': ' + f.perWeek[s] + ' a week is above the brand\'s directions (' + b + ' a week). Brand: ' + (p.brandFrequency || '') });
    });
    if (f.strong === 'retinol' && f.perWeek.am > 0) warn.push({ text: 'Retinol is evening only (your rule). Mornings will be ignored for this product.' });
    var hits = E.avoidedHits({ ingredients: f.ingredients, actives: p.actives }, state.settings.skin.avoid);
    if (hits.length) warn.push({ text: 'Contains ' + hits.join(', ') + ', which you said to avoid. It won\'t be suggested.' });
    if (warn.length && !force) { pending = { kind: 'product', id: id }; openSheet(warningsHtml(warn)); return; }
    commit(function () {
      p.name = f.name; p.brand = f.brand || p.brand; p.step = f.step; p.time = f.time; p.perWeek = f.perWeek;
      p.optional = f.optional; p.strong = f.strong; p.vitC = f.vitC; p.ingredients = f.ingredients;
      p.favorite = f.favorite; p.pairWith = f.pairWith;
      if (f.intro && !introNow(p)) p.intro = { start: today };
      if (!f.intro && introNow(p)) p.intro = null;
    }, { title: 'Edited ' + f.name });
  }

  // ---------- Add a product ----------
  function addHtml() {
    var a = addForm;
    var h = '<h2>Add a product</h2>';
    h += '<div class="form"><label>Name<input id="af-name" value="' + esc(a.name) + '" placeholder="e.g. Hydrating Serum"></label>' +
      '<label>Brand<input id="af-brand" value="' + esc(a.brand) + '"></label>' +
      '<label>Paste the ingredient list<textarea id="af-ing" rows="5" placeholder="Water, Glycerin, Niacinamide, …">' + esc(a.ingredients) + '</textarea></label>' +
      '<button class="primary wide" data-action="af-check">Check ingredients</button></div>';
    if (a.result) {
      var r = a.result, sg = a.sug;
      h += '<div class="card">';
      if (r.found.length) {
        h += '<h3>Active ingredients I recognized</h3><ul>' + r.found.map(function (f) { return '<li><b>' + esc(f.label) + '</b> — ' + esc(f.does) + '</li>'; }).join('') + '</ul>';
        if (r.ignored.length) h += '<p class="muted small">Not counted: ' + esc(r.ignored.join('; ')) + '</p>';
        h += '<p class="muted small">These are suggestions. Please check and correct them before adding.</p>';
      } else {
        h += '<div class="note warnnote">I didn\'t recognize any active ingredients' + (r.count ? '' : ' (the list is empty)') + '. Please fill in the details yourself.</div>';
      }
      h += '<div class="form">' +
        '<label>Main use<input id="af-use" value="' + esc(sg.mainUse) + '"></label>' +
        '<label>Step<select id="af-step">' + E.STEP_CHOICES.map(function (s) { return '<option value="' + s + '"' + (sg.step === s ? ' selected' : '') + '>' + E.STEP_LABELS[s] + '</option>'; }).join('') + '</select></label>' +
        '<label>When<select id="af-time">' + [['both', 'Morning and evening'], ['AM', 'Morning only'], ['PM', 'Evening only']].map(function (t) { return '<option value="' + t[0] + '"' + (sg.time === t[0] ? ' selected' : '') + '>' + t[1] + '</option>'; }).join('') + '</select></label>' +
        '<div class="two"><label>Mornings / week<input id="af-am" type="number" min="0" max="7" value="' + sg.perWeek.am + '"></label><label>Evenings / week<input id="af-pm" type="number" min="0" max="7" value="' + sg.perWeek.pm + '"></label></div>' +
        '<label>Strength<select id="af-strong">' + [['', 'Normal'], ['retinol', 'Strong: retinol / retinoid'], ['acid', 'Strong: exfoliating acid / peel']].map(function (t) { return '<option value="' + t[0] + '"' + ((sg.strong || '') === t[0] ? ' selected' : '') + '>' + t[1] + '</option>'; }).join('') + '</select></label>' +
        '<label class="check"><input id="af-vitc" type="checkbox"' + (sg.vitC ? ' checked' : '') + '> Vitamin C serum</label>' +
        '<label class="check"><input id="af-optional" type="checkbox"' + (/mask/.test(sg.step) ? ' checked' : '') + '> Optional — never scheduled, I add it myself</label>' +
        '<label class="check"><input id="af-intro" type="checkbox" checked> Introduce slowly (recommended for anything new to your skin)</label>' +
        '<label class="check"><input id="af-confirm" type="checkbox"> I checked these details</label>' +
        '<button class="primary wide" data-action="af-add">Add to my products</button></div></div>';
    }
    h += '<button class="secondary wide" data-action="close">Cancel</button>';
    return h;
  }
  function afCheck() {
    addForm.name = document.getElementById('af-name').value.trim();
    addForm.brand = document.getElementById('af-brand').value.trim();
    addForm.ingredients = document.getElementById('af-ing').value.trim();
    if (!addForm.name) { toast('Please enter a name'); return; }
    var r = E.recognize(addForm.name, addForm.ingredients);
    addForm.result = r; addForm.sug = r.suggestion;
    openSheet(addHtml());
  }
  function afAdd() {
    if (!document.getElementById('af-confirm').checked) { toast('Please confirm you checked the details'); return; }
    var g = function (id) { return document.getElementById(id); };
    var num = function (x) { var n = parseInt(g(x).value, 10); return isNaN(n) ? 0 : Math.max(0, Math.min(7, n)); };
    var r = addForm.result;
    var p = {
      id: uid('p'), brand: addForm.brand || 'Other', name: addForm.name, fullName: addForm.name, type: E.STEP_LABELS[g('af-step').value],
      step: g('af-step').value, url: '', mainUse: g('af-use').value.trim(),
      actives: r.found.map(function (f) { return { name: f.label, does: f.does }; }),
      time: g('af-time').value, timeWhy: 'Your choice', brandFrequency: 'You entered: ' + num('af-am') + ' mornings, ' + num('af-pm') + ' evenings a week',
      brandPerWeek: { am: null, pm: null }, perWeek: { am: num('af-am'), pm: num('af-pm') },
      helps: '', mayWorsen: '', notes: 'Added by you on ' + today + '. Details suggested from the ingredient list and confirmed by you.',
      ingredients: addForm.ingredients, strong: g('af-strong').value || null, vitC: g('af-vitc').checked, optional: g('af-optional').checked,
      goodFor: [], avoidFor: [], addedOn: today, seed: false, offPeriods: [],
      favorite: { am: false, pm: false }, pairWith: [], intro: g('af-intro').checked ? { start: today } : null
    };
    var hits = E.avoidedHits(p, state.settings.skin.avoid);
    commit(function () { state.products.push(p); },
      { title: 'Added ' + p.name, extra: hits.length ? '⚠️ It contains ' + esc(hits.join(', ')) + ', which you said to avoid, so it won\'t be suggested.' : 'It now joins the rotation for its step.' });
  }

  // ---------- Settings ----------
  function saveSetting(key, value) {
    var S = state.settings;
    var extra = '';
    commit(function () {
      if (key === 'type') S.skin.type = value;
      if (key === 'sensitivities') S.skin.sensitivities = value;
      if (key === 'goals') S.skin.goals = value;
      if (key === 'recovery') S.recoveryNights = parseInt(value, 10);
      if (key === 'avoid') {
        S.skin.avoid = value.split(',').map(function (x) { return x.trim(); }).filter(Boolean);
        var hit = state.products.filter(function (p) { return status(p) === 'active' && E.avoidedHits(p, S.skin.avoid).length; });
        extra = hit.length ? 'These products contain an ingredient you avoid and won\'t be suggested: ' + esc(hit.map(function (p) { return p.name; }).join(', ')) + '.' : 'None of your products contains these ingredients.';
        var unknown = state.products.filter(function (p) { return status(p) === 'active' && !p.ingredients; });
        if (S.skin.avoid.length && unknown.length) extra += ' Can\'t check (no ingredient list): ' + esc(unknown.map(function (p) { return p.name; }).join(', ')) + '.';
      }
    }, { title: 'Settings changed', extra: extra, quiet: key === 'sensitivities' || key === 'goals' || key === 'type', toast: 'Saved' });
  }

  // ---------- Backup / restore ----------
  function doBackup() {
    Store.shareBackup(state, today).then(function () {
      state.lastBackup = today; Store.save(state); render(); toast('Backup ready');
    }).catch(function (e) { if (e && e.name !== 'AbortError') toast('Backup failed: ' + e.message); });
  }
  function doRestoreFile(input) {
    var f = input.files && input.files[0];
    if (!f) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = Store.parseBackup(reader.result);
        pending = { kind: 'restore', text: reader.result };
        openSheet('<h2>Restore this backup?</h2><p>It replaces everything on this phone with the backup (' + data.products.length + ' products, ' + Object.keys(data.log).length + ' recorded days). A safety copy of your current data is kept.</p>' +
          '<div class="btnrow"><button class="secondary" data-action="close">Cancel</button><button class="primary" data-action="restore-yes">Restore</button></div>');
      } catch (e) { toast(e.message); }
      input.value = '';
    };
    reader.readAsText(f);
  }

  // ---------- Events ----------
  function onClick(e) {
    var t = e.target.closest('[data-action]');
    if (!t || t.tagName === 'SELECT' || t.tagName === 'INPUT') return;
    var a = t.dataset.action, d = t.dataset.date, s = t.dataset.s, id = t.dataset.id;
    switch (a) {
      case 'tab': tab = t.dataset.tab; window.scrollTo(0, 0); render(); break;
      case 'close': closeSheet(); break;
      case 'done': markDone(d, s); break;
      case 'other': openEditor('log', d, s); break;
      case 'skip': markSkipped(d, s); break;
      case 'ask-day': openSheet(askDayHtml(d, s)); break;
      case 'edit-future': openEditor('override', d, s); break;
      case 'reset-ov': commit(function () { delete state.overrides[d][s]; }, { title: 'Back to the suggestion for ' + E.prettyDate(d, today).toLowerCase() }); break;
      case 'ed-remove': editor.ids = editor.ids.filter(function (x) { return x !== id; }); openSheet(editorHtml()); break;
      case 'ed-save': saveEditor(false); break;
      case 'warn-back':
        if (pending && pending.kind === 'editor') { pending = null; openSheet(editorHtml()); }
        else if (pending && pending.kind === 'product') { var pid = pending.id; pending = null; openSheet(productHtml(pid)); }
        else closeSheet();
        break;
      case 'warn-save':
        if (pending && pending.kind === 'editor') { pending = null; saveEditor(true); }
        else if (pending && pending.kind === 'product') { pending.force = true; productSaveForced(pending.id); }
        break;
      case 'need': openSheet(needHtml()); break;
      case 'add-need': addNeed(t.dataset.kind); break;
      case 'better': needBetter(t.dataset.need); break;
      case 'still': commit(function () { state.needs.forEach(function (n) { if (n.id === t.dataset.need) n.lastCheckin = today; }); }, { title: 'Still treating it', quiet: true, toast: 'OK — I\'ll ask again in 3 days' }); break;
      case 'ranout': openSheet(ranOutHtml(id)); break;
      case 'ranout-yes': doRanOut(id); break;
      case 'bought': closeOff(id, 'ranout', 'Bought again'); break;
      case 'pause': openOff(id, 'paused', 'Paused', 'It stays in My products but won\'t be suggested until you resume it.'); break;
      case 'resume': closeOff(id, 'paused', 'Resumed'); break;
      case 'delete': openSheet('<h2>Delete ' + esc(P(id).name) + '?</h2><p>It disappears from your lists. Your history keeps its name.</p><div class="btnrow"><button class="secondary" data-action="close">Cancel</button><button class="danger-btn" data-action="delete-yes" data-id="' + id + '">Delete</button></div>'); break;
      case 'delete-yes': openOff(id, 'deleted', 'Deleted'); break;
      case 'pfilter': productFilter = t.dataset.f; render(); break;
      case 'product': openSheet(productHtml(id)); break;
      case 'product-save': productSave(id, false); break;
      case 'add-product': addForm = { name: '', brand: '', ingredients: '', result: null }; openSheet(addHtml()); break;
      case 'af-check': afCheck(); break;
      case 'af-add': afAdd(); break;
      case 'steps':
        var key = s, nv = Math.max(2, Math.min(7, state.settings.steps[key] + parseInt(t.dataset.d, 10)));
        if (nv !== state.settings.steps[key]) commit(function () { state.settings.steps[key] = nv; }, { title: (key === 'am' ? 'Morning' : 'Evening') + ' steps: ' + nv });
        break;
      case 'backup': doBackup(); break;
      case 'restore-yes':
        try { state = Store.restore(pending.text); closeSheet(); render(); toast('Backup restored'); } catch (err) { toast(err.message); }
        break;
      case 'update-app':
        if (waitingWorker) waitingWorker.postMessage('skipWaiting'); else location.reload();
        t.disabled = true; t.textContent = 'Updating…';
        break;
    }
  }
  var productSaveForced = function (id) { productSave(id, true); };

  function onChange(e) {
    var t = e.target;
    if (t.dataset.setting) { saveSetting(t.dataset.setting, t.value); return; }
    var a = t.dataset.action;
    if (a === 'ed-swap' && t.value) {
      var i = editor.ids.indexOf(t.dataset.id);
      if (i >= 0) editor.ids[i] = t.value;
      openSheet(editorHtml());
    }
    if (a === 'ed-add' && t.value) { editor.ids.push(t.value); openSheet(editorHtml()); }
    if (a === 'restore-file') doRestoreFile(t);
  }
  function onInput() { }

  // ---------- Offline + updates ----------
  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    var reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (reloading) return;
      reloading = true;
      location.reload();
    });
    function offer(worker) {
      waitingWorker = worker;
      if (document.querySelector('.toast.update')) return;
      var b = document.createElement('div');
      b.className = 'toast update';
      b.innerHTML = 'A new version is ready. Your data is safe. <button data-action="update-app">Update</button>';
      document.body.appendChild(b);
    }
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
      reg.addEventListener('updatefound', function () {
        var nw = reg.installing;
        nw && nw.addEventListener('statechange', function () {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) offer(nw);
        });
      });
      // check for a new version whenever the app comes back to the screen
      document.addEventListener('visibilitychange', function () { if (!document.hidden) reg.update().catch(function () { }); });
    }).catch(function () { });
  }

  window.App = { init: init, _state: function () { return state; } };
  document.addEventListener('DOMContentLoaded', init);
})();
