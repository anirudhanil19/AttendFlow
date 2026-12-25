(function () {
  const THEME_KEY = "attendflow_theme";
  const root = document.documentElement;
  const switchSelector = ".theme-toggle, .mobile-theme-icon";
  const SPLASH_POINTS = 32;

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

  function buildInkPolygon(cx, cy, baseRadius, irregularity, phase) {
    const pts = [];
    for (let i = 0; i < SPLASH_POINTS; i++) {
      const angle = (i / SPLASH_POINTS) * Math.PI * 2;
      const lobe =
        1 +
        irregularity *
          (0.55 * Math.sin(angle * 3 + phase) +
            0.3 * Math.cos(angle * 5 - phase * 1.4) +
            0.22 * Math.sin(angle * 8 + phase * 0.7));
      const r = Math.max(0, baseRadius * lobe);
      const px = cx + Math.cos(angle) * r;
      const py = cy + Math.sin(angle) * r;
      pts.push(`${px.toFixed(1)}px ${py.toFixed(1)}px`);
    }
    return `polygon(${pts.join(",")})`;
  }

  function spawnInkDroplets(x, y, nextTheme, splashIn) {
    const host = document.createElement("div");
    host.className = `ink-splash-burst${splashIn ? " is-splash-in" : ""}`;
    host.style.left = `${x}px`;
    host.style.top = `${y}px`;
    host.style.setProperty("--ink-color", nextTheme === "light" ? "#f4f4f0" : "#111111");
    host.setAttribute("aria-hidden", "true");

    for (let i = 0; i < 8; i++) {
      const drop = document.createElement("span");
      const angle = (i / 8) * Math.PI * 2 + (i % 2 === 0 ? 0.18 : -0.14);
      const dist = 54 + (i % 3) * 26;
      const size = 6 + (i % 3) * 4;
      drop.className = "ink-drop";
      drop.style.width = `${size}px`;
      drop.style.height = `${size}px`;
      drop.style.setProperty("--dx", `${(Math.cos(angle) * dist).toFixed(1)}px`);
      drop.style.setProperty("--dy", `${(Math.sin(angle) * dist).toFixed(1)}px`);
      host.appendChild(drop);
    }

    document.body.appendChild(host);
    window.setTimeout(() => host.remove(), 620);
  }

  // Apply immediately on load
  applyTheme(getSavedTheme());

  function toggleWithInkSplash(btn, event) {
    if (window.AttendFlowHaptics) window.AttendFlowHaptics.selection();
    btn.classList.remove("is-squashing");
    void btn.offsetWidth;
    btn.classList.add("is-squashing");
    window.setTimeout(() => btn.classList.remove("is-squashing"), 360);

    const current = root.getAttribute("data-theme") === "light" ? "light" : "dark";
    const next = current === "light" ? "dark" : "light";
    const headerIcon = btn.classList.contains("mobile-theme-icon");
    // Dark -> Light splashes ink OUT from origin; Light -> Dark splashes ink IN toward origin
    const splashIn = next === "dark";

    const prefersReduced =
      root.classList.contains("low-motion") ||
      (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

    const rect = btn.getBoundingClientRect();
    const x =
      event && typeof event.clientX === "number" && event.clientX > 0
        ? event.clientX
        : rect.left + rect.width / 2;
    const y =
      event && typeof event.clientY === "number" && event.clientY > 0
        ? event.clientY
        : rect.top + rect.height / 2;

    if (!document.startViewTransition || prefersReduced) {
      applyTheme(next);
      if (headerIcon && !prefersReduced && btn.animate) {
        btn.querySelector(next === "light" ? ".sun-icon" : ".moon-icon").animate(
          [
            { transform: splashIn ? "scale(1.65)" : "scale(.35)", opacity: 0 },
            { transform: "scale(1)", opacity: 1 },
          ],
          { duration: 320, easing: "ease-out" }
        );
      }
      return;
    }

    // Extra radius margin so organic concave ink lobes still cover all 4 screen corners
    const endRadius =
      Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)) * 1.38;
    const phase = ((x + y) % 628) / 100;

    spawnInkDroplets(x, y, next, splashIn);

    const transition = document.startViewTransition(() => {
      applyTheme(next);
    });

    transition.ready.then(
      () => {
        const frames = splashIn
          ? [
              buildInkPolygon(x, y, endRadius, 0.06, phase),
              buildInkPolygon(x, y, endRadius * 0.56, 0.24, phase + 0.5),
              buildInkPolygon(x, y, Math.max(24, endRadius * 0.16), 0.36, phase + 1.0),
              buildInkPolygon(x, y, 0, 0, phase + 1.4),
            ]
          : [
              buildInkPolygon(x, y, 0, 0, phase),
              buildInkPolygon(x, y, Math.max(28, endRadius * 0.18), 0.36, phase + 0.45),
              buildInkPolygon(x, y, endRadius * 0.58, 0.22, phase + 0.9),
              buildInkPolygon(x, y, endRadius, 0.04, phase + 1.35),
            ];

        document.documentElement.animate(
          {
            clipPath: frames,
            zIndex: [10000, 10000],
          },
          {
            duration: 560,
            easing: splashIn
              ? "cubic-bezier(0.55, 0, 0.85, 0.25)"
              : "cubic-bezier(0.22, 1, 0.36, 1)",
            pseudoElement: splashIn
              ? "::view-transition-old(root)"
              : "::view-transition-new(root)",
          }
        );
      },
      () => {
        // Newer theme switch superseded this transition
      }
    );
  }

  document.addEventListener("DOMContentLoaded", () => {
    applyTheme(getSavedTheme());
    document.querySelectorAll(switchSelector).forEach((btn) => {
      btn.addEventListener("click", (e) => toggleWithInkSplash(btn, e));
    });

    // Cursor & touch interactive glow + bounce for AttendFlow brand mark
    document.querySelectorAll(".auth-brand, .topbar-brand .brand-icon").forEach((el) => {
      el.addEventListener("click", () => {
        el.classList.remove("is-bouncing");
        void el.offsetWidth;
        el.classList.add("is-bouncing");
        window.setTimeout(() => el.classList.remove("is-bouncing"), 480);
      });
    });
  });
})();
