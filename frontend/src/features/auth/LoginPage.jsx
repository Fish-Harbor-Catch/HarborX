import React, { useState } from "react";
import { api } from "../../api.js";
import { useLanguage } from "../../i18n.jsx";
import {
  AuthCredentials,
  AuthSwitch,
} from "./components/SharedAuthComponents.jsx";

export default function LoginPage({
  onLogin,
  toast,
  email,
  password,
  onEmailChange,
  onPasswordChange,
  onRegister,
}) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const data = await api("/auth/login", {
        method: "POST",
        body: { email, password },
      });
      await onLogin(data.user);
    } catch (e) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <form className="auth-form" onSubmit={submit}>
        <h1 id="auth-heading">
          {t("auth_signin_heading", "Sign in to HarborX")}
        </h1>
        <p>
          {t("auth_signin_intro", "Sri Lanka's Digital Fish Auction Platform.")}
        </p>
        <AuthCredentials
          email={email}
          password={password}
          onEmailChange={onEmailChange}
          onPasswordChange={onPasswordChange}
          showPassword={showPassword}
          setShowPassword={setShowPassword}
        />
        <button className="btn primary full" disabled={busy}>
          {busy
            ? t("action_please_wait", "Please wait…")
            : t("action_sign_in", "Sign in")}
        </button>
      </form>
      <AuthSwitch busy={busy} onSwitch={onRegister} />
    </>
  );
}
