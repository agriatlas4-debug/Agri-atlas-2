"use client";

/* ==========================================================================
   Page: Camera & plant health — verdict first, then the evidence (live camera
   and AI photo check), then the field check and its log, then the reference
   signs of a healthy Kinigi plant. Visual signs are always combined with the
   soil reading; wilting alone is never treated as a diagnosis.
   ========================================================================== */

import type { Level } from "@agri/contracts";
import { ClipboardCheck, Droplets, StickyNote } from "lucide-react";
import { useState } from "react";

import { CamCard, DiseaseRiskBand, PhotoCard, SoilNow } from "@/components/cards";
import { Badge, badgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardActions, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { fmt, dt } from "@/lib/format";
import { Icon } from "@/lib/icons";
import { specFor } from "@/lib/spec";
import { toast } from "@/lib/toast";
import { stageNow } from "@/lib/time";
import { useFarm } from "@/state/farm-provider";

const SIGN_NAMES: Record<string, string> = {
  healthy: "Healthy",
  droop: "Slight drooping",
  curl: "Leaf curling",
  wilt: "Severe wilting",
  scorch: "Leaf scorch",
  stunt: "Stunted",
};

function Sign({
  id,
  title,
  detail,
  checked,
  onToggle,
}: {
  id: string;
  title: string;
  detail: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <label className="check">
      <input type="checkbox" name="sign" value={id} checked={checked} onChange={onToggle} />
      <span>
        <b>{title}</b>
        <br />
        <span className="small muted">{detail}</span>
      </span>
    </label>
  );
}

export function HealthPage() {
  const { readings, settings, inspections, addInspection } = useFarm();
  const [signs, setSigns] = useState<string[]>([]);
  const [recover, setRecover] = useState("untested");
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState("");
  const [result, setResult] = useState<{ level: Level; result: string; text: string } | null>(null);
  const [checkOpen, setCheckOpen] = useState(false);

  const stage = stageNow(settings.planting).id;

  const toggle = (id: string) =>
    setSigns((current) => (current.includes(id) ? current.filter((s) => s !== id) : [...current, id]));

  const assess = (picked: string[], recovery: string) => {
    const moistSpec = specFor("moist", stage);
    const moisture = readings.moist;
    const range = moistSpec ? moistSpec.g[0] + "–" + moistSpec.g[1] + "% FC" : "the stage range";
    const dry = Boolean(moistSpec && moisture != null && moisture < moistSpec.g[0]);
    const has = (key: string) => picked.includes(key);

    const advanced = has("wilt") || has("scorch") || has("stunt");
    const early = has("droop") || has("curl");
    const soil = `Soil moisture reads ${fmt("moist", moisture)}% FC against an optimum of ${range}.`;
    const disease =
      "Potato diseases can also cause wilting. Cut a stem near the base and look for brown vascular rings or ooze, isolate affected plants and call your agronomist.";

    if (advanced) {
      if (dry || recovery === "yes") {
        return {
          level: "crit" as Level,
          result: "Advanced water stress",
          text: `${soil} Irrigate now to bring the root zone back to ${range}, then recheck within a few hours. Keep moisture steady to avoid misshapen tubers.`,
        };
      }
      if (recovery === "no") {
        return {
          level: "crit" as Level,
          result: "Wilting with moist soil",
          text: `${soil} The soil isn't dry and plants don't recover after water, so this is likely not water stress. ${disease}`,
        };
      }
      return {
        level: "warn" as Level,
        result: "Advanced signs, soil not dry",
        text: `${soil} Water a few affected plants and recheck. If they firm up, treat as water stress; if they stay wilted, suspect disease. ${disease}`,
      };
    }

    if (early) {
      if (dry) {
        return {
          level: "warn" as Level,
          result: "Early water stress",
          text: `${soil} Plants are still green but losing firmness. Raise moisture to ${range} before it progresses to severe wilting or leaf scorch.`,
        };
      }
      if (recovery === "no") {
        return {
          level: "warn" as Level,
          result: "Possible disease",
          text: `${soil} Drooping that doesn't recover with moist soil needs a closer look. ${disease}`,
        };
      }
      return {
        level: "info" as Level,
        result: "Likely midday heat wilting",
        text: `${soil} Light drooping in the hottest hours is common. Check again early in the morning: firm plants at dawn need no action. Air temperature now is ${fmt("airTemp", readings.airTemp)} °C.`,
      };
    }

    if (has("healthy")) {
      return {
        level: "good" as Level,
        result: "Healthy plant",
        text: `Good turgidity, green leaves and upright growth. ${soil}`,
      };
    }
    return null;
  };

  const runAssess = () => {
    const message = note.trim().length > 500 ? "Notes must be 500 characters or fewer." : "";
    setNoteError(message);
    if (message) return false;
    const outcome = assess(signs, recover);
    if (!outcome) {
      toast("Tick at least one sign first");
      return false;
    }
    setResult(outcome);
    void addInspection({
      level: outcome.level,
      result: outcome.result,
      signs: signs.map((s) => SIGN_NAMES[s]).join(", "),
      note: note.trim(),
    });
    return true;
  };

  return (
    <>
      <DiseaseRiskBand />
      <div className="grid g-main items-start">
        <CamCard />
        <PhotoCard showRequest={false} />
      </div>
      <div className="grid g-main items-start">
        <Card>
          <CardHeader>
            <CardTitle>
              <Icon name="leaf" size={18} /> Field check
            </CardTitle>
            <CardActions className="tiny muted">Tick what you see on the plants</CardActions>
          </CardHeader>
          <p className="small muted" style={{ margin: 0 }}>
            Record what you see on the plants and combine it with the live soil reading.
          </p>
          <div id="soilNow" className="mt-3">
            <SoilNow />
          </div>
          <div id="assessOut">
            {result ? (
              <div className={`result ${result.level} mt-3`}>
                <h3>{result.result}</h3>
                <p className="small" style={{ margin: 0 }}>
                  {result.text}
                </p>
                <p className="tiny muted" style={{ margin: "10px 0 0" }}>
                  Don't diagnose from wilting alone. Check the whole plant: stem position, leaf firmness and leaf
                  colour.
                </p>
              </div>
            ) : (
              <p className="small muted mt-3 mb-0">
                Tick the signs you see and press Assess plant. The result combines your observations with the live
                soil-moisture reading, because wilting alone is not a diagnosis.
              </p>
            )}
          </div>
          <div className="mt-3">
            <Button variant="primary" id="openFieldCheck" type="button" onClick={() => setCheckOpen(true)}>
              <Icon name="check" size={16} /> Open field check
            </Button>
          </div>
          <Sheet open={checkOpen} onOpenChange={setCheckOpen}>
            <SheetContent>
              <SheetHeader>
                <SheetTitle>Field check</SheetTitle>
                <SheetDescription>Tick what you see on the plants, then assess against the live soil reading.</SheetDescription>
              </SheetHeader>
              <SheetBody>
                <form
                  id="checkForm"
                  className="grid"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (runAssess()) setCheckOpen(false);
                  }}
                >
                  <div className="small" style={{ fontWeight: 700, color: "var(--good)" }}>
                    Healthy
                  </div>
                  <Sign
                    id="healthy"
                    title="Upright, firm, green"
                    detail="Leaves open and firm, canopy growing"
                    checked={signs.includes("healthy")}
                    onToggle={() => toggle("healthy")}
                  />
                  <div className="small" style={{ fontWeight: 700, color: "var(--warn)", marginTop: 4 }}>
                    Early signs
                  </div>
                  <Sign
                    id="droop"
                    title="Slight drooping"
                    detail="Still green, but leaves lose firmness and hang slightly, often in the heat of the day"
                    checked={signs.includes("droop")}
                    onToggle={() => toggle("droop")}
                  />
                  <Sign
                    id="curl"
                    title="Leaf curling or rolling"
                    detail="Plant still green, no yellowing; the plant is cutting leaf area to save water"
                    checked={signs.includes("curl")}
                    onToggle={() => toggle("curl")}
                  />
                  <div className="small" style={{ fontWeight: 700, color: "var(--crit)", marginTop: 4 }}>
                    Advanced signs
                  </div>
                  <Sign
                    id="wilt"
                    title="Severe wilting"
                    detail="Leaves and stems hang markedly downward"
                    checked={signs.includes("wilt")}
                    onToggle={() => toggle("wilt")}
                  />
                  <Sign
                    id="scorch"
                    title="Browning or leaf scorch"
                    detail="Brown, dry leaf margins and leaves"
                    checked={signs.includes("scorch")}
                    onToggle={() => toggle("scorch")}
                  />
                  <Sign
                    id="stunt"
                    title="Stunted growth"
                    detail="Reduced leaf expansion, slower overall growth"
                    checked={signs.includes("stunt")}
                    onToggle={() => toggle("stunt")}
                  />
                  <label className="f">
                    Does the plant recover after watering or rain?
                    <Select value={recover} onValueChange={setRecover}>
                      <SelectTrigger aria-label="Does the plant recover after watering or rain?" icon={Droplets}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="untested">Not checked yet</SelectItem>
                        <SelectItem value="yes">Yes, it firms up</SelectItem>
                        <SelectItem value="no">No, it stays wilted</SelectItem>
                      </SelectContent>
                    </Select>
                  </label>
                  <label className="f">
                    Notes{" "}
                    <Input
                      id="check-note"
                      name="note"
                      icon={StickyNote}
                      placeholder="Row, plant count, anything unusual"
                      value={note}
                      aria-invalid={Boolean(noteError)}
                      aria-describedby={noteError ? "check-note-error" : undefined}
                      onChange={(event) => {
                        setNote(event.target.value);
                        setNoteError("");
                      }}
                    />
                    <FieldError id="check-note-error">{noteError}</FieldError>
                  </label>
                </form>
              </SheetBody>
              <SheetFooter>
                <Button variant="primary" id="assessBtn" type="submit" form="checkForm">
                  <Icon name="check" size={16} /> Assess plant
                </Button>
              </SheetFooter>
            </SheetContent>
          </Sheet>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              <Icon name="cal" size={18} /> Field assessment log
            </CardTitle>
            <CardActions className="tiny muted">
              {inspections.length ? `${inspections.length} recorded` : ""}
            </CardActions>
          </CardHeader>
          {inspections.length ? (
            <div className="list">
              {inspections.slice(0, 8).map((i) => (
                <div key={i.id} className="row">
                  <Badge tone={badgeTone(i.level)}>{i.result}</Badge>
                  <div className="grow small">
                    {i.signs || "No signs ticked"}
                    {i.note ? (
                      <>
                        <br />
                        <span className="muted">{i.note}</span>
                      </>
                    ) : null}
                  </div>
                  <div className="tiny muted">{dt(i.t)}</div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState
              icon={ClipboardCheck}
              title="No field assessments yet"
              description="Record the signs you see on the plants; each field-check entry is saved on the farm server."
              className="py-7"
              action={
                <Button type="button" variant="primary" size="sm" onClick={() => setCheckOpen(true)}>
                  <Icon name="check" size={15} /> Open field check
                </Button>
              }
            />
          )}
        </Card>
      </div>
      <section className="note health-ref" aria-label="What a healthy Kinigi plant looks like">
        <div className="health-ref-head">
          <Icon name="leaf" size={16} /> What a healthy Kinigi plant looks like
        </div>
        <dl className="ref-list">
          <div>
            <dt>Stem</dt>
            <dd>Upright, firm and green; branches support the canopy.</dd>
          </div>
          <div>
            <dt>Leaves</dt>
            <dd>Green, open and firm, not limp or rolled.</dd>
          </div>
          <div>
            <dt>Canopy</dt>
            <dd>Reasonably full and actively growing.</dd>
          </div>
          <div>
            <dt>Tubers</dt>
            <dd>Firm, normally shaped, no soft rot, shrivelling or cracking.</dd>
          </div>
        </dl>
      </section>
    </>
  );
}
