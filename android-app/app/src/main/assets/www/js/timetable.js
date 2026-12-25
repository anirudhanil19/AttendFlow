(function (global) {
  const DAYS = [
    { key: "mon", label: "Mon", pattern: /\b(monday|mon)\b/i },
    { key: "tue", label: "Tue", pattern: /\b(tuesday|tues|tue)\b/i },
    { key: "wed", label: "Wed", pattern: /\b(wednesday|wed)\b/i },
    { key: "thu", label: "Thu", pattern: /\b(thursday|thurs|thur|thu)\b/i },
    { key: "fri", label: "Fri", pattern: /\b(friday|fri)\b/i },
  ];
  const PERIOD_COUNT = 7;
  const CACHE_KEY = "attendflow_timetable_cache";

  function emptySchedule() {
    const schedule = {};
    DAYS.forEach((d) => {
      schedule[d.key] = Array(PERIOD_COUNT).fill("");
    });
    return schedule;
  }

  function normalizeSchedule(raw) {
    const out = emptySchedule();
    if (!raw || typeof raw !== "object") return out;
    DAYS.forEach((d) => {
      const src = raw[d.key];
      if (Array.isArray(src)) {
        for (let i = 0; i < PERIOD_COUNT; i++) {
          out[d.key][i] = String(src[i] ?? "").trim();
        }
      }
    });
    return out;
  }

  function hasAnySubject(timetable) {
    if (!timetable || !timetable.schedule) return false;
    return DAYS.some((d) => {
      const row = timetable.schedule[d.key];
      return Array.isArray(row) && row.some((s) => String(s || "").trim() !== "");
    });
  }

  function getDayKey(dateStr) {
    const date = new Date(dateStr + "T12:00:00");
    if (Number.isNaN(date.getTime())) return null;
    const map = [null, "mon", "tue", "wed", "thu", "fri", null];
    return map[date.getDay()] || null;
  }

  function getDaySubjects(timetable, dateStr) {
    if (!timetable || !hasAnySubject(timetable)) return null;
    const key = getDayKey(dateStr);
    if (!key) return null;
    const row = timetable.schedule[key];
    return Array.isArray(row)
      ? Array.from({ length: PERIOD_COUNT }, (_, i) => String(row[i] ?? "").trim())
      : null;
  }

  function abbreviate(text, maxLen = 7) {
    const clean = String(text || "").trim();
    if (!clean) return "";
    if (clean.length <= maxLen) return clean;
    const words = clean.split(/\s+/).filter(Boolean);
    if (words.length >= 2) {
      const acronym = words.map((w) => w[0]).join("").toUpperCase();
      if (acronym.length >= 2 && acronym.length <= maxLen) return acronym;
    }
    return clean.slice(0, maxLen).trim();
  }

  function getCachedTimetable() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.schedule) {
        return { ...parsed, schedule: normalizeSchedule(parsed.schedule) };
      }
    } catch {
      // ignore storage errors
    }
    return null;
  }

  function setCachedTimetable(tt) {
    try {
      if (!tt) localStorage.removeItem(CACHE_KEY);
      else localStorage.setItem(CACHE_KEY, JSON.stringify(tt));
    } catch {
      // ignore
    }
  }

  function pickActiveFromList(list, dateStr) {
    if (!Array.isArray(list) || !list.length) return null;
    const target = dateStr || new Date().toISOString().slice(0, 10);
    const eligible = list
      .filter((t) => t && t.schedule && (!t.effectiveDate || t.effectiveDate <= target))
      .sort((a, b) => String(b.effectiveDate || "").localeCompare(String(a.effectiveDate || "")));
    const chosen = eligible[0];
    return chosen ? { ...chosen, schedule: normalizeSchedule(chosen.schedule) } : null;
  }

  async function loadActiveTimetable(dateStr, fallbackList) {
    const cached = getCachedTimetable();
    const fallbackMatch = pickActiveFromList(fallbackList, dateStr);
    if (
      navigator.onLine !== false &&
      global.isSupabaseConfigured &&
      global.isSupabaseConfigured() &&
      global.supabaseClient
    ) {
      try {
        const params = dateStr ? { p_date: dateStr } : {};
        const { data, error } = await global.supabaseClient.rpc("get_active_timetable", params);
        if (!error) {
          if (data && data.schedule) {
            const normalized = { ...data, schedule: normalizeSchedule(data.schedule) };
            // Prefer whichever source (timetables RPC vs globalSettings.timetables) is newer
            if (
              fallbackMatch &&
              String(fallbackMatch.effectiveDate || "") >= String(normalized.effectiveDate || "") &&
              String(fallbackMatch.createdAt || "") > String(normalized.createdAt || "")
            ) {
              setCachedTimetable(fallbackMatch);
              return fallbackMatch;
            }
            setCachedTimetable(normalized);
            return normalized;
          }
          if (fallbackMatch) {
            setCachedTimetable(fallbackMatch);
            return fallbackMatch;
          }
          setCachedTimetable(null);
          return null;
        }
      } catch {
        // offline or RPC not deployed yet -> fall back to globalSettings / cached
      }
    }
    return fallbackMatch || cached;
  }

  function detectDayKey(cellText) {
    const text = String(cellText || "").trim();
    if (!text) return null;
    for (const day of DAYS) {
      if (day.pattern.test(text)) return day.key;
    }
    return null;
  }

  function isBreakLabel(text) {
    return /^(break|lunch|recess|interval|tea|short\s*break|lunch\s*break|-|—)$/i.test(
      String(text || "").trim()
    );
  }

  function parseMatrix(rows) {
    const schedule = emptySchedule();
    let matchedRows = 0;

    // 1. Try weekday-per-row orientation
    for (const row of rows) {
      if (!Array.isArray(row) || row.length < 2) continue;
      const dayKey = detectDayKey(row[0]) || detectDayKey(row[1]);
      if (!dayKey) continue;
      const startIdx = detectDayKey(row[0]) ? 1 : 2;
      const values = row
        .slice(startIdx)
        .map((c) => String(c ?? "").trim())
        .filter((c) => !isBreakLabel(c));
      for (let i = 0; i < Math.min(PERIOD_COUNT, values.length); i++) {
        schedule[dayKey][i] = values[i];
      }
      matchedRows++;
    }

    if (matchedRows > 0) return { schedule, matchedRows };

    // 2. Fallback: weekday-per-column orientation
    if (rows.length >= 2) {
      const header = rows[0];
      const dayCols = [];
      header.forEach((cell, colIdx) => {
        const key = detectDayKey(cell);
        if (key) dayCols.push({ key, colIdx });
      });
      if (dayCols.length >= 2) {
        let pIdx = 0;
        for (let r = 1; r < rows.length && pIdx < PERIOD_COUNT; r++) {
          const row = rows[r];
          if (!Array.isArray(row)) continue;
          const allBreaks = dayCols.every((dc) => isBreakLabel(row[dc.colIdx]));
          if (allBreaks) continue;
          dayCols.forEach((dc) => {
            const val = String(row[dc.colIdx] ?? "").trim();
            schedule[dc.key][pIdx] = isBreakLabel(val) ? "" : val;
          });
          pIdx++;
        }
        return { schedule, matchedRows: dayCols.length };
      }
    }

    return { schedule, matchedRows: 0 };
  }

  function parsePlainText(text) {
    const lines = String(text || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const rows = lines.map((line) => {
      if (line.includes("\t")) return line.split("\t").map((s) => s.trim());
      if (line.includes(",")) return line.split(",").map((s) => s.trim());
      if (line.includes("|")) return line.split("|").map((s) => s.trim()).filter(Boolean);
      return line.split(/\s{2,}/).map((s) => s.trim());
    });
    const matrixResult = parseMatrix(rows);
    if (matrixResult.matchedRows > 0) return matrixResult;

    // Single-space line fallback: "Mon FDS WT MPMC AI WT BCT AI" (merges "<SUBJ> LAB" when row > 7 tokens)
    const schedule = emptySchedule();
    let matchedRows = 0;
    for (const line of lines) {
      const parts = line.split(/\s+/).filter(Boolean);
      if (parts.length < 2) continue;
      const dayKey = detectDayKey(parts[0]);
      if (!dayKey) continue;
      const rawVals = parts.slice(1).filter((p) => !isBreakLabel(p));
      const values = [];
      for (let idx = 0; idx < rawVals.length; idx++) {
        const cur = rawVals[idx];
        const next = rawVals[idx + 1];
        const remainingRaw = rawVals.length - idx;
        const remainingSlots = PERIOD_COUNT - values.length;
        if (next && /^(lab|pr|pract|practical|tut)$/i.test(next) && remainingRaw > remainingSlots) {
          values.push(`${cur} ${next}`);
          idx++;
        } else {
          values.push(cur);
        }
      }
      for (let i = 0; i < Math.min(PERIOD_COUNT, values.length); i++) {
        schedule[dayKey][i] = values[i];
      }
      matchedRows++;
    }
    return { schedule, matchedRows };
  }

  async function extractPdfText(file) {
    if (!global.pdfjsLib) {
      throw new Error("PDF reader is not loaded. Refresh while online and try again.");
    }
    global.pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    const buf = await file.arrayBuffer();
    const pdf = await global.pdfjsLib.getDocument({ data: buf }).promise;
    const lines = [];
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const content = await page.getTextContent();
      const buckets = new Map();
      for (const item of content.items) {
        const y = Math.round(item.transform[5] / 6) * 6;
        if (!buckets.has(y)) buckets.set(y, []);
        buckets.get(y).push({ x: item.transform[4], str: item.str });
      }
      Array.from(buckets.entries())
        .sort((a, b) => b[0] - a[0])
        .forEach(([, items]) => {
          items.sort((a, b) => a.x - b.x);
          const line = items.map((it) => it.str.trim()).filter(Boolean).join("\t");
          if (line) lines.push(line);
        });
    }
    return lines.join("\n");
  }

  async function extractExcelRows(file) {
    const ext = file.name.split(".").pop().toLowerCase();
    if (ext === "csv" || ext === "txt") {
      const text = await file.text();
      return { text };
    }
    if (!global.XLSX) {
      throw new Error("Excel reader is not loaded. Refresh while online and try again.");
    }
    const buf = await file.arrayBuffer();
    const wb = global.XLSX.read(buf, { type: "array" });
    const firstSheet = wb.Sheets[wb.SheetNames[0]];
    const rows = global.XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: "" });
    return { rows };
  }

  async function extractImageText(file) {
    if (!global.Tesseract) {
      throw new Error("Image OCR reader is not loaded. Refresh while online and try again.");
    }
    const result = await global.Tesseract.recognize(file, "eng");
    return result && result.data ? result.data.text || "" : "";
  }

  async function parseFile(file) {
    const name = file.name || "timetable";
    const ext = name.split(".").pop().toLowerCase();
    const warnings = [];
    let parsed = { schedule: emptySchedule(), matchedRows: 0 };

    if (ext === "pdf") {
      const text = await extractPdfText(file);
      parsed = parsePlainText(text);
    } else if (["xlsx", "xls", "csv", "txt"].includes(ext)) {
      const out = await extractExcelRows(file);
      parsed = out.rows ? parseMatrix(out.rows) : parsePlainText(out.text);
    } else if (["png", "jpg", "jpeg", "webp"].includes(ext)) {
      const text = await extractImageText(file);
      parsed = parsePlainText(text);
      warnings.push("Image OCR extracted text automatically. Verify every subject carefully before publishing.");
    } else {
      throw new Error("Unsupported file type. Upload a PDF, Excel (.xlsx/.xls/.csv), or image file.");
    }

    if (parsed.matchedRows === 0) {
      warnings.push("Could not automatically detect weekday rows. Enter or adjust subjects manually in the grid below.");
    }

    return {
      sourceFile: name,
      schedule: normalizeSchedule(parsed.schedule),
      matchedRows: parsed.matchedRows,
      warnings,
    };
  }

  global.TimetableManager = {
    DAYS,
    PERIOD_COUNT,
    emptySchedule,
    normalizeSchedule,
    hasAnySubject,
    getDayKey,
    getDaySubjects,
    abbreviate,
    getCachedTimetable,
    setCachedTimetable,
    loadActiveTimetable,
    parseFile,
  };
})(window);
