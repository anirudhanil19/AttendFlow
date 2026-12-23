(function () {
  const intro = document.getElementById("admin-ghost-intro");
  if (!intro) return;

  const navEntries = performance.getEntriesByType && performance.getEntriesByType("navigation");
  const isReload = navEntries && navEntries.length > 0
    ? navEntries[0].type === "reload"
    : Boolean(performance.navigation && performance.navigation.type === 1);
  const keepSignedIn = localStorage.getItem("attendflow_keep_signed_in") === "1";

  const shouldPlay =
    !(isReload && !keepSignedIn) &&
    sessionStorage.getItem("ghost_admin_intro") === "1" &&
    Boolean(localStorage.getItem("attendflow_admin") || sessionStorage.getItem("attendflow_admin"));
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

  let started = false;
  function playFullIntro() {
    if (started) return;
    started = true;

    // The admin SVG runs for 3.92 seconds; begin fading 100ms before the 3.92-second animation ends.
    window.setTimeout(() => {
      intro.classList.add("is-exiting");
      revealAdmin();
    }, 3820);
    window.setTimeout(() => intro.remove(), 4300);
  }

  const image = intro.querySelector(".admin-ghost-animation");
  if (!image) {
    playFullIntro();
    return;
  }

  image.addEventListener("load", playFullIntro, { once: true });
  image.addEventListener("error", () => {
    intro.remove();
    revealAdmin();
  }, { once: true });
  if (image.complete && image.naturalWidth) playFullIntro();
})();
