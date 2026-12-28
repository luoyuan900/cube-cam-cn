import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api, type SavedSolve, type Trends } from "../api";
import { PersonPicker } from "../components/PersonPicker";
import { usePeople } from "../profiles";
import { ANALYZE_HANDOFF } from "./VideoPage";

const SERIES = [
  { key: "time", label: "复原用时", color: "#020826" },
  { key: "pause_time", label: "停顿", color: "#a07c3c" },
] as const;

function when(iso: string) {
  const d = new Date(iso);
  return d.toLocaleString("zh-CN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const sec = (x: number | null | undefined, d = 2) => (x == null ? "–" : x.toFixed(d));

/** Average of 5 as cubers count it: the last five timed solves without the best and the worst. */
function ao5(timed: SavedSolve[]): number | null {
  if (timed.length < 5) return null;
  const t = timed
    .slice(-5)
    .map((s) => s.time as number)
    .sort((a, b) => a - b);
  return (t[1] + t[2] + t[3]) / 3;
}

function niceMax(v: number) {
  const step = v <= 10 ? 2 : v <= 30 ? 5 : v <= 60 ? 10 : 20;
  return { max: Math.ceil(v / step) * step, step };
}

function ProgressChart({ solves }: { solves: SavedSolve[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  // draw at the plot's real width, so text keeps its size on a phone
  const [W, setW] = useState(720);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const narrow = W < 480;
  const H = narrow ? 220 : 260;
  const pad = { l: 36, r: narrow ? 44 : 104, t: 12, b: 32 };
  const n = solves.length;
  const { max, step } = niceMax(Math.max(...solves.map((s) => s.time ?? 0)) * 1.05);
  const x = (i: number) => pad.l + (n === 1 ? (W - pad.l - pad.r) / 2 : (i * (W - pad.l - pad.r)) / (n - 1));
  const y = (v: number) => pad.t + (1 - v / max) * (H - pad.t - pad.b);
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, k) => k * step);
  const every = Math.max(1, Math.ceil(n / (narrow ? 5 : 10)));
  const colW = n === 1 ? W - pad.l - pad.r : (W - pad.l - pad.r) / (n - 1);
  const h = hover != null ? solves[hover] : null;

  return (
    <figure className="hist-chart">
      <figcaption>
        <span className="hist-legend">
          {SERIES.map((s) => (
            <span key={s.key}>
              <i style={{ background: s.color }} aria-hidden="true" />
              {s.label}
            </span>
          ))}
        </span>
        <span className="hist-unit">单位：秒，按保存顺序从左到右</span>
      </figcaption>
      <div className="hist-plot" ref={box} onMouseLeave={() => setHover(null)}>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          width={W}
          height={H}
          role="img"
          aria-label={`最近 ${n} 次复原的用时与停顿时间`}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="grid" />
              <text x={pad.l - 8} y={y(t) + 4} className="tick" textAnchor="end">
                {t}
              </text>
            </g>
          ))}
          {solves.map((_, i) =>
            i % every === 0 || i === n - 1 ? (
              <text key={i} x={x(i)} y={H - 10} className="tick" textAnchor="middle">
                {i + 1}
              </text>
            ) : null,
          )}
          {hover != null && <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} className="cross" />}
          {SERIES.map((s) => {
            const pts = solves.map((v, i) => [i, v[s.key]] as const).filter(([, v]) => v != null) as [number, number][];
            const last = pts[pts.length - 1];
            return (
              <g key={s.key}>
                {pts.length > 1 && (
                  <polyline
                    points={pts.map(([i, v]) => `${x(i)},${y(v)}`).join(" ")}
                    fill="none"
                    stroke={s.color}
                    strokeWidth={2}
                    strokeLinejoin="round"
                  />
                )}
                {pts.map(([i, v]) => (
                  <circle
                    key={i}
                    cx={x(i)}
                    cy={y(v)}
                    r={hover === i ? 5 : 4}
                    fill={s.color}
                    stroke="#fffffe"
                    strokeWidth={2}
                  />
                ))}
                {last && (
                  <text x={x(last[0]) + 10} y={y(last[1]) + 4} className="end-label">
                    {narrow ? last[1].toFixed(1) : `${s.label} ${last[1].toFixed(1)}`}
                  </text>
                )}
              </g>
            );
          })}
          {solves.map((_, i) => (
            <rect
              key={i}
              x={x(i) - colW / 2}
              y={pad.t}
              width={colW}
              height={H - pad.t - pad.b}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
            />
          ))}
        </svg>
        {h && hover != null && (
          <div
            className="hist-tip"
            style={{
              left: `${(x(hover) / W) * 100}%`,
              transform: `translateX(${hover > n / 2 ? "-105%" : "5%"})`,
            }}
          >
            <strong>第 {hover + 1} 次</strong>
            <span>{when(h.created_at)}</span>
            <span>
              <i style={{ background: SERIES[0].color }} aria-hidden="true" />
              复原用时 {sec(h.time)} 秒
            </span>
            <span>
              <i style={{ background: SERIES[1].color }} aria-hidden="true" />
              停顿 {sec(h.pause_time)} 秒{h.pauses != null ? `（${h.pauses} 次停顿）` : ""}
            </span>
          </div>
        )}
      </div>
    </figure>
  );
}

function Spark({ values, label }: { values: number[]; label: string }) {
  const W = 96;
  const H = 28;
  const max = Math.max(...values, 0.01);
  const min = Math.min(...values);
  const x = (i: number) => (values.length === 1 ? W / 2 : 4 + (i * (W - 8)) / (values.length - 1));
  const y = (v: number) => 4 + (1 - (v - min) / Math.max(max - min, 0.01)) * (H - 8);
  return (
    <svg
      className="spark"
      width={W}
      height={H}
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`${label}，由早到晚：${values.map((v) => v.toFixed(1)).join("、")} 秒`}
    >
      <polyline
        points={values.map((v, i) => `${x(i)},${y(v)}`).join(" ")}
        fill="none"
        stroke="#716040"
        strokeWidth={2}
        strokeLinejoin="round"
      />
      {values.map((v, i) => (
        <circle key={i} cx={x(i)} cy={y(v)} r={i === values.length - 1 ? 3 : 2} fill="#716040">
          <title>{`第 ${i + 1} 次：${v.toFixed(2)} 秒`}</title>
        </circle>
      ))}
    </svg>
  );
}

function StepTrends({ t }: { t: Trends }) {
  return (
    <section className="trends" aria-labelledby="trends-h">
      <h2 id="trends-h">各阶段表现</h2>
      <p className="note">
        最近 {t.solves} 次复原的典型水平（取中位数，不会被某一次失误带偏）。
      </p>
      {t.notes.length > 0 && (
        <ul className="trend-notes">
          {t.notes.map((n) => (
            <li key={n.key}>
              <strong>{n.title}</strong>
              <span>{n.detail}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="table-wrap">
        <table className="phase-table trend-table">
          <caption className="sr-only">各阶段的典型用时、占比、停顿和步数</caption>
          <thead>
            <tr>
              <th scope="col">阶段</th>
              <th scope="col">用时</th>
              <th scope="col">占整次复原</th>
              <th scope="col">停顿</th>
              <th scope="col">步数</th>
              <th scope="col">每次走势</th>
            </tr>
          </thead>
          <tbody>
            {t.steps.map((r) => {
              const over = r.share - r.typical_share > 0.02;
              return (
                <tr key={r.key}>
                  <th scope="row">
                    {r.title}
                    {r.two_look != null && r.two_look > 0 && (
                      <span className="row-case">
                        {t.solves} 次中有 {r.two_look} 次分两步
                      </span>
                    )}
                  </th>
                  <td>{r.avg_time.toFixed(2)}</td>
                  <td>
                    <span className="share">
                      <span className="share-bar" aria-hidden="true">
                        <i style={{ width: `${Math.min(100, r.share * 100 * 1.6)}%` }} />
                        <b style={{ left: `${Math.min(100, r.typical_share * 100 * 1.6)}%` }} />
                      </span>
                      <span className={over ? "is-over" : undefined}>{Math.round(r.share * 100)}%</span>
                      <span className="share-typ">典型 {Math.round(r.typical_share * 100)}%</span>
                    </span>
                  </td>
                  <td>{r.avg_pause.toFixed(2)}</td>
                  <td>{Math.round(r.avg_moves)}</td>
                  <td>
                    <Spark values={r.times} label={`${r.title}每次用时`} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {t.pairs.length > 0 && (
        <p className="tl-key">
          F2L 各组按完成先后排列：{" "}
          {t.pairs.map((p, i) => (
            <span key={p.title}>
              {i > 0 && ", "}
              {p.title} {p.avg_time.toFixed(2)} 秒（停顿 {p.avg_pause.toFixed(2)} 秒）
            </span>
          ))}
          . 进度条显示该阶段占整次复原的比例，竖线是 CFOP 的典型比例。
        </p>
      )}
    </section>
  );
}

export function HistoryPage() {
  const people = usePeople();
  const [solves, setSolves] = useState<SavedSolve[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [acting, setActing] = useState<"open" | "delete">("open");
  const [trends, setTrends] = useState<Trends | null>(null);

  const load = async (pid: number | null = people.activeId) => {
    if (pid == null) return;
    try {
      const h = await api.history(pid);
      setSolves(h.solves);
      setTrends(h.trends);
      setError(null);
    } catch (e) {
      setError(((e as ApiError).errors ?? [String(e)]).join(" "));
    }
  };
  useEffect(() => {
    if (people.activeId == null) return;
    setSolves(null);
    setTrends(null);
    void load(people.activeId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [people.activeId]);

  const oldestFirst = useMemo(() => (solves ? [...solves].reverse() : []), [solves]);
  const timed = useMemo(() => oldestFirst.filter((s) => s.time != null), [oldestFirst]);
  const best = timed.length ? Math.min(...timed.map((s) => s.time as number)) : null;
  const avg5 = ao5(timed);
  const recent = timed.slice(-5).filter((s) => s.pause_time != null);
  const pauseShare = recent.length
    ? recent.reduce((a, s) => a + (s.pause_time as number), 0) / recent.reduce((a, s) => a + (s.time as number), 0)
    : null;

  const open = async (s: SavedSolve) => {
    setBusy(s.id);
    setActing("open");
    try {
      const full = await api.savedSolve(s.id);
      sessionStorage.setItem(
        ANALYZE_HANDOFF,
        JSON.stringify({
          scramble: full.scramble,
          solution: full.solution ?? "",
          total: full.total_time != null ? String(full.total_time) : "",
          savedId: full.id,
          note: `来自历史记录的复原（${when(full.created_at)} 保存）。`,
        }),
      );
      window.location.hash = "#/solve";
    } catch (e) {
      setError(((e as ApiError).errors ?? [String(e)]).join(" "));
      setBusy(null);
    }
  };

  const remove = async (s: SavedSolve) => {
    if (!window.confirm(`确定要删除 ${when(s.created_at)}${s.time != null ? `、用时 ${sec(s.time)} 秒的` : ""}这次复原吗？删除后无法恢复。`)) return;
    setBusy(s.id);
    setActing("delete");
    try {
      await api.deleteSolve(s.id);
      await load(people.activeId);
    } catch (e) {
      setError(((e as ApiError).errors ?? [String(e)]).join(" "));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="history">
      <h1>复原历史</h1>
      <p className="lede">这里只显示当前人物的记录；每次分析成功的复原都会自动保存。</p>
      <PersonPicker people={people} />
      {error && (
        <div className="errors" role="alert">
          <p>{error}</p>
        </div>
      )}
      {solves && solves.length === 0 && (
        <div className="empty">
          <h2>{people.active?.name ?? "当前人物"} 还没有保存的复原</h2>
          <p>
            分析一次复原（手动输入步骤或视频分析都行），它会连同用时和停顿自动保存在当前人物名下。
          </p>
          <a className="btn btn-hot" href="#/solve">
            去分析一次复原
          </a>
        </div>
      )}
      {solves && solves.length > 0 && (
        <>
          <dl className="stats hist-stats">
            <div>
              <dt>复原次数</dt>
              <dd>{solves.length}</dd>
            </div>
            <div className="is-hot">
              <dt>最佳</dt>
              <dd>{sec(best)}</dd>
            </div>
            <div>
              <dt>5 次平均</dt>
              <dd>{avg5 != null ? avg5.toFixed(2) : "–"}</dd>
            </div>
            <div>
              <dt>最近 5 次停顿占比</dt>
              <dd>{pauseShare != null ? `${Math.round(pauseShare * 100)}%` : "–"}</dd>
            </div>
          </dl>
          {avg5 == null && <p className="note">保存满 5 次带用时的复原后，这里会显示 5 次平均（去掉最好和最差）。</p>}
          {timed.length > 0 && <ProgressChart solves={timed} />}
          {trends && <StepTrends t={trends} />}
          <div className="table-wrap">
            <table className="phase-table hist-table">
              <caption className="sr-only">已保存的复原，最新的在最前面</caption>
              <thead>
                <tr>
                  <th scope="col">保存时间</th>
                  <th scope="col">用时</th>
                  <th scope="col">步数</th>
                  <th scope="col">TPS</th>
                  <th scope="col">停顿</th>
                  <th scope="col">评分</th>
                  <th scope="col">来源</th>
                  <th scope="col">
                    <span className="sr-only">操作</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {solves.map((s) => (
                  <tr key={s.id}>
                    <th scope="row">{when(s.created_at)}</th>
                    <td>{sec(s.time)}</td>
                    <td>{s.moves}</td>
                    <td>{sec(s.tps, 1)}</td>
                    <td>{s.pause_time == null ? "–" : `${s.pause_time.toFixed(2)} (${s.pauses})`}</td>
                    <td>{sec(s.score, 1)}</td>
                    <td>{s.source === "video" ? "视频" : "手动"}</td>
                    <td>
                      <div className="hist-actions">
                        <button
                          type="button"
                          className="btn-quiet"
                          onClick={() => void open(s)}
                          disabled={busy === s.id}
                          aria-busy={busy === s.id && acting === "open"}
                        >
                          打开
                        </button>
                        <button
                          type="button"
                          className="btn-quiet"
                          onClick={() => void remove(s)}
                          disabled={busy === s.id}
                          aria-busy={busy === s.id && acting === "delete"}
                        >
                          删除
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
