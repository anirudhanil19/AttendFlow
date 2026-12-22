(function () {
  const THEME_KEY = "attendflow_theme";
  const root = document.documentElement;

  function getSavedTheme() {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === "light" || saved === "dark") return saved;
    } catch {
      // ignore
    }
    return "dark";
  }

  function applyTheme(theme) {
    root.setAttribute("data-theme", theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
    document.querySelectorAll(".theme-toggle").forEach((btn) => {
      const isLight = theme === "light";
      btn.setAttribute("aria-checked", String(isLight));
      btn.setAttribute(
        "aria-label",
        isLight ? "Switch to dark theme" : "Switch to light theme"
      );
      btn.classList.toggle("is-light", isLight);
    });
  }

  // Apply immediately on load
  applyTheme(getSavedTheme());

  function toggleWithRipple(btn, event) {
    btn.classList.remove("is-squashing");
    void btn.offsetWidth;
    btn.classList.add("is-squashing");
    window.setTimeout(() => btn.classList.remove("is-squashing"), 360);

    const current = root.getAttribute("data-theme") === "light" ? "light" : "dark";
    const next = current === "light" ? "dark" : "light";

    const prefersReduced =
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (!document.startViewTransition || prefersReduced) {
      applyTheme(next);
      return;
    }

    const rect = btn.getBoundingClientRect();
    const x =
      event && event.clientX ? event.clientX : rect.left + rect.width / 2;
    const y =
      event && event.clientY ? event.clientY : rect.top + rect.height / 2;
    const endRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    );

    const transition = document.startViewTransition(() => {
      applyTheme(next);
    });

    transition.ready.then(() => {
      document.documentElement.animate(
        {
          clipPath: [
            `circle(0px at ${x}px ${y}px)`,
            `circle(${endRadius}px at ${x}px ${y}px)`,
          ],
        },
        {
          duration: 480,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          pseudoElement: "::view-transition-new(root)",
        }
      );
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    applyTheme(getSavedTheme());
    document.querySelectorAll(".theme-toggle").forEach((btn) => {
      btn.addEventListener("click", (e) => toggleWithRipple(btn, e));
    });
  });
})();
