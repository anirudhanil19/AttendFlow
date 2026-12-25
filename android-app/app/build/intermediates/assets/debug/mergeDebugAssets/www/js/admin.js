(function () {
  const ADMIN_SESSION_KEY = "attendflow_admin";
  const KEEP_SIGNED_IN_KEY = "attendflow_keep_signed_in";
  const Calc = window.AttendanceCalc;
  const Store = window.TrackerStore;
  const PdfParser = window.PdfCalendarParser;
  const TT = window.TimetableManager;

  let adminSession = null;
  let globalSettings = null;
  let studentsData = [];
  let currentFilter = "all";
  let searchQuery = "";
  let adminCalYear = 2027;
  let adminCalMonth = 0; // Jan 2027 semester start
  const openRolls = new Set();
  const studentSelectedDates = new Map();
  let draftSchedule = TT ? TT.emptySchedule() : {};
  let draftSourceFile = "";
  let publishedTimetables = [];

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

    const term = globalSettings.semester;
    const format = date => Calc.parseDateStr(date).toLocaleDateString("en-GB", {
      day: "numeric", month: "short", year: "numeric"
    });
    document.getElementById("term-label").textContent = format(term.startDate) + " – " + format(term.endDate);
    const metrics = [
      ["all", "All students", total],
      ["green", "At least 75%", above],
      ["red", "Below 75%", below],
      ["neutral", "No records", noData],
    ];
    const share = count => total ? count * 100 / total : 0;
    document.getElementById("summary-grid").innerHTML = metrics.map(([key, label, count]) => `
      <button type="button" class="metric is-${key}" data-filter="${key}" aria-pressed="${currentFilter === key}">
        <span><i></i>${label}</span>
        <strong>${count}</strong>
        ${key === "all" ? "" : `<small>${Math.round(share(count))}%</small>`}
        <span class="meter" aria-hidden="true">${key === "all"
          ? metrics.slice(1).map(([color, , n]) => `<b class="is-${color}" style="width:${share(n)}%"></b>`).join("")
          : `<b style="width:${share(count)}%"></b>`}</span>
      </button>`).join("");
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

    const order = document.getElementById("sort-order").value;
    if (order === "name") filtered.sort((a, b) => a.name.localeCompare(b.name));
    if (order === "low" || order === "high") {
      filtered.sort((a, b) => {
        const left = a.calc.pctWithOd, right = b.calc.pctWithOd;
        if (left == null || right == null) return Number(left == null) - Number(right == null);
        return order === "low" ? left - right : right - left;
      });
    }
    document.getElementById("result-count").textContent = filtered.length + " of " + studentsData.length;
    if (filtered.length === 0) {
      emptyEl.textContent = studentsData.length ? "No matches. Try another name or attendance filter." : "No students in the roster yet.";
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
        <button type="button" class="roster-columns pill-header" aria-expanded="${isOpen}">
          <span class="identity">
            <span class="avatar" aria-hidden="true">${esc(s.name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase())}</span>
            <span>${esc(s.name)}<small>${esc(s.rollNo)}</small></span>
          </span>
          <span class="roll">${esc(s.rollNo)}</span>
          <span class="period-count">${c.attendedWithOd} / ${c.conductedPeriods}</span>
          <span class="attendance">${esc(pctDisplay)}
            <span class="meter"><b style="width:${c.pctWithOd || 0}%"></b></span>
          </span>
          <span class="status">${s.color === "green" ? "On track" : s.color === "red" ? "Below 75%" : "No records"}</span>
          <svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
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
          <div class="admin-att-editor" data-editor-roll="${esc(s.rollNo)}">
            ${renderStudentEditorHtml(s)}
          </div>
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

      bindStudentEditor(pill.querySelector(".admin-att-editor"), s);
      listEl.appendChild(pill);
    });
  }

  function renderStudentEditorHtml(s) {
    const selectedDate = studentSelectedDates.get(s.rollNo) || Calc.toDateStr(new Date());
    const daily = (s.state && s.state.dailyAttendance) || {};
    const dayEntry = daily[selectedDate] || {};
    const periods = Array.isArray(dayEntry.periods) ? dayEntry.periods : Array(7).fill("not_marked");
    const statusChoices = [
      ["present", "Present"],
      ["absent", "Absent"],
      ["od", "OD"],
      ["not_marked", "Unmarked"],
    ];
    const recentDates = Object.keys(daily).sort().reverse().slice(0, 10);
    const activeTT = publishedTimetables[0] || null;
    const daySubjects = TT ? TT.getDaySubjects(activeTT, selectedDate) : null;

    return `
      <div class="admin-att-head">
        <strong style="font-size:0.86rem;">Edit date &amp; period attendance</strong>
        <input type="date" class="admin-input" style="width:auto;" data-admin-date-input value="${esc(selectedDate)}" />
      </div>
      <div class="admin-att-periods">
        ${Array.from({ length: 7 }, (_, i) => {
          const cur = statusChoices.some(([k]) => k === periods[i]) ? periods[i] : "not_marked";
          const subj = daySubjects && daySubjects[i] ? daySubjects[i] : "";
          return `
            <div class="admin-period-card">
              <div class="admin-period-top">
                <span>P${i + 1}${subj ? ` · ${esc(TT.abbreviate(subj, 8))}` : ""}</span>
                <span style="color:var(--text-muted); font-weight:500;">${cur === "not_marked" ? "Unmarked" : cur.toUpperCase()}</span>
              </div>
              <div class="admin-period-btns">
                ${statusChoices.map(([code, label]) => `
                  <button type="button" class="ap-btn${cur === code ? ` active-${code}` : ""}" data-set-period="${i}" data-set-status="${code}">${label === "Unmarked" ? "Clear" : label === "Present" ? "P" : label === "Absent" ? "A" : "OD"}</button>
                `).join("")}
              </div>
            </div>`;
        }).join("")}
      </div>
      ${recentDates.length ? `
        <div class="admin-dates-list">
          ${recentDates.map((d) => `<button type="button" class="admin-date-chip" data-jump-date="${esc(d)}">${esc(d)}</button>`).join("")}
        </div>` : `<div style="margin-top:8px; font-size:0.74rem; color:var(--text-muted);">No attendance dates recorded yet. Pick a date above to mark periods.</div>`}
    `;
  }

  function bindStudentEditor(container, s) {
    if (!container) return;
    const dateInput = container.querySelector("[data-admin-date-input]");
    if (dateInput) {
      dateInput.addEventListener("change", () => {
        if (!dateInput.value) return;
        studentSelectedDates.set(s.rollNo, dateInput.value);
        container.innerHTML = renderStudentEditorHtml(s);
        bindStudentEditor(container, s);
      });
    }
    container.querySelectorAll("[data-jump-date]").forEach((chip) => {
      chip.addEventListener("click", () => {
        studentSelectedDates.set(s.rollNo, chip.dataset.jumpDate);
        container.innerHTML = renderStudentEditorHtml(s);
        bindStudentEditor(container, s);
      });
    });
    container.querySelectorAll("[data-set-period]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const periodIdx = Number(btn.dataset.setPeriod);
        const newStatus = btn.dataset.setStatus;
        const targetDate = studentSelectedDates.get(s.rollNo) || Calc.toDateStr(new Date());
        clearError();
        if (!adminSession.token) {
          showError("Admin session token missing. Sign out and sign in again after applying supabase/timetable-admin.sql.");
          return;
        }
        btn.disabled = true;
        try {
          const { data: updatedState, error } = await window.supabaseClient.rpc(
            "admin_update_student_period",
            {
              p_admin_username: adminSession.username,
              p_roll_no: s.rollNo,
              p_date: targetDate,
              p_period_index: periodIdx,
              p_status: newStatus,
              p_note: null,
              p_admin_token: adminSession.token,
            }
          );
          if (error) {
            showError(error.message);
            return;
          }
          s.rawState = updatedState || s.rawState;
          s.state = mergeStudentState(s.rawState);
          s.calc = Calc.calculateAll(s.state);
          s.color = classifyColor(s.calc.pctWithOd);
          renderSummary();
          renderPills();
          showNotice(`Updated ${s.name} · ${targetDate} P${periodIdx + 1} → ${newStatus.toUpperCase()}.`);
        } catch {
          showError("Failed to update student period attendance.");
        } finally {
          btn.disabled = false;
        }
      });
    });
  }

  function renderTimetableEditor() {
    const tbody = document.getElementById("tt-editor-body");
    if (!tbody || !TT) return;
    tbody.innerHTML = TT.DAYS.map((d) => {
      const cells = Array.from({ length: TT.PERIOD_COUNT }, (_, i) => {
        const val = (draftSchedule[d.key] && draftSchedule[d.key][i]) || "";
        return `<td><input type="text" class="tt-cell-input" data-tt-day="${d.key}" data-tt-p="${i}" value="${esc(val)}" maxlength="30" placeholder="—" aria-label="${d.label} Period ${i + 1}" /></td>`;
      }).join("");
      return `<tr><td>${d.label}</td>${cells}</tr>`;
    }).join("");
    tbody.querySelectorAll(".tt-cell-input").forEach((inp) => {
      inp.addEventListener("input", () => {
        const day = inp.dataset.ttDay;
        const idx = Number(inp.dataset.ttP);
        if (!draftSchedule[day]) draftSchedule[day] = Array(7).fill("");
        draftSchedule[day][idx] = inp.value;
      });
    });
  }

  function renderPublishedTimetables() {
    const listEl = document.getElementById("tt-published-list");
    if (!listEl) return;
    if (!publishedTimetables.length) {
      listEl.innerHTML = '<p style="color:var(--text-muted); font-size:0.86rem;">No timetables published yet.</p>';
      return;
    }
    listEl.innerHTML = publishedTimetables.map((tt) => `
      <div class="override-row">
        <span>
          <strong>${esc(tt.title || "Class Timetable")}</strong> — Effective ${esc(tt.effectiveDate)}
          ${tt.sourceFile ? `<small style="color:var(--text-muted);"> (${esc(tt.sourceFile)})</small>` : ""}
        </span>
        <div style="display:flex; gap:6px;">
          <button type="button" class="btn" data-tt-load="${esc(tt.id)}">Edit</button>
          <button type="button" class="btn" data-tt-del="${esc(tt.id)}">Delete</button>
        </div>
      </div>`).join("");

    listEl.querySelectorAll("[data-tt-load]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const found = publishedTimetables.find((t) => t.id === btn.dataset.ttLoad);
        if (!found) return;
        draftSchedule = TT.normalizeSchedule(found.schedule);
        draftSourceFile = found.sourceFile || "";
        document.getElementById("tt-title-input").value = found.title || "";
        document.getElementById("tt-effective-date").value = found.effectiveDate || "";
        renderTimetableEditor();
        showNotice(`Loaded "${found.title}" into editor for review/replacement.`);
      });
    });

    listEl.querySelectorAll("[data-tt-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        clearError();
        if (!adminSession.token) {
          showError("Admin session token missing. Sign out and sign in again.");
          return;
        }
        const { error } = await window.supabaseClient.rpc("delete_timetable", {
          p_admin_username: adminSession.username,
          p_id: btn.dataset.ttDel,
          p_admin_token: adminSession.token,
        });
        if (error) {
          showError(error.message);
          return;
        }
        showNotice("Timetable removed.");
        await loadPublishedTimetables();
      });
    });
  }

  async function loadPublishedTimetables() {
    if (!adminSession || !adminSession.token || !window.supabaseClient) {
      renderPublishedTimetables();
      return;
    }
    try {
      const { data, error } = await window.supabaseClient.rpc("list_timetables", {
        p_admin_username: adminSession.username,
        p_admin_token: adminSession.token,
      });
      if (!error && Array.isArray(data)) {
        publishedTimetables = data;
        renderPublishedTimetables();
      }
    } catch {
      // RPC may not be installed yet
    }
  }

  async function loadAuditLogs() {
    const listEl = document.getElementById("audit-log-list");
    if (!listEl) return;
    if (!adminSession || !adminSession.token) {
      listEl.innerHTML = '<p style="color:var(--text-muted); font-size:0.86rem;">Apply supabase/timetable-admin.sql and sign in again to view server-side audit logs.</p>';
      return;
    }
    try {
      const { data, error } = await window.supabaseClient.rpc("get_admin_audit_logs", {
        p_admin_username: adminSession.username,
        p_limit: 50,
        p_admin_token: adminSession.token,
      });
      if (error) {
        listEl.innerHTML = `<p style="color:var(--red); font-size:0.86rem;">${esc(error.message)}</p>`;
        return;
      }
      const logs = Array.isArray(data) ? data : [];
      if (!logs.length) {
        listEl.innerHTML = '<p style="color:var(--text-muted); font-size:0.86rem;">No administrative changes logged yet.</p>';
        return;
      }
      listEl.innerHTML = logs.map((l) => {
        const ts = new Date(l.createdAt).toLocaleString();
        const target = [l.targetRollNo, l.targetDate].filter(Boolean).join(" · ") || "Global";
        return `<div class="audit-row">
          <span style="color:var(--text-muted);">${esc(ts)}</span>
          <strong>${esc(l.adminUsername)}</strong>
          <span style="color:var(--neon);">${esc(l.action)}</span>
          <span>${esc(target)} — <code style="color:var(--text-muted);">${esc(JSON.stringify(l.details || {}))}</code></span>
        </div>`;
      }).join("");
    } catch {
      listEl.innerHTML = '<p style="color:var(--text-muted); font-size:0.86rem;">Could not load audit log.</p>';
    }
  }

  function renderSettings() {
    const gs = globalSettings || defaultGlobalSettings();
    document.getElementById("admin-sem-start").value = gs.semester.startDate || "";
    document.getElementById("admin-sem-end").value = gs.semester.endDate || "";
    document.getElementById("admin-sundays-off").checked = gs.weekends.sundaysOff !== false;
    document.getElementById("admin-saturdays-off").value = gs.weekends.saturdaysOff || "all";

    document.getElementById("admin-cal-status").textContent = gs.calendarMeta
      ? `Loaded: ${gs.calendarMeta.fileName} (${Object.keys(gs.extractedHolidays || {}).length} holidays).`
      : "Import dates and holidays from a PDF, CSV or text file.";

    const listEl = document.getElementById("admin-overrides-list");
    renderAdminCalendar();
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

      cell.setAttribute("aria-label", dateStr + ", " + tag.textContent);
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
    const refresh = document.getElementById("refresh-btn");
    refresh.disabled = true;
    document.getElementById("admin-panel-settings").inert = true;
    try {
      const loadedGlobal = await Store.loadGlobalSettings();
      globalSettings = loadedGlobal
        ? { ...defaultGlobalSettings(), ...loadedGlobal }
        : defaultGlobalSettings();
      renderSettings();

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
          rollNo: String(row.roll_no ?? ""),
          batchNo: String(row.batch_no ?? ""),
          name: row.name || "Unnamed student",
          rawState: row.state,
          state: mergedState,
          calc,
          color: classifyColor(calc.pctWithOd),
        };
      });

      renderSummary();
      renderPills();
    } catch {
      showError("Failed to load student roster from Supabase.");
    } finally {
      refresh.disabled = false;
      document.getElementById("admin-panel-settings").inert = !globalSettings;
      if (!document.getElementById("admin-error").classList.contains("hidden")) {
        document.getElementById("term-label").textContent = "Refresh to retry loading attendance.";
      }
    }
  }

  function init() {
    adminSession = getSavedAdmin();
    if (!adminSession) {
      window.location.replace("index.html");
      return;
    }

    document.getElementById("admin-subtitle").textContent =
      adminSession.name || adminSession.username;

    document.querySelectorAll("[data-admin-tab]").forEach((tab) => {
      tab.addEventListener("click", () => {
        const target = tab.dataset.adminTab;
        document.querySelectorAll("[data-admin-tab]").forEach((t) => {
          t.classList.toggle("active", t.dataset.adminTab === target);
          t.setAttribute("aria-pressed", String(t.dataset.adminTab === target));
        });
        document.getElementById("admin-panel-roster").classList.toggle("hidden", target !== "roster");
        document.getElementById("admin-panel-settings").classList.toggle("hidden", target !== "settings");
        document.getElementById("admin-panel-timetable").classList.toggle("hidden", target !== "timetable");
        document.getElementById("admin-panel-audit").classList.toggle("hidden", target !== "audit");
        if (target === "timetable") loadPublishedTimetables();
        if (target === "audit") loadAuditLogs();
      });
    });

    // Timetable editor bindings
    const ttEffInput = document.getElementById("tt-effective-date");
    if (ttEffInput) ttEffInput.value = Calc.toDateStr(new Date());
    renderTimetableEditor();

    const ttFileInput = document.getElementById("admin-tt-input");
    const ttUploadBtn = document.getElementById("admin-tt-upload-btn");
    const ttWarnEl = document.getElementById("tt-parse-warnings");
    if (ttUploadBtn && ttFileInput) {
      ttUploadBtn.addEventListener("click", () => ttFileInput.click());
      ttFileInput.addEventListener("change", async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file || !TT) return;
        clearError();
        if (ttWarnEl) ttWarnEl.classList.add("hidden");
        ttUploadBtn.disabled = true;
        document.getElementById("tt-upload-status").textContent = `Analysing ${file.name}...`;
        try {
          const parsed = await TT.parseFile(file);
          draftSchedule = parsed.schedule;
          draftSourceFile = parsed.sourceFile;
          renderTimetableEditor();
          document.getElementById("tt-upload-status").textContent =
            `Extracted ${parsed.matchedRows} day row(s) from ${parsed.sourceFile}. Review below before publishing.`;
          if (parsed.warnings.length && ttWarnEl) {
            ttWarnEl.textContent = parsed.warnings.join(" ");
            ttWarnEl.classList.remove("hidden");
          }
          showNotice("Timetable analysed. Review cells and click Publish.");
        } catch (err) {
          document.getElementById("tt-upload-status").textContent = "Could not analyse file. Check format and retry.";
          showError(err.message || "Could not parse timetable file.");
        } finally {
          ttUploadBtn.disabled = false;
          ttFileInput.value = "";
        }
      });
    }

    const ttClearBtn = document.getElementById("tt-clear-btn");
    if (ttClearBtn) {
      ttClearBtn.addEventListener("click", () => {
        draftSchedule = TT.emptySchedule();
        draftSourceFile = "";
        renderTimetableEditor();
      });
    }

    const ttPublishBtn = document.getElementById("tt-publish-btn");
    if (ttPublishBtn) {
      ttPublishBtn.addEventListener("click", async () => {
        clearError();
        const effDate = document.getElementById("tt-effective-date").value;
        const title = document.getElementById("tt-title-input").value.trim() || "Class Timetable";
        if (!effDate) {
          showError("Select an effective date before publishing.");
          return;
        }
        if (!adminSession.token) {
          showError("Admin session token missing. Apply supabase/timetable-admin.sql and sign in again.");
          return;
        }
        ttPublishBtn.disabled = true;
        try {
          const { error } = await window.supabaseClient.rpc("publish_timetable", {
            p_admin_username: adminSession.username,
            p_effective_date: effDate,
            p_title: title,
            p_source_file: draftSourceFile || null,
            p_schedule: TT.normalizeSchedule(draftSchedule),
            p_admin_token: adminSession.token,
          });
          if (error) {
            showError(error.message);
            return;
          }
          showNotice(`Timetable "${title}" published (effective ${effDate}).`);
          await loadPublishedTimetables();
        } catch {
          showError("Failed to publish timetable.");
        } finally {
          ttPublishBtn.disabled = false;
        }
      });
    }

    const auditRefreshBtn = document.getElementById("audit-refresh-btn");
    if (auditRefreshBtn) auditRefreshBtn.addEventListener("click", loadAuditLogs);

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

    document.getElementById("sort-order").addEventListener("change", renderPills);
    document.getElementById("summary-grid").addEventListener("click", event => {
      const metric = event.target.closest("[data-filter]");
      if (!metric) return;
      currentFilter = metric.dataset.filter;
      document.querySelectorAll("[data-filter]").forEach(button => {
        button.setAttribute("aria-pressed", String(button === metric));
      });
      renderPills();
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

    loadPublishedTimetables().then(() => loadAllStudents());
  }

  init();
})();
