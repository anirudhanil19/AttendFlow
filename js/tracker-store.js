(function (global) {
  function defaultSemesterDates() {
    return {
      startDate: "2027-01-04",
      endDate: "2027-04-30",
    };
  }

  function defaultCalendarActivities() {
    return {
      "2027-01-04": { label: "Instruction Begins (FWD 1)", kind: "milestone" },
      "2027-01-06": { label: "Class/Programme Committee Formation", kind: "committee" },
      "2027-01-07": { label: "First Class & Course Committee Meeting", kind: "committee" },
      "2027-02-09": { label: "First Programme Committee Meeting", kind: "committee" },
      "2027-02-11": { label: "First Series Test", kind: "exam" },
      "2027-02-12": { label: "First Series Test", kind: "exam" },
      "2027-02-15": { label: "First Series Test", kind: "exam" },
      "2027-02-16": { label: "First Series Test", kind: "exam" },
      "2027-02-17": { label: "First Series Test", kind: "exam" },
      "2027-02-18": { label: "First Series Test", kind: "exam" },
      "2027-02-19": { label: "Review of First Series Test", kind: "committee" },
      "2027-02-24": { label: "Internal Practical Test - I", kind: "exam" },
      "2027-03-15": { label: "2nd Programme Committee & Exam Fee", kind: "committee" },
      "2027-03-16": { label: "Odd Sem Exam Fee Payment", kind: "fee" },
      "2027-03-17": { label: "Series Test - II", kind: "exam" },
      "2027-03-18": { label: "Series Test - II", kind: "exam" },
      "2027-03-19": { label: "Series Test - II", kind: "exam" },
      "2027-03-22": { label: "Series Test - II & Exam Fee (Fine)", kind: "exam" },
      "2027-03-23": { label: "Series Test - II & Exam Fee (Fine)", kind: "exam" },
      "2027-03-24": { label: "Series Test - II & Exam Fee (Fine)", kind: "exam" },
      "2027-03-25": { label: "Odd Sem Exam Fee (with fine)", kind: "fee" },
      "2027-03-29": { label: "Review of Second Series Test", kind: "committee" },
      "2027-04-09": { label: "Internal Practical Test - II", kind: "exam" },
      "2027-04-20": { label: "Third Programme Committee Meeting", kind: "committee" },
      "2027-04-22": { label: "Series Test - III / Model Exam", kind: "exam" },
      "2027-04-30": { label: "LWD & Review of Model Exam", kind: "milestone" },
    };
  }

  function createDefaultState() {
    return {
      semester: defaultSemesterDates(),
      weekends: {
        sundaysOff: true,
        saturdaysOff: "all", // 'none' | 'all' | '2nd_4th'
      },
      calendarMeta: { fileName: "NICHE Academic Planner 2026-2027 EVEN (S4, S6)" },
      extractedHolidays: {},
      calendarOverrides: {
        "2027-01-15": { type: "holiday", label: "Pongal Holiday" },
        "2027-01-26": { type: "holiday", label: "Republic Day" },
        "2027-03-10": { type: "holiday", label: "Ramzan" },
        "2027-03-26": { type: "holiday", label: "Good Friday" },
        "2027-04-08": { type: "holiday", label: "Telugu New Year" },
        "2027-04-14": { type: "holiday", label: "Tamil New Year / Ambedkar Jayanti" },
        "2027-04-19": { type: "holiday", label: "Holiday" },
      },
      calendarActivities: defaultCalendarActivities(),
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
      calendarMeta: raw.calendarMeta || def.calendarMeta,
      extractedHolidays: raw.extractedHolidays || {},
      calendarOverrides: raw.calendarOverrides || def.calendarOverrides,
      calendarActivities: raw.calendarActivities || def.calendarActivities,
      dailyAttendance: raw.dailyAttendance || {},
      preferences: raw.preferences && typeof raw.preferences === "object" ? raw.preferences : {},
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
      baseState.calendarActivities = globalSettings.calendarActivities || defaultCalendarActivities();
      baseState.timetables = Array.isArray(globalSettings.timetables) ? globalSettings.timetables : [];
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
