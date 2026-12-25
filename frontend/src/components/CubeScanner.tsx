import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api, type FaceRead, type ScanResult } from "../api";
import { COLOR_NAME, FACE_COLOR, FACES, type Color, type Face } from "../cube";

/** The order faces are scanned in, and how to hold the cube for each. */
const STEPS: { face: Face; how: string; edge: { side: "top" | "bottom"; color: Color } }[] = [
  { face: "F", how: "让魔方白色朝上，绿色朝向镜头。", edge: { side: "top", color: "W" } },
  { face: "R", how: "把魔方整体向左转 90°，让红色朝向镜头，白色仍然朝上。", edge: { side: "top", color: "W" } },
  { face: "B", how: "再向左转 90°，让蓝色朝向镜头，白色仍然朝上。", edge: { side: "top", color: "W" } },
  { face: "L", how: "再向左转 90°，让橙色朝向镜头，白色仍然朝上。", edge: { side: "top", color: "W" } },
  {
    face: "U",
    how: "先转回绿色朝前，然后把魔方顶部朝镜头方向翻过来，让白色朝向镜头，此时绿色在底部。",
    edge: { side: "bottom", color: "G" },
  },
  { face: "D", how: "把魔方朝反方向翻过去，让黄色朝向镜头、绿色在顶部。", edge: { side: "top", color: "G" } },
];

const GUIDE = 0.76; // the guide square is this share of the camera view's square
const SHOT = 640; // pixels sent per face

type Shot = { read: FaceRead; url: string };
type Props = { onUse: (r: ScanResult) => void; onClose: () => void };

function cameraError(e: unknown): string {
  const name = (e as { name?: string })?.name;
  if (name === "NotAllowedError" || name === "SecurityError")
    return "摄像头权限被拒绝了。请在浏览器地址栏允许本页使用摄像头，或者改用照片。";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "没有找到摄像头，可以改用照片。";
  if (name === "NotReadableError") return "摄像头正被其他程序占用，请先关掉那个程序，或者改用照片。";
  return "摄像头无法启动，可以改用照片。";
}

export function CubeScanner({ onUse, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const captureBtn = useRef<HTMLButtonElement>(null);
  const [camera, setCamera] = useState<"starting" | "on" | "off">("starting");
  const [cameraNote, setCameraNote] = useState<string | null>(null);
  const [mirror, setMirror] = useState(false);
  const [current, setCurrent] = useState<Face>("F");
  const [shots, setShots] = useState<Partial<Record<Face, Shot>>>({});
  const [result, setResult] = useState<ScanResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [said, setSaid] = useState("");
  const [flash, setFlash] = useState(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // open as a modal; the camera runs only while it's open
  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
    // Esc: close straight away (the native close event can arrive late); the parent unmounts us
    const cancel = (e: Event) => {
      e.preventDefault();
      onCloseRef.current();
    };
    const closed = () => onCloseRef.current();
    d?.addEventListener("cancel", cancel);
    d?.addEventListener("close", closed);
    let stream: MediaStream | null = null;
    let cancelled = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCamera("off");
        setCameraNote("摄像头只能在安全页面使用（https，或本机的 localhost）。可以改用照片。");
        return;
      }
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 960 } },
          audio: false,
        });
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        const facing = s.getVideoTracks()[0]?.getSettings().facingMode;
        setMirror(facing !== "environment");
        if (video.current) {
          video.current.srcObject = s;
          await video.current.play().catch(() => undefined);
        }
        setCamera("on");
        captureBtn.current?.focus();
      } catch (e) {
        if (!cancelled) {
          setCamera("off");
          setCameraNote(cameraError(e));
        }
      }
    })();
    return () => {
      cancelled = true;
      d?.removeEventListener("cancel", cancel);
      d?.removeEventListener("close", closed);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // free the captured pictures when the scanner closes
  const shotsRef = useRef(shots);
  shotsRef.current = shots;
  useEffect(() => () => Object.values(shotsRef.current).forEach((s) => s && URL.revokeObjectURL(s.url)), []);

  const step = STEPS.find((s) => s.face === current)!;
  const colour = FACE_COLOR[current];
  const done = FACES.filter((f) => shots[f]).length;

  const accept = useCallback(
    async (face: Face, blob: Blob, mode: "guide" | "photo") => {
      setBusy(true);
      setErrors([]);
      try {
        const read = await api.scanFace(blob, mode);
        const url = URL.createObjectURL(blob);
        const next = { ...shotsRef.current, [face]: { read, url } };
        const old = shotsRef.current[face];
        if (old) URL.revokeObjectURL(old.url);
        setShots(next);
        const colours: Partial<Record<string, string[]>> = {};
        for (const f of FACES) if (next[f]) colours[f] = next[f]!.read.colors;
        const r = await api.classifyScan(colours);
        setResult(r);
        const missing = STEPS.find((s) => !next[s.face]);
        if (missing) {
          setCurrent(missing.face);
          setSaid(`${COLOR_NAME[FACE_COLOR[face]]}色面已读取。接下来：${COLOR_NAME[FACE_COLOR[missing.face]]}色面。`);
        } else {
          setSaid(`${COLOR_NAME[FACE_COLOR[face]]}色面已读取。六个面都读完了。`);
        }
      } catch (e) {
        setErrors((e as ApiError).errors ?? [String(e)]);
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const capture = () => {
    const v = video.current;
    if (!v || camera !== "on" || !v.videoWidth || busy) return;
    const m = Math.min(v.videoWidth, v.videoHeight);
    const side = m * GUIDE;
    const c = document.createElement("canvas");
    c.width = c.height = SHOT;
    c.getContext("2d")!.drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, SHOT, SHOT);
    setFlash((n) => n + 1);
    setBusy(true);
    c.toBlob((b) => (b ? void accept(current, b, "guide") : setBusy(false)), "image/jpeg", 0.92);
  };

  const fromFile = async (f: File | undefined) => {
    if (!f || busy) return;
    setBusy(true);
    const face = current;
    try {
      const bmp = await createImageBitmap(f);
      const s = Math.min(1, 1000 / Math.max(bmp.width, bmp.height));
      const c = document.createElement("canvas");
      c.width = Math.round(bmp.width * s);
      c.height = Math.round(bmp.height * s);
      c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
      c.toBlob((b) => (b ? void accept(face, b, "photo") : setBusy(false)), "image/jpeg", 0.92);
    } catch {
      setErrors(["Cube Cam 打不开这个文件，请使用 JPEG 或 PNG 图片。"]);
      setBusy(false);
    }
  };

  const close = () => onClose();

  const shot = shots[current];
  const faceLetters = (f: Face) => (result ? result.facelets.slice(FACES.indexOf(f) * 9, FACES.indexOf(f) * 9 + 9) : "?????????");
  const uncertain = new Set(result?.uncertain ?? []);
  const nUnsure = result?.complete ? result.uncertain.length : 0;

  return (
    <dialog ref={dialog} className="scan-dialog" aria-labelledby="scan-h">
      <div className="scan">
        <header className="scan-head">
          <h2 id="scan-h">扫描魔方</h2>
          <button type="button" className="btn-quiet" onClick={close}>
            关闭
          </button>
        </header>

        <div className="scan-camera">
          <div className={`scan-view${camera === "on" ? "" : " is-off"}`}>
            <video ref={video} playsInline muted className={mirror ? "is-mirrored" : undefined} aria-label="摄像头画面" />
            {camera !== "on" && (
              <p className="scan-view-note">{camera === "starting" ? "正在启动摄像头…" : cameraNote}</p>
            )}
            <div className="scan-guide" aria-hidden="true">
              {Array.from({ length: 9 }, (_, i) => (
                <i key={i} className={i === 4 ? `is-centre c-ring-${colour}` : undefined} />
              ))}
            </div>
            <div className={`scan-edge is-${step.edge.side} c-${step.edge.color}`} aria-hidden="true">
              <span>
                {COLOR_NAME[step.edge.color]}色朝{step.edge.side === "top" ? "上" : "下"}
              </span>
            </div>
            {flash > 0 && <div key={flash} className="scan-flash" aria-hidden="true" />}
          </div>
        </div>

        <div className="scan-side">
          <p className="scan-count">
            第 {STEPS.findIndex((s) => s.face === current) + 1} 面 / 共 6 面
          </p>
          <h3 className="scan-face-title">
            <span className={`scan-chip c-${colour}`} aria-hidden="true" />
            {COLOR_NAME[colour]}色面{shot ? "（已读取）" : ""}
          </h3>
          <p className="scan-how">{step.how}</p>
          <p className="scan-tip">
            把这一面放进取景框，尽量正对镜头、保持平整，并避开灯光反光。
          </p>

          <div className="row-actions">
            <button
              ref={captureBtn}
              type="button"
              className={`btn${result?.complete ? "" : " btn-hot"}`}
              onClick={capture}
              disabled={camera !== "on" || busy}
              aria-busy={busy}
            >
              {busy ? "读取中…" : shot ? `重新拍${COLOR_NAME[colour]}色面` : `拍${COLOR_NAME[colour]}色面`}
            </button>
            <button type="button" className="btn-quiet" onClick={() => file.current?.click()} disabled={busy}>
              使用照片
            </button>
            <input
              ref={file}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                void fromFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>

          <p className="sr-only" aria-live="polite">
            {said}
          </p>
          {errors.length > 0 && (
            <div className="errors" role="alert">
              {errors.map((e, i) => (
                <p key={i}>{e}</p>
              ))}
            </div>
          )}
          {shot && shot.read.warnings.length > 0 && (
            <ul className="scan-warnings">
              {shot.read.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          )}

          {shot && (
            <figure className="scan-shot">
              <div className="scan-shot-pic" style={{ aspectRatio: `${shot.read.width} / ${shot.read.height}` }}>
                <img src={shot.url} alt="" />
                <svg viewBox={`0 0 ${shot.read.width} ${shot.read.height}`} aria-hidden="true">
                  {shot.read.cells.map((cell, k) => {
                    const i = FACES.indexOf(current) * 9 + k;
                    const cx = cell.reduce((a, p) => a + p[0], 0) / 4;
                    const cy = cell.reduce((a, p) => a + p[1], 0) / 4;
                    const r = Math.hypot(cell[1][0] - cell[0][0], cell[1][1] - cell[0][1]) * 0.16;
                    const letter = faceLetters(current)[k];
                    return (
                      <g key={k} className={uncertain.has(i) ? "is-unsure" : undefined}>
                        <polygon points={cell.map((p) => p.join(",")).join(" ")} />
                        <circle cx={cx} cy={cy} r={r} className={`dot c-fill-${letter}`} />
                      </g>
                    );
                  })}
                </svg>
              </div>
              <figcaption>
                Cube Cam 读到的颜色{shot.read.grid_found ? "" : "（按取景框的格子）"}。圆点表示它判定的颜色。
              </figcaption>
            </figure>
          )}

          {result?.complete && (
            <div className="scan-result">
              {result.valid ? (
                <p className="scan-ok">
                  六个面都读完了，可以组成一个合法的魔方。
                  {nUnsure > 0 ? ` 有 ${nUnsure} 张贴纸被标记为需要核对。` : ""}
                </p>
              ) : (
                <div className="errors">
                  <p>目前读到的颜色还不能组成合法魔方。</p>
                  {result.errors.map((e, i) => (
                    <p key={i}>{e}</p>
                  ))}
                  <p>请重新扫描被标记的面，或者直接使用这些颜色，在展开图上修改贴纸。</p>
                </div>
              )}
              {result.notes.length > 0 && (
                <ul className="scan-warnings">
                  {result.notes.map((n, i) => (
                    <li key={i}>{n}</li>
                  ))}
                </ul>
              )}
              <button type="button" className="btn btn-hot" onClick={() => onUse(result)}>
                使用这些颜色
              </button>
            </div>
          )}
          {result && !result.complete && result.notes.length > 0 && (
            <ul className="scan-warnings">
              {result.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
        </div>

        <ol className="scan-faces" aria-label="各面">
          {STEPS.map(({ face }) => {
            const letters = faceLetters(face);
            const fi = FACES.indexOf(face);
            const read = !!shots[face];
            return (
              <li key={face}>
                <button
                  type="button"
                  className={`scan-face${face === current ? " is-current" : ""}`}
                  aria-current={face === current ? "step" : undefined}
                  onClick={() => setCurrent(face)}
                >
                  <span className="mini-face" aria-hidden="true">
                    {Array.from({ length: 9 }, (_, k) => {
                      const l = read ? letters[k] : k === 4 ? FACE_COLOR[face] : "?";
                      return (
                        <i
                          key={k}
                          className={`${l === "?" ? "c-none" : `c-${l}`}${read && uncertain.has(fi * 9 + k) ? " is-unsure" : ""}`}
                        />
                      );
                    })}
                  </span>
                  <span className="scan-face-name">
                    {COLOR_NAME[FACE_COLOR[face]]}
                    <span className="scan-face-state">{read ? "已读" : "待扫描"}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        {done > 0 && !result?.complete && (
          <p className="scan-partial">
            {done}/6 面已读取。{" "}
            <button type="button" className="link" onClick={() => result && onUse(result)}>
              使用已读取的部分
            </button>{" "}
            剩下的在展开图上补全。
          </p>
        )}
      </div>
    </dialog>
  );
}
