import { useCallback, useEffect, useState } from "react";
import { ApiError, api, type VideoJobSummary } from "../api";

type Props = {
  currentJobId: string | null;
  activePersonId: number | null;
  onOpen: (job: VideoJobSummary) => Promise<void> | void;
};

const ACTIVE = new Set(["queued", "preparing", "reading", "tracking"]);

function statusLabel(job: VideoJobSummary): string {
  switch (job.status) {
    case "queued":
      return job.queue_position ? `排队中 · 第 ${job.queue_position} 位` : "排队中";
    case "preparing":
      return "准备视频";
    case "reading":
      return "读取视频";
    case "tracking":
      return "推算步骤";
    case "done":
      return job.solved === false ? "已完成（未复原）" : "已完成";
    case "canceled":
      return "已取消";
    case "error":
      return "失败";
    default:
      return job.status;
  }
}

/** All video analysis jobs on the server (every profile), with queue state and cancel/open actions. */
export function VideoTaskList({ currentJobId, activePersonId, onOpen }: Props) {
  const [jobs, setJobs] = useState<VideoJobSummary[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  const poll = useCallback(async () => {
    try {
      const r = await api.videoJobs();
      setJobs(r.jobs);
      setError(null);
    } catch (e) {
      setError((e as ApiError).errors?.join(" ") ?? String(e));
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      if (alive) await poll();
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 1200);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [poll]);

  const cancel = async (job: VideoJobSummary) => {
    setBusy(job.id);
    setError(null);
    try {
      await api.cancelVideoJob(job.id);
      await poll();
    } catch (e) {
      setError((e as ApiError).errors?.join(" ") ?? String(e));
    } finally {
      setBusy(null);
    }
  };

  const open = async (job: VideoJobSummary) => {
    setOpening(job.id);
    setError(null);
    try {
      await onOpen(job);
      await poll();
    } catch (e) {
      setError((e as ApiError).errors?.join(" ") ?? String(e));
    } finally {
      setOpening(null);
    }
  };

  const activeCount = jobs.filter((j) => ACTIVE.has(j.status)).length;
  const summary = error ? "列表读取失败" : activeCount > 0 ? `${activeCount} 个进行中` : "暂无进行中";

  return (
    <section className={`task-list${expanded ? " is-open" : ""}`} aria-label="解析任务列表">
      <button
        type="button"
        className="task-toggle"
        aria-expanded={expanded}
        aria-controls="video-task-panel"
        onClick={() => setExpanded((v) => !v)}
      >
        <span className={`task-caret${expanded ? " is-open" : ""}`} aria-hidden="true" />
        <span>解析任务</span>
        <span className="task-count">{summary}</span>
      </button>
      {expanded && (
        <div id="video-task-panel" className="task-panel">
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          {jobs.length === 0 ? (
            <p className="note">还没有解析任务。上传或录制视频并点击「分析视频」后会出现在这里。</p>
          ) : (
            <ul className="task-items">
          {jobs.map((job) => {
            const running = ACTIVE.has(job.status);
            return (
              <li
                key={job.id}
                className={`task-item is-${job.status}${job.id === currentJobId ? " is-current" : ""}${
                  job.person_id != null && job.person_id === activePersonId ? " is-mine" : ""
                }`}
              >
                <div className="task-main">
                  <span className="task-name" title={job.name || job.scramble}>
                    {job.name || job.scramble || "视频任务"}
                  </span>
                  <span className="task-person">{job.person_name ?? "未分配人物"}</span>
                </div>
                <div className="task-sub">
                  <span>{statusLabel(job)}</span>
                  {running && <span>{Math.round(job.progress * 100)}%</span>}
                  {job.status === "done" && job.solved === false && <span>步骤未复原</span>}
                </div>
                {running && (
                  <div className="task-bar" aria-hidden="true">
                    <i style={{ width: `${Math.round(job.progress * 100)}%` }} />
                  </div>
                )}
                {job.status === "error" && job.error && <p className="task-error">{job.error}</p>}
                <div className="task-actions">
                  {running && (
                    <button
                      type="button"
                      className="btn-quiet btn-small"
                      onClick={() => void cancel(job)}
                      disabled={busy === job.id || job.canceling}
                    >
                      {busy === job.id ? "取消中…" : "取消"}
                    </button>
                  )}
                  {job.status === "done" && job.upload_id && (
                    <button
                      type="button"
                      className="btn-quiet btn-small"
                      onClick={() => void open(job)}
                      disabled={opening === job.id}
                    >
                      {opening === job.id ? "加载中…" : "查看"}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
