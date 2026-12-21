import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../src/styles.css";
import { ExecutionRealityCheckView } from "./ExecutionRealityCheckView";

const container = document.getElementById("root");
if (!container) throw new Error("Missing Execution Reality Check mount point.");
createRoot(container).render(
  <StrictMode>
    <ExecutionRealityCheckView />
  </StrictMode>,
);
