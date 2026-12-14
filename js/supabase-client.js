(function () {
  const cfg = window.ATTENDFLOW_CONFIG || {};
  const url = (cfg.SUPABASE_URL || "").trim();
  const key = (cfg.SUPABASE_ANON_KEY || "").trim();

  const configured =
    Boolean(url) &&
    Boolean(key) &&
    !url.includes("your-project-id") &&
    !key.includes("your-anon-public-key");

  window.isSupabaseConfigured = function () {
    return configured;
  };

  window.supabaseClient =
    configured && window.supabase
      ? window.supabase.createClient(url, key)
      : null;
})();
