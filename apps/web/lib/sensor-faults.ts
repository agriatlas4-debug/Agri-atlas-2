/* ==========================================================================
   Sensor-fault copy — turn the forecaster's fault codes into plain-language
   alerts with a concrete next step.

   The API sends machine-ish reasons ("looks stuck (no variation)", "is not
   reporting") plus raw reading/expected numbers (often null). Those are not
   useful on their own, so both the alert log (farm-provider) and the forecast
   card (cards.tsx) render their fault notices through this one formatter.
   ========================================================================== */

import type { SensorFault } from "@agri/contracts";

export interface SensorFaultCopy {
  title: string;
  detail: string;
}

interface SensorInfo {
  label: string;
  unit: string;
  decimals: number;
  /** What to check when the sensor is missing or not updating. */
  connection: string;
  /** What to check when the reading is stuck or implausible. */
  placement: string;
  /** Plain-language comparison to verify the reading. */
  verify: string;
}

const SENSOR_INFO: Record<string, SensorInfo> = {
  co2: {
    label: "CO₂",
    unit: "ppm",
    decimals: 0,
    connection: "Check that the MQ135 CO₂ sensor has power and its signal wire is secure on the ADS1115 A0 input",
    placement: "Check that the MQ135 CO₂ sensor is not blocked and has had time to burn in after power-up",
    verify: "compare CO₂ with a handheld meter",
  },
  airTemp: {
    label: "Air temperature",
    unit: "°C",
    decimals: 1,
    connection: "Check that the DHT11 sensor is firmly wired on GPIO4 and has power",
    placement: "Check that the DHT11 sensor is out of direct sun and away from walls, pipes or heat sources",
    verify: "compare the air temperature with a handheld thermometer",
  },
  rh: {
    label: "Humidity",
    unit: "%",
    decimals: 0,
    connection: "Check that the DHT11 sensor is firmly wired on GPIO4 and has power",
    placement: "Check that the DHT11 sensor is in moving air and away from wet surfaces or the misting line",
    verify: "compare the humidity with a handheld hygrometer",
  },
  soilTemp: {
    label: "Soil temperature",
    unit: "°C",
    decimals: 1,
    connection: "Check that the soil probe plug and the Nano bridge USB cable are secure",
    placement: "Check that the soil probe is fully inserted at 4 cm and not loose in the soil",
    verify: "compare the soil temperature with a handheld soil probe",
  },
  moist: {
    label: "Soil moisture",
    unit: "% FC",
    decimals: 0,
    connection: "Check that the soil probe plug and the Nano bridge USB cable are secure",
    placement: "Check that the soil probe is fully inserted in the root zone and not sitting in a dry pocket",
    verify: "compare the reading with a manual soil-moisture check",
  },
  ph: {
    label: "Soil pH",
    unit: "",
    decimals: 2,
    connection: "Check that the soil probe plug and the Nano bridge USB cable are secure",
    placement: "Check that the soil probe is fully inserted in moist soil",
    verify: "compare the pH with a handheld meter",
  },
  ec: {
    label: "Soil EC",
    unit: "mS/cm",
    decimals: 2,
    connection: "Check that the soil probe plug and the Nano bridge USB cable are secure",
    placement: "Check that the soil probe is fully inserted in moist soil",
    verify: "compare the EC with a handheld meter",
  },
};

const DEFAULT_INFO: SensorInfo = {
  label: "Sensor",
  unit: "",
  decimals: 1,
  connection: "Check that the sensor has power and its wiring and connector are secure",
  placement: "Check that the sensor is clean and correctly placed",
  verify: "compare the reading with a handheld meter",
};

interface FaultReasons {
  missing: boolean;
  flat: boolean;
  jump: boolean;
  drifting: boolean;
  disagreeing: boolean;
  other: string[];
}

function classifyReasons(reasons: unknown): FaultReasons {
  const out: FaultReasons = {
    missing: false,
    flat: false,
    jump: false,
    drifting: false,
    disagreeing: false,
    other: [],
  };
  if (!Array.isArray(reasons)) return out;
  for (const raw of reasons) {
    const text = String(raw ?? "").trim();
    if (!text) continue;
    const lower = text.toLowerCase();
    if (/not reporting|missing|no (new )?reading|stopped/.test(lower)) out.missing = true;
    else if (/stuck|no variation|flat/.test(lower)) out.flat = true;
    else if (/jump/.test(lower)) out.jump = true;
    else if (/drift/.test(lower)) out.drifting = true;
    else if (/disagree/.test(lower)) out.disagreeing = true;
    else out.other.push(text);
  }
  return out;
}

const lowerFirst = (value: string) => (/^[A-Z][a-z]/.test(value) ? value[0]!.toLowerCase() + value.slice(1) : value);
const upperFirst = (value: string) => (value ? value[0]!.toUpperCase() + value.slice(1) : value);

function sensorName(fault: SensorFault): string {
  const known = SENSOR_INFO[fault.sensor];
  if (known) return lowerFirst(known.label);
  const label = typeof fault.label === "string" ? fault.label.trim() : "";
  if (label && label.toLowerCase() !== String(fault.sensor ?? "").toLowerCase()) return lowerFirst(label);
  const fallback = String(fault.sensor ?? "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim();
  return lowerFirst(fallback || "sensor");
}

function formatValue(sensor: string, value: SensorFault["reading"]): string | null {
  if (typeof value === "string") {
    const clean = value.trim();
    if (!clean || /^(null|undefined|nan)$/i.test(clean)) return null;
    return clean;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const info = SENSOR_INFO[sensor] ?? DEFAULT_INFO;
  const rounded = value.toFixed(info.decimals);
  return info.unit ? `${rounded} ${info.unit}` : rounded;
}

function clampDetail(text: string, max = 400): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const sentenceEnd = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("; "));
  if (sentenceEnd > max * 0.5) return cut.slice(0, sentenceEnd + 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > 0 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Human-readable title + actionable detail for a forecast sensor fault. */
export function describeSensorFault(fault: SensorFault): SensorFaultCopy {
  const reasons = classifyReasons(fault.reasons);
  const reading = formatValue(fault.sensor, fault.reading);
  const expected = fault.expected == null ? null : formatValue(fault.sensor, fault.expected);
  const info = SENSOR_INFO[fault.sensor] ?? DEFAULT_INFO;
  const name = fault.sensor === "system" ? "several sensors" : sensorName(fault);

  if (fault.sensor === "system") {
    const changed = typeof fault.reading === "string" && fault.reading.trim() ? fault.reading.trim() : "Several sensors";
    const title = "Several sensors changed at once";
    const detail = [
      `${changed} changed abruptly at the same time.`,
      "Check the logger power and wiring, and check whether a door was opened, a fan started or the power blipped.",
      "If it happens again, restart the Pi agent.",
    ].join(" ");
    return { title, detail: clampDetail(detail) };
  }

  let title: string;
  if (reasons.missing) title = `${upperFirst(name)} sensor stopped reporting`;
  else if (reasons.jump) title = `${upperFirst(name)} sensor jumped suddenly`;
  else if (reasons.flat) title = `${upperFirst(name)} sensor looks stuck`;
  else if (reasons.drifting || reasons.disagreeing) title = `${upperFirst(name)} sensor may be faulty`;
  else title = `${upperFirst(name)} sensor needs checking`;

  const observations: string[] = [];
  if (reasons.missing) {
    observations.push(`The ${name} sensor has stopped reporting.`);
  }
  if (reasons.flat) {
    if (reading && !reasons.missing) observations.push(`Its reading has not changed from ${reading}.`);
    else if (reading) observations.push(`Before it stopped, its reading was stuck at ${reading}.`);
    else if (reasons.missing) observations.push("Its earlier readings showed no variation.");
    else observations.push("Its reading is not changing.");
  }
  if (reasons.jump) {
    observations.push(reading ? `Its reading jumped suddenly to ${reading}.` : "Its reading jumped suddenly.");
  }
  if (reasons.disagreeing || reasons.drifting) {
    if (reading && expected) {
      observations.push(
        reasons.disagreeing
          ? `It reads ${reading}, while the other sensors suggest about ${expected}.`
          : `It reads ${reading} and is drifting away from the expected ${expected}.`,
      );
    } else if (reading) {
      observations.push(
        reasons.disagreeing
          ? `It reads ${reading}, which disagrees with the other sensors.`
          : `Its reading (${reading}) is drifting away from the expected value.`,
      );
    } else if (expected) {
      observations.push(`The other sensors suggest it should read about ${expected}.`);
    } else {
      observations.push(
        reasons.disagreeing
          ? "It disagrees with the other sensors."
          : "Its reading is drifting away from the expected value.",
      );
    }
  }
  for (const other of reasons.other) {
    observations.push(`The fault detector reported: ${other}.`);
  }
  if (
    expected &&
    !reasons.disagreeing &&
    !reasons.drifting &&
    (reasons.missing || reasons.flat || reasons.jump)
  ) {
    observations.push(`Based on the other sensors, it should be around ${expected}.`);
  }
  if (!observations.length) {
    observations.push(`The ${name} reading looks unreliable.`);
  }

  let action: string;
  if (reasons.missing) {
    action = `${info.connection}. If the reading does not return within 15 minutes, restart the Pi agent.`;
  } else if (reasons.flat) {
    action = `${info.placement}. If the reading does not change after 15 minutes, restart the Pi agent.`;
  } else if (reasons.jump) {
    action = `Look for a door opening, fan start or power blip, and ${info.verify}. If jumps repeat, check the sensor wiring.`;
  } else if (reasons.disagreeing || reasons.drifting) {
    action = `${info.placement}. ${upperFirst(info.verify)}. If it still differs from the other sensors, check the sensor wiring.`;
  } else {
    action = `${info.connection}. If the problem continues, restart the Pi agent.`;
  }

  return { title, detail: clampDetail(`${observations.join(" ")} ${action}`) };
}
