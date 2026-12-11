import React, { Suspense } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

// One top-level boundary so a lazily loaded screen can never suspend without a
// fallback and blank the page, including when a route is entered from inside
// the app rather than by a full page load.
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Suspense
      fallback={
        <div className="boot-screen">
          <div className="boot-mark">NEXORA</div>
        </div>
      }
    >
      <App />
    </Suspense>
  </React.StrictMode>
);

// The screens he opens every day are separate chunks, and the chunk used to
// download only after the session call came back, so the first screen waited on
// two round trips in a row. Warming the four till-and-counter chunks here runs
// them beside /api/session instead of after it. The import() results are dropped
// on purpose: the route's own lazy() call finds the module already in memory.
if (typeof window !== "undefined") {
  const warm = () => {
    void import("./pages/POS").catch(() => {});
    void import("./pages/Invoices").catch(() => {});
    void import("./pages/Products").catch(() => {});
    void import("./pages/Users").catch(() => {});
  };
  if ("requestIdleCallback" in window) (window as any).requestIdleCallback(warm, { timeout: 200 });
  else setTimeout(warm, 0);
}
