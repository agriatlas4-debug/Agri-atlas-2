"use client";

import { useRef, useState } from "react";
import { KeyRound } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardActions, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldError } from "@/components/ui/field-error";
import { PasswordInput } from "@/components/ui/password-input";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { changePassword } from "@/lib/api";
import { toast } from "@/lib/toast";
import { focusFirstError, passwordError, requiredText, type Errors } from "@/lib/validation";
import { useAuth } from "@/state/auth-provider";

type PasswordField = "currentPassword" | "newPassword" | "confirmPassword";

/**
 * Signed-in account changes its own password. Shared by Settings (always
 * reachable) and the Users page (admin team management). The form opens in a
 * right-hand sheet, like the other Settings editors.
 */
export function ChangePasswordCard() {
  const { user } = useAuth();
  const formRef = useRef<HTMLFormElement>(null);
  const [open, setOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [errors, setErrors] = useState<Errors<PasswordField>>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  function clearForm() {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setErrors({});
    setFormError("");
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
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
    setErrors(next);
    setFormError("");
    if (Object.values(next).some(Boolean)) {
      focusFirstError(formRef.current, next);
      return;
    }
    setBusy(true);
    try {
      await changePassword(currentPassword, newPassword);
      clearForm();
      setOpen(false);
      toast("Password updated. Other sessions were signed out.");
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Could not update password.";
      if (message.toLowerCase().includes("current password")) {
        setErrors((current) => ({ ...current, currentPassword: message }));
        focusFirstError(formRef.current, { currentPassword: message });
      } else {
        setFormError(message);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>
            <KeyRound size={18} aria-hidden="true" /> Change password
          </CardTitle>
          <CardActions>
            <Button variant="primary" size="sm" type="button" onClick={() => setOpen(true)}>
              <KeyRound size={14} aria-hidden="true" /> Update password
            </Button>
          </CardActions>
        </CardHeader>
        <p className="small muted m-0">
          Update the password for your account{user?.username ? ` (${user.username})` : ""}. Use at least 12 characters.
          Saving signs out your other sessions.
        </p>
      </Card>

      <Sheet
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) clearForm();
        }}
      >
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Change password</SheetTitle>
            <SheetDescription>
              Update the password for your account{user?.username ? ` (${user.username})` : ""}. Use at least 12
              characters. Saving signs out your other sessions.
            </SheetDescription>
          </SheetHeader>
          <SheetBody>
            <form
              id="changePasswordForm"
              ref={formRef}
              className="grid grid-cols-1 gap-3"
              noValidate
              onSubmit={(event) => void submit(event)}
            >
              <label className="f">
                Current password{" "}
                <PasswordInput
                  id="current-password"
                  name="currentPassword"
                  placeholder="Enter your current password"
                  autoComplete="current-password"
                  value={currentPassword}
                  disabled={busy}
                  aria-invalid={Boolean(errors.currentPassword)}
                  aria-describedby={errors.currentPassword ? "current-password-error" : undefined}
                  onChange={(event) => {
                    setCurrentPassword(event.target.value);
                    setErrors((current) => ({ ...current, currentPassword: undefined }));
                  }}
                />
                <FieldError id="current-password-error">{errors.currentPassword}</FieldError>
              </label>
              <label className="f">
                New password{" "}
                <PasswordInput
                  id="new-password"
                  name="newPassword"
                  placeholder="At least 12 characters"
                  autoComplete="new-password"
                  value={newPassword}
                  disabled={busy}
                  aria-invalid={Boolean(errors.newPassword)}
                  aria-describedby={errors.newPassword ? "new-password-error" : undefined}
                  onChange={(event) => {
                    setNewPassword(event.target.value);
                    setErrors((current) => ({ ...current, newPassword: undefined }));
                  }}
                />
                <FieldError id="new-password-error">{errors.newPassword}</FieldError>
              </label>
              <label className="f">
                Confirm new password{" "}
                <PasswordInput
                  id="confirm-password"
                  name="confirmPassword"
                  placeholder="Re-enter your new password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  disabled={busy}
                  aria-invalid={Boolean(errors.confirmPassword)}
                  aria-describedby={errors.confirmPassword ? "confirm-password-error" : undefined}
                  onChange={(event) => {
                    setConfirmPassword(event.target.value);
                    setErrors((current) => ({ ...current, confirmPassword: undefined }));
                  }}
                />
                <FieldError id="confirm-password-error">{errors.confirmPassword}</FieldError>
              </label>
              {formError ? (
                <p className="auth-notice is-error m-0" role="alert">
                  {formError}
                </p>
              ) : null}
            </form>
          </SheetBody>
          <SheetFooter>
            <Button
              variant="default"
              type="button"
              disabled={busy}
              onClick={() => {
                setOpen(false);
                clearForm();
              }}
            >
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="changePasswordForm" disabled={busy} aria-busy={busy}>
              {busy ? "Saving…" : "Update password"}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  );
}
