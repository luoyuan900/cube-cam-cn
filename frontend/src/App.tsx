import { useEffect, useState } from "react";
import { AlgorithmsPage } from "./pages/AlgorithmsPage";
import { HistoryPage } from "./pages/HistoryPage";
import { SolvePage } from "./pages/SolvePage";

const ROUTES = {
  solve: { label: "求解", render: () => <SolvePage /> },
  history: { label: "历史", render: () => <HistoryPage /> },
  algorithms: { label: "公式库", render: () => <AlgorithmsPage /> },
} as const;
type Route = keyof typeof ROUTES;

/** Analyze and Solve video are now part of Solve; their old links still land there. */
const OLD: Record<string, Route> = { analyze: "solve", video: "solve" };

function current(): Route {
  const h = window.location.hash.replace("#/", "");
  return h in ROUTES ? (h as Route) : (OLD[h] ?? "solve");
}

export function App() {
  const [route, setRoute] = useState<Route>(current);
  useEffect(() => {
    const on = () => setRoute(current());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  return (
    <>
      <header className="top">
        <a className="brand" href="#/solve" aria-label="Cube Cam 首页">
          <span className="brand-mark" aria-hidden="true">
            {["W", "G", "R", "Y", "W", "B", "O", "G", "W"].map((c, i) => (
              <i key={i} className={`c-${c}`} />
            ))}
          </span>
          Cube Cam
        </a>
        <nav aria-label="主导航">
          {(Object.keys(ROUTES) as Route[]).map((r) => (
            <a key={r} href={`#/${r}`} aria-current={route === r ? "page" : undefined}>
              {ROUTES[r].label}
            </a>
          ))}
        </nav>
      </header>
      <main className="page">{ROUTES[route].render()}</main>
    </>
  );
}
