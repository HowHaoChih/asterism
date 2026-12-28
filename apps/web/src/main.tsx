import { registerPwa } from "./lib/pwa";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/app.css";
import "./styles/mobile.css";
import { App } from "./App";
import { ExternalLinkNotice } from "./components/ExternalLinkNotice";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
    <ExternalLinkNotice />
  </StrictMode>,
);

registerPwa();
