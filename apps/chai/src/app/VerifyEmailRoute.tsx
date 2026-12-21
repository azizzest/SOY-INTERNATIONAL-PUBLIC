import { useLayoutEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useLocale } from "../platform/LocaleProvider";

const copy = {
  en: ["Confirm email", "Confirm email", "Email confirmed. You can now log in.", "This link is invalid or expired. Request a new verification email.", "Log in"],
  ru: ["Подтверждение почты", "Подтвердить почту", "Почта подтверждена. Теперь можно войти.", "Ссылка недействительна или устарела. Запросите новое письмо.", "Войти"],
  tg: ["Тасдиқи почта", "Тасдиқ кардани почта", "Почта тасдиқ шуд. Акнун метавонед ворид шавед.", "Пайванд нодуруст ё кӯҳна аст. Паёми нав дархост кунед.", "Ворид шудан"],
};

export function VerifyEmailRoute() {
  const { locale } = useLocale();
  const t = copy[locale] ?? copy.en;
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "");
  const [status, setStatus] = useState<"ready" | "busy" | "ok" | "error">("ready");
  useLayoutEffect(() => {
    if (window.location.hash) window.history.replaceState(window.history.state, "", window.location.pathname);
  }, []);
  async function confirm() {
    setStatus("busy");
    try {
      const response = await fetch("/api/v1/auth/verify", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }),
      });
      setStatus(response.ok ? "ok" : "error");
    } catch { setStatus("error"); }
  }
  return <section className="feature-page"><h1>{t[0]}</h1>
    {status === "ok" ? <p role="status">{t[2]}</p>
      : status === "error" || !token ? <p role="alert">{t[3]}</p>
      : <button type="button" disabled={status === "busy"} onClick={confirm}>{t[1]}</button>}
    <p><Link to="/login">{t[4]}</Link></p>
  </section>;
}
