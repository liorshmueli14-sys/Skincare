/*
  engine.js — the "brain" of the planner.
  It has no screen code. It takes your saved data and answers:
    - what should I use this morning / evening, and why?
    - does this routine break one of my rules?
    - what changed in the coming days after an edit?
  Because it is separate from the screens, the 14-day test can run it directly.
*/
(function (root) {
  'use strict';

  // ---------- Dates (always "YYYY-MM-DD" text, local calendar days) ----------
  function addDays(dateStr, n) {
    var p = dateStr.split('-').map(Number);
    var dt = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n));
    return dt.toISOString().slice(0, 10);
  }
  function daysBetween(a, b) { // how many days from a to b (b - a)
    var pa = a.split('-').map(Number), pb = b.split('-').map(Number);
    return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
  }
  function todayStr(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  var DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function dayName(dateStr) {
    var p = dateStr.split('-').map(Number);
    return DAY_NAMES[new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay()];
  }
  function prettyDate(dateStr, today) {
    if (today) {
      var diff = daysBetween(today, dateStr);
      if (diff === 0) return 'Today';
      if (diff === 1) return 'Tomorrow';
      if (diff === -1) return 'Yesterday';
    }
    var p = dateStr.split('-').map(Number);
    return dayName(dateStr) + ' ' + p[2] + '/' + p[1];
  }

  // ---------- Steps ----------
  // Order you apply things in.
  var APPLY_ORDER = {
    am: ['cleanser', 'mask-rinse', 'eye', 'serum', 'serum2', 'serum3', 'moisturizer', 'mask-overnight', 'sunscreen'],
    pm: ['balm', 'cleanser', 'mask-rinse', 'eye', 'serum', 'serum2', 'serum3', 'moisturizer', 'mask-overnight']
  };
  // Which steps to keep when you ask for fewer steps (most important first).
  var STEP_PRIORITY = {
    am: ['cleanser', 'sunscreen', 'moisturizer', 'serum', 'eye', 'serum2', 'serum3'],
    pm: ['cleanser', 'moisturizer', 'serum', 'balm', 'eye', 'serum2', 'serum3']
  };
  var STEP_LABELS = {
    balm: 'Cleansing balm', cleanser: 'Cleanser', eye: 'Eye', serum: 'Serum', serum2: 'Serum', serum3: 'Serum',
    moisturizer: 'Moisturizer', sunscreen: 'Sunscreen', 'mask-rinse': 'Rinse-off mask', 'mask-overnight': 'Overnight mask',
    treatment: 'Treatment'
  };
  var STEP_CHOICES = ['cleanser', 'balm', 'eye', 'serum', 'treatment', 'moisturizer', 'sunscreen', 'mask-rinse', 'mask-overnight'];

  function slotAccepts(slot, step) {
    if (slot === 'serum' || slot === 'serum2' || slot === 'serum3') return step === 'serum' || step === 'treatment';
    return slot === step;
  }
  function slotOfProduct(p) { return (p.step === 'treatment') ? 'serum' : p.step; }

  // ---------- Skin needs ----------
  var NEEDS = ['redness', 'dryness', 'irritation', 'breakouts', 'dullness', 'oiliness'];
  var URGENT = ['burning', 'swelling', 'rash', 'pain'];
  var GENTLE_NEEDS = ['redness', 'dryness', 'irritation'];

  function activeNeeds(state, date) {
    return (state.needs || []).filter(function (n) {
      return n.start <= date && (!n.betterOn || n.betterOn > date);
    });
  }
  function isGentle(needs) {
    return needs.some(function (n) { return GENTLE_NEEDS.indexOf(n.kind) >= 0 || n.urgent; });
  }

  // After a gentle need gets better, strong products come back one at a time:
  // the 1st on day 1, the 2nd on day 5, each at half its weekly number until day 14.
  function rampInfo(state, date) {
    var latest = null;
    (state.needs || []).forEach(function (n) {
      var gentle = GENTLE_NEEDS.indexOf(n.kind) >= 0 || n.urgent;
      if (gentle && n.betterOn && n.betterOn <= date) {
        if (!latest || n.betterOn > latest) latest = n.betterOn;
      }
    });
    if (!latest) return null;
    var d = daysBetween(latest, date);
    if (d >= 14) return null;
    return { since: latest, day: d };
  }

  // A product you are introducing slowly: 3 weeks.
  // Week 1: up to 2 times, week 2: up to 4 times (never two days in a row), week 3: once a day. Then normal.
  var INTRO_MAX = [2, 4, 7];
  function introInfo(p, date) {
    if (!p.intro || !p.intro.start) return null;
    var d = daysBetween(p.intro.start, date);
    if (d < 0 || d >= 21) return null;
    var w = Math.floor(d / 7);
    return { day: d, week: w + 1, max: INTRO_MAX[w], spaced: w < 2 };
  }

  // ---------- Product availability ----------
  function isAvailable(p, date) {
    if (p.addedOn && p.addedOn > date) return false;
    var off = (p.offPeriods || []).some(function (o) {
      return o.from <= date && (!o.to || o.to > date);
    });
    return !off;
  }
  function currentStatus(p, today) {
    var open = (p.offPeriods || []).filter(function (o) { return !o.to; });
    if (open.length) return open[open.length - 1].reason; // 'ranout' | 'paused' | 'deleted'
    return 'active';
  }
  function sessionAllowed(p, s) {
    if (p.strong === 'retinol' && s === 'am') return false; // rule: retinol is evening only
    if (p.time === 'AM') return s === 'am';
    if (p.time === 'PM') return s === 'pm';
    return true;
  }

  function normalize(t) { return String(t || '').toLowerCase(); }
  function avoidedHits(p, avoidList) {
    var text = normalize(p.ingredients) + ' | ' + normalize((p.actives || []).map(function (a) { return a.name; }).join(', '));
    return (avoidList || []).filter(function (a) {
      a = normalize(a).trim();
      return a && text.indexOf(a) >= 0;
    });
  }

  // ---------- Simulation context ----------
  function newCtx(state, today) {
    var byId = {};
    state.products.forEach(function (p) { byId[p.id] = p; });
    return {
      state: state, S: state.settings, byId: byId, today: today,
      used: {},           // used[date] = {am:[ids], pm:[ids]} (what you did, or what we assume)
      unknown: {},        // unknown[date][s] = true when a past routine was not recorded
      lastUsed: { am: {}, pm: {} },
      lastMain: { am: {}, pm: {} },
      plans: {}
    };
  }

  function usesIn(ctx, pid, s, fromDate, toDate) {
    var n = 0;
    for (var d = fromDate; d <= toDate; d = addDays(d, 1)) {
      var u = ctx.used[d];
      if (!u) continue;
      (s ? [s] : ['am', 'pm']).forEach(function (ss) {
        if (u[ss] && u[ss].indexOf(pid) >= 0) n++;
      });
    }
    return n;
  }
  function lastStrongBefore(ctx, date) {
    // most recent day before `date` with any strong product (either session)
    for (var i = 1; i <= 21; i++) {
      var d = addDays(date, -i);
      var u = ctx.used[d];
      if (!u) continue;
      var hit = null;
      ['am', 'pm'].forEach(function (s) {
        (u[s] || []).forEach(function (id) {
          var p = ctx.byId[id];
          if (p && p.strong) hit = { date: d, product: p };
        });
      });
      if (hit) return hit;
    }
    return null;
  }

  function weeklyLimit(p, s, ctx, date) {
    var n = (p.perWeek && p.perWeek[s] != null) ? p.perWeek[s] : 7;
    if (p.strong) {
      var r = rampInfo(ctx.state, date);
      if (r) n = Math.ceil(n / 2);
    }
    return n;
  }

  function strongAllowedByRamp(p, ctx, date) {
    var r = rampInfo(ctx.state, date);
    if (!r) return true;
    var strongs = ctx.state.products.filter(function (x) { return x.strong && x.optional !== true; })
      .sort(function (a, b) { return (a.strong === 'retinol' ? 0 : 1) - (b.strong === 'retinol' ? 0 : 1); });
    var idx = strongs.indexOf(p);
    if (idx < 0) idx = strongs.length;
    var firstDay = 1 + 4 * idx;
    return r.day >= firstDay;
  }

  // Products that may have caused an urgent reaction (strong or new, used in the 3 days before it started)
  function likelyCauses(state, need) {
    var ids = {};
    var byId = {};
    state.products.forEach(function (p) { byId[p.id] = p; });
    for (var i = 0; i <= 3; i++) {
      var d = addDays(need.start, -i);
      var l = state.log && state.log[d];
      if (!l) continue;
      ['am', 'pm'].forEach(function (s) {
        if (l[s] && l[s].status !== 'skipped') (l[s].used || []).forEach(function (id) {
          var p = byId[id];
          if (!p) return;
          var isNew = (p.addedOn && daysBetween(p.addedOn, need.start) <= 14 && !p.seed) || introInfo(p, need.start);
          if (p.strong || p.vitC || isNew) ids[id] = true;
        });
      });
    }
    return Object.keys(ids).map(function (id) { return byId[id]; });
  }

  // ---------- Building one routine ----------
  function eligible(p, s, date, ctx, needs, reasonsOut) {
    if (!isAvailable(p, date)) return false;
    if (p.optional) return false;                // masks: only when you add them yourself
    if (!sessionAllowed(p, s)) return false;
    if (avoidedHits(p, ctx.S.skin.avoid).length) return false;
    var lim = weeklyLimit(p, s, ctx, date);
    if (lim <= 0) return false;
    var used = usesIn(ctx, p.id, s, addDays(date, -6), addDays(date, -1));
    if (used >= lim) return false;
    // introducing slowly
    var intro = introInfo(p, date);
    if (intro) {
      if (needs.length) return false; // never start something new while your skin is reacting
      var usedToday = ((ctx.used[date] && ctx.used[date].am) || []).indexOf(p.id) >= 0 && s === 'pm';
      if (usedToday) return false; // once a day
      if (usesIn(ctx, p.id, null, addDays(date, -6), addDays(date, -1)) >= intro.max) return false;
      if (intro.spaced && usesIn(ctx, p.id, null, addDays(date, -1), addDays(date, -1)) > 0) return false;
    }
    // urgent reaction: never suggest the likely cause
    var urgent = needs.filter(function (n) { return n.urgent; });
    for (var i = 0; i < urgent.length; i++) {
      if (likelyCauses(ctx.state, urgent[i]).indexOf(p) >= 0) return false;
    }
    return true;
  }

  function needScore(p, needs) {
    var s = 0, matched = [];
    needs.forEach(function (n) {
      if ((p.goodFor || []).indexOf(n.kind) >= 0) { s += 100; matched.push(n.kind); }
      if ((p.avoidFor || []).indexOf(n.kind) >= 0) { s -= 100; }
    });
    return { score: s, matched: matched };
  }

  function planRoutine(date, s, ctx) {
    var S = ctx.S;
    var needs = activeNeeds(ctx.state, date);
    var gentle = isGentle(needs);
    var notes = [];
    var steps = Math.max(2, Math.min(7, (S.steps && S.steps[s]) || 5));
    var slots = STEP_PRIORITY[s].slice(0, steps);
    if (gentle) {
      slots = slots.filter(function (x) { return x !== 'eye' && x !== 'serum2' && x !== 'serum3'; });
      notes.push('Gentler, shorter routine while you treat ' + needs.map(function (n) { return n.kind; }).join(', ') + '.');
    }
    var all = ctx.state.products;
    var pool = all.filter(function (p) { return eligible(p, s, date, ctx, needs); });

    // 1) Strong evening product?
    var strongPick = null, strongReason = '';
    if (s === 'pm' && slots.indexOf('serum') >= 0) {
      var last = lastStrongBefore(ctx, date);
      // a strong product used this morning (e.g. a mask you added) also counts
      ((ctx.used[date] && ctx.used[date].am) || []).forEach(function (id) {
        var sp = ctx.byId[id];
        if (sp && sp.strong) last = { date: addDays(date, -1), product: sp, sameDay: true };
      });
      var gap = last ? daysBetween(last.date, date) - 1 : 99; // recovery nights since last strong night
      var need = S.recoveryNights == null ? 1 : S.recoveryNights;
      if (gentle) {
        if (pool.some(function (p) { return p.strong; }) || all.some(function (p) { return p.strong; }))
          notes.push('Retinol, peels and other strong products are paused.');
      } else if (gap < need) {
        notes.push('Recovery night: you had ' + last.product.name + ' ' + prettyDate(last.date, date).toLowerCase() + '.');
      } else {
        var cands = pool.filter(function (p) { return p.strong && strongAllowedByRamp(p, ctx, date); });
        cands.sort(function (a, b) {
          var la = ctx.lastUsed.pm[a.id] || '0000-00-00', lb = ctx.lastUsed.pm[b.id] || '0000-00-00';
          if (la !== lb) return la < lb ? -1 : 1;
          return (a.strong === 'retinol' ? 0 : 1) - (b.strong === 'retinol' ? 0 : 1);
        });
        if (cands.length) {
          strongPick = cands[0];
          strongReason = (strongPick.strong === 'retinol' ? 'Retinol night' : 'Exfoliation night') +
            (last ? ' — last strong night was ' + prettyDate(last.date, date).toLowerCase() : '') + '.';
          var r = rampInfo(ctx.state, date);
          if (r) strongReason += ' Coming back slowly after your skin got better (half the usual nights).';
        }
      }
    }

    // 2) Main brand for this routine (rotates between days)
    var coverage = {};
    slots.forEach(function (slot) {
      var seen = {};
      pool.forEach(function (p) {
        if (!p.strong && slotAccepts(slot, p.step) && !seen[p.brand]) { seen[p.brand] = 1; coverage[p.brand] = (coverage[p.brand] || 0) + 1; }
      });
    });
    var brands = Object.keys(coverage).filter(function (b) { return coverage[b] >= 2; });
    brands.sort(function (a, b) {
      var la = ctx.lastMain[s][a] || '0000-00-00', lb = ctx.lastMain[s][b] || '0000-00-00';
      if (la !== lb) return la < lb ? -1 : 1;
      if (coverage[a] !== coverage[b]) return coverage[b] - coverage[a];
      return a < b ? -1 : 1;
    });
    var main = brands[0] || null;

    // 3) Fill each step
    var chosen = [], items = [];
    var hasAcidTonight = strongPick && strongPick.strong === 'acid';
    APPLY_ORDER[s].forEach(function (slot) {
      if (slots.indexOf(slot) < 0) return;
      if (slot === 'serum' && strongPick) {
        chosen.push(strongPick.id);
        items.push({ id: strongPick.id, slot: slot, reason: strongReason });
        return;
      }
      var cands = pool.filter(function (p) {
        if (p.strong) return false;
        if (!slotAccepts(slot, p.step)) return false;
        if (chosen.indexOf(p.id) >= 0) return false;
        if (hasAcidTonight && p.vitC) return false; // brand rule: no vitamin C with the acid peel
        if (gentle && p.vitC && needs.some(function (n) { return n.kind === 'redness' || n.kind === 'irritation' || n.urgent; })) return false;
        if (strongPick && introInfo(p, date)) return false; // a new product never shares a night with a strong one
        return true;
      });
      if (!cands.length) {
        if (slot === 'sunscreen') notes.push('⚠️ No sunscreen available. Please buy one — you have no substitute.');
        else if (slot === 'cleanser' || slot === 'moisturizer') notes.push('No ' + STEP_LABELS[slot].toLowerCase() + ' available for this step.');
        return;
      }
      var normalDay = !needs.length;
      var scored = cands.map(function (p) {
        var ns = needScore(p, needs);
        var last = ctx.lastUsed[s][p.id];
        var since = last ? Math.min(14, daysBetween(last, date)) : 14;
        // On normal days: your favourite (400, always wins) > goes with what's already in the routine (120)
        // > a product you are introducing (110) > same brand (60, a preference, not a must) > rotation (up to 42).
        // On days with a skin need, the need (100) comes first and favourites/pairings don't apply.
        var fav = normalDay && p.favorite && p.favorite[s];
        var pairedWith = normalDay ? chosen.filter(function (id) {
          var q = ctx.byId[id];
          return (q.pairWith || []).indexOf(p.id) >= 0 || (p.pairWith || []).indexOf(id) >= 0;
        }) : [];
        var intro = introInfo(p, date);
        var sc = ns.score + (fav ? 400 : 0) + (intro ? 110 : 0) + (pairedWith.length ? 120 : 0) + (p.brand === main ? 60 : 0) + since * 3;
        return { p: p, sc: sc, ns: ns, since: since, never: !last, fav: fav, pairedWith: pairedWith, intro: intro };
      });
      scored.sort(function (a, b) { return b.sc - a.sc || (a.p.name < b.p.name ? -1 : 1); });
      var best = scored[0];
      chosen.push(best.p.id);
      items.push({ id: best.p.id, slot: slot, reason: reasonFor(best, slot, s, main, scored.length, ctx) });
    });
    return { date: date, session: s, ids: chosen, items: items, main: main, notes: notes, gentle: gentle, strong: strongPick ? strongPick.id : null };
  }

  function reasonFor(best, slot, s, main, nCands, ctx) {
    var p = best.p, bits = [];
    if (slot === 'sunscreen') return 'Always the last morning step';
    if (slot === 'balm') bits.push('First cleanse: removes sunscreen and makeup');
    else if (slot === 'cleanser' && s === 'pm') bits.push('Second cleanse');
    else if (p.mainUse) bits.push(p.mainUse);
    if (best.fav) bits.push('your favourite for ' + (s === 'am' ? 'mornings' : 'evenings'));
    if (best.intro) bits.push('introducing slowly — week ' + best.intro.week + ' of 3 (up to ' + best.intro.max + ' times this week)');
    if (best.pairedWith && best.pairedWith.length) bits.push('goes with ' + best.pairedWith.map(function (id) { return ctx.byId[id].name; }).join(', '));
    if (best.ns.matched.length) bits.push('brand says it helps ' + best.ns.matched.join(' and '));
    if (main && p.brand !== main && !best.fav && !(best.pairedWith && best.pairedWith.length) && !best.intro) bits.push('from ' + p.brand + ' to fill this step');
    if (nCands > 1 && !best.never && best.since >= 2 && !best.ns.matched.length && !best.fav) bits.push('rotating (last used ' + (best.since >= 14 ? '2+ weeks' : best.since + ' days') + ' ago)');
    return bits.join(' · ');
  }

  // Put a list of product ids into application order (sunscreen always last in the morning)
  function orderIds(ids, s, byId) {
    var rank = function (id) {
      var p = byId[id];
      if (!p) return 99;
      var slot = slotOfProduct(p);
      if (slot === 'serum') slot = p.strong ? 'serum' : 'serum2';
      var i = APPLY_ORDER[s].indexOf(slot);
      if (s === 'am' && p.step === 'sunscreen') return 100;
      return i < 0 ? 50 : i;
    };
    return ids.slice().sort(function (a, b) { return rank(a) - rank(b); });
  }

  // ---------- Run the planner across days ----------
  // Returns plans for every day from `from` to `to`, using what you actually did on past days.
  function simulate(state, today, from, to) {
    var ctx = newCtx(state, today);
    var logDates = Object.keys(state.log || {}).sort();
    var start = from;
    if (logDates.length && logDates[0] < start) start = logDates[0];
    if (daysBetween(start, from) > 45) start = addDays(from, -45);
    for (var d = start; d <= to; d = addDays(d, 1)) {
      ctx.plans[d] = {};
      ctx.used[d] = {};
      ['am', 'pm'].forEach(function (s) {
        var plan;
        var ov = state.overrides && state.overrides[d] && state.overrides[d][s];
        if (ov && d >= today) {
          var ids = ov.filter(function (id) { return ctx.byId[id] && isAvailable(ctx.byId[id], d); });
          plan = {
            date: d, session: s, ids: orderIds(ids, s, ctx.byId), override: true, notes: ['You edited this routine.'],
            items: orderIds(ids, s, ctx.byId).map(function (id) { return { id: id, slot: slotOfProduct(ctx.byId[id]), reason: 'Your choice' }; }),
            warnings: checkWithCtx(ctx, d, s, ids)
          };
          if (ids.length < ov.length) plan.notes.push('A product you picked is no longer available and was removed.');
        } else {
          plan = planRoutine(d, s, ctx);
        }
        ctx.plans[d][s] = plan;
        var log = state.log && state.log[d] && state.log[d][s];
        var usedIds;
        if (log) {
          usedIds = log.status === 'skipped' ? [] : (log.used || []);
        } else {
          usedIds = plan.ids;
          if (d < today) {
            ctx.unknown[d] = ctx.unknown[d] || {};
            ctx.unknown[d][s] = true; // not recorded: we don't know. For safety we count it as if done.
          }
        }
        ctx.used[d][s] = usedIds;
        usedIds.forEach(function (id) { ctx.lastUsed[s][id] = d; });
        if (plan.main) ctx.lastMain[s][plan.main] = d;
      });
    }
    return ctx;
  }

  function plansFor(state, today, from, to) {
    var ctx = simulate(state, today, from, to);
    var out = {};
    for (var d = from; d <= to; d = addDays(d, 1)) out[d] = ctx.plans[d];
    return { plans: out, ctx: ctx };
  }

  // ---------- Rule checks for a routine you chose ----------
  function checkWithCtx(ctx, date, s, ids) {
    var S = ctx.S, w = [], byId = ctx.byId;
    var ps = ids.map(function (id) { return byId[id]; }).filter(Boolean);
    var hasRet = ps.filter(function (p) { return p.strong === 'retinol'; });
    var hasAcid = ps.filter(function (p) { return p.strong === 'acid'; });
    var strong = ps.filter(function (p) { return p.strong; });
    if (s === 'am' && hasRet.length)
      w.push({ rule: 'retinol-pm', text: hasRet[0].name + ' contains retinol. Your rule: retinol is evening only — daylight breaks retinol down and makes skin more sun-sensitive.' });
    if (hasRet.length && hasAcid.length)
      w.push({ rule: 'retinol-acid', text: 'Retinol (' + hasRet[0].name + ') and an exfoliating acid/peel (' + hasAcid[0].name + ') together. Your rule says never on the same night: together they often cause irritation and peeling.' });
    if (strong.length > 1 && !(hasRet.length && hasAcid.length))
      w.push({ rule: 'two-strong', text: 'Two strong products in one routine (' + strong.map(function (p) { return p.name; }).join(' + ') + '). That is a lot for one night.' });
    if (strong.length) {
      var last = lastStrongBefore(ctx, date);
      var need = S.recoveryNights == null ? 1 : S.recoveryNights;
      if (s === 'pm') ((ctx.used[date] && ctx.used[date].am) || []).forEach(function (id) {
        var sp = byId[id];
        if (sp && sp.strong) w.push({ rule: 'recovery', text: 'You already used ' + sp.name + ' this morning. Two strong routines in one day is too much.' });
      });
      if (last && daysBetween(last.date, date) - 1 < need)
        w.push({ rule: 'recovery', text: 'You used ' + last.product.name + ' ' + prettyDate(last.date, date).toLowerCase() + '. Your rule: leave ' + need + ' recovery night' + (need > 1 ? 's' : '') + ' between strong products.' });
      var needs = activeNeeds(ctx.state, date);
      if (isGentle(needs))
        w.push({ rule: 'need-pause', text: 'You are treating ' + needs.map(function (n) { return n.kind; }).join(', ') + '. Strong products (' + strong.map(function (p) { return p.name; }).join(', ') + ') are paused until it gets better.' });
    }
    var vitc = ps.filter(function (p) { return p.vitC; });
    if (vitc.length && hasAcid.length)
      w.push({ rule: 'vitc-acid', text: 'Iconix says its vitamin C serum should not be combined with the acid peel. ' + vitc[0].name + ' + ' + hasAcid[0].name + ' in one routine.' });
    ps.forEach(function (p) {
      var hits = avoidedHits(p, S.skin.avoid);
      if (hits.length) w.push({ rule: 'avoid', text: p.name + ' contains ' + hits.join(', ') + ', which you said to avoid.' });
      if (!p.ingredients && (S.skin.avoid || []).length) w.push({ rule: 'avoid-unknown', text: p.name + ' has no ingredient list, so it can\'t be checked against your avoid list.' });
      if (!sessionAllowed(p, s) && p.strong !== 'retinol')
        w.push({ rule: 'time', text: p.name + ' is meant for the ' + (p.time === 'AM' ? 'morning' : 'evening') + ' (' + (p.timeWhy || 'brand directions') + ').' });
      var intro = introInfo(p, date);
      if (intro) {
        var activeN = activeNeeds(ctx.state, date);
        if (activeN.length) w.push({ rule: 'intro', text: 'You are still introducing ' + p.name + '. Starting it while you treat ' + activeN.map(function (n) { return n.kind; }).join(', ') + ' makes it hard to tell what helps or hurts.' });
        var k = usesIn(ctx, p.id, null, addDays(date, -6), addDays(date, -1)) + (s === 'pm' && ((ctx.used[date] && ctx.used[date].am) || []).indexOf(p.id) >= 0 ? 1 : 0) + 1;
        if (k > intro.max) w.push({ rule: 'intro', text: 'You are introducing ' + p.name + ' slowly: this would be ' + k + ' times in 7 days (week ' + intro.week + ' plan: up to ' + intro.max + ').' });
        if (strong.length) w.push({ rule: 'intro', text: p.name + ' is still new to your skin. Using it with ' + strong[0].name + ' makes a reaction harder to trace.' });
      }
      var bp = p.brandPerWeek && p.brandPerWeek[s];
      if (bp != null && bp < 7) {
        var n = usesIn(ctx, p.id, s, addDays(date, -6), addDays(date, -1)) + 1;
        if (n > bp) w.push({ rule: 'frequency', text: 'This would be ' + p.name + ' ' + n + ' times in 7 days; the brand says up to ' + bp + '.' });
      }
    });
    if (s === 'am' && !ps.some(function (p) { return p.step === 'sunscreen'; })) {
      var anySun = ctx.state.products.some(function (p) { return p.step === 'sunscreen' && isAvailable(p, date); });
      w.push({ rule: 'sunscreen', text: anySun ? 'No sunscreen this morning. Your rule: sunscreen is always the last morning step.' : 'You have no sunscreen. Please buy one.' });
    }
    activeNeeds(ctx.state, date).filter(function (n) { return n.urgent; }).forEach(function (n) {
      likelyCauses(ctx.state, n).forEach(function (p) {
        if (ids.indexOf(p.id) >= 0) w.push({ rule: 'urgent', text: 'You reported ' + n.kind + '. ' + p.name + ' may be the cause — stop it and contact a doctor.' });
      });
    });
    return w;
  }

  // Check a routine for a given day (simulates everything before it first)
  function checkRoutine(state, today, date, s, ids) {
    var ctx = simulate(state, today, date, date);
    // remove this session's own entry so it doesn't count itself
    if (ctx.used[date]) {
      ctx.used[date][s] = [];
      if (s === 'am') ctx.used[date].pm = [];
    }
    return checkWithCtx(ctx, date, s, ids);
  }

  // ---------- What changed? ----------
  function snapshot(state, today, days) {
    var to = addDays(today, (days || 7) - 1);
    var r = plansFor(state, today, today, to);
    var snap = {};
    Object.keys(r.plans).forEach(function (d) {
      snap[d] = { am: r.plans[d].am.ids.slice(), pm: r.plans[d].pm.ids.slice() };
    });
    return snap;
  }
  function diffSnapshots(before, after, state, today) {
    var byId = {};
    state.products.forEach(function (p) { byId[p.id] = p; });
    var name = function (id) { return byId[id] ? byId[id].name : id; };
    var out = [];
    Object.keys(after).sort().forEach(function (d) {
      ['am', 'pm'].forEach(function (s) {
        var a = (before[d] && before[d][s]) || [], b = after[d][s];
        var removed = a.filter(function (x) { return b.indexOf(x) < 0; });
        var added = b.filter(function (x) { return a.indexOf(x) < 0; });
        if (!removed.length && !added.length) return;
        var parts = [];
        if (removed.length && added.length) parts.push(removed.map(name).join(', ') + ' → ' + added.map(name).join(', '));
        else if (removed.length) parts.push('removed ' + removed.map(name).join(', '));
        else parts.push('added ' + added.map(name).join(', '));
        out.push(prettyDate(d, today) + ' ' + (s === 'am' ? 'morning' : 'evening') + ': ' + parts.join('; '));
      });
    });
    return out;
  }

  // ---------- Recognizing active ingredients in a pasted list ----------
  var ACTIVES = [
    { key: 'retinoid', label: 'Retinol / retinoid', re: /\b(retinol|retinal|retinaldehyde|retinyl (palmitate|propionate|retinoate)|hydroxypinacolone retinoate|tretinoin|adapalene)\b/i, does: 'Speeds skin renewal; lines, texture', use: 'Anti-aging', time: 'PM', strong: 'retinol', perWeek: 2 },
    { key: 'aha', label: 'AHA (glycolic / lactic / mandelic acid)', re: /\b(glycolic|lactic|mandelic|malic|tartaric) acid\b/i, does: 'Exfoliates the surface; smoother, brighter skin', use: 'Exfoliation', time: 'PM', strong: 'acid', perWeek: 2, top: 12 },
    { key: 'bha', label: 'BHA (salicylic acid)', re: /\b(salicylic acid|betaine salicylate)\b/i, does: 'Clears pores; helps breakouts', use: 'Exfoliation', time: 'PM', strong: 'acid', perWeek: 2, top: 12 },
    { key: 'pha', label: 'PHA (gluconolactone / lactobionic acid)', re: /\b(gluconolactone|lactobionic acid)\b/i, does: 'Very gentle exfoliation, hydrating', use: 'Gentle exfoliation', top: 12 },
    { key: 'bpo', label: 'Benzoyl peroxide', re: /\bbenzoyl peroxide\b/i, does: 'Fights acne bacteria (can be drying)', use: 'Breakouts', time: 'PM', strong: 'acid', perWeek: 3 },
    { key: 'vitc', label: 'Vitamin C', re: /(ascorbic acid|ascorbyl|ascorbate)/i, does: 'Brightens; antioxidant', use: 'Brightening', time: 'AM', vitC: true, perWeek: 7 },
    { key: 'niacinamide', label: 'Niacinamide (vitamin B3)', re: /\bniacinamide\b/i, does: 'Strengthens the barrier; evens tone', use: 'Barrier support' },
    { key: 'azelaic', label: 'Azelaic acid', re: /\bazelaic acid\b/i, does: 'Calms redness, evens tone, helps breakouts', use: 'Even tone' },
    { key: 'tranexamic', label: 'Tranexamic acid', re: /\btranexamic acid\b/i, does: 'Fades dark spots', use: 'Brightening' },
    { key: 'arbutin', label: 'Arbutin', re: /\barbutin\b/i, does: 'Fades dark spots', use: 'Brightening' },
    { key: 'bakuchiol', label: 'Bakuchiol', re: /\bbakuchiol\b/i, does: 'Plant retinol alternative (gentle)', use: 'Anti-aging' },
    { key: 'peptide', label: 'Peptides', re: /(peptide|palmitoyl (tri|tetra|penta|hexa|oligo))/i, does: 'Support firmness, soften lines', use: 'Firming' },
    { key: 'ha', label: 'Hyaluronic acid', re: /\b(hyaluronic acid|sodium hyaluronate|hyaluronate)\b/i, does: 'Hydrates and plumps', use: 'Hydration' },
    { key: 'ceramide', label: 'Ceramides', re: /\bceramide/i, does: 'Repair the barrier, lock in moisture', use: 'Barrier repair' },
    { key: 'centella', label: 'Centella asiatica', re: /centella|madecassoside|asiaticoside/i, does: 'Calms skin', use: 'Calming' },
    { key: 'panthenol', label: 'Panthenol (B5)', re: /\bpanthenol\b/i, does: 'Soothes, hydrates', use: 'Calming' },
    { key: 'urea', label: 'Urea', re: /\burea\b/i, does: 'Hydrates, softens', use: 'Hydration' },
    { key: 'clay', label: 'Clay (kaolin / bentonite)', re: /\b(kaolin|bentonite)\b/i, does: 'Absorbs oil, purifies', use: 'Purifying', top: 6 },
    { key: 'caffeine', label: 'Caffeine', re: /\bcaffeine\b/i, does: 'Reduces puffiness', use: 'De-puffing' },
    { key: 'spf', label: 'UV filters', re: /\b(zinc oxide|titanium dioxide|avobenzone|homosalate|octisalate|octocrylene|octinoxate|ethylhexyl methoxycinnamate|ethylhexyl salicylate|bis-ethylhexyloxyphenol methoxyphenyl triazine|ethylhexyl triazone|diethylamino hydroxybenzoyl hexyl benzoate|drometrizole trisiloxane|methylene bis-benzotriazolyl)/i, does: 'Protect from UV', use: 'Sun protection', time: 'AM', top: 8 }
  ];
  function splitIngredients(text) {
    return String(text || '').split(/[,|•;\n]+/).map(function (x) { return x.trim(); }).filter(Boolean);
  }
  function recognize(name, text) {
    var list = splitIngredients(text);
    var found = [], ignored = [];
    ACTIVES.forEach(function (a) {
      for (var i = 0; i < list.length; i++) {
        if (a.re.test(list[i])) {
          if (a.top && i >= a.top) { ignored.push(a.label + ' (only near the end of the list — probably a small amount)'); }
          else found.push({ key: a.key, label: a.label, does: a.does, position: i + 1, def: a });
          break;
        }
      }
    });
    var n = normalize(name);
    var step = /balm/.test(n) && /clean/.test(n) ? 'balm' :
      /clean|wash|foam|micellar/.test(n) ? 'cleanser' :
      /overnight|sleeping/.test(n) && /mask/.test(n) ? 'mask-overnight' :
      /mask/.test(n) ? 'mask-rinse' :
      /eye/.test(n) ? 'eye' :
      /spf|sunscreen|\bsun\b/.test(n) ? 'sunscreen' :
      /peel/.test(n) ? 'treatment' :
      /serum|essence|ampoule|elixir|drops|booster/.test(n) ? 'serum' :
      /cream|moistur|lotion|gel|hydrator|balm/.test(n) ? 'moisturizer' : null;
    var strongA = found.filter(function (f) { return f.def.strong; })[0];
    var spf = found.filter(function (f) { return f.key === 'spf'; })[0];
    var vitc = found.filter(function (f) { return f.key === 'vitc'; })[0];
    var sug = { step: step || 'serum', time: 'both', perWeek: { am: 7, pm: 7 }, mainUse: '', strong: null, vitC: !!vitc };
    if (spf && (!step || step === 'sunscreen' || step === 'moisturizer')) { sug.step = 'sunscreen'; sug.time = 'AM'; sug.perWeek = { am: 7, pm: 0 }; sug.mainUse = 'Sun protection'; }
    else if (strongA) {
      sug.strong = strongA.def.strong; sug.time = 'PM'; sug.perWeek = { am: 0, pm: strongA.def.perWeek };
      sug.mainUse = strongA.def.use;
      if (strongA.def.strong === 'acid' && !step) sug.step = 'treatment';
    } else if (vitc) { sug.time = 'AM'; sug.perWeek = { am: 7, pm: 0 }; sug.mainUse = 'Brightening'; }
    else if (found.length) sug.mainUse = found[0].def.use;
    if (sug.step === 'balm' || sug.step === 'mask-overnight') { sug.time = 'PM'; sug.perWeek = { am: 0, pm: sug.step === 'balm' ? 7 : 3 }; }
    if (sug.step === 'mask-rinse') { sug.perWeek = { am: 2, pm: 2 }; }
    return { found: found, ignored: ignored, suggestion: sug, count: list.length };
  }

  var api = {
    addDays: addDays, daysBetween: daysBetween, todayStr: todayStr, dayName: dayName, prettyDate: prettyDate,
    STEP_LABELS: STEP_LABELS, STEP_CHOICES: STEP_CHOICES, APPLY_ORDER: APPLY_ORDER, NEEDS: NEEDS, URGENT: URGENT, GENTLE_NEEDS: GENTLE_NEEDS,
    activeNeeds: activeNeeds, isGentle: isGentle, rampInfo: rampInfo, introInfo: introInfo, likelyCauses: likelyCauses,
    isAvailable: isAvailable, currentStatus: currentStatus, sessionAllowed: sessionAllowed, avoidedHits: avoidedHits,
    simulate: simulate, plansFor: plansFor, checkRoutine: checkRoutine, checkWithCtx: checkWithCtx, orderIds: orderIds,
    snapshot: snapshot, diffSnapshots: diffSnapshots, recognize: recognize, slotOfProduct: slotOfProduct, slotAccepts: slotAccepts,
    usesIn: usesIn
  };
  root.Engine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : this);
