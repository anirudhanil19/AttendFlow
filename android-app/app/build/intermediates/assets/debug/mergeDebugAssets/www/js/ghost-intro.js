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

  let timersStarted = false;
  function startExitTimers() {
    if (timersStarted) return;
    timersStarted = true;

    // The login SVG runs for 3.84 seconds before fading.
    setTimeout(() => {
      intro.classList.add("is-exiting");
      revealMainContent();
    }, 3840);

    setTimeout(() => {
      intro.remove();
    }, 4340);
  }

  const img = intro.querySelector(".ghost-gif");
  if (!img) {
    startExitTimers();
    return;
  }

  img.addEventListener(
    "load",
    () => {
      if (typeof img.decode === "function") {
        img.decode().then(startExitTimers, startExitTimers);
      } else {
        startExitTimers();
      }
    },
    { once: true }
  );

  img.addEventListener(
    "error",
    () => {
      intro.remove();
      revealMainContent();
    },
    { once: true }
  );

  // Force a fresh SVG playback from frame 1
  const baseSrc = img.getAttribute("src").split("?")[0];
  img.setAttribute("src", `${baseSrc}?t=${Date.now()}`);
})();
