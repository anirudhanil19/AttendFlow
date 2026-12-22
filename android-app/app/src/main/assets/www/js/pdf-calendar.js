(function (global) {
  const MONTHS = {
    jan: 0, january: 0,
    feb: 1, february: 1,
    mar: 2, march: 2,
    apr: 3, april: 3,
    may: 4,
    jun: 5, june: 5,
    jul: 6, july: 6,
    aug: 7, august: 7,
    sep: 8, sept: 8, september: 8,
    oct: 9, october: 9,
    nov: 10, november: 10,
    dec: 11, december: 11,
  };

  const HOLIDAY_KEYWORDS = [
    "holiday", "vacation", "break", "sunday", "puja", "diwali", "deepavali",
    "pongal", "christmas", "eid", "ramzan", "bakrid", "onam", "vishu",
    "republic day", "independence day", "gandhi", "may day", "good friday",
    "easter", "holi", "dussehra", "ayudha", "muharram", "milad", "non-working",
    "study holiday", "semester break", "closed"
  ];

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function makeDateStr(y, m0, d) {
    if (y < 2000 || y > 2100 || m0 < 0 || m0 > 11 || d < 1 || d > 31) return null;
    const dt = new Date(y, m0, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== m0 || dt.getDate() !== d) return null;
    return `${y}-${pad2(m0 + 1)}-${pad2(d)}`;
  }

  function extractDatesFromLine(line, fallbackYear) {
    const found = [];

    // YYYY-MM-DD
    const isoRe = /\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/g;
    let m;
    while ((m = isoRe.exec(line)) !== null) {
      const ds = makeDateStr(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      if (ds) found.push(ds);
    }

    // DD/MM/YYYY or DD-MM-YYYY
    const dmyRe = /\b(\d{1,2})[-/](\d{1,2})[-/](20\d{2})\b/g;
    while ((m = dmyRe.exec(line)) !== null) {
      const ds = makeDateStr(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
      if (ds) found.push(ds);
    }

    // DD Month YYYY or DD Month
    const dMonYRe = /\b(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s*,?\s*(20\d{2}))?\b/gi;
    while ((m = dMonYRe.exec(line)) !== null) {
      const monthIdx = MONTHS[m[2].toLowerCase()];
      const year = m[3] ? Number(m[3]) : fallbackYear;
      const ds = makeDateStr(year, monthIdx, Number(m[1]));
      if (ds) found.push(ds);
    }

    // Month DD, YYYY
    const monDYRe = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:\s*,?\s*(20\d{2}))?\b/gi;
    while ((m = monDYRe.exec(line)) !== null) {
      const monthIdx = MONTHS[m[1].toLowerCase()];
      const year = m[3] ? Number(m[3]) : fallbackYear;
      const ds = makeDateStr(year, monthIdx, Number(m[2]));
      if (ds) found.push(ds);
    }

    return Array.from(new Set(found));
  }

  function parseCalendarText(text) {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const yearMatch = text.match(/\b(202[4-9]|203\d)\b/);
    const fallbackYear = yearMatch ? Number(yearMatch[1]) : new Date().getFullYear();

    const allDates = [];
    const holidays = {};
    let startDate = null;
    let endDate = null;

    lines.forEach((line) => {
      const lower = line.toLowerCase();
      const dates = extractDatesFromLine(line, fallbackYear);
      if (dates.length === 0) return;

      dates.forEach((d) => allDates.push(d));

      if (!startDate && (lower.includes("commence") || lower.includes("reopen") || lower.includes("semester start") || lower.includes("classes begin"))) {
        startDate = dates[0];
      }
      if (!endDate && (lower.includes("last working") || lower.includes("semester end") || lower.includes("classes end") || lower.includes("end of semester"))) {
        endDate = dates[dates.length - 1];
      }

      const isHolidayLine = HOLIDAY_KEYWORDS.some((kw) => lower.includes(kw));
      if (isHolidayLine) {
        const label = line.replace(/\s+/g, " ").slice(0, 60);
        if (dates.length === 2 && (lower.includes("break") || lower.includes("vacation") || lower.includes("to") || lower.includes("-"))) {
          // Range of holidays
          let cur = dates[0];
          let guard = 0;
          while (cur <= dates[1] && guard < 45) {
            holidays[cur] = label;
            cur = global.AttendanceCalc.toDateStr(
              new Date(
                global.AttendanceCalc.parseDateStr(cur).getTime() + 86400000
              )
            );
            guard++;
          }
        } else {
          dates.forEach((d) => {
            holidays[d] = label;
          });
        }
      }
    });

    allDates.sort();
    if (!startDate && allDates.length > 0) startDate = allDates[0];
    if (!endDate && allDates.length > 0) endDate = allDates[allDates.length - 1];

    return {
      startDate,
      endDate,
      holidays,
      totalDatesFound: allDates.length,
    };
  }

  async function extractTextFromPdf(file) {
    if (!global.pdfjsLib) {
      throw new Error("PDF.js library did not load. Please check your connection or paste text instead.");
    }
    global.pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

    const arrayBuffer = await file.arrayBuffer();
    const pdf = await global.pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    const pageTexts = [];

    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      let lastY = null;
      let line = "";
      const lines = [];

      content.items.forEach((item) => {
        const y = item.transform ? Math.round(item.transform[5]) : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
          if (line.trim()) lines.push(line.trim());
          line = item.str;
        } else {
          line += (line ? " " : "") + item.str;
        }
        lastY = y;
      });
      if (line.trim()) lines.push(line.trim());
      pageTexts.push(lines.join("\n"));
    }

    return pageTexts.join("\n");
  }

  async function parseCalendarFile(file) {
    const name = (file.name || "").toLowerCase();
    let text = "";
    if (name.endsWith(".pdf") || file.type === "application/pdf") {
      text = await extractTextFromPdf(file);
    } else {
      text = await file.text();
    }
    const parsed = parseCalendarText(text);
    return { ...parsed, rawTextLength: text.length, fileName: file.name };
  }

  global.PdfCalendarParser = {
    parseCalendarFile,
    parseCalendarText,
  };
})(window);
