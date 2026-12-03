(function (root) {
  "use strict";

  const DEFAULT_CONFIG = Object.freeze({
    prepareMs: 900000,
    focusMs: 2700000,
    graceMs: 60000,
    urgentMs: 180000,
    intentionMaxLength: 140,
    recentLimit: 20,
    daysWindow: 14,
  });

  const phases = new Set(["idle", "preparing", "focusing"]);
  const outcomes = new Set(["completed", "missed", "cancelled", "ended_early"]);

  function makeConfig(overrides) {
    const config = { ...DEFAULT_CONFIG, ...overrides };
    for (const key of Reflect.ownKeys(config)) {
      if (!Number.isInteger(config[key]) || config[key] <= 0) {
        throw new TypeError(`${String(key)} must be a positive finite integer.`);
      }
    }
    if (config.graceMs >= config.prepareMs) {
      throw new RangeError("graceMs must be less than prepareMs.");
    }
    return Object.freeze(config);
  }

  function createState() {
    return {
      version: 1,
      phase: "idle",
      attempt: null,
      streak: { current: 0, best: 0 },
      history: [],
      lastEvent: null,
    };
  }

  function clamp(value, max) {
    return Math.min(Math.max(value, 0), max);
  }

  function finishAttempt(state, outcome, endedAt) {
    const { id, preparedAt, focusStartedAt, focusEndsAt, intention } = state.attempt;
    const prepMs = focusStartedAt === null ? null : focusStartedAt - preparedAt;
    const focusedMs = focusStartedAt === null ? 0 : clamp(endedAt - focusStartedAt, focusEndsAt - focusStartedAt);
    const entry = { id, outcome, preparedAt, focusStartedAt, endedAt, prepMs, focusedMs, intention };
    const { current: streakBefore, best: bestBefore } = state.streak;
    const current = outcome === "completed" ? streakBefore + 1 : 0;
    const best = Math.max(bestBefore, current);

    return {
      ...state,
      phase: "idle",
      attempt: null,
      streak: { current, best },
      history: [...state.history, entry],
      lastEvent: {
        type: outcome,
        attemptId: id,
        at: endedAt,
        streakBefore,
        streakAfter: current,
        bestBefore,
        bestAfter: best,
        focusedMs,
        intention,
        dismissed: false,
      },
    };
  }

  function reconcile(state, now) {
    const { phase, attempt } = state;
    if (phase === "preparing" && now >= attempt.prepareEndsAt) {
      return { state: finishAttempt(state, "missed", attempt.prepareEndsAt), changed: true };
    }
    if (phase === "focusing" && now >= attempt.focusEndsAt) {
      return { state: finishAttempt(state, "completed", attempt.focusEndsAt), changed: true };
    }
    return { state, changed: false };
  }

  function success(state, kind, changed = true) {
    return { ok: true, state, changed, error: null, kind };
  }

  function failure({ state, changed }, error) {
    return { ok: false, state, changed, error, kind: null };
  }

  function dismissedEvent(event) {
    return event === null || event.dismissed ? event : { ...event, dismissed: true };
  }

  function prepare(state, now, config = DEFAULT_CONFIG) {
    const reconciled = reconcile(state, now);
    const current = reconciled.state;
    if (current.phase !== "idle") return failure(reconciled, "WRONG_PHASE");

    const baseId = "a" + now.toString(36);
    const usedIds = new Set(current.history.map((entry) => entry.id));
    let id = baseId;
    for (let suffix = 2; usedIds.has(id); suffix++) {
      id = `${baseId}-${suffix}`;
    }

    const attempt = {
      id,
      preparedAt: now,
      prepareEndsAt: now + config.prepareMs,
      graceEndsAt: now + config.graceMs,
      focusStartedAt: null,
      focusEndsAt: null,
      intention: "",
    };
    return success(
      {
        ...current,
        phase: "preparing",
        attempt,
        lastEvent: dismissedEvent(current.lastEvent),
      },
      "prepared"
    );
  }

  function startFocus(state, now, intention, config = DEFAULT_CONFIG) {
    const reconciled = reconcile(state, now);
    const current = reconciled.state;
    if (current.phase !== "preparing") {
      const error = reconciled.changed && state.phase === "preparing" ? "PREPARE_EXPIRED" : "WRONG_PHASE";
      return failure(reconciled, error);
    }

    const attempt = {
      ...current.attempt,
      focusStartedAt: now,
      focusEndsAt: now + config.focusMs,
      intention: typeof intention === "string" ? normalizeIntention(intention, config) : current.attempt.intention,
    };
    return success({ ...current, phase: "focusing", attempt }, "focus_started");
  }

  function cancelPrepare(state, now) {
    const reconciled = reconcile(state, now);
    const current = reconciled.state;
    if (current.phase !== "preparing") {
      const error = reconciled.changed && state.phase === "preparing" ? "PREPARE_EXPIRED" : "WRONG_PHASE";
      return failure(reconciled, error);
    }

    if (now < current.attempt.graceEndsAt) {
      return success({ ...current, phase: "idle", attempt: null }, "undone");
    }
    return success(finishAttempt(current, "cancelled", now), "cancelled");
  }

  function endFocusEarly(state, now) {
    const reconciled = reconcile(state, now);
    if (reconciled.state.phase !== "focusing") {
      const error = reconciled.changed && state.phase === "focusing" ? "ALREADY_COMPLETED" : "WRONG_PHASE";
      return failure(reconciled, error);
    }
    return success(finishAttempt(reconciled.state, "ended_early", now), "ended_early");
  }

  function setIntention(state, now, text, config = DEFAULT_CONFIG) {
    const reconciled = reconcile(state, now);
    const current = reconciled.state;
    if (current.phase === "idle") return failure(reconciled, "WRONG_PHASE");

    const intention = normalizeIntention(text, config);
    if (intention === current.attempt.intention) return success(current, "intention_set", false);
    return success({ ...current, attempt: { ...current.attempt, intention } }, "intention_set");
  }

  function dismissEvent(state) {
    const lastEvent = dismissedEvent(state.lastEvent);
    if (lastEvent === state.lastEvent) return success(state, "dismissed", false);
    return success({ ...state, lastEvent }, "dismissed");
  }

  function normalizeIntention(text, config = DEFAULT_CONFIG) {
    const normalized = String(text ?? "")
      .replace(/\s+/g, " ")
      .trim();
    return Array.from(normalized).slice(0, config.intentionMaxLength).join("");
  }

  function localDateKey(ms) {
    const date = new Date(ms);
    const year = String(date.getFullYear()).padStart(4, "0");
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  function view(state, timestamp, config = DEFAULT_CONFIG) {
    const { state: current, changed: needsSave } = reconcile(state, timestamp);
    const { phase, attempt, streak, history, lastEvent } = current;
    const isPreparing = phase === "preparing";
    let deadlineAt = null;
    let totalMs = null;
    let remainingMs = null;
    let progress = null;

    if (attempt !== null) {
      deadlineAt = isPreparing ? attempt.prepareEndsAt : attempt.focusEndsAt;
      const startedAt = isPreparing ? attempt.preparedAt : attempt.focusStartedAt;
      totalMs = deadlineAt - startedAt;
      remainingMs = clamp(deadlineAt - timestamp, totalMs);
      progress = 1 - remainingMs / totalMs;
    }

    const inGrace = isPreparing && timestamp < attempt.graceEndsAt;
    const graceRemainingMs = inGrace ? clamp(attempt.graceEndsAt - timestamp, attempt.graceEndsAt - attempt.preparedAt) : 0;
    const countsByDay = new Map();
    const prepTimes = [];
    let focusedMs = 0;
    for (const entry of history) {
      if (entry.outcome !== "completed") continue;
      const date = localDateKey(entry.endedAt);
      countsByDay.set(date, (countsByDay.get(date) ?? 0) + 1);
      prepTimes.push(entry.prepMs);
      focusedMs += entry.focusedMs;
    }

    prepTimes.sort((a, b) => a - b);
    const completed = prepTimes.length;
    let medianPrepMs = null;
    if (completed > 0) {
      const middle = Math.floor(completed / 2);
      medianPrepMs = completed % 2 === 0 ? (prepTimes[middle - 1] + prepTimes[middle]) / 2 : prepTimes[middle];
    }

    const today = new Date(timestamp);
    const days = Array.from({ length: config.daysWindow }, (_, index) => {
      const offset = config.daysWindow - 1 - index;
      const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset);
      const date = localDateKey(day.getTime());
      return { date, count: countsByDay.get(date) ?? 0, weekday: day.getDay() };
    });

    return {
      state: current,
      needsSave,
      phase,
      remainingMs,
      totalMs,
      progress,
      deadlineAt,
      inGrace,
      graceRemainingMs,
      urgent: isPreparing && remainingMs <= config.urgentMs,
      intention: attempt?.intention ?? "",
      streak,
      todayCount: countsByDay.get(localDateKey(timestamp)) ?? 0,
      totals: { completed, focusedMs, medianPrepMs },
      days,
      recent: history.slice(-config.recentLimit).reverse(),
      lastEvent: lastEvent?.dismissed ? null : lastEvent,
      hasHistory: history.length > 0,
      historyCount: history.length,
    };
  }

  function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function isNonNegativeInteger(value) {
    return Number.isInteger(value) && value >= 0;
  }

  function isText(value) {
    if (typeof value !== "string" || value.length > 4000) return false;
    return value.length <= 2000 || Array.from(value).length <= 2000;
  }

  function readAttempt(value, phase) {
    if (!isRecord(value)) return null;
    const { id, preparedAt, prepareEndsAt, graceEndsAt, focusStartedAt, focusEndsAt, intention } = value;
    if (
      !isText(id) ||
      !isText(intention) ||
      !isNonNegativeInteger(preparedAt) ||
      !isNonNegativeInteger(prepareEndsAt) ||
      !isNonNegativeInteger(graceEndsAt) ||
      graceEndsAt <= preparedAt ||
      graceEndsAt >= prepareEndsAt
    ) {
      return null;
    }
    if (phase === "preparing") {
      if (focusStartedAt !== null || focusEndsAt !== null) return null;
    } else if (
      !isNonNegativeInteger(focusStartedAt) ||
      !isNonNegativeInteger(focusEndsAt) ||
      focusStartedAt >= prepareEndsAt ||
      focusEndsAt <= focusStartedAt
    ) {
      return null;
    }
    return { id, preparedAt, prepareEndsAt, graceEndsAt, focusStartedAt, focusEndsAt, intention };
  }

  function readHistoryEntry(value) {
    if (!isRecord(value)) return null;
    const { id, outcome, preparedAt, focusStartedAt, endedAt, prepMs, focusedMs, intention } = value;
    if (
      !isText(id) ||
      !isText(intention) ||
      !outcomes.has(outcome) ||
      !isNonNegativeInteger(preparedAt) ||
      !isNonNegativeInteger(endedAt) ||
      !isNonNegativeInteger(focusedMs)
    ) {
      return null;
    }

    if (outcome === "completed" || outcome === "ended_early") {
      if (!isNonNegativeInteger(focusStartedAt) || prepMs !== focusStartedAt - preparedAt) return null;
      const elapsed = endedAt - focusStartedAt;
      if (outcome === "completed" && elapsed <= 0) return null;
      if (focusedMs !== Math.max(0, elapsed)) return null;
    } else if (focusStartedAt !== null || prepMs !== null || focusedMs !== 0 || endedAt <= preparedAt) {
      return null;
    }
    return { id, outcome, preparedAt, focusStartedAt, endedAt, prepMs, focusedMs, intention };
  }

  function readLastEvent(value) {
    if (!isRecord(value)) return null;
    const { type, attemptId, at, streakBefore, streakAfter, bestBefore, bestAfter, focusedMs, intention, dismissed } = value;
    if (
      !outcomes.has(type) ||
      !isText(attemptId) ||
      !isText(intention) ||
      !isNonNegativeInteger(at) ||
      !isNonNegativeInteger(focusedMs) ||
      !isNonNegativeInteger(streakBefore) ||
      !isNonNegativeInteger(streakAfter) ||
      !isNonNegativeInteger(bestBefore) ||
      !isNonNegativeInteger(bestAfter) ||
      bestBefore < streakBefore ||
      bestAfter < streakAfter ||
      typeof dismissed !== "boolean"
    ) {
      return null;
    }
    return {
      type,
      attemptId,
      at,
      streakBefore,
      streakAfter,
      bestBefore,
      bestAfter,
      focusedMs,
      intention,
      dismissed,
    };
  }

  function invalid(error) {
    return { ok: false, error };
  }

  function validate(value) {
    try {
      if (!isRecord(value)) return invalid("State must be an object.");
      const { version, phase } = value;
      if (version !== 1) return invalid("Unsupported state version.");
      if (!phases.has(phase)) return invalid("Invalid phase.");

      const rawAttempt = value.attempt;
      const attempt = phase === "idle" ? null : readAttempt(rawAttempt, phase);
      if (phase === "idle" ? rawAttempt !== null : attempt === null) return invalid("Invalid attempt.");

      const rawStreak = value.streak;
      if (!isRecord(rawStreak)) return invalid("Invalid streak.");
      const { current, best } = rawStreak;
      if (!isNonNegativeInteger(current) || !isNonNegativeInteger(best) || best < current) {
        return invalid("Invalid streak.");
      }

      const rawHistory = value.history;
      if (!Array.isArray(rawHistory)) return invalid("History must be an array.");
      const history = [];
      for (const rawEntry of rawHistory) {
        const entry = readHistoryEntry(rawEntry);
        if (entry === null) return invalid("Invalid history entry.");
        history.push(entry);
      }

      const rawLastEvent = value.lastEvent;
      const lastEvent = rawLastEvent === null ? null : readLastEvent(rawLastEvent);
      if (rawLastEvent !== null && lastEvent === null) return invalid("Invalid last event.");

      return { ok: true, state: { version, phase, attempt, streak: { current, best }, history, lastEvent } };
    } catch {
      return invalid("State could not be read.");
    }
  }

  function toBackup(state, now) {
    return { app: "focus-session", kind: "backup", version: 1, exportedAt: now, state };
  }

  function fromBackup(value) {
    try {
      if (
        !isRecord(value) ||
        value.app !== "focus-session" ||
        value.kind !== "backup" ||
        value.version !== 1 ||
        !isNonNegativeInteger(value.exportedAt)
      ) {
        return invalid("Invalid focus-session backup.");
      }
      const result = validate(value.state);
      if (!result.ok) return result;

      const { history, attempt, streak, lastEvent } = result.state;
      const ids = new Set();
      let current = 0;
      let best = 0;
      for (const entry of history) {
        if (ids.has(entry.id)) return invalid("Duplicate history id.");
        ids.add(entry.id);
        current = entry.outcome === "completed" ? current + 1 : 0;
        best = Math.max(best, current);
      }
      if (attempt !== null && ids.has(attempt.id)) return invalid("Active attempt is already in history.");
      if (streak.current !== current || streak.best !== best) return invalid("Streak does not match history.");

      if (lastEvent !== null) {
        const last = history[history.length - 1];
        if (
          last === undefined ||
          lastEvent.attemptId !== last.id ||
          lastEvent.type !== last.outcome ||
          lastEvent.at !== last.endedAt ||
          lastEvent.focusedMs !== last.focusedMs ||
          lastEvent.intention !== last.intention ||
          lastEvent.streakAfter !== streak.current ||
          lastEvent.bestAfter !== streak.best
        ) {
          return invalid("Last event does not match history.");
        }
      }
      return result;
    } catch {
      return invalid("Backup could not be read.");
    }
  }

  function summarize(state) {
    return {
      completed: state.history.filter((entry) => entry.outcome === "completed").length,
      attempts: state.history.length,
      streak: state.streak.current,
      best: state.streak.best,
    };
  }

  const engine = {
    DEFAULT_CONFIG,
    makeConfig,
    createState,
    reconcile,
    prepare,
    startFocus,
    cancelPrepare,
    endFocusEarly,
    setIntention,
    dismissEvent,
    normalizeIntention,
    localDateKey,
    view,
    validate,
    toBackup,
    fromBackup,
    summarize,
  };

  if (typeof module === "object" && module !== null && module.exports) {
    module.exports = engine;
  } else {
    root.FocusEngine = engine;
  }
})(globalThis);
