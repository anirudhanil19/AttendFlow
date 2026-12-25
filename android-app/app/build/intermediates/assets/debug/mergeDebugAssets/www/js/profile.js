window.bindProfileSettings = function (student, state, save, mobile) {
  const byId = id => document.getElementById(id);
  const dialog = byId("profile-settings");
  const trigger = byId("mobile-menu-btn");
  const message = byId("profile-message");
  const picker = byId("profile-color");
  const motion = byId("profile-motion");
  const form = byId("password-form");
  const root = document.documentElement;
  const key = student.rollNo.trim().toLowerCase();
  const photoKey = "attendflow_avatar_" + key;
  const prefs = state.preferences || (state.preferences = {});
  const defaultColor = "#e63939";
  const colors = { Coral: defaultColor, Amber: "#f59e0b", Mint: "#10b981", Sky: "#299dff", Violet: "#9561ff", Pink: "#ec4899" };

  function applyAppearance() {
    const color = /^#[0-9a-f]{6}$/i.test(prefs.accent) ? prefs.accent : defaultColor;
    root.classList.toggle("custom-accent", mobile.matches && color !== defaultColor);
    root.classList.toggle("low-motion", mobile.matches && prefs.reduceMotion === true);
    root.style.setProperty("--profile-accent", color);
    const rgb = color.slice(1).match(/../g).map(hex => parseInt(hex, 16) / 255)
      .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
    const light = rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722 > .179;
    root.style.setProperty("--profile-ink", light ? "#101014" : "#fff");
    root.style.setProperty("--profile-dark-text", light ? color : "color-mix(in srgb, var(--profile-accent), white 40%)");
    root.style.setProperty("--profile-light-text", light ? "color-mix(in srgb, var(--profile-accent), black 42%)" : color);
    picker.value = color;
    motion.checked = prefs.reduceMotion === true;
    dialog.querySelectorAll("[data-color]").forEach(button => {
      button.setAttribute("aria-pressed", String(button.dataset.color === color));
    });
    picker.parentElement.classList.toggle("chosen", !Object.values(colors).includes(color));
  }

  function changeColor(color) {
    if (color === (prefs.accent || defaultColor)) return;
    prefs.accent = color;
    applyAppearance();
    save();
    if (motion.checked || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const glitch = document.createElement("div");
    glitch.className = "color-glitch";
    glitch.setAttribute("aria-hidden", "true");
    glitch.textContent = "0101  //  0xAF  >  " + color + "  1010  //  0110";
    dialog.append(glitch);
    setTimeout(() => glitch.remove(), 420);
  }

  for (const [name, color] of Object.entries(colors)) {
    const swatch = document.createElement("button");
    swatch.type = "button";
    swatch.dataset.color = color;
    swatch.style.backgroundColor = color;
    swatch.setAttribute("aria-label", name);
    swatch.onclick = () => changeColor(color);
    byId("color-options").insertBefore(swatch, picker.parentElement);
  }
  picker.onchange = () => changeColor(picker.value);
  byId("reset-color").onclick = () => changeColor(defaultColor);
  motion.onchange = () => {
    prefs.reduceMotion = motion.checked;
    applyAppearance();
    save();
  };
  applyAppearance();
  mobile.addEventListener("change", () => {
    if (!mobile.matches && dialog.open) dialog.close();
    applyAppearance();
  });

  byId("profile-name").textContent = student.name;
  byId("profile-roll").textContent = "Roll No: " + student.rollNo;
  function showPhoto(url) {
    const preview = byId("profile-preview");
    trigger.querySelector("img")?.remove();
    preview.textContent = student.name.trim().slice(0, 1).toUpperCase();
    byId("remove-photo").hidden = !url;
    if (!url) return;
    const img = new Image();
    img.alt = "";
    img.src = url;
    preview.replaceChildren(img);
    trigger.append(img.cloneNode());
  }
  showPhoto(null);
  try {
    const saved = localStorage.getItem(photoKey);
    if (saved?.startsWith("data:image/jpeg;base64,")) showPhoto(saved);
  } catch { /* Device storage unavailable. */ }
  const fileInput = byId("profile-file");
  byId("choose-photo").onclick = () => fileInput.click();
  byId("remove-photo").onclick = () => {
    try {
      localStorage.removeItem(photoKey);
      showPhoto(null);
      message.textContent = "Photo removed.";
    } catch { message.textContent = "Could not remove the saved photo."; }
  };
  fileInput.onchange = async () => {
    const file = fileInput.files[0];
    fileInput.value = "";
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 10 * 1024 * 1024) {
      message.textContent = "Choose a JPG, PNG or WebP up to 10 MB.";
      return;
    }
    try {
      const bitmap = await createImageBitmap(file);
      const side = Math.min(bitmap.width, bitmap.height);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 256;
      canvas.getContext("2d").drawImage(bitmap, (bitmap.width-side)/2, (bitmap.height-side)/2, side, side, 0, 0, 256, 256);
      bitmap.close();
      const url = canvas.toDataURL("image/jpeg", .88);
      localStorage.setItem(photoKey, url);
      showPhoto(url);
      message.textContent = "Photo saved on this device.";
    } catch { message.textContent = "Could not save this photo. Try a smaller JPG."; }
  };

  trigger.onclick = () => {
    if (!mobile.matches) return;
    dialog.showModal();
    trigger.setAttribute("aria-expanded", "true");
  };
  byId("settings-close").onclick = () => dialog.close();
  dialog.addEventListener("click", event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
  dialog.onclose = () => {
    trigger.setAttribute("aria-expanded", "false");
    form.reset();
    dialog.querySelector("details").open = false;
    message.textContent = "";
  };
  byId("settings-export").onclick = () => byId("export-csv-btn").click();
  byId("settings-signout").onclick = () => byId("signout-btn").click();

  form.onsubmit = async event => {
    event.preventDefault();
    const fields = new FormData(form);
    const current = fields.get("current").trim();
    const replacement = fields.get("replacement");
    if (replacement !== fields.get("confirmation")) {
      message.textContent = "The new passwords do not match.";
      return;
    }
    if (current === replacement || replacement.trim() !== replacement || new TextEncoder().encode(replacement).length > 72) {
      message.textContent = "Use a different password without spaces at either end, up to 72 bytes.";
      return;
    }
    const submit = form.querySelector("button");
    submit.disabled = true;
    message.textContent = "Updating password…";
    try {
      const { data, error } = await window.supabaseClient.rpc("change_student_password", {
        p_roll_no: student.rollNo, p_current: current, p_new: replacement
      });
      if (error) throw error;
      if (data !== true) {
        message.textContent = "Current password is incorrect.";
        return;
      }
      form.reset();
      try {
        const cache = JSON.parse(localStorage.getItem("attendflow_offline_auth") || "{}");
        delete cache[key];
        localStorage.setItem("attendflow_offline_auth", JSON.stringify(cache));
      } catch { /* Offline login may be unavailable. */ }
      message.textContent = "Password changed. Sign in online once to refresh offline access.";
    } catch (error) {
      message.textContent = error.code === "PGRST202" ? "Password changes are not enabled on this server yet." : "Could not change password. Check your connection and try again.";
    } finally { submit.disabled = false; }
  };
};
