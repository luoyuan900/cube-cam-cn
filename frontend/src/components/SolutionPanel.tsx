import { useMemo, useState } from "react";
import type { CfopSolution, OptimalSolution, Step } from "../api";
import { fullMask, stepMask, type Color, type Phase } from "../cube";
import { CubePlayer } from "./CubePlayer";
import { MoveList } from "./MoveList";

type Props = {
  cfop: CfopSolution | null;
  optimal: OptimalSolution | null;
  optimalNote: string | null;
};

const PHASES: { key: string; label: string; match: Step["phase"][] }[] = [
  { key: "cross", label: "十字", match: ["cross"] },
  { key: "f2l", label: "F2L", match: ["f2l"] },
  { key: "oll", label: "OLL", match: ["oll"] },
  { key: "pll", label: "PLL", match: ["pll", "auf"] },
];

const FULL = fullMask();

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={`btn-quiet${done ? " is-done" : ""}`}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        window.setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? "已复制" : "复制步骤"}
    </button>
  );
}

export function SolutionPanel({ cfop, optimal, optimalNote }: Props) {
  const [tab, setTab] = useState<"cfop" | "shortest">("cfop");
  const [sel, setSel] = useState(-1); // -1 = whole solution
  const [playCount, setPlayCount] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const pick = (i: number) => {
    setSel(i);
    setActive(null);
  };

  const view = useMemo(() => {
    if (tab === "shortest" || !cfop) {
      if (!optimal) return null;
      return { setup: optimal.setup, alg: optimal.moves.join(" "), mask: FULL as object, key: "opt" };
    }
    if (sel < 0) return { setup: cfop.setup, alg: cfop.moves.join(" "), mask: FULL as object, key: "all" };
    const before = cfop.steps.slice(0, sel).flatMap((s) => s.moves);
    const step = cfop.steps[sel];
    const m = cfop.cross_color
      ? stepMask(step.phase as Phase, cfop.cross_color as Color, step.pair_colors ?? undefined)
      : null;
    return {
      setup: [cfop.setup, ...before].join(" ").trim(),
      alg: step.moves.join(" "),
      mask: (cfop.exact_colors && m) || FULL,
      key: `step${sel}`,
    };
  }, [tab, sel, cfop, optimal]);

  if (!cfop && !optimal) return null;

  const split = cfop
    ? PHASES.map((p) => ({
        ...p,
        moves: cfop.steps.filter((s) => p.match.includes(s.phase)).reduce((a, s) => a + s.move_count, 0),
      }))
    : [];

  const playBtn = (label: string) => (
    <button type="button" className="btn" onClick={() => setPlayCount((n) => n + 1)}>
      {label}
    </button>
  );

  return (
    <section className="solution" aria-label="解法">
      <div className="solution-side">
        {view && <CubePlayer setup={view.setup} alg={view.alg} mask={view.mask} playKey={`${view.key}-${playCount}`} autoplay={playCount > 0} onMoveIndex={setActive} />}
        {cfop && !cfop.exact_colors && (
          <p className="note">你的配色不是标准配色，所以 3D 魔方会用标准配色展示相同的位置。</p>
        )}

        <div className="tabs" role="tablist" aria-label="解法类型">
          <button role="tab" aria-selected={tab === "cfop"} className="tab" onClick={() => { setTab("cfop"); setActive(null); }} disabled={!cfop}>
            CFOP <span className="tab-count">{cfop ? cfop.total_moves : "–"}</span>
          </button>
          <button
            role="tab"
            aria-selected={tab === "shortest"}
            className="tab"
            onClick={() => { setTab("shortest"); setActive(null); }}
            disabled={!optimal}
            title={optimal ? undefined : optimalNote ?? undefined}
          >
            最短解 <span className="tab-count">{optimal ? optimal.length : "–"}</span>
          </button>
        </div>

        {tab === "cfop" && cfop && (
          <>
            <div className="split" aria-label="各阶段步数">
              {split.map((p) => (
                <div key={p.key} className={`split-seg seg-${p.key}`} style={{ flexGrow: Math.max(p.moves, 1) }}>
                  <span className="split-label">{p.label}</span>
                  <span className="split-num">{p.moves}</span>
                </div>
              ))}
            </div>
            <p className="summary">
              {cfop.total_moves} 步{cfop.total_rotations ? `，${cfop.total_rotations} 次整体转动` : ""}。
              点击某一步可以只播放那一部分。
            </p>
            <div className="row-actions">
              {playBtn(sel < 0 ? "播放完整解法" : "播放这一步")}
              <CopyButton text={cfop.moves.join(" ")} />
            </div>
          </>
        )}
        {tab === "shortest" && optimal && (
          <div className="row-actions">
            {playBtn("播放解法")}
            <CopyButton text={optimal.moves.join(" ")} />
          </div>
        )}
        {tab === "cfop" && optimalNote && !optimal && <p className="note">{optimalNote}</p>}
      </div>

      <div className="solution-main" role="tabpanel">
        {tab === "cfop" && cfop && (
          <ol className="steps">
            <li>
              <button className={`step${sel === -1 ? " is-sel" : ""}`} onClick={() => pick(-1)} aria-pressed={sel === -1}>
                <span className="step-title">完整解法</span>
                <span className="step-count">{cfop.total_moves}</span>
                <MoveList moves={cfop.moves} active={sel === -1 ? active : null} />
              </button>
            </li>
            {cfop.steps.map((s, i) => (
              <li key={i}>
                <button className={`step phase-${s.phase}${sel === i ? " is-sel" : ""}`} onClick={() => pick(i)} aria-pressed={sel === i}>
                  <span className="step-title">{s.title}</span>
                  <span className="step-count">{s.phase === "inspection" ? "不计步" : s.move_count}</span>
                  <MoveList moves={s.moves} empty="跳过" active={sel === i ? active : null} />
                  <span className="step-text">{s.explanation}</span>
                </button>
              </li>
            ))}
          </ol>
        )}

        {tab === "shortest" && optimal && (
          <>
            <p className="summary">
              电脑找到的最少步数：{optimal.length}。适合用来验证魔方状态，不适合用来学习手法。
            </p>
            <p className="big-moves">
              <MoveList moves={optimal.moves} active={active} />
            </p>
          </>
        )}
      </div>
    </section>
  );
}
