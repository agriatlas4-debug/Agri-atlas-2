"use client";

/* ==========================================================================
   Page: Controls — actuator modes, rules firing now and the rule set.
   ========================================================================== */

import type { ActuatorKey, ActuatorMode } from "@agri/contracts";

import { Card, CardActions, CardHeader, CardTitle } from "@/components/ui/card";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ACTUATORS, ON_WORD } from "@/lib/config";
import { Icon } from "@/lib/icons";
import { toast } from "@/lib/toast";
import { stageNow } from "@/lib/time";
import { useFarm } from "@/state/farm-provider";
import { cn } from "@/lib/utils";

export function ControlsPage() {
  const { actions, hits, settings, setOverride } = useFarm();
  const stage = stageNow(settings.planting).id;

  const change = async (key: ActuatorKey, mode: ActuatorMode) => {
    try {
      await setOverride(key, mode);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not update actuator");
    }
  };

  return (
    <>
      <div className="grid g-main">
        <Card>
          <CardHeader>
            <CardTitle>
              <Icon name="sliders" size={18} /> Actuators
            </CardTitle>
            <CardActions className="tiny muted">Auto follows the rules below</CardActions>
          </CardHeader>
          <div className="grid">
            {ACTUATORS.map((a) => {
              const state = actions[a.k] ?? { on: false, why: [], mode: "auto" as ActuatorMode };
              const mode = state.mode ?? "auto";
              return (
                <div
                  key={a.k}
                  className={cn(
                    "flex items-center gap-3 rounded-md border border-line p-3",
                    state.on && "border-leaf bg-sprout",
                  )}
                >
                  <div className="grow">
                    <div className="text-sm font-bold">{a.label}</div>
                    <div className="text-xs text-ink-3">
                      {state.on ? ON_WORD[a.k] : "Off"}
                      {state.why.length ? ": " + state.why.join(", ") : ""}
                    </div>
                  </div>
                  <ToggleGroup
                    type="single"
                    value={mode}
                    onValueChange={(next) => next && void change(a.k, next as ActuatorMode)}
                    aria-label={`${a.label} mode`}
                  >
                    {(["auto", "on", "off"] as ActuatorMode[]).map((m) => (
                      <ToggleGroupItem key={m} value={m} data-ovr={`${a.k}:${m}`}>
                        {m[0]!.toUpperCase() + m.slice(1)}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                </div>
              );
            })}
          </div>
        </Card>
        <div className="grid content-start">
          <Card>
            <CardHeader>
              <CardTitle>Rules firing now</CardTitle>
            </CardHeader>
            {hits.length ? (
              <div className="list">
                {hits.map((h) => (
                  <div key={h.id} className="row">
                    <div className={`aic ${h.level}`}>!</div>
                    <div className="grow">
                      <div className="t">{h.msg}</div>
                      <div className="d">Rule {h.id}</div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="small muted">
                No rule is firing. Conditions are inside the stage {stage || "–"} limits.
              </div>
            )}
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
