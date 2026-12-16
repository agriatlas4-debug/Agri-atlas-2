"use client";

/* ==========================================================================
   Page: Controls — actuator switches, rules firing now and the rule set.
   ========================================================================== */

import type { ActuatorKey, ActuatorMode } from "@agri/contracts";
import {
  ArrowDownToLine,
  Beaker,
  ChevronDown,
  CloudDrizzle,
  Droplet,
  Droplets,
  Fan,
  FlaskConical,
  Info,
  ListChecks,
  ShieldCheck,
  SunMedium,
  Thermometer,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardActions, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { ACTUATORS, ON_WORD, STAGES } from "@/lib/config";
import { Icon } from "@/lib/icons";
import { toast } from "@/lib/toast";
import { stageNow } from "@/lib/time";
import { cn } from "@/lib/utils";
import { useAuth } from "@/state/auth-provider";
import { useFarm } from "@/state/farm-provider";

const ACTUATOR_ICONS: Record<ActuatorKey, LucideIcon> = {
  fans: Fan,
  dehum: Droplets,
  shade: SunMedium,
  mist: CloudDrizzle,
  irrig: Droplet,
  drain: ArrowDownToLine,
  rootcool: Thermometer,
  acid: FlaskConical,
  alkali: Beaker,
};

const ACTUATOR_GROUPS: Array<{ id: string; label: string; keys: ActuatorKey[] }> = [
  { id: "climate", label: "Air & climate", keys: ["fans", "dehum", "shade", "mist"] },
  { id: "water", label: "Soil & water", keys: ["irrig", "drain", "rootcool"] },
  { id: "fertigation", label: "Fertigation", keys: ["acid", "alkali"] },
];

const ACTUATOR_BY_KEY = Object.fromEntries(ACTUATORS.map((actuator) => [actuator.k, actuator])) as Record<
  ActuatorKey,
  (typeof ACTUATORS)[number]
>;

const ALL_STAGES = STAGES.map((stage) => stage.id);

interface RuleDef {
  id: string;
  condition: string;
  action: string;
  keys: ActuatorKey[];
  stages: number[];
  alert?: string;
}

const RULES: RuleDef[] = [
  {
    id: "R1",
    condition: "RH > 85%",
    action: "Exhaust fans on, dehumidifier on",
    keys: ["fans", "dehum"],
    stages: ALL_STAGES,
    alert: "late-blight alert",
  },
  {
    id: "R2",
    condition: "Stage 3 AND air temp > 22 °C",
    action: "Shade netting deployed, misting pulse",
    keys: ["shade", "mist"],
    stages: [3],
    alert: "tuber-set alert",
  },
  {
    id: "R3",
    condition: "Stage 4 AND RH > 65%",
    action: "Exhaust fans on to harden skins",
    keys: ["fans"],
    stages: [4],
  },
  {
    id: "R4",
    condition: "Stage 3 AND soil temp (4 cm) > 21 °C",
    action: "Root-zone drip cooling on, shade deployed",
    keys: ["rootcool", "shade"],
    stages: [3],
  },
  {
    id: "R5",
    condition: "Soil O₂ < 8%",
    action: "Irrigation halted, drainage engaged",
    keys: ["irrig", "drain"],
    stages: ALL_STAGES,
  },
  {
    id: "R6",
    condition: "pH < 5.0",
    action: "Alkaliniser injected (fertigation manifold)",
    keys: ["alkali"],
    stages: ALL_STAGES,
  },
  {
    id: "R7",
    condition: "pH > 6.8",
    action: "Acidifier injected (fertigation manifold)",
    keys: ["acid"],
    stages: ALL_STAGES,
  },
  {
    id: "IRR",
    condition: "Moisture < stage optimum AND soil O₂ ≥ 8%",
    action: "Irrigation on",
    keys: ["irrig"],
    stages: ALL_STAGES,
  },
];

function ruleScope(rule: RuleDef): string {
  return rule.stages.length === ALL_STAGES.length ? "All stages" : rule.stages.map((id) => `Stage ${id}`).join(" / ");
}

function chipClass(active: boolean): string {
  return cn(
    "inline-flex cursor-pointer appearance-none items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition-colors",
    active
      ? "border-leaf bg-leaf text-on-leaf"
      : "border-line bg-card text-ink-2 hover:border-leaf hover:text-ink",
  );
}

function detailText(why: string[], busy: boolean): string {
  if (busy) return "Saving…";
  const reason = why.join(", ");
  return reason && !reason.startsWith("Manual override:") ? reason : "";
}

export function ControlsPage() {
  const { actions, hits, settings, setOverride } = useFarm();
  const { user } = useAuth();
  const [pending, setPending] = useState<Partial<Record<ActuatorKey, boolean>>>({});
  const [stageFilter, setStageFilter] = useState<number | "all">("all");
  const [selectedRuleId, setSelectedRuleId] = useState<string | null>(null);
  const currentStage = stageNow(settings.planting);
  const stage = currentStage.id;
  const readOnly = user?.role === "Viewer";

  const change = async (key: ActuatorKey, mode: ActuatorMode) => {
    if (readOnly || pending[key]) return;
    setPending((current) => ({ ...current, [key]: true }));
    try {
      await setOverride(key, mode);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not update actuator");
    } finally {
      setPending((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
  };

  const runningCount = ACTUATORS.filter((actuator) => actions[actuator.k]?.on).length;
  const manualKeys = ACTUATORS.filter((actuator) => (actions[actuator.k]?.mode ?? "auto") !== "auto").map(
    (actuator) => actuator.k,
  );
  const manualCount = manualKeys.length;
  const manualLabels = manualKeys.map((key) => ACTUATOR_BY_KEY[key].label);
  const summary = readOnly
    ? "Read-only account"
    : `${runningCount} running · ${manualCount ? `${manualCount} manual` : "all automatic"}`;
  const visibleRules =
    stageFilter === "all" ? RULES : RULES.filter((rule) => rule.stages.includes(stageFilter));
  const selectedRule = RULES.find((rule) => rule.id === selectedRuleId) ?? null;
  const firingIds = new Set(hits.map((hit) => hit.id));

  const pickStage = (next: number | "all") => {
    setStageFilter(next);
    setSelectedRuleId(null);
  };

  return (
    <>
      <div className="grid g-main">
        <Card>
          <CardHeader>
            <CardTitle>
              <Icon name="sliders" size={18} /> Actuators
            </CardTitle>
            <CardActions className="tiny muted">{summary}</CardActions>
          </CardHeader>
          {readOnly ? (
            <p className="-mt-1 mb-4 rounded-sm border border-line bg-bg px-3 py-2 text-xs leading-relaxed text-ink-2">
              This account is read-only. Ask an Admin or operator to change actuator modes.
            </p>
          ) : (
            <p className="-mt-1 mb-4 text-xs leading-relaxed text-ink-3">
              Flip a switch to take manual control of an actuator. Auto returns it to the rule set below.
            </p>
          )}
          <div className="flex flex-col gap-4">
            {ACTUATOR_GROUPS.map((group) => (
              <section key={group.id} aria-labelledby={`actuator-group-${group.id}`}>
                <h3
                  id={`actuator-group-${group.id}`}
                  className="mb-1 text-[11px] font-bold tracking-[0.08em] text-ink-3 uppercase"
                >
                  {group.label}
                </h3>
                <div className="divide-y divide-line">
                  {group.keys.map((key) => {
                    const meta = ACTUATOR_BY_KEY[key];
                    const state = actions[key] ?? { on: false, why: [], mode: "auto" as ActuatorMode };
                    const mode = state.mode ?? "auto";
                    const busy = Boolean(pending[key]);
                    const IconGlyph = ACTUATOR_ICONS[key];
                    const detail = detailText(state.why, busy);
                    const linked = selectedRule?.keys.includes(key) ?? false;
                    const statusId = `actuator-status-${key}`;

                    return (
                      <div
                        key={key}
                        className={cn(
                          "flex items-center gap-3 rounded-md px-2 py-2.5 transition-colors",
                          state.on && "bg-sprout",
                          linked && "ring-1 ring-leaf/50 ring-inset",
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "grid size-9 shrink-0 place-items-center rounded-full border transition-colors",
                            state.on
                              ? "border-leaf bg-leaf text-on-leaf"
                              : "border-line bg-bg text-ink-2",
                          )}
                        >
                          <IconGlyph size={18} strokeWidth={1.8} />
                        </span>
                        <div className="min-w-0 grow">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="text-sm font-bold">{meta.label}</span>
                            {mode !== "auto" ? (
                              <Badge
                                tone="warn"
                                className="px-2 py-0.5 text-[10.5px] tracking-wide uppercase"
                              >
                                Manual
                              </Badge>
                            ) : null}
                            {linked && selectedRule ? (
                              <Badge
                                tone="info"
                                title={`Driven by ${selectedRule.id}`}
                                className="px-1.5 py-0.5 text-[10px] tracking-wide"
                              >
                                {selectedRule.id}
                              </Badge>
                            ) : null}
                          </div>
                          <div id={statusId} className="mt-0.5 text-xs leading-snug text-ink-3">
                            <span className={cn("font-semibold", state.on ? "text-good" : "text-ink-2")}>
                              {state.on ? ON_WORD[key] : "Off"}
                            </span>
                            {" · "}
                            {mode === "auto" ? "Auto" : "Manual"}
                            {detail ? <> — {detail}</> : null}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {mode === "auto" ? (
                            <span
                              className={cn(
                                "inline-flex h-8 items-center rounded-sm border border-line px-2.5 text-[12.5px] font-semibold text-ink-2",
                                state.on ? "bg-card" : "bg-sprout",
                              )}
                            >
                              Auto
                            </span>
                          ) : (
                            <Button
                              type="button"
                              variant="default"
                              size="sm"
                              className="h-8 px-2.5"
                              disabled={readOnly || busy}
                              onClick={() => void change(key, "auto")}
                              aria-label={`Return ${meta.label} to automatic mode`}
                            >
                              Auto
                            </Button>
                          )}
                          <Switch
                            checked={state.on}
                            onCheckedChange={(next) => void change(key, next ? "on" : "off")}
                            disabled={readOnly || busy}
                            aria-label={`Manual switch for ${meta.label}`}
                            aria-describedby={statusId}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </Card>
        <div className="grid content-start">
          <Card>
            <CardHeader>
              <CardTitle>
                <Icon name="shield" size={18} /> Rules firing now
              </CardTitle>
              <CardActions>
                <Badge tone={hits.length ? "warn" : "good"}>{hits.length ? `${hits.length} active` : "All clear"}</Badge>
              </CardActions>
            </CardHeader>
            {hits.length ? (
              <div className="flex flex-col gap-2">
                {hits.map((hit) => (
                  <div key={hit.id} className="flex items-start gap-3 rounded-md border border-line px-3 py-2.5">
                    <div className={cn("aic size-8 text-xs", hit.level)} aria-hidden="true">
                      !
                    </div>
                    <div className="min-w-0 grow">
                      <div className="text-sm leading-snug font-semibold">{hit.msg}</div>
                      <div className="mt-0.5 text-xs text-ink-3">Rule {hit.id}</div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex items-start gap-3 rounded-md border border-line bg-sprout px-3 py-3">
                <span
                  aria-hidden="true"
                  className="grid size-8 shrink-0 place-items-center rounded-full bg-card text-leaf"
                >
                  <ShieldCheck size={17} strokeWidth={1.8} />
                </span>
                <div>
                  <div className="text-sm font-semibold">No rule is firing</div>
                  <div className="mt-0.5 text-xs leading-relaxed text-ink-3">
                    Conditions are inside the stage {stage || "–"} limits.
                  </div>
                </div>
              </div>
            )}
            {manualCount ? (
              <p className="mt-3 rounded-sm border border-line bg-bg px-3 py-2 text-xs leading-relaxed text-ink-2">
                <b>
                  {manualCount} manual override{manualCount === 1 ? "" : "s"}:
                </b>{" "}
                {manualLabels.join(", ")}. Rules are not driving {manualCount === 1 ? "it" : "them"}.
              </p>
            ) : null}
          </Card>
        </div>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>
            <ListChecks size={18} strokeWidth={1.8} aria-hidden="true" /> Rule set
          </CardTitle>
          <CardActions>
            {selectedRule ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => setSelectedRuleId(null)}>
                Clear selection
              </Button>
            ) : (
              <span className="tiny muted">
                {visibleRules.length} of {RULES.length} rules
              </span>
            )}
          </CardActions>
        </CardHeader>
        <p className="-mt-1 mb-3 text-xs leading-relaxed text-ink-3">
          Select a rule to see which actuators it drives, and filter by stage to narrow the list.
        </p>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold tracking-[0.08em] text-ink-3 uppercase">Stage</span>
          <div role="group" aria-label="Filter rules by crop stage" className="flex flex-wrap gap-1.5">
            <button
              type="button"
              aria-pressed={stageFilter === "all"}
              onClick={() => pickStage("all")}
              className={chipClass(stageFilter === "all")}
            >
              All stages
              <span
                className={cn(
                  "text-[10px] font-normal",
                  stageFilter === "all" ? "text-on-leaf/80" : "text-ink-3",
                )}
              >
                {RULES.length}
              </span>
            </button>
            {STAGES.map((item) => {
              const active = stageFilter === item.id;
              const current = stage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => pickStage(item.id)}
                  className={chipClass(active)}
                >
                  {current ? <span className="size-1.5 rounded-full bg-current" aria-hidden="true" /> : null}
                  {item.name}
                  <span
                    className={cn(
                      "text-[10px] font-normal",
                      active ? "text-on-leaf/80" : "text-ink-3",
                    )}
                  >
                    {item.from}–{item.to}
                  </span>
                  {current ? <span className="sr-only"> (current stage)</span> : null}
                </button>
              );
            })}
          </div>
          {stage ? (
            <span className="ml-auto text-[11px] font-semibold text-ink-3">
              Now: <span className="text-leaf">{currentStage.name}</span>
            </span>
          ) : null}
        </div>
        <ul className="m-0 list-none divide-y divide-line overflow-hidden rounded-md border border-line p-0 font-sans">
          {visibleRules.map((rule) => {
            const open = selectedRuleId === rule.id;
            const firing = firingIds.has(rule.id);
            return (
              <li key={rule.id} className={cn(open && "bg-sprout")}>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={`rule-detail-${rule.id}`}
                  onClick={() => setSelectedRuleId(open ? null : rule.id)}
                  className="flex w-full cursor-pointer appearance-none items-start gap-3 border-0 bg-transparent px-3 py-2.5 text-left transition-colors hover:bg-sprout focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-leaf-2"
                >
                  <span
                    className={cn(
                      "mt-px inline-flex h-6 min-w-10 shrink-0 items-center justify-center rounded-sm border px-1.5 text-[11px] font-bold tracking-[0.04em]",
                      firing ? "border-warn bg-warn-bg text-warn" : "border-line bg-card text-ink-2",
                    )}
                  >
                    {rule.id}
                  </span>
                  <span className="min-w-0 grow">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="num text-sm leading-snug font-semibold text-ink">
                        {rule.condition}
                      </span>
                      {firing ? (
                        <Badge
                          tone="warn"
                          className="gap-1 px-2 py-0.5 text-[10px] tracking-wide uppercase"
                        >
                          <span className="size-1.5 rounded-full bg-warn" aria-hidden="true" />
                          Firing now
                        </Badge>
                      ) : null}
                    </span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-ink-3">
                      {rule.action}
                    </span>
                  </span>
                  <span className="mt-0.5 hidden shrink-0 rounded-full border border-line bg-card px-2 py-0.5 text-[10.5px] font-semibold text-ink-3 sm:inline-flex">
                    {ruleScope(rule)}
                  </span>
                  <ChevronDown
                    size={16}
                    strokeWidth={1.8}
                    aria-hidden="true"
                    className={cn(
                      "mt-1 shrink-0 text-ink-3 transition-transform duration-150 motion-reduce:transition-none",
                      open && "rotate-180",
                    )}
                  />
                </button>
                {open ? (
                  <div
                    id={`rule-detail-${rule.id}`}
                    className="border-t border-line bg-card px-3 py-2.5 sm:pl-[3.25rem]"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-0.5 text-[10.5px] font-bold tracking-[0.08em] text-ink-3 uppercase">
                        Drives
                      </span>
                      {rule.keys.map((key) => {
                        const Glyph = ACTUATOR_ICONS[key];
                        return (
                          <span
                            key={key}
                            className="inline-flex items-center gap-1 rounded-full border border-line bg-bg px-2 py-0.5 text-[11.5px] font-semibold text-ink-2"
                          >
                            <Glyph size={12} strokeWidth={2} aria-hidden="true" />
                            {ACTUATOR_BY_KEY[key].label}
                          </span>
                        );
                      })}
                    </div>
                    <p className="mt-1.5 text-[11.5px] leading-relaxed text-ink-3">
                      Highlighted in the actuator list above.
                      {rule.alert ? ` Also raises the ${rule.alert}.` : ""}
                      <span className="sm:hidden"> Applies to: {ruleScope(rule)}.</span>
                    </p>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
        <p className="mt-3 flex items-start gap-1.5 text-[11.5px] leading-relaxed text-ink-3">
          <Info size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            Rules are evaluated independently, so several can fire at once. From SPEC-KINIGI-AIR-002 §2
            and the soil override actions.
          </span>
        </p>
      </Card>
    </>
  );
}
