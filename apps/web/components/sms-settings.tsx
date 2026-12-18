"use client";

/* ==========================================================================
   SMS notifications — OpenSMS recipients, test send and delivery log.

   The API key stays on the server. This panel only manages phone numbers and
   shows the status OpenSMS reported when a job was queued.
   ========================================================================== */

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  MessageSquareText,
  Pencil,
  Phone,
  Plus,
  Send,
  UserRound,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardActions, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { SmsOverview, SmsRecipient, SmsStatus } from "@agri/contracts";

import {
  createSmsRecipient,
  deleteSmsRecipient,
  fetchSmsOverview,
  sendSmsTest,
  updateSmsRecipient,
} from "@/lib/api";
import { isReadOnlyRole } from "@/lib/account";
import { tm } from "@/lib/format";
import { toast } from "@/lib/toast";
import { focusFirstError, phoneError, requiredText, type Errors } from "@/lib/validation";
import { useAuth } from "@/state/auth-provider";

type Field = "name" | "phone";

function statusTone(status: SmsStatus) {
  if (status === "sent") return "good";
  if (status === "failed") return "crit";
  if (status === "unconfirmed") return "warn";
  return "info";
}

export function SmsSettings() {
  const { user } = useAuth();
  const readOnly = isReadOnlyRole(user?.role);
  const [overview, setOverview] = useState<SmsOverview | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [form, setForm] = useState({ name: "", phone: "" });
  const [editingId, setEditingId] = useState<number | null>(null);
  const [errors, setErrors] = useState<Errors<Field>>({});
  const [busy, setBusy] = useState(false);
  const [testRecipient, setTestRecipient] = useState<SmsRecipient | null>(null);
  const [testBusy, setTestBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setOverview(await fetchSmsOverview());
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not load SMS settings");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const resetForm = () => {
    setForm({ name: "", phone: "" });
    setEditingId(null);
    setErrors({});
  };

  const startEdit = (recipient: SmsRecipient) => {
    setForm({ name: recipient.name, phone: recipient.phone });
    setEditingId(recipient.id);
    setErrors({});
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next: Errors<Field> = {
      name: requiredText(form.name, "Name", 60),
      phone: phoneError(form.phone),
    };
    setErrors(next);
    if (next.name || next.phone) {
      focusFirstError(event.currentTarget, next);
      return;
    }
    setBusy(true);
    try {
      if (editingId === null) {
        await createSmsRecipient(form);
        toast("Recipient added");
      } else {
        await updateSmsRecipient(editingId, form);
        toast("Recipient saved");
      }
      resetForm();
      await load();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not save recipient");
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (recipient: SmsRecipient) => {
    setBusy(true);
    try {
      await updateSmsRecipient(recipient.id, { active: !recipient.active });
      await load();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not update recipient");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (recipient: SmsRecipient) => {
    setBusy(true);
    try {
      await deleteSmsRecipient(recipient.id);
      if (editingId === recipient.id) resetForm();
      toast("Recipient removed");
      await load();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not remove recipient");
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async () => {
    if (!testRecipient) return;
    setTestBusy(true);
    try {
      const result = await sendSmsTest(testRecipient.id);
      if (result.ok) toast("Test SMS queued");
      else toast(result.message.error || "OpenSMS could not queue the test");
      setTestRecipient(null);
      await load();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not send test SMS");
    } finally {
      setTestBusy(false);
    }
  };

  const recipients = overview?.recipients ?? [];

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>
            <MessageSquareText size={18} strokeWidth={1.8} aria-hidden="true" /> SMS notifications
          </CardTitle>
          <CardActions className="small muted">
            {overview?.configured ? "OpenSMS connected" : "OpenSMS key not configured"}
          </CardActions>
        </CardHeader>
        <p className="small muted" style={{ marginTop: 0 }}>
          Warning and critical alerts are texted to every active number. Routine readings stay in the notification
          sheet only.
        </p>
        <div className="small">
          Recipients: <strong>{recipients.filter((item) => item.active).length} active</strong> / {recipients.length}
          {" · "}Uses the server&apos;s OpenSMS gateway.
        </div>
        <div className="mt-3">
          <Button variant="primary" size="sm" type="button" disabled={readOnly} onClick={() => setSheetOpen(true)}>
            <Plus size={14} aria-hidden="true" /> Manage recipients
          </Button>
        </div>
        {overview?.messages.length ? (
          <div className="list mt-3">
            {overview.messages.slice(0, 4).map((message) => (
              <div key={message.id} className="row">
                <div className="grow">
                  <div className="t">{message.title || "OpenSMS message"}</div>
                  <div className="d">
                    {message.phone} · {message.error || message.kind}
                  </div>
                </div>
                <div className="tiny muted num text-right">
                  {tm(message.t)}
                  <br />
                  <Badge tone={statusTone(message.status)}>{message.status}</Badge>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </Card>

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>SMS recipients</SheetTitle>
            <SheetDescription>
              Add phone numbers in international format. Each warning or critical alert sends one SMS per active
              number.
            </SheetDescription>
          </SheetHeader>
          <SheetBody>
            <form id="smsRecipientForm" className="grid grid-cols-1 gap-3" noValidate onSubmit={(event) => void submit(event)}>
              <label className="f">
                Name{" "}
                <Input
                  id="sms-name"
                  name="name"
                  icon={UserRound}
                  placeholder="e.g. Farm manager"
                  value={form.name}
                  disabled={readOnly || busy}
                  aria-invalid={Boolean(errors.name)}
                  aria-describedby={errors.name ? "sms-name-error" : undefined}
                  onChange={(event) => {
                    setForm((current) => ({ ...current, name: event.target.value }));
                    setErrors((current) => ({ ...current, name: undefined }));
                  }}
                />
                <FieldError id="sms-name-error">{errors.name}</FieldError>
              </label>
              <label className="f">
                Phone number{" "}
                <Input
                  id="sms-phone"
                  name="phone"
                  icon={Phone}
                  type="tel"
                  placeholder="+250788123456"
                  value={form.phone}
                  disabled={readOnly || busy}
                  aria-invalid={Boolean(errors.phone)}
                  aria-describedby={errors.phone ? "sms-phone-error" : undefined}
                  onChange={(event) => {
                    setForm((current) => ({ ...current, phone: event.target.value }));
                    setErrors((current) => ({ ...current, phone: undefined }));
                  }}
                />
                <FieldError id="sms-phone-error">{errors.phone}</FieldError>
              </label>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <Button variant="primary" type="submit" disabled={readOnly || busy} aria-busy={busy}>
                  {editingId === null ? "Add recipient" : "Save changes"}
                </Button>
                {editingId !== null ? (
                  <Button variant="ghost" type="button" disabled={busy} onClick={resetForm}>
                    Cancel edit
                  </Button>
                ) : null}
              </div>
            </form>

            <h3 className="small" style={{ margin: "20px 0 8px" }}>
              Saved numbers
            </h3>
            {recipients.length === 0 ? (
              <p className="small muted m-0">No recipients yet. Add one above to receive alert SMS.</p>
            ) : (
              <div className="list">
                {recipients.map((recipient) => (
                  <div key={recipient.id} className="row">
                    <div className="grow">
                      <div className="t font-semibold">{recipient.name}</div>
                      <div className="d num">{recipient.phone}</div>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
                      <Badge tone={recipient.active ? "good" : "none"}>
                        {recipient.active ? "Active" : "Paused"}
                      </Badge>
                      <div style={{ display: "flex", gap: 4, flexWrap: "wrap", justifyContent: "flex-end" }}>
                        <Button
                          variant="ghost"
                          size="sm"
                          type="button"
                          disabled={readOnly || busy}
                          onClick={() => void toggleActive(recipient)}
                        >
                          {recipient.active ? "Pause" : "Activate"}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          type="button"
                          disabled={readOnly || busy}
                          onClick={() => startEdit(recipient)}
                        >
                          <Pencil size={14} aria-hidden="true" /> Edit
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          type="button"
                          disabled={readOnly || busy || !overview?.configured}
                          onClick={() => setTestRecipient(recipient)}
                        >
                          <Send size={14} aria-hidden="true" /> Test
                        </Button>
                        <ConfirmAction
                          label="Remove"
                          title={`Remove ${recipient.name}?`}
                          description="This number will stop receiving alert SMS. Past delivery records stay in the log."
                          confirmLabel="Remove"
                          variant="ghost"
                          size="sm"
                          disabled={readOnly || busy}
                          onConfirm={() => void remove(recipient)}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SheetBody>
          <SheetFooter>
            <Button variant="primary" type="button" onClick={() => setSheetOpen(false)}>
              Done
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Dialog open={testRecipient !== null} onOpenChange={(open) => !open && setTestRecipient(null)}>
        <DialogContent>
          <DialogTitle>Send a test SMS?</DialogTitle>
          <DialogDescription>
            A short test message will be queued through OpenSMS for {testRecipient?.name} at{" "}
            <span className="num">{testRecipient?.phone}</span>.
          </DialogDescription>
          <DialogFooter>
            <Button variant="ghost" type="button" disabled={testBusy} onClick={() => setTestRecipient(null)}>
              Cancel
            </Button>
            <Button variant="primary" type="button" disabled={testBusy} aria-busy={testBusy} onClick={() => void sendTest()}>
              <Send size={15} aria-hidden="true" /> Send test
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
