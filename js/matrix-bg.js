(function () {
  const canvas = document.getElementById("matrix-bg");
  if (!canvas) return;

  const prefersReduced =
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const chars = "01アイウエオカキクケコサシスセソタチツテトナニヌネノATTENDFLOW";
  const fontSize = 14;
  let columns = 0;
  let drops = [];

  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    columns = Math.max(1, Math.floor(canvas.width / fontSize));
    drops = Array.from({ length: columns }, () =>
      Math.floor(Math.random() * (canvas.height / fontSize))
    );
  }

  resize();
  window.addEventListener("resize", resize);

  if (prefersReduced) {
    ctx.fillStyle = "rgba(57, 255, 20, 0.25)";
    ctx.font = `${fontSize}px monospace`;
    for (let i = 0; i < columns; i++) {
      const ch = chars[Math.floor(Math.random() * chars.length)];
      ctx.fillText(ch, i * fontSize, drops[i] * fontSize);
    }
    return;
  }

  let lastTime = 0;
  const intervalMs = 45; // ~22fps for smooth, low-CPU background

  function draw(now) {
    requestAnimationFrame(draw);
    if (now - lastTime < intervalMs) return;
    lastTime = now;

    ctx.fillStyle = "rgba(0, 0, 0, 0.08)";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.font = `${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    for (let i = 0; i < columns; i++) {
      const ch = chars[Math.floor(Math.random() * chars.length)];
      const isHead = Math.random() > 0.96;
      ctx.fillStyle = isHead ? "#d9ffd9" : "#39ff14";
      ctx.fillText(ch, i * fontSize, drops[i] * fontSize);

      if (drops[i] * fontSize > canvas.height && Math.random() > 0.975) {
        drops[i] = 0;
      }
      drops[i]++;
    }
  }

  requestAnimationFrame(draw);
})();
