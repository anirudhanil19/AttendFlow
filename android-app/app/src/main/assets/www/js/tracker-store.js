(function (global) {
  function defaultSemesterDates() {
    return {
      startDate: "2026-12-01",
      endDate: "2027-04-06",
    };
  }

  function createDefaultState() {
    return {
      semester: defaultSemesterDates(),
      weekends: {
        sundaysOff: true,
        saturdaysOff: "all", // 'none' | 'all' | '2nd_4th'
      },
      calendarMeta: null,
      extractedHolidays: {},
      calendarOverrides: {
        "2026-12-25": { type: "holiday", label: "Christmas Holiday" },
      },
      dailyAttendance: {},
      odEntries: [],
    };
  }

  function mergeWithDefaults(raw) {
    const def = createDefaultState();
    if (!raw || typeof raw !== "object") return def;
    return {
      semester: { ...def.semester, ...(raw.semester || {}) },
      weekends: { ...def.weekends, ...(raw.weekends || {}) },
      calendarMeta: raw.calendarMeta || null,
      extractedHolidays: raw.extractedHolidays || {},
      calendarOverrides: raw.calendarOverrides || {},
      dailyAttendance: raw.dailyAttendance || {},
      odEntries: Array.isArray(raw.odEntries) ? raw.odEntries : [],
    };
  }

  function localKey(rollNo) {
    return `attendflow_tracker_${String(rollNo).trim().toLowerCase()}`;
  }

  function dirtyKey(rollNo) {
    return `attendflow_dirty_${String(rollNo).trim().toLowerCase()}`;
  }

  async function loadGlobalSettings() {
    if (
      navigator.onLine !== false &&
      global.isSupabaseConfigured &&
      global.isSupabaseConfigured() &&
      global.supabaseClient
    ) {
      try {
        const { data, error } = await global.supabaseClient.rpc("get_global_academic_settings");
        if (!error && data && typeof data === "object") {
          return data;
        }
      } catch {
        // fallback
      }
    }
    return null;
  }

  async function saveGlobalSettings(adminUsername, settings) {
    if (
      navigator.onLine !== false &&
      global.isSupabaseConfigured &&
      global.isSupabaseConfigured() &&
      global.supabaseClient
    ) {
      const { error } = await global.supabaseClient.rpc("save_global_academic_settings", {
        p_admin_username: adminUsername,
        p_settings: settings,
      });
      return !error;
    }
    return false;
  }

  function isDirty(rollNo) {
    try {
      return localStorage.getItem(dirtyKey(rollNo)) === "1";
    } catch {
      return false;
    }
  }

  function setDirty(rollNo, dirty) {
    try {
      if (dirty) localStorage.setItem(dirtyKey(rollNo), "1");
      else localStorage.removeItem(dirtyKey(rollNo));
    } catch {
      // ignore
    }
  }

  async function syncPending(rollNo) {
    if (!isDirty(rollNo)) return true;
    let localState = null;
    try {
      const raw = localStorage.getItem(localKey(rollNo));
      if (raw) localState = JSON.parse(raw);
    } catch {
      return false;
    }
    if (!localState) return false;

    if (
      navigator.onLine !== false &&
      global.isSupabaseConfigured &&
      global.isSupabaseConfigured() &&
      global.supabaseClient
    ) {
      try {
        const { error } = await global.supabaseClient.rpc("save_tracker_state", {
          p_roll_no: rollNo,
          p_state: localState,
        });
        if (!error) {
          setDirty(rollNo, false);
          return true;
        }
      } catch {
        // still offline
      }
    }
    return false;
  }

  async function loadState(rollNo) {
    let localState = null;
    try {
      const raw = localStorage.getItem(localKey(rollNo));
      if (raw) localState = JSON.parse(raw);
    } catch {
      localState = null;
    }

    // If offline edits are pending, push them to cloud first before pulling
    if (isDirty(rollNo)) {
      const pushed = await syncPending(rollNo);
      if (!pushed) {
        return { state: mergeWithDefaults(localState), synced: false };
      }
    }

    const globalSettings = await loadGlobalSettings();
    let baseState = mergeWithDefaults(localState);
    let synced = false;

    if (
      navigator.onLine !== false &&
      global.isSupabaseConfigured &&
      global.isSupabaseConfigured() &&
      global.supabaseClient
    ) {
      try {
        const { data, error } = await global.supabaseClient.rpc("get_tracker_state", {
          p_roll_no: rollNo,
        });
        if (!error && data && typeof data === "object" && Object.keys(data).length > 0) {
          baseState = mergeWithDefaults(data);
          synced = true;
        }
      } catch {
        // fallback to local
      }
    }

    if (globalSettings) {
      baseState.semester = { ...baseState.semester, ...(globalSettings.semester || {}) };
      baseState.weekends = { ...baseState.weekends, ...(globalSettings.weekends || {}) };
      baseState.calendarMeta = globalSettings.calendarMeta || baseState.calendarMeta;
      baseState.extractedHolidays = globalSettings.extractedHolidays || {};
      baseState.calendarOverrides = globalSettings.calendarOverrides || {};
    }

    try {
      localStorage.setItem(localKey(rollNo), JSON.stringify(baseState));
    } catch {
      // ignore storage quota
    }

    return { state: baseState, synced };
  }

  async function saveState(rollNo, state) {
    try {
      localStorage.setItem(localKey(rollNo), JSON.stringify(state));
    } catch {
      // ignore
    }

    if (
      navigator.onLine !== false &&
      global.isSupabaseConfigured &&
      global.isSupabaseConfigured() &&
      global.supabaseClient
    ) {
      try {
        const { error } = await global.supabaseClient.rpc("save_tracker_state", {
          p_roll_no: rollNo,
          p_state: state,
        });
        if (!error) {
          setDirty(rollNo, false);
          return true;
        }
      } catch {
        // network error -> mark dirty for auto-sync
      }
    }

    setDirty(rollNo, true);
    return false;
  }

  function exportCsv(student, state, calc) {
    const rows = [
      ["Roll Number", student.rollNo],
      ["Name", student.name],
      ["Attendance WITH OD", global.AttendanceCalc.formatPct(calc.pctWithOd)],
      ["Attendance WITHOUT OD", global.AttendanceCalc.formatPct(calc.pctWithoutOd)],
      ["Total Conducted Periods", calc.conductedPeriods],
      ["Regular Present Periods", calc.regularPresentPeriods],
      ["Approved OD Periods", calc.approvedOdPeriods],
      ["Absent Periods", calc.absentPeriods],
      [],
      ["Date", "Day Type", "Status", "Present Periods", "Approved OD", "Absent Periods", "Marked / 7", "Notes"],
    ];

    Object.keys(calc.dayMap)
      .sort()
      .forEach((d) => {
        const b = calc.dayMap[d];
        const note = (state.dailyAttendance[d] && state.dailyAttendance[d].note) || "";
        rows.push([
          d,
          b.isWorking ? "Working" : `Holiday (${b.reason})`,
          b.status,
          b.regPresent,
          b.approvedOd,
          b.absent,
          b.isWorking ? b.marked : 0,
          note,
        ]);
      });

    const csvContent = rows
      .map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","))
      .join("\n");

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `attendance-${student.rollNo}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  global.TrackerStore = {
    createDefaultState,
    loadGlobalSettings,
    saveGlobalSettings,
    loadState,
    saveState,
    syncPending,
    isDirty,
    exportCsv,
  };
})(window);
