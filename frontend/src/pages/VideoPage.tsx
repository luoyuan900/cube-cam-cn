import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api, type LastLayer, type LastLayerOption, type VideoCheck, type VideoResult } from "../api";
import { CubePlayer } from "../components/CubePlayer";
import { VideoRecorder } from "../components/VideoRecorder";
import { fullMask } from "../cube";

type Move = { id: number; move: string; t: number; confidence: number };

const SPEEDS = [0.25, 0.5, 1];
const UNSURE = 0.1; // timed moves below this were not seen themselves
const UNSURE_GUESS = 0.6; // guessed moves below this are worth a look
const SURE = 0.85; // below this the backend adds its own warning
const KEYPAD = ["U", "D", "R", "L", "F", "B", "M", "r", "u", "x", "y", "z"];
const MOVE_RE = /^(?:[URFDLBMESxyz]|[URFDLB]w|[urfdlb])(?:2|'|2'|)$/;
let nextId = 1;

const fmtT = (t: number) => `${t.toFixed(2)} s`;

/**
 * Chrome reports duration = Infinity for a Blob WebM made by MediaRecorder until it has scanned
 * the whole file. Seeking far past the end makes it scan once; the real duration then arrives
 * and the video becomes seekable with a correct progress bar.
 */
function fixDuration(video: HTMLVideoElement, onDuration: (d: number) => void): () => void {
  let cancelled = false;
  const report = () => {
    if (cancelled) return false;
    const d = video.duration;
    if (Number.isFinite(d) && d > 0) {
      onDuration(d);
      return true;
    }
    return false;
  };
  if (report()) return () => { cancelled = true; };
  const onChange = () => {
    if (report()) {
      video.removeEventListener("durationchange", onChange);
      try {
        video.currentTime = 0;
      } catch {
        /* the browser may still refuse the seek */
      }
    }
  };
  video.addEventListener("durationchange", onChange);
  try {
    video.currentTime = 1e101;
  } catch {
    /* ignore an unsupported huge seek */
  }
  return () => {
    cancelled = true;
    video.removeEventListener("durationchange", onChange);
  };
}

const VIDEO_KEY = "cubecam.video.v1";

/** The video, its analysis and your edits, kept while you visit other pages (this tab only). */
const kept: {
  file: File | null;
  fileName: string | null;
  url: string | null;
  jobId: string | null;
  jobStatus: string | null;
  jobProgress: number;
  result: VideoResult | null;
  edits: { moves: Move[]; start: number; end: number } | null;
  uploadId: string | null;
  /** the upload on its way to the server; resolves to its id */
  sending: Promise<string> | null;
  marks: { start: number | null; end: number | null };
  typedMoves: boolean;
  /** the profile this job belongs to */
  personId: number | null;
  /** what the result was read for */
  asked: { scramble: string; solution: string } | null;
} = {
  file: null,
  fileName: null,
  url: null,
  jobId: null,
  jobStatus: null,
  jobProgress: 0,
  result: null,
  edits: null,
  uploadId: null,
  sending: null,
  marks: { start: null, end: null },
  typedMoves: false,
  personId: null,
  asked: null,
};

type StoredVideo = {
  uploadId: string | null;
  jobId: string | null;
  jobStatus: string | null;
  jobProgress: number;
  fileName: string | null;
  marks: { start: number | null; end: number | null };
  asked: { scramble: string; solution: string } | null;
  typedMoves: boolean;
  personId: number | null;
  edits: { moves: Move[]; start: number; end: number } | null;
};

/** Put the unfinished upload/job back after a page reload (sessionStorage survives F5 in this tab). */
(function restoreVideoSession() {
  try {
    const raw = sessionStorage.getItem(VIDEO_KEY);
    if (!raw) return;
    const d = JSON.parse(raw) as Partial<StoredVideo>;
    kept.uploadId = d.uploadId ?? null;
    kept.jobId = d.jobId ?? null;
    kept.jobStatus = d.jobStatus ?? null;
    kept.jobProgress = Number.isFinite(d.jobProgress) ? Number(d.jobProgress) : 0;
    kept.fileName = d.fileName ?? null;
    if (d.marks && typeof d.marks === "object") {
      kept.marks = {
        start: typeof d.marks.start === "number" ? d.marks.start : null,
        end: typeof d.marks.end === "number" ? d.marks.end : null,
      };
    }
    kept.asked = d.asked ?? null;
    kept.typedMoves = !!d.typedMoves;
    kept.personId = d.personId ?? null;
    kept.edits = d.edits ?? null;
  } catch {
    /* ignore broken stored state */
  }
})();

export function persistVideo() {
  try {
    const data: StoredVideo = {
      uploadId: kept.uploadId,
      jobId: kept.jobId,
      jobStatus: kept.jobStatus,
      jobProgress: kept.jobProgress,
      fileName: kept.fileName,
      marks: kept.marks,
      asked: kept.asked,
      typedMoves: kept.typedMoves,
      personId: kept.personId,
      edits: kept.edits,
    };
    if (!data.uploadId && !data.jobId) sessionStorage.removeItem(VIDEO_KEY);
    else sessionStorage.setItem(VIDEO_KEY, JSON.stringify(data));
  } catch {
    /* storage may be full or disabled */
  }
}

function clearStoredVideo() {
  try {
    sessionStorage.removeItem(VIDEO_KEY);
  } catch {
    /* ignore */
  }
}

type Prepared = { id: string; status: "uploading" | "preparing" | "ready" | "error"; progress: number; duration: number | null };
type Job = { id: string; status: string; progress: number };

/** Typed moves without // comments. */
export const stripComments = (text: string) =>
  text
    .split("\n")
    .map((l) => l.split("//")[0])
    .join(" ")
    .trim();

/** Hand a saved solve to the Solve page (it reads this once on load). */
export const ANALYZE_HANDOFF = "cubecam.analyze";

/** Moves timed in the video, written from the start of the solve: `R@0.52 U@0.70 …`, and the solve time. */
export function timedFromStart(moves: { move: string; t: number }[], start: number, end: number) {
  const sorted = [...moves].sort((a, b) => a.t - b.t);
  const s0 = Math.min(start, ...sorted.filter((m) => !/^[xyz]/.test(m.move)).map((m) => m.t));
  const solution = sorted
    .map((m) => (/^[xyz]/.test(m.move) && m.t < s0 ? m.move : `${m.move}@${Math.max(0, m.t - s0).toFixed(2)}`))
    .join(" ");
  return { solution, total: Math.max(0.01, end - s0).toFixed(2) };
}

/** A file's own address ends with the page; the server's addresses don't need giving back. */
const release = (url: string | null) => {
  if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
};

/**
 * The solve video: shown from the person's own file at once, while the server gets it and makes
 * the copy it reads; then the analysis job and its result.
 * The page around it supplies the scramble and the typed moves.
 */
export function useVideo() {
  const [file, setFile] = useState<File | null>(kept.file);
  const [fileName, setFileName] = useState<string | null>(kept.fileName);
  const [url, setUrl] = useState<string | null>(kept.url);
  const [errors, setErrors] = useState<string[]>([]);
  const [job, setJob] = useState<Job | null>(
    kept.jobId ? { id: kept.jobId, status: kept.jobStatus ?? "queued", progress: kept.jobProgress } : null,
  );
  const [typedMoves, setTypedMoves] = useState(kept.typedMoves);
  const [jobPersonId, setJobPersonId] = useState<number | null>(kept.personId);
  const [result, setResult] = useState<VideoResult | null>(kept.result);
  const [prepared, setPrepared] = useState<Prepared | null>(
    kept.uploadId
      ? { id: kept.uploadId, status: "preparing", progress: 0, duration: null }
      : kept.sending
        ? { id: "", status: "uploading", progress: 0, duration: null }
        : null,
  );
  const [marks, setMarks] = useState(kept.marks);

  useEffect(() => {
    Object.assign(kept, { file, url, result, marks });
    kept.fileName = file?.name ?? kept.fileName;
    kept.typedMoves = typedMoves;
    kept.jobStatus = job?.status ?? null;
    kept.jobProgress = job?.progress ?? 0;
    kept.personId = jobPersonId;
    persistVideo();
  }, [file, url, result, marks, job, typedMoves, jobPersonId]);

  // a chosen video plays at once from the person's own file, and goes to the server meanwhile
  const pick = (f: File | undefined) => {
    if (!f) return;
    release(kept.url);
    kept.edits = null;
    kept.uploadId = null;
    kept.jobId = null;
    kept.jobStatus = null;
    kept.jobProgress = 0;
    kept.asked = null;
    kept.typedMoves = false;
    kept.personId = null;
    kept.fileName = f.name;
    const sending = api.prepareVideo(f).then(({ id }) => {
      if (kept.sending === sending) {
        kept.uploadId = id;
        persistVideo();
      }
      return id;
    });
    kept.sending = sending;
    setFile(f);
    setFileName(f.name);
    setUrl(URL.createObjectURL(f));
    setResult(null);
    setJob(null);
    setTypedMoves(false);
    setJobPersonId(null);
    setErrors([]);
    setMarks({ start: null, end: null });
    setPrepared({ id: "", status: "uploading", progress: 0, duration: null });
  };

  const uploading = prepared?.status === "uploading" ? kept.sending : null;
  useEffect(() => {
    if (!uploading) return;
    const mine = () => kept.sending === uploading;
    uploading.then(
      (id) => mine() && setPrepared({ id, status: "preparing", progress: 0, duration: null }),
      (e) => {
        if (!mine()) return;
        kept.sending = null;
        setPrepared(null);
        setErrors((e as ApiError).errors ?? [String(e)]);
      },
    );
  }, [uploading]);

  // follow the copy that is read
  useEffect(() => {
    if (!prepared || prepared.status !== "preparing") return;
    const t = window.setTimeout(async () => {
      try {
        const p = await api.preparedVideo(prepared.id);
        if (kept.uploadId !== prepared.id) return;
        if (p.status === "error") {
          setErrors([p.error ?? "视频准备失败。"]);
          setPrepared(null);
          return;
        }
        setPrepared({ id: p.id, status: p.status, progress: p.progress, duration: p.duration });
        if (p.status === "ready") setUrl((u) => u ?? api.preparedVideoUrl(p.id));
      } catch (e) {
        if (kept.uploadId !== prepared.id) return;
        const err = e as ApiError;
        if (err.status === 404) {
          // the server forgot this upload (restart): the video cannot be recovered
          release(kept.url);
          Object.assign(kept, { uploadId: null, jobId: null, jobStatus: null, jobProgress: 0, marks: { start: null, end: null }, asked: null, edits: null });
          clearStoredVideo();
          setPrepared(null);
          setUrl(null);
          setJob(null);
          setErrors(["上次上传的视频已失效（服务器可能重启过），请重新上传。"]);
        } else {
          setErrors(err.errors ?? [String(e)]);
          setPrepared(null);
        }
      }
    }, 600);
    return () => window.clearTimeout(t);
  }, [prepared]);

  // A reload during an upload/preview/analysis must not lose the server-side upload and job.
  // Fetch the job once on mount; a still-running job is then followed by the polling effect below.
  useEffect(() => {
    const jid = kept.jobId;
    if (!jid) return;
    let cancelled = false;
    (async () => {
      try {
        const j = await api.videoJob(jid);
        if (cancelled) return;
        setJob({ id: j.id, status: j.status, progress: j.progress });
        if (j.person_id != null) {
          kept.personId = j.person_id;
          setJobPersonId(j.person_id);
        }
        if (j.status === "canceled") setErrors(["分析任务已取消。"]);
        if (j.status === "error") setErrors([j.error ?? "分析失败。"]);
        if (j.status === "done" && j.result) {
          setResult(j.result);
          if (kept.uploadId) setUrl((u) => u ?? api.preparedVideoUrl(kept.uploadId!));
        }
      } catch (e) {
        if (cancelled) return;
        const err = e as ApiError;
        if (err.status === 404) {
          release(kept.url);
          Object.assign(kept, { jobId: null, jobStatus: null, jobProgress: 0, uploadId: null, asked: null, edits: null, marks: { start: null, end: null } });
          clearStoredVideo();
          setJob(null);
          setPrepared(null);
          setUrl(null);
          setResult(null);
          setErrors(["上一次的分析任务已失效（服务器可能重启过），请重新上传视频。"]);
        } else {
          setErrors(err.errors ?? [String(e)]);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** This browser can't play the person's own file: show a small copy from the server instead. */
  const cantPlay = async () => {
    const { sending } = kept;
    if (!sending || !kept.url?.startsWith("blob:")) return;
    release(kept.url);
    setUrl(null);
    try {
      const quick = await api.quickVideo(await sending);
      if (kept.sending === sending) setUrl((u) => u ?? quick);
    } catch {
      // the copy that is read is shown when it is ready
    }
  };

  /** Start reading the video; when something is missing the reason goes in errors. */
  const analyze = async (scramble: string, solution: string, personId: number | null = null, name = "") => {
    setErrors([]);
    const { sending } = kept;
    if (!prepared || (!sending && !prepared.id && !kept.uploadId)) return setErrors(["请先选择一个复原视频。"]);
    if (!scramble.trim()) return setErrors(["请输入这次复原用的打乱公式，Cube Cam 需要知道起始状态。"]);
    if (marks.start !== null && marks.end !== null && marks.end <= marks.start)
      return setErrors(["复原结束时间必须晚于开始时间，请重新标记起点和终点。"]);
    const moves = stripComments(solution);
    kept.typedMoves = !!moves;
    kept.jobId = null;
    kept.asked = null;
    kept.jobStatus = "sending";
    kept.jobProgress = 0;
    kept.personId = personId;
    persistVideo();
    setTypedMoves(!!moves);
    setJobPersonId(personId);
    setJob({ id: "", status: "sending", progress: 0 });
    try {
      const uploadId = sending ? await sending : prepared.id || kept.uploadId;
      if (sending && kept.sending !== sending) return;
      if (!sending && kept.uploadId !== uploadId) return;
      if (!uploadId) {
        setJob(null);
        return setErrors(["请先选择一个复原视频。"]);
      }
      const { id } = await api.analyzePrepared(uploadId, scramble, moves, marks.start, marks.end, personId, name);
      if (sending && kept.sending !== sending) return;
      if (!sending && kept.uploadId !== uploadId) return;
      kept.jobId = id;
      kept.edits = null;
      kept.asked = { scramble, solution: moves };
      kept.jobStatus = "queued";
      kept.jobProgress = 0;
      persistVideo();
      setResult(null);
      setJob({ id, status: "queued", progress: 0 });
    } catch (e) {
      if (sending && kept.sending !== sending) return;
      kept.jobStatus = null;
      setJob(null);
      persistVideo();
      setErrors((e as ApiError).errors ?? [String(e)]);
    }
  };

  // poll the job
  useEffect(() => {
    if (!job?.id || job.status === "done" || job.status === "error" || job.status === "canceled") return;
    const t = window.setTimeout(async () => {
      try {
        const j = await api.videoJob(job.id);
        setJob({ id: j.id, status: j.status, progress: j.progress });
        if (j.person_id != null) {
          kept.personId = j.person_id;
          setJobPersonId(j.person_id);
        }
        if (j.status === "canceled") setErrors(["分析任务已取消。"]);
        if (j.status === "error") setErrors([j.error ?? "分析失败。"]);
        if (j.status === "done" && j.result) {
          // the editor shows the copy that was read: lighter to step through than the original
          if (kept.uploadId) {
            release(kept.url);
            setUrl(api.preparedVideoUrl(kept.uploadId));
          }
          setResult(j.result);
        }
      } catch (e) {
        setErrors((e as ApiError).errors ?? [String(e)]);
        setJob(null);
      }
    }, 700);
    return () => window.clearTimeout(t);
  }, [job]);

  /** Whether the result on screen was read for this scramble and these moves. */
  const answers = (scramble: string, solution: string) =>
    !!result && kept.asked?.scramble === scramble && kept.asked.solution === stripComments(solution);

  /** The moves as they stand in the video editor, with the video's times. */
  const timedSolve = () => {
    if (!result) return null;
    const e = kept.edits ?? { moves: result.moves, start: result.start ?? 0, end: result.end ?? result.duration };
    return { scramble: result.scramble, ...timedFromStart(e.moves, e.start, e.end) };
  };

  /** Load a finished task from the task list back into the editor. */
  const loadJob = async (jobId: string) => {
    const j = await api.videoJob(jobId);
    if (j.status !== "done" || !j.result) throw new ApiError(409, [j.error ?? "这个任务还没有完成。"]);
    release(kept.url);
    kept.uploadId = j.upload_id ?? null;
    kept.jobId = j.id;
    kept.edits = null;
    kept.asked = { scramble: j.result.scramble, solution: j.solution ?? "" };
    kept.marks = { start: j.result.start ?? null, end: j.result.end ?? null };
    kept.personId = j.person_id ?? null;
    kept.jobStatus = "done";
    kept.jobProgress = 1;
    kept.fileName = j.name ?? null;
    kept.typedMoves = !!j.solution;
    persistVideo();
    setFile(null);
    setFileName(j.name ?? null);
    setTypedMoves(!!j.solution);
    setJobPersonId(j.person_id ?? null);
    setResult(j.result);
    setJob({ id: j.id, status: "done", progress: 1 });
    setPrepared(
      j.upload_id
        ? { id: j.upload_id, status: "ready", progress: 1, duration: j.result.duration }
        : null,
    );
    setUrl(j.upload_id ? api.preparedVideoUrl(j.upload_id) : null);
    setErrors([]);
    setMarks({ start: j.result.start ?? null, end: j.result.end ?? null });
  };

  /** Forget the video and start again.  Server jobs keep running and stay in the task list. */
  const clear = () => {
    release(kept.url);
    Object.assign(kept, {
      file: null,
      fileName: null,
      url: null,
      jobId: null,
      jobStatus: null,
      jobProgress: 0,
      result: null,
      edits: null,
      uploadId: null,
      sending: null,
      marks: { start: null, end: null },
      typedMoves: false,
      personId: null,
      asked: null,
    });
    clearStoredVideo();
    setFile(null);
    setFileName(null);
    setUrl(null);
    setResult(null);
    setJob(null);
    setTypedMoves(false);
    setJobPersonId(null);
    setPrepared(null);
    setErrors([]);
    setMarks({ start: null, end: null });
  };

  const working = !!job && job.status !== "done" && job.status !== "error" && job.status !== "canceled";
  const progressText = !job
    ? ""
    : job.status === "tracking"
      ? typedMoves
        ? "正在给步骤计时…"
        : "正在推算步骤…"
      : job.status === "sending"
        ? "正在上传视频…"
        : job.status === "preparing"
          ? `正在准备视频… ${Math.round(job.progress * 100)}%`
          : job.status === "queued"
            ? "排队中…"
            : job.status === "canceled"
              ? "已取消"
              : `正在读取视频… ${Math.round(job.progress * 100)}%`;

  return {
    file,
    fileName,
    url,
    prepared,
    ready: !!url && !!prepared,
    marks,
    setMarks,
    errors,
    job,
    working,
    progressText,
    result,
    jobId: kept.jobId,
    personId: jobPersonId,
    pick,
    cantPlay,
    analyze,
    answers,
    timedSolve,
    loadJob,
    clear,
  };
}

/** The upload area: a drop zone, then the video with the solve marks. */
export function VideoDrop({ v }: { v: ReturnType<typeof useVideo> }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [recording, setRecording] = useState(false);
  const busy = v.working;

  if (v.result && v.url) {
    return (
      <div className="drop is-done">
        <p className="drop-done">
          <strong>{v.file?.name ?? v.fileName ?? "你的视频"}</strong> 已读取。请在下方核对步骤。
        </p>
        <div className="drop-actions">
          <button type="button" className="btn-quiet" onClick={v.clear}>
            换一个视频
          </button>
          <button
            type="button"
            className="btn-quiet"
            onClick={() => {
              v.clear();
              setRecording(true);
            }}
          >
            录制下一局
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`drop${over ? " is-over" : ""}${v.ready ? " has-video" : ""}`}
      onDragOver={(e) => {
        if (busy) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (!busy) v.pick(e.dataTransfer.files?.[0]);
      }}
    >
      <input
        ref={input}
        id="vid-file"
        type="file"
        accept="video/*,.mov"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          v.pick(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {v.ready && v.url ? (
        <>
          <div className="drop-head">
            <p className="drop-title">{v.file?.name ?? v.fileName ?? "你的视频"}</p>
            <button type="button" className="btn-quiet" onClick={v.clear}>
              {v.working ? "开始下一局" : "移除视频"}
            </button>
          </div>
          <SolveMarker key={v.url} url={v.url} marks={v.marks} onMarks={v.setMarks} onCantPlay={v.cantPlay} disabled={v.working} />
        </>
      ) : v.prepared ? (
        <div className="vid-progress" role="status">
          <p className="drop-title">{v.file?.name ?? v.fileName ?? "你的视频"}</p>
          <div className="vid-bar">
            <i style={{ width: `${Math.round(v.prepared.progress * 100)}%` }} />
          </div>
          <p>
            {v.prepared.status === "uploading"
              ? "正在上传视频…"
              : `正在生成浏览器可播放的副本… ${Math.round(v.prepared.progress * 100)}%`}
          </p>
        </div>
      ) : (
        <div className="drop-empty">
          <span className="drop-icon" aria-hidden="true" />
          <div>
            <p className="drop-title">上传你的复原视频</p>
            <p className="drop-hint">拖到这里，或者选择文件。手机拍的任意一段单次复原视频都可以。</p>
          </div>
          <div className="drop-actions">
            <button type="button" className="btn-quiet" onClick={() => input.current?.click()}>
              选择视频
            </button>
            <button type="button" className="btn-quiet" onClick={() => setRecording(true)} disabled={busy}>
              用摄像头录制
            </button>
          </div>
        </div>
      )}
      {recording && (
        <VideoRecorder
          onClose={() => setRecording(false)}
          onUse={(file) => {
            setRecording(false);
            v.pick(file);
          }}
        />
      )}
      {!v.ready && (
        <details className="howto">
          <summary>怎么拍出 Cube Cam 能读的视频</summary>
          <ul>
            <li>镜头固定，正对着你，稍微高于魔方。主要读取的是朝向你的那一面。</li>
            <li>按打乱公式的写法，打乱时保持白色朝上、绿色朝前。</li>
            <li>光线均匀，贴纸不要反光，让魔方在画面里尽量大。</li>
            <li>开始前和复原后各停一下，短暂停顿有助于读色。</li>
            <li>请发送原始文件（例如 WhatsApp 里以「文件」方式发送），避免被压缩。</li>
          </ul>
          <p className="note">
            视频会上传到这台电脑上的 Cube Cam 服务端。读取用的副本做好后，原始文件就会被删除；副本会在服务器重启或上传满 20 个更新的视频后被清理。
          </p>
        </details>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------

/** Play the video and mark the solve: where the first turn starts and where the cube is solved. */
function SolveMarker({
  url,
  marks,
  onMarks,
  onCantPlay,
  disabled,
}: {
  url: string;
  marks: { start: number | null; end: number | null };
  onMarks: (m: { start: number | null; end: number | null }) => void;
  onCantPlay: () => Promise<void>;
  disabled: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const scrubbing = useRef(false);
  const stopFix = useRef<(() => void) | null>(null);
  const [now, setNow] = useState(0);
  const [duration, setDuration] = useState(0);
  const [failed, setFailed] = useState(false);
  const frame = 1 / 30;
  useEffect(() => () => stopFix.current?.(), []);
  const seek = (t: number) => {
    const v = video.current;
    if (!v) return;
    const next = Math.max(0, Math.min(duration > 0 ? duration : t, t));
    v.pause();
    try {
      v.currentTime = next;
    } catch {
      /* the media may not be seekable yet */
    }
    setNow(next);
  };
  const pct = (t: number) =>
    duration > 0 && Number.isFinite(duration) ? `${Math.max(0, Math.min(100, (100 * t) / duration))}%` : "0%";
  const seekFromX = (clientX: number) => {
    const el = bar.current;
    if (!el || duration <= 0) return;
    const r = el.getBoundingClientRect();
    if (r.width <= 0) return;
    seek(((clientX - r.left) / r.width) * duration);
  };
  const setTime = (t: number) => {
    if (Number.isFinite(t) && t >= 0 && t < 1e6) setNow(duration > 0 ? Math.min(t, duration) : t);
  };
  return (
    <div className="mark">
      <video
        ref={video}
        className="vid-preview"
        src={url}
        controls
        muted
        playsInline
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          stopFix.current?.();
          if (!Number.isFinite(v.duration) || v.duration <= 0) {
            setDuration(0);
            stopFix.current = fixDuration(v, setDuration);
          } else {
            setDuration(v.duration);
          }
          // sound but no picture: the browser doesn't know this kind of video
          if (!v.videoWidth) void onCantPlay();
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onSeeked={(e) => setTime(e.currentTarget.currentTime)}
        onError={() => (url.startsWith("blob:") ? void onCantPlay() : setFailed(true))}
      />
      {failed && <p className="errors">浏览器播放不了这个视频，请换一个浏览器，或者重新上传。</p>}
      <div className="vid-controls">
        <button type="button" className="btn-quiet" onClick={() => seek(now - frame)} aria-label="上一帧">
          ‹ 上一帧
        </button>
        <button type="button" className="btn-quiet" onClick={() => seek(now + frame)} aria-label="下一帧">
          下一帧 ›
        </button>
        <span className="vid-time">
          {fmtT(now)}
          {duration > 0 ? ` / ${fmtT(duration)}` : ""}
        </span>
      </div>
      <div
        ref={bar}
        className="mark-bar"
        role="slider"
        tabIndex={0}
        aria-label="视频进度"
        aria-valuemin={0}
        aria-valuemax={duration > 0 ? Number(duration.toFixed(2)) : 0}
        aria-valuenow={Number(now.toFixed(2))}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          scrubbing.current = true;
          seekFromX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (scrubbing.current) seekFromX(e.clientX);
        }}
        onPointerUp={(e) => {
          scrubbing.current = false;
          try {
            e.currentTarget.releasePointerCapture(e.pointerId);
          } catch {
            /* ignore */
          }
        }}
        onPointerCancel={() => {
          scrubbing.current = false;
        }}
        onLostPointerCapture={() => {
          scrubbing.current = false;
        }}
        onKeyDown={(e) => {
          const step = frame * (e.shiftKey ? 10 : 1);
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            seek(now + (e.key === "ArrowRight" ? step : -step));
          } else if (e.key === "Home") {
            e.preventDefault();
            seek(0);
          } else if (e.key === "End") {
            e.preventDefault();
            seek(duration);
          }
        }}
      >
        <span className="mark-fill" style={{ width: pct(now) }} />
        {marks.start !== null && (
          <span
            className="mark-span"
            style={{ left: pct(marks.start), width: pct(Math.max(0, (marks.end ?? duration) - marks.start)) }}
          />
        )}
        <span className="vid-head-line" style={{ left: pct(now) }} />
      </div>
      <div className="vid-marks">
        <button type="button" className="btn" onClick={() => onMarks({ ...marks, start: Number(now.toFixed(3)) })} disabled={disabled}>
          复原开始于此
        </button>
        <button type="button" className="btn" onClick={() => onMarks({ ...marks, end: Number(now.toFixed(3)) })} disabled={disabled}>
          复原结束于此
        </button>
        {(marks.start !== null || marks.end !== null) && (
          <button type="button" className="btn-quiet" onClick={() => onMarks({ start: null, end: null })} disabled={disabled}>
            清除标记
          </button>
        )}
      </div>
      <p className="vid-note">
        {marks.start === null && marks.end === null ? (
          <>
            可选，但很有帮助：暂停在第一次转动开始的那一帧，点击<strong>复原开始于此</strong>；再暂停在魔方复原的那一帧，点击<strong>复原结束于此</strong>。这样 Cube Cam 只会读取复原部分，忽略观察时间。
          </>
        ) : (
          <>
            复原从{" "}
            {marks.start !== null ? (
              <button type="button" className="link" onClick={() => seek(marks.start!)}>
                {fmtT(marks.start)}
              </button>
            ) : (
              "视频开头"
            )}{" "}
            到{" "}
            {marks.end !== null ? (
              <button type="button" className="link" onClick={() => seek(marks.end!)}>
                {fmtT(marks.end)}
              </button>
            ) : (
              "视频结尾"
            )}
            {marks.start !== null && marks.end !== null && marks.end > marks.start
              ? `（${(marks.end - marks.start).toFixed(2)} 秒）。`
              : marks.start !== null && marks.end !== null
                ? "结束时间早于开始时间，请重新标记。"
                : "."}
          </>
        )}
      </p>
    </div>
  );
}

export function VideoEditor({
  url,
  result,
  jobId,
  onNew,
  onAnalyze,
}: {
  url: string;
  result: VideoResult;
  jobId: string | null;
  onNew: () => void;
  /** the checked moves, timed from the start of the solve */
  onAnalyze: (scramble: string, solution: string, total: string) => void;
}) {
  const timed = result.mode === "timed";
  const [disagree, setDisagree] = useState(result.disagreements ?? []);
  const [lastLayer, setLastLayer] = useState(result.last_layer ?? null);
  const [retiming, setRetiming] = useState(false);
  const [retimeError, setRetimeError] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const scrubbing = useRef(false);
  const stopFix = useRef<(() => void) | null>(null);
  const [now, setNow] = useState(0);
  const [mediaDuration, setMediaDuration] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(0.5);
  const [moves, setMoves] = useState<Move[]>(() => kept.edits?.moves ?? result.moves.map((m) => ({ ...m, id: nextId++ })));
  const [sel, setSel] = useState<number | null>(null);
  const [entry, setEntry] = useState("");
  const [entryError, setEntryError] = useState<string | null>(null);
  const [start, setStart] = useState<number>(kept.edits?.start ?? result.start ?? 0);
  const [end, setEnd] = useState<number>(kept.edits?.end ?? result.end ?? result.duration);
  useEffect(() => {
    kept.edits = { moves, start, end };
    persistVideo();
  }, [moves, start, end]);
  const [check, setCheck] = useState<VideoCheck | null>(null);
  const [text, setText] = useState<string | null>(null);
  const duration = mediaDuration && mediaDuration > 0 ? mediaDuration : result.duration;
  const frame = 1 / (result.fps || 30);
  useEffect(() => () => stopFix.current?.(), []);

  // follow the video smoothly while it plays
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    v.playbackRate = speed;
    let raf = 0;
    const tick = () => {
      setNow(v.currentTime);
      if (!v.paused) raf = requestAnimationFrame(tick);
    };
    const onPlay = () => {
      setPlaying(true);
      raf = requestAnimationFrame(tick);
    };
    const onPause = () => {
      setPlaying(false);
      setNow(v.currentTime);
    };
    const onSeek = () => setNow(v.currentTime);
    v.addEventListener("play", onPlay);
    v.addEventListener("pause", onPause);
    v.addEventListener("seeked", onSeek);
    v.addEventListener("timeupdate", onSeek);
    return () => {
      cancelAnimationFrame(raf);
      v.removeEventListener("play", onPlay);
      v.removeEventListener("pause", onPause);
      v.removeEventListener("seeked", onSeek);
      v.removeEventListener("timeupdate", onSeek);
    };
  }, [speed]);

  const seek = useCallback((t: number) => {
    const v = video.current;
    if (!v) return;
    const next = Math.max(0, Math.min(duration, t));
    try {
      v.currentTime = next;
    } catch {
      /* the media may not be seekable yet */
    }
    setNow(next);
  }, [duration]);
  const seekFromPointer = useCallback((clientX: number) => {
    const el = timeline.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    video.current?.pause();
    seek(ratio * duration);
  }, [duration, seek]);
  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused) void v.play();
    else v.pause();
  };

  // keyboard: space play/pause, arrows step a frame (when not typing)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, button, [contenteditable]")) return;
      if (e.key === " ") {
        e.preventDefault();
        toggle();
      } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        video.current?.pause();
        seek((video.current?.currentTime ?? 0) + (e.key === "ArrowRight" ? frame : -frame) * (e.shiftKey ? 10 : 1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const sorted = useMemo(() => [...moves].sort((a, b) => a.t - b.t), [moves]);
  const done = sorted.filter((m) => m.t <= now).length;
  const current = done > 0 ? sorted[done - 1].id : null;
  const setup = useMemo(
    () => [result.scramble, ...sorted.slice(0, done).map((m) => m.move)].join(" "),
    [result.scramble, sorted, done],
  );
  const mask = useMemo(() => fullMask(), []);

  // re-check against the video whenever the moves change
  useEffect(() => {
    const t = window.setTimeout(async () => {
      try {
        setCheck(await api.checkVideo(result.scramble, sorted.map(({ move, t }) => ({ move, t })), result.views));
      } catch {
        setCheck(null);
      }
    }, 300);
    return () => window.clearTimeout(t);
  }, [sorted, result.scramble, result.views]);

  const parseEntry = (): string | null => {
    const m = entry.trim();
    if (!MOVE_RE.test(m)) {
      setEntryError("请输入单个转动，例如 R、U'、F2、r、M 或 y。");
      return null;
    }
    setEntryError(null);
    return m;
  };
  const insert = () => {
    const m = parseEntry();
    if (!m) return;
    let t = Math.round(now * 1000) / 1000;
    while (moves.some((x) => x.t === t)) t += 0.001;
    const id = nextId++;
    setMoves([...moves, { id, move: m, t, confidence: 1 }]);
    setSel(id);
  };
  const replace = () => {
    const m = parseEntry();
    if (!m || sel === null) return;
    setMoves(moves.map((x) => (x.id === sel ? { ...x, move: m, confidence: 1 } : x)));
  };
  const remove = () => {
    if (sel === null) return;
    const i = sorted.findIndex((x) => x.id === sel);
    setMoves(moves.filter((x) => x.id !== sel));
    setSel(sorted[i + 1]?.id ?? sorted[i - 1]?.id ?? null);
  };

  const applyText = () => {
    if (text === null) return;
    const out: Move[] = [];
    const bad: string[] = [];
    for (const tok of text.split(/\s+/).filter(Boolean)) {
      const [m, t] = tok.split("@");
      if (!MOVE_RE.test(m) || (t !== undefined && Number.isNaN(Number(t)))) bad.push(tok);
      else out.push({ id: nextId++, move: m, t: t === undefined ? (out.at(-1)?.t ?? 0) + 0.001 : Number(t), confidence: 1 });
    }
    if (bad.length) {
      setEntryError(`Can't read: ${bad.slice(0, 3).join(" ")}`);
      return;
    }
    setEntryError(null);
    setMoves(out);
    setText(null);
  };

  const analyze = () => {
    const { solution, total } = timedFromStart(sorted, start, end);
    onAnalyze(result.scramble, solution, total);
  };

  const retime = async () => {
    if (!jobId) return;
    setRetiming(true);
    setRetimeError(null);
    try {
      const r = await api.retimeVideo(jobId, sorted.map((m) => m.move).join(" "));
      setMoves(r.moves.map((m) => ({ ...m, id: nextId++ })));
      setDisagree(r.disagreements ?? []);
      setLastLayer(r.last_layer ?? null);
      if (r.start !== null) setStart(r.start);
      if (r.end !== null) setEnd(r.end);
    } catch (e) {
      setRetimeError((e as ApiError).errors?.join(" ") ?? String(e));
    } finally {
      setRetiming(false);
    }
  };

  const unsure = timed ? UNSURE : UNSURE_GUESS;
  const lowConf = sorted.filter((m) => m.confidence < unsure).length;
  const verified = check?.solved;
  const firstBad = check?.first_mismatch ?? null;
  const pct = (t: number) => `${Math.max(0, Math.min(100, (100 * t) / duration))}%`;
  const maxMotion = Math.max(1, ...result.motion);

  return (
    <div className="vid-editor">
      <header className="vid-head">
        <div>
          <h2>核对步骤</h2>
          <p className="lede">
            播放或逐帧查看视频。3D 魔方会同步显示到目前为止的步骤；哪一步和你实际做的不一样，就直接修改。
          </p>
        </div>
        <button type="button" className="btn-quiet" onClick={onNew}>
          换一个视频
        </button>
      </header>

      <div className="vid-stage">
        <div className="vid-left">
          <video
            ref={video}
            src={url}
            className={`vid-video${result.mirror ? " is-mirrored" : ""}`}
            playsInline
            muted
            onClick={toggle}
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              stopFix.current?.();
              if (!Number.isFinite(v.duration) || v.duration <= 0) {
                stopFix.current = fixDuration(v, setMediaDuration);
              } else {
                setMediaDuration(v.duration);
              }
            }}
          />
          <div className="vid-controls">
            <button type="button" className="btn" onClick={toggle} aria-label={playing ? "暂停" : "播放"}>
              {playing ? "暂停" : "播放"}
            </button>
            <button type="button" className="btn-quiet" onClick={() => { video.current?.pause(); seek(now - frame); }} aria-label="上一帧">
              ‹ 上一帧
            </button>
            <button type="button" className="btn-quiet" onClick={() => { video.current?.pause(); seek(now + frame); }} aria-label="下一帧">
              下一帧 ›
            </button>
            <div className="vid-speed" role="radiogroup" aria-label="播放速度">
              {SPEEDS.map((s) => (
                <button key={s} type="button" role="radio" aria-checked={speed === s} className={speed === s ? "is-on" : ""} onClick={() => setSpeed(s)}>
                  {s}×
                </button>
              ))}
            </div>
            <span className="vid-time">
              {fmtT(now)}
              {duration > 0 ? ` / ${fmtT(duration)}` : ""}
            </span>
          </div>

          <div
            ref={timeline}
            className="vid-timeline"
            role="slider"
            tabIndex={0}
            aria-label="视频位置"
            aria-valuemin={0}
            aria-valuemax={Number(Number(duration).toFixed(2))}
            aria-valuenow={Number(now.toFixed(2))}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              scrubbing.current = true;
              seekFromPointer(e.clientX);
            }}
            onPointerMove={(e) => {
              if (scrubbing.current) seekFromPointer(e.clientX);
            }}
            onPointerUp={(e) => {
              scrubbing.current = false;
              try {
                e.currentTarget.releasePointerCapture(e.pointerId);
              } catch {
                /* ignore */
              }
            }}
            onPointerCancel={() => {
              scrubbing.current = false;
            }}
            onLostPointerCapture={() => {
              scrubbing.current = false;
            }}
            onKeyDown={(e) => {
              const step = frame * (e.shiftKey ? 10 : 1);
              if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                e.preventDefault();
                video.current?.pause();
                seek(now + (e.key === "ArrowRight" ? step : -step));
              } else if (e.key === "Home") {
                e.preventDefault();
                video.current?.pause();
                seek(0);
              } else if (e.key === "End") {
                e.preventDefault();
                video.current?.pause();
                seek(duration);
              }
            }}
          >
            <svg viewBox={`0 0 ${result.motion.length} 30`} preserveAspectRatio="none" aria-hidden="true">
              <polyline
                points={result.motion.map((m, i) => `${i},${30 - (28 * m) / maxMotion}`).join(" ")}
                className="vid-motion"
              />
            </svg>
            <span className="vid-span" style={{ left: pct(start), width: pct(Math.max(0, end - start)) }} />
            {(timed ? disagree : check?.mismatches ?? []).map((b, i) => (
              <span key={i} className="vid-bad" style={{ left: pct(b.t0), width: `max(3px, ${pct(b.t1 - b.t0)})` }} />
            ))}
            {sorted.map((m) => (
              <i key={m.id} className={`vid-tick${m.confidence < unsure ? " is-unsure" : ""}`} style={{ left: pct(m.t) }} />
            ))}
            <span className="vid-head-line" style={{ left: pct(now) }} />
          </div>
          <div className="vid-marks">
            <button type="button" className="btn-quiet" onClick={() => setStart(now)}>
              复原开始于此
            </button>
            <button type="button" className="btn-quiet" onClick={() => setEnd(now)}>
              复原结束于此
            </button>
            <span>
              复原用时 <strong>{Math.max(0, end - start).toFixed(2)} 秒</strong>（{fmtT(start)} 至 {fmtT(end)}）
            </span>
          </div>
        </div>

        <div className="vid-right">
          <CubePlayer setup={setup} alg="" mask={mask} playKey="video" />
          <div className={`vid-badge ${verified ? "is-ok" : "is-off"}`} role="status">
            {check === null ? (
              "核对中…"
            ) : verified ? (
              <>
                <strong>已确认复原。</strong>这些步骤能把打乱后的魔方复原。
              </>
            ) : (
              <>
                <strong>还没复原。</strong>按这些步骤做完后魔方不是复原状态。
              </>
            )}
          </div>
          {timed && (
            <p className="vid-note">
              每一步的时间是按你填写的步骤从视频里对齐出来的
              {result.read_right ? `；Cube Cam 读到的贴纸有 ${Math.round(result.read_right * 100)}% 与这些步骤吻合` : ""}。
              虚线标记的步骤发生在两次读数之间，时间根据画面运动估算。
            </p>
          )}
          {!timed && result.sure != null && result.sure >= SURE && (
            <p className="vid-note">
              Cube Cam 有 <strong>{Math.min(99, Math.round(result.sure * 100))}% 的把握</strong>认为推算出的每一步都正确。
            </p>
          )}
          {timed && lastLayer && <LastLayerNote ll={lastLayer} onSeek={(t) => { video.current?.pause(); seek(t); }} />}
          {timed && disagree.length > 0 && (
            <p className="vid-note">
              视频在{" "}
              <button type="button" className="link" onClick={() => { video.current?.pause(); seek(disagree[0].t0); }}>
                {fmtT(disagree[0].t0)}
              </button>{" "}
              （第 {disagree[0].move} 步之后）附近与你的步骤对不上{disagree.length > 1 ? `，之后还有 ${disagree.length - 1} 处` : ""}。
              请看看这一步之前有没有写错；如果步骤没错，就是有几帧读错了。
            </p>
          )}
          {jobId && (
            <button type="button" className="btn-quiet" onClick={() => void retime()} disabled={retiming} aria-busy={retiming}>
              {retiming ? "计时中…" : timed ? "按视频重新计时" : "按视频给这些步骤计时"}
            </button>
          )}
          {retimeError && <p className="errors">{retimeError}</p>}
          {/* moves that solve the cube are rarely off; single misread frames would raise a false alarm */}
          {!timed && !verified && firstBad !== null && (
            <p className="vid-note">
              这些步骤从{" "}
              <button type="button" className="link" onClick={() => { video.current?.pause(); seek(firstBad); }}>
                {fmtT(firstBad)}
              </button>{" "}
              开始和视频对不上。请看看那之前是不是漏了或写错了某一步。
            </p>
          )}
          {result.warnings.map((w, i) => (
            <p key={i} className="vid-note">
              {w}
            </p>
          ))}
          <button type="button" className="btn btn-solve btn-hot" onClick={analyze} disabled={!verified}>
            分析这次复原
          </button>
          {!verified && <p className="vid-note">步骤能复原魔方后才可以开始分析。</p>}
        </div>
      </div>

      <section className="vid-moves" aria-labelledby="vid-moves-h">
        <div className="vid-moves-head">
          <h2 id="vid-moves-h">步骤（{sorted.length}）</h2>
          <p className="vid-note">
            {lowConf > 0 ? `有 ${lowConf} 步置信度较低（虚线标记）。` : ""}点击某一步可以跳到对应时间。
          </p>
          <button type="button" className="btn-quiet" onClick={() => setText(text === null ? sorted.map((m) => `${m.move}@${m.t.toFixed(2)}`).join(" ") : null)}>
            {text === null ? "以文本编辑" : "返回列表"}
          </button>
        </div>

        {text === null ? (
          <ol className="vid-chips">
            {sorted.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  className={`vid-chip${m.id === current ? " is-now" : ""}${m.id === sel ? " is-sel" : ""}${m.confidence < unsure ? " is-unsure" : ""}`}
                  aria-pressed={m.id === sel}
                  onClick={() => {
                    setSel(m.id);
                    setEntry(m.move);
                    video.current?.pause();
                    seek(m.t);
                  }}
                >
                  <span className="vid-chip-move">{m.move}</span>
                  <span className="vid-chip-t">{m.t.toFixed(2)}</span>
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <div className="vid-text">
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} spellCheck={false} aria-label="文本格式的步骤" />
            <button type="button" className="btn" onClick={applyText}>
              使用这些步骤
            </button>
          </div>
        )}

        <div className="vid-edit">
          <div className="vid-keypad" aria-label="转动按键">
            {KEYPAD.map((k) => (
              <button key={k} type="button" onClick={() => setEntry(k)}>
                {k}
              </button>
            ))}
            <button type="button" onClick={() => setEntry((e) => e.replace(/['2]+$/, "") + "'")}>
              ′
            </button>
            <button type="button" onClick={() => setEntry((e) => e.replace(/['2]+$/, "") + "2")}>
              2
            </button>
          </div>
          <label className="sr-only" htmlFor="vid-entry">
            转动
          </label>
          <input
            id="vid-entry"
            className="vid-entry"
            value={entry}
            onChange={(e) => setEntry(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && insert()}
            placeholder="R'"
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
          />
          <button type="button" className="btn" onClick={insert}>
            在 {fmtT(now)} 插入
          </button>
          <button type="button" className="btn-quiet" onClick={replace} disabled={sel === null}>
            替换选中
          </button>
          <button type="button" className="btn-quiet" onClick={remove} disabled={sel === null}>
            删除选中
          </button>
        </div>
        {entryError && <p className="errors">{entryError}</p>}
      </section>
    </div>
  );
}

const pctFit = (x: number) => `${Math.round(x * 100)}%`;

function steps(o: LastLayerOption) {
  return [...o.oll, ...o.pll].map((s) => s.name).join("，然后 ");
}

/** What the algorithm list and the video say about the last layer. */
function LastLayerNote({ ll, onSeek }: { ll: LastLayer; onSeek: (t: number) => void }) {
  const b = ll.best;
  const at = (
    <button type="button" className="link" onClick={() => onSeek(ll.f2l_end_time)}>
      {fmtT(ll.f2l_end_time)}
    </button>
  );
  let body: ReactNode = null;
  if (ll.filled && b) {
    body = (
      <>
        <strong>最后一层已补全。</strong>你只填到了 F2L 结束（{at}）。Cube Cam 推算出了 OLL 和 PLL 的情况，并挑选了和视频最吻合的做法：{steps(b)}（{b.move_count} 步，吻合度 {pctFit(b.fit)}），能把魔方复原。
        {ll.mode === "unclear"
          ? " 视频里最后一层看不太清楚，这只是猜测：如果你做的 OLL、PLL 不一样，请自己填写。"
          : !ll.sure && ll.second
            ? ` 视频里分辨不出它和 ${steps(ll.second)}（{pctFit(ll.second.fit)}）的区别，请核对一下，或者自己填写 OLL 和 PLL。`
            : ""}
      </>
    );
  } else if (ll.mode === "verified" && ll.typed_fit != null) {
    body = (
      <>
        <strong>最后一层经过双重核对。</strong>你填写的 OLL 和 PLL 能把魔方复原，而且视频与它们的吻合度（{pctFit(ll.typed_fit)}）高于公式库里任何做法{b ? `，最接近的是 ${steps(b)}（{pctFit(b.fit)}）` : ""}。
      </>
    );
  } else if (ll.mode === "mismatch" && b && ll.typed_fit != null) {
    body = (
      <>
        <strong>请核对最后一层。</strong>你填写的 OLL 和 PLL 能把魔方复原，但视频和 {steps(b)} 更吻合（吻合度 {pctFit(b.fit)}，你的步骤是 {pctFit(ll.typed_fit)}）。你实际做的可能是另一条公式。
      </>
    );
  } else if (ll.mode === "suggest" && b) {
    body = (
      <>
        <strong>你填写的最后一层不能复原魔方。</strong>从 F2L 结束的位置（{at}）开始，视频与 {steps(b)}{" "}最吻合：<code>{b.moves}</code>
      </>
    );
  } else if (ll.mode === "unclear" && ll.typed_fit != null) {
    body = <>视频里最后一层不够清晰，无法用来核对你的 OLL 和 PLL。</>;
  }
  return body ? <p className="vid-note vid-ll">{body}</p> : null;
}
