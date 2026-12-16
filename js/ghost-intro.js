(function () {
  const intro = document.getElementById("ghost-intro");
  if (!intro) return;

  const isLoginPage = document.body.classList.contains("student-login");
  if (!isLoginPage && sessionStorage.getItem("ghost_boot_played") === "1") {
    intro.remove();
    window.dispatchEvent(new CustomEvent("ghost-intro:done"));
    return;
  }
  sessionStorage.setItem("ghost_boot_played", "1");

  const prefersReduced =
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (prefersReduced) {
    intro.classList.add("stage-wolf", "stage-letters");
    setTimeout(() => {
      intro.classList.add("is-exiting");
    }, 800);
    setTimeout(() => {
      intro.remove();
      window.dispatchEvent(new CustomEvent("ghost-intro:done"));
    }, 1300);
    return;
  }

  const stage = intro.querySelector(".ghost-stage");
  const glowPath = document.getElementById("ghost-wolf-glow");

  // Prepare contour-tracing stroke-dasharray / stroke-dashoffset
  let totalLen = 900;
  if (glowPath && typeof glowPath.getTotalLength === "function") {
    totalLen = glowPath.getTotalLength();
  }
  const streakLen = totalLen * 0.18;
  if (glowPath) {
    glowPath.style.strokeDasharray = `${streakLen} ${totalLen}`;
    glowPath.style.strokeDashoffset = `${streakLen}`;
  }

  function animateGlowSweep(durationMs) {
    if (!glowPath) return;
    const start = performance.now();
    const fromOffset = streakLen;
    const toOffset = -totalLen;

    function frame(now) {
      const elapsed = now - start;
      const t = Math.min(1, elapsed / durationMs);
      // Smooth ease-in-out
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      glowPath.style.strokeDashoffset = String(
        fromOffset + (toOffset - fromOffset) * eased
      );
      if (t < 1) {
        requestAnimationFrame(frame);
      }
    }

    requestAnimationFrame(frame);
  }

  // Deterministic 6-stage timeline:
  // 0ms    -> Stage 1: Wolf Emblem Reveal (600ms)
  // 600ms  -> Stage 2: White Glow Sweep (1,200ms)
  // 1800ms -> Stage 3 & 4: GH left + ST right slide-out (800ms)
  // 2600ms -> Stage 5: Complete Logo Formation & Hold (700ms)
  // 3300ms -> Stage 6: Minimal Exit Animation (500ms)
  // 3800ms -> Remove overlay

  requestAnimationFrame(() => {
    intro.classList.add("stage-wolf");
  });

  setTimeout(() => {
    intro.classList.add("stage-glow");
    animateGlowSweep(1200);
  }, 600);

  setTimeout(() => {
    intro.classList.add("stage-glow-done");
    intro.classList.add("stage-letters");
  }, 1800);

  setTimeout(() => {
    if (stage) stage.classList.add("is-locked");
  }, 2600);

  setTimeout(() => {
    intro.classList.add("is-exiting");
  }, 3300);

  setTimeout(() => {
    intro.remove();
    window.dispatchEvent(new CustomEvent("ghost-intro:done"));
  }, 3820);
})();
