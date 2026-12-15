"use client";

/* ==========================================================================
   Page: Users — team members and access state.
   ========================================================================== */

import { useEffect, useRef, useState } from "react";
import { Copy, Mail, Plus, ShieldCheck, UserPlus, UserRound, UsersRound } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { createInvite, fetchInvites, revokeInvite, type AuthInvite } from "@/lib/api";
import { toast } from "@/lib/toast";
import { emailError, focusFirstError, requiredText, type Errors } from "@/lib/validation";
import { useFarm } from "@/state/farm-provider";

/** Member roles, in the order the API lists them. Shared by both selects. */
const ROLES = ["Field operator", "Agronomist", "Admin", "Viewer"] as const;

export function UsersPage() {
  const { users, addUser, toggleUser, removeUser } = useFarm();
  const formRef = useRef<HTMLFormElement>(null);
  const [role, setRole] = useState<string>("Field operator");
  const [invites, setInvites] = useState<AuthInvite[]>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("Field operator");
  const [inviteCode, setInviteCode] = useState("");
  const [inviteCodeEmail, setInviteCodeEmail] = useState("");
  const [inviteError, setInviteError] = useState("");
  const [inviteBusy, setInviteBusy] = useState(false);
  const [errors, setErrors] = useState<Errors<"name" | "email">>({});
  const [inviteErrors, setInviteErrors] = useState<Errors<"invite-email">>({});

  useEffect(() => {
    void fetchInvites()
      .then(setInvites)
      .catch((error: unknown) => toast(error instanceof Error ? error.message : "Could not load invites"));
  }, []);

  const submit = () => {
    const form = formRef.current;
    if (!form) return;
    const data = new FormData(form);
    const next: Errors<"name" | "email"> = {
      name: requiredText(data.get("name"), "Full name"),
      email: requiredText(data.get("email"), "Email", 190),
    };
    const emailMessage = emailError(data.get("email"), false);
    if (emailMessage) next.email = emailMessage;
    setErrors(next);
    if (Object.values(next).some(Boolean)) {
      focusFirstError(form, next);
      return;
    }
    void addUser({
      name: String(data.get("name") ?? "").trim(),
      email: String(data.get("email") ?? "").trim(),
      role,
    })
      .then(() => {
        form.reset();
        setRole("Field operator");
        setErrors({});
        toast("User added");
      })
      .catch((error: unknown) => toast(error instanceof Error ? error.message : "Could not add user"));
  };

  async function submitInvite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = emailError(inviteEmail);
    setInviteErrors(message ? { "invite-email": message } : {});
    if (message) {
      event.currentTarget.querySelector<HTMLElement>('[name="invite-email"]')?.focus();
      return;
    }
    setInviteBusy(true);
    setInviteError("");
    setInviteCode("");
    try {
      const result = await createInvite({ email: inviteEmail.trim(), role: inviteRole });
      setInvites((current) => [result.invite, ...current]);
      setInviteCode(result.code);
      setInviteCodeEmail(result.invite.email);
      setInviteEmail("");
      setInviteErrors({});
    } catch (error) {
      setInviteError(error instanceof Error ? error.message : "Could not create an invitation.");
    } finally {
      setInviteBusy(false);
    }
  }

  async function copyInviteCode() {
    try {
      await navigator.clipboard.writeText(inviteCode);
      toast("Invite code copied");
    } catch {
      toast("Select the invite code and copy it");
    }
  }

  async function removeInvite(invite: AuthInvite) {
    try {
      await revokeInvite(invite.id);
      setInvites((current) => current.filter((entry) => entry.id !== invite.id));
      toast("Invitation revoked");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not revoke invitation");
    }
  }

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>
            <UsersRound size={18} aria-hidden="true" /> Team
          </CardTitle>
        </CardHeader>
        <Table>
          <THead>
            <TR>
              <TH>Name</TH>
              <TH>Role</TH>
              <TH>Email</TH>
              <TH>Status</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {users.map((u) => (
              <TR key={u.id}>
                <TD>
                  <b>{u.name}</b>
                </TD>
                <TD>{u.role}</TD>
                <TD className="small">{u.email}</TD>
                <TD>
                  <Badge tone={u.has_account && u.active ? "good" : "none"}>
                    {!u.has_account ? "No login" : u.active ? "Active" : "Disabled"}
                  </Badge>
                </TD>
                <TD className="whitespace-nowrap">
                  <div className="flex gap-1.5">
                    <Button size="sm" type="button" data-utog={u.id} onClick={() => void toggleUser(u.id, !u.active)}>
                      {u.active ? "Disable" : "Enable"}
                    </Button>
                    <ConfirmAction
                      label="Remove"
                      title={`Remove ${u.name}?`}
                      description="Their access is revoked and the row is deleted from the team list."
                      onConfirm={() => removeUser(u.id)}
                    />
                  </div>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Add team member</CardTitle>
        </CardHeader>
        <form
          id="userForm"
          className="grid g-3"
          noValidate
          ref={formRef}
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <label className="f">
            Full name{" "}
            <Input
              id="user-name"
              name="name"
              required
              icon={UserRound}
              placeholder="e.g. Aline Uwase"
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? "user-name-error" : undefined}
              onChange={() => setErrors((current) => ({ ...current, name: undefined }))}
            />
            <FieldError id="user-name-error">{errors.name}</FieldError>
          </label>
          <label className="f">
            Email{" "}
            <Input
              id="user-email"
              name="email"
              type="email"
              icon={Mail}
              placeholder="name@example.com"
              aria-invalid={Boolean(errors.email)}
              aria-describedby={errors.email ? "user-email-error" : undefined}
              onChange={() => setErrors((current) => ({ ...current, email: undefined }))}
            />
            <FieldError id="user-email-error">{errors.email}</FieldError>
          </label>
          <label className="f">
            Role{" "}
            <Select value={role} onValueChange={setRole}>
              <SelectTrigger aria-label="Role" icon={ShieldCheck}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ROLES.map((option) => (
                  <SelectItem key={option} value={option}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <div>
              <Button variant="primary" id="addUser" type="button" onClick={submit}>
              <Plus size={16} aria-hidden="true" /> Add member
            </Button>
          </div>
        </form>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>
            <UserPlus size={18} aria-hidden="true" /> Invite an account
          </CardTitle>
        </CardHeader>
        <p className="small muted">Invitations are single-use, tied to an email address, and expire after seven days.</p>
        <form className="grid g-3" noValidate onSubmit={(event) => void submitInvite(event)}>
          <label className="f">
            Email
            <Input
              id="invite-email"
              type="email"
              name="invite-email"
              icon={Mail}
              placeholder="name@example.com"
              autoComplete="email"
              required
              value={inviteEmail}
              aria-invalid={Boolean(inviteErrors["invite-email"])}
              aria-describedby={inviteErrors["invite-email"] ? "invite-email-error" : undefined}
              onChange={(event) => {
                setInviteEmail(event.currentTarget.value);
                setInviteErrors({});
              }}
            />
            <FieldError id="invite-email-error">{inviteErrors["invite-email"]}</FieldError>
          </label>
          <label className="f">
            Role
            <Select value={inviteRole} onValueChange={setInviteRole}>
              <SelectTrigger aria-label="Invite role" icon={ShieldCheck}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ROLES.map((option) => (
                  <SelectItem key={option} value={option}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <div>
            <Button variant="primary" type="submit" disabled={inviteBusy}>
              <UserPlus size={16} aria-hidden="true" />
              {inviteBusy ? "Creating…" : "Create invite"}
            </Button>
          </div>
        </form>
        {inviteError ? (
          <p className="auth-notice is-error mt-3" role="alert">
            {inviteError}
          </p>
        ) : null}
        {inviteCode ? (
          <div className="note mt-3" role="status">
            <div className="grow">
              <b>Share this one-time code with {inviteCodeEmail}:</b>
              <code className="code mt-2 block select-all">{inviteCode}</code>
            </div>
            <Button type="button" size="sm" onClick={() => void copyInviteCode()}>
              <Copy size={14} aria-hidden="true" /> Copy
            </Button>
          </div>
        ) : null}
        <div className="mt-4 border-t border-line pt-3">
          <h3 className="m-0 text-sm font-semibold">Pending invitations</h3>
          {invites.length ? (
            <div className="list mt-2">
              {invites.map((invite) => (
                <div className="row" key={invite.id}>
                  <div className="grow">
                    <div className="t">{invite.email}</div>
                    <div className="d">
                      {invite.role} · expires {new Date(invite.expires_at).toLocaleDateString()}
                    </div>
                  </div>
                  <Button variant="ghost" size="sm" type="button" onClick={() => void removeInvite(invite)}>
                    Revoke
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <p className="small muted mb-0">No pending invitations.</p>
          )}
        </div>
      </Card>
    </>
  );
}
