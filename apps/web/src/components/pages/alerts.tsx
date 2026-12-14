"use client";

/* ==========================================================================
   Page: Alerts — what is out of range now and the full alert log.
   ========================================================================== */

import { Badge, badgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardActions, CardHeader, CardTitle } from "@/components/ui/card";
import { PARAMS } from "@/lib/config";
import { fmt, dt, LVL_TXT } from "@/lib/format";
import { fmtRange } from "@/lib/spec";
import { stageNow } from "@/lib/time";
import { useFarm } from "@/state/farm-provider";
import { cn } from "@/lib/utils";

export function AlertsPage() {
  const { readings, live, alerts, settings, ackAlert, ackAll, clearLog } = useFarm();
  const stage = stageNow(settings.planting).id;

  const outOfRange = PARAMS.filter((p) => ["warn", "crit"].includes(live[p.k]?.lvl ?? "")).map((p) => ({
    p,
    status: live[p.k]!,
  }));

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Out of range now</CardTitle>
          <CardActions className="tiny muted">Stage {stage || "–"} limits</CardActions>
        </CardHeader>
        {outOfRange.length ? (
          <div className="list">
            {outOfRange.map(({ p, status }) => (
              <div key={p.k} className="row">
                <div className={`aic ${status.lvl}`}>!</div>
                <div className="grow">
                  <div className="t">
                    {p.label}: {fmt(p.k, readings[p.k])} {p.unit}
                  </div>
                  <div className="d">
                    {status.why}. Optimal {fmtRange(p.k, stage)}.
                  </div>
                </div>
                <Badge tone={badgeTone(status.lvl)}>{LVL_TXT[status.lvl]}</Badge>
              </div>
            ))}
          </div>
        ) : (
          <div className="small muted">Every reading is inside the spec.</div>
        )}
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Alert log</CardTitle>
          <CardActions>
            <Button size="sm" id="ackAll" type="button" onClick={() => void ackAll()}>
              Acknowledge all
            </Button>
            <Button variant="ghost" size="sm" id="clearLog" type="button" onClick={() => void clearLog()}>
              Clear log
            </Button>
          </CardActions>
        </CardHeader>
        {alerts.length ? (
          <div className="list">
            {alerts.slice(0, 60).map((e) => (
              <div key={e.id} className={cn("row", e.ack && "opacity-55")}>
                <div className={`aic ${e.level}`}>!</div>
                <div className="grow">
                  <div className="t">{e.title}</div>
                  <div className="d">{e.detail}</div>
                </div>
                <div className="tiny muted num">{dt(e.t)}</div>
                {e.ack ? (
                  <Badge tone="none">Seen</Badge>
                ) : (
                  <Button size="sm" type="button" data-ack={e.id} onClick={() => void ackAlert(e.id)}>
                    Acknowledge
                  </Button>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="empty">The log is empty.</div>
        )}
      </Card>
    </>
  );
}
