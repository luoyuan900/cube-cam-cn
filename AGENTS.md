# AGENTS.md — Cube Cam 项目说明

面向接手本仓库的开发者 / AI Agent。先读本文件，再看 `README.md`（功能细节）和
`BRIEF-video-decoding.md` / `PROMPT-hand-tracking.md`（研究任务，不是当前功能说明）。

## 1. 项目是什么

Cube Cam 是一个 3x3 魔方助手：Python(FastAPI) 后端 + React/Vite 前端。

- **求解**：扫描/手动录入/输入打乱公式，给出 CFOP 分步解（十字、4 组 F2L、OLL、PLL）和
  Kociemba 两阶段最短解。
- **分析**：粘贴打乱 + 复原步骤（可带 `@秒` 计时），得到分段时间、TPS、停顿、各步更优解法、
  评分与练习建议。
- **视频还原**：上传复原视频，用贴纸检测模型逐帧读色，对齐/推断转动，再进入分析。
- **算法库**：F2L/OLL/PLL 以及 COLL、WV、SV、VLS、OLLCP、ZBLL 等公式集，支持从 Supabase
  拉取（可选，无配置时用本地 JSON）。

## 2. 目录结构

```
backend/
  .venv/                     Python 3.12 虚拟环境（已在 .gitignore）
  cubecam/
    cube/                    魔方状态模型、记号解析、旋转、合法性校验
    solvers/optimal.py       Kociemba 两阶段（依赖 RubikTwoPhase）
    solvers/cfop/            cross / f2l / ll / solver（CFOP 求解）
    algs/                    公式库加载、校验(check.py)、Supabase 同步、图片生成
      data/*.json            内置公式（f2l/oll/pll + generated/ 进阶集）
    analysis/                步骤解析、分阶段、教练评分、lastlayer、示例
    tracking/                贴纸检测模型（torch）、训练/伪标签、CubeCheck ONNX 接入
    vision/                  摄像头扫描、视频扫描、整段解码(wholesolve)、对齐、后台任务(jobs)
    api/main.py              FastAPI 路由与生命周期
    history.py               历史记录（SQLite + 可选 Supabase）
  data/                     运行时数据（除 stickers.pt 外均在 .gitignore）
    tables/                  RubikTwoPhase 查找表（约 71 MB，首次启动自动生成 ~20 分钟）
    models/stickers.pt       贴纸检测模型（4.8 MB，随仓库提供，必需）
    models/cubecheck/        CubeCheck ONNX 模型（可选，自行下载，AGPL）
    history.db               SQLite 历史库
    uploads/                 上传视频临时目录（服务器启动时清空）
    algs_cache.json          Supabase 公式缓存（可选）
  tests/                     pytest 测试（12 个文件）
  research/                  研究脚本与日志（不属于应用，pytest 会误收集，见 §4）
  .env.example               环境变量模板（复制为 .env，不提交）
frontend/
  src/pages/                 SolvePage / HistoryPage / AlgorithmsPage / VideoPage
  src/components/            CubePlayer / CubeScanner / CubeNet / AnalysisReport 等
  vite.config.ts             /api 代理到 http://127.0.0.1:8000，端口 5173
```

## 3. 环境与依赖

- Windows，Python 3.12，Node ≥22（README 写 24）。
- 虚拟环境：`backend/.venv`。
- 实际必需 Python 包（当前 venv 已装）：

  ```
  fastapi uvicorn[standard] numpy pydantic pytest httpx python-multipart
  RubikTwoPhase opencv-python-headless scipy imageio-ffmpeg onnxruntime-directml
  torch
  ```

  完整清单见 `backend/requirements.txt`。`cubecam/vision/wholesolve.py`、
  `cubecam/tracking/detect.py`、`cubecam/tracking/model.py` 等会直接 `import torch`；
  没有它，视频整段解码和贴纸模型全部报错。PyPI 的 Windows torch 是 CPU 版，
  推荐与 CUDA 匹配的 GPU wheel（本机 RTX 3060）：

  ```powershell
  backend\.venv\Scripts\python.exe -m pip install torch --index-url https://download.pytorch.org/whl/cu128
  ```

  无 GPU 时可去掉 `--index-url` 装 CPU 版；代码会自动选择 `cuda` / `cpu`，
  但整段解码在 CPU 上会慢很多。

- 可选依赖（不装不影响主流程）：
  - CubeCheck：把 `finder.onnx`、`refiner.onnx`、`reader-3.onnx` 放到
    `backend/data/models/cubecheck/` 并安装 `onnxruntime-directml`（或 `onnxruntime`）。
    模型来自 darshanvss/cubecheck，AGPL-3.0，不要提交进仓库。
  - `backend/.env`：配置 `CUBECAM_SUPABASE_URL` / `CUBECAM_SUPABASE_KEY`（公式库）和
    `CUBECAM_SUPABASE_SECRET`（历史同步）。没有 `.env` 时完全离线，用本地公式 JSON +
    `data/history.db`。

## 4. 运行与测试

后端（必须在 `backend/` 目录下启动，很多相对路径依赖 cwd/包位置）：

```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn cubecam.api.main:app --port 8000
```

前端：

```powershell
cd frontend
npm run dev      # http://localhost:5173 ，/api 代理到 127.0.0.1:8000
npm run build    # tsc -b && vite build
```

健康检查：`GET http://127.0.0.1:8000/api/health` → `{"ok":true,"optimal_ready":...}`。
首次启动会在后台构建 `data/tables`（若已存在则直接加载，约几秒）；表未就绪时
`/api/solve/optimal` 返回 503。

测试：

```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -q
```

`backend/pytest.ini` 已设置 `testpaths = tests`，直接运行 `pytest` 不会再收集
`research/` 下的实验脚本；也可显式写 `pytest tests -q`。
全量测试约 3 分钟，其中 `test_wholesolve.py` / `test_video.py` 需要 torch；
测试会写 `data/uploads/` 临时文件，`conftest.py` 会设置必要环境并把测试历史库
指向临时目录（视频任务完成会自动写历史，避免污染真实 `data/history.db`）。

其他常用校验命令：

```powershell
cd backend
.\.venv\Scripts\python.exe -m cubecam.algs.check   # 公式覆盖率/冲突检查
```

## 5. 数据与初始化状态（检查清单）

| 路径 | 是否必须 | 说明 / 期望 |
|---|---|---|
| `backend/data/tables/` | 是 | 20 个 RubikTwoPhase 表文件，约 71 MB（`phase1_prun` ≈ 35.2 MB、`phase2_prun` ≈ 27.9 MB，其余较小）。缺文件会自动重建，可能耗时 ~20 分钟；不要手删。 |
| `backend/data/models/stickers.pt` | 是 | 4.8 MB，随仓库提供。`CUBECAM_TRACKER=model` 时启用；默认 classic 读取器仍可用。 |
| `backend/data/models/cubecheck/*.onnx` | 否 | 可选第二读取器（`finder.onnx` / `refiner.onnx` / `reader-3.onnx`，共 22 MB，来自 hf-mirror 的 darshanvss/cubecheck main，AGPL-3.0，已屏蔽 git）。缺失时退回自带贴纸模型。 |
| `backend/data/history.db` | 自动 | SQLite，`solves` 表（含 `person_id`）与 `persons` 表；首次调用自动建表并生成「默认人物」，旧库自动迁移补列，空库属正常。 |
| `backend/data/uploads/` | 临时 | 服务器启动时 `clean_uploads()` 会清空；残留旧视频不影响正确性。 |
| `backend/.env` | 否 | 缺失 = 离线模式（本地公式 + 本地历史）。 |
| `backend/data/algs_cache.json` | 否 | 仅配置 Supabase 后生成；缺失时读 `cubecam/algs/data/*.json`。 |

已验证的初始数据（2026-12-25）：
- `data/tables` 20 个文件完整，`optimal.solve_optimal` 可直接加载并求出合法解。
- 公式库 10 个集合齐全（F2L 41 / AF2L 41 / OLL 57 / PLL 21 / COLL 42 / WV 27 / SV 27 /
  VLS 216 / OLLCP 329 / ZBLL 472），`python -m cubecam.algs.check` 全 OK。
- `history.db` 结构完整、`pragma integrity_check` = ok，当前 `solves` 表 0 条记录。
- CubeCheck 三个 ONNX 已下载到 `data/models/cubecheck/`（sha256 与 HF 一致），
  `cubecheck.available()` 为 true，`_provider()` 选到 `DmlExecutionProvider`（device 0）。

## 6. 主要 API（`cubecam/api/main.py`）

- `GET /api/health`
- `POST /api/cube/from-scramble`、`POST /api/cube/validate`
- `GET /api/scramble/random`
- `POST /api/solve/optimal`（需 tables 就绪）、`POST /api/solve/cfop`
- `GET /api/algs`、`POST /api/algs/reload`
- `POST /api/analyze`、`GET /api/analyze/example`
- `GET /api/profiles`、`POST /api/profiles`
- `GET/POST /api/history`（GET 支持 `?person_id=`）、`GET/DELETE /api/history/{solve_id}`
- `POST /api/scan/face`、`POST /api/scan/classify`
- `POST /api/video/upload`、`GET /api/video/upload/{id}`、`GET /api/video/upload/{id}/file|quick`
- `POST /api/video`（入队分析）、`GET /api/video/jobs`（全部任务列表）、`GET /api/video/{job_id}`、
  `POST /api/video/{job_id}/cancel`、`POST /api/video/{job_id}/align`、`POST /api/video/check`

视频任务保存在进程内存 `JOBS` 中，重启后丢失；`data/uploads` 启动即清空。任务由单个
daemon worker 严格按提交顺序逐个执行（队列 `_QUEUE`），可取消；任务完成且结果可复原时，
worker 直接调用 `history.save(..., source="video", person_id=job.person_id)` 自动存历史，
并把记录号写进 `result.history_id`。前端刷新恢复只保存任务 ID、人物、标记与编辑内容。

## 7. 开发约定与坑

- **torch 是懒加载**：`api.main` 导入成功不代表 torch 可用；涉及整段视频解码
  （`vision/wholesolve.py`、`vision/decode.py`）或贴纸模型时才会炸。排查“导入没问题但功能 500”
  先查 torch。
- **Kociemba 的“最短”**：`solvers/optimal.py` 调 `RubikTwoPhase.solve(facelets, max_length=20, timeout)`，
  库语义是“找到 ≤20 步的解即返回”，并不保证全局最优（短打乱可能返回 9 步的解）。
  测试只断言合法且 ≤21 步。不要把它当严格最短解。
- **`Cube.relative()`** 输出是 Kociemba 的 facelet 串（URFDLB 顺序、按当前中心换字母），
  不要直接把打乱字符串传给 `solve_optimal`。
- **视频读取的双读取器**：贴纸模型需环境变量 `CUBECAM_TRACKER=model` 才在
  `tracking/detect.available()` 启用；否则用 classic 读取器。CubeCheck 模型存在时优先用它。
- **相对路径**：数据路径大多基于 `__file__` 计算，但启动与测试仍建议在 `backend/` 下执行；
  README 里的命令都假设 `backend/` 为 cwd。
- **许可证**：本仓库采用 `MIT + NO CLAUDE License (MITNC-1.0)`（`LicenseRef-MITNC-1.0`，见根目录 `LICENSE`），source-available，排除 Anthropic/Claude 相关主体；不适用于第三方依赖与可选 CubeCheck ONNX 模型（AGPL-3.0）。前端 `public/robots.txt` 包含对应的爬虫退出声明。
- **人物档案**：存于 `history.db` 的 `persons` 表，前端当前人物存 `localStorage`（键 `cubecam.activePerson`）；历史保存与视频任务都携带 `person_id`，历史页只查当前人物。切换人物会清空前端当前视频状态（`v.clear()`），不取消服务端任务。
- **测试历史隔离**：`tests/conftest.py` 把 `CUBECAM_HISTORY` 指到临时目录；不要去掉，否则视频 e2e 测试自动写历史会污染真实历史库。
- **不要提交**：`.env`、`data/tables/`、`data/uploads/`、`data/history.db`、`data/models/cubecheck/`、
  `data/pseudo/`、`data/algs_cache.json`、`Sample Video/`、`research/external/`（见 `.gitignore`）。
- **公式编辑**：直接改 `cubecam/algs/data/*.json` 或 Supabase `public.algorithms` 后跑
  `python -m cubecam.algs.check`；应用内“Algorithms”页只读展示。
- **摄像头**：浏览器只在 `localhost`/HTTPS 下允许 `getUserMedia`；手机局域网 http 访问时只能
  “Use a photo”。
- **研究代码**：`backend/research/` 是历史实验（step 计划、Kaggle、指标脚本），不要在应用代码里
  依赖它；其中 `dot_test.py` 之类会破坏裸 `pytest`。Do not copy AGPL 代码
  （CubeCheck / Cubed Core）。
- 修改后端后至少跑 `pytest tests -q`；修改前端后跑 `npm run build` 确认 TS 编译通过。
