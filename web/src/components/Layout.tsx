import { NavLink, Outlet } from "react-router";
import { useLive } from "../lib/live";

const NAV = [
  { to: "/", label: "Overview", end: true },
  { to: "/traces", label: "Traces" },
  { to: "/prompts", label: "Prompts" },
  { to: "/evals", label: "Evals" },
  { to: "/setup", label: "SDK" },
];

export function Logo() {
  return (
    <span className="flex items-center gap-2.5">
      <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden>
        <rect width="32" height="32" rx="8" fill="#11161d" stroke="rgb(255 255 255 / 0.1)" />
        <path d="M7 22 L13 14 L18 18 L25 9" fill="none" stroke="#57ebd7" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="25" cy="9" r="2.4" fill="#57ebd7" />
      </svg>
      <span className="text-[15px] font-semibold tracking-tight">
        Evalboard<span className="text-accent">.</span>
      </span>
    </span>
  );
}

export function Layout() {
  const live = useLive();
  return (
    <div className="grid-bg min-h-screen">
      <header className="sticky top-0 z-30 border-b border-line bg-bg/80 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-6 px-6">
          <NavLink to="/">
            <Logo />
          </NavLink>
          <nav className="flex items-center gap-1">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.end}
                className={({ isActive }) =>
                  `rounded-md px-2.5 py-1.5 text-sm transition ${isActive ? "bg-panel-2 text-ink" : "text-muted hover:text-ink"}`
                }
              >
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-4 text-xs">
            <span className="hidden items-center gap-2 text-muted sm:flex" title={live.mode === "change-stream" ? "MongoDB change stream → SSE" : "Live feed unavailable"}>
              <span className={`h-2 w-2 rounded-full ${live.connected ? "pulse-dot bg-ok" : "bg-faint"}`} />
              {live.connected ? "Live" : "Offline"}
              <span className="font-mono text-faint">Lumen Desk · production</span>
            </span>
            <a href="https://github.com/Bhavyamandviya/evalboard" target="_blank" rel="noreferrer" className="text-muted transition hover:text-ink">
              GitHub ↗
            </a>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-6 pt-8 pb-16">
        <Outlet />
      </main>
      <footer className="border-t border-line py-4 text-center text-xs text-faint">
        Lumen Desk is an illustrative helpdesk; its traffic and feedback are generated.
      </footer>
    </div>
  );
}
