"use client";

/* ==========================================================================
   Page: Controls — actuator switches, rules firing now and the rule set.
   ========================================================================== */

import type { ActuatorKey, ActuatorMode } from "@agri/contracts";
import {
  ArrowDownToLine,
  Beaker,
  CloudDrizzle,
  Droplet,
  Droplets,
  Fan,
  FlaskConical,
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
import { ACTUATORS, ON_WORD } from "@/lib/config";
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

function detailText(why: string[], busy: boolean): string {
  if (busy) return "Saving…";
  const reason = why.join(", ");
  return reason && !reason.startsWith("Manual override:") ? reason : "";
}

export function ControlsPage() {
  const { actions, hits, settings, setOverride } = useFarm();
  const { user } = useAuth();
  const [pending, setPending] = useState<Partial<Record<ActuatorKey, boolean>>>({});
  const stage = stageNow(settings.planting).id;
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
                    const statusId = `actuator-status-${key}`;

                    return (
                      <div
                        key={key}
                        className={cn(
                          "flex items-center gap-3 rounded-md px-2 py-2.5 transition-colors",
                          state.on && "bg-sprout",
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
          <CardTitle>Rule set</CardTitle>
          <CardActions className="tiny muted">
            From SPEC-KINIGI-AIR-002 §2 and the soil override actions
          </CardActions>
        </CardHeader>
        <div className="code">
          {`STAGE  = day 1–21 Sprouting | 22–50 Vegetative | 51–70 Tuber initiation | 71–115 Tuber bulking
R1  RH > 85%                                  → exhaust fans ON, dehumidifier ON, alert late blight
R2  stage 3 AND air temp > 22 °C              → shade netting DEPLOY, misting PULSE, alert tuber set
R3  stage 4 AND RH > 65%                      → exhaust fans ON (harden skins)
R4  stage 3 AND soil temp (4 cm) > 21 °C      → root-zone drip cooling ON, shade DEPLOY
R5  soil O₂ < 8%                              → irrigation HALT, drainage ENGAGE
R6  pH < 5.0                                  → alkaliniser INJECT (fertigation manifold)
R7  pH > 6.8                                  → acidifier INJECT (fertigation manifold)
IRR moisture < stage optimum AND soil O₂ ≥ 8% → irrigation ON
Rules are evaluated independently, so several can fire at once.`}
        </div>
      </Card>
    </>
  );
}
