// Vercel Serverless Proxy for Gemini API (uses process.env.GEMINI_API_KEY)
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: { message: "Method not allowed" } });
  }

  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return res.status(401).json({
      error: { message: "GEMINI_API_KEY is not configured on the server. Add your key in Admin settings or Vercel Environment Variables." },
    });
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
          body: JSON.stringify(req.body),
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
}
