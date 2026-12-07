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
