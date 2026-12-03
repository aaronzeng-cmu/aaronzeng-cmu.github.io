(function (root) {
  "use strict";

  const commonJS = typeof module === "object" && module !== null && module.exports;
  const engine = commonJS ? require("./engine.js") : root.FocusEngine;
  const DEFAULT_KEY = "focus-session:v1";
  const DEFAULT_PREFS = Object.freeze({ sound: true, notify: false });

  function parse(raw) {
    if (typeof raw !== "string") return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  function parseState(raw) {
    const result = engine.validate(parse(raw));
    return result.ok ? result.state : null;
  }

  function writeError(error) {
    const quota = (typeof error?.name === "string" && /quota/i.test(error.name)) || error?.code === 22 || error?.code === 1014;
    return { ok: false, error: quota ? "QUOTA" : "UNAVAILABLE" };
  }

  function create({ storage, key = DEFAULT_KEY, win, now = Date.now } = {}) {
    const prefsKey = `${key}:prefs`;
    const snapshots = new Map();
    let mode = storage == null ? "memory" : "storage";
    let unreadable = null;

    function readRaw(itemKey) {
      if (mode === "storage") {
        try {
          return storage.getItem(itemKey);
        } catch {
          mode = "memory";
        }
      }
      return null;
    }

    function readCurrent(itemKey) {
      const raw = readRaw(itemKey);
      if (mode === "memory") return snapshots.get(itemKey) ?? null;
      snapshots.set(itemKey, raw);
      return raw;
    }

    function writeRaw(itemKey, raw) {
      if (mode === "storage") {
        try {
          storage.setItem(itemKey, raw);
        } catch (error) {
          return writeError(error);
        }
      }
      return { ok: true };
    }

    function saveJson(itemKey, value) {
      try {
        const raw = JSON.stringify(value);
        const result = writeRaw(itemKey, raw);
        if (result.ok) snapshots.set(itemKey, raw);
        return result;
      } catch (error) {
        return writeError(error);
      }
    }

    function load() {
      const raw = readCurrent(key);
      const state = parseState(raw);
      if (mode === "memory") {
        return { state: state ?? engine.createState(), status: "unavailable", corruptKey: null };
      }
      if (raw === null) return { state: engine.createState(), status: "fresh", corruptKey: null };
      if (state !== null) return { state, status: "ok", corruptKey: null };

      const quarantineKey = `${key}:corrupt:${now()}`;
      const copied = writeRaw(quarantineKey, raw);
      const fresh = engine.createState();
      if (!copied.ok) {
        mode = "memory";
        unreadable = raw;
        snapshots.delete(key);
        return { state: fresh, status: "unreadable", corruptKey: null };
      }
      save(fresh);
      return { state: fresh, status: "recovered", corruptKey: quarantineKey };
    }

    function unreadableRaw() {
      return unreadable;
    }

    function discardUnreadable() {
      if (unreadable === null) return { ok: true };

      let currentRaw;
      try {
        currentRaw = storage.getItem(key);
      } catch {
        return { ok: false, error: "UNAVAILABLE" };
      }
      if (currentRaw !== unreadable) {
        snapshots.set(key, currentRaw);
        mode = "storage";
        unreadable = null;
        return { ok: false, error: "CHANGED" };
      }

      try {
        const raw = JSON.stringify(engine.createState());
        storage.setItem(key, raw);
        snapshots.set(key, raw);
        mode = "storage";
        unreadable = null;
        return { ok: true };
      } catch (error) {
        return writeError(error);
      }
    }

    function save(state) {
      return saveJson(key, state);
    }

    function transact(fn) {
      const result = fn(load().state);
      if (!result.changed) return { ...result, saved: false, saveError: null };
      const write = save(result.state);
      return { ...result, saved: write.ok, saveError: write.ok ? null : write.error };
    }

    function subscribe(callback) {
      if (win == null) return () => {};

      function onStorage(event) {
        if (event.key !== key) return;
        const state = event.newValue === null ? engine.createState() : parseState(event.newValue);
        if (state !== null) callback(state);
      }

      win.addEventListener("storage", onStorage);
      return () => win.removeEventListener("storage", onStorage);
    }

    function loadPrefs() {
      const prefs = parse(readCurrent(prefsKey));
      if (typeof prefs?.sound !== "boolean" || typeof prefs.notify !== "boolean") {
        return { ...DEFAULT_PREFS };
      }
      return { sound: prefs.sound, notify: prefs.notify };
    }

    function savePrefs(prefs) {
      return saveJson(prefsKey, prefs);
    }

    return {
      load,
      save,
      transact,
      subscribe,
      readRaw,
      unreadableRaw,
      discardUnreadable,
      loadPrefs,
      savePrefs,
      get mode() {
        return mode;
      },
    };
  }

  const store = { DEFAULT_KEY, create };
  if (commonJS) {
    module.exports = store;
  } else {
    root.FocusStore = store;
  }
})(globalThis);
