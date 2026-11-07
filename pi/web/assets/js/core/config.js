/* ==========================================================================
   Configuration — Kinigi crop stages, sensor channels, specification,
   actuators and site navigation.

   Source of truth: SPEC-KINIGI-AIR-002 and Soil spec v2.0.
   Each range has:
     g = optimal [lo, hi]
     c = critical rules [operator, value, label]
   Anything outside g that is not critical is a warning.
   ========================================================================== */

export const STAGES = [
  { id: 1, name: "Sprouting", from: 1, to: 21, focus: "Sprout emergence, root establishment and early leaf initiation. Fast roots without drowning or burning seed tubers." },
  { id: 2, name: "Vegetative growth", from: 22, to: 50, focus: "Rapid stem and canopy expansion. Peak nitrogen supply builds the root and stem network." },
  { id: 3, name: "Tuber initiation", from: 51, to: 70, focus: "Stolon tips swell into tubers. Keep soil cool and phosphorus high: tubers fail to set if soil is hot or nitrogen is high." },
  { id: 4, name: "Tuber bulking", from: 71, to: 115, focus: "Starch accumulation, vine senescence and skin hardening. Peak potassium, stable moisture, drier air." }
];

export const CYCLE_END = 115;

export const PARAMS = [
  // air
  { k: "airTemp", label: "Air temperature", unit: "°C", d: 1, grp: "air", noise: .25, icon: "therm" },
  { k: "rh", label: "Humidity", unit: "%", d: 0, grp: "air", noise: .8, icon: "drop" },
  { k: "co2", label: "CO₂", unit: "ppm", d: 0, grp: "air", noise: 12, icon: "cloud" },
  { k: "o2", label: "Air oxygen", unit: "%", d: 1, grp: "air", noise: .04, icon: "wind" },
  { k: "nh3", label: "Ammonia", unit: "ppm", d: 1, grp: "air", noise: .04, icon: "flask" },
  { k: "gas", label: "CO / CH₄", unit: "ppm", d: 1, grp: "air", noise: 0, icon: "flame" },
  // soil
  { k: "soilTemp", label: "Soil temp (4 cm)", unit: "°C", d: 1, grp: "soil", noise: .15, icon: "therm" },
  { k: "moist", label: "Soil moisture", unit: "% FC", d: 0, grp: "soil", noise: .5, icon: "sprout" },
  { k: "ph", label: "Soil pH", unit: "", d: 2, grp: "soil", noise: .015, icon: "flask" },
  { k: "ec", label: "Soil EC", unit: "mS/cm", d: 2, grp: "soil", noise: .02, icon: "bolt" },
  { k: "soilO2", label: "Soil O₂ (air pore)", unit: "%", d: 1, grp: "soil", noise: .25, icon: "wind" },
  { k: "n", label: "Nitrogen (N)", unit: "kg/ha", d: 0, grp: "soil", noise: 1.2, icon: "leaf" },
  { k: "p", label: "Phosphorus (P)", unit: "kg/ha", d: 0, grp: "soil", noise: 1.2, icon: "leaf" },
  { k: "k", label: "Potassium (K)", unit: "kg/ha", d: 0, grp: "soil", noise: 1.2, icon: "leaf" }
];

export const P = Object.fromEntries(PARAMS.map((p) => [p.k, p]));

const same = (o) => ({ 1: o, 2: o, 3: o, 4: o });

export const SPEC = {
  airTemp: {
    1: { g: [15, 20], c: [["<", 8, "Dormancy"], [">", 25, "Weak, leggy growth"]] },
    2: { g: [18, 24], c: [["<", 10, "Cold stress"], [">", 28, "Photosynthesis drops"]] },
    3: { g: [15, 18], c: [[">", 22, "Stops tuber initiation, forces foliage growth"]] },
    4: { g: [16, 20], c: [["<", 10, "Slows starch accumulation"], [">", 26, "Slows starch accumulation"]] }
  },
  rh: {
    1: { g: [70, 80], c: [["<", 50, "Desiccation"], [">", 90, "Damping-off / rot"]] },
    2: { g: [65, 75], c: [["<", 45, "Too dry"], [">", 85, "Late blight risk"]] },
    3: { g: [60, 70], c: [["<", 50, "Too dry"], [">", 80, "Too humid"]] },
    4: { g: [50, 65], c: [[">", 75, "Skin lesions and tuber wet rot"]] }
  },
  co2: {
    1: { g: [400, 600], c: [["<", 300, "Stunted early canopy"]] },
    2: { g: [700, 1000], c: [["<", 350, "Too low"], [">", 1500, "Too high"]] },
    3: { g: [800, 1200], c: [["<", 400, "Too low"]] },
    4: { g: [600, 800], c: [["<", 350, "Too low"]] }
  },
  o2: {
    1: { g: [19.5, 21], c: [["<", 18, "Root hypoxia"]] },
    2: { g: [19.5, 21], c: [["<", 18, "Root hypoxia"]] },
    3: { g: [19.5, 21], c: [["<", 18.5, "Inhibits underground stolon growth"]] },
    4: { g: [19.5, 21], c: [["<", 18, "Root hypoxia"]] }
  },
  nh3: {
    1: { g: [0, 2], c: [[">", 5, "Seedling toxicity"]] },
    2: { g: [0, 2], c: [[">", 5, "Foliar tip burn"]] },
    3: { g: [0, 1], c: [[">", 3, "Ammonia toxicity"]] },
    4: { g: [0, 0], c: [[">", 2, "Ammonia toxicity"]] }
  },
  gas: {
    1: { g: [0, 0], c: [[">", 10, "Air poisoning"]] },
    2: { g: [0, 0], c: [[">", 5, "Air poisoning"]] },
    3: { g: [0, 0], c: [[">", 5, "Air poisoning"]] },
    4: { g: [0, 0], c: [[">", 5, "Air poisoning"]] }
  },
  soilTemp: {
    1: { g: [15, 19], c: [["<", 8, "Dormancy"], [">", 25, "Tuber rot"]] },
    2: { g: [15, 18], c: [[">", 24, "Stunts root network"]] },
    3: { g: [12, 16], c: [[">", 21, "Tuber set failure"]] },
    4: { g: [15, 18], c: [[">", 25, "Tuber expansion halts"]] }
  },
  moist: {
    1: { g: [60, 65], c: [[">", 80, "Seed decay"], ["<", 45, "No emergence"]] },
    2: { g: [70, 75], c: [["<", 55, "Halts stem expansion"]] },
    3: { g: [75, 80], c: [["<", 60, "Common scab infection risk"]] },
    4: { g: [75, 85], c: [], fluct: 15 }
  },
  ec: {
    1: { g: [1.0, 1.4], c: [[">", 2.2, "Burns emerging roots"]] },
    2: { g: [1.4, 1.8], c: [[">", 2.5, "Root tip necrosis"]] },
    3: { g: [1.6, 2.0], c: [[">", 2.6, "Stolon tip shrivelling"]] },
    4: null
  },
  n: {
    1: { g: [30, 40], c: [[">", 80, "Delays sprouting"]] },
    2: { g: [120, 150], c: [[">", 180, "Weak, leggy growth"]] },
    3: { g: [30, 40], c: [[">", 80, "Aborts tuber set"]] },
    4: null
  },
  p: {
    1: { g: [80, 100], c: [["<", 30, "Restricts root growth"]] },
    2: { g: [40, 50], c: [["<", 20, "Root dieback"]] },
    3: { g: [90, 120], c: [["<", 40, "Low tuber count per hill"]] },
    4: null
  },
  k: {
    1: { g: [50, 60], c: [["<", 20, "Weak vigour"]] },
    2: { g: [80, 100], c: [["<", 40, "Interveinal chlorosis"]] },
    3: { g: [100, 120], c: [["<", 50, "Restricts early starch"]] },
    4: null
  },
  // universal soil baseline
  ph: same({ g: [5.5, 6.2], c: [["<", 5.0, "Aluminium toxicity"], [">", 6.8, "Common scab"]] }),
  soilO2: same({ g: [15, 100], c: [["<", 8, "Lenticel rot / anoxia"]] })
};

// fallback simulator targets where the spec has no stage-4 range
export const FALLBACK = { ec: 1.8, n: 60, p: 70, k: 130 };

export const ACTUATORS = [
  { k: "fans", label: "Exhaust fans" },
  { k: "dehum", label: "Dehumidifier" },
  { k: "shade", label: "Shade netting" },
  { k: "mist", label: "Misting cooling" },
  { k: "irrig", label: "Irrigation" },
  { k: "drain", label: "Substrate drainage" },
  { k: "rootcool", label: "Root-zone drip cooling" },
  { k: "acid", label: "Acidifier dosing" },
  { k: "alkali", label: "Alkaliniser dosing" }
];

export const ON_WORD = {
  fans: "On",
  dehum: "On",
  shade: "Deployed",
  mist: "Pulsing",
  irrig: "On",
  drain: "Engaged",
  rootcool: "On",
  acid: "Injecting",
  alkali: "Injecting"
};

export const SCENARIOS = {
  normal: { label: "Normal", fx: {} },
  humid: { label: "Humid spell", fx: { rh: 88, airTemp: "+1" } },
  heat: { label: "Heatwave", fx: { airTemp: 24.5, soilTemp: 22.5, rh: "-8" } },
  waterlog: { label: "Waterlogged", fx: { moist: 93, soilO2: 6.5 } },
  dry: { label: "Dry soil", fx: { moist: 40, soilTemp: "+1.5" } },
  acid: { label: "Acidic soil", fx: { ph: 4.8 } },
  ammonia: { label: "Ammonia leak", fx: { nh3: 6.5 } }
};

/* Site navigation. Keep this as the single list used by the sidebar,
   page titles and the server's page routes. */
export const PAGES = [
  { key: "overview", label: "Overview", icon: "home", href: "/" },
  { key: "monitoring", label: "Monitoring", icon: "gauge", href: "/monitoring" },
  { key: "controls", label: "Controls", icon: "sliders", href: "/controls" },
  { key: "health", label: "Camera & plant health", icon: "cam", href: "/health" },
  { key: "stock", label: "Stock", icon: "box", href: "/stock" },
  { key: "alerts", label: "Alerts", icon: "bell", href: "/alerts" },
  { key: "analytics", label: "Analytics", icon: "chart", href: "/analytics" },
  { key: "users", label: "Users", icon: "users", href: "/users" },
  { key: "settings", label: "Settings", icon: "gear", href: "/settings" }
];

export const PAGE_BY_KEY = Object.fromEntries(PAGES.map((p) => [p.key, p]));

/* Pages that should re-render on every live sensor tick. */
export const LIVE_PAGES = new Set(["overview", "monitoring", "controls", "alerts", "analytics"]);
