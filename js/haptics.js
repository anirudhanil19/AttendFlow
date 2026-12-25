(function (global) {
  function isReducedMotion() {
    const root = document.documentElement;
    if (root.classList.contains("low-motion")) return true;
    return Boolean(
      global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  }

  function triggerNativeOrVibrate(type, fallbackMs) {
    if (isReducedMotion()) return;
    try {
      if (global.AttendFlowNative && typeof global.AttendFlowNative.haptic === "function") {
        global.AttendFlowNative.haptic(type);
        return;
      }
      if (navigator && typeof navigator.vibrate === "function") {
        navigator.vibrate(fallbackMs);
      }
    } catch {
      // ignore haptic errors on unsupported platforms
    }
  }

  const haptics = {
    selection: () => triggerNativeOrVibrate("selection", 8),
    light: () => triggerNativeOrVibrate("light", 12),
    medium: () => triggerNativeOrVibrate("medium", 20),
    success: () => triggerNativeOrVibrate("success", [12, 36, 18]),
    error: () => triggerNativeOrVibrate("error", [24, 30, 24]),
  };

  // Keyboard-aware layout: keep focused inputs smoothly above virtual keyboard
  function setupKeyboardAwareness() {
    const root = document.documentElement;
    const vv = global.visualViewport;
    if (vv) {
      const updateKbInset = () => {
        const kbHeight = Math.max(0, Math.round(global.innerHeight - vv.height - vv.offsetTop));
        root.style.setProperty("--kb-inset", `${kbHeight}px`);
        root.classList.toggle("is-keyboard-open", kbHeight > 80);
      };
      vv.addEventListener("resize", updateKbInset, { passive: true });
      vv.addEventListener("scroll", updateKbInset, { passive: true });
      updateKbInset();
    }

    document.addEventListener(
      "focusin",
      (event) => {
        const target = event.target;
        if (!target || !target.matches("input, textarea, select")) return;
        if (global.matchMedia && !global.matchMedia("(max-width: 768px)").matches) return;
        global.setTimeout(() => {
          try {
            target.scrollIntoView({ block: "center", behavior: isReducedMotion() ? "auto" : "smooth" });
          } catch {
            // ignore
          }
        }, 160);
      },
      { passive: true }
    );
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", setupKeyboardAwareness, { once: true });
  } else {
    setupKeyboardAwareness();
  }

  global.AttendFlowHaptics = haptics;
})(window);
