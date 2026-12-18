"use client";

/* ==========================================================================
   Alert email — SMTP recipients, test send and delivery log.

   SMTP credentials stay on the server. This panel only manages inboxes and
   shows whether the server accepted each alert email.
   ========================================================================== */

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Mail,
  Pencil,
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
import type { EmailOverview, EmailRecipient, EmailStatus } from "@agri/contracts";

import {
  createEmailRecipient,
  deleteEmailRecipient,
  fetchEmailOverview,
  sendEmailTest,
  updateEmailRecipient,
} from "@/lib/api";
import { isReadOnlyRole } from "@/lib/account";
import { tm } from "@/lib/format";
import { toast } from "@/lib/toast";
import { emailError, focusFirstError, requiredText, type Errors } from "@/lib/validation";
import { useAuth } from "@/state/auth-provider";

type Field = "name" | "email";

function statusTone(status: EmailStatus) {
  if (status === "sent") return "good";
  if (status === "failed") return "crit";
  return "info";
}

export function EmailSettings() {
  const { user } = useAuth();
  const readOnly = isReadOnlyRole(user?.role);
  const [overview, setOverview] = useState<EmailOverview | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [form, setForm] = useState({ name: "", email: "" });
  const [editingId, setEditingId] = useState<number | null>(null);
  const [errors, setErrors] = useState<Errors<Field>>({});
  const [busy, setBusy] = useState(false);
  const [testRecipient, setTestRecipient] = useState<EmailRecipient | null>(null);
  const [testBusy, setTestBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setOverview(await fetchEmailOverview());
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not load email settings");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const resetForm = () => {
    setForm({ name: "", email: "" });
    setEditingId(null);
    setErrors({});
  };

  const startEdit = (recipient: EmailRecipient) => {
    setForm({ name: recipient.name, email: recipient.email });
    setEditingId(recipient.id);
    setErrors({});
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next: Errors<Field> = {
      name: requiredText(form.name, "Name", 60),
      email: emailError(form.email),
    };
    setErrors(next);
    if (next.name || next.email) {
      focusFirstError(event.currentTarget, next);
      return;
    }
    setBusy(true);
    try {
      if (editingId === null) {
        await createEmailRecipient(form);
        toast("Recipient added");
      } else {
        await updateEmailRecipient(editingId, form);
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

  const toggleActive = async (recipient: EmailRecipient) => {
    setBusy(true);
    try {
      await updateEmailRecipient(recipient.id, { active: !recipient.active });
      await load();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not update recipient");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (recipient: EmailRecipient) => {
    setBusy(true);
    try {
      await deleteEmailRecipient(recipient.id);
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
      const result = await sendEmailTest(testRecipient.id);
      if (result.ok) toast("Test email sent");
      else toast(result.message.error || "Email could not send the test message");
      setTestRecipient(null);
      await load();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not send test email");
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
            <Mail size={18} strokeWidth={1.8} aria-hidden="true" /> Email notifications
          </CardTitle>
          <CardActions className="small muted">
            {overview?.configured ? "Email connected" : "Email not configured"}
          </CardActions>
        </CardHeader>
        <p className="small muted" style={{ marginTop: 0 }}>
          Warning and critical alerts are emailed to every active address, with the full alert detail. Routine readings
          stay in the notification sheet only.
        </p>
        <div className="small">
          Recipients: <strong>{recipients.filter((item) => item.active).length} active</strong> / {recipients.length}
          {" · "}Uses the server&apos;s Resend or SMTP settings.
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
                  <div className="t">{message.title || "Alert email"}</div>
                  <div className="d">
                    {message.email} · {message.error || message.kind}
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
            <SheetTitle>Email recipients</SheetTitle>
            <SheetDescription>
              Add inboxes for farmers and managers with a smartphone. Each warning or critical alert sends one email per
              active address.
            </SheetDescription>
          </SheetHeader>
          <SheetBody>
            <form id="emailRecipientForm" className="grid grid-cols-1 gap-3" noValidate onSubmit={(event) => void submit(event)}>
              <label className="f">
                Name{" "}
                <Input
                  id="email-name"
                  name="name"
                  icon={UserRound}
                  placeholder="e.g. Farm manager"
                  value={form.name}
                  disabled={readOnly || busy}
                  aria-invalid={Boolean(errors.name)}
                  aria-describedby={errors.name ? "email-name-error" : undefined}
                  onChange={(event) => {
                    setForm((current) => ({ ...current, name: event.target.value }));
                    setErrors((current) => ({ ...current, name: undefined }));
                  }}
                />
                <FieldError id="email-name-error">{errors.name}</FieldError>
              </label>
              <label className="f">
                Email address{" "}
                <Input
                  id="email-address"
                  name="email"
                  icon={Mail}
                  type="email"
                  placeholder="name@example.com"
                  value={form.email}
                  disabled={readOnly || busy}
                  aria-invalid={Boolean(errors.email)}
                  aria-describedby={errors.email ? "email-address-error" : undefined}
                  onChange={(event) => {
                    setForm((current) => ({ ...current, email: event.target.value }));
                    setErrors((current) => ({ ...current, email: undefined }));
                  }}
                />
                <FieldError id="email-address-error">{errors.email}</FieldError>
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
              Saved addresses
            </h3>
            {recipients.length === 0 ? (
              <p className="small muted m-0">No recipients yet. Add one above to receive alert email.</p>
            ) : (
              <div className="list">
                {recipients.map((recipient) => (
                  <div key={recipient.id} className="row">
                    <div className="grow">
                      <div className="t font-semibold">{recipient.name}</div>
                      <div className="d">{recipient.email}</div>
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
                          description="This address will stop receiving alert email. Past delivery records stay in the log."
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
          <DialogTitle>Send a test email?</DialogTitle>
          <DialogDescription>
            A short test message will be sent through the server&apos;s email provider to {testRecipient?.name} at{" "}
            <span>{testRecipient?.email}</span>.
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
