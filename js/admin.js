(function () {
  const ADMIN_SESSION_KEY = "attendflow_admin";
  const KEEP_SIGNED_IN_KEY = "attendflow_keep_signed_in";
  const Calc = window.AttendanceCalc;
  const Store = window.TrackerStore;
  const PdfParser = window.PdfCalendarParser;

  let adminSession = null;
  let globalSettings = null;
  let studentsData = [];
  let currentFilter = "all";
  let searchQuery = "";
  let adminCalYear = 2027;
  let adminCalMonth = 0; // Jan 2027 semester start
  const openRolls = new Set();

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showNotice(msg) {
    const el = document.getElementById("admin-notice");
    el.textContent = msg;
    el.classList.remove("hidden");
    setTimeout(() => el.classList.add("hidden"), 4000);
  }

  function showError(msg) {
    const el = document.getElementById("admin-error");
    el.textContent = msg;
    el.classList.remove("hidden");
  }

  function clearError() {
    document.getElementById("admin-error").classList.add("hidden");
  }

  function isPageReload() {
    try {
      const entries = performance.getEntriesByType && performance.getEntriesByType("navigation");
      if (entries && entries.length > 0) return entries[0].type === "reload";
      return Boolean(performance.navigation && performance.navigation.type === 1);
    } catch {
      return false;
    }
  }

  function getSavedAdmin() {
    try {
      const keepSignedIn = localStorage.getItem(KEEP_SIGNED_IN_KEY) === "1";
      if (!keepSignedIn && isPageReload()) {
        sessionStorage.removeItem(ADMIN_SESSION_KEY);
        localStorage.removeItem(ADMIN_SESSION_KEY);
        return null;
      }
      const raw = keepSignedIn
        ? localStorage.getItem(ADMIN_SESSION_KEY)
        : sessionStorage.getItem(ADMIN_SESSION_KEY) || localStorage.getItem(ADMIN_SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && parsed.username ? parsed : null;
    } catch {
      return null;
    }
  }

  function defaultGlobalSettings() {
    const def = Store.createDefaultState();
    return {
      semester: def.semester,
      weekends: def.weekends,
      calendarMeta: def.calendarMeta,
      extractedHolidays: def.extractedHolidays,
      calendarOverrides: def.calendarOverrides,
      calendarActivities: def.calendarActivities,
    };
  }

  function mergeStudentState(raw) {
    const def = Store.createDefaultState();
    const gs = globalSettings || defaultGlobalSettings();
    const base = raw && typeof raw === "object" ? raw : {};
    return {
      semester: { ...def.semester, ...(gs.semester || {}) },
      weekends: { ...def.weekends, ...(gs.weekends || {}) },
      calendarMeta: gs.calendarMeta || null,
      extractedHolidays: gs.extractedHolidays || {},
      calendarOverrides: gs.calendarOverrides || {},
      dailyAttendance: base.dailyAttendance || {},
      odEntries: Array.isArray(base.odEntries) ? base.odEntries : [],
    };
  }

  function classifyColor(pct) {
    if (pct === null || Number.isNaN(pct)) return "neutral";
    return pct >= 75 ? "green" : "red";
  }

  function renderSummary() {
    const total = studentsData.length;
    const above = studentsData.filter((s) => s.color === "green").length;
    const below = studentsData.filter((s) => s.color === "red").length;
    const noData = studentsData.filter((s) => s.color === "neutral").length;

    document.getElementById("summary-grid").innerHTML = `
      <div class="summary-card">
        <div class="summary-label">Total Students</div>
        <div class="summary-val">${total}</div>
      </div>
      <div class="summary-card green">
        <div class="summary-label">At or Above 75%</div>
        <div class="summary-val text-neon">${above}</div>
      </div>
      <div class="summary-card red">
        <div class="summary-label">Below 75%</div>
        <div class="summary-val text-red">${below}</div>
      </div>
      <div class="summary-card">
        <div class="summary-label">No Data Yet</div>
        <div class="summary-val text-muted">${noData}</div>
      </div>`;
  }

  function renderPills() {
    const listEl = document.getElementById("pills-list");
    const emptyEl = document.getElementById("pills-empty");
    listEl.innerHTML = "";

    const filtered = studentsData.filter((s) => {
      if (currentFilter !== "all" && s.color !== currentFilter) return false;
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        return (
          s.rollNo.toLowerCase().includes(q) ||
          s.name.toLowerCase().includes(q) ||
          s.batchNo.toLowerCase().includes(q)
        );
      }
      return true;
    });

    if (filtered.length === 0) {
      emptyEl.classList.remove("hidden");
      return;
    }
    emptyEl.classList.add("hidden");

    filtered.forEach((s) => {
      const isOpen = openRolls.has(s.rollNo);
      const pill = document.createElement("article");
      pill.className = `student-pill is-${s.color}${isOpen ? " open" : ""}`;

      const pctDisplay = Calc.formatPct(s.calc.pctWithOd);
      const c = s.calc;
      const gWith = c.goalWithOd;

      const goalText =
        c.conductedPeriods === 0
          ? "No conducted periods logged yet."
          : !gWith.achievable
            ? `75% Goal: Not achievable (${gWith.requiredPeriods} periods needed, ${c.remainingPeriods} left).`
            : gWith.requiredPeriods === 0
              ? `75% Goal: On track — can miss up to ${gWith.maxMissableDays} full days (${gWith.maxMissablePeriods} periods).`
              : `75% Goal: Must attend at least ${gWith.minFullDays} full days (${gWith.requiredPeriods} periods) out of ${c.remainingWorkingDays} remaining days.`;

      pill.innerHTML = `
        <button type="button" class="pill-header" aria-expanded="${isOpen}">
          <div class="pill-left">
            <span class="pill-roll">${esc(s.rollNo)}</span>
            <span class="pill-name">${esc(s.name)}</span>
          </div>
          <div class="pill-right">
            <span class="pill-pct ${s.color}">${esc(pctDisplay)}</span>
            <span class="pill-chevron">&#9662;</span>
          </div>
        </button>
        <div class="pill-body">
          <div class="detail-grid">
            <div class="detail-box">
              <div class="detail-label">With OD</div>
              <div class="detail-val ${s.color === "red" ? "text-red" : s.color === "green" ? "text-neon" : ""}">${esc(Calc.formatPct(c.pctWithOd))}</div>
            </div>
            <div class="detail-box">
              <div class="detail-label">Without OD</div>
              <div class="detail-val">${esc(Calc.formatPct(c.pctWithoutOd))}</div>
            </div>
            <div class="detail-box">
              <div class="detail-label">Batch No</div>
              <div class="detail-val">${esc(s.batchNo)}</div>
            </div>
            <div class="detail-box">
              <div class="detail-label">Conducted Periods</div>
              <div class="detail-val">${c.conductedPeriods}</div>
            </div>
            <div class="detail-box">
              <div class="detail-label">Present / Approved OD / Absent</div>
              <div class="detail-val">${c.regularPresentPeriods} / ${c.approvedOdPeriods} / ${c.absentPeriods}</div>
            </div>
            <div class="detail-box">
              <div class="detail-label">Remaining Days / Periods</div>
              <div class="detail-val">${c.remainingWorkingDays}d (${c.remainingPeriods}p)</div>
            </div>
            <div class="detail-box">
              <div class="detail-label">Predicted Final (With OD)</div>
              <div class="detail-val">${esc(Calc.formatPct(c.predictedWithOd))}</div>
            </div>
            <div class="detail-box">
              <div class="detail-label">Predicted Final (No OD)</div>
              <div class="detail-val">${esc(Calc.formatPct(c.predictedWithoutOd))}</div>
            </div>
          </div>
          <div class="goal-strip">${esc(goalText)}</div>
        </div>`;

      const headerBtn = pill.querySelector(".pill-header");
      headerBtn.addEventListener("click", () => {
        if (openRolls.has(s.rollNo)) {
          openRolls.delete(s.rollNo);
          pill.classList.remove("open");
          headerBtn.setAttribute("aria-expanded", "false");
        } else {
          openRolls.add(s.rollNo);
          pill.classList.add("open");
          headerBtn.setAttribute("aria-expanded", "true");
        }
      });

      listEl.appendChild(pill);
    });
  }

  function renderSettings() {
    const gs = globalSettings || defaultGlobalSettings();
    document.getElementById("admin-sem-start").value = gs.semester.startDate || "";
    document.getElementById("admin-sem-end").value = gs.semester.endDate || "";
    document.getElementById("admin-sundays-off").checked = gs.weekends.sundaysOff !== false;
    document.getElementById("admin-saturdays-off").value = gs.weekends.saturdaysOff || "all";

    document.getElementById("admin-cal-status").textContent = gs.calendarMeta
      ? `Loaded: ${gs.calendarMeta.fileName} (${Object.keys(gs.extractedHolidays || {}).length} holidays).`
      : "Upload the official academic calendar PDF to apply semester dates and holidays for all students.";

    const listEl = document.getElementById("admin-overrides-list");
    const overrides = Object.entries(gs.calendarOverrides || {});
    const extracted = Object.entries(gs.extractedHolidays || {});

    if (overrides.length === 0 && extracted.length === 0) {
      listEl.innerHTML = `<div style="color:var(--text-muted); font-size:0.84rem">No overrides or extracted holidays yet.</div>`;
      return;
    }

    const parts = [];
    overrides.sort().forEach(([d, val]) => {
      const type = typeof val === "string" ? val : val.type;
      const label = typeof val === "string" ? type : val.label || type;
      parts.push(`
        <div class="override-row">
          <span><strong>${esc(d)}</strong> — ${esc(label)} (Manual ${esc(type)})</span>
          <button type="button" class="btn" data-rm-override="${esc(d)}">Remove</button>
        </div>`);
    });
    extracted.sort().forEach(([d, label]) => {
      parts.push(`
        <div class="override-row">
          <span><strong>${esc(d)}</strong> — ${esc(label)} (Calendar)</span>
          <button type="button" class="btn" data-rm-extracted="${esc(d)}">Remove</button>
        </div>`);
    });

    listEl.innerHTML = parts.join("");
    listEl.querySelectorAll("[data-rm-override]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        delete globalSettings.calendarOverrides[btn.dataset.rmOverride];
        await saveAndRecalculate("Override removed.");
      });
    });
    listEl.querySelectorAll("[data-rm-extracted]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        delete globalSettings.extractedHolidays[btn.dataset.rmExtracted];
        await saveAndRecalculate("Holiday removed.");
      });
    });

    renderAdminCalendar();
  }

  function renderAdminCalendar() {
    const weekdaysEl = document.getElementById("admin-cal-weekdays");
    const gridEl = document.getElementById("admin-cal-grid");
    if (!weekdaysEl || !gridEl) return;

    weekdaysEl.innerHTML = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
      .map((w) => `<div class="admin-cal-weekday">${w}</div>`)
      .join("");

    const gs = globalSettings || defaultGlobalSettings();
    const monthDate = new Date(adminCalYear, adminCalMonth, 1);
    document.getElementById("admin-cal-month").textContent =
      monthDate.toLocaleDateString(undefined, { month: "long", year: "numeric" });

    const sampleCalc = Calc.calculateAll(mergeStudentState({}));
    document.getElementById("admin-cal-stats").textContent =
      `Total Working Days: ${sampleCalc.totalWorkingDays} (${sampleCalc.totalWorkingDays * 7} periods)`;

    const firstDay = monthDate.getDay();
    const daysInMonth = new Date(adminCalYear, adminCalMonth + 1, 0).getDate();
    gridEl.innerHTML = "";

    for (let i = 0; i < firstDay; i++) {
      const empty = document.createElement("div");
      empty.className = "admin-cal-cell empty";
      gridEl.appendChild(empty);
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${adminCalYear}-${String(adminCalMonth + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const inRange =
        dateStr >= gs.semester.startDate && dateStr <= gs.semester.endDate;
      const dayType = Calc.getDayType(dateStr, gs);

      const cell = document.createElement("button");
      cell.type = "button";
      const cls = ["admin-cal-cell"];
      if (!inRange) cls.push("out-range");
      if (dayType.isWorking) cls.push("is-working");
      else if (dayType.source === "weekend") cls.push("is-weekend");
      else cls.push("is-holiday");
      cell.className = cls.join(" ");

      const num = document.createElement("span");
      num.className = "admin-cal-num";
      num.textContent = String(d);

      const activity = (gs.calendarActivities || {})[dateStr];
      const tag = document.createElement("span");
      tag.className = "admin-cal-tag";
      tag.title = activity ? `${dayType.reason} — ${activity.label}` : dayType.reason;
      tag.textContent = dayType.isWorking
        ? (activity ? activity.label : (dayType.source === "override" ? dayType.reason : "Working"))
        : dayType.reason;

      cell.append(num, tag);
      cell.addEventListener("click", async () => {
        if (dayType.isWorking) {
          globalSettings.calendarOverrides[dateStr] = {
            type: "holiday",
            label: "Admin Holiday",
          };
          await saveAndRecalculate(`${dateStr} marked as Holiday.`);
        } else {
          globalSettings.calendarOverrides[dateStr] = {
            type: "working",
            label: "Compensatory Working",
          };
          await saveAndRecalculate(`${dateStr} changed to Working Day.`);
        }
      });

      gridEl.appendChild(cell);
    }
  }

  async function saveAndRecalculate(message) {
    clearError();
    const ok = await Store.saveGlobalSettings(adminSession.username, globalSettings);
    if (!ok) {
      showError("Failed to save global settings to Supabase.");
      return;
    }
    studentsData = studentsData.map((s) => {
      const mergedState = mergeStudentState(s.rawState);
      const calc = Calc.calculateAll(mergedState);
      return {
        ...s,
        state: mergedState,
        calc,
        color: classifyColor(calc.pctWithOd),
      };
    });
    renderSummary();
    renderPills();
    renderSettings();
    showNotice(message);
  }

  async function loadAllStudents() {
    clearError();

    try {
      const loadedGlobal = await Store.loadGlobalSettings();
      globalSettings = loadedGlobal
        ? { ...defaultGlobalSettings(), ...loadedGlobal }
        : defaultGlobalSettings();

      const { data, error } = await window.supabaseClient.rpc(
        "get_all_students_attendance",
        { p_admin_username: adminSession.username }
      );

      if (error) {
        showError(error.message);
        return;
      }

      studentsData = (data || []).map((row) => {
        const mergedState = mergeStudentState(row.state);
        const calc = Calc.calculateAll(mergedState);
        return {
          rollNo: row.roll_no,
          batchNo: row.batch_no,
          name: row.name,
          rawState: row.state,
          state: mergedState,
          calc,
          color: classifyColor(calc.pctWithOd),
        };
      });

      renderSummary();
      renderPills();
      renderSettings();
    } catch {
      showError("Failed to load student roster from Supabase.");
    }
  }

  function init() {
    adminSession = getSavedAdmin();
    if (!adminSession) {
      window.location.replace("index.html");
      return;
    }

    document.getElementById("admin-subtitle").textContent =
      `Signed in as ${adminSession.name} (${adminSession.username})`;

    document.querySelectorAll("[data-admin-tab]").forEach((tab) => {
      tab.addEventListener("click", () => {
        const target = tab.dataset.adminTab;
        document.querySelectorAll("[data-admin-tab]").forEach((t) => {
          t.classList.toggle("active", t.dataset.adminTab === target);
        });
        document.getElementById("admin-panel-roster").classList.toggle("hidden", target !== "roster");
        document.getElementById("admin-panel-settings").classList.toggle("hidden", target !== "settings");
      });
    });

    document.getElementById("admin-signout-btn").addEventListener("click", () => {
      localStorage.removeItem(ADMIN_SESSION_KEY);
      sessionStorage.removeItem(ADMIN_SESSION_KEY);
      localStorage.removeItem(KEEP_SIGNED_IN_KEY);
      window.location.replace("index.html");
    });

    document.getElementById("refresh-btn").addEventListener("click", loadAllStudents);

    document.getElementById("admin-cal-prev").addEventListener("click", () => {
      adminCalMonth--;
      if (adminCalMonth < 0) { adminCalMonth = 11; adminCalYear--; }
      renderAdminCalendar();
    });
    document.getElementById("admin-cal-next").addEventListener("click", () => {
      adminCalMonth++;
      if (adminCalMonth > 11) { adminCalMonth = 0; adminCalYear++; }
      renderAdminCalendar();
    });

    document.getElementById("student-search").addEventListener("input", (e) => {
      searchQuery = e.target.value.trim();
      renderPills();
    });

    document.querySelectorAll(".filter-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        currentFilter = chip.dataset.filter;
        document.querySelectorAll(".filter-chip").forEach((c) => {
          c.classList.toggle("active", c.dataset.filter === currentFilter);
        });
        renderPills();
      });
    });

    // Admin Settings Form
    document.getElementById("admin-settings-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const s = document.getElementById("admin-sem-start").value;
      const en = document.getElementById("admin-sem-end").value;
      if (s > en) {
        showError("Semester start date must be before end date.");
        return;
      }
      globalSettings.semester = { startDate: s, endDate: en };
      globalSettings.weekends = {
        sundaysOff: document.getElementById("admin-sundays-off").checked,
        saturdaysOff: document.getElementById("admin-saturdays-off").value,
      };
      await saveAndRecalculate("Global semester & weekend settings saved for all students.");
    });

    // Admin Override Form
    document.getElementById("admin-override-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const d = document.getElementById("admin-ov-date").value;
      const type = document.getElementById("admin-ov-type").value;
      const label = document.getElementById("admin-ov-label").value.trim();
      globalSettings.calendarOverrides[d] = {
        type,
        label: label || (type === "holiday" ? "Holiday" : "Working Day"),
      };
      document.getElementById("admin-override-form").reset();
      await saveAndRecalculate(`Override applied for ${d}.`);
    });

    // Admin PDF Upload
    const pdfInput = document.getElementById("admin-pdf-input");
    document.getElementById("admin-pdf-btn").addEventListener("click", () => pdfInput.click());
    pdfInput.addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      clearError();
      try {
        const res = await PdfParser.parseCalendarFile(file);
        if (res.startDate && res.endDate) {
          globalSettings.semester = { startDate: res.startDate, endDate: res.endDate };
        }
        globalSettings.extractedHolidays = {
          ...(globalSettings.extractedHolidays || {}),
          ...res.holidays,
        };
        globalSettings.calendarMeta = {
          fileName: res.fileName,
          uploadedAt: new Date().toISOString(),
          totalDatesFound: res.totalDatesFound,
        };
        await saveAndRecalculate(
          `Calendar "${res.fileName}" applied globally (${Object.keys(res.holidays).length} holidays).`
        );
      } catch (err) {
        showError(err.message || "Could not parse calendar file.");
      } finally {
        pdfInput.value = "";
      }
    });

    loadAllStudents();
  }

  init();
})();
