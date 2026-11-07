/* ==========================================================================
   Page: Overview — crop cycle, headline readings, trend, AI and camera.
   ========================================================================== */

import { bootPage } from "../core/boot.js";
import { S } from "../core/state.js";
import { ic } from "../core/ui.js";
import {
  cycleCard, tile, trendCard, alertRows, aiCard, camCard, activeActs, healthCard
} from "../core/components.js";

const HEADLINE = ["airTemp", "rh", "co2", "soilTemp", "moist", "ph", "ec", "soilO2"];

function render() {
  return `${cycleCard()}
  <div class="tiles">${HEADLINE.map(tile).join("")}</div>
  <div class="grid g-main">${trendCard()}
    <div class="card"><div class="card-head"><h2>${ic("bell", 18)} Recent alerts</h2><div class="right"><a class="btn ghost sm" href="/alerts">View all</a></div></div>${alertRows(S.events.slice(0, 4))}</div></div>
  ${aiCard()}
  <div class="grid g-main">${camCard(true)}<div class="grid" style="align-content:start">${activeActs()}${healthCard()}</div></div>
  ${S.settings.source === "mock" ? `<div class="note">${ic("chip", 18)} Sensor values are simulated from the Kinigi spec. Switch to your Raspberry Pi feed in Settings.</div>` : ""}`;
}

bootPage("overview", { render });
