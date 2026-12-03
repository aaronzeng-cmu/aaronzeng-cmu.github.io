/* Focus Session — page controller (Claude). Rules live in engine.js, storage in store.js (Codex). */
(function () {
  "use strict";

  var E = window.FocusEngine;
  var S = window.FocusStore;

  if (!E || !S) {
    document.body.insertAdjacentHTML(
      "afterbegin",
      '<div class="banner" role="alert">The timer’s scripts (engine.js, store.js) did not load. ' +
        "Keep index.html next to them in the focus-session folder.</div>"
    );
    return;
  }

  // ---------------------------------------------------------------------------------------------
  // Config and test mode
  // ---------------------------------------------------------------------------------------------
  var params = new URLSearchParams(window.location.search);
  var TEST = params.has("test");
  var config = E.DEFAULT_CONFIG;

  if (TEST) {
    var secParam = function (name, dflt) {
      var v = Number(params.get(name));
      return Number.isFinite(v) && v > 0 ? Math.round(v * 1000) : dflt;
    };
    var tPrepare = secParam("prepare", 8000);
    var tFocus = secParam("focus", 10000);
    var tGrace = secParam("grace", 3000);
    if (tPrepare < 2) tPrepare = 2;
    if (tGrace >= tPrepare) tGrace = Math.max(1, Math.floor(tPrepare / 3));
    try {
      config = E.makeConfig({
        prepareMs: tPrepare,
        focusMs: tFocus,
        graceMs: tGrace,
        urgentMs: secParam("urgent", Math.max(1000, Math.round(tPrepare * 0.4))),
      });
    } catch (err) {
      config = E.makeConfig({ prepareMs: 8000, focusMs: 10000, graceMs: 3000, urgentMs: 3200 });
    }
  }

  var KEY = TEST ? "focus-session:test:v1" : S.DEFAULT_KEY;
  var WARN_MS = Math.min(120000, Math.round(config.prepareMs * 0.25)); // "2 minutes left" warning
  var FRESH_EVENT_MS = 90000; // effects only for outcomes resolved within this long of their time
  var APP_NAME = "Focus Session";
  var TITLE_PREFIX = TEST ? "[TEST] " : "";

  // ---------------------------------------------------------------------------------------------
  // DOM
  // ---------------------------------------------------------------------------------------------
  function $(id) {
    return document.getElementById(id);
  }

  var el = {
    body: document.body,
    banners: $("banners"),
    topbar: $("topbar"),
    stage: $("stage"),
    soundBtn: $("soundBtn"),
    soundLabel: $("soundLabel"),
    notifyBtn: $("notifyBtn"),
    historyBtn: $("historyBtn"),
    helpBtn: $("helpBtn"),
    ticks: $("ticks"),
    arc: $("arc"),
    head: $("head"),
    phaseLabel: $("phaseLabel"),
    time: $("time"),
    subline: $("subline"),
    newBest: $("newBest"),
    message: $("message"),
    msgMain: $("msgMain"),
    msgSub: $("msgSub"),
    intentionRow: $("intentionRow"),
    intention: $("intention"),
    intentionCount: $("intentionCount"),
    intentionKeys: $("intentionKeys"),
    intentionShow: $("intentionShow"),
    intentionText: $("intentionText"),
    intentionEdit: $("intentionEdit"),
    addNote: $("addNote"),
    primaryBtn: $("primaryBtn"),
    primaryLabel: $("primaryLabel"),
    primaryKey: $("primaryKey"),
    secondaryBtn: $("secondaryBtn"),
    hint: $("hint"),
    confirm: $("confirm"),
    confirmText: $("confirmText"),
    confirmKeep: $("confirmKeep"),
    confirmGo: $("confirmGo"),
    howto: $("howto"),
    streakBand: $("streakBand"),
    ember: $("ember"),
    streakNum: $("streakNum"),
    bestNum: $("bestNum"),
    todayNum: $("todayNum"),
    days: $("days"),
    scrim: $("scrim"),
    drawer: $("drawer"),
    drawerClose: $("drawerClose"),
    sumCompleted: $("sumCompleted"),
    sumHours: $("sumHours"),
    sumBest: $("sumBest"),
    sumPrep: $("sumPrep"),
    daysLarge: $("daysLarge"),
    recentTitle: $("recentTitle"),
    recent: $("recent"),
    recentEmpty: $("recentEmpty"),
    exportBtn: $("exportBtn"),
    importBtn: $("importBtn"),
    importNote: $("importNote"),
    importConfirm: $("importConfirm"),
    importText: $("importText"),
    importKeep: $("importKeep"),
    importGo: $("importGo"),
    importFile: $("importFile"),
    helpPop: $("helpPop"),
    live: $("live"),
    toast: $("toast"),
    testBadge: $("testBadge"),
    favicon: $("favicon"),
    backLink: $("backLink"),
  };

  var reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)");

  // ---------------------------------------------------------------------------------------------
  // Storage
  // ---------------------------------------------------------------------------------------------
  function getStorage() {
    // Read-only probe: a full quota must not hide data that can still be read.
    try {
      var s = window.localStorage;
      s.getItem(KEY);
      return s;
    } catch (err) {
      return null;
    }
  }

  var storage = getStorage();
  var store = S.create({ storage: storage, key: KEY, win: window });
  var loaded = store.load();
  var state = loaded.state;
  var prefs = store.loadPrefs();
  // Memory mode we have already explained to the user (no storage, or unreadable data left untouched).
  var memoryExplained = !storage || loaded.status === "unavailable" || loaded.status === "unreadable";
  var unsubscribe = function () {};

  // UI-only state (never persisted)
  var ui = {
    confirm: null, // { kind: 'cancel' | 'end', attemptId }
    editing: false, // inline intention edit during focus
    noteDirty: false, // the note field holds text the user typed and has not saved yet
    drawerOpen: false,
    helpOpen: false,
    lastAttemptId: null, // to know when to reset the intention field
    pendingImport: null,
    lastRendered: {},
    lastFocusEl: null,
  };

  var fxMemory = {};

  // ---------------------------------------------------------------------------------------------
  // Formatting helpers
  // ---------------------------------------------------------------------------------------------
  function pad(n) {
    return n < 10 ? "0" + n : String(n);
  }

  function fmtCountdown(ms) {
    var total = Math.max(0, Math.ceil(ms / 1000));
    var m = Math.floor(total / 60);
    var s = total % 60;
    return pad(m) + ":" + pad(s);
  }

  function fmtDuration(ms) {
    // "0:52" style, for short countdowns such as the undo grace
    var total = Math.max(0, Math.ceil(ms / 1000));
    return Math.floor(total / 60) + ":" + pad(total % 60);
  }

  function fmtClock(ms) {
    return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }

  function sameLocalDay(a, b) {
    return E.localDateKey(a) === E.localDateKey(b);
  }

  function dayBefore(ms) {
    var d = new Date(ms);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 12).getTime();
  }

  function fmtWhenAt(ms, now) {
    // "at 3:00 PM", "yesterday at 3:00 PM", "on Tue 1 Dec at 3:00 PM"
    if (sameLocalDay(ms, now)) return "at " + fmtClock(ms);
    if (sameLocalDay(ms, dayBefore(now))) return "yesterday at " + fmtClock(ms);
    return "on " + new Date(ms).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" }) + " at " + fmtClock(ms);
  }

  function fmtListWhen(ms, now) {
    if (sameLocalDay(ms, now)) return "Today " + fmtClock(ms);
    if (sameLocalDay(ms, dayBefore(now))) return "Yesterday " + fmtClock(ms);
    return new Date(ms).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" }) + ", " + fmtClock(ms);
  }

  function fmtMinutes(ms) {
    if (ms < 60000) return "under 1 min";
    return Math.round(ms / 60000) + " min";
  }

  function fmtHours(ms) {
    var h = ms / 3600000;
    if (h === 0) return "0";
    var r = Math.round(h * 10) / 10;
    return r % 1 === 0 ? String(r) : r.toFixed(1);
  }

  function minutesLabel(ms) {
    if (ms < 60000) {
      var sec = Math.round(ms / 1000);
      return sec + " second" + (sec === 1 ? "" : "s");
    }
    var m = Math.round(ms / 60000);
    return m + " minute" + (m === 1 ? "" : "s");
  }

  function plural(n, one, many) {
    return n + " " + (n === 1 ? one : many);
  }

  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  function show(node, visible) {
    if (node.hidden === visible) node.hidden = !visible;
  }

  // ---------------------------------------------------------------------------------------------
  // Sound (Web Audio, no files)
  // ---------------------------------------------------------------------------------------------
  var audio = { ctx: null, master: null };

  function unlockAudio() {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      if (!audio.ctx) {
        audio.ctx = new AC();
        audio.master = audio.ctx.createGain();
        audio.master.gain.value = 0.22;
        audio.master.connect(audio.ctx.destination);
        audio.ctx.onstatechange = renderSoundButton;
      }
      if (audio.ctx.state === "suspended") {
        audio.ctx.resume().then(renderSoundButton, function () {});
      }
    } catch (err) {
      /* audio is optional */
    }
    renderSoundButton();
  }

  function audioReady() {
    return !!(audio.ctx && audio.ctx.state === "running");
  }

  function note(freq, at, dur, peak, type) {
    var ctx = audio.ctx;
    var t0 = ctx.currentTime + at;
    var osc = ctx.createOscillator();
    var g = ctx.createGain();
    osc.type = type || "sine";
    osc.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(audio.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  var CHIMES = {
    start: function () {
      note(523.25, 0, 1.2, 0.5);
      note(783.99, 0.18, 1.6, 0.45);
      note(1567.98, 0.18, 0.9, 0.06);
    },
    warn: function () {
      note(880, 0, 1.8, 0.4);
      note(2428.8, 0, 0.7, 0.05);
    },
    closed: function () {
      note(220, 0, 1.6, 0.45, "triangle");
      note(164.81, 0.25, 1.9, 0.3, "sine");
    },
    complete: function () {
      note(523.25, 0, 2.4, 0.4);
      note(659.25, 0.14, 2.4, 0.36);
      note(783.99, 0.28, 2.6, 0.34);
      note(1046.5, 0.5, 2.8, 0.22);
    },
  };

  function chime(name) {
    if (!prefs.sound || !audioReady()) return;
    try {
      CHIMES[name]();
    } catch (err) {
      /* ignore */
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Notifications (progressive: hidden when the browser cannot show them)
  // ---------------------------------------------------------------------------------------------
  function notificationsPossible() {
    return "Notification" in window && window.Notification.permission !== "denied";
  }

  function notify(title, body, tag) {
    if (!prefs.notify || !("Notification" in window) || window.Notification.permission !== "granted") return;
    try {
      var n = new window.Notification(title, { body: body, tag: tag, silent: true });
      n.onclick = function () {
        window.focus();
        n.close();
      };
    } catch (err) {
      /* ignore */
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Announcements, toasts, banners
  // ---------------------------------------------------------------------------------------------
  function announce(text) {
    el.live.textContent = "";
    window.setTimeout(function () {
      el.live.textContent = text;
    }, 60);
  }

  var toastTimer = 0;
  function toast(text) {
    el.toast.textContent = text;
    el.toast.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      el.toast.hidden = true;
    }, 4200);
  }

  var banners = {};
  function banner(id, html, extra) {
    if (banners[id]) return;
    var div = document.createElement("div");
    div.className = "banner";
    div.setAttribute("role", "alert");
    var span = document.createElement("span");
    span.innerHTML = html;
    div.appendChild(span);
    [].concat(extra || []).forEach(function (node) {
      div.appendChild(node);
    });
    var dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.textContent = "Dismiss";
    dismiss.addEventListener("click", function () {
      div.remove();
      delete banners[id];
    });
    div.appendChild(dismiss);
    el.banners.appendChild(div);
    banners[id] = div;
  }

  // A save failed: keep this tab correct from memory instead of showing a state that storage does not hold
  // (otherwise the next reconcile could read the old Prepare from storage and record a miss).
  var retry = null; // { storage, base, at }: the real storage to go back to once saving works again

  function fallbackToMemory(current, reason) {
    if (storage) {
      var base = null;
      try {
        base = storage.getItem(KEY);
      } catch (err) {
        base = null;
      }
      retry = { storage: storage, base: base, at: 0 };
    }
    unsubscribe();
    unsubscribe = function () {};
    storage = null;
    store = S.create({ storage: null, key: KEY });
    store.save(current);
    store.savePrefs(prefs);
    memoryExplained = true;
    if (reason === "QUOTA") {
      banner(
        "quota",
        "Couldn’t save — browser storage is full. This tab keeps working, but changes are lost when you close it. Export a backup from History."
      );
    } else {
      banner("unavailable", "This browser stopped letting the timer save. This tab keeps working, but changes are lost when you close it.");
    }
  }

  function removeBanner(id) {
    if (banners[id]) {
      banners[id].remove();
      delete banners[id];
    }
  }

  // While in memory after a failed save, keep trying to write this tab's state back, so another tab or a
  // reopened page does not later reconcile the old stored Prepare into a miss. Only if nobody else has
  // changed the stored value since the failure (otherwise their newer data wins).
  function retryRealStorage(now) {
    if (!retry || now - retry.at < 5000) return;
    retry.at = now;
    var current;
    try {
      current = retry.storage.getItem(KEY);
    } catch (err) {
      return;
    }
    if (current !== retry.base) {
      retry = null;
      banner("diverged", "Another tab saved newer data while this tab couldn’t save. Reload to see it; this tab’s changes since then are not kept.");
      return;
    }
    var real = S.create({ storage: retry.storage, key: KEY, win: window });
    if (!real.save(state).ok) return;
    real.savePrefs(prefs);
    storage = retry.storage;
    retry = null;
    store = real;
    unsubscribe = store.subscribe(onStorageSignal);
    memoryExplained = false;
    removeBanner("quota");
    removeBanner("unavailable");
    toast("Saving works again.");
  }

  function checkStoreMode() {
    if (!memoryExplained && store.mode === "memory") {
      memoryExplained = true;
      banner("unavailable", "This browser stopped letting the timer save. This tab keeps working, but changes are lost when you close it.");
    }
  }

  function downloadText(filename, text) {
    var blob = new Blob([text], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 2000);
  }

  // ---------------------------------------------------------------------------------------------
  // Dial
  // ---------------------------------------------------------------------------------------------
  var tickEls = [];
  (function buildTicks() {
    var ns = "http://www.w3.org/2000/svg";
    for (var i = 0; i < 60; i++) {
      var major = i % 5 === 0;
      var a = (i / 60) * Math.PI * 2 - Math.PI / 2;
      var r1 = major ? 163 : 168;
      var r2 = 180;
      var line = document.createElementNS(ns, "line");
      line.setAttribute("x1", (200 + r1 * Math.cos(a)).toFixed(2));
      line.setAttribute("y1", (200 + r1 * Math.sin(a)).toFixed(2));
      line.setAttribute("x2", (200 + r2 * Math.cos(a)).toFixed(2));
      line.setAttribute("y2", (200 + r2 * Math.sin(a)).toFixed(2));
      line.setAttribute("class", major ? "tick major" : "tick");
      el.ticks.appendChild(line);
      tickEls.push(line);
    }
  })();

  var dialMode = { mode: "idle", p: 0, lit: -1 };

  function setTicks(predicate) {
    for (var i = 0; i < 60; i++) {
      var on = predicate(i / 60);
      var cls = tickEls[i].classList;
      if (on !== cls.contains("on")) cls.toggle("on", on);
    }
  }

  function drawDial(mode, p) {
    // mode: 'idle' | 'drain' (prepare) | 'fill' (focus) | 'full' (completed) | 'none' (other results)
    p = Math.max(0, Math.min(1, p || 0));
    var arc = el.arc;
    var head = el.head;
    if (mode === "drain") {
      arc.setAttribute("stroke-dasharray", (1 - p).toFixed(5) + " 1");
      arc.setAttribute("stroke-dashoffset", (-p).toFixed(5));
    } else if (mode === "fill") {
      arc.setAttribute("stroke-dasharray", p.toFixed(5) + " 1");
      arc.setAttribute("stroke-dashoffset", "0");
    } else if (mode === "full") {
      arc.setAttribute("stroke-dasharray", "1 0");
      arc.setAttribute("stroke-dashoffset", "0");
    } else {
      arc.setAttribute("stroke-dasharray", "0 1");
      arc.setAttribute("stroke-dashoffset", "0");
    }
    // A zero-length dash with round caps still paints a dot, so hide the arc when it is empty.
    var empty = mode === "idle" || mode === "none" || (mode === "fill" && p <= 0) || (mode === "drain" && p >= 1);
    arc.setAttribute("visibility", empty ? "hidden" : "visible");

    if (mode === "drain" || mode === "fill") {
      var a = p * Math.PI * 2 - Math.PI / 2;
      head.setAttribute("cx", (200 + 150 * Math.cos(a)).toFixed(2));
      head.setAttribute("cy", (200 + 150 * Math.sin(a)).toFixed(2));
      head.setAttribute("visibility", "visible");
    } else {
      head.setAttribute("visibility", "hidden");
    }

    // Ticks light in whole steps only, so they change at most once per tick.
    var step = Math.floor(p * 60);
    var key = mode + ":" + (mode === "drain" || mode === "fill" ? step : "");
    if (key !== dialMode.key) {
      dialMode.key = key;
      if (mode === "drain")
        setTicks(function (f) {
          return f >= step / 60;
        });
      else if (mode === "fill")
        setTicks(function (f) {
          return f < step / 60;
        });
      else if (mode === "full")
        setTicks(function () {
          return true;
        });
      else
        setTicks(function () {
          return false;
        });
    }
    dialMode.mode = mode;
    dialMode.p = p;
  }

  // ---------------------------------------------------------------------------------------------
  // Transitions and effects
  // ---------------------------------------------------------------------------------------------
  function eventKey(ev) {
    return ev ? ev.type + ":" + ev.attemptId : "";
  }

  // Screen-reader announcements for what changed on screen (any source, including other tabs).
  function announceChange(prev, next) {
    var prevEv = prev && prev.lastEvent;
    var ev = next.lastEvent;
    if (ev && eventKey(ev) !== eventKey(prevEv)) {
      if (ev.type === "completed") {
        announce("Session complete. " + plural(ev.streakAfter, "session", "sessions") + " in a row.");
      } else if (ev.type === "missed") {
        announce("The prepare window closed." + (ev.streakBefore > 0 ? " Streak reset to 0." : ""));
      } else if (ev.type === "cancelled") {
        announce("Prepare cancelled.");
      } else if (ev.type === "ended_early") {
        announce("Focus ended early.");
      }
    }
    if (prev && prev.phase !== next.phase && next.attempt) {
      if (next.phase === "preparing") {
        announce("Prepare started. Start focus by " + fmtClock(next.attempt.prepareEndsAt) + ".");
      } else if (next.phase === "focusing") {
        announce("Focus started. Ends at " + fmtClock(next.attempt.focusEndsAt) + ".");
      }
    }
  }

  // One owner per effect across tabs: memory first (cheap, survives a failed write), then a shared marker.
  // localStorage has no cross-tab lock, so this narrows double chimes to a few-millisecond race.
  function claimFx(id) {
    if (fxMemory[id]) return false;
    fxMemory[id] = true;
    if (storage) {
      try {
        if (storage.getItem(KEY + ":fx") === id) return false;
        storage.setItem(KEY + ":fx", id);
      } catch (err) {
        /* memory claim still holds for this tab */
      }
    }
    return true;
  }

  // Sound + notification, only for an outcome that this tab's own transaction just recorded.
  function runEffects(before, after, now) {
    var ev = after.lastEvent;
    if (!ev || ev.dismissed || eventKey(ev) === eventKey(before && before.lastEvent)) return;
    var age = now - ev.at;
    if (age < 0 || age > FRESH_EVENT_MS) return; // caught up after a long time away: stay quiet
    if (ev.type !== "completed" && ev.type !== "missed") return; // the user did the others themselves
    if (!claimFx("event:" + eventKey(ev))) return;
    if (ev.type === "completed") {
      chime("complete");
      notify("Session complete", plural(ev.streakAfter, "session", "sessions") + " in a row", "fs-" + eventKey(ev));
    } else {
      chime("closed");
      notify("The prepare window closed", "Prepare again when you\u2019re ready.", "fs-" + eventKey(ev));
    }
  }

  function maybeWarn(v) {
    if (v.phase !== "preparing" || !state.attempt) return;
    var rem = v.remainingMs;
    if (rem > WARN_MS || rem <= 0) return;
    if (WARN_MS - rem > 30000) return; // opened long after the warning point: stay quiet
    var id = state.attempt.id;
    if (!claimFx("warn:" + id)) return;
    var left = minutesLabel(WARN_MS);
    announce(left + " left to start focus.");
    chime("warn");
    notify(left + " left to start focus", "Window closes at " + fmtClock(state.attempt.prepareEndsAt), "fs-warn-" + id);
  }

  // ---------------------------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------------------------
  // Every state change goes through here: read fresh from storage, apply, save, then show what was saved.
  function commit(fn, opts) {
    opts = opts || {};
    var t = Date.now();
    var shown = state;
    var before = null;
    var r = store.transact(function (s) {
      before = s;
      return fn(s, t);
    });
    if (r.changed && r.saveError) fallbackToMemory(r.state, r.saveError);
    checkStoreMode();
    state = r.state;
    if (r.changed && !opts.quiet) runEffects(before, state, t);
    announceChange(shown, state);
    return r;
  }

  function reconcileFn(s, t) {
    return E.reconcile(s, t, config);
  }

  // Automatic catch-up in a background tab waits a moment past each deadline. localStorage has no
  // cross-tab lock, so without this a "Start focus" clicked in the visible tab just before the deadline
  // could be overwritten by a background tab recording a miss from the same old Prepare. The recorded
  // times are the deadlines themselves, so waiting changes nothing in the data.
  var SETTLE_MS = 2000;
  function autoReconcileFn(s, t) {
    return E.reconcile(s, document.hidden ? t - SETTLE_MS : t, config);
  }

  function stale(s, t) {
    var rec = E.reconcile(s, t, config);
    return { ok: false, state: rec.state, changed: rec.changed, error: "STALE", kind: null };
  }

  function act(fn) {
    var r = commit(fn);
    if (!r.ok && r.error) {
      if (r.error === "PREPARE_EXPIRED") toast("The prepare window had already closed.");
      else if (r.error === "ALREADY_COMPLETED") toast("Your focus time was already up \u2014 session complete.");
      else if (r.error === "WRONG_PHASE" || r.error === "STALE") toast("That changed in another tab \u2014 updated.");
    }
    refresh();
    return r;
  }

  // Ask the browser once to keep this site's storage (e.g. not clear it after a stretch of inactivity).
  // Only from a click and only once there is history worth keeping: Firefox may show a prompt.
  function requestPersistence() {
    var sm = navigator.storage;
    if (!storage || TEST || !state.history.length || !sm || typeof sm.persist !== "function") return;
    var askedKey = KEY + ":persist-asked";
    try {
      if (storage.getItem(askedKey)) return;
      storage.setItem(askedKey, "1");
    } catch (err) {
      return;
    }
    var already = typeof sm.persisted === "function" ? sm.persisted() : Promise.resolve(false);
    already
      .then(function (yes) {
        return yes ? true : sm.persist();
      })
      .catch(function () {});
  }

  function doPrepare() {
    unlockAudio();
    closeConfirm();
    var r = act(function (s, t) {
      return E.prepare(s, t, config);
    });
    if (r.ok) {
      ui.noteDirty = false;
      el.intention.value = "";
      updateCounter();
      requestPersistence();
    }
  }

  function doStartFocus() {
    unlockAudio();
    // Only pass the field's text if the user typed something unsaved; otherwise keep the stored note
    // (another tab may have saved a newer one).
    var text = ui.noteDirty ? el.intention.value : undefined;
    closeConfirm();
    var r = act(function (s, t) {
      return E.startFocus(s, t, text, config);
    });
    if (r.ok) {
      ui.noteDirty = false;
      chime("start");
      if (document.activeElement === el.intention) el.intention.blur();
    }
  }

  function doUndo() {
    var expected = state.attempt ? state.attempt.id : null;
    var r = act(function (s, t) {
      if (!s.attempt || s.attempt.id !== expected) return stale(s, t);
      if (s.phase === "preparing" && t >= s.attempt.graceEndsAt && t < s.attempt.prepareEndsAt) {
        return { ok: false, state: s, changed: false, error: "GRACE_OVER", kind: null };
      }
      return E.cancelPrepare(s, t, config); // reconciles first: an expired window is recorded as missed
    });
    if (r.ok && r.kind === "undone") {
      toast("Undone \u2014 nothing was recorded.");
      announce("Prepare undone.");
    } else if (r.error === "GRACE_OVER") {
      openConfirm("cancel");
    }
  }

  function doConfirmed() {
    var c = ui.confirm;
    closeConfirm();
    if (!c) return;
    act(function (s, t) {
      // Act only on the attempt the confirm was shown for.
      if (!s.attempt || s.attempt.id !== c.attemptId) return stale(s, t);
      return c.kind === "cancel" ? E.cancelPrepare(s, t, config) : E.endFocusEarly(s, t, config);
    });
  }

  function doDismiss() {
    act(function (s) {
      return E.dismissEvent(s);
    });
    el.primaryBtn.focus();
  }

  function saveIntention() {
    if (!ui.noteDirty) return; // nothing typed here: never write back text another tab may have replaced
    var text = el.intention.value;
    if (!state.attempt) return;
    var expected = state.attempt.id;
    ui.noteDirty = false;
    if (E.normalizeIntention(text, config) === state.attempt.intention) return;
    act(function (s, t) {
      if (!s.attempt || s.attempt.id !== expected) return stale(s, t);
      return E.setIntention(s, t, text, config);
    });
  }

  function primaryAction() {
    if (state.phase === "idle") doPrepare();
    else if (state.phase === "preparing") doStartFocus();
  }

  // ---------------------------------------------------------------------------------------------
  // Confirm (inline, under the buttons)
  // ---------------------------------------------------------------------------------------------
  function openConfirm(kind) {
    // Settle the timer first so a confirm never opens for an attempt that has already ended.
    commit(reconcileFn);
    var wantPhase = kind === "cancel" ? "preparing" : "focusing";
    if (state.phase !== wantPhase || !state.attempt) {
      refresh();
      return;
    }
    ui.confirm = { kind: kind, attemptId: state.attempt.id };
    renderConfirm();
    el.confirm.hidden = false;
    el.confirmKeep.focus();
  }

  function closeConfirm() {
    if (!ui.confirm) return;
    var hadFocus = el.confirm.contains(document.activeElement);
    ui.confirm = null;
    el.confirm.hidden = true;
    if (hadFocus) {
      if (!el.secondaryBtn.hidden) el.secondaryBtn.focus();
      else el.primaryBtn.focus();
    }
  }

  function renderConfirm() {
    var streak = state.streak.current;
    var tail = streak > 0 ? " and your streak of " + streak + " resets to 0." : ".";
    var kind = ui.confirm && ui.confirm.kind;
    if (kind === "cancel") {
      setText(el.confirmText, "Cancel this prepare? It’s logged as cancelled" + tail);
      setText(el.confirmKeep, "Keep preparing");
      setText(el.confirmGo, "Cancel prepare");
    } else if (kind === "end") {
      setText(el.confirmText, "End this focus early? It’s logged as ended early" + tail);
      setText(el.confirmKeep, "Keep focusing");
      setText(el.confirmGo, "End early");
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------------------------
  var FAVICON_COLORS = {
    idle: "#c9c2b4",
    preparing: "#e0a040",
    urgent: "#e8724f",
    focusing: "#5bb39a",
    completed: "#e8c468",
    missed: "#c9806d",
    cancelled: "#a29d94",
    ended_early: "#c9806d",
  };

  function faviconHref(color, filled) {
    var c = encodeURIComponent(color);
    var shape = filled
      ? "%3Ccircle cx='16' cy='16' r='11' fill='" + c + "'/%3E"
      : "%3Ccircle cx='16' cy='16' r='10' fill='none' stroke='" + c + "' stroke-width='5'/%3E";
    return "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E" + shape + "%3C/svg%3E";
  }

  function renderChrome(v, resultType) {
    // Title + favicon
    var title;
    var fav;
    if (v.phase === "preparing") {
      title = fmtCountdown(v.remainingMs) + " · Prepare";
      fav = faviconHref(v.urgent ? FAVICON_COLORS.urgent : FAVICON_COLORS.preparing, true);
    } else if (v.phase === "focusing") {
      title = fmtCountdown(v.remainingMs) + " · Focus";
      fav = faviconHref(FAVICON_COLORS.focusing, true);
    } else if (resultType === "completed") {
      title = "✓ Complete · " + APP_NAME;
      fav = faviconHref(FAVICON_COLORS.completed, true);
    } else if (resultType === "missed") {
      title = "Window closed · " + APP_NAME;
      fav = faviconHref(FAVICON_COLORS.missed, true);
    } else if (resultType === "cancelled") {
      title = "Cancelled · " + APP_NAME;
      fav = faviconHref(FAVICON_COLORS.cancelled, false);
    } else if (resultType === "ended_early") {
      title = "Ended early · " + APP_NAME;
      fav = faviconHref(FAVICON_COLORS.ended_early, false);
    } else {
      title = APP_NAME;
      fav = faviconHref(FAVICON_COLORS.idle, false);
    }
    title = TITLE_PREFIX + title;
    if (document.title !== title) document.title = title;
    if (ui.lastRendered.fav !== fav) {
      ui.lastRendered.fav = fav;
      el.favicon.setAttribute("href", fav);
    }
  }

  function renderStreakBand(v) {
    setText(el.streakNum, String(v.streak.current));
    setText(el.bestNum, String(v.streak.best));
    setText(el.todayNum, String(v.todayCount));
    el.ember.classList.toggle("cold", v.streak.current === 0);

    var daysKey = v.days
      .map(function (d) {
        return d.date + d.count;
      })
      .join("|");
    if (ui.lastRendered.days !== daysKey) {
      ui.lastRendered.days = daysKey;
      var active = 0;
      el.days.textContent = "";
      v.days.forEach(function (d, i) {
        if (d.count > 0) active++;
        var li = document.createElement("li");
        li.className = "day" + (d.count >= 2 ? " c2" : d.count === 1 ? " c1" : "") + (i === v.days.length - 1 ? " today" : "");
        li.title = dayTitle(d);
        el.days.appendChild(li);
      });
      el.days.setAttribute(
        "aria-label",
        "Last 14 days: " + plural(active, "day", "days") + " with a completed session. Today: " + plural(v.todayCount, "session", "sessions") + "."
      );
    }
  }

  function dayTitle(d) {
    var parts = d.date.split("-");
    var dt = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12);
    var label = dt.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
    return label + " · " + (d.count === 0 ? "no sessions" : plural(d.count, "session", "sessions"));
  }

  function streakLine(ev) {
    if (ev.streakBefore > 0) return "Streak reset to 0 — your best stays " + ev.bestAfter + ".";
    return "No streak lost. The next one starts fresh.";
  }

  function renderResult(v, ev, now) {
    var labels = { completed: "Complete", missed: "Window closed", cancelled: "Cancelled", ended_early: "Ended early" };
    setText(el.phaseLabel, labels[ev.type]);
    setText(el.time, String(ev.streakAfter));
    setText(el.subline, "in a row");
    show(el.newBest, ev.type === "completed" && ev.bestAfter > ev.bestBefore && ev.bestBefore > 0);

    var main;
    var sub;
    var note = ev.intention ? " · " + ev.intention : "";
    if (ev.type === "completed") {
      main = minutesLabel(ev.focusedMs) + " focused " + fmtWhenAt(ev.at, now) + note;
      sub =
        ev.bestAfter > ev.bestBefore && ev.bestBefore > 0
          ? "That beats your previous best of " + ev.bestBefore + "."
          : "Take a breather before the next one.";
    } else if (ev.type === "missed") {
      main = "The prepare window closed " + fmtWhenAt(ev.at, now) + ".";
      sub = streakLine(ev);
    } else if (ev.type === "cancelled") {
      main = "Prepare cancelled " + fmtWhenAt(ev.at, now) + ".";
      sub = streakLine(ev);
    } else {
      main = "Focus ended early " + fmtWhenAt(ev.at, now) + ", " + fmtMinutes(ev.focusedMs) + " in.";
      sub = streakLine(ev);
    }
    setText(el.msgMain, main);
    setText(el.msgSub, sub);
    show(el.message, true);

    setText(el.primaryLabel, ev.type === "completed" ? "Prepare next" : "Prepare again");
    setText(el.secondaryBtn, ev.type === "completed" ? "Done" : "Dismiss");
    show(el.secondaryBtn, true);
    el.secondaryBtn.dataset.action = "dismiss";
  }

  function renderSoundButton() {
    var on = !!prefs.sound;
    el.soundBtn.setAttribute("aria-pressed", on ? "true" : "false");
    var active = state.phase !== "idle";
    var locked = on && active && !audioReady();
    el.soundBtn.classList.toggle("locked", locked);
    var label = !on ? "Sound off (M)" : locked ? "Click anywhere to enable chimes" : "Sound on (M)";
    el.soundBtn.title = label;
    setText(el.soundLabel, on ? (locked ? "Sound on, click anywhere to enable chimes" : "Sound on") : "Sound off");
  }

  function renderNotifyButton() {
    var possible = notificationsPossible();
    show(el.notifyBtn, possible);
    if (!possible) return;
    var on = prefs.notify && window.Notification.permission === "granted";
    el.notifyBtn.setAttribute("aria-pressed", on ? "true" : "false");
    el.notifyBtn.title = on ? "Desktop notifications on" : "Desktop notifications off";
  }

  function updateCounter() {
    var len = Array.from(el.intention.value).length;
    var max = config.intentionMaxLength;
    el.intention.maxLength = max + 20; // the engine trims to max code points; this only stops runaway pastes
    if (len >= 110) {
      el.intentionCount.hidden = false;
      setText(el.intentionCount, len + "/" + max);
      el.intentionCount.classList.toggle("over", len > max);
    } else {
      el.intentionCount.hidden = true;
    }
  }

  function render(v, now) {
    var ev = v.phase === "idle" ? v.lastEvent : null;
    var resultType = ev ? ev.type : null;

    el.body.dataset.phase = v.phase;
    el.body.dataset.urgent = v.urgent ? "true" : "false";
    if (resultType) el.body.dataset.result = resultType;
    else delete el.body.dataset.result;

    // A new attempt starts with an empty note field.
    var attemptId = state.attempt ? state.attempt.id : null;
    if (attemptId !== ui.lastAttemptId) {
      ui.lastAttemptId = attemptId;
      ui.editing = false;
      ui.noteDirty = false;
      el.intention.value = state.attempt ? state.attempt.intention : "";
      updateCounter();
    } else if (state.attempt && !ui.noteDirty && el.intention.value !== state.attempt.intention) {
      // Another tab saved a note: show it, since the user has no unsaved text here.
      el.intention.value = state.attempt.intention;
      updateCounter();
    }

    // Close confirms that no longer apply (another tab, or the timer ran out).
    if (ui.confirm) {
      var wantPhase = ui.confirm.kind === "cancel" ? "preparing" : "focusing";
      if (v.phase !== wantPhase || attemptId !== ui.confirm.attemptId) closeConfirm();
    }

    show(el.newBest, false);
    show(el.message, false);

    if (v.phase === "preparing") {
      setText(el.phaseLabel, "Prepare");
      setText(el.time, fmtCountdown(v.remainingMs));
      setText(el.subline, (v.urgent ? "Window closes at " : "Start focus by ") + fmtClock(v.deadlineAt));
      drawDial("drain", liveProgress(now));

      show(el.intentionRow, true);
      show(el.intentionKeys, document.activeElement === el.intention);
      show(el.intentionShow, false);
      show(el.addNote, false);

      show(el.primaryBtn, true);
      setText(el.primaryLabel, "Start focus");
      setText(el.primaryKey, "Space");
      show(el.secondaryBtn, true);
      if (v.inGrace) {
        setText(el.secondaryBtn, "Undo · " + fmtDuration(v.graceRemainingMs));
        el.secondaryBtn.dataset.action = "undo";
        setText(el.hint, "Free to undo in the first minute");
        show(el.hint, true);
      } else {
        setText(el.secondaryBtn, "Cancel");
        el.secondaryBtn.dataset.action = "cancel";
        show(el.hint, false);
      }
    } else if (v.phase === "focusing") {
      setText(el.phaseLabel, "Focus");
      setText(el.time, fmtCountdown(v.remainingMs));
      setText(el.subline, "Ends at " + fmtClock(v.deadlineAt));
      drawDial("fill", liveProgress(now));

      var hasNote = !!v.intention;
      show(el.intentionRow, ui.editing);
      show(el.intentionKeys, false);
      show(el.intentionShow, !ui.editing && hasNote);
      show(el.addNote, !ui.editing && !hasNote);
      if (hasNote) setText(el.intentionText, v.intention);

      show(el.primaryBtn, false);
      show(el.secondaryBtn, !ui.editing);
      setText(el.secondaryBtn, "End early");
      el.secondaryBtn.dataset.action = "end";
      show(el.hint, false);
    } else {
      // idle
      show(el.intentionRow, false);
      show(el.intentionKeys, false);
      show(el.intentionShow, false);
      show(el.addNote, false);
      show(el.hint, false);
      show(el.primaryBtn, true);
      setText(el.primaryKey, "Space");

      if (ev) {
        renderResult(v, ev, now);
        drawDial(ev.type === "completed" ? "full" : "none", 0);
      } else {
        setText(el.phaseLabel, "Ready");
        setText(el.time, fmtCountdown(config.prepareMs));
        setText(el.subline, "then " + fmtCountdown(config.focusMs) + " of focus");
        setText(el.primaryLabel, "Prepare");
        show(el.secondaryBtn, false);
        drawDial("idle", 0);
      }
    }

    if (ui.confirm) renderConfirm();

    show(el.howto, v.phase === "idle" && !ev && !v.hasHistory);
    show(el.streakBand, v.phase !== "focusing");
    renderStreakBand(v);
    renderChrome(v, resultType);
    renderSoundButton();
    if (ui.drawerOpen) renderDrawer(v, now);
  }

  // Smooth arc between whole-second refreshes.
  var liveTiming = null; // { start, end, mode }

  function liveProgress(now) {
    if (!state.attempt) return 0;
    var a = state.attempt;
    var start;
    var end;
    if (state.phase === "preparing") {
      start = a.preparedAt;
      end = a.prepareEndsAt;
    } else if (state.phase === "focusing") {
      start = a.focusStartedAt;
      end = a.focusEndsAt;
    } else {
      return 0;
    }
    liveTiming = { start: start, end: end, mode: state.phase === "preparing" ? "drain" : "fill" };
    var total = end - start;
    var remaining = Math.max(0, Math.min(total, end - now));
    var p = 1 - remaining / total;
    if (reducedMotion && reducedMotion.matches) {
      // step once per second
      var secTotal = Math.ceil(total / 1000);
      var secLeft = Math.ceil(remaining / 1000);
      p = secTotal > 0 ? 1 - secLeft / secTotal : 1;
    }
    return p;
  }

  var rafId = 0;
  function animate() {
    rafId = 0;
    if (document.hidden || !liveTiming || state.phase === "idle") return;
    if (reducedMotion && reducedMotion.matches) return;
    var now = Date.now();
    var total = liveTiming.end - liveTiming.start;
    var remaining = Math.max(0, Math.min(total, liveTiming.end - now));
    drawDial(liveTiming.mode, 1 - remaining / total);
    rafId = window.requestAnimationFrame(animate);
  }

  function ensureAnimating() {
    if (!rafId && !document.hidden && state.phase !== "idle") {
      rafId = window.requestAnimationFrame(animate);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Drawer (history)
  // ---------------------------------------------------------------------------------------------
  var OUTCOME_LABEL = { completed: "Completed", missed: "Missed", cancelled: "Cancelled", ended_early: "Ended early" };

  function entryMeta(h) {
    var parts = [];
    if (h.outcome === "completed") {
      parts.push("prep " + fmtMinutes(h.prepMs || 0));
      parts.push(minutesLabel(h.focusedMs) + " focus");
    } else if (h.outcome === "ended_early") {
      parts.push(fmtMinutes(h.focusedMs) + " of " + minutesLabel(config.focusMs));
    } else if (h.outcome === "missed") {
      parts.push("focus not started in time");
    } else if (h.outcome === "cancelled") {
      parts.push("cancelled during prepare");
    }
    if (h.intention) parts.push(h.intention);
    return parts.join(" · ");
  }

  function renderDrawer(v, now) {
    setText(el.sumCompleted, String(v.totals.completed));
    setText(el.sumHours, fmtHours(v.totals.focusedMs));
    setText(el.sumBest, String(v.streak.best));
    setText(el.sumPrep, v.totals.medianPrepMs == null ? "—" : fmtMinutes(v.totals.medianPrepMs));

    var daysKey = v.days
      .map(function (d) {
        return d.date + d.count;
      })
      .join("|");
    if (ui.lastRendered.daysLarge !== daysKey) {
      ui.lastRendered.daysLarge = daysKey;
      el.daysLarge.textContent = "";
      var initials = ["S", "M", "T", "W", "T", "F", "S"];
      v.days.forEach(function (d, i) {
        var li = document.createElement("li");
        var dot = document.createElement("span");
        dot.className = "day" + (d.count >= 2 ? " c2" : d.count === 1 ? " c1" : "") + (i === v.days.length - 1 ? " today" : "");
        dot.title = dayTitle(d);
        dot.setAttribute("role", "img");
        dot.setAttribute("aria-label", dayTitle(d));
        var wd = document.createElement("span");
        wd.textContent = initials[d.weekday];
        wd.setAttribute("aria-hidden", "true");
        li.appendChild(dot);
        li.appendChild(wd);
        el.daysLarge.appendChild(li);
      });
    }

    var recentKey = v.historyCount + ":" + (v.recent[0] ? v.recent[0].id + v.recent[0].outcome : "") + ":" + E.localDateKey(now);
    if (ui.lastRendered.recent !== recentKey) {
      ui.lastRendered.recent = recentKey;
      el.recent.textContent = "";
      v.recent.forEach(function (h) {
        var li = document.createElement("li");
        var when = document.createElement("span");
        when.className = "when";
        when.textContent = fmtListWhen(h.endedAt, now);
        var chip = document.createElement("span");
        chip.className = "chip " + h.outcome;
        chip.textContent = OUTCOME_LABEL[h.outcome];
        var meta = document.createElement("span");
        meta.className = "meta";
        meta.textContent = entryMeta(h);
        meta.title = meta.textContent;
        li.appendChild(when);
        li.appendChild(chip);
        li.appendChild(meta);
        el.recent.appendChild(li);
      });
      show(el.recentEmpty, v.historyCount === 0);
      setText(el.recentTitle, v.historyCount > v.recent.length ? "Latest " + v.recent.length + " of " + v.historyCount : "Recent");
    }

    var active = v.phase !== "idle";
    el.importBtn.disabled = active;
    show(el.importNote, active);
    if (active && ui.pendingImport) cancelImport();
  }

  function openDrawer() {
    if (ui.drawerOpen) return;
    closeHelp();
    ui.drawerOpen = true;
    ui.lastFocusEl = document.activeElement;
    ui.lastRendered.recent = null;
    ui.lastRendered.daysLarge = null;
    el.scrim.hidden = false;
    el.drawer.hidden = false;
    el.stage.inert = true;
    el.topbar.inert = true;
    el.historyBtn.setAttribute("aria-expanded", "true");
    // next frame so the slide transition runs
    window.requestAnimationFrame(function () {
      el.scrim.classList.add("open");
      el.drawer.classList.add("open");
    });
    refresh();
    el.drawerClose.focus();
  }

  function closeDrawer() {
    if (!ui.drawerOpen) return;
    ui.drawerOpen = false;
    cancelImport();
    el.scrim.classList.remove("open");
    el.drawer.classList.remove("open");
    el.stage.inert = false;
    el.topbar.inert = false;
    el.historyBtn.setAttribute("aria-expanded", "false");
    var done = function () {
      if (!ui.drawerOpen) {
        el.scrim.hidden = true;
        el.drawer.hidden = true;
      }
    };
    if (reducedMotion && reducedMotion.matches) done();
    else window.setTimeout(done, 320);
    el.historyBtn.focus();
  }

  // Export / import
  function doExport() {
    commit(reconcileFn); // export what storage holds now, not this tab's cached copy
    var t = Date.now();
    var backup = E.toBackup(state, t);
    downloadText("focus-session-backup-" + E.localDateKey(t) + ".json", JSON.stringify(backup, null, 2));
    toast("Backup exported — check your downloads.");
  }

  function cancelImport() {
    ui.pendingImport = null;
    el.importConfirm.hidden = true;
  }

  function onImportFile(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var parsed;
      try {
        parsed = JSON.parse(String(reader.result));
      } catch (err) {
        parsed = null;
      }
      var res = parsed ? E.fromBackup(parsed) : { ok: false };
      if (!res.ok) {
        toast("That file isn’t a Focus Session backup.");
        return;
      }
      commit(reconcileFn);
      if (state.phase !== "idle") {
        toast("Import is available when no session is running.");
        return;
      }
      var cur = E.summarize(state);
      var inc = E.summarize(res.state);
      ui.pendingImport = { state: res.state, baseline: fingerprint(state) };
      setText(
        el.importText,
        "Replace your current data (" +
          plural(cur.completed, "completed session", "completed sessions") +
          ", streak " +
          cur.streak +
          ") with this backup (" +
          plural(inc.completed, "completed session", "completed sessions") +
          ", streak " +
          inc.streak +
          ")?"
      );
      el.importConfirm.hidden = false;
      el.importKeep.focus();
    };
    reader.onerror = function () {
      toast("Couldn’t read that file.");
    };
    reader.readAsText(file);
  }

  // What the import confirm described; if the data changes before "Replace", ask again.
  function fingerprint(s) {
    return JSON.stringify(s); // exact snapshot of what the confirm described
  }

  function doImportConfirmed() {
    var pending = ui.pendingImport;
    cancelImport();
    if (!pending) return;
    var r = commit(
      function (s, t) {
        if (s.phase !== "idle") return { ok: false, state: s, changed: false, error: "WRONG_PHASE", kind: null };
        if (fingerprint(s) !== pending.baseline) return { ok: false, state: s, changed: false, error: "IMPORT_STALE", kind: null };
        var next = E.reconcile(pending.state, t, config).state; // an imported old timer resolves quietly
        if (next.lastEvent && !next.lastEvent.dismissed) next = E.dismissEvent(next).state;
        return { ok: true, state: next, changed: true, error: null, kind: "imported" };
      },
      { quiet: true }
    );
    ui.lastRendered = {};
    refresh();
    if (r.ok) {
      toast(!storage ? "Backup imported for this tab only — it can’t be saved right now." : "Backup imported.");
      el.importBtn.focus();
    } else if (r.error === "IMPORT_STALE") {
      toast("Your data changed since you chose the file \u2014 please choose it again.");
      el.importBtn.focus();
    } else {
      toast("Import is available when no session is running.");
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Help popover
  // ---------------------------------------------------------------------------------------------
  function openHelp() {
    ui.helpOpen = true;
    ui.lastFocusEl = document.activeElement;
    el.helpPop.hidden = false;
    el.helpBtn.setAttribute("aria-expanded", "true");
    el.helpPop.focus();
  }

  function closeHelp(restore) {
    if (!ui.helpOpen) return;
    ui.helpOpen = false;
    el.helpPop.hidden = true;
    el.helpBtn.setAttribute("aria-expanded", "false");
    if (restore) el.helpBtn.focus();
  }

  // ---------------------------------------------------------------------------------------------
  // Refresh loop
  // ---------------------------------------------------------------------------------------------
  var lastView = null;

  function refresh() {
    var now = Date.now();
    var v = E.view(state, now, config);
    if (v.needsSave && (!document.hidden || E.view(state, now - SETTLE_MS, config).needsSave)) {
      commit(autoReconcileFn);
      now = Date.now();
      v = E.view(state, now, config);
    }
    retryRealStorage(now);
    lastView = v;
    render(v, now);
    maybeWarn(v);
    ensureAnimating();
  }

  // ---------------------------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------------------------
  el.primaryBtn.addEventListener("click", primaryAction);

  el.secondaryBtn.addEventListener("click", function () {
    var a = el.secondaryBtn.dataset.action;
    if (a === "undo") doUndo();
    else if (a === "cancel") openConfirm("cancel");
    else if (a === "end") openConfirm("end");
    else if (a === "dismiss") doDismiss();
  });

  el.confirmKeep.addEventListener("click", function () {
    closeConfirm();
  });
  el.confirmGo.addEventListener("click", doConfirmed);

  // Intention field
  el.intention.addEventListener("input", function () {
    ui.noteDirty = true;
    updateCounter();
  });
  el.intention.addEventListener("focus", function () {
    if (state.phase === "preparing") show(el.intentionKeys, true);
  });
  el.intention.addEventListener("blur", function () {
    show(el.intentionKeys, false);
    if (state.phase === "preparing" || ui.editing) saveIntention();
    if (ui.editing) {
      ui.editing = false;
      refresh();
    }
  });
  el.intention.addEventListener("keydown", function (e) {
    if (e.isComposing || e.keyCode === 229) return; // let the input method finish first
    if (e.key === "Enter") {
      e.preventDefault();
      if ((e.ctrlKey || e.metaKey) && state.phase === "preparing") {
        doStartFocus();
        return;
      }
      if (ui.editing) {
        saveIntention();
        ui.editing = false;
        refresh();
        if (!el.intentionEdit.hidden && !el.intentionShow.hidden) el.intentionEdit.focus();
        else el.secondaryBtn.focus();
      } else {
        el.intention.blur(); // saves via blur
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      ui.noteDirty = false;
      el.intention.value = state.attempt ? state.attempt.intention : "";
      updateCounter();
      if (ui.editing) {
        ui.editing = false;
        refresh();
        el.secondaryBtn.focus();
      } else {
        el.intention.blur();
      }
    }
  });

  function beginEdit() {
    ui.editing = true;
    el.intention.value = state.attempt ? state.attempt.intention : "";
    updateCounter();
    refresh();
    el.intention.focus();
    el.intention.select();
  }
  el.intentionEdit.addEventListener("click", beginEdit);
  el.addNote.addEventListener("click", beginEdit);

  // Tools
  el.soundBtn.addEventListener("click", function () {
    toggleSound();
  });

  function toggleSound() {
    prefs.sound = !prefs.sound;
    store.savePrefs(prefs);
    if (prefs.sound) unlockAudio();
    renderSoundButton();
    toast(prefs.sound ? "Sound on" : "Sound off");
  }

  el.notifyBtn.addEventListener("click", function () {
    if (!("Notification" in window)) return;
    if (prefs.notify && window.Notification.permission === "granted") {
      prefs.notify = false;
      store.savePrefs(prefs);
      renderNotifyButton();
      toast("Desktop notifications off");
      return;
    }
    var finish = function (perm) {
      if (perm === "granted") {
        prefs.notify = true;
        store.savePrefs(prefs);
        toast("Desktop notifications on");
      } else {
        prefs.notify = false;
        store.savePrefs(prefs);
        toast("Notifications aren’t available here.");
      }
      renderNotifyButton();
    };
    try {
      var p = window.Notification.requestPermission(finish);
      if (p && typeof p.then === "function")
        p.then(finish, function () {
          finish("denied");
        });
    } catch (err) {
      finish("denied");
    }
  });

  el.historyBtn.addEventListener("click", function () {
    if (ui.drawerOpen) closeDrawer();
    else openDrawer();
  });
  el.drawerClose.addEventListener("click", closeDrawer);
  el.scrim.addEventListener("click", closeDrawer);

  el.helpBtn.addEventListener("click", function () {
    if (ui.helpOpen) closeHelp(true);
    else openHelp();
  });
  document.addEventListener("pointerdown", function (e) {
    if (ui.helpOpen && !el.helpPop.contains(e.target) && !el.helpBtn.contains(e.target)) closeHelp(false);
  });

  el.exportBtn.addEventListener("click", doExport);
  el.importBtn.addEventListener("click", function () {
    if (state.phase !== "idle") return;
    el.importFile.value = "";
    el.importFile.click();
  });
  el.importFile.addEventListener("change", function () {
    var f = el.importFile.files && el.importFile.files[0];
    if (f) onImportFile(f);
  });
  el.importKeep.addEventListener("click", function () {
    cancelImport();
    el.importBtn.focus();
  });
  el.importGo.addEventListener("click", doImportConfirmed);

  // Any gesture unlocks audio (needed after a reload mid-session).
  window.addEventListener("pointerdown", unlockAudio, true);
  window.addEventListener(
    "keydown",
    function () {
      if (!audioReady()) unlockAudio();
    },
    true
  );

  // Keyboard shortcuts
  document.addEventListener("keydown", function (e) {
    if (e.isComposing || e.keyCode === 229) return; // an input method is composing text
    if (e.key === "Escape") {
      if (ui.helpOpen) closeHelp(true);
      else if (ui.drawerOpen) {
        if (ui.pendingImport) {
          cancelImport();
          el.importBtn.focus();
        } else closeDrawer();
      } else if (ui.confirm) closeConfirm();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    var t = e.target;
    var typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
    if (typing) return;

    var k = e.key;
    if (k === "m" || k === "M") {
      e.preventDefault();
      toggleSound();
      return;
    }
    if (k === "h" || k === "H") {
      e.preventDefault();
      if (ui.drawerOpen) closeDrawer();
      else openDrawer();
      return;
    }
    if (k === "?") {
      if (ui.drawerOpen) return; // Help lives behind the drawer; keep focus inside it
      e.preventDefault();
      if (ui.helpOpen) closeHelp(true);
      else openHelp();
      return;
    }
    if (k === " " || k === "Enter") {
      if (ui.drawerOpen || ui.helpOpen || ui.confirm) return;
      // Let focused buttons and links do their own thing.
      if (t && t !== document.body && (t.tagName === "BUTTON" || t.tagName === "A" || t.getAttribute("role") === "button")) return;
      if (state.phase === "focusing") return;
      e.preventDefault();
      primaryAction();
    }
  });

  // Simple focus trap inside the drawer
  el.drawer.addEventListener("keydown", function (e) {
    if (e.key !== "Tab") return;
    var focusables = Array.prototype.filter.call(
      el.drawer.querySelectorAll('button, [href], input:not([type="file"]), [tabindex]:not([tabindex="-1"])'),
      function (n) {
        return !n.disabled && !n.hidden && n.offsetParent !== null;
      }
    );
    if (!focusables.length) return;
    var first = focusables[0];
    var last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });

  // Other tabs
  // A storage event is only a signal: the event's value can be older than what this tab already wrote,
  // so re-read what storage holds now. render() closes confirms whose attempt or phase changed.
  function onStorageSignal() {
    commit(autoReconcileFn);
    refresh();
  }
  unsubscribe = store.subscribe(onStorageSignal);

  document.addEventListener("visibilitychange", function () {
    if (document.hidden) return;
    // Re-read in case storage events were missed while hidden, then catch up.
    commit(reconcileFn);
    refresh();
  });

  if (reducedMotion && reducedMotion.addEventListener) {
    reducedMotion.addEventListener("change", refresh);
  }

  // ---------------------------------------------------------------------------------------------
  // Start
  // ---------------------------------------------------------------------------------------------
  if (TEST) el.testBadge.hidden = false;
  // When hosted on the personal site (…/projects/focus-session/), offer a way back to the projects list.
  if (/^https?:$/.test(window.location.protocol) && /\/projects\/[^/]+\/?(index\.html)?$/.test(window.location.pathname)) {
    el.backLink.hidden = false;
  }

  function downloadButton(label, getRaw) {
    var b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.addEventListener("click", function () {
      var raw = getRaw();
      if (raw != null) downloadText("focus-session-unreadable-" + E.localDateKey(Date.now()) + ".json", raw);
    });
    return b;
  }

  if (loaded.status === "unavailable") {
    banner("unavailable", "This browser isn’t letting the timer save. It works, but sessions are lost when you close the tab.");
  } else if (loaded.status === "unreadable") {
    // The unreadable data could not be copied aside, so it is left untouched and this tab does not save.
    var fresh = document.createElement("button");
    fresh.type = "button";
    fresh.textContent = "Start fresh";
    fresh.addEventListener("click", function () {
      var res = store.discardUnreadable ? store.discardUnreadable() : { ok: false };
      if (res.ok || res.error === "CHANGED")
        window.location.reload(); // CHANGED: another tab saved newer data
      else toast("Couldn\u2019t clear it \u2014 browser storage may be full.");
    });
    banner(
      "unreadable",
      "Your saved data couldn’t be read, and there was no room to set it aside. It’s left untouched and this tab won’t save over it. Download it to keep a copy, then start fresh.",
      [
        downloadButton("Download it", function () {
          return store.unreadableRaw ? store.unreadableRaw() : null;
        }),
        fresh,
      ]
    );
  } else if (loaded.status === "recovered") {
    var raw = loaded.corruptKey ? store.readRaw(loaded.corruptKey) : null;
    var dl = null;
    if (raw != null) {
      dl = document.createElement("button");
      dl.type = "button";
      dl.textContent = "Download it";
      dl.addEventListener("click", function () {
        downloadText("focus-session-unreadable-" + E.localDateKey(Date.now()) + ".json", raw);
      });
    }
    banner("recovered", "Your saved data couldn’t be read, so the timer started fresh. The old data is kept.", dl);
  }

  // Catch up on anything that finished while the page was closed: no sound for old outcomes.
  commit(reconcileFn);

  renderNotifyButton();
  refresh();
  window.setInterval(refresh, 250);
})();
