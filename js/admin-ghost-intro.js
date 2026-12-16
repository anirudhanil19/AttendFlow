(function () {
  const intro = document.getElementById("admin-ghost-intro");
  if (!intro) return;

  const shouldPlay =
    sessionStorage.getItem("ghost_admin_intro") === "1" &&
    Boolean(localStorage.getItem("attendflow_admin"));

  // Consume flag immediately so refreshes never replay the intro
  sessionStorage.removeItem("ghost_admin_intro");

  function revealAdmin() {
    document.body.classList.remove("admin-booting");
    document.body.classList.add("admin-revealed");
  }

  if (!shouldPlay) {
    intro.remove();
    revealAdmin();
    return;
  }

  const prefersReduced =
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (prefersReduced) {
    intro.classList.add("stage-wolf", "stage-letters");
    setTimeout(() => {
      intro.classList.add("is-cipher-exit");
      revealAdmin();
    }, 650);
    setTimeout(() => intro.remove(), 1100);
    return;
  }

  const stage = intro.querySelector(".admin-ghost-stage");
  const glowPath = document.getElementById("admin-wolf-glow");

  let totalLen = 1450.3;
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

  // Deterministic Cyber Glitch Sequence:
  // 0ms    -> Stage 1: Pure White Wolf Reveal (600ms)
  // 600ms  -> Stage 2: Neon-Green Glow Sweep (1,200ms)
  // 1800ms -> Stage 3: Neon-Green GH (left) + ST (right) with glitch (800ms)
  // 2600ms -> Stage 5: Final Logo Hold + Glitch Pulse (700ms)
  // 3300ms -> Stage 6: Cipher Glitch Exit (560ms) -> Reveal Admin Console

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
    if (stage) stage.classList.add("is-glitch-pulse");
  }, 2700);

  setTimeout(() => {
    intro.classList.add("is-cipher-exit");
    revealAdmin();
  }, 3300);

  setTimeout(() => {
    intro.remove();
  }, 3900);
})();
