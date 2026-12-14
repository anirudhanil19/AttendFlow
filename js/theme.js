(function () {
  const KEY = "attendflow-theme-v2";
  const root = document.documentElement;
  let saved = "dark";
  try { saved = localStorage.getItem(KEY) || "dark"; } catch (_) {}
  root.dataset.theme = saved === "dark" ? "dark" : "light";

  function paint(theme) {
    root.dataset.theme = theme;
    document.querySelectorAll(".theme-toggle").forEach(function (button) {
      const dark = theme === "dark";
      button.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
      button.setAttribute("aria-pressed", String(dark));
      button.querySelector(".theme-toggle-icon").textContent = dark ? "☀" : "☾";
      button.querySelector(".theme-toggle-label").textContent = dark ? "Light" : "Dark";
    });
  }

  paint(root.dataset.theme);
  document.querySelectorAll(".theme-toggle").forEach(function (button) {
    button.addEventListener("click", function () {
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      try { localStorage.setItem(KEY, next); } catch (_) {}
      paint(next);
    });
  });

  let frame = 0;
  document.addEventListener("pointermove", function (event) {
    if (frame || !event.isPrimary) return;
    frame = requestAnimationFrame(function () {
      root.style.setProperty("--pointer-x", event.clientX + "px");
      root.style.setProperty("--pointer-y", event.clientY + "px");
      frame = 0;
    });
  }, { passive: true });
})();
