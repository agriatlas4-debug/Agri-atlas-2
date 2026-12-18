"use client";

/* ==========================================================================
   Page: Controls — actuator switches, rules firing now and the rule set.

   Rule set is a table backed by the server's crop rule profiles. Operators
   can switch the crop being grown, edit built-in rules, add/remove custom
   rules and reset one crop to its defaults from a right-side Sheet. Viewer
   accounts stay read-only.
   ========================================================================== */

import {
  RULE_CROPS,
  RULE_OPERATORS,
  RULE_SENSORS,
  RULE_STAGES,
  SENSOR_LIMITS,
  type ActuatorKey,
  type ActuatorMode,
  type RuleConfig,
  type RuleCrop,
  type RuleLevel,
  type RuleOperator,
  type RuleSensor,
  type RuleStage,
  type RuleThresholdKey,
} from "@agri/contracts";
import {
  Activity,
  ArrowDownToLine,
  ArrowUpDown,
  Beaker,
  Bell,
  CloudDrizzle,
  Droplet,
  Droplets,
  Eye,
  Fan,
  FlaskConical,
  Gauge,
  Info,
  ListChecks,
  Pencil,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sprout,
  SunMedium,
  Thermometer,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { useState, type FormEvent } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardActions, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { isReadOnlyRole } from "@/lib/account";
import { ACTUATORS, ON_WORD, STAGES } from "@/lib/config";
import { Icon } from "@/lib/icons";
import {
  RULE_LEVEL_META,
  RULE_OPERATOR_META,
  RULE_SENSOR_META,
  isRuleUnfitted,
  newRuleConfig,
  nextCustomRuleId,
  ruleActionText,
  ruleConditionText,
  ruleScopeText,
} from "@/lib/rules";
import { toast } from "@/lib/toast";
import { stageNow } from "@/lib/time";
import { cn } from "@/lib/utils";
import { focusFirstError, maxTextError, numberError, type Errors } from "@/lib/validation";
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

type ThresholdField = "threshold1" | "threshold2" | "threshold3" | "threshold4";
type RuleEditorField = ThresholdField | "stages" | "actuators" | "alert";

interface RuleDraft {
  id: string;
  builtin: boolean;
  enabled: boolean;
  sensor: RuleSensor;
  operator: RuleOperator;
  thresholds: Record<RuleThresholdKey, string>;
  stages: RuleStage[];
  actuators: ActuatorKey[];
  level: RuleLevel;
  alert: string;
}

function draftFromRule(rule: RuleConfig): RuleDraft {
  return {
    id: rule.id,
    builtin: rule.builtin,
    enabled: rule.enabled,
    sensor: rule.sensor,
    operator: rule.operator,
    thresholds: {
      "1": String(rule.thresholds["1"]),
      "2": String(rule.thresholds["2"]),
      "3": String(rule.thresholds["3"]),
      "4": String(rule.thresholds["4"]),
    },
    stages: [...rule.stages],
    actuators: [...rule.actuators],
    level: rule.level,
    alert: rule.alert,
  };
}

function draftFromNew(id: string): RuleDraft {
  return draftFromRule(newRuleConfig(id));
}

function chipClass(active: boolean): string {
  return cn(
    "inline-flex cursor-pointer appearance-none items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60",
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

function ruleStatus(rule: RuleConfig, firing: boolean): { tone: "warn" | "info" | "none"; label: string } {
  if (isRuleUnfitted(rule.sensor)) return { tone: "none", label: "No O₂ sensor fitted" };
  if (!rule.enabled) return { tone: "none", label: "Disabled" };
  if (firing) return { tone: "warn", label: "Firing now" };
  return { tone: "info", label: "Armed" };
}

function formatUpdated(value: string): string {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return value;
  return new Date(timestamp).toLocaleString([], {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ControlsPage() {
  const {
    ready,
    actions,
    hits,
    settings,
    setOverride,
    rulesOverview,
    saveRules,
    switchRuleCrop,
    resetRules,
  } = useFarm();
  const { user } = useAuth();
  const [pending, setPending] = useState<Partial<Record<ActuatorKey, boolean>>>({});
  const [stageFilter, setStageFilter] = useState<number | "all">("all");
  const [cropBusy, setCropBusy] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [draft, setDraft] = useState<RuleDraft | null>(null);
  const [editorErrors, setEditorErrors] = useState<Errors<RuleEditorField>>({});
  const [editorError, setEditorError] = useState<string | null>(null);
  const [editorBusy, setEditorBusy] = useState(false);
  const currentStage = stageNow(settings.planting);
  const stage = currentStage.id;
  const readOnly = isReadOnlyRole(user?.role);

  const rules = rulesOverview?.rules ?? [];
  const activeCrop: RuleCrop = rulesOverview?.crop ?? "Potato";
  const crops: readonly RuleCrop[] = rulesOverview?.crops ?? RULE_CROPS;
  const isDefault = rulesOverview?.is_default ?? true;
  const rulesLoaded = Boolean(rulesOverview);
  const firingIds = new Set(hits.map((hit) => hit.id));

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
    stageFilter === "all" ? rules : rules.filter((rule) => rule.stages.includes(stageFilter as RuleStage));

  const pickStage = (next: number | "all") => setStageFilter(next);

  const clearEditorError = (field: RuleEditorField) => {
    setEditorErrors((current) => ({ ...current, [field]: undefined }));
  };

  const closeEditor = () => {
    if (editorBusy) return;
    setEditorOpen(false);
    setDraft(null);
    setEditorErrors({});
    setEditorError(null);
  };

  const openRuleEditor = (rule: RuleConfig) => {
    setDraft(draftFromRule(rule));
    setEditorErrors({});
    setEditorError(null);
    setEditorOpen(true);
  };

  const openNewRuleEditor = () => {
    if (!rulesOverview || readOnly || rules.length >= 40) return;
    setDraft(draftFromNew(nextCustomRuleId(rules)));
    setEditorErrors({});
    setEditorError(null);
    setEditorOpen(true);
  };

  const patchDraft = (patch: Partial<RuleDraft>) => {
    setDraft((current) => (current ? { ...current, ...patch } : current));
  };

  const changeSensor = (sensor: RuleSensor) => {
    patchDraft({ sensor });
    setEditorErrors((current) => ({
      ...current,
      threshold1: undefined,
      threshold2: undefined,
      threshold3: undefined,
      threshold4: undefined,
    }));
  };

  const toggleStage = (item: RuleStage) => {
    if (!draft) return;
    const next = draft.stages.includes(item)
      ? draft.stages.filter((value) => value !== item)
      : [...draft.stages, item].sort((a, b) => a - b);
    patchDraft({ stages: next });
    clearEditorError("stages");
  };

  const toggleActuator = (key: ActuatorKey) => {
    if (!draft) return;
    const next = draft.actuators.includes(key)
      ? draft.actuators.filter((value) => value !== key)
      : [...draft.actuators, key];
    patchDraft({ actuators: next });
    clearEditorError("actuators");
  };

  const changeCrop = async (value: string) => {
    if (readOnly || cropBusy || !rulesOverview) return;
    if (!(RULE_CROPS as readonly string[]).includes(value)) return;
    const crop = value as RuleCrop;
    if (crop === activeCrop) return;
    setCropBusy(true);
    try {
      const overview = await switchRuleCrop(crop);
      setEditorOpen(false);
      setDraft(null);
      toast(`${overview.crop} rule profile loaded`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not switch crop");
    } finally {
      setCropBusy(false);
    }
  };

  const resetCropRules = async () => {
    if (readOnly) return;
    setCropBusy(true);
    try {
      const overview = await resetRules();
      setEditorOpen(false);
      setDraft(null);
      toast(`${overview.crop} rules reset to defaults`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not reset rules");
    } finally {
      setCropBusy(false);
    }
  };

  const submitRule = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft || readOnly) return;

    const [low, high] = SENSOR_LIMITS[draft.sensor];
    const thresholdErrors: Partial<Record<ThresholdField, string | null>> = {};
    for (const item of RULE_STAGES) {
      const field = `threshold${item}` as ThresholdField;
      thresholdErrors[field] = numberError(
        draft.thresholds[String(item) as RuleThresholdKey],
        `Stage ${item} threshold`,
        { min: low, max: high, required: true },
      );
    }
    const nextErrors: Errors<RuleEditorField> = {
      ...thresholdErrors,
      stages: draft.stages.length ? null : "Select at least one crop stage.",
      actuators: draft.actuators.length ? null : "Select at least one actuator.",
      alert: maxTextError(draft.alert, "Alert message", 160),
    };
    setEditorErrors(nextErrors);
    setEditorError(null);
    if (Object.values(nextErrors).some(Boolean)) {
      focusFirstError(event.currentTarget, nextErrors);
      return;
    }

    const thresholds = {} as Record<RuleThresholdKey, number>;
    for (const item of RULE_STAGES) {
      const key = String(item) as RuleThresholdKey;
      thresholds[key] = Number(draft.thresholds[key]);
    }
    const savedRule: RuleConfig = {
      id: draft.id,
      builtin: draft.builtin,
      enabled: draft.enabled,
      sensor: draft.sensor,
      operator: draft.operator,
      thresholds,
      stages: [...draft.stages].sort((a, b) => a - b),
      actuators: [...draft.actuators],
      level: draft.level,
      alert: draft.alert.trim(),
    };
    const nextRules = rules.some((rule) => rule.id === draft.id)
      ? rules.map((rule) => (rule.id === draft.id ? savedRule : rule))
      : [...rules, savedRule];

    setEditorBusy(true);
    try {
      await saveRules(nextRules);
      setEditorOpen(false);
      setDraft(null);
      setEditorErrors({});
      setEditorError(null);
      toast(`${savedRule.id} saved for ${activeCrop}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not save rule";
      setEditorError(message);
      toast(message);
    } finally {
      setEditorBusy(false);
    }
  };

  const deleteDraftRule = async () => {
    if (!draft || draft.builtin || readOnly) return;
    setEditorBusy(true);
    setEditorError(null);
    try {
      await saveRules(rules.filter((rule) => rule.id !== draft.id));
      toast(`${draft.id} deleted`);
      setEditorOpen(false);
      setDraft(null);
      setEditorErrors({});
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not delete rule";
      setEditorError(message);
      toast(message);
    } finally {
      setEditorBusy(false);
    }
  };

  const isNewDraft = draft ? !rules.some((rule) => rule.id === draft.id) : false;
  const draftSensor = draft ? RULE_SENSOR_META[draft.sensor] : null;
  const draftLimits = draft ? SENSOR_LIMITS[draft.sensor] : null;
  const draftUnit = draftSensor?.unit.trim() ?? "";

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
                <Badge tone={hits.length ? "warn" : "good"}>
                  {hits.length ? `${hits.length} active` : "All clear"}
                </Badge>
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
                      <div className="mt-0.5 text-xs text-ink-3">
                        Rule {hit.id} · {activeCrop}
                      </div>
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
                    Conditions are inside the stage {stage || "–"} limits for {activeCrop}.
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
            <span className="tiny muted">
              {visibleRules.length} of {rules.length} rules
            </span>
          </CardActions>
        </CardHeader>
        <p className="-mt-1 mb-3 text-xs leading-relaxed text-ink-3">
          Choose the crop being grown to load its saved rule profile. Each crop keeps its own thresholds, stage scope,
          actuators and alerts; changes are applied to the next reading immediately.
        </p>

        <div className="mb-3 flex flex-wrap items-end gap-x-3 gap-y-2 rounded-md border border-line bg-bg px-3 py-2">
          <label className="f w-full sm:w-[220px]">
            Crop being grown
            <Select
              value={activeCrop}
              onValueChange={(value) => void changeCrop(value)}
              disabled={readOnly || cropBusy || !rulesLoaded}
            >
              <SelectTrigger icon={Sprout} aria-label="Crop being grown" className="h-11">
                <SelectValue placeholder="Choose crop" />
              </SelectTrigger>
              <SelectContent>
                {crops.map((crop) => (
                  <SelectItem key={crop} value={crop}>
                    {crop}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <div className="flex min-w-0 flex-wrap items-center gap-2 sm:pb-1.5">
            {rulesLoaded ? (
              <Badge tone={isDefault ? "none" : "info"}>{isDefault ? "Crop defaults" : "Custom saved"}</Badge>
            ) : null}
            {rulesLoaded && !isDefault && rulesOverview?.updated_at ? (
              <span className="text-[11.5px] text-ink-3" title={rulesOverview.updated_at}>
                Saved {formatUpdated(rulesOverview.updated_at)}
              </span>
            ) : null}
            <Button
              variant="primary"
              size="sm"
              type="button"
              disabled={readOnly || cropBusy || !rulesLoaded || rules.length >= 40}
              onClick={openNewRuleEditor}
            >
              <Plus size={14} aria-hidden="true" /> Add rule
            </Button>
            <ConfirmAction
              label={
                <span className="inline-flex items-center gap-1.5">
                  <RotateCcw size={14} aria-hidden="true" /> Reset crop
                </span>
              }
              title={`Reset ${activeCrop} rules to defaults?`}
              description="Custom rules and edited thresholds for this crop are removed. Other crops keep their saved rules."
              confirmLabel="Reset crop"
              variant="default"
              size="sm"
              disabled={readOnly || cropBusy || !rulesLoaded || isDefault}
              busy={cropBusy}
              onConfirm={resetCropRules}
            />
          </div>
        </div>

        {readOnly ? (
          <p className="mb-3 rounded-sm border border-line bg-bg px-3 py-2 text-xs leading-relaxed text-ink-2">
            This account is read-only. You can inspect rules and crop profiles, but an Admin or operator must change
            them.
          </p>
        ) : null}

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
                {rules.length}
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

        {rulesLoaded ? (
          <Table className="min-w-[820px] font-sans">
            <THead>
              <TR>
                <TH>Rule</TH>
                <TH>Condition</TH>
                <TH>Action</TH>
                <TH>Stages</TH>
                <TH>Status</TH>
                <TH className="text-right">Edit</TH>
              </TR>
            </THead>
            <TBody>
              {visibleRules.length ? (
                visibleRules.map((rule) => {
                  const unfitted = isRuleUnfitted(rule.sensor);
                  const firing = firingIds.has(rule.id) && rule.enabled && !unfitted;
                  const status = ruleStatus(rule, firing);
                  return (
                    <TR key={rule.id} className={cn(firing && "bg-sprout/60")}>
                      <TD className="whitespace-nowrap align-top">
                        <span
                          className={cn(
                            "inline-flex h-6 min-w-10 items-center justify-center rounded-sm border px-1.5 text-[11px] font-bold tracking-[0.04em]",
                            firing ? "border-warn bg-warn-bg text-warn" : "border-line bg-card text-ink-2",
                          )}
                        >
                          {rule.id}
                        </span>
                        <span className="mt-1 block text-[10.5px] font-medium text-ink-3">
                          {rule.builtin ? "Built-in" : "Custom"}
                        </span>
                      </TD>
                      <TD className="max-w-[300px] align-top whitespace-normal">
                        <span className="num block text-[13px] leading-snug font-semibold text-ink">
                          {ruleConditionText(rule)}
                        </span>
                        {rule.alert ? (
                          <span className="mt-0.5 block text-[11px] leading-snug text-ink-3">{rule.alert}</span>
                        ) : null}
                      </TD>
                      <TD className="max-w-[210px] align-top text-[12.5px] leading-snug whitespace-normal text-ink-2">
                        {ruleActionText(rule)}
                      </TD>
                      <TD className="align-top text-[12px] whitespace-nowrap text-ink-2">
                        {ruleScopeText(rule)}
                      </TD>
                      <TD className="align-top">
                        <Badge
                          tone={status.tone}
                          className={cn(
                            "gap-1 px-2 py-0.5 text-[10.5px]",
                            firing && "tracking-wide uppercase",
                          )}
                        >
                          {firing ? <span className="size-1.5 rounded-full bg-warn" aria-hidden="true" /> : null}
                          {status.label}
                        </Badge>
                      </TD>
                      <TD className="text-right align-top whitespace-nowrap">
                        <Button
                          type="button"
                          variant="default"
                          size="sm"
                          className="h-10 px-3"
                          onClick={() => openRuleEditor(rule)}
                          aria-label={`${readOnly ? "View" : "Edit"} rule ${rule.id}`}
                        >
                          {readOnly ? (
                            <Eye size={13} aria-hidden="true" />
                          ) : (
                            <Pencil size={13} aria-hidden="true" />
                          )}
                          {readOnly ? "View" : "Edit"}
                        </Button>
                      </TD>
                    </TR>
                  );
                })
              ) : (
                <TR>
                  <TD colSpan={6} className="py-6 text-center text-[12.5px] text-ink-3">
                    No rules apply in this stage.
                  </TD>
                </TR>
              )}
            </TBody>
          </Table>
        ) : (
          <div className="rounded-md border border-line bg-bg px-3 py-6 text-center text-xs text-ink-3">
            {ready ? "Rule profiles could not be loaded. Reload the page or check the API." : "Loading saved rule profile…"}
          </div>
        )}

        <p className="mt-3 flex items-start gap-1.5 text-[11.5px] leading-relaxed text-ink-3">
          <Info size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            Rules are evaluated independently, so several can fire at once. Each crop keeps its own profile; R5 stays
            saved but never fires because no soil O₂ probe is fitted. From SPEC-KINIGI-AIR-002 §2 and the soil override
            actions.
          </span>
        </p>
      </Card>

      <Sheet
        open={editorOpen}
        onOpenChange={(open) => {
          if (!open) closeEditor();
        }}
      >
        <SheetContent>
          <SheetHeader>
            <SheetTitle>
              {isNewDraft ? "New custom rule" : draft?.builtin ? "Edit built-in rule" : "Edit custom rule"}
              {draft ? ` ${draft.id}` : ""}
            </SheetTitle>
            <SheetDescription>
              {draft
                ? `${draft.id} belongs to the ${activeCrop} profile. ${readOnly ? "Read-only view." : "Changes save on the server and re-evaluate immediately."}`
                : "Configure a crop rule."}
            </SheetDescription>
          </SheetHeader>
          <SheetBody>
            {draft ? (
              <form
                id="ruleEditorForm"
                className="grid grid-cols-1 gap-3"
                noValidate
                onSubmit={(event) => void submitRule(event)}
              >
                {readOnly ? (
                  <p className="rounded-sm border border-line bg-bg px-3 py-2 text-xs leading-relaxed text-ink-2">
                    Viewer accounts are read-only. Ask an Admin or operator to change these rules.
                  </p>
                ) : null}

                <div className="flex items-center justify-between gap-3 rounded-md border border-line bg-bg px-3 py-2.5">
                  <div>
                    <div id="rule-enabled-label" className="text-[13px] font-semibold text-ink">
                      Rule enabled
                    </div>
                    <div className="mt-0.5 text-[11.5px] leading-snug text-ink-3">
                      Disabled rules stay saved but never fire.
                    </div>
                  </div>
                  <Switch
                    checked={draft.enabled}
                    onCheckedChange={(checked) => patchDraft({ enabled: checked })}
                    disabled={readOnly || editorBusy}
                    aria-labelledby="rule-enabled-label"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3">
                  <label className="f">
                    Sensor
                    <Select
                      value={draft.sensor}
                      onValueChange={(value) => {
                        if ((RULE_SENSORS as readonly string[]).includes(value)) changeSensor(value as RuleSensor);
                      }}
                      disabled={readOnly || editorBusy}
                    >
                      <SelectTrigger icon={Gauge} aria-label="Rule sensor">
                        <SelectValue placeholder="Select sensor" />
                      </SelectTrigger>
                      <SelectContent>
                        {RULE_SENSORS.map((sensor) => (
                          <SelectItem key={sensor} value={sensor}>
                            {RULE_SENSOR_META[sensor].label}
                            {isRuleUnfitted(sensor) ? " (not fitted)" : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </label>
                  <label className="f">
                    Operator
                    <Select
                      value={draft.operator}
                      onValueChange={(value) => {
                        if ((RULE_OPERATORS as readonly string[]).includes(value)) {
                          patchDraft({ operator: value as RuleOperator });
                        }
                      }}
                      disabled={readOnly || editorBusy}
                    >
                      <SelectTrigger icon={ArrowUpDown} aria-label="Rule operator">
                        <SelectValue placeholder="Select operator" />
                      </SelectTrigger>
                      <SelectContent>
                        {RULE_OPERATORS.map((operator) => (
                          <SelectItem key={operator} value={operator}>
                            {RULE_OPERATOR_META[operator].label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </label>
                </div>

                {isRuleUnfitted(draft.sensor) ? (
                  <p className="rounded-sm border border-line bg-bg px-3 py-2 text-[11.5px] leading-relaxed text-ink-2">
                    No soil O₂ probe is fitted on this farm. This rule stays saved for reference but is never evaluated
                    or fired.
                  </p>
                ) : null}

                <div>
                  <div className="text-[13px] font-semibold text-ink-2">Thresholds by crop stage</div>
                  <p className="mt-0.5 text-[11.5px] leading-snug text-ink-3">
                    Every stage needs a value from {draftLimits?.[0]} to {draftLimits?.[1]}
                    {draftUnit ? ` ${draftUnit}` : ""}. The rule reads the threshold for the current stage only.
                  </p>
                  <div className="mt-2 grid grid-cols-1 gap-3">
                    {STAGES.map((item) => {
                      const key = String(item.id) as RuleThresholdKey;
                      const field = `threshold${item.id}` as ThresholdField;
                      return (
                        <label key={item.id} className="f text-[12px]">
                          Stage {item.id} · {item.name}
                          <Input
                            id={`rule-${field}`}
                            name={field}
                            icon={Activity}
                            placeholder="e.g. 30"
                            type="number"
                            step="any"
                            inputMode="decimal"
                            value={draft.thresholds[key]}
                            disabled={readOnly || editorBusy}
                            aria-invalid={Boolean(editorErrors[field])}
                            aria-describedby={editorErrors[field] ? `rule-${field}-error` : undefined}
                            onChange={(event) => {
                              const value = event.target.value;
                              setDraft((current) =>
                                current
                                  ? { ...current, thresholds: { ...current.thresholds, [key]: value } }
                                  : current,
                              );
                              clearEditorError(field);
                            }}
                          />
                          <FieldError id={`rule-${field}-error`}>{editorErrors[field]}</FieldError>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <fieldset
                  name="stages"
                  tabIndex={-1}
                  aria-labelledby="rule-stages-label"
                  className="m-0 min-w-0 rounded-sm border-0 p-0 outline-none"
                >
                  <div id="rule-stages-label" className="text-[13px] font-semibold text-ink-2">
                    Applies in stages
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {STAGES.map((item) => {
                      const active = draft.stages.includes(item.id as RuleStage);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={active}
                          disabled={readOnly || editorBusy}
                          onClick={() => toggleStage(item.id as RuleStage)}
                          className={chipClass(active)}
                        >
                          Stage {item.id}
                          <span
                            className={cn(
                              "text-[10px] font-normal",
                              active ? "text-on-leaf/80" : "text-ink-3",
                            )}
                          >
                            {item.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <FieldError id="rule-stages-error">{editorErrors.stages}</FieldError>
                </fieldset>

                <fieldset
                  name="actuators"
                  tabIndex={-1}
                  aria-labelledby="rule-actuators-label"
                  className="m-0 min-w-0 rounded-sm border-0 p-0 outline-none"
                >
                  <div id="rule-actuators-label" className="text-[13px] font-semibold text-ink-2">
                    Driven actuators
                  </div>
                  <p className="mt-0.5 text-[11.5px] leading-snug text-ink-3">
                    Every selected actuator turns on while this rule matches.
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {ACTUATORS.map((actuator) => {
                      const active = draft.actuators.includes(actuator.k);
                      const Glyph = ACTUATOR_ICONS[actuator.k];
                      return (
                        <button
                          key={actuator.k}
                          type="button"
                          aria-pressed={active}
                          disabled={readOnly || editorBusy}
                          onClick={() => toggleActuator(actuator.k)}
                          className={chipClass(active)}
                        >
                          <Glyph size={13} strokeWidth={2} aria-hidden="true" />
                          {actuator.label}
                        </button>
                      );
                    })}
                  </div>
                  <FieldError id="rule-actuators-error">{editorErrors.actuators}</FieldError>
                </fieldset>

                <div className="grid grid-cols-1 gap-3">
                  <label className="f">
                    Alert level
                    <Select
                      value={draft.level}
                      onValueChange={(value) => {
                        if (value === "info" || value === "warn" || value === "crit") {
                          patchDraft({ level: value });
                        }
                      }}
                      disabled={readOnly || editorBusy}
                    >
                      <SelectTrigger icon={ShieldAlert} aria-label="Alert level">
                        <SelectValue placeholder="Select alert level" />
                      </SelectTrigger>
                      <SelectContent>
                        {(Object.keys(RULE_LEVEL_META) as RuleLevel[]).map((level) => (
                          <SelectItem key={level} value={level}>
                            {RULE_LEVEL_META[level].label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </label>
                  <label className="f">
                    Alert message
                    <Input
                      id="rule-alert"
                      name="alert"
                      icon={Bell}
                      placeholder="e.g. late-blight alert"
                      maxLength={160}
                      value={draft.alert}
                      disabled={readOnly || editorBusy}
                      aria-invalid={Boolean(editorErrors.alert)}
                      aria-describedby={editorErrors.alert ? "rule-alert-error" : undefined}
                      onChange={(event) => {
                        patchDraft({ alert: event.target.value });
                        clearEditorError("alert");
                      }}
                    />
                    <div className="flex items-start justify-between gap-2">
                      <FieldError id="rule-alert-error">{editorErrors.alert}</FieldError>
                      <span className="ml-auto text-[11px] text-ink-3">{draft.alert.trim().length}/160</span>
                    </div>
                  </label>
                </div>

                {editorError ? (
                  <p className="auth-notice is-error" role="alert">
                    {editorError}
                  </p>
                ) : null}
              </form>
            ) : null}
          </SheetBody>
          <SheetFooter>
            {!readOnly && draft && !draft.builtin ? (
              <div className="mr-auto">
                <ConfirmAction
                  label={
                    <span className="inline-flex items-center gap-1.5">
                      <Trash2 size={14} aria-hidden="true" /> Delete rule
                    </span>
                  }
                  title={`Delete ${draft.id}?`}
                  description="This custom rule is removed from the saved crop profile. Built-in rules cannot be deleted."
                  confirmLabel="Delete rule"
                  variant="destructive"
                  size="default"
                  disabled={editorBusy}
                  busy={editorBusy}
                  onConfirm={deleteDraftRule}
                />
              </div>
            ) : null}
            {readOnly ? (
              <Button variant="primary" type="button" onClick={closeEditor}>
                Close
              </Button>
            ) : (
              <>
                <Button variant="default" type="button" disabled={editorBusy} onClick={closeEditor}>
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  type="submit"
                  form="ruleEditorForm"
                  disabled={editorBusy || !draft}
                  aria-busy={editorBusy}
                >
                  Save rule
                </Button>
              </>
            )}
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  );
}
