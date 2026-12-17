"use client";

/* ==========================================================================
   Page: Users — team members, account access and passwords.

   Every signed-in account can change its own password here. Administrators
   additionally manage team members (add, invite, disable, restore access,
   remove) and can set a new password for any member who has a login account.
   ========================================================================== */

import { useEffect, useRef, useState } from "react";
import { Copy, KeyRound, Mail, Plus, RotateCcw, ShieldCheck, UserPlus, UserRound, UsersRound } from "lucide-react";
import type { TeamUser } from "@agri/contracts";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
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
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import {
  changePassword,
  createInvite,
  fetchInvites,
  resetUserPassword,
  revokeInvite,
  type AuthInvite,
} from "@/lib/api";
import { toast } from "@/lib/toast";
import { emailError, focusFirstError, passwordError, requiredText, type Errors } from "@/lib/validation";
import { useAuth } from "@/state/auth-provider";
import { useFarm } from "@/state/farm-provider";

/** Member roles, in the order the API lists them. Shared by both selects. */
const ROLES = ["Field operator", "Agronomist", "Admin", "Viewer"] as const;

type PasswordField = "currentPassword" | "newPassword" | "confirmPassword";
type ResetField = "resetPassword" | "resetConfirm";

export function UsersPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";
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

  /* Change own password */
  const passwordFormRef = useRef<HTMLFormElement>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordErrors, setPasswordErrors] = useState<Errors<PasswordField>>({});
  const [passwordFormError, setPasswordFormError] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);

  /* Admin: set a new password for a team member */
  const resetFormRef = useRef<HTMLFormElement>(null);
  const [resetTarget, setResetTarget] = useState<TeamUser | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [resetConfirm, setResetConfirm] = useState("");
  const [resetErrors, setResetErrors] = useState<Errors<ResetField>>({});
  const [resetFormError, setResetFormError] = useState("");
  const [resetBusy, setResetBusy] = useState(false);

  useEffect(() => {
    if (!isAdmin) return;
    void fetchInvites()
      .then(setInvites)
      .catch((error: unknown) => toast(error instanceof Error ? error.message : "Could not load invites"));
  }, [isAdmin]);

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

  async function toggleAccess(member: TeamUser) {
    const restoring = !member.active;
    try {
      await toggleUser(member.id, restoring);
      toast(restoring ? `${member.name} can sign in again` : `${member.name} is disabled`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not update access");
    }
  }

  async function submitPasswordChange(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next: Errors<PasswordField> = {
      currentPassword: requiredText(currentPassword, "Current password", 128),
      newPassword: passwordError(newPassword),
      confirmPassword: requiredText(confirmPassword, "Confirm password", 128),
    };
    if (!next.newPassword && currentPassword && newPassword === currentPassword) {
      next.newPassword = "Choose a password that is different from your current one.";
    }
    if (!next.confirmPassword && newPassword !== confirmPassword) {
      next.confirmPassword = "Passwords do not match.";
    }
    setPasswordErrors(next);
    setPasswordFormError("");
    if (Object.values(next).some(Boolean)) {
      focusFirstError(passwordFormRef.current, next);
      return;
    }
    setPasswordBusy(true);
    try {
      await changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordErrors({});
      toast("Password updated. Other sessions were signed out.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not update password.";
      if (message.toLowerCase().includes("current password")) {
        setPasswordErrors((current) => ({ ...current, currentPassword: message }));
        focusFirstError(passwordFormRef.current, { currentPassword: message });
      } else {
        setPasswordFormError(message);
      }
    } finally {
      setPasswordBusy(false);
    }
  }

  function openReset(member: TeamUser) {
    setResetTarget(member);
    setResetPassword("");
    setResetConfirm("");
    setResetErrors({});
    setResetFormError("");
  }

  function closeReset() {
    setResetTarget(null);
    setResetPassword("");
    setResetConfirm("");
    setResetErrors({});
    setResetFormError("");
  }

  async function submitReset(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!resetTarget) return;
    const next: Errors<ResetField> = {
      resetPassword: passwordError(resetPassword),
      resetConfirm: requiredText(resetConfirm, "Confirm password", 128),
    };
    if (!next.resetConfirm && resetPassword !== resetConfirm) {
      next.resetConfirm = "Passwords do not match.";
    }
    setResetErrors(next);
    setResetFormError("");
    if (Object.values(next).some(Boolean)) {
      focusFirstError(resetFormRef.current, next);
      return;
    }
    setResetBusy(true);
    try {
      await resetUserPassword(resetTarget.id, resetPassword);
      toast(`Password reset for ${resetTarget.name}`);
      closeReset();
    } catch (error) {
      setResetFormError(error instanceof Error ? error.message : "Could not reset password.");
    } finally {
      setResetBusy(false);
    }
  }

  return (
    <>
      {isAdmin ? (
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
                      <div className="flex flex-wrap gap-1.5">
                        <Button size="sm" type="button" data-utog={u.id} onClick={() => void toggleAccess(u)}>
                          {u.active ? (
                            "Disable"
                          ) : (
                            <>
                              <RotateCcw size={13} aria-hidden="true" /> Restore access
                            </>
                          )}
                        </Button>
                        {u.has_account ? (
                          <Button size="sm" type="button" onClick={() => openReset(u)}>
                            <KeyRound size={13} aria-hidden="true" /> Reset password
                          </Button>
                        ) : null}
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
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>
              <UsersRound size={18} aria-hidden="true" /> Team
            </CardTitle>
          </CardHeader>
          <p className="small muted m-0">
            Team members and invitations are managed by an administrator. You can update your own password below.
          </p>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>
            <KeyRound size={18} aria-hidden="true" /> Change password
          </CardTitle>
        </CardHeader>
        <p className="small muted mt-0">
          Update the password for your account{user?.username ? ` (${user.username})` : ""}. Use at least 12 characters.
          Saving signs out your other sessions.
        </p>
        <form
          id="changePasswordForm"
          ref={passwordFormRef}
          className="grid grid-cols-1 gap-3"
          noValidate
          onSubmit={(event) => void submitPasswordChange(event)}
        >
          <label className="f">
            Current password{" "}
            <PasswordInput
              id="current-password"
              name="currentPassword"
              placeholder="Enter your current password"
              autoComplete="current-password"
              value={currentPassword}
              disabled={passwordBusy}
              aria-invalid={Boolean(passwordErrors.currentPassword)}
              aria-describedby={passwordErrors.currentPassword ? "current-password-error" : undefined}
              onChange={(event) => {
                setCurrentPassword(event.target.value);
                setPasswordErrors((current) => ({ ...current, currentPassword: undefined }));
              }}
            />
            <FieldError id="current-password-error">{passwordErrors.currentPassword}</FieldError>
          </label>
          <label className="f">
            New password{" "}
            <PasswordInput
              id="new-password"
              name="newPassword"
              placeholder="At least 12 characters"
              autoComplete="new-password"
              value={newPassword}
              disabled={passwordBusy}
              aria-invalid={Boolean(passwordErrors.newPassword)}
              aria-describedby={passwordErrors.newPassword ? "new-password-error" : undefined}
              onChange={(event) => {
                setNewPassword(event.target.value);
                setPasswordErrors((current) => ({ ...current, newPassword: undefined }));
              }}
            />
            <FieldError id="new-password-error">{passwordErrors.newPassword}</FieldError>
          </label>
          <label className="f">
            Confirm new password{" "}
            <PasswordInput
              id="confirm-password"
              name="confirmPassword"
              placeholder="Re-enter your new password"
              autoComplete="new-password"
              value={confirmPassword}
              disabled={passwordBusy}
              aria-invalid={Boolean(passwordErrors.confirmPassword)}
              aria-describedby={passwordErrors.confirmPassword ? "confirm-password-error" : undefined}
              onChange={(event) => {
                setConfirmPassword(event.target.value);
                setPasswordErrors((current) => ({ ...current, confirmPassword: undefined }));
              }}
            />
            <FieldError id="confirm-password-error">{passwordErrors.confirmPassword}</FieldError>
          </label>
          {passwordFormError ? (
            <p className="auth-notice is-error m-0" role="alert">
              {passwordFormError}
            </p>
          ) : null}
          <div>
            <Button variant="primary" type="submit" disabled={passwordBusy} aria-busy={passwordBusy}>
              <KeyRound size={15} aria-hidden="true" />
              {passwordBusy ? "Saving…" : "Update password"}
            </Button>
          </div>
        </form>
      </Card>

      <Sheet
        open={resetTarget !== null}
        onOpenChange={(open) => {
          if (!open) closeReset();
        }}
      >
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Reset password</SheetTitle>
            <SheetDescription>
              {resetTarget
                ? `Set a new password for ${resetTarget.name} (${resetTarget.email}). Their existing sessions are signed out.`
                : ""}
            </SheetDescription>
          </SheetHeader>
          <SheetBody>
            {resetTarget ? (
              <form
                id="resetPasswordForm"
                ref={resetFormRef}
                className="grid grid-cols-1 gap-3"
                noValidate
                onSubmit={(event) => void submitReset(event)}
              >
                <label className="f">
                  New password{" "}
                  <PasswordInput
                    id="reset-password"
                    name="resetPassword"
                    placeholder="At least 12 characters"
                    autoComplete="new-password"
                    value={resetPassword}
                    disabled={resetBusy}
                    aria-invalid={Boolean(resetErrors.resetPassword)}
                    aria-describedby={resetErrors.resetPassword ? "reset-password-error" : undefined}
                    onChange={(event) => {
                      setResetPassword(event.target.value);
                      setResetErrors((current) => ({ ...current, resetPassword: undefined }));
                    }}
                  />
                  <FieldError id="reset-password-error">{resetErrors.resetPassword}</FieldError>
                </label>
                <label className="f">
                  Confirm new password{" "}
                  <PasswordInput
                    id="reset-confirm"
                    name="resetConfirm"
                    placeholder="Re-enter the new password"
                    autoComplete="new-password"
                    value={resetConfirm}
                    disabled={resetBusy}
                    aria-invalid={Boolean(resetErrors.resetConfirm)}
                    aria-describedby={resetErrors.resetConfirm ? "reset-confirm-error" : undefined}
                    onChange={(event) => {
                      setResetConfirm(event.target.value);
                      setResetErrors((current) => ({ ...current, resetConfirm: undefined }));
                    }}
                  />
                  <FieldError id="reset-confirm-error">{resetErrors.resetConfirm}</FieldError>
                </label>
                {resetFormError ? (
                  <p className="auth-notice is-error m-0" role="alert">
                    {resetFormError}
                  </p>
                ) : null}
              </form>
            ) : null}
          </SheetBody>
          <SheetFooter>
            <Button variant="default" type="button" disabled={resetBusy} onClick={closeReset}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="resetPasswordForm" disabled={resetBusy || !resetTarget}>
              {resetBusy ? "Saving…" : "Set password"}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  );
}
