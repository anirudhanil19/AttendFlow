(function () {
  const THEME_KEY = "attendflow_theme";
  const root = document.documentElement;
  const switchSelector = ".theme-toggle, .mobile-theme-icon";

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
    document.querySelectorAll(switchSelector).forEach((btn) => {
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
    const headerIcon = btn.classList.contains("mobile-theme-icon");
    const blowIn = next === "dark" && (headerIcon || btn.classList.contains("mobile-theme-toggle"));

    const prefersReduced = root.classList.contains("low-motion") ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (!document.startViewTransition || prefersReduced) {
      applyTheme(next);
      if (headerIcon && !prefersReduced && btn.animate) {
        btn.querySelector(next === "light" ? ".sun-icon" : ".moon-icon").animate(
          [{ transform: blowIn ? "scale(1.65)" : "scale(.35)", opacity: 0 }, { transform: "scale(1)", opacity: 1 }],
          { duration: 320, easing: "ease-out" }
        );
      }
      return;
    }

    const rect = btn.getBoundingClientRect();
    const x =
      !headerIcon && event && event.clientX ? event.clientX : rect.left + rect.width / 2;
    const y =
      !headerIcon && event && event.clientY ? event.clientY : rect.top + rect.height / 2;
    const endRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    );

    const transition = document.startViewTransition(() => {
      applyTheme(next);
    });

    transition.ready.then(() => {
      // Keep the light snapshot on top as it grows or shrinks.
      const small = `circle(0px at ${x}px ${y}px)`;
      const large = `circle(${endRadius}px at ${x}px ${y}px)`;
      document.documentElement.animate(
        {
          clipPath: blowIn ? [large, small] : [small, large],
          zIndex: [10000, 10000],
        },
        {
          duration: 480,
          easing: blowIn ? "cubic-bezier(.64, 0, .78, 0)" : "cubic-bezier(0.22, 1, 0.36, 1)",
          pseudoElement: blowIn ? "::view-transition-old(root)" : "::view-transition-new(root)",
        }
      );
    }, () => { /* A newer theme switch can skip this transition. */ });
  }

  document.addEventListener("DOMContentLoaded", () => {
    applyTheme(getSavedTheme());
    document.querySelectorAll(switchSelector).forEach((btn) => {
      btn.addEventListener("click", (e) => toggleWithRipple(btn, e));
    });
  });
})();
