import { useEffect, useRef, useState } from "react";

type Props = {
  /** Called with the recorded video file; the parent then handles upload as usual. */
  onUse: (file: File) => void;
  onClose: () => void;
};

function cameraError(e: unknown): string {
  const name = (e as { name?: string })?.name;
  if (name === "NotAllowedError" || name === "SecurityError")
    return "摄像头权限被拒绝了。请在浏览器地址栏允许本页面使用摄像头后重试，或改用「选择视频」。";
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return "没有找到可用的摄像头，请改用「选择视频」。";
  if (name === "NotReadableError")
    return "摄像头正被其他程序占用，请关闭占用摄像头的程序后重试，或改用「选择视频」。";
  return "摄像头无法启动，请改用「选择视频」。";
}

function pickMime(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const options = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4;codecs=avc1", "video/mp4"];
  return options.find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
}

/** Record one solve directly from the camera, review it, then hand the File to VideoDrop. */
export function VideoRecorder({ onUse, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordedRef = useRef<{ file: File; url: string } | null>(null);
  const startedAtRef = useRef(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [status, setStatus] = useState<"starting" | "ready" | "recording" | "recorded" | "error">("starting");
  const [error, setError] = useState<string | null>(null);
  const [mirrored, setMirrored] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [recorded, setRecorded] = useState<{ url: string; duration: number } | null>(null);

  // open the modal and start the camera while it is open
  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
    let cancelled = false;
    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError("实时录制需要 HTTPS 或 localhost 安全页面。请用 HTTPS 打开本页，或改用「选择视频」。");
        setStatus("error");
        return;
      }
      if (typeof MediaRecorder === "undefined") {
        setError("当前浏览器不支持视频录制，请改用 Chrome / Edge / Safari，或改用「选择视频」。");
        setStatus("error");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            frameRate: { ideal: 60, max: 60 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const facing = stream.getVideoTracks()[0]?.getSettings().facingMode;
        setMirrored(facing !== "environment");
        if (video.current) {
          video.current.srcObject = stream;
          await video.current.play().catch(() => undefined);
        }
        setStatus("ready");
      } catch (e) {
        if (!cancelled) {
          setError(cameraError(e));
          setStatus("error");
        }
      }
    };
    void start();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      const rec = recorderRef.current;
      if (rec && rec.state !== "inactive") {
        rec.onstop = null;
        rec.stop();
      }
      recorderRef.current = null;
    };
  }, []);

  // after reviewing a recording, going back to live preview needs the stream attached again
  useEffect(() => {
    if (status === "recorded" || status === "error") return;
    const v = video.current;
    const s = streamRef.current;
    if (v && s && v.srcObject !== s) {
      v.srcObject = s;
      void v.play().catch(() => undefined);
    }
  }, [status]);

  useEffect(() => {
    if (status !== "recording") return;
    const tick = () => setElapsed((performance.now() - startedAtRef.current) / 1000);
    const id = window.setInterval(tick, 100);
    return () => window.clearInterval(id);
  }, [status]);

  useEffect(
    () => () => {
      if (recordedRef.current) URL.revokeObjectURL(recordedRef.current.url);
    },
    [],
  );

  const close = () => {
    if (dialog.current?.open) dialog.current.close();
    onCloseRef.current();
  };

  const startRecording = () => {
    const stream = streamRef.current;
    if (!stream) return;
    const mime = pickMime();
    const options: MediaRecorderOptions = { videoBitsPerSecond: 8_000_000 };
    if (mime) options.mimeType = mime;
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(stream, options);
    } catch {
      rec = new MediaRecorder(stream);
    }
    chunksRef.current = [];
    rec.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
    };
    rec.onstop = () => {
      const duration = Math.max(0, (performance.now() - startedAtRef.current) / 1000);
      const type = rec.mimeType || mime || "video/webm";
      const blob = new Blob(chunksRef.current, { type });
      chunksRef.current = [];
      recorderRef.current = null;
      if (!blob.size) {
        setError("没有录到画面，请检查摄像头后重试。");
        setStatus("error");
        return;
      }
      const ext = type.includes("mp4") ? "mp4" : "webm";
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const file = new File([blob], `cubecam-recording-${stamp}.${ext}`, { type });
      if (recordedRef.current) URL.revokeObjectURL(recordedRef.current.url);
      const url = URL.createObjectURL(blob);
      recordedRef.current = { file, url };
      setRecorded({ url, duration });
      setStatus("recorded");
    };
    recorderRef.current = rec;
    setError(null);
    startedAtRef.current = performance.now();
    setElapsed(0);
    rec.start(250);
    setStatus("recording");
  };

  const stopRecording = () => {
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") rec.stop();
  };

  const retake = () => {
    if (recordedRef.current) URL.revokeObjectURL(recordedRef.current.url);
    recordedRef.current = null;
    setRecorded(null);
    setError(null);
    setElapsed(0);
    setStatus("ready");
  };

  const useRecording = () => {
    const rec = recordedRef.current;
    if (rec) onUse(rec.file);
  };

  return (
    <dialog
      ref={dialog}
      className="rec-dialog"
      aria-labelledby="rec-h"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="rec">
        <header className="rec-head">
          <h2 id="rec-h">录制复原视频</h2>
          <button type="button" className="btn-quiet" onClick={close}>
            关闭
          </button>
        </header>

        <div className="rec-view">
          {status === "recorded" && recorded ? (
            <video key="playback" src={recorded.url} controls playsInline aria-label="录制回放" />
          ) : (
            <>
              <video key="live" ref={video} playsInline muted className={mirrored ? "is-mirrored" : undefined} aria-label="摄像头预览" />
              {status === "starting" && <p className="scan-view-note">正在启动摄像头…</p>}
              {status === "error" && <p className="scan-view-note">{error}</p>}
              {status === "recording" && <span className="rec-badge">录制中 {elapsed.toFixed(1)} 秒</span>}
            </>
          )}
        </div>

        {status === "recorded" && recorded ? (
          <p className="rec-hint">
            已录制 {recorded.duration.toFixed(1)} 秒。回放确认无误后点「使用这段视频」；开始前和复原后各停一下效果最好。
          </p>
        ) : (
          <p className="rec-hint">
            把魔方举在镜头前，点「开始录制」，做完复原后点「停止录制」。开始前和复原后各停一下，光线均匀、避免贴纸反光。
          </p>
        )}

        <div className="row-actions rec-actions">
          {status === "ready" && (
            <button type="button" className="btn btn-hot" onClick={startRecording}>
              开始录制
            </button>
          )}
          {status === "recording" && (
            <button type="button" className="btn btn-hot" onClick={stopRecording}>
              停止录制
            </button>
          )}
          {status === "recorded" && recorded && (
            <>
              <button type="button" className="btn btn-hot" onClick={useRecording}>
                使用这段视频
              </button>
              <button type="button" className="btn-quiet" onClick={retake}>
                重新录制
              </button>
            </>
          )}
          {status === "error" && (
            <button type="button" className="btn-quiet" onClick={close}>
              改用选择视频
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
