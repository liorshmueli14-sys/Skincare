/*
  storage.js — saving your data on the phone, backups and restore.

  Your data is kept in this app's own storage on your phone (localStorage).
  IMPORTANT for future updates: the storage KEY below must never change, and new app versions
  must only ADD a migration step (see MIGRATIONS). That way an update converts your data
  instead of erasing it.
*/
(function (root) {
  'use strict';
  var KEY = 'skinPlanner.data';          // never change this
  var SAFETY_KEY = 'skinPlanner.beforeRestore';
  var CURRENT_VERSION = 2;

  // Each step converts saved data from one version to the next. Never remove a step.
  var MIGRATIONS = {
    // 1 → 2: favourites, pairings and slow introduction. Adds your C Me / Deliverance preferences.
    1: function (s) {
      var today = root.Engine ? root.Engine.todayStr() : new Date().toISOString().slice(0, 10);
      root.SeedData.applyPreferences(s.products || [], today);
      s.schemaVersion = 2;
      return s;
    }
  };

  function migrate(s) {
    if (!s.schemaVersion) s.schemaVersion = 1;
    while (s.schemaVersion < CURRENT_VERSION) {
      var step = MIGRATIONS[s.schemaVersion];
      if (!step) throw new Error('No migration from version ' + s.schemaVersion);
      s = step(s);
    }
    // fill anything missing (never removes your data)
    s.log = s.log || {}; s.overrides = s.overrides || {}; s.needs = s.needs || []; s.changes = s.changes || [];
    s.settings = s.settings || {};
    s.settings.skin = s.settings.skin || { type: '', sensitivities: '', goals: '', avoid: [] };
    s.settings.steps = s.settings.steps || { am: 5, pm: 5 };
    if (s.settings.recoveryNights == null) s.settings.recoveryNights = 1;
    (s.products || []).forEach(function (p) { p.offPeriods = p.offPeriods || []; p.goodFor = p.goodFor || []; p.perWeek = p.perWeek || { am: 7, pm: 7 };
      p.favorite = p.favorite || { am: false, pm: false }; p.pairWith = p.pairWith || []; if (p.intro === undefined) p.intro = null; });
    return s;
  }

  function load(today) {
    var raw = null;
    try { raw = root.localStorage.getItem(KEY); } catch (e) { /* storage blocked */ }
    if (!raw) {
      var fresh = root.SeedData.seedState(today);
      save(fresh);
      return { state: fresh, fresh: true };
    }
    return { state: migrate(JSON.parse(raw)), fresh: false };
  }

  function save(state) {
    root.localStorage.setItem(KEY, JSON.stringify(state));
  }

  // Ask the phone to keep this app's storage permanently (not cleared to free space)
  function requestPersist() {
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { }
  }

  function backupFile(state, today) {
    var payload = { app: 'skincare-planner', exportedAt: new Date().toISOString(), data: state };
    var json = JSON.stringify(payload, null, 1);
    var name = 'skincare-backup-' + today + '.json';
    return { name: name, json: json };
  }

  // On iPhone this opens the Share sheet, where you choose "Save to Files".
  function shareBackup(state, today) {
    var f = backupFile(state, today);
    var blob = new Blob([f.json], { type: 'application/json' });
    var file;
    try { file = new File([blob], f.name, { type: 'application/json' }); } catch (e) { file = null; }
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      return navigator.share({ files: [file], title: 'Skincare planner backup' }).then(function () { return 'shared'; });
    }
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = f.name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    return Promise.resolve('downloaded');
  }

  function parseBackup(text) {
    var obj = JSON.parse(text);
    var data = obj && obj.data ? obj.data : obj;
    if (!data || !Array.isArray(data.products) || !data.settings) throw new Error('This file is not a skincare planner backup.');
    return migrate(data);
  }

  function restore(text) {
    var data = parseBackup(text);
    try { var cur = root.localStorage.getItem(KEY); if (cur) root.localStorage.setItem(SAFETY_KEY, cur); } catch (e) { }
    save(data);
    return data;
  }

  root.Store = {
    KEY: KEY, CURRENT_VERSION: CURRENT_VERSION,
    load: load, save: save, migrate: migrate, requestPersist: requestPersist,
    backupFile: backupFile, shareBackup: shareBackup, parseBackup: parseBackup, restore: restore
  };
})(typeof window !== 'undefined' ? window : this);
