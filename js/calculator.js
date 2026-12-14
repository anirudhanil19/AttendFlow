(function (global) {
  const PERIODS_PER_DAY = 7;
  const TARGET_RATIO = 0.75;

  function toDateStr(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function parseDateStr(str) {
    const [y, m, d] = str.split("-").map(Number);
    return new Date(y, m - 1, d);
  }

  function addDays(dateStr, days) {
    const dt = parseDateStr(dateStr);
    dt.setDate(dt.getDate() + days);
    return toDateStr(dt);
  }

  function eachDateInRange(startStr, endStr) {
    const out = [];
    if (!startStr || !endStr || startStr > endStr) return out;
    let cur = startStr;
    let guard = 0;
    while (cur <= endStr && guard < 400) {
      out.push(cur);
      cur = addDays(cur, 1);
      guard++;
    }
    return out;
  }

  function isWeekendOff(dateStr, weekends) {
    const dt = parseDateStr(dateStr);
    const day = dt.getDay();
    if (day === 0 && weekends.sundaysOff !== false) return true;
    if (day === 6) {
      if (weekends.saturdaysOff === "all") return true;
      if (weekends.saturdaysOff === "2nd_4th") {
        const weekOfMonth = Math.ceil(dt.getDate() / 7);
        return weekOfMonth === 2 || weekOfMonth === 4;
      }
    }
    return false;
  }

  function getDayType(dateStr, state) {
    const overrides = state.calendarOverrides || {};
    if (overrides[dateStr] === "working") {
      return { isWorking: true, reason: "Manual working day", source: "override" };
    }
    if (overrides[dateStr] && overrides[dateStr].type === "working") {
      return { isWorking: true, reason: overrides[dateStr].label || "Manual working day", source: "override" };
    }
    if (overrides[dateStr] === "holiday") {
      return { isWorking: false, reason: "Manual holiday", source: "override" };
    }
    if (overrides[dateStr] && overrides[dateStr].type === "holiday") {
      return { isWorking: false, reason: overrides[dateStr].label || "Manual holiday", source: "override" };
    }

    const extracted = state.extractedHolidays || {};
    if (extracted[dateStr]) {
      return { isWorking: false, reason: extracted[dateStr], source: "calendar" };
    }

    if (isWeekendOff(dateStr, state.weekends || { sundaysOff: true, saturdaysOff: "all" })) {
      return { isWorking: false, reason: "Weekend", source: "weekend" };
    }

    return { isWorking: true, reason: "Working day", source: "default" };
  }

  function getDayBreakdown(dateStr, state) {
    const dayType = getDayType(dateStr, state);
    const daily = (state.dailyAttendance || {})[dateStr];
    const periods = Array.isArray(daily && daily.periods)
      ? daily.periods.slice(0, PERIODS_PER_DAY)
      : Array(PERIODS_PER_DAY).fill("not_marked");

    while (periods.length < PERIODS_PER_DAY) periods.push("not_marked");

    let regPresent = 0;
    let regAbsent = 0;
    let periodOd = 0;
    periods.forEach((p) => {
      if (p === "present") regPresent++;
      else if (p === "absent") regAbsent++;
      else if (p === "od") periodOd++;
    });

    const odEntries = (state.odEntries || []).filter((e) => e.date === dateStr);
    let approvedOdEntry = 0;
    let pendingOdEntry = 0;
    let rejectedOdEntry = 0;

    odEntries.forEach((e) => {
      const cnt = Math.max(0, Math.min(PERIODS_PER_DAY, Number(e.periodsCovered) || 0));
      if (e.status === "approved") approvedOdEntry += cnt;
      else if (e.status === "pending") pendingOdEntry += cnt;
      else if (e.status === "rejected") rejectedOdEntry += cnt;
    });

    // Prevent overlapping attendance and OD records from inflating attended periods
    const rawApprovedOd = Math.max(periodOd, approvedOdEntry);
    const approvedOd = Math.min(PERIODS_PER_DAY - regPresent, rawApprovedOd);

    const remainingSlots = Math.max(0, PERIODS_PER_DAY - regPresent - approvedOd);
    const rejectedAsAbsent = Math.min(
      Math.max(0, remainingSlots - regAbsent),
      rejectedOdEntry
    );
    const absent = Math.min(remainingSlots, regAbsent + rejectedAsAbsent);
    const marked = regPresent + approvedOd + absent;

    let status = "not_marked";
    if (!dayType.isWorking) {
      status = "holiday";
    } else if (marked > 0) {
      if (approvedOd > 0 && regPresent === 0 && absent === 0) status = "od";
      else if (regPresent === PERIODS_PER_DAY) status = "present";
      else if (absent === PERIODS_PER_DAY) status = "absent";
      else if (approvedOd > 0) status = "od";
      else if (regPresent > 0) status = "partial";
      else status = "absent";
    }

    return {
      dateStr,
      isWorking: dayType.isWorking,
      reason: dayType.reason,
      periods,
      regPresent,
      approvedOd,
      pendingOd: pendingOdEntry,
      rejectedOd: rejectedOdEntry,
      absent,
      marked,
      status,
    };
  }

  function computeGoal(attended, conducted, remainingPeriods, remainingWorkingDays) {
    const totalProjected = conducted + remainingPeriods;
    const targetPeriods = Math.ceil(TARGET_RATIO * totalProjected);
    const requiredPeriods = Math.max(0, targetPeriods - attended);
    const achievable = requiredPeriods <= remainingPeriods;
    const minFullDays = Math.ceil(requiredPeriods / PERIODS_PER_DAY);
    const maxMissablePeriods = Math.max(0, remainingPeriods - requiredPeriods);
    const maxMissableDays = Math.floor(maxMissablePeriods / PERIODS_PER_DAY);
    const marginPeriods = attended + remainingPeriods - targetPeriods;

    return {
      requiredPeriods,
      minFullDays,
      achievable,
      maxMissablePeriods,
      maxMissableDays,
      marginPeriods,
      remainingWorkingDays,
      remainingPeriods,
    };
  }

  function getStatusLevel(pct) {
    if (pct === null || Number.isNaN(pct)) return "neutral";
    if (pct >= 75) return "green";
    if (pct >= 70) return "orange";
    return "red";
  }

  function formatPct(pct) {
    if (pct === null || Number.isNaN(pct)) return "N/A";
    return `${pct.toFixed(2)}%`;
  }

  function calculateAll(state, todayOverride) {
    const todayStr = todayOverride || toDateStr(new Date());
    const sem = state.semester || {};
    const startStr = sem.startDate || todayStr;
    const endStr = sem.endDate || todayStr;
    const allDates = eachDateInRange(startStr, endStr);

    let totalWorkingDays = 0;
    let conductedWorkingDays = 0;
    let remainingWorkingDays = 0;

    let conductedPeriods = 0;
    let regularPresentPeriods = 0;
    let approvedOdPeriods = 0;
    let pendingOdPeriods = 0;
    let absentPeriods = 0;
    let remainingPeriods = 0;

    const dayMap = {};

    allDates.forEach((d) => {
      const b = getDayBreakdown(d, state);
      dayMap[d] = b;

      if (!b.isWorking) return;
      totalWorkingDays++;

      if (d <= todayStr || b.marked > 0 || b.pendingOd > 0) {
        conductedWorkingDays++;
        conductedPeriods += b.marked;
        regularPresentPeriods += b.regPresent;
        approvedOdPeriods += b.approvedOd;
        pendingOdPeriods += b.pendingOd;
        absentPeriods += b.absent;
        if (d > todayStr && b.marked < PERIODS_PER_DAY) {
          remainingPeriods += PERIODS_PER_DAY - b.marked;
        }
      } else {
        remainingWorkingDays++;
        remainingPeriods += PERIODS_PER_DAY;
      }
    });

    const attendedWithoutOd = regularPresentPeriods;
    const attendedWithOd = regularPresentPeriods + approvedOdPeriods;

    const pctWithoutOd =
      conductedPeriods > 0 ? (attendedWithoutOd / conductedPeriods) * 100 : null;
    const pctWithOd =
      conductedPeriods > 0 ? (attendedWithOd / conductedPeriods) * 100 : null;

    const totalFinalPeriods = conductedPeriods + remainingPeriods;
    const predictedWithoutOd =
      totalFinalPeriods > 0
        ? ((attendedWithoutOd + remainingPeriods) / totalFinalPeriods) * 100
        : null;
    const predictedWithOd =
      totalFinalPeriods > 0
        ? ((attendedWithOd + remainingPeriods) / totalFinalPeriods) * 100
        : null;

    const goalWithoutOd = computeGoal(
      attendedWithoutOd,
      conductedPeriods,
      remainingPeriods,
      remainingWorkingDays
    );
    const goalWithOd = computeGoal(
      attendedWithOd,
      conductedPeriods,
      remainingPeriods,
      remainingWorkingDays
    );

    const semesterProgress =
      totalWorkingDays > 0
        ? Math.min(100, (conductedWorkingDays / totalWorkingDays) * 100)
        : 0;

    return {
      todayStr,
      totalWorkingDays,
      conductedWorkingDays,
      remainingWorkingDays,
      semesterProgress,
      conductedPeriods,
      regularPresentPeriods,
      approvedOdPeriods,
      pendingOdPeriods,
      absentPeriods,
      remainingPeriods,
      attendedWithoutOd,
      attendedWithOd,
      pctWithoutOd,
      pctWithOd,
      statusWithoutOd: getStatusLevel(pctWithoutOd),
      statusWithOd: getStatusLevel(pctWithOd),
      predictedWithoutOd,
      predictedWithOd,
      expectedFinalWithoutOd: attendedWithoutOd + remainingPeriods,
      expectedFinalWithOd: attendedWithOd + remainingPeriods,
      totalFinalPeriods,
      goalWithoutOd,
      goalWithOd,
      dayMap,
    };
  }

  global.AttendanceCalc = {
    PERIODS_PER_DAY,
    toDateStr,
    parseDateStr,
    getDayType,
    getDayBreakdown,
    calculateAll,
    formatPct,
    getStatusLevel,
  };
})(window);
