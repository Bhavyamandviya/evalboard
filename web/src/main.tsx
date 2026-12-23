import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router";
import "./index.css";
import { Layout } from "./components/Layout";
import { LiveProvider } from "./lib/live";
import { OverviewPage } from "./pages/Overview";
import { TracesPage } from "./pages/Traces";
import { PromptsPage } from "./pages/Prompts";
import { EvalsPage } from "./pages/Evals";
import { RunPage } from "./pages/Run";
import { SetupPage } from "./pages/Setup";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <LiveProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<OverviewPage />} />
            <Route path="traces" element={<TracesPage />} />
            <Route path="traces/:id" element={<TracesPage />} />
            <Route path="prompts" element={<PromptsPage />} />
            <Route path="prompts/:name" element={<PromptsPage />} />
            <Route path="evals" element={<EvalsPage />} />
            <Route path="evals/runs/:id" element={<RunPage />} />
            <Route path="setup" element={<SetupPage />} />
            <Route path="*" element={<p className="text-muted">Not found.</p>} />
          </Route>
        </Routes>
      </BrowserRouter>
    </LiveProvider>
  </StrictMode>,
);
