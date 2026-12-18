"use client";

/* ==========================================================================
   Alerts bell (top-right) — opens the notifications sheet from the right
   edge. The Sheet primitive is already right-anchored with a slide-in
   animation; this wires it to the farm alert log (ack / ack-all / clear).
   ========================================================================== */

import { useState } from "react";
import { Bell, BellRing, CheckCheck, Trash2 } from "lucide-react";

import { Badge, badgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { isReadOnlyRole } from "@/lib/account";
import { tm } from "@/lib/format";
import { toast } from "@/lib/toast";
import { useAuth } from "@/state/auth-provider";
import { useFarm } from "@/state/farm-provider";

export function AlertsBell() {
  const { alerts, ackAlert, ackAllAlerts, clearAlerts } = useFarm();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const readOnly = isReadOnlyRole(user?.role);
  const unread = alerts.filter((alert) => !alert.ack).length;

  const act = async (action: () => Promise<void>, fallback: string) => {
    try {
      await action();
    } catch (error) {
      toast(error instanceof Error ? error.message : fallback);
    }
  };

  return (
    <>
      <button
        type="button"
        className="relative inline-flex size-11 cursor-pointer appearance-none items-center justify-center rounded-md border-0 bg-transparent p-0 text-ink-2 transition-colors hover:bg-bg hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-leaf-2"
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <Bell size={19} strokeWidth={1.7} aria-hidden="true" />
        {unread > 0 ? (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-crit px-1 text-[11px] font-bold text-on-leaf"
          >
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
      </button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Notifications</SheetTitle>
            <SheetDescription>
              {unread > 0 ? `${unread} unread alert${unread === 1 ? "" : "s"}` : "You’re all caught up"}
            </SheetDescription>
          </SheetHeader>

          <SheetBody>
            {alerts.length === 0 ? (
              <div className="grid justify-items-center gap-2 py-10 text-center">
                <BellRing size={28} strokeWidth={1.7} className="text-ink-3" aria-hidden="true" />
                <p className="small muted m-0">No notifications yet. Alerts from sensors, rules and forecasts will appear here.</p>
              </div>
            ) : (
              <div className="list">
                {alerts.map((alert) => (
                  <div key={alert.id} className="row">
                    <div className={`aic ${alert.level}`}>{alert.level === "info" ? "i" : "!"}</div>
                    <div className="grow">
                      <div className={alert.ack ? "t" : "t font-semibold"}>{alert.title}</div>
                      {alert.detail ? <div className="d">{alert.detail}</div> : null}
                      {!alert.ack ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="mt-1 px-0"
                          disabled={readOnly}
                          onClick={() => void act(() => ackAlert(alert.id), "Could not mark alert as read")}
                        >
                          Mark read
                        </Button>
                      ) : null}
                    </div>
                    <div className="tiny muted num text-right">
                      {tm(alert.t)}
                      <br />
                      <Badge tone={badgeTone(alert.level)} className="mt-1">
                        {alert.level === "crit" ? "Critical" : alert.level === "warn" ? "Warning" : alert.level === "good" ? "Good" : "Info"}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SheetBody>

          {alerts.length > 0 ? (
            <SheetFooter>
              <ConfirmAction
                label="Clear all"
                title="Clear all alerts?"
                description="This permanently removes every alert from the farm log. Readings and inspections are not affected."
                confirmLabel="Clear all"
                variant="ghost"
                size="sm"
                icon={<Trash2 size={15} strokeWidth={1.8} aria-hidden="true" />}
                disabled={readOnly}
                onConfirm={() => act(clearAlerts, "Could not clear alerts")}
              />
              <Button
                variant="primary"
                size="sm"
                disabled={unread === 0 || readOnly}
                onClick={() => void act(ackAllAlerts, "Could not mark alerts as read")}
              >
                <CheckCheck size={15} strokeWidth={1.8} aria-hidden="true" /> Mark all read
              </Button>
            </SheetFooter>
          ) : null}
        </SheetContent>
      </Sheet>
    </>
  );
}
