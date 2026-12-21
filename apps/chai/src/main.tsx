import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { createCoreServices } from "./platform/services";
import { registerProgressiveWebApp } from "./platform/pwa";
import "./styles/tokens.css";

// Existing verification emails use hash routes. Translate them before BrowserRouter
// starts so old links continue to work without sending tokens to the server.
const actionLink = window.location.hash.match(/^#\/(verify|reset-password)\?token=([A-Za-z0-9_-]{43})$/);
if (actionLink) {
  const [, action, token] = actionLink;
  window.history.replaceState(window.history.state, "", action === "verify"
    ? `/verify#token=${token}` : `/reset-password?token=${token}`);
}
registerProgressiveWebApp();
const root = document.getElementById("root");
if (!root) throw new Error("Missing application root element");
createRoot(root).render(<StrictMode><App services={createCoreServices()} /></StrictMode>);
