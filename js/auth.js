(function () {
  const SESSION_KEY = "attendflow_student";
  const ADMIN_SESSION_KEY = "attendflow_admin";
  const KEEP_SIGNED_IN_KEY = "attendflow_keep_signed_in";

  async function offlineVerifier(password, salt) {
    const key = await crypto.subtle.importKey(
      "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]
    );
    const bits = await crypto.subtle.deriveBits({
      name: "PBKDF2", hash: "SHA-256", salt: new Uint8Array(salt), iterations: 600000
    }, key, 256);
    return btoa(String.fromCharCode(...new Uint8Array(bits)));
  }

  async function cacheStudent(rollNo, name, password) {
    const salt = Array.from(crypto.getRandomValues(new Uint8Array(16)));
    const verifier = await offlineVerifier(password, salt);
    const cache = JSON.parse(localStorage.getItem("attendflow_offline_auth") || "{}");
    cache[rollNo.toLowerCase()] = { rollNo, name, salt, verifier };
    localStorage.setItem("attendflow_offline_auth", JSON.stringify(cache));
  }

  const rollNoInput = document.getElementById("roll-no");
  const batchNoInput = document.getElementById("batch-no");
  const pwInputWrap = document.getElementById("pw-input-wrap");
  const togglePwBtn = document.getElementById("toggle-pw");
  const keepSignedInInput = document.getElementById("keep-signed-in");
  const authCard = document.getElementById("auth-card");
  const submitBtn = document.getElementById("submit-btn");
  const submitLabel = submitBtn ? submitBtn.querySelector(".btn-label") : null;
  const form = document.getElementById("auth-form");
  const errorBox = document.getElementById("auth-error");
  const successBox = document.getElementById("auth-success");
  const configWarning = document.getElementById("config-warning");

  function setLoading(loading) {
    if (!submitBtn) return;
    submitBtn.disabled = loading;
    submitBtn.classList.toggle("is-loading", loading);
    if (submitLabel) submitLabel.textContent = loading ? "Signing in..." : "Sign In";
  }

  function triggerErrorShake() {
    if (!authCard) return;
    authCard.classList.remove("is-shaking");
    void authCard.offsetWidth;
    authCard.classList.add("is-shaking");
    window.setTimeout(() => authCard.classList.remove("is-shaking"), 460);
  }

  function showError(msg) {
    if (window.AttendFlowHaptics) window.AttendFlowHaptics.error();
    errorBox.textContent = msg;
    errorBox.classList.remove("hidden");
    successBox.classList.add("hidden");
    triggerErrorShake();
  }

  // Skeleton Reveal after boot intro (or immediately if no intro)
  function startSkeletonReveal() {
    if (!authCard) return;
    window.setTimeout(() => {
      authCard.classList.remove("is-skeleton-loading");
      authCard.classList.add("is-revealed");
    }, 360);
  }

  if (document.body.classList.contains("ghost-booting")) {
    const observer = new MutationObserver(() => {
      if (!document.body.classList.contains("ghost-booting")) {
        observer.disconnect();
        startSkeletonReveal();
      }
    });
    observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });
  } else {
    startSkeletonReveal();
  }

  // Magnetic Button interaction (fine pointer + reduced-motion safe)
  const prefersReduced =
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const hasFinePointer =
    window.matchMedia && window.matchMedia("(pointer: fine)").matches;

  if (submitBtn && hasFinePointer && !prefersReduced) {
    submitBtn.addEventListener("pointermove", (e) => {
      if (submitBtn.disabled) return;
      const rect = submitBtn.getBoundingClientRect();
      const dx = (e.clientX - (rect.left + rect.width / 2)) * 0.18;
      const dy = (e.clientY - (rect.top + rect.height / 2)) * 0.25;
      const clampedX = Math.max(-10, Math.min(10, dx));
      const clampedY = Math.max(-5, Math.min(5, dy));
      submitBtn.style.setProperty("--mag-x", `${clampedX.toFixed(1)}px`);
      submitBtn.style.setProperty("--mag-y", `${clampedY.toFixed(1)}px`);
    });
    submitBtn.addEventListener("pointerleave", () => {
      submitBtn.style.setProperty("--mag-x", "0px");
      submitBtn.style.setProperty("--mag-y", "0px");
    });
  }

  function clearMessages() {
    errorBox.classList.add("hidden");
    successBox.classList.add("hidden");
  }

  function isKeepSignedInEnabled() {
    try {
      return localStorage.getItem(KEEP_SIGNED_IN_KEY) === "1";
    } catch {
      return false;
    }
  }

  function getSavedStudent() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && parsed.rollNo && parsed.name ? parsed : null;
    } catch {
      return null;
    }
  }

  function getSavedAdmin() {
    try {
      const raw = localStorage.getItem(ADMIN_SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && parsed.username ? parsed : null;
    } catch {
      return null;
    }
  }

  function persistSession(key, payload, keepSignedIn) {
    const serialized = JSON.stringify(payload);
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(ADMIN_SESSION_KEY);
    sessionStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(ADMIN_SESSION_KEY);

    if (keepSignedIn) {
      localStorage.setItem(KEEP_SIGNED_IN_KEY, "1");
      localStorage.setItem(key, serialized);
    } else {
      localStorage.removeItem(KEEP_SIGNED_IN_KEY);
      sessionStorage.setItem(key, serialized);
    }
  }

  togglePwBtn.addEventListener("click", () => {
    const isHidden = batchNoInput.type === "password";
    batchNoInput.type = isHidden ? "text" : "password";
    togglePwBtn.textContent = isHidden ? "Hide" : "Show";
    togglePwBtn.setAttribute("aria-label", isHidden ? "Hide password" : "Show password");

    if (pwInputWrap) {
      pwInputWrap.classList.remove("is-bursting");
      void pwInputWrap.offsetWidth;
      pwInputWrap.classList.add("is-bursting");
      window.setTimeout(() => pwInputWrap.classList.remove("is-bursting"), 480);
    }
    batchNoInput.classList.remove("is-text-reveal");
    void batchNoInput.offsetWidth;
    batchNoInput.classList.add("is-text-reveal");
    window.setTimeout(() => batchNoInput.classList.remove("is-text-reveal"), 340);
  });

  if (keepSignedInInput) {
    keepSignedInInput.checked = false;
    keepSignedInInput.addEventListener("change", () => {
      if (window.AttendFlowHaptics) window.AttendFlowHaptics.selection();
    });
  }

  if (!window.isSupabaseConfigured()) {
    configWarning.classList.remove("hidden");
  } else if (isKeepSignedInEnabled() && getSavedAdmin()) {
    window.location.replace("admin.html");
  } else if (isKeepSignedInEnabled() && getSavedStudent()) {
    window.location.replace("dashboard.html");
  } else if (!isKeepSignedInEnabled()) {
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(ADMIN_SESSION_KEY);
    sessionStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(ADMIN_SESSION_KEY);
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearMessages();

    if (!window.isSupabaseConfigured() || !window.supabaseClient) {
      showError(
        "Supabase is not configured yet. Update SUPABASE_URL and SUPABASE_ANON_KEY in js/config.js."
      );
      return;
    }

    const username = rollNoInput.value.trim();
    const password = batchNoInput.value.trim();
    const keepSignedIn = Boolean(keepSignedInInput && keepSignedInInput.checked);

    if (!username || !password) {
      showError("Please enter both your Roll Number / Username and Batch No. / Password.");
      return;
    }

    setLoading(true);

    try {
      // Offline fallback if device has no network or Supabase client failed to load
      if (navigator.onLine === false || !window.supabaseClient) {
        const cacheRaw = localStorage.getItem("attendflow_offline_auth");
        const cache = cacheRaw ? JSON.parse(cacheRaw) : {};
        const key = username.toLowerCase();
        const entry = cache[key];
        if (entry && (entry.verifier
          ? entry.verifier === await offlineVerifier(password, entry.salt)
          : entry.password === password)) {
          if (!entry.verifier && window.crypto?.subtle) {
            try { await cacheStudent(entry.rollNo, entry.name, password); } catch { /* Storage unavailable. */ }
          }
          persistSession(
            SESSION_KEY,
            { rollNo: cache[key].rollNo, name: cache[key].name },
            keepSignedIn
          );
          window.location.replace("dashboard.html");
          return;
        }
        showError("You are offline. Sign in once while online to enable offline access.");
        return;
      }

      // 1. Check Admin Login first (prefer server-side session token RPC)
      let adminSession = null;
      const { data: sessionData, error: sessionErr } =
        await window.supabaseClient.rpc("create_admin_session", {
          p_username: username,
          p_password: password,
        });

      if (!sessionErr && sessionData && sessionData.token) {
        adminSession = {
          username: sessionData.username || username.toLowerCase(),
          name: sessionData.name || username,
          token: sessionData.token,
        };
      } else if (sessionErr) {
        const { data: adminName, error: adminErr } =
          await window.supabaseClient.rpc("verify_admin_login", {
            p_username: username,
            p_password: password,
          });
        if (!adminErr && adminName) {
          adminSession = { username: username.toLowerCase(), name: adminName, token: null };
        }
      }

      if (adminSession) {
        if (window.AttendFlowHaptics) window.AttendFlowHaptics.success();
        persistSession(ADMIN_SESSION_KEY, adminSession, keepSignedIn);
        sessionStorage.setItem("ghost_admin_intro", "1");
        window.location.replace("admin.html");
        return;
      }

      // 2. Otherwise check Student Roster
      const { data: studentName, error: rpcError } =
        await window.supabaseClient.rpc("verify_student_roster", {
          p_roll_no: username,
          p_batch_no: password,
        });

      if (rpcError) {
        showError(rpcError.message);
        return;
      }

      if (!studentName) {
        showError("Invalid Username / Roll Number or Password.");
        return;
      }

      if (window.AttendFlowHaptics) window.AttendFlowHaptics.success();
      sessionStorage.removeItem("ghost_admin_intro");
      persistSession(
        SESSION_KEY,
        { rollNo: username, name: studentName },
        keepSignedIn
      );

      // Cache for offline re-login
      try {
        await cacheStudent(username, studentName, password);
      } catch {
        // ignore
      }

      window.location.replace("dashboard.html");
    } catch {
      showError("An unexpected error occurred. Please try again.");
    } finally {
      setLoading(false);
    }
  });
})();
