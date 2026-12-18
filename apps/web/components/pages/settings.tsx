"use client";

/* ==========================================================================
   Page: Settings - farm identity, crop clock, live source and reset.
   ========================================================================== */

import { Button } from "@/components/ui/button";
import { Card, CardActions, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { FullscreenQr } from "@/components/ui/fullscreen-qr";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ChangePasswordCard } from "@/components/change-password-card";
import { EmailSettings } from "@/components/email-settings";
import { SmsSettings } from "@/components/sms-settings";
import type { FarmSettings } from "@agri/contracts";
import { Clock, Database, Link2, Maximize2, Palette, Pencil, QrCode, Ruler, Sprout, UserRound, UsersRound } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState } from "react";

import {
  clearDeviceToken,
  fetchDeviceTokenStatus,
  fetchGuestTokenStatus,
  generateGuestToken,
  revokeGuestToken,
  rotateDeviceToken,
  type DeviceTokenStatus,
  type GuestTokenStatus,
} from "@/lib/api";
import { Icon } from "@/lib/icons";
import { isReadOnlyRole } from "@/lib/account";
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
  const readOnly = isReadOnlyRole(user?.role);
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
  const [tokenBusy, setTokenBusy] = useState(false);
  const [farmSheetOpen, setFarmSheetOpen] = useState(false);
  const [sourceSheetOpen, setSourceSheetOpen] = useState(false);
  const [tokenModalOpen, setTokenModalOpen] = useState(false);
  const [guestToken, setGuestToken] = useState<string | null>(null);
  const [guestSheetOpen, setGuestSheetOpen] = useState(false);
  const [qrFullscreen, setQrFullscreen] = useState(false);
  const [guestStatus, setGuestStatus] = useState<GuestTokenStatus | null>(null);
  const [guestBusy, setGuestBusy] = useState(false);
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
    void fetchGuestTokenStatus()
      .then(setGuestStatus)
      .catch(() => setGuestStatus(null));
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

  // Issue a fresh guest access link (rotates the previous one)
  const createGuestAccess = async () => {
    try {
      setGuestBusy(true);
      const created = await generateGuestToken();
      setGuestToken(created.token);
      setGuestStatus({ ok: true, configured: true, expires_at: created.expires_at });
      setGuestSheetOpen(true);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not generate guest token");
    } finally {
      setGuestBusy(false);
    }
  };

  const revokeGuestAccess = async () => {
    try {
      setGuestBusy(true);
      const status = await revokeGuestToken();
      setGuestStatus(status);
      setGuestToken(null);
      setGuestSheetOpen(false);
      toast("Guest access revoked");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not revoke guest access");
    } finally {
      setGuestBusy(false);
    }
  };

  const guestLink = guestToken
    ? `${origin || (typeof window !== "undefined" ? window.location.origin : "")}/share/link/?token=${encodeURIComponent(guestToken)}`
    : "";

  // Generate a device token (hidden - only shows status)
  const rotateDeviceTokenAdmin = async () => {
    try {
      setTokenBusy(true);
      const res = await rotateDeviceToken();
      // Don't expose the new token - just show status
      setDeviceToken({ ok: true, configured: true, source: "database" });
      toast("Device token rotated");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not rotate token");
    } finally {
      setTokenBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-[18px]">
      <Card>
        <CardHeader>
          <CardTitle>
            <Icon name="gear" size={18} /> Farm and crop
          </CardTitle>
          <CardActions>
            {!readOnly ? (
              <Button variant="primary" size="sm" type="button" onClick={() => setFarmSheetOpen(true)}>
                <Pencil size={14} aria-hidden="true" /> Edit
              </Button>
            ) : null}
          </CardActions>
        </CardHeader>
        <dl className="grid grid-cols-[150px_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-foreground/60">Farm or block</dt>
          <dd className="font-medium">{form.farm || "?"}</dd>
          <dt className="text-foreground/60">Manager</dt>
          <dd className="font-medium">{form.manager || "?"}</dd>
          <dt className="text-foreground/60">Planting date</dt>
          <dd className="font-medium">{form.planting || "?"}</dd>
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
            {!readOnly ? (
              <Button variant="primary" size="sm" type="button" onClick={() => setSourceSheetOpen(true)}>
                <Pencil size={14} aria-hidden="true" /> Edit
              </Button>
            ) : null}
          </CardActions>
        </CardHeader>
        <dl className="grid grid-cols-[150px_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-foreground/60">Source</dt>
          <dd className="font-medium">{source.msg}</dd>
          <dt className="text-foreground/60">Live feed</dt>
          <dd className="font-medium break-all">{origin ? `${origin}/api/ws` : "?"}</dd>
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
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {user && user.role !== "Guest" ? <ChangePasswordCard /> : null}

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
                  await rotateDeviceTokenAdmin();
                  setDeviceToken({ ok: true, configured: true, source: "database" });
                  toast("Device token rotated");
                } catch (error) {
                  toast(error instanceof Error ? error.message : "Could not rotate token");
                }
              }}
            >
              Rotate token
            </Button>
          </div>
        </Card>
      ) : null}

      <Dialog open={tokenModalOpen} onOpenChange={setTokenModalOpen}>
        <DialogContent>
          <DialogTitle>Device token rotation</DialogTitle>
          <DialogDescription>
            The device token has been rotated. The board must be updated with the new token.
            Keep the new token secret and update AGRI_INGEST_TOKEN in the server environment.
          </DialogDescription>
          <p className="small muted">
            The old token stops working immediately after rotation.
          </p>
          <DialogFooter>
            <Button variant="primary" type="button" onClick={() => setTokenModalOpen(false)}>
              Close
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
          onConfirm={() =>
            resetFarm()
              .then(() => toast("All data reset"))
              .catch(() => toast("Could not reset data"))
          }
        />
      </Card>

      {/* Guest access */}
      {isAdmin ? (
        <Card>
          <CardHeader>
            <CardTitle>
              <UsersRound size={18} aria-hidden="true" /> Guest access
            </CardTitle>
            <CardActions className="small muted">Admin only</CardActions>
          </CardHeader>
          <p className="small muted" style={{ marginTop: 0, marginBottom: 10 }}>
            Share read-only dashboard access with guests (e.g. judges, visitors). They do not need an account or
            email; the link signs them in as a Guest until it expires or is revoked.
          </p>
          <div className="small" style={{ marginBottom: 10 }}>
            Status:{" "}
            {guestStatus?.configured ? (
              <strong>
                Active
                {guestStatus.expires_at ? ` until ${new Date(guestStatus.expires_at).toLocaleString()}` : ""}
              </strong>
            ) : (
              <strong>Not active</strong>
            )}
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button
              variant="primary"
              type="button"
              disabled={guestBusy}
              aria-busy={guestBusy}
              onClick={() => void createGuestAccess()}
            >
              <QrCode size={15} aria-hidden="true" /> {guestStatus?.configured ? "Generate new link" : "Generate token"}
            </Button>
            {guestStatus?.configured ? (
              <Button
                variant="ghost"
                type="button"
                disabled={guestBusy}
                aria-busy={guestBusy}
                onClick={() => void revokeGuestAccess()}
              >
                Revoke access
              </Button>
            ) : null}
          </div>
          {guestToken && (
            <Dialog open={guestSheetOpen} onOpenChange={setGuestSheetOpen}>
              <DialogContent>
                <DialogTitle>Guest access link</DialogTitle>
                <DialogDescription>
                  Scan the QR code with a phone camera or open the share page with your guest. It shows the guest
                  user details and lets them enter the dashboard read-only as a Guest.
                </DialogDescription>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "center",
                    marginTop: 14,
                    marginInline: "auto",
                    padding: 12,
                    width: "100%",
                    maxWidth: 324,
                    background: "#ffffff",
                    border: "1px solid var(--border, #e5e7eb)",
                    borderRadius: 8,
                  }}
                >
                  <QRCodeSVG
                    value={guestLink}
                    size={300}
                    level="M"
                    marginSize={0}
                    title="Guest access QR code"
                    aria-label="Guest access QR code"
                    style={{ width: "100%", height: "auto", display: "block" }}
                  />
                </div>
                <div style={{ display: "flex", justifyContent: "center", marginTop: 8 }}>
                  <Button variant="ghost" size="sm" type="button" onClick={() => setQrFullscreen(true)}>
                    <Maximize2 size={14} aria-hidden="true" /> Expand full screen
                  </Button>
                </div>
                <div
                  className="code"
                  style={{ userSelect: "all", overflowWrap: "anywhere", marginTop: 12, padding: 12, background: "#f3f4f6", borderRadius: 4 }}
                >
                  {guestLink}
                </div>
                <p className="small muted" style={{ marginTop: 10, marginBottom: 0 }}>
                  Generating a new link revokes this one.
                  {guestStatus?.expires_at ? ` Valid until ${new Date(guestStatus.expires_at).toLocaleString()}.` : ""}
                </p>
                <DialogFooter>
                  <Button
                    variant="default"
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(guestLink);
                      toast("Guest link copied");
                    }}
                  >
                    Copy link
                  </Button>
                  <Button
                    variant="ghost"
                    type="button"
                    onClick={() => window.open(guestLink, "_blank", "noopener,noreferrer")}
                  >
                    Open share page
                  </Button>
                  <Button variant="primary" type="button" onClick={() => setGuestSheetOpen(false)}>
                    Done
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}
          {guestToken && guestLink ? (
            <FullscreenQr
              value={guestLink}
              open={qrFullscreen}
              onOpenChange={setQrFullscreen}
              title="Scan to open guest access"
              subtitle="Point a phone camera at the QR code to open the share page"
            />
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}