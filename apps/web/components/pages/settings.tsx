"use client";

/* ==========================================================================
   Page: Settings �?" farm identity, crop clock, live source and reset.
   ========================================================================== */

import { Button } from "@/components/ui/button";
import { Card, CardActions, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetBody, SheetContent, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { EmailSettings } from "@/components/email-settings";
import { SmsSettings } from "@/components/sms-settings";
import type { FarmSettings } from "@agri/contracts";
import { Clock, Database, Link2, Palette, Pencil, Ruler, Sprout, UserRound } from "lucide-react";
import { useEffect, useState } from "react";

import { clearDeviceToken, fetchDeviceTokenStatus, rotateDeviceToken, type DeviceTokenStatus } from "@/lib/api";
import { Icon } from "@/lib/icons";
import { toast } from "@/lib/toast";
import { isoDateError, numberError, requiredText, type Errors } from "@/lib/validation";
import { useAuth } from "@/state/auth-provider";
import { useFarm } from "@/state/farm-provider";

type FormState = Pick<FarmSettings, "farm" | "manager" | "planting" | "rootDepth" | "theme">;
type ValidatedField = "farm" | "manager" | "planting" | "rootDepth" | "interval";

export function SettingsPage() {
  const { settings, saveSettings, readingsSample, resetFarm, source } = useFarm();
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";
  const [form, setForm] = useState<FormState>({
    farm: settings.farm,
    manager: settings.manager,
    planting: settings.planting,
    rootDepth: settings.rootDepth,
    theme: settings.theme,
  });
  const [interval, setIntervalSeconds] = useState(settings.interval);
  const [origin, setOrigin] = useState("");
  const [deviceToken, setDeviceToken] = useState<DeviceTokenStatus | null>(null);
  const [newToken, setNewToken] = useState("");
  const [tokenBusy, setTokenBusy] = useState(false);
  const [farmSheetOpen, setFarmSheetOpen] = useState(false);
  const [sourceSheetOpen, setSourceSheetOpen] = useState(false);
  const [tokenModalOpen, setTokenModalOpen] = useState(false);
  const [guestToken, setGuestToken] = useState<string | null>(null);
  const [guestSheetOpen, setGuestSheetOpen] = useState(false);
  const [errors, setErrors] = useState<Errors<ValidatedField>>({});

  useEffect(() => {
    setForm({
      farm: settings.farm,
      manager: settings.manager,
      planting: settings.planting,
      rootDepth: settings.rootDepth,
      theme: settings.theme,
    });
    setIntervalSeconds(settings.interval);
  }, [settings]);

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    void fetchDeviceTokenStatus()
      .then(setDeviceToken)
      .catch(() => setDeviceToken(null));
  }, [isAdmin]);

  const commit = (patch: Partial<FarmSettings>) => {
    const next: Errors<ValidatedField> = { ...errors };
    const touched: ValidatedField[] = [];
    if ("farm" in patch) {
      touched.push("farm");
      next.farm = requiredText(patch.farm, "Farm or block name");
    }
    if ("manager" in patch) {
      touched.push("manager");
      next.manager = requiredText(patch.manager, "Manager");
    }
    if ("planting" in patch) {
      touched.push("planting");
      next.planting = isoDateError(patch.planting ?? "", "Planting date");
    }
    if ("rootDepth" in patch) {
      touched.push("rootDepth");
      next.rootDepth = numberError(patch.rootDepth, "Root zone depth", { min: 0, max: 80 });
    }
    if ("interval" in patch) {
      touched.push("interval");
      next.interval = numberError(patch.interval, "Fallback refresh", { min: 1, max: 300, integer: true });
    }
    setErrors(next);
    if (touched.some((field) => next[field])) return;
    void saveSettings(patch)
      .then(() => toast("Saved"))
      .catch((error: unknown) => toast("Could not save settings"));
  };

  const update = (patch: Partial<FormState>) => setForm((current) => ({ ...current, ...patch }));

  // Generate a guest access token
  const generateGuestToken = async () => {
    try {
      setTokenBusy(true);
      const res = await fetch(`${window.location.origin}/api/guest-token`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
      });
      const data = await res.json();
      if (res.ok) {
        setGuestToken(data.token);
        setGuestSheetOpen(true);
      } else {
        toast(error instanceof Error ? error.message : "Could not generate guest token");
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not generate guest token");
    } finally {
      setTokenBusy(false);
    }
  };

  return (
    <div>
      <Card>
        <CardHeader>
          <CardTitle>
            <Icon name="gear" size={18} /> Farm and crop
          </CardTitle>
          <CardActions>
            <Button variant="primary" size="sm" type="button" onClick={() => setFarmSheetOpen(true)}>
              <Pencil size={14} aria-hidden="true" /> Edit
            </Button>
          </CardActions>
        </CardHeader>
        <dl className="grid grid-cols-[150px_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-foreground/60">Farm or block</dt>
          <dd className="font-medium">{form.farm || "?"}"</dd>
          <dt className="text-foreground/60">Manager</dt>
          <dd className="font-medium">{form.manager || "?"}"</dd>
          <dt className="text-foreground/60">Planting date</dt>
          <dd className="font-medium">{form.planting || "?"}"</dd>
          <dt className="text-foreground/60">Root zone depth</dt>
          <dd className="font-medium">{form.rootDepth} cm</dd>
          <dt className="text-foreground/60">Theme</dt>
          <dd className="font-medium capitalize">{form.theme}</dd>
        </dl>
      </Card>

      <Sheet open={farmSheetOpen} onOpenChange={setFarmSheetOpen}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Farm and crop</SheetTitle>
            <SheetDescription>Farm identity and the crop clock. Changes save as you edit.</SheetDescription>
          </SheetHeader>
          <SheetBody>
        <form id="setForm" className="grid grid-cols-1 gap-3" onSubmit={(event) => event.preventDefault()}>
          <label className="f">
            Farm or block name{" "}
            <Input
              id="set-farm"
              name="farm"
              icon={Sprout}
              placeholder="e.g. Kinigi greenhouse A"
              value={form.farm}
              aria-invalid={Boolean(errors.farm)}
              aria-describedby={errors.farm ? "set-farm-error" : undefined}
              onChange={(event) => update({ farm: event.target.value })}
              onBlur={() => commit({ farm: form.farm })}
            />
            <FieldError id="set-farm-error">{errors.farm}</FieldError>
          </label>
          <label className="f">
            Manager{" "}
            <Input
              id="set-manager"
              name="manager"
              icon={UserRound}
              placeholder="e.g. Isaac MUSHIMIYIMANA"
              value={form.manager}
              aria-invalid={Boolean(errors.manager)}
              aria-describedby={errors.manager ? "set-manager-error" : undefined}
              onChange={(event) => update({ manager: event.target.value })}
              onBlur={() => commit({ manager: form.manager })}
            />
            <FieldError id="set-manager-error">{errors.manager}</FieldError>
          </label>
          <label className="f">
            Planting date (day 1){" "}
            <DatePicker
              aria-label="Planting date (day 1)"
              placeholder="Select planting date"
              value={form.planting}
              aria-invalid={Boolean(errors.planting)}
              aria-describedby={errors.planting ? "set-planting-error" : undefined}
              onValueChange={(planting) => {
                update({ planting });
                commit({ planting });
              }}
            />
            <FieldError id="set-planting-error">{errors.planting}</FieldError>
          </label>
          <label className="f">
            Root zone depth (cm){" "}
            <Input
              id="set-rootDepth"
              name="rootDepth"
              icon={Ruler}
              placeholder="e.g. 22"
              type="number"
              min="0"
              max="80"
              value={Number.isFinite(form.rootDepth) ? form.rootDepth : ""}
              aria-invalid={Boolean(errors.rootDepth)}
              aria-describedby={errors.rootDepth ? "set-rootDepth-error" : undefined}
              onChange={(event) => {
                const raw = event.target.value;
                const value = Number(raw);
                update({ rootDepth: raw === "" ? Number.NaN : value });
                commit({ rootDepth: raw === "" ? Number.NaN : value });
              }}
            />
            <FieldError id="set-rootDepth-error">{errors.rootDepth}</FieldError>
          </label>
          <label className="f">
            Theme{" "}
            <Select
              value={form.theme}
              onValueChange={(value) => {
                const theme = value as FarmSettings["theme"];
                update({ theme });
                commit({ theme });
              }}
            >
              <SelectTrigger aria-label="Theme" icon={Palette}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(["auto", "light", "dark"] as const).map((theme) => (
                  <SelectItem key={theme} value={theme}>
                    {theme}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
        </form>
          </SheetBody>
          <SheetFooter>
            <Button variant="primary" type="button" onClick={() => setFarmSheetOpen(false)}>
              Done
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Card>
        <CardHeader>
          <CardTitle>
            <Icon name="chip" size={18} /> Data source
          </CardTitle>
          <CardActions className="small">
            <span className={`dot ${source.ok ? "" : "crit"}`} /> {source.msg}
            <Button variant="primary" size="sm" type="button" onClick={() => setSourceSheetOpen(true)}>
              <Pencil size={14} aria-hidden="true" /> Edit
            </Button>
          </CardActions>
        </CardHeader>
        <dl className="grid grid-cols-[150px_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-foreground/60">Source</dt>
          <dd className="font-medium">{source.msg}</dd>
          <dt className="text-foreground/60">Live feed</dt>
          <dd className="font-medium break-all">{origin ? `${origin}/api/ws` : "?"}"</dd>
          <dt className="text-foreground/60">Fallback refresh</dt>
          <dd className="font-medium">{interval} s</dd>
        </dl>
      </Card>

      <Sheet open={sourceSheetOpen} onOpenChange={setSourceSheetOpen}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Data source</SheetTitle>
            <SheetDescription>How this dashboard receives readings from the board. Changes save as you edit.</SheetDescription>
          </SheetHeader>
          <SheetBody>
        <form id="srcForm" className="grid grid-cols-1 gap-3" onSubmit={(event) => event.preventDefault()}>
          <label className="f">
            Source{" "}
            <Select name="source" defaultValue="http">
              <SelectTrigger aria-label="Source" icon={Database}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="http">API ingest (Board '+' server '+' dashboard)</SelectItem>
              </SelectContent>
            </Select>
          </label>
          <label className="f" style={{ gridColumn: "span 1" }}>
            Live feed URL{" "}
            <Input name="url" icon={Link2} placeholder="Your server live feed URL" readOnly value={origin ? origin + "/api/ws" : ""} />
          </label>
          <label className="f">
            Fallback refresh every (seconds){" "}
            <Input
              id="src-interval"
              name="interval"
              icon={Clock}
              placeholder="e.g. 3"
              type="number"
              min="1"
              max="300"
              value={interval}
              aria-invalid={Boolean(errors.interval)}
              aria-describedby={errors.interval ? "src-interval-error" : undefined}
              onChange={(event) => {
                const raw = event.target.value;
                const value = raw === "" ? Number.NaN : Number(raw);
                setIntervalSeconds(Number.isFinite(value) ? value : 0);
                commit({ interval: value });
              }}
            />
            <FieldError id="src-interval-error">{errors.interval}</FieldError>
          </label>
        </form>
          </SheetBody>
          <SheetFooter>
            <Button variant="primary" type="button" onClick={() => setSourceSheetOpen(false)}>
              Done
            </Button>
          </SheetContent>
        </SheetContent>
      </Sheet>

      <SmsSettings />

      <EmailSettings />

      {isAdmin ? (
        <Card>
          <CardHeader>
            <CardTitle>
              <Icon name="gear" size={18} /> Device connection
            </CardTitle>
            <CardActions className="small muted">Admin only</CardActions>
          </CardHeader>
          <p className="small muted" style={{ marginTop: 0 }}>
            This token lets the board post readings to this server. Keep it secret. When you rotate it, update the board
            <code> AGRI_INGEST_TOKEN</code> (or <code>--token</code>) to the new value.
          </p>
          <div className="small" style={{ marginBottom: 10 }}>
            Status: {deviceToken?.configured ? (
              <strong>Configured ({deviceToken.source === "database" ? "managed in app" : "from server env"})</strong>
            ) : (
              <strong>Not configured</strong>
            )}
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button
              variant="primary"
              type="button"
              disabled={tokenBusy}
              aria-busy={tokenBusy}
              onClick={async () => {
                setTokenBusy(true);
                try {
                  const res = await rotateDeviceToken();
                  setNewToken(res.token ?? "");
                  setTokenModalOpen(true);
                  setDeviceToken({ ok: true, configured: true, source: "database" });
                  toast("Device token rotated");
                } catch (error) {
                  toast(error instanceof Error ? error.message : "Could not rotate token");
                } finally {
                  setTokenBusy(false);
                }
              }}
            >
              {tokenBusy ? null : <Icon name="db" size={16} />}
              {deviceToken?.configured ? "Rotate token" : "Generate token"}
            </Button>
            <ConfirmAction
              label={
                <span style={{ display: "inline-flex", alignItems: "gap": 8 }}>
                  {tokenBusy ? null : <Icon name="minus" size={14} />}
                  Remove app token
                </span>
              }
              title="Remove app-managed device token?"
              description="Removes the token stored in the app database. If AGRI_INGEST_TOKEN is set on the server, that env token will still be used. The board will be rejected if no token remains configured."
              confirmLabel="Remove token"
              variant="destructive"
              size="default"
              busy={tokenBusy}
              onConfirm={async () => {
                setTokenBusy(true);
                try {
                  const res = await clearDeviceToken();
                  setNewToken("");
                  setDeviceToken(res);
                  toast("App device token removed");
                } catch (error) {
                  toast(error instanceof Error ? error.message : "Could not remove token");
                } finally {
                  setTokenBusy(false);
                }
              }}
            />
          </div>
        </Card>
      ) : null}

      <Dialog open={tokenModalOpen} onOpenChange={setTokenModalOpen}>
        <DialogContent>
          <DialogTitle>New device token</DialogTitle>
          <DialogDescription>
            Shown once - copy it now and update the board in /etc/agri-atlas/agent.env. The old token
            stops working immediately.
          </DialogDescription>
          <div className="code" style={{ userSelect: "all", overflowWrap: "anywhere", marginTop: 12 }}>
            {newToken}
          </div>
          <DialogFooter>
            <Button
              variant="ghost"
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(newToken);
                toast("Token copied");
              }}
            >
              Copy token
            </Button>
            <Button variant="primary" type="button" onClick={() => setTokenModalOpen(false)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Card>
        <CardHeader>
          <CardTitle>Reset</CardTitle>
        </CardHeader>
        <p className="small muted" style={{ marginTop: 0 }}>
          Clears alerts, stock, users, inspections and settings saved on the farm server. SMS recipients and their
          delivery log stay configured.
        </p>
        <ConfirmAction
          label="Reset all data"
          title="Reset all farm data?"
          description="Alerts, stock, users, inspections and saved settings on the server are cleared. Sensor history and readings are not touched."
          confirmLabel="Reset everything"
          variant="destructive"
          size="default"
          onConfirm={() => resetFarm()}
              .then(() => toast("All data reset"))
              .catch((error: unknown) => toast("Could not reset data"))
        />
      </Card>

      {/* Guest Sharing Section */
      {isAdmin ? (
        <Card>
          <CardHeader>
            <CardTitle>
              <Icon name="people" size={18} /> Guest access
            </CardTitle>
          </CardHeader>
          <p className="small muted" style={{ marginTop: 0 }}>
            Share dashboard access with guests (e.g. judges, visitors). Guests can view
            dashboard data without needing an account or email.
          </p>
          <div className="grid grid-cols-2 gap-3 mb-3">
            <Button
              variant="outline"
              size="sm"
              type="button"
              onClick={() => setGuestSheetOpen(true)}
            >
              <Icon name="qr-code" size={14} aria-hidden="true" /> Generate token
            </Button>
            <Button
              variant="outline"
              size="sm"
              type="button"
              onClick={() => window.open(`/guest?token=guest-demo-token-12345`, "_blank")}
            >
              <Icon name="link" size={14} aria-hidden="true" /> Demo link
            </Button>
          </div>
          {guestToken && (
            <Dialog open={guestSheetOpen} onOpenChange={setGuestSheetOpen}>
              <DialogContent>
                <DialogTitle>Guest access token</DialogTitle>
                <DialogDescription>
                  Share this token with guests so they can access the dashboard:
                </DialogDescription>
                <div className="code" style={{ userSelect: "all", overflowWrap: "anywhere", marginTop: 12, padding: 12, background: "#f3f4f6", borderRadius: 4 }}>
                  {guestToken}
                </div>
                <DialogFooter>
                  <Button
                    variant="ghost"
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(guestToken);
                      toast("Token copied to clipboard");
                    }}
                  >
                    Copy token
                  </Button>
                  <Button variant="primary" type="button" onClick={() => setGuestSheetOpen(false)}>
                    Done
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}
        </Card>
      ) : null}
    </div>
  );
}