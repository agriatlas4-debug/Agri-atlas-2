/* ==========================================================================
   Actions — one delegated event hub for the whole dashboard.
   Page modules register their own button handlers in `actions`.
   ========================================================================== */

import { S, R, save, resetReadings, LS, syncActuators } from "./state.js";
import { SCENARIOS } from "./config.js";
import { evaluate, tick, startTimer } from "./live.js";
import { startSocket } from "./socket.js";
import { captureCameraPhoto, classifyPhoto, fetchAI, seedHistory, setActuatorMode } from "./api.js";
import { toast, applyTheme } from "./ui.js";
import { renderChrome } from "./shell.js";

export function bindActions({ page, render, actions = {} }) {
  const ctx = { page, render, actions };

  document.addEventListener("click", (event) => {
    const el = event.target.closest("button");
    if (!el) return;
    const data = el.dataset;

    if (data.chart) {
      R.chartKey = data.chart;
      render();
      return;
    }
    if (data.rng) {
      R.chartRange = +data.rng;
      render();
      return;
    }
    if (data.ovr) {
      const [key, mode] = data.ovr.split(":");
      applyOverride(key, mode, render);
      return;
    }
    if (data.scn) {
      R.scenario = data.scn;
      toast("Scenario: " + (SCENARIOS[data.scn]?.label || data.scn));
      tick(false);
      return;
    }
    if (data.adj) {
      const [id, delta] = data.adj.split(":").map(Number);
      const item = S.stock.find((i) => i.id === id);
      if (item) item.qty = Math.max(0, +(item.qty + delta).toFixed(2));
      evaluate();
      save();
      render();
      return;
    }
    if (data.del) {
      S.stock = S.stock.filter((i) => i.id !== +data.del);
      save();
      render();
      return;
    }
    if (data.ack) {
      const entry = S.events.find((x) => String(x.id) === data.ack);
      if (entry) entry.ack = true;
      save();
      render();
      return;
    }
    if (data.utog) {
      const user = S.users.find((x) => x.id === +data.utog);
      if (user) user.active = !user.active;
      save();
      render();
      return;
    }
    if (data.udel) {
      S.users = S.users.filter((x) => x.id !== +data.udel);
      save();
      render();
      return;
    }

    // page-specific buttons first, then shared IDs
    if (el.id && actions[el.id]) {
      event.preventDefault();
      actions[el.id](el, ctx);
      return;
    }

    switch (el.id) {
      case "ackAll":
        S.events.forEach((x) => { x.ack = true; });
        save();
        render();
        toast("All alerts acknowledged");
        break;
      case "clearLog":
        S.events = [];
        save();
        render();
        break;
      case "camZoomIn":
        setCameraZoom(2.0);
        break;
      case "camZoomOut":
        setCameraZoom(1.0);
        break;
      case "camCapture":
        captureCameraPhoto();
        break;
      case "resetAll":
        if (confirm("Reset all data saved on this device?")) {
          try { localStorage.removeItem(LS); } catch (e) { /* ignore */ }
          location.reload();
        }
        break;
    }
  });

  document.addEventListener("change", (event) => {
    const target = event.target;

    if (target.id === "photoIn" && target.files[0]) {
      classifyPhoto(target.files[0]);
      target.value = "";
      return;
    }
    if (target.id === "anaKey") {
      R.chartKey = target.value;
      target.blur();
      render();
      return;
    }

    if (target.form?.id === "controlForm" && target.name === "controlToken") {
      try {
        if (target.value.trim()) sessionStorage.setItem("agri-control-token", target.value.trim());
        else sessionStorage.removeItem("agri-control-token");
        toast("Control token saved for this browser session");
      } catch {
        toast("Could not save the control token in this browser");
      }
      return;
    }

    if (target.form && target.form.id === "setForm") {
      const previousPlanting = S.settings.planting;
      S.settings[target.name] = target.type === "number" ? +target.value : target.value;

      if (target.name === "planting" && target.value !== previousPlanting) {
        resetReadings();
        seedHistory();
        tick(true);
      }
      if (target.name === "theme") applyTheme(S.settings.theme);

      evaluate();
      save();
      renderChrome(page);
      render();
      toast("Saved");
      return;
    }

    if (target.form && target.form.id === "srcForm") {
      if (target.name === "source" || target.name === "url") R.remoteActuators = null;
      S.settings[target.name] = target.type === "number" ? +target.value : target.value;
      save();
      if (target.name === "source" && target.value === "mock") resetReadings();
      startTimer();
      startSocket();
      tick(false);
      fetchAI();
      toast("Saved");
    }
  });

  // An unavailable MJPEG stream otherwise appears as a broken image with no explanation.
  document.addEventListener("error", (event) => {
    if (event.target?.id !== "camImg") return;
    event.target.hidden = true;
    const box = event.target.closest(".cam");
    if (box && !box.querySelector(".cam-error")) {
      const status = document.createElement("div");
      status.className = "cam-error small muted";
      status.textContent = "Camera stream unavailable. Check the Pi camera connection and server logs.";
      box.append(status);
    }
  }, true);
}

async function applyOverride(key, mode, render) {
  if (!key || !["auto", "on", "off"].includes(mode)) return;
  if (S.settings.source === "http") {
    try {
      const actuators = await setActuatorMode(key, mode);
      syncActuators(actuators);
      render();
    } catch (error) {
      toast(error.message || "Could not update actuator");
    }
    return;
  }
  if (mode === "auto") delete S.overrides[key];
  else S.overrides[key] = mode;
  evaluate();
  save();
  render();
}

function setCameraZoom(zoom) {
  const image = document.getElementById("camImg");
  if (image) {
    image.hidden = false;
    image.src = "/api/vision/stream?zoom=" + zoom;
    image.closest(".cam")?.querySelector(".cam-error")?.remove();
  }
}
