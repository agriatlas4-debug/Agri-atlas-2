"use client";

/* ==========================================================================
   Page: Settings — farm identity, crop clock, live source and reset.
   ========================================================================== */

import { Button } from "@/components/ui/button";
import { Card, CardActions, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DatePicker } from "@/components/ui/date-picker";
import type { FarmSettings } from "@agri/contracts";
import { Clock, Database, Link2, Palette, Ruler, Sprout, UserRound } from "lucide-react";
import { useEffect, useState } from "react";

import { clearDeviceToken, fetchDeviceTokenStatus, rotateDeviceToken, type DeviceTokenStatus } from "@/lib/api";
import { Icon } from "@/lib/icons";
import { toast } from "@/lib/toast";
import { useAuth } from "@/state/auth-provider";
import { useFarm } from "@/state/farm-provider";

type FormState = Pick<FarmSettings, "farm" | "manager" | "planting" | "rootDepth" | "theme">;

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
    void saveSettings(patch)
      .then(() => toast("Saved"))
      .catch((error: unknown) => toast(error instanceof Error ? error.message : "Could not save settings"));
  };

  const update = (patch: Partial<FormState>) => setForm((current) => ({ ...current, ...patch }));

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>
            <Icon name="gear" size={18} /> Farm and crop
          </CardTitle>
        </CardHeader>
        <form id="setForm" className="grid g-3" onSubmit={(event) => event.preventDefault()}>
          <label className="f">
            Farm or block name{" "}
            <Input
              name="farm"
              icon={Sprout}
              placeholder="e.g. Kinigi greenhouse A"
              value={form.farm}
              onChange={(event) => update({ farm: event.target.value })}
              onBlur={() => commit({ farm: form.farm })}
            />
          </label>
          <label className="f">
            Manager{" "}
            <Input
              name="manager"
              icon={UserRound}
              placeholder="e.g. Jean Paul"
              value={form.manager}
              onChange={(event) => update({ manager: event.target.value })}
              onBlur={() => commit({ manager: form.manager })}
            />
          </label>
          <label className="f">
            Planting date (day 1){" "}
            <DatePicker
              name="planting"
              aria-label="Planting date (day 1)"
              placeholder="Select planting date"
              value={form.planting}
              onValueChange={(planting) => {
                update({ planting });
                commit({ planting });
              }}
            />
          </label>
          <label className="f">
            Root zone depth (cm){" "}
            <Input
              name="rootDepth"
              icon={Ruler}
              placeholder="e.g. 22"
              type="number"
              min="0"
              max="80"
              value={form.rootDepth}
              onChange={(event) => {
                const value = Number(event.target.value);
                update({ rootDepth: value });
                commit({ rootDepth: value });
              }}
            />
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
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <Icon name="chip" size={18} /> Data source
          </CardTitle>
          <CardActions className="small">
            <span className={`dot ${source.ok ? "" : "crit"}`} />
            {source.msg}
          </CardActions>
        </CardHeader>
        <form id="srcForm" className="grid g-3" onSubmit={(event) => event.preventDefault()}>
          <label className="f">
            Source{" "}
            <Select name="source" defaultValue="http">
              <SelectTrigger aria-label="Source" icon={Database}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="http">API ingest (Pi → server → dashboard)</SelectItem>
              </SelectContent>
            </Select>
          </label>
          <label className="f" style={{ gridColumn: "span 1" }}>
            Endpoint URL{" "}
            <Input name="url" icon={Link2} placeholder="Your server stream URL" readOnly value={origin ? origin + "/api/stream" : ""} />
          </label>
          <label className="f">
            Fallback refresh every (seconds){" "}
            <Input
              name="interval"
              icon={Clock}
              placeholder="e.g. 3"
              type="number"
              min="1"
              max="300"
              value={interval}
              onChange={(event) => {
                const value = Number(event.target.value);
                setIntervalSeconds(value);
                commit({ interval: value });
              }}
            />
          </label>
        </form>
        <p className="small muted">
          The Pi posts every reading to the server (<code>POST /api/ingest</code>) and the dashboard reads it back
          over a live stream (<code>/api/stream</code>) or a plain GET. Missing keys show as no data. Run the API
          on a server the Pi can reach and the dashboard anywhere: the browser only ever talks to the API.
        </p>
        <p className="small muted" style={{ marginTop: 0 }}>
          Manual controls use your signed-in account (Viewers are read-only). The Pi device connection token is managed
          by an administrator below.
        </p>

        <div className="code">{readingsSample()}</div>
      </Card>

      {isAdmin ? (
        <Card>
          <CardHeader>
            <CardTitle>
              <Icon name="gear" size={18} /> Device connection
            </CardTitle>
            <CardActions className="small muted">Admin only</CardActions>
          </CardHeader>
          <p className="small muted" style={{ marginTop: 0 }}>
            This token lets the Raspberry Pi post readings to this server. Keep it secret. When you rotate it, update the Pi
            <code> AGRI_INGEST_TOKEN</code> (or <code>--token</code>) to the new value.
          </p>
          <div className="small" style={{ marginBottom: 10 }}>
            Status: {deviceToken?.configured ? (
              <strong>Configured ({deviceToken.source === "database" ? "managed in app" : "from server env"})</strong>
            ) : (
              <strong>Not configured</strong>
            )}
          </div>
          {newToken ? (
            <div style={{ marginBottom: 12 }}>
              <p className="small" style={{ margin: "0 0 6px" }}><strong>New device token (shown once):</strong></p>
              <div className="code" style={{ userSelect: "all", overflowWrap: "anywhere" }}>{newToken}</div>
              <Button
                variant="ghost"
                size="sm"
                type="button"
                onClick={() => { void navigator.clipboard?.writeText(newToken); toast("Token copied"); }}
              >
                Copy token
              </Button>
            </div>
          ) : null}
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
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  {tokenBusy ? null : <Icon name="minus" size={14} />}
                  Remove app token
                </span>
              }
              title="Remove app-managed device token?"
              description="Removes the token stored in the app database. If AGRI_INGEST_TOKEN is set on the server, that env token will still be used. The Pi will be rejected if no token remains configured."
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

      <Card>
        <CardHeader>
          <CardTitle>Reset</CardTitle>
        </CardHeader>
        <p className="small muted" style={{ marginTop: 0 }}>
          Clears alerts, stock, users, inspections and settings saved on the farm server.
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
              .catch((error: unknown) => toast(error instanceof Error ? error.message : "Could not reset data"))
          }
        />
      </Card>
    </>
  );
}
