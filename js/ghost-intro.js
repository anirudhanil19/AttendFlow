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

  function revealMainContent() {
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

  // Restart GIF from frame 1 on each page load
  const img = intro.querySelector(".ghost-gif");
  if (img) {
    const baseSrc = img.getAttribute("src").split("?")[0];
    img.setAttribute("src", `${baseSrc}?t=${Date.now()}`);
  }

  // 3.8s GIF duration -> fade out cleanly at 3.55s and reveal page
  setTimeout(() => {
    intro.classList.add("is-exiting");
    revealMainContent();
  }, 3550);

  setTimeout(() => {
    intro.remove();
  }, 4020);
})();
