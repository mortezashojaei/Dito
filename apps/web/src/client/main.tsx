import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { WalletProvider } from "./wallet-session";
import { App } from "./App";
import "@fontsource-variable/plus-jakarta-sans";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing root element");

createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <WalletProvider><App /></WalletProvider>
    </BrowserRouter>
  </StrictMode>,
);
