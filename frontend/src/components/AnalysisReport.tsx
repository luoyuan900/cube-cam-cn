import { useMemo, useState } from "react";
import type { Analysis, AnalysisPhase } from "../api";
import { fullMask, stepMask, type Color, type Phase } from "../cube";
import { CubePlayer } from "./CubePlayer";
import { MoveList } from "./MoveList";

const FULL = fullMask();
const GROUP: Record<string, string> = { cross: "cross", f2l: "f2l", oll: "oll", pll: "pll", auf: "pll", rest: "rest" };

const sec = (t: number | null | undefined, digits = 2) => (t == null ? "–" : `${t.toFixed(digits)} s`);

/** A solve without a time: ask for it here, since turns per second needs it. */
function AddTime({ onTime, busy }: { onTime: (t: string) => void; busy: boolean }) {
  const [t, setT] = useState("");
  const [bad, setBad] = useState(false);
  return (
    <form
      className="add-time"
      onSubmit={(e) => {
        e.preventDefault();
        const ok = Number(t.replace(",", ".")) > 0;
        setBad(!ok);
        if (ok) onTime(t.trim());
      }}
    >
      <label htmlFor="add-time">要计算手速（每秒步数），需要你的复原用时（秒）。</label>
      <div>
        <input
          id="add-time"
          inputMode="decimal"
          value={t}
          onChange={(e) => setT(e.target.value)}
          placeholder="14.82"
          autoComplete="off"
          aria-invalid={bad}
          aria-describedby={bad ? "add-time-error" : undefined}
        />
        <button type="submit" className="btn" disabled={busy} aria-busy={busy}>
          {busy ? "添加中…" : "添加用时"}
        </button>
      </div>
      {bad && (
        <p id="add-time-error" className="field-error">
          请用秒数填写用时，例如 14.82。
        </p>
      )}
    </form>
  );
}

function Score({ a, onTime, busy }: { a: Analysis; onTime?: (t: string) => void; busy: boolean }) {
  const s = a.summary;
  return (
    <section className="score" aria-label="总结">
      <div className="score-main">
        <span className="score-num">{s.score != null ? s.score.toFixed(1) : "–"}</span>
        <span className="score-of">/ 10</span>
      </div>
      <dl className="stats">
        <div>
          <dt>用时</dt>
          <dd>{s.time != null ? s.time.toFixed(2) : "–"}</dd>
        </div>
        <div>
          <dt>步数</dt>
          <dd>{s.moves}</dd>
        </div>
        <div>
          <dt>手速（步/秒）</dt>
          <dd>{s.tps != null ? s.tps.toFixed(1) : "–"}</dd>
        </div>
        <div>
          <dt>整体转动</dt>
          <dd>{s.rotations}</dd>
        </div>
      </dl>
      {s.time == null && onTime && <AddTime onTime={onTime} busy={busy} />}
      <ul className="parts">
        {s.score_parts.map((p) => (
          <li key={p.key}>
            <div className="part-head">
              <span>{p.name}</span>
              <span className="part-num">{p.score.toFixed(1)}</span>
            </div>
            <div className="part-bar" aria-hidden="true">
              <i style={{ width: `${p.score * 10}%` }} />
            </div>
            <p>{p.detail}</p>
          </li>
        ))}
      </ul>
      {!s.timed && (
        <p className="note">
          要查看每一步的手速和停顿，需要给每一步都标上时间：可以分析复原视频，或者像 R@0.52 这样写步骤。
        </p>
      )}
    </section>
  );
}

function Timeline({ a, onPick }: { a: Analysis; onPick: (i: number) => void }) {
  const total = a.summary.time;
  if (!total || !a.times) return null;
  const segs = a.phases.map((p, i) => ({ p, i })).filter(({ p }) => p.key !== "inspection" && (p.time ?? 0) > 0);
  return (
    <section aria-label="时间轴">
      <h2>时间轴</h2>
      <div className="timeline">
        <div className="tl-bar">
          {segs.map(({ p, i }) => (
            <button
              key={i}
              type="button"
              className={`tl-seg seg-${GROUP[p.key]}`}
              style={{ flexGrow: p.time ?? 0 }}
              onClick={() => onPick(i)}
              title={`${p.title}: ${sec(p.time)}`}
            >
              <span className="tl-label">{p.title.replace(/^F2L 第([\d、]+)组.*/, "P$1")}</span>
            </button>
          ))}
        </div>
        <div className="tl-pauses" aria-hidden="true">
          {a.pauses.map((x) => {
            const at = (x.at ?? a.times![x.index] - x.gap) / total;
            return (
              <i
                key={x.index}
                style={{ left: `${at * 100}%`, width: `${(x.gap / total) * 100}%` }}
                title={`${x.gap.toFixed(2)} 秒停顿，位于 ${x.before_move} 之前`}
              />
            );
          })}
        </div>
        <p className="tl-key">
          色块宽度代表用时，下方标记代表没有转层时的停顿（本次复原共 {a.pauses.length} 次）。
        </p>
      </div>
    </section>
  );
}

function PhaseRow({
  p,
  timed,
  selected,
  playing,
  onSelect,
  onPlayBest,
}: {
  p: AnalysisPhase;
  timed: boolean;
  selected: boolean;
  /** the move of the best way that the 3D cube is at, while it plays it */
  playing: number | null;
  onSelect: () => void;
  onPlayBest: () => void;
}) {
  const alt = p.alternative;
  const better = alt && alt.move_count < p.move_count;
  const cls = selected ? "is-sel" : undefined;
  return (
    <>
      <tr className={[cls, alt ? "has-best" : ""].filter(Boolean).join(" ") || undefined}>
        <th scope="row">
          <button type="button" className="row-btn" onClick={onSelect} aria-pressed={selected}>
            {p.title}
          </button>
          {p.case_id && <span className="row-case">{p.case_name && p.key !== "f2l" ? p.case_name : p.case_id}</span>}
        </th>
        <td>{p.move_count}</td>
        {timed && (
          <>
            <td>{p.time != null ? p.time.toFixed(2) : "–"}</td>
            <td>{p.tps != null ? p.tps.toFixed(1) : "–"}</td>
            <td>{p.recognition != null ? p.recognition.toFixed(2) : "–"}</td>
            <td>{p.pause_time == null ? "–" : p.pauses ? `${p.pause_time.toFixed(2)} (${p.pauses})` : "0"}</td>
          </>
        )}
      </tr>
      {alt && (
        <tr className={`best-row${selected ? " is-sel" : ""}`}>
          <td colSpan={timed ? 6 : 2}>
            <div className="best">
              <span className={`best-count${better ? " is-better" : ""}`}>
                {better
                  ? `最佳：${alt.move_count} 步`
                  : alt.move_count === p.move_count
                    ? `你的也一样短（${alt.move_count} 步）`
                    : `你的更短；常规做法是 ${alt.move_count} 步`}
              </span>
              <MoveList moves={alt.moves} empty="已完成" active={playing} />
              {alt.moves.length > 0 && (
                <button type="button" className="btn-quiet btn-small" onClick={onPlayBest} aria-label={`播放 ${p.title} 的最优做法`}>
                  播放
                </button>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

export function AnalysisReport({ a, onTime, busy = false }: { a: Analysis; onTime?: (t: string) => void; busy?: boolean }) {
  const [sel, setSel] = useState(-1);
  const [mode, setMode] = useState<"yours" | "better">("yours");
  const [active, setActive] = useState<number | null>(null);
  const [playCount, setPlayCount] = useState(0);

  const pick = (i: number) => {
    setSel(i);
    setMode("yours");
    setActive(null);
  };

  const playBest = (i: number) => {
    setSel(i);
    setMode("better");
    setActive(null);
    setPlayCount((n) => n + 1);
  };

  const phase = sel >= 0 ? a.phases[sel] : null;
  const view = useMemo(() => {
    if (!phase) return { setup: a.scramble, alg: a.moves.join(" "), mask: FULL as object, key: "all" };
    const setup = [a.scramble, ...a.moves.slice(0, phase.start)].join(" ");
    const moves = mode === "better" && phase.alternative ? phase.alternative.moves : phase.moves;
    const m = stepMask(GROUP[phase.key] === "rest" ? "full" : (phase.key as Phase), a.summary.cross_color as Color, phase.pair_colors.length === 1 ? phase.pair_colors[0] : undefined);
    return { setup, alg: moves.join(" "), mask: (m as object) ?? FULL, key: `${sel}-${mode}` };
  }, [a, phase, sel, mode]);

  const rest = a.tips.slice(3);

  return (
    <div className="report">
      {a.errors.length > 0 ? (
        <div className="errors" role="alert">
          {a.errors.map((e, i) => (
            <p key={i}>{e}</p>
          ))}
        </div>
      ) : (
        <p className="verified">
          <span className="tick" aria-hidden="true" />
          已核对步骤：可以用{a.summary.cross_color_name}十字复原这次打乱。
        </p>
      )}

      {a.summary.solved && <Score a={a} onTime={onTime} busy={busy} />}

      {a.top.length > 0 && (
        <section aria-labelledby="practise">
          <h2 id="practise">练习建议</h2>
          <ol className="tips">
            {a.top.map((t, i) => (
              <li key={i}>
                <div className="tip-head">
                  <span className="tip-title">{t.title}</span>
                  <span className="tip-save">约节省 {t.saves_s.toFixed(1)} 秒</span>
                </div>
                <p>{t.detail}</p>
              </li>
            ))}
          </ol>
        </section>
      )}

      <Timeline a={a} onPick={pick} />

      <section aria-labelledby="steps-h" className="phase-block">
        <h2 id="steps-h">分步解析</h2>
        <div className="phase-grid">
          <div>
            <CubePlayer
              setup={view.setup}
              alg={view.alg}
              mask={view.mask}
              playKey={`${view.key}-${playCount}`}
              autoplay={playCount > 0}
              onMoveIndex={setActive}
            />
            <div className="row-actions">
              <button type="button" className="btn" onClick={() => setPlayCount((n) => n + 1)}>
                {phase ? (mode === "better" ? "播放更优解法" : "播放你的步骤") : "播放整次复原"}
              </button>
              {phase && (
                <button type="button" className="btn-quiet" onClick={() => pick(-1)}>
                  整次复原
                </button>
              )}
            </div>
          </div>
          <div>
            <div className="table-wrap">
              <table className="phase-table">
                <thead>
                  <tr>
                    <th scope="col">步骤</th>
                    <th scope="col">步数</th>
                    {a.summary.timed && (
                      <>
                        <th scope="col">用时</th>
                        <th scope="col">TPS</th>
                        <th scope="col">识别</th>
                        <th scope="col">停顿</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {a.phases.map((p, i) => (
                    <PhaseRow
                      key={i}
                      p={p}
                      timed={a.summary.timed}
                      selected={sel === i}
                      playing={sel === i && mode === "better" ? active : null}
                      onSelect={() => pick(i)}
                      onPlayBest={() => playBest(i)}
                    />
                  ))}
                </tbody>
              </table>
            </div>
            <p className="tl-key">
              每一步下面都是从当时魔方状态出发的最佳做法：F2L 给出经过验证的最短做法，OLL 和 PLL 给出公式库里的公式。
              {a.summary.timed &&
                " TPS：每秒步数。识别：这一步第一次转动前的思考时间。停顿：这一步里没有转动的时间（括号内为停顿次数）。"}
            </p>
          </div>
        </div>

        {phase ? (
          <div className="phase-detail">
            <h3>{phase.title}</h3>
            <div className="compare">
              <div>
                <button
                  type="button"
                  className={`compare-head${mode === "yours" ? " is-on" : ""}`}
                  onClick={() => { setMode("yours"); setActive(null); }}
                  aria-pressed={mode === "yours"}
                >
                  你的步骤 <span>{phase.move_count}</span>
                </button>
                <MoveList moves={phase.moves} empty="跳过" active={mode === "yours" ? active : null} />
              </div>
              {phase.alternative && (
                <div>
                  <button
                    type="button"
                    className={`compare-head${mode === "better" ? " is-on" : ""}`}
                    onClick={() => { setMode("better"); setActive(null); }}
                    aria-pressed={mode === "better"}
                  >
                    {phase.alternative.move_count < phase.move_count ? "更优解法" : "已知最佳"}{" "}
                    <span>{phase.alternative.move_count}</span>
                  </button>
                  <MoveList moves={phase.alternative.moves} active={mode === "better" ? active : null} />
                  <p className="alt-note">
                    {phase.alternative.label}
                    {phase.alternative.verified ? "，已在你的魔方上验证。" : "。"}
                    {phase.alternative.move_count >= phase.move_count && " 你的做法已经一样短。"}
                    {phase.alternative.fewest != null && phase.alternative.fewest < phase.alternative.move_count &&
                      ` 理论最少 ${phase.alternative.fewest} 步，但手法更难。`}
                  </p>
                </div>
              )}
            </div>
            {phase.notes.map((n, i) => (
              <p key={i} className="note">
                {n}
              </p>
            ))}
          </div>
        ) : (
          <div className="phase-detail">
            <MoveList moves={a.moves} active={active} />
            <p className="note">点击表格里的某一步，对比你的做法和已知最佳做法。</p>
          </div>
        )}
      </section>

      {rest.length > 0 && (
        <section aria-labelledby="more-h">
          <h2 id="more-h">更多建议</h2>
          <ul className="tips is-more">
            {rest.map((t, i) => (
              <li key={i}>
                <div className="tip-head">
                  <span className="tip-title">{t.title}</span>
                  <span className="tip-save">约 {t.saves_s.toFixed(1)} 秒</span>
                </div>
                <p>{t.detail}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
