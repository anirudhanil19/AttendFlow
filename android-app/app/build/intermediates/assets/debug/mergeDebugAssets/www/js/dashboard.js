(function () {
  const SESSION_KEY = "attendflow_student";
  const KEEP_SIGNED_IN_KEY = "attendflow_keep_signed_in";
  const Calc = window.AttendanceCalc;
  const Store = window.TrackerStore;
  const TT = window.TimetableManager;
  const Haptics = window.AttendFlowHaptics;

  let currentStudent = null;
  let state = null;
  let lastCommittedJson = null;
  let calc = null;
  let activeTimetable = null;
  let lastPoppedPeriod = -1;
  let activeTab = "overview";
  let calYear = 2027;
  let calMonth = 0; // Starts at Jan 2027 (instruction begins Jan 4)
  let bulkMode = false;
  let selectedDates = new Set();
  let modalDate = null;
  let modalPeriods = [];
  let predUnit = "periods"; // 'periods' | 'days'
  let predPresentPeriods = 0;
  let predLeavePeriods = 0;
  let showFutureHistory = false;
  let saveTimer = null;

  // Helpers
  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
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

  function getSavedStudent() {
    try {
      const keepSignedIn = localStorage.getItem(KEEP_SIGNED_IN_KEY) === "1";
      if (!keepSignedIn && isPageReload()) {
        sessionStorage.removeItem(SESSION_KEY);
        localStorage.removeItem(SESSION_KEY);
        return null;
      }
      const raw = keepSignedIn
        ? localStorage.getItem(SESSION_KEY)
        : sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && parsed.rollNo && parsed.name ? parsed : null;
    } catch {
      return null;
    }
  }

  function showError(msg) {
    const el = document.getElementById("dash-error");
    el.textContent = msg;
    el.classList.remove("hidden");
  }

  function showNotice(msg) {
    const el = document.getElementById("dash-notice");
    el.textContent = msg;
    el.classList.remove("hidden");
    setTimeout(() => el.classList.add("hidden"), 4000);
  }

  function clearAlerts() {
    document.getElementById("dash-error").classList.add("hidden");
  }

  function showConfirm(title, message) {
    return new Promise((resolve) => {
      const dialog = document.getElementById("confirm-modal");
      document.getElementById("confirm-title").textContent = title;
      document.getElementById("confirm-message").textContent = message;

      const okBtn = document.getElementById("confirm-ok");
      const cancelBtn = document.getElementById("confirm-cancel");

      function cleanup(val) {
        if (dialog.open) dialog.close();
        okBtn.removeEventListener("click", onOk);
        cancelBtn.removeEventListener("click", onCancel);
        dialog.removeEventListener("cancel", onCancel);
        resolve(val);
      }
      function onOk() { cleanup(true); }
      function onCancel() { cleanup(false); }

      okBtn.addEventListener("click", onOk);
      cancelBtn.addEventListener("click", onCancel);
      dialog.addEventListener("cancel", onCancel);
      dialog.showModal();
    });
  }

  const mobileLayout = window.matchMedia("(max-width: 768px)");
  const reduceAnimations = () => document.documentElement.classList.contains("low-motion") ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function updateClock() {
    const now = new Date();
    document.getElementById("today-date").textContent = now.toLocaleDateString(
      undefined,
      { weekday: "long", month: "long", day: "numeric", year: "numeric" }
    );
    document.getElementById("live-clock").textContent = now.toLocaleTimeString(
      [],
      { hour: "2-digit", minute: "2-digit" }
    );
    if (!mobileLayout.matches) return;
    if (calc && calc.todayStr !== Calc.toDateStr(now)) {
      calc = Calc.calculateAll(state);
      renderAll();
    }
    const dateLabel = `${now.toLocaleDateString("en-GB", { weekday: "long" })}, ${now.getDate()} ${now.toLocaleDateString("en-GB", { month: "short" })} ${now.getFullYear()}`;
    document.getElementById("mobile-date").textContent = dateLabel;
    document.getElementById("mobile-clock").textContent = now.toLocaleTimeString(
      "en-US",
      { hour: "2-digit", minute: "2-digit", hour12: true }
    );
    const hour = now.getHours();
    const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
    if (currentStudent) {
      document.getElementById("mobile-welcome-heading").textContent = `${greeting},\n${currentStudent.name}!`;
    }
  }

  function persistAndRender() {
    // Optimistic UI update: re-render immediately, save asynchronously with rollback safety
    calc = Calc.calculateAll(state);
    renderAll();

    const syncEl = document.getElementById("sync-status");
    syncEl.textContent = "Saving...";
    clearTimeout(saveTimer);
    saveTimer = setTimeout(savePendingState, 350);
  }

  async function savePendingState() {
    clearTimeout(saveTimer);
    saveTimer = null;
    const syncEl = document.getElementById("sync-status");
    try {
      const ok = await Store.saveState(currentStudent.rollNo, state);
      lastCommittedJson = JSON.stringify(state);
      syncEl.textContent = ok ? "Synced to Cloud" : "Saved Locally";
    } catch {
      if (navigator.onLine !== false && lastCommittedJson) {
        try {
          state = JSON.parse(lastCommittedJson);
          calc = Calc.calculateAll(state);
          renderAll();
          Haptics?.error();
          showError("Could not save changes. Restored previous state.");
          return;
        } catch {
          // ignore parse fallback
        }
      }
      syncEl.textContent = "Saved Locally";
    }
  }

  // Status badge label
  function statusBadgeText(level) {
    if (level === "green") return "On Track (>=75%)";
    if (level === "orange") return "Approaching 75%";
    if (level === "red") return "Below 75%";
    return "Incomplete Data";
  }

  function renderHomePanels(todayInfo) {
    const { startDate, endDate } = state.semester;
    const beforeTerm = todayInfo.dateStr < startDate;
    const outsideTerm = beforeTerm || todayInfo.dateStr > endDate;
    const noClasses = !todayInfo.isWorking || outsideTerm;
    document.querySelector(".home-schedule-card").classList.toggle("hidden", noClasses);
    document.getElementById("holiday-card").classList.toggle("hidden", !noClasses);
    if (noClasses) {
      const weekday = new Date(todayInfo.dateStr + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long" });
      let reason = todayInfo.reason;
      let heading = "Today is a Holiday ✨";
      if (todayInfo.isWorking) {
        heading = "Semester break";
        const date = Calc.parseDateStr(beforeTerm ? startDate : endDate);
        const label = date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
        reason = beforeTerm ? "Semester starts " + label : "Semester ended " + label;
      } else if (reason === "Weekend") {
        reason = weekday + " • Weekly Holiday";
      } else if (reason === "Republic Day") {
        reason = "Republic Day • National Holiday";
      }
      document.getElementById("holiday-heading").textContent = heading;
      document.getElementById("holiday-reason").textContent = reason || weekday;
    }
    const statusLabels = {
      present: "Present",
      od: "OD",
      absent: "Absent",
      not_marked: "Unmarked",
    };
    const tickSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
    const crossSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>';
    const daySubjects = TT ? TT.getDaySubjects(activeTimetable, todayInfo.dateStr) : null;
    const hasTimetable = Boolean(daySubjects);
    const unconfiguredMsg = document.getElementById("timetable-unconfigured-msg");
    if (unconfiguredMsg) unconfiguredMsg.classList.toggle("hidden", noClasses || hasTimetable);

    const periods = Array.isArray(todayInfo.periods) ? todayInfo.periods : Array(7).fill("not_marked");
    document.getElementById("today-period-strip").innerHTML = noClasses ? "" : periods
      .map((status, index) => {
        const safeStatus = statusLabels[status] ? status : "not_marked";
        const inner = safeStatus === "present"
          ? tickSvg
          : safeStatus === "absent"
            ? crossSvg
            : String(index + 1);
        const rawSubj = daySubjects ? daySubjects[index] : "";
        const subjLabel = hasTimetable
          ? `<span class="today-period-subj" title="${esc(rawSubj || `Period ${index + 1}`)}">${esc(TT.abbreviate(rawSubj, 7) || "—")}</span>`
          : "";
        const popClass = lastPoppedPeriod === index ? " is-popping" : "";
        const ariaSubj = rawSubj ? ` (${rawSubj})` : "";
        return `<div class="today-period-slot"><button type="button" class="today-period-btn st-${safeStatus}${popClass}" data-home-period="${index}" aria-pressed="${safeStatus !== "not_marked"}" aria-label="Period ${index + 1}${esc(ariaSubj)}: ${statusLabels[safeStatus]}. Tap to change status" title="Period ${index + 1}${esc(ariaSubj)}: ${statusLabels[safeStatus]}">${inner}</button>${subjLabel}</div>`;
      })
      .join("");
    lastPoppedPeriod = -1;

    const pct = calc.pctWithOd;
    const pctValue = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
    const circumference = 2 * Math.PI * 49;
    const ring = document.getElementById("home-attendance-ring");
    const arc = document.getElementById("home-attendance-arc");
    ring.classList.toggle("is-empty", pct === null);
    if (pct === null) ring.removeAttribute("aria-valuenow");
    else ring.setAttribute("aria-valuenow", pctValue.toFixed(1));
    ring.setAttribute("aria-valuetext", pct === null ? "No attendance recorded" : `${Calc.formatPct(pct)} attendance with OD`);
    arc.style.strokeDasharray = `${circumference}`;
    arc.style.strokeDashoffset = `${circumference * (1 - pctValue / 100)}`;
    document.getElementById("home-attendance-value").textContent =
      pct === null ? "No data" : pct.toFixed(1) + "%";
    document.getElementById("home-attendance-fraction").textContent = pct === null
      ? "No periods recorded yet"
      : `${calc.attendedWithOd} / ${calc.conductedPeriods} periods`;

    const target = document.getElementById("home-attendance-target");
    const targetText = calc.statusWithOd === "green"
      ? "Above 75% Target"
      : calc.statusWithOd === "orange"
        ? "Near 75% Target"
        : calc.statusWithOd === "red"
          ? "Below 75% Target"
          : "75% Target";
    target.textContent = targetText;
    target.className = `pill pill-${calc.statusWithOd || "neutral"}`;

    const g = calc.goalWithOd;
    const goalPct = Number.isFinite(calc.pctWithOd) ? Math.max(0, Math.min(100, calc.pctWithOd)) : 0;
    const goalStatus = calc.statusWithOd || "neutral";
    const marginText = g.marginPeriods >= 0
      ? `Buffer: ${g.maxMissablePeriods} periods`
      : `Deficit: ${Math.abs(g.marginPeriods)} periods`;
    document.getElementById("details-goal-progress").innerHTML = `
      <div class="details-goal-copy"><strong>${Calc.formatPct(calc.pctWithOd)}</strong><span>75% target</span></div>
      <div class="progress-track details-goal-track"><div class="progress-fill fill-${goalStatus}" style="width:${goalPct.toFixed(1)}%"></div><span class="target-marker" title="75% target"></span></div>
      <div class="details-goal-foot"><span>${esc(marginText)}</span><span>${g.requiredPeriods} periods to attend</span></div>`;

    document.getElementById("details-timeline").innerHTML = noClasses
      ? '<p class="timeline-note">No classes scheduled today.</p>' : `
      ${hasTimetable ? "" : '<p class="timeline-note">Timetable not configured yet.</p>'}
      <div class="today-timeline-list">${periods.map((status, index) => {
        const safeStatus = statusLabels[status] ? status : "not_marked";
        const subj = daySubjects && daySubjects[index] ? daySubjects[index] : "Not set";
        return `<div class="today-timeline-row"><strong>${index + 1}</strong><span>P${index + 1}</span><span>${esc(subj)}</span><span class="timeline-status st-${safeStatus}">${statusLabels[safeStatus]}</span></div>`;
      }).join("")}</div>`;
  }

  // 1. OVERVIEW
  function renderOverview() {
    const todayStr = calc.todayStr;
    const todayInfo = calc.dayMap[todayStr] || Calc.getDayBreakdown(todayStr, state);
    document.getElementById("today-quick-sub").textContent = todayInfo.isWorking
      ? `${todayStr} • ${todayInfo.regPresent} present, ${todayInfo.approvedOd} OD, ${todayInfo.absent} absent (${todayInfo.marked}/7 marked)`
      : `${todayStr} • ${todayInfo.reason} (Non-working day)`;

    document.getElementById("mobile-quick-sub").textContent = todayInfo.isWorking
      ? `${todayInfo.marked}/7 periods marked today`
      : todayInfo.reason;
    if (mobileLayout.matches) renderHomePanels(todayInfo);

    const cards = [
      {
        label: "Attendance WITH OD",
        value: Calc.formatPct(calc.pctWithOd),
        sub: `${calc.attendedWithOd} / ${calc.conductedPeriods} periods`,
        level: calc.statusWithOd,
        pct: calc.pctWithOd,
      },
      {
        label: "Attendance WITHOUT OD",
        value: Calc.formatPct(calc.pctWithoutOd),
        sub: `${calc.attendedWithoutOd} / ${calc.conductedPeriods} periods`,
        level: calc.statusWithoutOd,
        pct: calc.pctWithoutOd,
      },
      {
        label: "Total Working Days",
        value: String(calc.totalWorkingDays),
        sub: `${calc.conductedWorkingDays} elapsed in semester`,
      },
      {
        label: "Total Conducted Periods",
        value: String(calc.conductedPeriods),
        sub: "Marked periods up to today",
      },
      {
        label: "Regular Present Periods",
        value: String(calc.regularPresentPeriods),
        sub: "Counted in both calculations",
      },
      {
        label: "Absent Periods",
        value: String(calc.absentPeriods),
        sub: "Includes rejected OD periods",
      },
      {
        label: "Approved OD Periods",
        value: String(calc.approvedOdPeriods),
        sub: `${calc.pendingOdPeriods} pending (excluded)`,
      },
      {
        label: "Remaining Working Days",
        value: String(calc.remainingWorkingDays),
        sub: "Future working days in semester",
      },
      {
        label: "Remaining Conducted Periods",
        value: String(calc.remainingPeriods),
        sub: "7 periods per remaining day",
      },
    ];

    function renderStatCard(c, isHero) {
      const cls = c.level ? `status-${c.level}` : "";
      const heroCls = isHero ? "hero-kpi" : "";
      const pill = c.level
        ? `<span class="pill pill-${c.level}">${statusBadgeText(c.level)}</span>`
        : "";
      const bar =
        c.level !== undefined
          ? `<div class="progress-track">
               <div class="progress-fill fill-${c.level}" style="width:${Math.min(100, c.pct || 0).toFixed(1)}%"></div>
               <div class="target-marker" title="75% Target"></div>
             </div>`
          : "";
      return `
        <div class="stat-card ${heroCls} ${cls}">
          <div class="stat-label"><span>${esc(c.label)}</span>${pill}</div>
          <div class="stat-value ${c.level ? `text-${c.level}` : ""}">${esc(c.value)}</div>
          <div class="stat-sub">${esc(c.sub)}</div>
          ${bar}
        </div>`;
    }

    document.getElementById("overview-hero").innerHTML = cards
      .slice(0, 2)
      .map((c) => renderStatCard(c, true))
      .join("");

    document.getElementById("overview-stats").innerHTML = cards
      .slice(2)
      .map((c) => renderStatCard(c, false))
      .join("");

    // Period Distribution Chart
    const total = calc.conductedPeriods || 1;
    const pPct = (calc.regularPresentPeriods / total) * 100;
    const odPct = (calc.approvedOdPeriods / total) * 100;
    const abPct = (calc.absentPeriods / total) * 100;

    document.getElementById("overview-chart").innerHTML = `
      <div class="tooltip-hint" style="margin-bottom:10px">
        Breakdown of ${calc.conductedPeriods} conducted periods up to ${esc(calc.todayStr)}
      </div>
      <div style="margin-bottom:12px">
        <div class="flex-row justify-between" style="font-size:0.82rem"><span>Regular Present</span><strong>${calc.regularPresentPeriods} (${pPct.toFixed(1)}%)</strong></div>
        <div class="progress-track"><div class="progress-fill fill-green" style="width:${pPct.toFixed(1)}%"></div></div>
      </div>
      <div style="margin-bottom:12px">
        <div class="flex-row justify-between" style="font-size:0.82rem"><span>Approved OD</span><strong>${calc.approvedOdPeriods} (${odPct.toFixed(1)}%)</strong></div>
        <div class="progress-track"><div class="progress-fill fill-info" style="width:${odPct.toFixed(1)}%"></div></div>
      </div>
      <div>
        <div class="flex-row justify-between" style="font-size:0.82rem"><span>Absent</span><strong>${calc.absentPeriods} (${abPct.toFixed(1)}%)</strong></div>
        <div class="progress-track"><div class="progress-fill fill-red" style="width:${abPct.toFixed(1)}%"></div></div>
      </div>`;

    const gWith = calc.goalWithOd;
    const gWithout = calc.goalWithoutOd;
    document.getElementById("overview-progress").innerHTML = `
      <div class="flex-row justify-between" style="font-size:0.84rem">
        <span>Semester Elapsed (${esc(state.semester.startDate)} to ${esc(state.semester.endDate)})</span>
        <strong>${calc.semesterProgress.toFixed(1)}%</strong>
      </div>
      <div class="progress-track" style="margin-bottom:16px">
        <div class="progress-fill fill-info" style="width:${calc.semesterProgress.toFixed(1)}%"></div>
      </div>
      <div class="alert ${gWith.achievable ? "alert-success" : "alert-error"}" style="margin-bottom:10px">
        <strong>WITH OD Goal:</strong> ${
          gWith.requiredPeriods === 0
            ? "You are already on track for 75%!"
            : gWith.achievable
              ? `Attend at least <strong>${gWith.minFullDays} full days</strong> (${gWith.requiredPeriods} periods) out of ${calc.remainingWorkingDays} remaining days.`
              : `75% is not achievable (${gWith.requiredPeriods} periods needed, ${calc.remainingPeriods} left).`
        }
      </div>
      <div class="alert ${gWithout.achievable ? "alert-info" : "alert-warn"}" style="margin-bottom:0">
        <strong>WITHOUT OD Goal:</strong> ${
          gWithout.requiredPeriods === 0
            ? "Already on track for 75%!"
            : gWithout.achievable
              ? `Attend at least <strong>${gWithout.minFullDays} full days</strong> (${gWithout.requiredPeriods} periods) out of ${calc.remainingWorkingDays} remaining days.`
              : `75% without OD is not achievable (${gWithout.requiredPeriods} needed, ${calc.remainingPeriods} left).`
        }
      </div>`;
  }

  // 2. ATTENDANCE CALENDAR
  function renderCalendar() {
    const mobile = mobileLayout.matches;
    document.querySelector("#bulk-toggle-btn span").textContent =
      bulkMode ? "Exit Bulk Select" : mobile ? "Bulk Select" : "Bulk Select Dates";
    const weekdaysEl = document.getElementById("cal-weekdays");
    weekdaysEl.innerHTML = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
      .map((w) => `<div class="cal-weekday">${mobile ? w[0] : w}</div>`)
      .join("");

    const monthDate = new Date(calYear, calMonth, 1);
    document.getElementById("cal-month-label").textContent =
      monthDate.toLocaleDateString(undefined, { month: "long", year: "numeric" });
    document.getElementById("cal-sem-range").textContent =
      `Semester: ${state.semester.startDate} → ${state.semester.endDate}`;

    const meta = state.calendarMeta;
    document.getElementById("calendar-upload-status").textContent = meta
      ? `Loaded: ${meta.fileName} (${Object.keys(state.extractedHolidays || {}).length} holidays detected). Click any date to edit.`
      : "Upload your institution's academic calendar PDF to auto-detect semester dates and holidays.";

    const firstDay = monthDate.getDay();
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    const grid = document.getElementById("cal-grid");
    grid.innerHTML = "";

    function appendBlank() {
      const empty = document.createElement("div");
      empty.className = "cal-cell empty";
      empty.setAttribute("aria-hidden", "true");
      grid.appendChild(empty);
    }
    for (let i = 0; i < firstDay; i++) appendBlank();

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${calYear}-${String(calMonth + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const inRange =
        dateStr >= state.semester.startDate && dateStr <= state.semester.endDate;
      const b = calc.dayMap[dateStr] || Calc.getDayBreakdown(dateStr, state);

      const cell = document.createElement(mobile ? "button" : "div");
      const classes = ["cal-cell", `st-${b.status}`];
      if (!inRange) classes.push("out-range");
      if (dateStr === calc.todayStr) classes.push("is-today");
      if (bulkMode && selectedDates.has(dateStr)) classes.push("selected");
      cell.className = classes.join(" ");
      cell.addEventListener("click", () => {
        if (bulkMode) {
          if (selectedDates.has(dateStr)) selectedDates.delete(dateStr);
          else selectedDates.add(dateStr);
          document.getElementById("bulk-count").textContent = `${selectedDates.size} selected`;
          renderCalendar();
          if (mobile) grid.children[firstDay + d - 1].focus({ preventScroll: true });
        } else {
          openDayModal(dateStr, mobile);
        }
      });

      if (mobile) {
        cell.type = "button";
        cell.dataset.date = dateStr;
        cell.textContent = String(d);
        const date = Calc.parseDateStr(dateStr).toLocaleDateString("en-GB", { dateStyle: "full" });
        const status = b.isWorking ? b.status.replace("_", " ") : b.reason;
        cell.setAttribute("aria-label", `${date}, ${status}`);
        if (bulkMode) cell.setAttribute("aria-pressed", String(selectedDates.has(dateStr)));
        if (dateStr === calc.todayStr) cell.setAttribute("aria-current", "date");
      }

      // Proportional multi-color fill & glow for combination days (Present + OD + Absent)
      if (b.isWorking && b.marked > 0 && (!mobile || inRange)) {
        const typesCount =
          (b.regPresent > 0 ? 1 : 0) +
          (b.approvedOd > 0 ? 1 : 0) +
          (b.absent > 0 ? 1 : 0);

        if (typesCount === 1) {
          if (b.regPresent > 0) {
            cell.style.background = "rgba(16, 185, 129, 0.24)";
            cell.style.borderColor = "rgba(16, 185, 129, 0.7)";
            cell.style.boxShadow =
              "0 0 18px -2px rgba(16, 185, 129, 0.5), inset 0 0 12px rgba(16, 185, 129, 0.18)";
          } else if (b.approvedOd > 0) {
            cell.style.background = "rgba(59, 130, 246, 0.24)";
            cell.style.borderColor = "rgba(59, 130, 246, 0.7)";
            cell.style.boxShadow =
              "0 0 18px -2px rgba(59, 130, 246, 0.5), inset 0 0 12px rgba(59, 130, 246, 0.18)";
          } else if (b.absent > 0) {
            cell.style.background = "rgba(244, 63, 94, 0.24)";
            cell.style.borderColor = "rgba(244, 63, 94, 0.7)";
            cell.style.boxShadow =
              "0 0 18px -2px rgba(244, 63, 94, 0.5), inset 0 0 12px rgba(244, 63, 94, 0.18)";
          }
        } else if (typesCount > 1) {
          const pPct = (b.regPresent / b.marked) * 100;
          const odPct = (b.approvedOd / b.marked) * 100;
          const pEnd = pPct.toFixed(2);
          const odEnd = (pPct + odPct).toFixed(2);

          const stops = [];
          if (b.regPresent > 0) {
            stops.push(`rgba(16, 185, 129, 0.28) 0%`, `rgba(16, 185, 129, 0.28) ${pEnd}%`);
          }
          if (b.approvedOd > 0) {
            stops.push(`rgba(59, 130, 246, 0.28) ${pEnd}%`, `rgba(59, 130, 246, 0.28) ${odEnd}%`);
          }
          if (b.absent > 0) {
            stops.push(`rgba(244, 63, 94, 0.28) ${odEnd}%`, `rgba(244, 63, 94, 0.28) 100%`);
          }
          cell.style.background = `linear-gradient(90deg, ${stops.join(", ")})`;

          const glows = [];
          if (b.regPresent > 0) glows.push("-4px 0 14px -4px rgba(16, 185, 129, 0.45)");
          if (b.absent > 0) glows.push("4px 0 14px -4px rgba(244, 63, 94, 0.45)");
          if (b.approvedOd > 0) glows.push("0 0 14px -3px rgba(59, 130, 246, 0.45)");
          if (glows.length > 0) cell.style.boxShadow = glows.join(", ");
        }
      }

      if (mobile) {
        grid.appendChild(cell);
        continue;
      }

      const activity = (state.calendarActivities || {})[dateStr] || null;
      let badgeText = "";
      if (!b.isWorking) {
        badgeText = b.reason;
      } else if (b.marked > 0) {
        badgeText = activity
          ? `${b.regPresent + b.approvedOd}/7 • ${activity.label}`
          : `${b.regPresent + b.approvedOd}/7`;
      } else if (activity) {
        badgeText = activity.label;
      } else {
        badgeText = dateStr > calc.todayStr ? "Upcoming" : "Unmarked";
      }

      const top = document.createElement("div");
      top.className = "cal-day-top";
      const numSpan = document.createElement("span");
      numSpan.textContent = String(d);
      const statusDot = document.createElement("span");
      statusDot.style.fontSize = "0.68rem";
      statusDot.textContent = b.isWorking ? (b.marked > 0 ? `${b.marked}P` : "") : "Hol";
      top.append(numSpan, statusDot);

      const bottom = document.createElement("div");
      bottom.className = activity && b.isWorking ? `cal-day-badge act-${activity.kind || "default"}` : "cal-day-badge";
      bottom.title = activity ? `${b.reason} — ${activity.label}` : b.reason;
      bottom.textContent = badgeText;

      cell.append(top, bottom);
      grid.appendChild(cell);
    }
    if (mobile) {
      while (grid.childElementCount % 7) appendBlank();
    }
  }

  // 7-PERIOD DAY MODAL
  const dayDialog = document.getElementById("day-modal");
  const quickPeriods = document.getElementById("calendar-periods");
  const periodCycle = ["not_marked", "present", "od", "absent"];

  function nextPeriodStatus(status) {
    const current = Math.max(0, periodCycle.indexOf(status));
    return periodCycle[(current + 1) % periodCycle.length];
  }

  function renderQuickPeriods() {
    const labels = { not_marked: "Unmarked", present: "Present", od: "OD", absent: "Absent" };
    modalPeriods.forEach((status, index) => {
      let button = quickPeriods.children[index];
      if (!button) {
        button = document.createElement("button");
        button.type = "button";
        button.textContent = String(index + 1);
        button.addEventListener("click", () => {
          modalPeriods[index] = nextPeriodStatus(modalPeriods[index]);
          saveQuickDay();
        });
        quickPeriods.appendChild(button);
      }
      button.className = "today-period-btn st-" + status;
      button.setAttribute("aria-label", `Period ${index + 1}: ${labels[status]}. Change status`);
    });
  }

  function saveDayPeriods(date, periods, note) {
    if (note || periods.some((status) => status !== "not_marked")) {
      state.dailyAttendance[date] = { ...state.dailyAttendance[date], periods: periods.slice(), note };
    } else {
      delete state.dailyAttendance[date];
    }
    persistAndRender();
  }

  function saveQuickDay() {
    saveDayPeriods(modalDate, modalPeriods, state.dailyAttendance[modalDate]?.note || "");
    renderQuickPeriods();
  }

  function openDayModal(dateStr, compact = false) {
    dayDialog.classList.toggle("calendar-editor", compact);
    dayDialog.classList.toggle("quick-view", compact);
    dayDialog.setAttribute("aria-labelledby", compact ? "calendar-day-title" : "day-modal-title");
    loadModalDay(dateStr);
    dayDialog.showModal();
  }

  function loadModalDay(dateStr) {
    modalDate = dateStr;
    const b = Calc.getDayBreakdown(dateStr, state);
    modalPeriods = b.periods.slice();

    if (dayDialog.classList.contains("quick-view")) {
      document.getElementById("calendar-day-title").textContent =
        Calc.parseDateStr(dateStr).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
      document.getElementById("calendar-day-type").textContent =
        b.isWorking ? "Working Day" : "Holiday • " + b.reason;
      renderQuickPeriods();
      return;
    }

    const activity = (state.calendarActivities || {})[dateStr];
    document.getElementById("day-modal-title").textContent = dateStr;
    document.getElementById("day-modal-sub").textContent = b.isWorking
      ? activity
        ? `Working Day • ${activity.label}`
        : "Working Day — mark up to 7 periods"
      : `Holiday (${b.reason})`;

    document.getElementById("day-note-input").value =
      (state.dailyAttendance[dateStr] && state.dailyAttendance[dateStr].note) || "";

    renderDayModalPeriods();
  }

  function renderDayModalPeriods() {
    const container = document.getElementById("day-periods-container");
    container.innerHTML = "";
    let pCount = 0, aCount = 0, odCount = 0;

    modalPeriods.forEach((st, idx) => {
      if (st === "present") pCount++;
      else if (st === "absent") aCount++;
      else if (st === "od") odCount++;

      const row = document.createElement("div");
      row.className = "period-row";

      const label = document.createElement("strong");
      label.style.fontSize = "0.84rem";
      label.textContent = `Period ${idx + 1}`;

      const btns = document.createElement("div");
      btns.className = "period-btns";
      [
        { key: "present", text: "Present" },
        { key: "absent", text: "Absent" },
        { key: "od", text: "OD" },
        { key: "not_marked", text: "Clear" },
      ].forEach((opt) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `p-btn ${st === opt.key ? `active-${opt.key}` : ""}`;
        btn.textContent = opt.text;
        btn.addEventListener("click", () => {
          modalPeriods[idx] = opt.key;
          renderDayModalPeriods();
        });
        btns.appendChild(btn);
      });

      row.append(label, btns);
      container.appendChild(row);
    });

    document.getElementById("day-live-summary").textContent =
      `Present: ${pCount}/7 • OD: ${odCount} • Absent: ${aCount}`;
  }

  // 3. ATTENDANCE PREDICTOR (Combo Present + Leave Simulator)
  function renderPredictor() {
    const maxR = calc.remainingPeriods;
    const isDays = predUnit === "days";
    const step = isDays ? Calc.PERIODS_PER_DAY : 1;

    predPresentPeriods = Math.max(0, Math.min(maxR, predPresentPeriods));
    predLeavePeriods = Math.max(0, Math.min(maxR - predPresentPeriods, predLeavePeriods));

    const maxPresentUnits = Math.floor(maxR / step);
    const maxLeaveUnits = Math.floor((maxR - predPresentPeriods) / step);
    const curPresentUnits = Math.floor(predPresentPeriods / step);
    const curLeaveUnits = Math.floor(predLeavePeriods / step);

    document.getElementById("pred-unit-periods").className =
      `btn btn-sm ${!isDays ? "btn-primary" : "btn-secondary"}`;
    document.getElementById("pred-unit-days").className =
      `btn btn-sm ${isDays ? "btn-primary" : "btn-secondary"}`;

    const pSlider = document.getElementById("pred-present-slider");
    const pNum = document.getElementById("pred-present-num");
    pSlider.max = String(maxPresentUnits);
    pNum.max = String(maxPresentUnits);
    pSlider.value = String(curPresentUnits);
    pNum.value = String(curPresentUnits);

    const lSlider = document.getElementById("pred-leave-slider");
    const lNum = document.getElementById("pred-leave-num");
    lSlider.max = String(maxLeaveUnits);
    lNum.max = String(maxLeaveUnits);
    lSlider.value = String(curLeaveUnits);
    lNum.value = String(curLeaveUnits);

    const pUsed = curPresentUnits * step;
    const lUsed = curLeaveUnits * step;
    const afterRemaining = Math.max(0, maxR - pUsed - lUsed);

    document.getElementById("pred-present-label").textContent =
      `${pUsed} periods (${(pUsed / 7).toFixed(1)} days)`;
    document.getElementById("pred-leave-label").textContent =
      `${lUsed} periods (${(lUsed / 7).toFixed(1)} days)`;

    document.getElementById("pred-sim-summary").innerHTML =
      `Scenario: <strong>+${pUsed} Present</strong> &amp; <strong>+${lUsed} Leave</strong> (${pUsed + lUsed} of ${maxR} remaining periods). Remaining after this scenario: <strong>${afterRemaining} periods</strong>.`;

    const condAtPoint = calc.conductedPeriods + pUsed + lUsed;
    const totalFinal = calc.totalFinalPeriods;

    const atPointWithOd =
      condAtPoint > 0 ? ((calc.attendedWithOd + pUsed) / condAtPoint) * 100 : null;
    const atPointWithoutOd =
      condAtPoint > 0 ? ((calc.attendedWithoutOd + pUsed) / condAtPoint) * 100 : null;

    const finalWithOd =
      totalFinal > 0
        ? ((calc.attendedWithOd + maxR - lUsed) / totalFinal) * 100
        : null;
    const finalWithoutOd =
      totalFinal > 0
        ? ((calc.attendedWithoutOd + maxR - lUsed) / totalFinal) * 100
        : null;

    const cards = [
      {
        title: "Prediction WITH OD",
        currentPct: calc.pctWithOd,
        atPointPct: atPointWithOd,
        finalPct: finalWithOd,
        atPointAttended: calc.attendedWithOd + pUsed,
        finalAttended: calc.attendedWithOd + maxR - lUsed,
      },
      {
        title: "Prediction WITHOUT OD",
        currentPct: calc.pctWithoutOd,
        atPointPct: atPointWithoutOd,
        finalPct: finalWithoutOd,
        atPointAttended: calc.attendedWithoutOd + pUsed,
        finalAttended: calc.attendedWithoutOd + maxR - lUsed,
      },
    ];

    document.getElementById("predictor-content").innerHTML = cards
      .map((c) => {
        const ptLevel = Calc.getStatusLevel(c.atPointPct);
        const fnLevel = Calc.getStatusLevel(c.finalPct);
        return `
          <div class="card">
            <div class="flex-row justify-between" style="margin-bottom:12px">
              <h3 class="card-title" style="margin:0">${esc(c.title)}</h3>
              <span class="pill pill-${c.finalPct === null ? "neutral" : c.finalPct >= 75 ? "green" : "red"}">
                ${c.finalPct === null ? "No Data" : c.finalPct >= 75 ? "Final >= 75%" : "Final < 75%"}
              </span>
            </div>

            <div class="grid-2" style="gap:10px; margin-bottom:12px">
              <div style="padding:10px 12px; border:1px solid var(--border); border-radius:12px">
                <div class="tooltip-hint">At That Point</div>
                <div class="stat-value text-${ptLevel}" style="font-size:1.5rem">${Calc.formatPct(c.atPointPct)}</div>
                <div class="tooltip-hint">${c.atPointAttended} / ${condAtPoint} periods</div>
              </div>
              <div style="padding:10px 12px; border:1px solid var(--border); border-radius:12px">
                <div class="tooltip-hint">Final Semester (if present after)</div>
                <div class="stat-value text-${fnLevel}" style="font-size:1.5rem">${Calc.formatPct(c.finalPct)}</div>
                <div class="tooltip-hint">${c.finalAttended} / ${totalFinal} periods</div>
              </div>
            </div>

            <div class="progress-track" style="margin:10px 0 12px">
              <div class="progress-fill fill-${fnLevel}" style="width:${Math.min(100, c.finalPct || 0).toFixed(1)}%"></div>
              <div class="target-marker"></div>
            </div>

            <div style="font-size:0.84rem; display:grid; gap:6px">
              <div class="flex-row justify-between"><span>Current Attendance</span><strong>${Calc.formatPct(c.currentPct)}</strong></div>
              <div class="flex-row justify-between"><span>Remaining Working Days</span><strong>${calc.remainingWorkingDays} (${maxR}p)</strong></div>
            </div>
          </div>`;
      })
      .join("");
  }

  // 4. 75% ATTENDANCE GOAL
  function renderGoal() {
    const sections = [
      {
        title: "75% Goal — WITH OD",
        currentPct: calc.pctWithOd,
        g: calc.goalWithOd,
      },
      {
        title: "75% Goal — WITHOUT OD",
        currentPct: calc.pctWithoutOd,
        g: calc.goalWithoutOd,
      },
    ];

    document.getElementById("goal-content").innerHTML = sections
      .map(({ title, currentPct, g }) => {
        let bannerClass = "alert-success";
        let headline = "";
        if (calc.conductedPeriods === 0 && calc.remainingPeriods === 0) {
          bannerClass = "alert-info";
          headline = "Configure semester dates and working days in Settings to calculate your 75% goal.";
        } else if (!g.achievable) {
          bannerClass = "alert-error";
          headline = `Achieving 75% is not possible under current rules (${g.requiredPeriods} periods required, only ${g.remainingPeriods} remaining).`;
        } else if (g.requiredPeriods === 0) {
          bannerClass = "alert-success";
          headline = `You already meet the 75% target! You can safely miss up to ${g.maxMissableDays} full working days (${g.maxMissablePeriods} periods).`;
        } else {
          bannerClass = "alert-warn";
          headline = `You must attend at least <strong>${g.minFullDays} full working days</strong> out of the remaining <strong>${g.remainingWorkingDays} days</strong> to reach 75% attendance.`;
        }

        return `
          <div class="card">
            <h3 class="card-title">${esc(title)}</h3>
            <div class="alert ${bannerClass}">${headline}</div>
            <div style="font-size:0.86rem; display:grid; gap:8px">
              <div class="flex-row justify-between"><span>Current Attendance</span><strong>${Calc.formatPct(currentPct)}</strong></div>
              <div class="flex-row justify-between"><span>Target Attendance</span><strong>75.00%</strong></div>
              <div class="flex-row justify-between"><span>Remaining Working Days</span><strong>${g.remainingWorkingDays}</strong></div>
              <div class="flex-row justify-between"><span>Remaining Periods</span><strong>${g.remainingPeriods}</strong></div>
              <div class="flex-row justify-between"><span>Minimum Additional Periods Required</span><strong>${g.requiredPeriods}</strong></div>
              <div class="flex-row justify-between"><span>Minimum Full Days Required (7 periods/day)</span><strong>${g.minFullDays}</strong></div>
              <div class="flex-row justify-between"><span>Maximum Days That Can Be Missed</span><strong>${g.achievable ? g.maxMissableDays : 0} days (${g.maxMissablePeriods} periods)</strong></div>
              <div class="flex-row justify-between"><span>Remaining Attendance Margin</span><strong class="${g.marginPeriods >= 0 ? "text-green" : "text-red"}">${g.marginPeriods >= 0 ? `+${g.marginPeriods}` : g.marginPeriods} periods</strong></div>
              <div class="flex-row justify-between"><span>75% Goal Achievable</span><strong>${g.achievable ? "Yes" : "No"}</strong></div>
            </div>
          </div>`;
      })
      .join("");
  }

  // 5. ON DUTY MANAGER
  function renderOd() {
    const entries = (state.odEntries || []).slice().sort((a, b) => b.date.localeCompare(a.date));
    let approved = 0, pending = 0, rejected = 0;
    entries.forEach((e) => {
      const p = Number(e.periodsCovered) || 0;
      if (e.status === "approved") approved += p;
      else if (e.status === "pending") pending += p;
      else if (e.status === "rejected") rejected += p;
    });

    document.getElementById("od-summary").innerHTML = `
      <div style="display:grid; gap:10px; font-size:0.86rem">
        <div class="flex-row justify-between"><span>Approved OD Periods (counted in WITH OD)</span><span class="pill pill-green">${approved} periods</span></div>
        <div class="flex-row justify-between"><span>Pending OD Periods (excluded until approved)</span><span class="pill pill-orange">${pending} periods</span></div>
        <div class="flex-row justify-between"><span>Rejected OD Periods (counted as absent)</span><span class="pill pill-red">${rejected} periods</span></div>
      </div>
      <div class="alert alert-info" style="margin-top:14px; margin-bottom:0">
        Approved OD counts in <strong>WITH OD</strong> only. Duplicate/overlapping OD exceeding 7 periods on the same date is prevented automatically.
      </div>`;

    const tbody = document.getElementById("od-tbody");
    const emptyEl = document.getElementById("od-empty");
    tbody.innerHTML = "";

    if (entries.length === 0) {
      emptyEl.classList.remove("hidden");
      return;
    }
    emptyEl.classList.add("hidden");

    entries.forEach((entry) => {
      const tr = document.createElement("tr");
      const statusCls =
        entry.status === "approved"
          ? "pill-green"
          : entry.status === "pending"
            ? "pill-orange"
            : "pill-red";

      tr.innerHTML = `
        <td data-label="Date">${esc(entry.date)}</td>
        <td data-label="Periods">${esc(entry.periodsCovered)} / 7</td>
        <td data-label="Reason">${esc(entry.reason)}</td>
        <td data-label="Event">${esc(entry.description || "—")}</td>
        <td data-label="Status"><span class="pill ${statusCls}" style="text-transform:capitalize">${esc(entry.status)}</span></td>
        <td data-label="Actions" class="no-print"></td>`;

      const actionTd = tr.lastElementChild;
      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "btn btn-secondary btn-sm";
      editBtn.textContent = "Edit";
      editBtn.style.marginRight = "6px";
      editBtn.addEventListener("click", () => {
        document.getElementById("od-edit-id").value = entry.id;
        document.getElementById("od-date").value = entry.date;
        document.getElementById("od-periods").value = String(entry.periodsCovered);
        document.getElementById("od-reason").value = entry.reason;
        document.getElementById("od-desc").value = entry.description || "";
        document.getElementById("od-status").value = entry.status;
        document.getElementById("od-form-title").textContent = "Edit On Duty (OD) Entry";
        document.getElementById("od-cancel-btn").classList.remove("hidden");
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-danger btn-sm";
      delBtn.textContent = "Delete";
      delBtn.addEventListener("click", async () => {
        const ok = await showConfirm("Delete OD Entry", `Delete OD entry on ${entry.date}?`);
        if (!ok) return;
        state.odEntries = state.odEntries.filter((x) => x.id !== entry.id);
        persistAndRender();
      });

      actionTd.append(editBtn, delBtn);

      // Swipe left on mobile OD row to delete
      tr.className = "od-swipe-row";
      let odStartX = null;
      let odStartY = null;
      let odDragging = false;
      tr.addEventListener("touchstart", (ev) => {
        if (!mobileLayout.matches || ev.touches.length !== 1) return;
        if (ev.target && ev.target.closest("button")) return;
        odStartX = ev.touches[0].clientX;
        odStartY = ev.touches[0].clientY;
        odDragging = false;
      }, { passive: true });
      tr.addEventListener("touchmove", (ev) => {
        if (odStartX === null || !ev.touches.length) return;
        const dx = ev.touches[0].clientX - odStartX;
        const dy = ev.touches[0].clientY - odStartY;
        if (!odDragging && Math.abs(dy) > Math.abs(dx)) {
          odStartX = null;
          return;
        }
        if (dx < -8) {
          odDragging = true;
          tr.classList.add("is-swiping");
          tr.style.transform = `translate3d(${Math.max(-130, dx)}px, 0, 0)`;
        }
      }, { passive: true });
      tr.addEventListener("touchend", (ev) => {
        if (odStartX === null || !ev.changedTouches.length) return;
        const dx = ev.changedTouches[0].clientX - odStartX;
        odStartX = null;
        tr.classList.remove("is-swiping");
        if (odDragging && dx <= -92) {
          Haptics?.medium();
          tr.classList.add("is-swipe-deleting");
          window.setTimeout(() => {
            state.odEntries = state.odEntries.filter((x) => x.id !== entry.id);
            persistAndRender();
          }, 210);
        } else {
          tr.style.transform = "";
        }
      }, { passive: true });

      tbody.appendChild(tr);
    });
  }

  // 6. ATTENDANCE HISTORY
  function renderHistory() {
    const filter = document.getElementById("history-filter").value;
    const search = document.getElementById("history-search").value.trim().toLowerCase();
    const tbody = document.getElementById("history-tbody");
    const emptyEl = document.getElementById("history-empty");
    const futureBar = document.getElementById("future-history-bar");
    const futureBtn = document.getElementById("toggle-future-history");
    tbody.innerHTML = "";

    const dates = Object.keys(calc.dayMap).sort();
    const allFiltered = dates
      .map((d) => calc.dayMap[d])
      .filter((b) => {
        if (filter !== "all" && b.status !== filter) return false;
        if (search) {
          const note = ((state.dailyAttendance[b.dateStr] && state.dailyAttendance[b.dateStr].note) || "").toLowerCase();
          return b.dateStr.includes(search) || b.reason.toLowerCase().includes(search) || note.includes(search);
        }
        return true;
      });

    const pastRows = allFiltered.filter((b) => b.dateStr <= calc.todayStr);
    const futureRows = allFiltered.filter((b) => b.dateStr > calc.todayStr);

    if (futureRows.length > 0) {
      futureBar.classList.remove("hidden");
      futureBtn.innerHTML = showFutureHistory
        ? `&#9662; Hide Future Dates (${futureRows.length})`
        : `&#9656; Show Future Dates (${futureRows.length})`;
    } else {
      futureBar.classList.add("hidden");
    }

    const visibleRows = showFutureHistory ? [...pastRows, ...futureRows] : pastRows;

    if (visibleRows.length === 0) {
      emptyEl.classList.remove("hidden");
      return;
    }
    emptyEl.classList.add("hidden");

    visibleRows.forEach((b) => {
      const tr = document.createElement("tr");
      tr.className = "clickable-row";
      const note = (state.dailyAttendance[b.dateStr] && state.dailyAttendance[b.dateStr].note) || "—";
      const pillCls =
        b.status === "present"
          ? "pill-green"
          : b.status === "partial"
            ? "pill-orange"
            : b.status === "absent"
              ? "pill-red"
              : b.status === "od"
                ? "pill-info"
                : "pill-neutral";

      tr.innerHTML = `
        <td data-label="Date"><strong>${esc(b.dateStr)}</strong></td>
        <td data-label="Day Type">${esc(b.isWorking ? "Working" : b.reason)}</td>
        <td data-label="Present">${b.regPresent}</td>
        <td data-label="Approved OD">${b.approvedOd}</td>
        <td data-label="Absent">${b.absent}</td>
        <td data-label="Marked / 7">${b.isWorking ? `${b.marked} / 7` : "—"}</td>
        <td data-label="Status"><span class="pill ${pillCls}" style="text-transform:capitalize">${esc(b.status.replace("_", " "))}</span></td>
        <td data-label="Notes">${esc(note)}</td>`;

      tr.addEventListener("click", () => openDayModal(b.dateStr));
      tbody.appendChild(tr);
    });
  }

  // 7. PERIOD INSIGHTS
  function renderInsights() {
    const pStats = Array.from({ length: 7 }, () => ({ attended: 0, total: 0 }));
    const wNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const wStats = Array.from({ length: 7 }, () => ({ attended: 0, total: 0 }));

    Object.keys(calc.dayMap).forEach((d) => {
      const b = calc.dayMap[d];
      if (!b.isWorking || b.marked === 0) return;

      const dayIdx = Calc.parseDateStr(d).getDay();
      wStats[dayIdx].attended += b.regPresent + b.approvedOd;
      wStats[dayIdx].total += b.marked;

      b.periods.forEach((st, idx) => {
        if (st === "present" || st === "od") {
          pStats[idx].attended++;
          pStats[idx].total++;
        } else if (st === "absent") {
          pStats[idx].total++;
        }
      });
    });

    document.getElementById("insights-periods").innerHTML = pStats
      .map((p, idx) => {
        const pct = p.total > 0 ? (p.attended / p.total) * 100 : null;
        const lvl = Calc.getStatusLevel(pct);
        return `
          <div style="margin-bottom:10px">
            <div class="flex-row justify-between" style="font-size:0.82rem">
              <span>Period ${idx + 1}</span>
              <strong>${p.total > 0 ? `${p.attended}/${p.total} (${pct.toFixed(1)}%)` : "N/A"}</strong>
            </div>
            <div class="progress-track" style="margin-top:4px">
              <div class="progress-fill fill-${lvl}" style="width:${pct ? pct.toFixed(1) : 0}%"></div>
            </div>
          </div>`;
      })
      .join("");

    const safeSkipWithOd =
      calc.conductedPeriods > 0
        ? Math.max(0, Math.floor(calc.attendedWithOd / 0.75) - calc.conductedPeriods)
        : 0;

    const weekdayHtml = wStats
      .map((w, idx) => {
        if (w.total === 0) return "";
        const pct = (w.attended / w.total) * 100;
        const lvl = Calc.getStatusLevel(pct);
        return `
          <div style="margin-bottom:10px">
            <div class="flex-row justify-between" style="font-size:0.82rem">
              <span>${wNames[idx]}</span>
              <strong>${w.attended}/${w.total} (${pct.toFixed(1)}%)</strong>
            </div>
            <div class="progress-track" style="margin-top:4px">
              <div class="progress-fill fill-${lvl}" style="width:${pct.toFixed(1)}%"></div>
            </div>
          </div>`;
      })
      .filter(Boolean)
      .join("");

    document.getElementById("insights-weekdays").innerHTML = `
      <div class="alert ${safeSkipWithOd > 0 ? "alert-success" : "alert-warn"}" style="margin-bottom:14px">
        <strong>Current Safe-Skip Buffer (Right Now):</strong> ${
          calc.conductedPeriods === 0
            ? "Mark some attendance first to calculate your safe-skip buffer."
            : safeSkipWithOd > 0
              ? `You can miss up to <strong>${safeSkipWithOd} periods</strong> (${(safeSkipWithOd / 7).toFixed(1)} days) right now and stay at or above 75%.`
              : "You have 0 safe-skip buffer right now — attend upcoming periods to build a cushion."
        }
      </div>
      ${weekdayHtml || '<div class="tooltip-hint">No conducted weekday data logged yet.</div>'}`;
  }

  function renderAll() {
    renderOverview();
    renderCalendar();
    renderPredictor();
    renderGoal();
    renderOd();
    renderHistory();
    renderInsights();
  }

  // Event Wiring
  function bindPlanner() {
    const dialog = document.getElementById("planner");
    const view = document.getElementById("planner-view");
    const image = document.getElementById("planner-image");
    const captions = ["January–February 2027", "March–April 2027", "May 2027 & July term start"];
    const previous = document.getElementById("planner-prev");
    const next = document.getElementById("planner-next");
    const minus = document.getElementById("planner-minus");
    const plus = document.getElementById("planner-plus");
    const fit = document.getElementById("planner-fit");
    let page = 0;
    let zoom = 1;

    function resize(scale) {
      const ratio = scale / zoom;
      const x = (view.scrollLeft + view.clientWidth / 2) * ratio;
      const y = (view.scrollTop + view.clientHeight / 2) * ratio;
      zoom = scale;
      const size = zoom * 100 + "%";
      image.style.width = size;
      image.style.height = size;
      fit.textContent = size;
      view.scrollTo(x - view.clientWidth / 2, y - view.clientHeight / 2);
      minus.disabled = zoom === 1;
      plus.disabled = zoom === 5;
    }

    function showPage(index) {
      if (index < 0 || index >= captions.length) return;
      page = index;
      image.alt = "NICHE S4 and S6 academic planner, " + captions[page];
      image.src = "assets/planner-2027-" + (page + 1) + ".png";
      document.getElementById("planner-caption").textContent =
        captions[page] + " · " + (page + 1) + " of " + captions.length;
      previous.disabled = page === 0;
      next.disabled = page === captions.length - 1;
      resize(1);
    }

    document.getElementById("open-planner").onclick = () => {
      dialog.showModal();
      showPage(calYear === 2027 ? Math.min(2, Math.floor(calMonth / 2)) : 0);
    };
    previous.onclick = () => showPage(page - 1);
    next.onclick = () => showPage(page + 1);
    minus.onclick = () => resize(zoom - 1);
    plus.onclick = () => resize(zoom + 1);
    fit.onclick = () => resize(1);
    let start;
    view.addEventListener("touchstart", event => {
      start = zoom === 1 && event.touches.length === 1 ? event.touches[0] : null;
    }, { passive: true });
    view.addEventListener("touchend", event => {
      if (!start) return;
      const end = event.changedTouches[0];
      const dx = end.clientX - start.clientX;
      const dy = end.clientY - start.clientY;
      start = null;
      if (Math.abs(dx) > 45 && Math.abs(dx) > 2 * Math.abs(dy)) {
        showPage(page + (dx < 0 ? 1 : -1));
      }
    }, { passive: true });
    document.getElementById("planner-close").onclick = () => dialog.close();
    dialog.onclick = event => {
      if (event.target !== dialog) return;
      const box = dialog.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right ||
          event.clientY < box.top || event.clientY > box.bottom) dialog.close();
    };
    mobileLayout.addEventListener("change", () => {
      if (!mobileLayout.matches && dialog.open) dialog.close();
    });
  }

  function bindEvents() {
    bindPlanner();
    // Tabs + sliding pill indicator with squash & stretch
    const tabIndicator = document.querySelector(".nav-tab-indicator");
    function moveTabIndicator(targetBtn, animate = false) {
      if (!tabIndicator || !targetBtn) return;
      tabIndicator.style.width = `${targetBtn.offsetWidth}px`;
      tabIndicator.style.setProperty("--pill-x", `${targetBtn.offsetLeft}px`);
      tabIndicator.style.transform = `translateX(${targetBtn.offsetLeft}px)`;
      if (animate) {
        tabIndicator.classList.remove("is-squashing");
        void tabIndicator.offsetWidth;
        tabIndicator.classList.add("is-squashing");
        window.setTimeout(() => tabIndicator.classList.remove("is-squashing"), 360);
      }
    }

    const mobileDockIndicator = document.querySelector(".mobile-dock-indicator");
    const mobileDock = document.querySelector(".mobile-bottom-nav");
    let dockCollapseTimer = null;
    let dockPointerStartX = null;
    let ignoreNextDockClick = false;
    const primaryDockTabs = ["overview", "calendar", "details", "predictor", "goal"];

    function resetDockCollapseTimer() {
      if (!mobileDock || !mobileLayout.matches) return;
      mobileDock.classList.remove("is-collapsed");
      mobileDock.querySelectorAll(".mobile-dock-btn").forEach((btn) => { btn.tabIndex = 0; });
      requestAnimationFrame(() => {
        const active = mobileDock.querySelector(".mobile-dock-btn.active");
        if (active) moveMobileDockIndicator(active, false);
      });
      clearTimeout(dockCollapseTimer);
      if (window.matchMedia("(max-width: 768px)").matches) {
        dockCollapseTimer = window.setTimeout(() => {
          if (!window.matchMedia("(max-width: 768px)").matches) return;
          mobileDock.classList.add("is-collapsed");
          mobileDock.querySelectorAll(".mobile-dock-btn").forEach((btn) => {
            btn.tabIndex = btn.classList.contains("active") ? 0 : -1;
          });
          requestAnimationFrame(() => {
            const active = mobileDock.querySelector(".mobile-dock-btn.active");
            if (active) moveMobileDockIndicator(active, false);
          });
        }, 4000);
      }
    }

    function moveMobileDockIndicator(targetBtn, animate = false) {
      if (!mobileDockIndicator || !targetBtn) return;
      if (!targetBtn.offsetWidth) return;
      const nextX = targetBtn.offsetLeft;
      const previousX = Number(mobileDockIndicator.dataset.x ?? nextX);
      const previousWidth = Number(mobileDockIndicator.dataset.width ?? targetBtn.offsetWidth);
      mobileDockIndicator.dataset.x = String(nextX);
      mobileDockIndicator.dataset.width = String(targetBtn.offsetWidth);
      mobileDockIndicator.style.width = `${targetBtn.offsetWidth}px`;
      mobileDockIndicator.style.transform = `translate3d(${nextX}px,0,0)`;
      if (!animate || reduceAnimations() || !mobileDockIndicator.animate) return;
      const delta = nextX - previousX;
      const movingRight = delta > 0;
      const stretch = Math.min(2.8, 1 + Math.abs(delta) / Math.max(1, targetBtn.offsetWidth));
      mobileDockIndicator.style.transformOrigin = movingRight ? "right center" : "left center";
      mobileDockIndicator.animate([
        { transform: `translate3d(${previousX}px,0,0) scaleX(${previousWidth / targetBtn.offsetWidth})` },
        { offset: 0.24, transform: `translate3d(${nextX}px,0,0) scaleX(${stretch})` },
        { offset: 0.76, transform: `translate3d(${nextX}px,0,0) scaleX(0.94)` },
        { transform: `translate3d(${nextX}px,0,0) scaleX(1)` },
      ], { duration: 500, easing: "cubic-bezier(0.2,1,0.35,1)" });
    }

    // Move the bound controls and reports without recreating their state.
    function arrangeDashboard(event) {
      const mobile = mobileLayout.matches;
      const calendarCard = document.querySelector("#tab-calendar .cal-main-card");
      const bulkToggle = document.getElementById("bulk-toggle-btn");
      const bulkBar = document.getElementById("bulk-bar");
      if (mobile) {
        calendarCard.append(bulkToggle, bulkBar);
      } else {
        document.getElementById("desktop-bulk-actions").append(bulkToggle);
        calendarCard.before(bulkBar);
      }
      if (event) renderCalendar();
      const overview = document.getElementById("tab-overview");
      const details = document.getElementById("tab-details");
      const desktopActions = overview.querySelector(".overview-quick-actions");
      const mobileActions = overview.querySelector(".home-quick-actions");
      const present = document.getElementById("quick-present-btn");
      const absent = document.getElementById("quick-absent-btn");
      const edit = document.getElementById("quick-edit-btn");
      for (const button of [present, absent, edit]) button.classList.toggle("btn-sm", !mobile);
      present.classList.toggle("home-present-btn", mobile);
      absent.classList.toggle("home-absent-btn", mobile);
      present.textContent = mobile ? "Present" : "Mark Today Present (7/7)";
      absent.textContent = mobile ? "Absent" : "Mark Today Absent";
      edit.textContent = mobile ? "Edit" : "Edit 7 Periods";
      if (mobile) {
        mobileActions.prepend(present);
        mobileActions.querySelector(".home-secondary-actions").append(absent, edit);
      } else {
        desktopActions.append(present, absent, edit);
        closeMobileDrawer();
      }

      const charts = document.getElementById("overview-chart").closest(".grid-2");
      charts.classList.toggle("details-chart-grid", mobile);
      document.getElementById("overview-progress").previousElementSibling.textContent =
        mobile ? "Semester Progress & 75% Goal" : "Semester Progress & Quick Goal";
      const reports = [document.getElementById("overview-hero"), document.getElementById("overview-stats"), charts];
      if (mobile) details.querySelector(".details-extra-grid").before(...reports);
      else overview.append(...reports);

      const historyPanel = document.getElementById("tab-history");
      historyPanel.classList.toggle("tab-panel", !mobile);
      historyPanel.classList.toggle("details-data-section", mobile);
      historyPanel.classList.toggle("hidden", !mobile && activeTab !== "history");
      if (mobile) details.append(historyPanel);
      else document.getElementById("tab-insights").before(historyPanel);
      updateClock();
      if (mobile && event) renderOverview();
      const destination = mobile && activeTab === "history"
        ? "details" : !mobile && activeTab === "details" ? "overview" : activeTab;
      switchTab(destination, false);
    }

    const initialTab = document.querySelector('.nav-tab[aria-selected="true"]') || document.querySelector(".nav-tab.active");
    const initialDock = document.querySelector(".mobile-dock-btn.active");
    requestAnimationFrame(() => {
      moveTabIndicator(initialTab, false);
      moveMobileDockIndicator(initialDock, false);
    });
    window.addEventListener("resize", () => {
      if (mobileDock && !window.matchMedia("(max-width: 768px)").matches) {
        clearTimeout(dockCollapseTimer);
        mobileDock.classList.remove("is-collapsed");
        mobileDock.querySelectorAll(".mobile-dock-btn").forEach((btn) => { btn.tabIndex = 0; });
      } else if (mobileDock) {
        resetDockCollapseTimer();
      }
      const cur = document.querySelector('.nav-tab[aria-selected="true"]') || document.querySelector(".nav-tab.active");
      const curDock = document.querySelector(".mobile-dock-btn.active");
      moveTabIndicator(cur, false);
      moveMobileDockIndicator(curDock, false);
    });

    function switchTab(tabName, animatePill = true) {
      resetDockCollapseTimer();
      const tabChanged = tabName !== activeTab;
      activeTab = tabName;
      document.querySelector(".page-header.mobile-layout").classList.toggle("hidden", activeTab !== "overview");
      const viewTitle = document.getElementById("mobile-view-title");
      viewTitle.textContent = { predictor: "Predict", goal: "75% Tracker", details: "More", od: "More", insights: "More" }[activeTab] || "";
      viewTitle.classList.toggle("hidden", !viewTitle.textContent);
      let desktopBtn = null;
      document.querySelectorAll(".nav-tab").forEach((t) => {
        const isAct = t.dataset.tab === activeTab;
        t.classList.toggle("active", isAct);
        t.setAttribute("aria-selected", String(isAct));
        if (isAct) desktopBtn = t;
      });
      document.querySelectorAll("[data-mobile-tab]").forEach((m) => {
        m.classList.toggle("active", m.dataset.mobileTab === activeTab);
      });

      const dockMoreBtn = document.getElementById("mobile-dock-more");
      let activeDockBtn = document.querySelector(`.mobile-bottom-nav [data-mobile-tab="${activeTab}"]`);
      if (dockMoreBtn) {
        const isSecondary = !activeDockBtn;
        dockMoreBtn.classList.toggle("active", isSecondary);
        if (isSecondary) activeDockBtn = dockMoreBtn;
      }
      document.querySelectorAll(".mobile-bottom-nav .mobile-dock-btn").forEach((button) => {
        if (button.classList.contains("active")) button.setAttribute("aria-current", "page");
        else button.removeAttribute("aria-current");
      });

      if (desktopBtn) {
        moveTabIndicator(desktopBtn, animatePill);
        if (!mobileLayout.matches) desktopBtn.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
      if (activeDockBtn) {
        moveMobileDockIndicator(activeDockBtn, animatePill);
      }
      document.querySelectorAll(".tab-panel").forEach((panel) => {
        panel.classList.toggle("hidden", panel.id !== `tab-${activeTab}`);
      });
      const moreTabs = ["details", "od", "insights"];
      const moreSubnav = document.getElementById("more-subnav");
      if (moreSubnav) moreSubnav.classList.toggle("hidden", !mobileLayout.matches || !moreTabs.includes(activeTab));
      document.querySelectorAll("[data-more-tab]").forEach((button) => {
        const isCurrent = button.dataset.moreTab === activeTab;
        button.classList.toggle("active", isCurrent);
        if (isCurrent) button.setAttribute("aria-current", "page");
        else button.removeAttribute("aria-current");
      });
      if (tabChanged) Haptics?.selection();
      if (tabChanged && mobileLayout.matches) {
        const reduceMotion = reduceAnimations();
        window.scrollTo({ top: 0, behavior: "instant" });
        const targetPanel = document.getElementById("tab-" + activeTab);
        if (!reduceMotion && targetPanel) {
          targetPanel.classList.remove("is-morph-enter");
          void targetPanel.offsetWidth;
          targetPanel.classList.add("is-morph-enter");
        }
      }
    }

    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab, true));
    });
    document.querySelectorAll("[data-more-tab]").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.moreTab, true));
    });

    // Mobile drawer + bottom dock
    const mobileDrawer = document.getElementById("mobile-drawer");
    const mobileBackdrop = document.getElementById("mobile-drawer-backdrop");
    const mobileDrawerClose = document.getElementById("mobile-drawer-close");
    const mobileDockMore = document.getElementById("mobile-dock-more");
    const mobileSyncStatus = document.getElementById("mobile-sync-status");

    function openMobileDrawer() {
      if (!mobileDrawer || !mobileBackdrop) return;
      resetDockCollapseTimer();
      document.querySelectorAll(".mobile-drawer-item[data-mobile-tab]").forEach((item) => {
        item.classList.toggle("active", item.dataset.mobileTab === activeTab);
      });
      if (mobileSyncStatus) {
        const mainSync = document.getElementById("sync-status");
        mobileSyncStatus.textContent = mainSync ? mainSync.textContent : "Synced";
      }
      mobileDrawer.classList.remove("hidden");
      mobileBackdrop.classList.remove("hidden");
      requestAnimationFrame(() => {
        mobileDrawer.classList.add("is-open");
        mobileBackdrop.classList.add("is-open");
      });
      mobileDrawer.setAttribute("aria-hidden", "false");
      if (mobileDockMore) mobileDockMore.setAttribute("aria-expanded", "true");
    }

    function closeMobileDrawer() {
      if (!mobileDrawer || !mobileBackdrop) return;
      mobileDrawer.classList.remove("is-open");
      mobileBackdrop.classList.remove("is-open");
      mobileDrawer.setAttribute("aria-hidden", "true");
      if (mobileDockMore) mobileDockMore.setAttribute("aria-expanded", "false");
      window.setTimeout(() => {
        if (!mobileDrawer.classList.contains("is-open")) {
          mobileDrawer.classList.add("hidden");
          mobileBackdrop.classList.add("hidden");
        }
      }, 280);
    }

    window.bindProfileSettings(currentStudent, state, persistAndRender, mobileLayout);
    if (mobileDockMore) mobileDockMore.addEventListener("click", () => {
      if (ignoreNextDockClick) { ignoreNextDockClick = false; return; }
      if (mobileDock && mobileDock.classList.contains("is-collapsed")) {
        resetDockCollapseTimer();
        return;
      }
      openMobileDrawer();
    });

    if (mobileDock) {
      // Keep the pill aligned while the five columns expand from the center.
      if (window.ResizeObserver) {
        new ResizeObserver(() => {
          if (mobileLayout.matches && !mobileDock.classList.contains("is-collapsed")) {
            moveMobileDockIndicator(mobileDock.querySelector(".mobile-dock-btn.active"));
          }
        }).observe(mobileDock);
      }
      mobileDock.addEventListener("pointerdown", (event) => {
        if (mobileDock.classList.contains("is-collapsed")) {
          ignoreNextDockClick = true;
          dockPointerStartX = null;
          resetDockCollapseTimer();
          return;
        }
        ignoreNextDockClick = false;
        dockPointerStartX = event.clientX;
        resetDockCollapseTimer();
      });
      const finishDockGesture = (event) => {
        if (ignoreNextDockClick) window.setTimeout(() => { ignoreNextDockClick = false; }, 300);
        if (dockPointerStartX === null) return;
        const deltaX = event.clientX - dockPointerStartX;
        dockPointerStartX = null;
        if (Math.abs(deltaX) < 42) return;
        ignoreNextDockClick = true;
        window.setTimeout(() => { ignoreNextDockClick = false; }, 0);
        const route = ["overview", "calendar", "details", "predictor", "goal"];
        const routeIndex = Math.max(0, route.indexOf(activeTab) < 0 ? 2 : route.indexOf(activeTab));
        // Swipe left -> left tab (-1), swipe right -> right tab (+1)
        const nextIndex = Math.max(0, Math.min(route.length - 1, routeIndex + (deltaX < 0 ? -1 : 1)));
        switchTab(route[nextIndex], true);
      };
      mobileDock.addEventListener("pointerup", finishDockGesture);
      window.addEventListener("pointerup", finishDockGesture);
      mobileDock.addEventListener("pointercancel", () => {
        dockPointerStartX = null;
        ignoreNextDockClick = false;
      });
      mobileDock.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        const routeIndex = Math.max(0, primaryDockTabs.indexOf(activeTab) < 0 ? 2 : primaryDockTabs.indexOf(activeTab));
        const nextIndex = Math.max(0, Math.min(primaryDockTabs.length - 1, routeIndex + (event.key === "ArrowRight" ? 1 : -1)));
        switchTab(primaryDockTabs[nextIndex], true);
        document.querySelector(`.mobile-bottom-nav [data-mobile-tab="${primaryDockTabs[nextIndex]}"]`)?.focus();
      });
    }

    // Swipe anywhere on the mobile app screen to change tabs + edge-back + rubber-banding
    const mainContainer = document.querySelector("main.container");
    if (mainContainer) {
      let swipeStartX = null;
      let swipeStartY = null;
      let swipeStartTime = 0;
      let swipeBlocked = false;
      let isEdgeSwipe = false;
      let rubberPullY = 0;
      let rubberMode = null;
      const blockedSelector =
        'input, textarea, select, button, .table-wrap, .tt-editor-wrap, .nav-tabs, .mobile-bottom-nav, .mobile-drawer, .timetable-sheet, dialog';

      mainContainer.addEventListener("touchstart", (event) => {
        if (!mobileLayout.matches || event.touches.length !== 1) {
          swipeStartX = null;
          return;
        }
        const touch = event.touches[0];
        const openDialog = document.querySelector("dialog[open]");
        const openDrawer = mobileDrawer && mobileDrawer.classList.contains("is-open");
        const openSheet = document.getElementById("timetable-sheet")?.classList.contains("is-open");
        isEdgeSwipe = touch.clientX <= 26;
        swipeBlocked = Boolean(
          openDialog || openDrawer || openSheet || (event.target && event.target.closest(blockedSelector))
        );
        swipeStartX = touch.clientX;
        swipeStartY = touch.clientY;
        swipeStartTime = performance.now();
        rubberPullY = 0;
        rubberMode = null;
      }, { passive: true });

      mainContainer.addEventListener("touchmove", (event) => {
        if (!mobileLayout.matches || swipeStartY === null || event.touches.length !== 1) return;
        const touch = event.touches[0];
        const dy = touch.clientY - swipeStartY;
        const dx = touch.clientX - swipeStartX;
        if (Math.abs(dy) <= Math.abs(dx)) return;

        const atTop = window.scrollY <= 0;
        const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
        if ((atTop && dy > 6) || (atBottom && dy < -6)) {
          rubberMode = atTop && dy > 6 ? "top" : "bottom";
          const damped = (dy * 0.28) / (1 + Math.abs(dy) / 260);
          rubberPullY = Math.max(-52, Math.min(52, damped));
          mainContainer.classList.add("is-rubber-pulling");
          mainContainer.style.setProperty("--rubber-y", `${rubberPullY.toFixed(1)}px`);
        }
      }, { passive: true });

      mainContainer.addEventListener("touchend", (event) => {
        if (rubberMode) {
          mainContainer.classList.remove("is-rubber-pulling");
          mainContainer.style.setProperty("--rubber-y", "0px");
          rubberMode = null;
          rubberPullY = 0;
        }
        if (!mobileLayout.matches || swipeStartX === null || !event.changedTouches.length) {
          swipeStartX = null;
          return;
        }
        const dx = event.changedTouches[0].clientX - swipeStartX;
        const dy = event.changedTouches[0].clientY - swipeStartY;
        swipeStartX = null;
        swipeStartY = null;

        // Screen-edge swipe back gesture
        if (isEdgeSwipe && dx > 64 && Math.abs(dx) > Math.abs(dy) * 1.3) {
          isEdgeSwipe = false;
          if (typeof window.attendFlowBack === "function" && window.attendFlowBack()) {
            Haptics?.light();
            return;
          }
          if (activeTab !== "overview") {
            Haptics?.light();
            switchTab("overview", true);
            return;
          }
        }
        if (swipeBlocked) return;
        if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
        const routeIndex = Math.max(
          0,
          primaryDockTabs.indexOf(activeTab) < 0 ? 2 : primaryDockTabs.indexOf(activeTab)
        );
        // Swipe left -> left tab (-1), swipe right -> right tab (+1)
        const nextIndex = Math.max(
          0,
          Math.min(primaryDockTabs.length - 1, routeIndex + (dx < 0 ? -1 : 1))
        );
        if (nextIndex !== routeIndex) {
          Haptics?.selection();
          switchTab(primaryDockTabs[nextIndex], true);
          resetDockCollapseTimer();
        }
      }, { passive: true });
    }
    if (mobileLayout.matches) arrangeDashboard();
    mobileLayout.addEventListener("change", arrangeDashboard);
    if (mobileDrawerClose) mobileDrawerClose.addEventListener("click", closeMobileDrawer);
    window.attendFlowBack = () => {
      const dialog = document.querySelector("dialog[open]");
      if (dialog) {
        if (dialog === dayDialog) closeDayDialog();
        else if (dialog.requestClose) dialog.requestClose();
        else if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
      } else if (mobileDrawer.classList.contains("is-open")) closeMobileDrawer();
      else if (bulkMode && activeTab === "calendar") document.getElementById("bulk-toggle-btn").click();
      else if (activeTab !== "overview") switchTab("overview");
      else return false;
      return true;
    };
    if (mobileBackdrop) mobileBackdrop.addEventListener("click", closeMobileDrawer);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && mobileDrawer && mobileDrawer.classList.contains("is-open")) {
        closeMobileDrawer();
      }
    });

    document.querySelectorAll("[data-mobile-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.closest(".mobile-bottom-nav") && ignoreNextDockClick) {
          ignoreNextDockClick = false;
          return;
        }
        if (btn.closest(".mobile-bottom-nav") && mobileDock && mobileDock.classList.contains("is-collapsed")) {
          resetDockCollapseTimer();
          return;
        }
        switchTab(btn.dataset.mobileTab, true);
        closeMobileDrawer();
      });
    });

    const mobileResetBtn = document.getElementById("mobile-reset-btn");
    const mobileSignoutBtn = document.getElementById("mobile-signout-btn");
    if (mobileResetBtn) {
      mobileResetBtn.addEventListener("click", () => {
        closeMobileDrawer();
        document.getElementById("reset-attendance-btn").click();
      });
    }
    if (mobileSignoutBtn) {
      mobileSignoutBtn.addEventListener("click", () => {
        closeMobileDrawer();
        document.getElementById("signout-btn").click();
      });
    }

    // Sign out
    document.getElementById("signout-btn").addEventListener("click", () => {
      localStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(KEEP_SIGNED_IN_KEY);
      window.location.replace("index.html");
    });

    // Reset all attendance data (requires typing RESET)
    const resetDialog = document.getElementById("reset-modal");
    const resetInput = document.getElementById("reset-confirm-input");
    const resetOkBtn = document.getElementById("reset-modal-ok");

    document.getElementById("reset-attendance-btn").addEventListener("click", () => {
      resetInput.value = "";
      resetOkBtn.disabled = true;
      resetDialog.showModal();
      resetInput.focus();
    });

    resetInput.addEventListener("input", () => {
      resetOkBtn.disabled = resetInput.value.trim() !== "RESET";
    });

    document.getElementById("reset-modal-cancel").addEventListener("click", () => {
      resetDialog.close();
    });

    resetOkBtn.addEventListener("click", () => {
      if (resetInput.value.trim() !== "RESET") return;
      state.dailyAttendance = {};
      state.odEntries = [];
      resetDialog.close();
      persistAndRender();
      showNotice("All attendance data has been reset.");
    });

    // Overview quick actions
    document.getElementById("today-period-strip").addEventListener("click", (event) => {
      const button = event.target.closest("[data-home-period]");
      if (!button) return;
      Haptics?.selection();
      const index = Number(button.dataset.homePeriod);
      const date = calc.todayStr;
      const day = state.dailyAttendance[date] || {};
      const periods = Array.isArray(day.periods) ? day.periods.slice(0, 7) : Array(7).fill("not_marked");
      while (periods.length < 7) periods.push("not_marked");
      periods[index] = nextPeriodStatus(periods[index]);
      lastPoppedPeriod = index;
      if (periods.every((period) => period === "not_marked") && !day.note) {
        delete state.dailyAttendance[date];
      } else {
        state.dailyAttendance[date] = { ...day, periods };
      }
      persistAndRender();
    });

    // Velocity-driven pan-to-dismiss for bottom sheets (#mobile-drawer & #timetable-sheet)
    function attachSheetPanDismiss(sheetEl, closeFn) {
      if (!sheetEl) return;
      let startY = null;
      let startTime = 0;
      let currentDy = 0;
      sheetEl.addEventListener("touchstart", (ev) => {
        if (!sheetEl.classList.contains("is-open") || ev.touches.length !== 1) return;
        if (sheetEl.scrollTop > 0) return;
        startY = ev.touches[0].clientY;
        startTime = performance.now();
        currentDy = 0;
      }, { passive: true });
      sheetEl.addEventListener("touchmove", (ev) => {
        if (startY === null || !ev.touches.length) return;
        const dy = ev.touches[0].clientY - startY;
        if (dy > 0) {
          currentDy = dy;
          sheetEl.classList.add("is-dragging");
          sheetEl.style.transform = `translateY(${dy.toFixed(1)}px)`;
        }
      }, { passive: true });
      sheetEl.addEventListener("touchend", () => {
        if (startY === null) return;
        const dt = Math.max(1, performance.now() - startTime);
        const vy = currentDy / dt;
        sheetEl.classList.remove("is-dragging");
        sheetEl.style.transform = "";
        startY = null;
        if (currentDy > 90 || vy > 0.45) {
          Haptics?.light();
          closeFn();
        }
        currentDy = 0;
      }, { passive: true });
    }
    attachSheetPanDismiss(mobileDrawer, closeMobileDrawer);

    // Long-press Home navigation button to open Class Timetable bottom sheet
    const ttSheet = document.getElementById("timetable-sheet");
    const ttBackdrop = document.getElementById("timetable-sheet-backdrop");
    const ttClose = document.getElementById("timetable-sheet-close");
    const ttBody = document.getElementById("timetable-sheet-body");
    const ttMeta = document.getElementById("timetable-sheet-meta");
    const homeDockBtn = document.querySelector('.mobile-bottom-nav [data-mobile-tab="overview"]');

    function renderTimetableSheet() {
      if (!ttBody || !ttMeta) return;
      if (!TT || !TT.hasAnySubject(activeTimetable)) {
        ttMeta.textContent = "";
        ttBody.innerHTML = '<div class="tt-empty">Timetable not configured yet. Ask your admin to upload the class timetable.</div>';
        return;
      }
      const effDate = activeTimetable.effectiveDate || "";
      ttMeta.textContent = effDate ? `Effective from ${effDate}` : (activeTimetable.title || "");
      const todayKey = TT.getDayKey(calc.todayStr);
      const rows = TT.DAYS;
      const headCols = Array.from({ length: 7 }, (_, i) => `<th>P${i + 1}</th>`).join("");
      const bodyRows = rows.map((d) => {
        const list = activeTimetable.schedule[d.key] || [];
        const isToday = d.key === todayKey;
        const cells = Array.from({ length: 7 }, (_, i) => {
          const val = String(list[i] ?? "").trim();
          return `<td title="${esc(val)}">${esc(TT.abbreviate(val, 6) || "—")}</td>`;
        }).join("");
        return `<tr class="${isToday ? "is-today" : ""}"><td>${d.label}</td>${cells}</tr>`;
      }).join("");
      ttBody.innerHTML = `<table class="tt-table"><thead><tr><th></th>${headCols}</tr></thead><tbody>${bodyRows}</tbody></table>`;
    }

    function openTimetableSheet() {
      if (!ttSheet || !ttBackdrop) return;
      closeMobileDrawer();
      renderTimetableSheet();
      ttSheet.classList.remove("hidden");
      ttBackdrop.classList.remove("hidden");
      requestAnimationFrame(() => {
        ttSheet.classList.add("is-open");
        ttBackdrop.classList.add("is-open");
      });
      ttSheet.setAttribute("aria-hidden", "false");
      if (navigator.vibrate) {
        try { navigator.vibrate(18); } catch { /* ignore */ }
      }
    }

    function closeTimetableSheet() {
      if (!ttSheet || !ttBackdrop) return;
      ttSheet.classList.remove("is-open");
      ttBackdrop.classList.remove("is-open");
      ttSheet.setAttribute("aria-hidden", "true");
      setTimeout(() => {
        if (!ttSheet.classList.contains("is-open")) {
          ttSheet.classList.add("hidden");
          ttBackdrop.classList.add("hidden");
        }
      }, 280);
    }

    if (ttClose) ttClose.addEventListener("click", closeTimetableSheet);
    if (ttBackdrop) ttBackdrop.addEventListener("click", closeTimetableSheet);
    attachSheetPanDismiss(ttSheet, closeTimetableSheet);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && ttSheet && ttSheet.classList.contains("is-open")) {
        closeTimetableSheet();
      }
    });

    if (homeDockBtn) {
      let pressTimer = null;
      let longPressFired = false;
      const clearPress = () => {
        if (pressTimer) {
          clearTimeout(pressTimer);
          pressTimer = null;
        }
      };
      homeDockBtn.addEventListener("pointerdown", () => {
        longPressFired = false;
        clearPress();
        pressTimer = setTimeout(() => {
          longPressFired = true;
          Haptics?.medium();
          openTimetableSheet();
        }, 450);
      });
      homeDockBtn.addEventListener("pointerup", clearPress);
      homeDockBtn.addEventListener("pointerleave", clearPress);
      homeDockBtn.addEventListener("pointercancel", clearPress);
      homeDockBtn.addEventListener("contextmenu", (e) => {
        if (mobileLayout.matches) e.preventDefault();
      });
      homeDockBtn.addEventListener("click", (e) => {
        if (longPressFired) {
          longPressFired = false;
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      }, true);
    }

    document.getElementById("quick-present-btn").addEventListener("click", () => {
      Haptics?.success();
      const d = calc.todayStr;
      state.dailyAttendance[d] = {
        ...(state.dailyAttendance[d] || {}),
        periods: Array(7).fill("present"),
      };
      persistAndRender();
    });
    document.getElementById("quick-absent-btn").addEventListener("click", () => {
      Haptics?.medium();
      const d = calc.todayStr;
      state.dailyAttendance[d] = {
        ...(state.dailyAttendance[d] || {}),
        periods: Array(7).fill("absent"),
      };
      persistAndRender();
    });
    document.getElementById("quick-edit-btn").addEventListener("click", () => {
      Haptics?.light();
      openDayModal(calc.todayStr);
    });

    // Calendar navigation & bulk mode
    document.getElementById("cal-prev").addEventListener("click", () => {
      calMonth--;
      if (calMonth < 0) { calMonth = 11; calYear--; }
      renderCalendar();
    });
    document.getElementById("cal-next").addEventListener("click", () => {
      calMonth++;
      if (calMonth > 11) { calMonth = 0; calYear++; }
      renderCalendar();
    });
    function showCurrentMonth() {
      const now = new Date();
      calYear = now.getFullYear();
      calMonth = now.getMonth();
      renderCalendar();
    }
    document.getElementById("cal-today").addEventListener("click", showCurrentMonth);
    document.getElementById("view-holiday-calendar").addEventListener("click", () => {
      switchTab("calendar");
      showCurrentMonth();
    });

    document.getElementById("bulk-toggle-btn").addEventListener("click", () => {
      bulkMode = !bulkMode;
      selectedDates.clear();
      document.getElementById("bulk-bar").classList.toggle("hidden", !bulkMode);
      document.getElementById("bulk-toggle-btn").setAttribute("aria-expanded", String(bulkMode));
      document.getElementById("bulk-count").textContent = "0 selected";
      renderCalendar();
    });

    document.querySelectorAll("[data-bulk]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (selectedDates.size === 0) return;
        const action = btn.dataset.bulk;
        selectedDates.forEach((d) => {
          if (action === "present") {
            state.dailyAttendance[d] = { ...(state.dailyAttendance[d] || {}), periods: Array(7).fill("present") };
          } else if (action === "absent") {
            state.dailyAttendance[d] = { ...(state.dailyAttendance[d] || {}), periods: Array(7).fill("absent") };
          } else if (action === "clear") {
            delete state.dailyAttendance[d];
          }
        });
        selectedDates.clear();
        document.getElementById("bulk-count").textContent = "0 selected";
        persistAndRender();
      });
    });

    // Day modal controls
    function closeDayDialog() {
      if (dayDialog.classList.contains("closing")) return;
      if (!dayDialog.classList.contains("calendar-editor") || reduceAnimations()) {
        dayDialog.close();
        return;
      }
      dayDialog.classList.add("closing");
      window.setTimeout(() => {
        dayDialog.close();
        dayDialog.classList.remove("closing");
      }, 160);
    }
    dayDialog.addEventListener("cancel", (event) => {
      if (!dayDialog.classList.contains("calendar-editor")) return;
      event.preventDefault();
      closeDayDialog();
    });
    dayDialog.addEventListener("close", () => {
      // A quick save rebuilds the grid, replacing the original focus target.
      if (dayDialog.classList.contains("calendar-editor") && activeTab === "calendar") {
        document.querySelector(`#cal-grid [data-date="${modalDate}"]`)?.focus({ preventScroll: true });
      }
    });
    dayDialog.addEventListener("click", (event) => {
      if (event.target !== dayDialog || !dayDialog.classList.contains("calendar-editor")) return;
      const rect = dayDialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right ||
          event.clientY < rect.top || event.clientY > rect.bottom) closeDayDialog();
    });
    document.getElementById("day-modal-close").addEventListener("click", closeDayDialog);
    document.getElementById("calendar-close").addEventListener("click", closeDayDialog);
    dayDialog.querySelectorAll("[data-day-step]").forEach((button) => {
      button.addEventListener("click", () => {
        const date = Calc.parseDateStr(modalDate);
        date.setDate(date.getDate() + Number(button.dataset.dayStep));
        if (calMonth !== date.getMonth() || calYear !== date.getFullYear()) {
          calMonth = date.getMonth();
          calYear = date.getFullYear();
          renderCalendar();
        }
        loadModalDay(Calc.toDateStr(date));
      });
    });
    dayDialog.querySelectorAll("[data-mark-day]").forEach((button) => {
      button.addEventListener("click", () => {
        modalPeriods.fill(button.dataset.markDay);
        saveQuickDay();
      });
    });
    document.getElementById("calendar-save").addEventListener("click", () => {
      if (saveTimer) savePendingState();
      closeDayDialog();
    });
    document.getElementById("calendar-edit").addEventListener("click", () => {
      dayDialog.classList.remove("quick-view");
      dayDialog.setAttribute("aria-labelledby", "day-modal-title");
      loadModalDay(modalDate);
      document.getElementById("day-modal-close").focus();
    });
    document.getElementById("day-all-present").addEventListener("click", () => {
      modalPeriods = Array(7).fill("present");
      renderDayModalPeriods();
    });
    document.getElementById("day-all-absent").addEventListener("click", () => {
      modalPeriods = Array(7).fill("absent");
      renderDayModalPeriods();
    });
    document.getElementById("day-clear").addEventListener("click", () => {
      modalPeriods = Array(7).fill("not_marked");
      renderDayModalPeriods();
    });
    document.getElementById("day-save-btn").addEventListener("click", () => {
      if (!modalDate) return;
      const note = document.getElementById("day-note-input").value.trim();
      closeDayDialog();
      saveDayPeriods(modalDate, modalPeriods, note);
    });

    // OD Form
    document.getElementById("od-form").addEventListener("submit", (e) => {
      e.preventDefault();
      clearAlerts();
      const editId = document.getElementById("od-edit-id").value;
      const date = document.getElementById("od-date").value;
      const periodsCovered = Number(document.getElementById("od-periods").value);
      const reason = document.getElementById("od-reason").value.trim();
      const description = document.getElementById("od-desc").value.trim();
      const status = document.getElementById("od-status").value;

      const existingSameDate = (state.odEntries || []).filter(
        (x) => x.date === date && x.id !== editId
      );
      const totalExistingPeriods = existingSameDate.reduce(
        (acc, x) => acc + (Number(x.periodsCovered) || 0),
        0
      );
      if (totalExistingPeriods + periodsCovered > 7) {
        showError(`Total OD periods on ${date} cannot exceed 7.`);
        return;
      }
      if (existingSameDate.some((x) => x.reason.toLowerCase() === reason.toLowerCase())) {
        showError(`Duplicate OD entry for "${reason}" on ${date}.`);
        return;
      }

      if (editId) {
        state.odEntries = state.odEntries.map((x) =>
          x.id === editId ? { ...x, date, periodsCovered, reason, description, status } : x
        );
      } else {
        state.odEntries.push({
          id: `od_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          date,
          periodsCovered,
          reason,
          description,
          status,
        });
      }

      document.getElementById("od-form").reset();
      document.getElementById("od-edit-id").value = "";
      document.getElementById("od-form-title").textContent = "Add On Duty (OD) Entry";
      document.getElementById("od-cancel-btn").classList.add("hidden");
      persistAndRender();
    });

    document.getElementById("od-cancel-btn").addEventListener("click", () => {
      document.getElementById("od-form").reset();
      document.getElementById("od-edit-id").value = "";
      document.getElementById("od-form-title").textContent = "Add On Duty (OD) Entry";
      document.getElementById("od-cancel-btn").classList.add("hidden");
    });

    // History filter, future toggle & export
    document.getElementById("history-filter").addEventListener("change", renderHistory);
    document.getElementById("history-search").addEventListener("input", renderHistory);
    document.getElementById("toggle-future-history").addEventListener("click", () => {
      showFutureHistory = !showFutureHistory;
      renderHistory();
    });
    document.getElementById("export-csv-btn").addEventListener("click", () => {
      Store.exportCsv(currentStudent, state, calc);
    });
    document.getElementById("export-pdf-btn").addEventListener("click", () => {
      window.print();
    });

    // Predictor combo simulator controls
    document.getElementById("pred-unit-periods").addEventListener("click", () => {
      predUnit = "periods";
      renderPredictor();
    });
    document.getElementById("pred-unit-days").addEventListener("click", () => {
      predUnit = "days";
      renderPredictor();
    });
    document.getElementById("pred-reset-btn").addEventListener("click", () => {
      predPresentPeriods = 0;
      predLeavePeriods = 0;
      renderPredictor();
    });
    document.getElementById("pred-present-slider").addEventListener("input", (e) => {
      const mult = predUnit === "days" ? Calc.PERIODS_PER_DAY : 1;
      predPresentPeriods = (Number(e.target.value) || 0) * mult;
      renderPredictor();
    });
    document.getElementById("pred-present-num").addEventListener("input", (e) => {
      const mult = predUnit === "days" ? Calc.PERIODS_PER_DAY : 1;
      predPresentPeriods = Math.max(0, (Number(e.target.value) || 0) * mult);
      renderPredictor();
    });
    document.getElementById("pred-leave-slider").addEventListener("input", (e) => {
      const mult = predUnit === "days" ? Calc.PERIODS_PER_DAY : 1;
      predLeavePeriods = (Number(e.target.value) || 0) * mult;
      renderPredictor();
    });
    document.getElementById("pred-leave-num").addEventListener("input", (e) => {
      const mult = predUnit === "days" ? Calc.PERIODS_PER_DAY : 1;
      predLeavePeriods = Math.max(0, (Number(e.target.value) || 0) * mult);
      renderPredictor();
    });
  }

  async function init() {
    updateClock();
    setInterval(updateClock, 30000);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && saveTimer) savePendingState();
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && mobileLayout.matches) updateClock();
    });

    currentStudent = getSavedStudent();
    if (!currentStudent) {
      window.location.replace("index.html");
      return;
    }

    document.getElementById("user-roll").textContent = `Roll No: ${currentStudent.rollNo}`;
    document.getElementById("welcome-heading").textContent = `Good morning, ${currentStudent.name}!`;
    document.getElementById("mobile-roll").textContent = `Roll No: ${currentStudent.rollNo}`;
    updateClock();
    document.getElementById("od-date").value = Calc.toDateStr(new Date());

    document.body.classList.add("is-dash-loading");
    const loaded = await Store.loadState(currentStudent.rollNo);
    state = loaded.state;
    lastCommittedJson = JSON.stringify(state);
    calc = Calc.calculateAll(state);
    const loadTimetable = () => TT.loadActiveTimetable(calc.todayStr, state.timetables);
    if (TT) {
      activeTimetable = await loadTimetable();
    }
    document.body.classList.remove("is-dash-loading");
    document.getElementById("sync-status").textContent = loaded.synced
      ? "Synced to Cloud"
      : Store.isDirty(currentStudent.rollNo)
        ? "Offline (Pending Sync)"
        : "Offline Cache";

    window.addEventListener("online", async () => {
      const syncEl = document.getElementById("sync-status");
      if (Store.isDirty(currentStudent.rollNo)) {
        syncEl.textContent = "Syncing...";
        const ok = await Store.syncPending(currentStudent.rollNo);
        syncEl.textContent = ok ? "Synced to Cloud" : "Offline (Pending Sync)";
        if (ok) showNotice("Offline attendance changes synced to cloud.");
      }
      if (TT) {
        const refreshed = await TT.loadActiveTimetable(calc.todayStr, state.timetables);
        activeTimetable = refreshed;
        renderOverview();
      }
    });

    bindEvents();
    renderAll();
  }

  init();
})();
