/*
  data.js — your starting products.
  The research (from the brands' websites) is in research-data.js.
  Here we add the planning details:
    strong   : 'retinol' or 'acid' (exfoliating acid / peel) — used by your safety rules
    vitC     : vitamin C serum (Iconix says: not together with the acid peel)
    optional : masks — never scheduled, you add them yourself whenever you want
    goodFor  : skin needs the BRAND says the product helps with (used by "My skin needs something")
    perWeek  : how many times a week YOU want it (starts from the brand's directions)
  This file is only used the very first time the app opens. After that your own saved data is used,
  so app updates never overwrite your products or history.
*/
(function (root) {
  'use strict';
  var EXTRA = {
    'fre-cleanse-me':        { goodFor: ['redness', 'irritation'] },
    'fre-c-me':              { vitC: true, goodFor: ['dullness'] },
    'fre-revive-me':         { goodFor: ['dryness', 'dullness', 'breakouts'] },
    'fre-renew-me':          { goodFor: [] },
    'fre-moisturize-me':     { goodFor: ['dryness', 'redness', 'irritation'] },
    'fre-recover-me':        { goodFor: ['dryness', 'dullness'] },
    'fre-hydrate-me':        { optional: true, goodFor: ['dryness', 'redness', 'irritation', 'dullness'] },
    'fre-detox-me':          { optional: true, strong: 'acid', goodFor: ['breakouts', 'oiliness', 'dullness'] },
    'iconix-glow-recipe':    { goodFor: ['breakouts'] },
    'iconix-lunar-bliss':    { goodFor: ['dullness'] },
    'iconix-star-therapy':   { goodFor: [] },
    'iconix-peel-revive':    { strong: 'acid', perWeekPm: 2, goodFor: ['breakouts', 'dullness'] },
    'iconix-skin-elixir':    { vitC: true, goodFor: ['dullness'] },
    'iconix-skin-whisper':   { goodFor: ['redness', 'irritation', 'dryness'] },
    'iconix-velvet-detox':   { optional: true, goodFor: ['dullness', 'oiliness'] },
    'kiehls-retinol':        { strong: 'retinol', perWeekPm: 2, goodFor: [] },
    'kiehls-collashot':      { goodFor: [] },
    'clinique-ms-100h':      { goodFor: ['dryness', 'oiliness', 'breakouts'] },
    'clinique-ms-overnight': { optional: true, goodFor: ['dryness'] },
    'clinique-scr-eye':      { goodFor: [] },
    'clinique-ttdo-balm':    { goodFor: [] },
    'fresh-soy':             { goodFor: [] },
    'rhode-pineapple':       { goodFor: [] },
    'supergoop-sunscreen':   { goodFor: [] },
    'dieux-instant-angel':   { goodFor: ['dryness'] },
    'dieux-air-angel':       { goodFor: ['oiliness', 'breakouts', 'dryness'] },
    'dieux-deliverance':     { goodFor: ['redness', 'irritation', 'dullness'] },
    'dieux-auracle':         { goodFor: ['dryness'] }
  };

  function seedProducts(today) {
    var list = (root.RESEARCH && root.RESEARCH.products) || [];
    var products = list.map(function (r) {
      var x = EXTRA[r.id] || {};
      var allowAm = r.time !== 'PM', allowPm = r.time !== 'AM';
      if (x.strong === 'retinol') allowAm = false;
      var brandPw = { am: r.perWeek ? r.perWeek.am : null, pm: r.perWeek ? r.perWeek.pm : null };
      var pw = {
        am: allowAm ? (brandPw.am != null ? brandPw.am : 7) : 0,
        pm: allowPm ? (brandPw.pm != null ? brandPw.pm : 7) : 0
      };
      if (x.perWeekPm != null) pw.pm = x.perWeekPm;
      return {
        id: r.id, brand: r.brand, name: shortName(r), fullName: r.name, type: r.type,
        step: r.step === 'treatment' ? 'treatment' : r.step,
        url: r.url, mainUse: r.mainUse, actives: r.actives || [], time: r.time, timeWhy: r.timeWhy,
        brandFrequency: r.brandFrequency, brandPerWeek: brandPw, perWeek: pw,
        helps: r.helps, mayWorsen: r.mayWorsen, notes: r.notes, ingredients: r.ingredients || '',
        strong: x.strong || null, vitC: !!x.vitC, optional: !!x.optional, goodFor: x.goodFor || [], avoidFor: [],
        addedOn: '2000-01-01', seed: true, offPeriods: [],
        favorite: { am: false, pm: false }, pairWith: [], intro: null
      };
    });
    applyPreferences(products, today);
    return products;
  }

  // Your personal preferences (you told me these; all editable in My products → tap a product).
  //  - C Me is your favourite morning serum on normal days, with Glow Recipe or Moisturize Me.
  //  - Deliverance is new to you, so it is introduced slowly from the first day.
  function applyPreferences(products, today) {
    var byId = {};
    products.forEach(function (p) {
      byId[p.id] = p;
      if (!p.favorite) p.favorite = { am: false, pm: false };
      if (!p.pairWith) p.pairWith = [];
      if (p.intro === undefined) p.intro = null;
    });
    if (byId['fre-c-me']) {
      byId['fre-c-me'].favorite.am = true;
      byId['fre-c-me'].pairWith = ['iconix-glow-recipe', 'fre-moisturize-me'].filter(function (id) { return byId[id]; });
    }
    if (byId['dieux-deliverance'] && !byId['dieux-deliverance'].intro) byId['dieux-deliverance'].intro = { start: today };
  }

  // Short names for the screens (full names stay in fullName)
  var SHORT = {
    'fre-cleanse-me': 'Cleanse Me', 'fre-c-me': 'C Me', 'fre-revive-me': 'Revive Me', 'fre-renew-me': 'Renew Me',
    'fre-moisturize-me': 'Moisturize Me', 'fre-recover-me': 'Recover Me', 'fre-hydrate-me': 'Hydrate Me +', 'fre-detox-me': 'Detox Me',
    'iconix-glow-recipe': 'Glow Recipe', 'iconix-lunar-bliss': 'Lunar Bliss', 'iconix-star-therapy': 'Star Therapy',
    'iconix-peel-revive': 'Peel & Revive', 'iconix-skin-elixir': 'Skin Elixir', 'iconix-skin-whisper': 'SOS Skin Whisper',
    'iconix-velvet-detox': 'Velvet Detox', 'kiehls-retinol': 'Micro-Dose Retinol', 'kiehls-collashot': 'CollaShot Serum',
    'clinique-ms-100h': 'Moisture Surge gel', 'clinique-ms-overnight': 'Moisture Surge mask', 'clinique-scr-eye': 'Smart Clinical eye cream',
    'clinique-ttdo-balm': 'Take The Day Off balm', 'fresh-soy': 'Soy Face Cleanser', 'rhode-pineapple': 'Pineapple Refresh',
    'supergoop-sunscreen': 'Sunscreen', 'dieux-instant-angel': 'Instant Angel', 'dieux-air-angel': 'Air Angel',
    'dieux-deliverance': 'Deliverance', 'dieux-auracle': 'Auracle eye serum'
  };
  function shortName(r) { return SHORT[r.id] || r.name; }

  function seedState(today) {
    return {
      schemaVersion: 2,
      createdOn: today,
      settings: {
        skin: { type: 'Normal, tends to dry', sensitivities: '', goals: '', avoid: [] },
        steps: { am: 5, pm: 5 },
        recoveryNights: 1
      },
      products: seedProducts(today),
      log: {},        // log[date][am|pm] = { status: 'done'|'changed'|'skipped', used: [ids], at }
      overrides: {},  // overrides[date][am|pm] = [ids]  (future days you edited)
      needs: [],      // skin needs you reported
      changes: []     // "what changed" messages
    };
  }

  root.SeedData = { seedState: seedState, seedProducts: seedProducts, applyPreferences: applyPreferences };
})(typeof window !== 'undefined' ? window : this);
