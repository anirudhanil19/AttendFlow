// Vercel Serverless Proxy for Gemini API (uses process.env.GEMINI_API_KEY)
module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }
  if (req.method !== "POST") {
    return res.status(405).json({ error: { message: "Method not allowed. Use POST." } });
  }

  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return res.status(401).json({
      error: {
        message:
          "GEMINI_API_KEY is not configured on Vercel. Paste your key in the Admin 'Gemini API key' box above or set GEMINI_API_KEY in Vercel Environment Variables.",
      },
    });
  }

  let payload = req.body;
  if (typeof payload === "string") {
    try {
      payload = JSON.parse(payload);
    } catch {
      return res.status(400).json({ error: { message: "Invalid JSON body." } });
    }
  }

  const models = ["gemini-3.8-flash", "gemini-2.5-flash"];
  let lastStatus = 500;
  let lastData = { error: { message: "Gemini request failed." } };

  for (const model of models) {
    const baseUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    const attempts = [
      { url: baseUrl, headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey } },
      { url: `${baseUrl}?key=${encodeURIComponent(apiKey)}`, headers: { "Content-Type": "application/json" } },
    ];

    for (const attempt of attempts) {
      try {
        const upstream = await fetch(attempt.url, {
          method: "POST",
          headers: attempt.headers,
          body: JSON.stringify(payload),
        });
        const data = await upstream.json().catch(() => ({}));
        if (upstream.ok) {
          return res.status(200).json(data);
        }
        lastStatus = upstream.status;
        lastData = data;
        const msg = String(data?.error?.message || "");
        if (upstream.status === 404 || /no longer available|not found/i.test(msg)) break;
      } catch (err) {
        lastData = { error: { message: err.message || "Upstream network error" } };
      }
    }
  }

  return res.status(lastStatus).json(lastData);
};
