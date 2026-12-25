(function (global) {
  const KEY_STORAGE = "attendflow_gemini_key";
  const MODELS = ["gemini-3.8-flash", "gemini-2.5-flash"];

  async function discoverFlashModel(apiKey) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
      );
      if (!res.ok) return null;
      const data = await res.json();
      const models = Array.isArray(data?.models) ? data.models : [];
      const flash = models
        .filter(
          (m) =>
            Array.isArray(m.supportedGenerationMethods) &&
            m.supportedGenerationMethods.includes("generateContent") &&
            /flash/i.test(m.name || "")
        )
        .map((m) => String(m.name).replace(/^models\//, ""));
      const preferred = flash.find((n) => /3\.\d+-flash/i.test(n)) || flash[0];
      return preferred || null;
    } catch {
      return null;
    }
  }

  function getApiKey() {
    try {
      const custom = localStorage.getItem(KEY_STORAGE);
      if (custom && custom.trim()) return custom.trim();
    } catch {
      // ignore
    }
    const cfg = global.ATTENDFLOW_CONFIG || {};
    return String(cfg.GEMINI_API_KEY || "").trim();
  }

  function setApiKey(key) {
    try {
      const clean = String(key || "").trim();
      if (clean) localStorage.setItem(KEY_STORAGE, clean);
      else localStorage.removeItem(KEY_STORAGE);
    } catch {
      // ignore
    }
  }

  function hasApiKey() {
    // Either local browser key or server /api/gemini proxy can serve requests
    return Boolean(getApiKey() || /^https?:/i.test(global.location?.protocol || ""));
  }

  async function fileToBase64(file) {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const chunk = 0x8000;
    let binary = "";
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  async function buildFileParts(file) {
    const ext = (file.name || "").split(".").pop().toLowerCase();
    if (ext === "pdf" || ["png", "jpg", "jpeg", "webp"].includes(ext)) {
      const mimeMap = {
        pdf: "application/pdf",
        png: "image/png",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        webp: "image/webp",
      };
      const data = await fileToBase64(file);
      return [{ inlineData: { mimeType: file.type || mimeMap[ext], data } }];
    }
    if (["xlsx", "xls"].includes(ext) && global.XLSX) {
      const buf = await file.arrayBuffer();
      const wb = global.XLSX.read(buf, { type: "array" });
      const sheetsText = wb.SheetNames.map((name) => {
        const csv = global.XLSX.utils.sheet_to_csv(wb.Sheets[name]);
        return `Sheet: ${name}\n${csv}`;
      }).join("\n\n");
      return [{ text: `Uploaded spreadsheet (${file.name}):\n${sheetsText}` }];
    }
    const text = await file.text();
    return [{ text: `Uploaded file (${file.name}):\n${text}` }];
  }

  async function callGemini(parts, systemPrompt) {
    const apiKey = getApiKey();
    const body = {
      contents: [{ role: "user", parts }],
      generationConfig: {
        temperature: 0.15,
        responseMimeType: "application/json",
      },
    };
    if (systemPrompt) {
      body.systemInstruction = { parts: [{ text: systemPrompt }] };
    }

    const extractJson = (data) => {
      const rawText = (data?.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || "")
        .join("")
        .trim();
      if (!rawText) throw new Error("Gemini returned an empty response.");
      const cleaned = rawText
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();
      return JSON.parse(cleaned);
    };

    // If no browser key is stored locally, use the secure Vercel /api/gemini proxy
    if (!apiKey) {
      if (!/^https?:/i.test(global.location?.protocol || "")) {
        throw new Error("Enter your Gemini API key above to use AI features offline.");
      }
      const res = await fetch("/api/gemini", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 405 || res.status === 404) {
          throw new Error(
            "Paste your Gemini API key in the 'Gemini API key' box above and click Save key (static/local servers do not run /api/gemini)."
          );
        }
        throw new Error(data?.error?.message || `Gemini proxy HTTP ${res.status}`);
      }
      return extractJson(data);
    }

    const tryModel = async (model) => {
      const baseUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      // Try x-goog-api-key header first, then ?key= query param fallback
      const attempts = [
        { url: baseUrl, headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey } },
        { url: `${baseUrl}?key=${encodeURIComponent(apiKey)}`, headers: { "Content-Type": "application/json" } },
      ];

      for (const req of attempts) {
        try {
          const res = await fetch(req.url, {
            method: "POST",
            headers: req.headers,
            body: JSON.stringify(body),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            const msg = data?.error?.message || `Gemini HTTP ${res.status}`;
            lastErr = new Error(msg);
            if (res.status === 404 || /no longer available|not found/i.test(msg)) break; // try next model
            continue;
          }
          return extractJson(data);
        } catch (err) {
          lastErr = err;
        }
      }
      return null;
    };

    let lastErr = null;
    for (const model of MODELS) {
      const out = await tryModel(model);
      if (out) return out;
    }

    const discovered = await discoverFlashModel(apiKey);
    if (discovered && !MODELS.includes(discovered)) {
      const out = await tryModel(discovered);
      if (out) return out;
    }

    throw lastErr || new Error("Gemini request failed.");
  }

  async function convertTimetableFile(file, instructions, currentSchedule) {
    const fileParts = await buildFileParts(file);
    const systemPrompt =
      "You extract weekly college timetables (Monday through Friday, 7 periods per day: P1..P7) and return ONLY strict JSON matching " +
      '{"schedule":{"mon":["","","","","","",""],"tue":[...],"wed":[...],"thu":[...],"fri":[...]},"title":"string","note":"string"}. ' +
      "Rules: 1) Exclude breaks, lunch, or Saturday. 2) Keep subject codes/short names clean (e.g. 'FDS', 'WT LAB'). 3) Every weekday array MUST have exactly 7 strings ('' if free/empty). 4) Strictly apply any user instructions.";

    const promptText = [
      `Convert the uploaded timetable "${file.name}" into a Monday-Friday x 7-period JSON schedule.`,
      instructions ? `User instructions: ${instructions}` : "",
      currentSchedule ? `Current draft for reference: ${JSON.stringify(currentSchedule)}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const parsed = await callGemini([...fileParts, { text: promptText }], systemPrompt);
    const schedule = global.TimetableManager
      ? global.TimetableManager.normalizeSchedule(parsed.schedule || parsed)
      : parsed.schedule;
    return {
      sourceFile: file.name,
      title: parsed.title || "",
      note: parsed.note || "Timetable extracted with Gemini AI.",
      schedule,
    };
  }

  async function chatEditTimetable(message, instructions, draftSchedule, history) {
    const systemPrompt =
      "You are the AttendFlow Admin Timetable Assistant. Help inspect, edit, or format the Monday-Friday 7-period timetable. " +
      'Return ONLY strict JSON: {"reply":"short clear summary","schedule":{"mon":[7 strings],"tue":[7 strings],"wed":[7 strings],"thu":[7 strings],"fri":[7 strings]}}. ' +
      "Always preserve existing cells unless asked to change them. Never invent Saturday rows.";

    const recent = (history || []).slice(-6).map((h) => `${h.role}: ${h.text}`).join("\n");
    const promptText = [
      `Current timetable JSON:\n${JSON.stringify(draftSchedule)}`,
      instructions ? `Standing instructions: ${instructions}` : "",
      recent ? `Recent conversation:\n${recent}` : "",
      `Admin request: ${message}`,
    ]
      .filter(Boolean)
      .join("\n\n");

    const parsed = await callGemini([{ text: promptText }], systemPrompt);
    const schedule = parsed.schedule && global.TimetableManager
      ? global.TimetableManager.normalizeSchedule(parsed.schedule)
      : null;
    return {
      reply: parsed.reply || "Timetable updated.",
      schedule,
    };
  }

  async function convertPlannerFile(file, instructions, currentSettings) {
    const fileParts = await buildFileParts(file);
    const systemPrompt =
      "You extract academic calendar/planner schedules (semester start/end dates, public/college holidays, compensatory working days, and key academic activities like exams/meetings) and return ONLY strict JSON matching " +
      '{"reply":"short summary","semester":{"startDate":"YYYY-MM-DD","endDate":"YYYY-MM-DD"},"extractedHolidays":{"YYYY-MM-DD":"Holiday Name"},"calendarOverrides":{"YYYY-MM-DD":{"type":"working|holiday","label":"Reason"}},"calendarActivities":{"YYYY-MM-DD":{"label":"Event","kind":"milestone|committee|exam|fee"}}}. ' +
      "Only include keys clearly present in the document or requested by instructions.";

    const promptText = [
      `Extract semester dates, holidays, working day overrides, and academic activities from "${file.name}".`,
      instructions ? `User instructions: ${instructions}` : "",
      currentSettings ? `Current semester: ${JSON.stringify(currentSettings.semester || {})}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    return callGemini([...fileParts, { text: promptText }], systemPrompt);
  }

  async function chatEditPlanner(message, instructions, currentSettings, history) {
    const systemPrompt =
      "You are the AttendFlow Admin Academic Planner Assistant. Modify semester dates, weekend rules, holidays, overrides, or activities per the admin's request. " +
      'Return ONLY strict JSON: {"reply":"short summary","semester":{"startDate":"YYYY-MM-DD","endDate":"YYYY-MM-DD"},"extractedHolidays":{},"calendarOverrides":{"YYYY-MM-DD":{"type":"holiday|working","label":"Reason"}},"calendarActivities":{"YYYY-MM-DD":{"label":"Event","kind":"milestone|committee|exam|fee"}}}. ' +
      "Only include fields that should be updated or added (omit unchanged fields or keep them intact).";

    const recent = (history || []).slice(-6).map((h) => `${h.role}: ${h.text}`).join("\n");
    const compactSettings = {
      semester: currentSettings?.semester,
      weekends: currentSettings?.weekends,
      calendarOverrides: currentSettings?.calendarOverrides,
    };
    const promptText = [
      `Current academic settings:\n${JSON.stringify(compactSettings)}`,
      instructions ? `Standing instructions: ${instructions}` : "",
      recent ? `Recent conversation:\n${recent}` : "",
      `Admin request: ${message}`,
    ]
      .filter(Boolean)
      .join("\n\n");

    return callGemini([{ text: promptText }], systemPrompt);
  }

  global.GeminiAdminAI = {
    getApiKey,
    setApiKey,
    hasApiKey,
    convertTimetableFile,
    chatEditTimetable,
    convertPlannerFile,
    chatEditPlanner,
  };
})(window);
