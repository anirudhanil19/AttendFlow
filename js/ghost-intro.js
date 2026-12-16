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

  let finished = false;
  function revealMainContent() {
    if (finished) return;
    finished = true;
    document.body.classList.remove("ghost-booting");
    document.body.classList.add("ghost-revealed");
    window.dispatchEvent(new CustomEvent("ghost-intro:done"));
  }

  const prefersReduced =
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (prefersReduced) {
    setTimeout(() => {
      intro.classList.add("is-exiting");
      revealMainContent();
    }, 600);
    setTimeout(() => intro.remove(), 1050);
    return;
  }

  let timersStarted = false;
  function startExitTimers() {
    if (timersStarted) return;
    timersStarted = true;

    // Wait for full 3.8s GIF playback after image is loaded
    setTimeout(() => {
      intro.classList.add("is-exiting");
      revealMainContent();
    }, 3750);

    setTimeout(() => {
      intro.remove();
    }, 4220);
  }

  const img = intro.querySelector(".ghost-gif");
  if (!img) {
    startExitTimers();
    return;
  }

  img.addEventListener("load", startExitTimers, { once: true });
  img.addEventListener(
    "error",
    () => {
      intro.remove();
      revealMainContent();
    },
    { once: true }
  );

  // Force restart from frame 1
  const baseSrc = img.getAttribute("src").split("?")[0];
  img.setAttribute("src", `${baseSrc}?t=${Date.now()}`);

  if (img.complete && img.naturalWidth > 0) {
    startExitTimers();
  }
})();
