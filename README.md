# Cube Cam

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](https://github.com/the-shop/mitnc/blob/v1.1/versions/MITNC-1.0/LICENSE)

一个 3x3 魔方教练。用摄像头扫描、手动录入贴纸颜色，或直接输入打乱公式，即可得到：

- **CFOP 分步解法**：可在 3D 魔方上逐步跟练——十字、4 组 F2L、OLL、PLL；
- **最短解**（约 20 步，Kociemba 两阶段算法）。

还能**分析你自己的复原**：粘贴打乱公式和你的步骤（可带时间），得到十字 / X-Cross、每组 F2L、OLL 与 PLL（自动识别两步法）、各阶段分段、每秒步数、停顿、每一步经过验证的更优做法、最值得练的三件事，以及带明细的 0–10 分评分。

还能**分析复原视频**：上传视频、现场录制或从相册选择，Cube Cam 先把任务排队解析，再让你对照视频核对修正，然后进入完整分析。支持**多人物档案**分开记录，以及查看/取消所有排队中的解析任务。

## 分析复原视频

在「求解」页选择一段单次复原的视频，也可以直接点「用摄像头录制」现场录一段（录完回放确认后自动进入同一上传流程；实时录制需要 HTTPS 或 localhost）。解析进行中刷新页面会自动恢复当前的上传、标记和任务进度；解析完成并得到可复原的结果后，服务端会立即把记录保存到本次任务所属人物名下的历史记录中，后续核对修改再分析会更新同一条记录，不会因为刷新而丢失。视频任务由后端单 worker 按提交顺序逐个解析：一局提交后可以马上切人物或开下一局，不影响已排队的任务；「解析任务」列表默认折叠为视频区下方的一行轻量条（显示进行中数量），点开后才显示所有人物的排队/进行中/已完成/失败任务，可手动取消，也可点击已完成任务重新加载到编辑器查看。视频会立刻用你自己的文件播放，同时 Cube Cam 在后台接收并生成读取用的 1080p 副本（自动校正 iPhone HDR 色彩）；不必等副本完成就可以点「分析视频」。如果浏览器无法播放手机的 HEVC 编码，会自动改用小副本。标记「复原开始于此」（第一次转动）和「复原结束于此」（魔方复原）：只读取这一段以及开始前 1.5 秒（用于读取魔方颜色），这样观察阶段不会被误判成转动。然后输入打乱公式，最好也填上你实际做的步骤（`//` 注释可以保留）。

1. **填写你的步骤（推荐）**：Cube Cam 用贴纸模型逐帧读魔方，再把你的步骤与看到的状态对齐，从而给每一步标上视频时间，得到真实的分段、手速、停顿和预判质量。它会显示视频与步骤的吻合度，以及从第几步开始对不上（通常是那一步前后打错了）。在两段真实手持录像上实测：92–95% 的读数吻合，步骤时间定位正确。

   步骤可以只写到 F2L 结束。OLL 和 PLL 的情况可以直接从魔方状态推出来，因此 Cube Cam 会从公式库组合出所有结束方式（一步法，或两步法：OLL 先棱后角、PLL 先角后棱，覆盖所有起始朝向），筛出真正能复原魔方的，再挑与视频最吻合的一种（`analysis/lastlayer.py`、`vision/align.py` 中的 `guess_last_layer`）。如果你把最后一层也写上了，它同样会被验证：必须能复原魔方，且视频吻合度要高于公式库里的做法。在 5 次真实复原中，OLL 的一步/两步法全部判断正确；PLL 的猜测取决于你的公式与公式库的匹配程度，分不清时应用会直说。

2. **不填写步骤**：Cube Cam 仅凭视频和打乱公式推算步骤。两个读取器——CubeCheck 模型（见下）与 Cube Cam 自带贴纸模型——逐帧读取，再通过搜索（`vision/wholesolve.py`）找出从打乱到复原的转动，并给出每一步正确的把握。在 14 次真实复原中每一步都判对了（输出的是当前握法的转动，可换算成别的握法）。手挡住魔方时会保留更多可能性。如果仍不能确定，会再假设你用了公式库或历史记录里的公式重试；这种答案总会提醒你核对。大约需要 2–5 分钟，遇到难复原或机器较慢时最长可达 9 分钟。把握低于 85% 时会指出该看哪一段。若该搜索无结果，旧版搜索（`vision/decode.py`）会给出最佳猜测。

3. 编辑器同时显示视频、时间线和跟随步骤转动的 3D 魔方。点某一步可跳到对应时间；支持插入、替换、删除，或整体按文本编辑，然后点「按视频重新计时」（只要服务器还保留着读数，就不用重新上传）。

4. 每次修改都会重新校验（步骤能复原时显示「已确认复原」）。设定好复原起止点后，点「分析这次复原」即可进入带时间的完整分析。

拍摄建议：魔方举在镜头前，按白顶绿前打乱，开始前静止片刻，光线均匀。发送原始文件（例如 WhatsApp 中按「文件」发送），最大 1 GB。读取副本做好后原始文件会被删除；副本会在下次启动服务器或再上传 20 个更新的视频后被删除。

### CubeCheck（可选，已内置下载说明）

把 [darshanvss/cubecheck](https://huggingface.co/darshanvss/cubecheck)（v0.3.0）的 `finder.onnx`、`refiner.onnx`、`reader-3.onnx` 放到 `backend/data/models/cubecheck/`，并安装 `onnxruntime-directml`（Windows，使用显卡）或 `onnxruntime`。没有这三个文件时，Cube Cam 只使用自带贴纸模型。

三个文件合计约 22 MB，可从 Hugging Face 下载；若直连返回 502，可使用镜像：

```powershell
mkdir backend\data\models\cubecheck
cd backend\data\models\cubecheck
curl -L -o finder.onnx   https://hf-mirror.com/darshanvss/cubecheck/resolve/main/onnx/finder.onnx
curl -L -o refiner.onnx  https://hf-mirror.com/darshanvss/cubecheck/resolve/main/onnx/refiner.onnx
curl -L -o reader-3.onnx https://hf-mirror.com/darshanvss/cubecheck/resolve/main/onnx/reader-3.onnx
```

对应官方地址为 `https://huggingface.co/darshanvss/cubecheck/resolve/main/onnx/<文件名>`。三个文件只用于**没有手打步骤的猜解路径**：`finder` 定位魔方 7 个可见角点，`refiner` 精修角点，`reader-3` 读取 3x3 三面 27 张贴纸的颜色及「被手挡住」概率，代码只采信置信度 ≥ 0.9 的贴纸。它和自带贴纸模型一起参与搜索，择优采用。

模型由 Darshan VSS 以 **AGPL-3.0** 发布，不随 git 提交；如果把这个网站开放给其他人使用，AGPL 要求一并提供相应源码。

自带贴纸模型是 `backend/data/models/stickers.pt`（随仓库提供，4.8 MB）。它先用绘制的魔方训练，再用真实复原视频中经过步骤验证的帧微调：

```powershell
python -m cubecam.tracking.train --steps 15000                       # 绘制魔方，RTX 2050 约 75 分钟
python -m cubecam.tracking.verified cases.json --out data/pseudo/verified.npz
python -m cubecam.tracking.train --steps 4000 --lr 5e-4 --init data/models/stickers.pt --out stickers_new.pt --real data/pseudo/verified.npz --real-share 0.3   # 约 20 分钟
```

`cases.json` 为每段视频列出 `{"video", "scramble", "solution"}`。核对过的帧包含真实房间画面，因此 `data/pseudo/` 不进 git。没有模型时，Cube Cam 会退回只适用于正对镜头的读取器；在视频路径中启用贴纸模型需设置环境变量 `CUBECAM_TRACKER=model`。

## 用摄像头扫描魔方

在「求解」页点「扫描魔方」，按提示逐面展示六个面（四个侧面白顶，然后翻转拍白面和黄面）。每一面也可以改用照片（**使用照片**，在手机上会打开相机应用）。

- Cube Cam 找到贴纸网格，每面读取 9 个颜色，再按你魔方自己的中心色把 54 张贴纸分配到六种颜色，并逐面做轻微光照校正。
- 如果某一面拿歪了 90°，或个别贴纸无法组成合法魔方，它会自动修正最可能的错误并告知；不确定或被修改过的贴纸会在展开图上标出。
- 能发现拿错面的情况（例如要求绿色却展示了蓝色）。
- 实时摄像头需要安全页面：本机 `http://localhost` 可用；从手机通过局域网（`http://192.168…`）打开时浏览器会禁用摄像头，此时请用「使用照片」。
- 已在绘制的测试图上验证（700/700 全部读对，包含不均匀及有色光、模糊、反光和倾斜），尚未在真实摄像头照片上系统验证。

## 分析自己的复原：步骤怎么写

```
x2                                   // 观察阶段的整体旋转（不需要写时间）
R@0.35 D'@0.56 F@0.80 ...            // @ 后面是从计时开始算起的秒数
y R@1.95 U@2.20 R'@2.45 ...
```

- 时间可选。不写时间仍能得到阶段、步数和更优做法，但不会计算手速和停顿。
- 智能魔方导出的毫秒时间（`R@520`）也能识别。
- `//` 后面的注释会被忽略：阶段是从魔方状态本身推算出来的，不依赖注释内容。
- 建议背后的阈值（什么算停顿、各阶段典型时间占比等）在 `backend/cubecam/analysis/feedback_rules.json`。

## 环境要求与依赖安装

- 后端：Python 3.12（虚拟环境 `backend/.venv`）
- 前端：Node 24（Node 22 亦可）
- 有 NVIDIA 显卡时建议安装 CUDA 版 PyTorch，视频解码和贴纸模型会快很多（本机 RTX 3060 实测 `torch 2.11.0+cu128` 正常）。

全新环境安装：

```powershell
py -3.12 -m venv backend\.venv
backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
cd frontend; npm install
```

完整依赖清单见 `backend/requirements.txt`（含此前遗漏的 `torch`、可选 CubeCheck 用的 `onnxruntime-directml` 等）。`cubecam/vision/wholesolve.py`、`cubecam/tracking/detect.py`、`cubecam/tracking/model.py` 都会直接 `import torch`；缺了它，基础接口看似正常，但视频整段解码和贴纸模型会失败。

在 Windows 上从 PyPI 直接装的 `torch` 通常是 CPU 版；需要显卡加速时，请单独安装与 CUDA 匹配的 wheel：

```powershell
backend\.venv\Scripts\python.exe -m pip install torch --index-url https://download.pytorch.org/whl/cu128
```

代码会自动选择 `cuda` 或 `cpu`。可选的 CubeCheck ONNX 模型按上文「CubeCheck」一节下载到 `backend/data/models/cubecheck/`。

## 启动应用

后端（Python 3.12），在 `backend/` 目录执行：

```powershell
.\.venv\Scripts\python.exe -m uvicorn cubecam.api.main:app --port 8000
```

前端，在 `frontend/` 目录执行：

```powershell
npm run dev
```

打开 http://localhost:5173。前端 `/api` 请求会自动代理到 `127.0.0.1:8000`。

健康检查：`GET http://127.0.0.1:8000/api/health` 返回 `{"ok":true,"optimal_ready":true}` 表示后端与最短解查表均已就绪。

### Windows 一键启动脚本

在项目根目录用 PowerShell 执行：

```powershell
.\start-cubecam.ps1
```

默认以 `--host 0.0.0.0` 同时启动后端和前端（两个独立窗口分别显示日志），手机在同一 Wi-Fi 下可访问 `http://<电脑局域网IP>:5173`；脚本会自动停掉上次残留的本服务项目进程，并打印局域网地址。常用参数：

```powershell
.\start-cubecam.ps1 -LocalOnly   # 只监听 127.0.0.1，仅供本机访问
.\start-cubecam.ps1 -Stop        # 停止本脚本启动的前后端进程
```

首次运行若提示执行策略限制，可用 `powershell -ExecutionPolicy Bypass -File .\start-cubecam.ps1`。

### 局域网 HTTPS（让手机能用实时摄像头）

浏览器只允许在 HTTPS 或 `localhost` 下调用摄像头。Let's Encrypt 等免费公共证书不给 `192.168.x.x` 这类局域网 IP 签发，因此这里用本地自签证书（mkcert）：

```powershell
.\start-cubecam.ps1 -Https
```

然后访问 `https://192.168.3.185:5173`（电脑本机也可访问 `https://localhost:5173`）。后端仍走 HTTP 的 `127.0.0.1:8000`，由 Vite 代理转发，所以只有前端需要 HTTPS。

本机已安装 `mkcert`（`C:\Users\luo\.local\bin\mkcert.exe`）并执行过 `mkcert -install`，证书放在被 `.gitignore` 忽略的 `certs/` 目录：

- `certs/dev-cert.pem`、`certs/dev-key.pem`：覆盖 `localhost`、`127.0.0.1`、`::1`、`192.168.3.185`，有效期至 2029-03-26；
- `certs/rootCA.pem`：本地根证书，需要装到手机上才能让手机信任 HTTPS。

手机安装根证书（只需一次）：

- **Android**：把 `certs/rootCA.pem` 传到手机，打开「设置 → 安全 → 加密与凭据 → 安装证书 → CA 证书」选择该文件；
- **iOS**：用 Safari 打开/共享 `certs/rootCA.pem` 安装描述文件，再到「设置 → 通用 → 关于本机 → 证书信任设置」中对该根证书开启「完全信任」。

装好后手机打开 `https://192.168.3.185:5173` 即可使用包括实时摄像头在内的全部功能。若电脑的局域网 IP 变了，重新签发站点证书即可（根证书不用重装）：

```powershell
mkcert -cert-file certs\dev-cert.pem -key-file certs\dev-key.pem localhost 127.0.0.1 ::1 <新的局域网IP>
```

自签证书仅适用于你自己信任的设备，不适合公开发布到互联网。

## 首次启动与初始化数据核对

后端首次启动会在后台生成 Kociemba 最短解查找表，约 70 MB，存放在 `backend/data/tables/`，大约需要 20 分钟（只需一次）；CFOP 求解立即可用，表未就绪时「最短解」标签会提示。若这些表文件已经存在，启动加载只需几秒。

可对照下表核对初始化数据是否正确：

| 路径 | 是否必须 | 期望状态 |
|---|---|---|
| `backend/data/tables/` | 是 | 20 个 RubikTwoPhase 表文件，约 71 MB（其中 `phase1_prun` ≈ 35.2 MB、`phase2_prun` ≈ 27.9 MB）。缺文件会自动重建，请勿手动删除 |
| `backend/data/models/stickers.pt` | 是 | 4.8 MB，随仓库提供，torch 可加载到 CPU / CUDA |
| `backend/data/models/cubecheck/*.onnx` | 否 | 可选第二读取器，共 22 MB；缺失时退回自带贴纸模型。AGPL-3.0，已被 `.gitignore` 忽略 |
| `backend/data/history.db` | 自动 | SQLite，`solves` 表；首次调用时自动建表，空库属正常 |
| `backend/data/uploads/` | 临时 | 上传视频临时目录，服务器启动时清空，残留旧文件不影响正确性 |
| `backend/.env` | 否 | 缺失即离线模式：本地公式 JSON + 本地 SQLite 历史 |
| `backend/data/algs_cache.json` | 否 | 仅配置 Supabase 后生成；缺失时读取本地公式 JSON |

公式库也可用以下命令校验完整性，正常应输出 10 个集合全部 OK（F2L 41、AF2L 41、OLL 57、PLL 21、COLL 42、WV 27、SV 27、VLS 216、OLLCP 329、ZBLL 472）：

```powershell
backend\.venv\Scripts\python.exe -m cubecam.algs.check
```

界面与解析、评分、建议文案均已内置中文，无需额外语言包。

## 人物档案与多人记录

求解页与历史页顶部有「当前人物」选择器，可点「新建人物」创建名字即可的新档案（首次使用会自动生成「默认人物」）。之后的分析、视频解析任务与历史记录都绑定到当时选中的当前人物；历史页只显示当前人物的记录，页面统计与趋势也只按当前人物计算。切换人物会清空当前求解页上正在编辑的视频/分析结果，但不会取消或影响服务端已排队/进行中的任务——它们仍会出现在解析任务列表里，完成后自动保存到各自所属人物名下。

人物档案与归属保存在本地 SQLite（`backend/data/history.db` 的 `persons` 表和 `solves.person_id` 列）；开启 Supabase 同步时远端表不包含人物字段，多设备同步后记录的归属以本地映射尽量保留。

## 复原历史

每一次最终复原成功的分析（包括视频任务解析完成时）都会自动单独保存（同一复原只存一条；修改步骤或补充用时会更新原记录），并归到对应人物名下。当 `backend/.env` 中设置了 `CUBECAM_SUPABASE_SECRET`（项目的 secret key）时，记录会同步到 Cube Cam Supabase 项目的 `public.solves` 表；该表对 publishable key 关闭，只有后端可读写。本地 `backend/data/history.db` 始终保留副本，因此离线时「历史」页仍可用；离线保存的记录会在下次打开历史时补传。没有 secret key 时，记录只保存在本地文件中。

## 使用自己的公式库

OLL 和 PLL 默认来自 Cube Cam Supabase 项目的 `public.algorithms` 表（每条公式一行：`alg_set`、`case_id`、`name`、`case_group`、`alg`、`preferred`、`sort`、`source`）。把项目 URL 和 publishable key 填入 `backend/.env`（参考 `backend/.env.example`；该文件不进 git）。修改表中公式后重启服务器。每次拉取都会缓存到 `backend/data/algs_cache.json`，因此离线也能用；没有 `.env` 时使用下面这些本地文件。如果某条公式会让魔方握法发生变化（如 Aa-perm 以 `x` 开头），加载时会在末尾补回对应的整体旋转，保证后续转动作用在正确的面上。

F2L，以及未配置 Supabase 时的 OLL/PLL，位于 `backend/cubecam/algs/data/`：

| 文件 | 情况数 | 作用 |
|---|---|---|
| `f2l.json` | 41 | 把一组角块和棱块插入右前（FR）槽位 |
| `oll.json` | 57 | 把顶层变成同一种颜色 |
| `pll.json` | 21 | 把最后一层的块归位 |

每条情况格式如下：

```json
{ "id": "OLL 27", "name": "Sune", "group": "Edges oriented (OCLL)",
  "algs": ["R U R' U R U2 R'", "y' R' U2 R U R' U R"], "preferred": 0 }
```

- `algs` 可放多条公式；`preferred`（从 0 开始）是求解器展示的那一条，其余在分析你自己的复原时仍会被识别。
- 不需要手写“情况长什么样”：应用会从公式本身推算。任意正确公式、任意顶层预转（AUF）都能被识别。
- F2L 公式按右前槽位书写，左侧槽位自动镜像；若要为其他槽位写公式，加上 `"slot": "FL"`（或 `BR` / `BL`）。

改完后用下面的命令检查公式库：

```powershell
backend\.venv\Scripts\python.exe -m cubecam.algs.check
```

它会报告对全部可能位置的覆盖率（F2L 149、OLL 216、PLL 288）、破坏 F2L 的公式，以及解得同一情况的两个编号。若某个 F2L 情况缺失，求解器仍会通过搜索找出解法，并在步骤说明中注明。`--fill-f2l` 会把 F2L 公式按情况重新分组，并用搜索补齐空缺。

## 测试

```powershell
cd backend; .\.venv\Scripts\python.exe -m pytest -q
```

`backend/pytest.ini` 已将 `testpaths` 限定为 `tests/`，因此直接运行 `pytest` 不会再误收集 `research/` 下的实验脚本；也仍可显式写 `pytest tests -q`。全量约 3 分钟，其中视频解码与贴纸模型测试依赖 `torch`；测试使用独立的临时历史库，不会污染 `backend/data/history.db`。

## 目录结构

```
backend/cubecam/cube/       魔方模型、转动记号、合法性校验、整体旋转
backend/cubecam/solvers/    最短解（两阶段）与 CFOP（cross、f2l、ll、solver）
backend/cubecam/algs/       公式文件、公式库加载器、检查器
backend/cubecam/analysis/   复原分析：解析、分阶段、教练建议与评分、示例
backend/cubecam/tracking/   贴纸模型：练习图、模型、训练、检测、三维面构建
backend/cubecam/vision/     摄像头扫描：faces（找网格、读颜色、顶面）、colors
                            （分类、修复）、synth（绘制测试图）
                            复原视频：wholesolve（逐帧解码）、video（逐帧读数）、
                            tracker（束搜索）、jobs（后台任务与编辑校验）、
                            render3d（绘制测试视频）、align（对齐手打步骤）、
                            joint（实验性手持跟踪器）
backend/cubecam/api/        FastAPI 路由
backend/data/               运行时数据（tables、models、uploads、history.db）
backend/tests/              pytest 测试
backend/research/           历史实验脚本与日志（不属于应用）
frontend/src/               React 应用（展开图编辑器、摄像头扫描、cubing.js 3D 播放器、解法与分析视图）
AGENTS.md                   面向开发者与 AI Agent 的项目说明
```

## 许可证

本项目采用 **MIT + NO CLAUDE License (MITNC-1.0)**，`SPDX-License-Identifier: LicenseRef-MITNC-1.0`，详见 [LICENSE](LICENSE)。

这是一份 source-available 的 MIT 式许可：除第 2 条定义的排除对象（Anthropic, PBC 及其关联方、代表其行事的员工，以及 Claude / Claude Code / ClaudeBot 等爬虫与流水线）之外，任何人都可以自由使用、修改、销售和再分发。因包含针对特定主体的限制，它**不是** OSI 认可的开源许可证。

`MITNC-1.0` 只适用于本仓库的原创内容。第三方依赖和可选模型仍遵守各自许可——特别是 `backend/data/models/cubecheck/` 中的 CubeCheck ONNX 模型为 **AGPL-3.0**，不受本许可证覆盖。如需更换版权持有人，修改 `LICENSE` 中的 `Copyright (c) 2026 Cube Cam contributors` 一行即可。
