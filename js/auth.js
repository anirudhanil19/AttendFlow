(function () {
  const SESSION_KEY = "attendflow_student";
  const ADMIN_SESSION_KEY = "attendflow_admin";

  const rollNoInput = document.getElementById("roll-no");
  const batchNoInput = document.getElementById("batch-no");
  const togglePwBtn = document.getElementById("toggle-pw");
  const demoFillBtn = document.getElementById("demo-fill-btn");
  const demoAdminBtn = document.getElementById("demo-admin-btn");
  const submitBtn = document.getElementById("submit-btn");
  const form = document.getElementById("auth-form");
  const errorBox = document.getElementById("auth-error");
  const successBox = document.getElementById("auth-success");
  const configWarning = document.getElementById("config-warning");

  function showError(msg) {
    errorBox.textContent = msg;
    errorBox.classList.remove("hidden");
    successBox.classList.add("hidden");
  }

  function showSuccess(msg) {
    successBox.textContent = msg;
    successBox.classList.remove("hidden");
    errorBox.classList.add("hidden");
  }

  function clearMessages() {
    errorBox.classList.add("hidden");
    successBox.classList.add("hidden");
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

  togglePwBtn.addEventListener("click", () => {
    const isHidden = batchNoInput.type === "password";
    batchNoInput.type = isHidden ? "text" : "password";
    togglePwBtn.textContent = isHidden ? "Hide" : "Show";
  });

  if (demoFillBtn) {
    demoFillBtn.addEventListener("click", () => {
      clearMessages();
      rollNoInput.value = "1124208012";
      batchNoInput.value = "CS212";
      submitBtn.focus();
    });
  }

  if (demoAdminBtn) {
    demoAdminBtn.addEventListener("click", () => {
      clearMessages();
      rollNoInput.value = "admin";
      batchNoInput.value = "admin123";
      submitBtn.focus();
    });
  }

  function redirectAfterBoot(targetUrl) {
    if (document.getElementById("ghost-intro")) {
      window.addEventListener(
        "ghost-intro:done",
        () => window.location.replace(targetUrl),
        { once: true }
      );
    } else {
      window.location.replace(targetUrl);
    }
  }

  if (!window.isSupabaseConfigured()) {
    configWarning.classList.remove("hidden");
  } else if (getSavedAdmin()) {
    redirectAfterBoot("admin.html");
  } else if (getSavedStudent()) {
    redirectAfterBoot("dashboard.html");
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

    if (!username || !password) {
      showError("Please enter both your Roll Number / Username and Batch No. / Password.");
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Signing in...";

    try {
      // 1. Check Admin Login first
      const { data: adminName, error: adminErr } =
        await window.supabaseClient.rpc("verify_admin_login", {
          p_username: username,
          p_password: password,
        });

      if (!adminErr && adminName) {
        localStorage.removeItem(SESSION_KEY);
        localStorage.setItem(
          ADMIN_SESSION_KEY,
          JSON.stringify({ username: username.toLowerCase(), name: adminName })
        );
        showSuccess(`Welcome, ${adminName}! Opening Admin Portal...`);
        setTimeout(() => window.location.replace("admin.html"), 700);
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

      localStorage.removeItem(ADMIN_SESSION_KEY);
      localStorage.setItem(
        SESSION_KEY,
        JSON.stringify({ rollNo: username, name: studentName })
      );

      showSuccess(`Good morning, ${studentName}!`);
      setTimeout(() => window.location.replace("dashboard.html"), 900);
    } catch {
      showError("An unexpected error occurred. Please try again.");
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Sign In";
    }
  });
})();
