# Benchmark 4 agent harness với Claude Opus 5.6 effort high

> Ngày 01/01/2027. Báo cáo so sánh **CCursor**, **Cursor Agent Harness**, **opencode** và **Claude Code** trên 3 task SWE-bench Verified, cùng model Claude Opus 5.6 effort high.
> Kết quả thô và script: `/Users/koding88/dev/project/harness-bench/` (`results/summary.json`, `results/*.json`, `logs/`, `scripts/`). Ghi chú nghiên cứu công khai: `research_notes/Benchmark harness Claude Opus 5.6/`.

## 1. Kết luận nhanh

- **Độ chính xác:** cả 4 harness đều **PASS 3/3 task**. Với mẫu nhỏ này, bài test không phân biệt được harness nào "thông minh hơn"; tất cả đều giải được.
- **Hiệu quả:** khác biệt rất lớn, gần **10 lần chi phí** giữa rẻ nhất và đắt nhất:

| Harness | Pass | Tổng thời gian (3 task) | TB / task | Tổng token Opus | Chi phí API tương đương | Số vòng/lượt |
|---|---:|---:|---:|---:|---:|---:|
| **Claude Code** | 3/3 | 589,6s (9,8 phút) | 196,5s | 677.844 | **$1,15** | 19 |
| **opencode** | 3/3 | 2.125,5s (35,4 phút) | 708,5s | 1.104.891 | **$2,14** | 25 (bước) |
| **Cursor Agent Harness** | 3/3 | 845,5s (14,1 phút) | 281,8s | 2.389.626 | **$3,19** | 49 |
| **CCursor** | 3/3 | 1.966,0s (32,8 phút) | 655,3s | 10.802.522 | **$11,62** | 159 |

- **Cursor Agent Harness nhanh hơn CCursor 2,3 lần, rẻ hơn 3,6 lần, tốn ít token hơn 4,5 lần** và ít vòng lặp hơn (49 so với 159). Đây là lý do hợp lý để nó làm mặc định (code đã đặt `DEFAULT_HARNESS_MODE = 'cursor'`).
- **Claude Code** là harness hiệu quả nhất trong benchmark này: nhanh nhất, rẻ nhất, token ít nhất; tuy nhiên khi tích hợp vào Cursor++ sẽ phải làm cầu nối tool/permission cho vòng lặp của Claude Code.
- **opencode** rẻ và tiết kiệm token hơn Cursor Agent Harness ($2,14 so với $3,19; 1,10M so với 2,39M token) nhưng chậm hơn nhiều (35,4 phút, riêng sympy 21 phút vì một bước 1.107 giây + 6 lần retry mạng).
- **opencode chạy qua Claude Ultra subscription nên thực trả $0**; cột chi phí của opencode là quy đổi theo giá API Opus 5.6 để so sánh. Cursor Agent Harness/CCursor cũng dùng subscription Claude Ultra qua provider `claude-agent` của Cursor++, chi phí là quy đổi từ token Opus trong log provider.
- **Giới hạn quan trọng:** 3 task, 1 lượt/task, task công khai cũ, không chặn mạng. Đây là benchmark **hiệu quả vận hành**, chưa đủ cơ sở để xếp hạng độ chính xác.

## 2. Nút Update trong card Agent Harness là update gì?

Nút **Update** trong Settings → Agents → Agent Harness chỉ cập nhật **harness**, không phải IDE:

- UI gọi `POST /ccursor/harness/update` (`CCursor/installer/src/agents-settings.js:977`, route ở `CCursor/Cursor++/src/server/index.ts:1120`).
- Server tải `channels/stable/latest.json` từ `https://downloads.cursor.com/agent-host-harness`, tải generation mới, kiểm tra `sha256` từng file rồi đổi con trỏ `current` (`CCursor/Cursor++/src/server/services/harness/harnessStore.ts:191`).
- Card hiển thị **harness version** (đang là `3.37.0-pre.25`), còn **IDE version** vẫn là `3.36.19`; Update không đụng tới app Cursor.

## 3. Cách chạy benchmark

![Bốn harness cùng gọi một model Opus 5.6](images/benchmark-harness/01-bon-harness-mot-model.svg)

### 3.1 Ba task SWE-bench Verified

Chọn 3 repo nhỏ, cài môi trường được trên macOS, test chạy nhanh và có test ẩn rõ ràng:

| Task | Instance SWE-bench Verified | Repo | Base commit | Nội dung | File test chấm |
|---|---|---|---|---|---|
| `pytest-10051` | `pytest-dev__pytest-10051` | pytest-dev/pytest | `aa55975c` | `caplog.clear()` làm `caplog.get_records()` không cập nhật | `testing/logging/test_fixture.py` |
| `sympy-24443` | `sympy__sympy-24443` | sympy/sympy | `809c53c0` | `_check_homomorphism` lỗi trên `PermutationGroup` | `sympy/combinatorics/tests/test_homomorphisms.py` |
| `requests-6028` | `psf__requests-6028` | psf/requests | `0192aac2` | `prepend_scheme_if_needed` làm hỏng auth khi proxy | `tests/test_utils.py` |

Mỗi task được kiểm chứng tự động (`scripts/verify-tasks.sh`): áp test patch lên repo gốc thì **fail đúng test ẩn**, áp gold patch thì **pass toàn bộ** file test (kết quả lưu ở `results/task-validation.json`).

### 3.2 Cấu hình 4 harness

| Harness | Phiên bản | Model / effort | Cách chạy | Ghi chú |
|---|---|---|---|---|
| **Claude Code** | `claude 2.1.358` | `--model claude-opus-5-6 --effort high` | `claude -p --setting-sources "" --output-format stream-json` | Tắt CLAUDE.md/plugin/user settings của máy; tool Bash/Read/Edit mặc định |
| **opencode** | `opencode 2.7.0` | `anthropic/claude-opus-5-6#high` | `opencode run --format json --auto --standalone` | `OPENCODE_CONFIG` trỏ config sạch chỉ giữ provider anthropic; dùng Claude Ultra auth |
| **Cursor Agent Harness** | `cursor-agent 3.37.0-pre.25` (IDE 3.36.19) | `Opus 5.6 High 1M` (`claude-agent-opus`, provider `claude-agent`, `thinkingLevel: high`) | Cursor app, mode `cursor` (managed-local) | Route B: agent-host gọi `InferenceService/RunInferenceSSE` qua Cursor++ |
| **CCursor** | Cursor++ `0.0.20` | `Opus 5.6 High 1M` (cùng provider `claude-agent`) | Cursor app, mode `ccursor` (vòng lặp Cursor++) | Route A: agent-host chuyển sang `AgentService/RunSSE` của Cursor++ |

Cả 4 harness đều được gửi **cùng đúng problem statement** của SWE-bench, trên **bản copy repo sạch** (clone nông 1 commit, đã xóa remote, không có test patch/gold patch). Cursor chạy bằng cửa sổ sandbox riêng qua UI automation; trước mỗi lượt script gọi `POST /ccursor/harness` để đặt đúng mode.

### 3.3 Chấm điểm và đếm token

- **Chấm điểm:** trước khi chạy test ẩn, mọi thay đổi ở file test bị khôi phục về base rồi mới áp `test.patch` chính thức; sau đó chạy toàn bộ file test bị ảnh hưởng bằng venv riêng của task. PASS = exit code 0 (tức là cả test ẩn lẫn các test cũ trong file đều qua). Cách này chặt hơn chỉ chạy `FAIL_TO_PASS`.
- **Token Claude Code:** lấy từ `modelUsage` trong event `result` của stream-json (`total_cost_usd` của Anthropic khớp với giá list bên dưới).
- **Token opencode:** cộng các event `step_finish`; model trong session ghi `claude-opus-5-6`, `variant: high`. Chi phí quy đổi theo giá API.
- **Token Cursor Agent Harness / CCursor:** Cursor++ gọi Claude Agent SDK bằng binary `claude`; em bọc binary đó bằng wrapper ghi lại toàn bộ stream-json (`logs/claude-provider/*.stdout.jsonl`). Vì nhiều phiên SDK không kịp ghi event `result` khi cửa sổ đóng, token được cộng từ **`stream_event` (`message_start` + `message_delta`)** theo từng `message.id` của model `claude-opus-5-6` (`scripts/recompute-cursor-usage.mjs`). Phần phụ phí Haiku nội bộ của Cursor++ (vài cent) không tính vào token Opus.
- **Giá quy đổi Opus 5.6:** $4/MTok input, $20/MTok output, $0,20/MTok cache read, $8/MTok cache write 1 giờ.

### 3.4 Giới hạn và yếu tố chưa hoàn hảo

- **Mẫu nhỏ:** 3 task × 1 lượt/harness (12 lượt). Không có khoảng tin cậy; chênh lệch nhỏ không có ý nghĩa thống kê.
- **Task công khai, dễ với Opus 5.6:** cả 4 đều 3/3 PASS (hiệu ứng trần). Anthropic đã tuyên bố "retire" SWE-bench vì nhiễm dữ liệu/ghi nhớ; không nên dùng tỉ lệ PASS này để xếp hạng độ chính xác.
- **Không chặn mạng:** model vẫn có thể tra cứu công khai; repo đã xóa remote và kiểm tra log tool của Claude Code/opencode không có `curl`/`git fetch`/`github`, nhưng chưa kiểm tra từng tool call bên trong Cursor UI.
- **Khác đường gọi model:** opencode và Claude Code gọi thẳng Anthropic; hai harness Cursor đi qua provider `claude-agent` của Cursor++ (Claude Agent SDK bọc ngoài, kèm tool MCP `mcp__cursor__*`). CCursor và Cursor Agent Harness dùng chung provider này nên so sánh giữa hai harness Cursor là công bằng; so với 2 harness headless thì có thêm lớp SDK của Cursor++.
- **opencode:** config truyền vào đã sạch plugin/instruction của máy, nhưng opencode vẫn tự gọi các skill có sẵn `code-work`, `systematic-debugging`, `test-driven-development` ở cả 3 task; task sympy gặp 6 lần retry `ECONNRESET` tới `api.anthropic.com`, làm wall time tăng lên 21 phút.
- **Thời gian Cursor/Cursor++:** đo từ lúc gửi prompt trong app tới khi turn kết thúc; thời gian này gồm cả UI/agent-host và thời gian tool chạy.

## 4. Kết quả live

![Chi phí API tương đương của 4 harness](images/benchmark-harness/02-hoa-don-chi-phi.svg)

### 4.1 Theo từng task

**Thời gian (giây) · tổng token Opus · chi phí API tương đương:**

| Harness | `pytest-10051` | `sympy-24443` | `requests-6028` | Tổng |
|---|---|---|---|---:|
| Claude Code | PASS · 38,5s · 162.072 · $0,27 | PASS · 75,2s · 327.513 · $0,50 | PASS · 475,9s · 188.259 · $0,38 | **$1,15** |
| opencode | PASS · 331,0s · 350.598 · $0,56 | PASS · 1.256,5s · 361.348 · $0,94 | PASS · 538,0s · 392.945 · $0,64 | **$2,14** |
| Cursor Agent Harness | PASS · 329,8s · 995.893 · $1,37 | PASS · 226,7s · 787.362 · $1,01 | PASS · 289,0s · 606.371 · $0,82 | **$3,19** |
| CCursor | PASS · 426,4s · 2.370.625 · $3,22 | PASS · 635,5s · 2.856.999 · $3,80 | PASS · 904,1s · 5.574.898 · $4,59 | **$11,62** |

### 4.2 Token breakdown (tổng 3 task)

| Harness | Input không cache | Cache read | Cache write | Output | Tổng token |
|---|---:|---:|---:|---:|---:|
| Claude Code | 34 | 565.696 | 100.378 | 11.736 | **677.844** |
| opencode | 58 | 883.340 | 205.804 | 15.689 | **1.104.891** |
| Cursor Agent Harness | 74 | 2.066.522 | 307.141 | 15.889 | **2.389.626** |
| CCursor | 182 | 9.842.706 | 795.471 | 164.163 | **10.802.522** |

### 4.3 Token theo từng task

![Tổng token Opus theo từng task và harness](images/benchmark-harness/03-token-tung-task.svg)

### 4.4 Nhận xét hành vi từng harness

- **Claude Code:** nhanh nhất ở cả 3 task (38,5s / 75,2s / 475,9s), chỉ dùng Bash/Read/Edit, không gọi web. `requests-6028` lâu bất thường so với 2 task kia; log cho thấy model tự tạo venv và chạy lại nhiều tổ hợp test.
- **Cursor Agent Harness:** thời gian ổn định (330s / 227s / 289s), 14–21 vòng model/task, trung bình $1,06/task. Đây là harness Cursor mới, tận dụng prompt/reminder managed-local của Cursor và cùng provider `claude-agent`.
- **CCursor:** số vòng tăng mạnh theo độ khó task (28 → 46 → 85 vòng), output token lên tới 164K cho 3 task (gấp ~10–14 lần 3 harness kia), tổng token gấp ~16 lần Claude Code. Patch cuối vẫn pass test ẩn cả 3 task nhưng vòng lặp đang rất "hào phóng": cần xem lại chiến lược gọi tool, giới hạn vòng và cách xử lý context.
- **opencode:** chỉ 8–9 bước mỗi task, token/cost thấp thứ hai, nhưng wall time cao vì task sympy có một bước kéo dài 1.107 giây (chạy shell/test) cộng 6 lần retry mạng; nếu bỏ yếu tố mạng thì thời gian sát nhóm Cursor Agent hơn.
- **Chất lượng patch:** cả 4 harness sửa đúng file logic; diff logic khoảng 11–40 dòng insertion/15–35 dòng deletion tùy task, tất cả đều qua bộ test của task.

## 5. Đối chiếu với số liệu benchmark công khai

### 5.1 Claude Opus 5.6

- Phát hành 21/12/2026, giá $4/$20 per MTok input/output, context 1M, output tối đa 128K, thinking adaptive luôn bật, 5 mức effort low/medium/high/xhigh/max, mặc định medium. Nguồn: [Anthropic launch](https://www.anthropic.com/news/claude-opus-5-6), [docs model](https://docs.claude.com/docs/en/models/opus-5-6/overview).
- Số chính thức: **AA Intelligence Index v5.1: 65 (max) / 61 (high)**; **FrontierCode 2.0 Main: 57,6% (Xhigh)**; **Terminal-Bench 4.1: 73,0%** (Claude Code `--bare`, Max, 10 trials/task, 15,2% request được chuyển sang model fallback); **Terminal-Bench-Science 0.1: 79,3%**. Nguồn: [Anthropic launch](https://www.anthropic.com/news/claude-opus-5-6), [System Card](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card).
- **Không có điểm SWE-bench Verified/Pro chính thức cho Opus 5.6**: Anthropic nói đã retire SWE-bench và DeepSWE vì nhiễm dữ liệu ([System Card](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card)).
- **CursorBench / CodeBench 4.1 (Cursor production harness)**: Opus 5.6 **High 61,0%**, $3,25/task, 45.108 token, 24 bước; **Max 63,9%**, $15,62/task, 281.635 token, 111 bước ([Cursor CodeBench](https://www.cursor.com/cursorbench)). Đây là harness production của Cursor, không phải CCursor.
- Leaderboard Terminal-Bench 4.1: Claude Opus 5.6 (max) + Claude Code **70,3% ±2,3** (330 trials, 4,3B token, $3.719,35; [Harbor leaderboard](https://hub.harborframework.com/orgs/terminal-bench/datasets/terminal-bench/4.1.0/leaderboard?leaderboard=4-1-0)). Chênh lệch 70,3% (board) vs 73,0% (system card) cho thấy harness/setting thay đổi điểm thế nào.
- Artificial Analysis: xác nhận 65 điểm (#1/77), Terminal-Bench 4.1 **73%**, Coding Agent Index **Claude Code + Opus 5.6 (max) = 60**, **high = 59** ([AA article](https://artificialanalysis.ai/articles/claude-opus-5-6-and-sonnet-5-6), [AA Claude Code](https://artificialanalysis.ai/agents/coding-agents/claude-code)).

### 5.2 So sánh harness đã công bố

- **Chưa có benchmark công khai nào giữ cố định Claude Opus 5.6 trên cả Claude Code + Cursor + opencode** (AA v2.1 không có Cursor và không chạy Opus/Sonnet; CursorBench chỉ có Cursor production harness; Terminal-Bench 4.1 chỉ có Claude Code cho Opus 5.6). Vì vậy phần chạy live ở trên là phép so sánh trực tiếp bổ sung.
- AA Coding Agent Index v2.1 (cùng model, max effort): **OpenCode vs Claude Code gần như hòa** — GPT-6 Luna Max: OpenCode **22,9** vs Claude Code **22,2**; GLM-5.3-Flash Max: Claude Code **38,9** vs OpenCode **38,5**. Khác biệt chủ yếu ở cost/token/turn: ví dụ GPT-6 Luna OpenCode 7,3M token / $0,16 so với Claude Code 9,2M / $0,18 ([AA Coding Agents](https://artificialanalysis.ai/agents/coding-agents)).
- Snapshot cũ Opus 4.7 (v1.4): OpenCode **51** > Cursor CLI **47** > Claude Code **~40–42** — chỉ là tín hiệu lịch sử, version/index đã đổi ([AA comparison cache](https://artificialanalysis.ai/agents/coding-agents/comparisons/claude-code-vs-cursor-cli)).
- Scale SWE-Bench Pro V2 (642 task, cùng model khác harness OpenCode/Pi/mini-swe-agent): *"change in accuracy is very small… swing in cost is bigger"* ([Scale Labs](https://labs.scale.com/blog/swe-bench-pro-v2)).
- Databricks: cùng model, cùng effort qua các harness khác nhau có thể lệch **>2× cost** mà chất lượng không đổi ([Databricks](https://www.databricks.com/blog/benchmarking-coding-agents-databricks-multi-million-line-codebase)).
- HAL / CORE-Bench cho thấy với một số model, harness có thể lệch điểm rất lớn (CORE-Bench Opus 4.5: CORE-Agent 42% vs Claude Code 78%) — hiệu ứng harness phụ thuộc model, không phải hằng số ([HAL](https://arxiv.org/abs/2510.11977), [Sayash Kapoor](https://substack.com/@sayash/note/c-183913356)).
- opencode và Cursor++ không công bố benchmark chính thức nào; Cursor++ chỉ có claim tính năng trong README.

## 6. Có nên bổ sung opencode / Claude Code thành harness?

| Tiêu chí | Claude Code | opencode | Cursor Agent Harness | CCursor |
|---|---|---|---|---|
| Pass 3/3 task | 3/3 | 3/3 | 3/3 | 3/3 |
| Chi phí 3 task | **$1,15** | $2,14 | $3,19 | $11,62 |
| Tổng token | **0,68M** | 1,10M | 2,39M | 10,80M |
| Tổng wall time | **590s** | 2.126s | 846s | 1.966s |
| Số vòng/lượt model | 19 | 25 bước | 49 | 159 |
| Độ phức tạp tích hợp vào Cursor++ | Trung bình–cao: để Claude Code sở hữu vòng lặp, map tool Cursor qua MCP/SDK, streaming + permission | Trung bình: dùng opencode SDK/ACP/headless, map workspace + tool/permission, kiểm soát skill/config | Đã có sẵn (default) | Đã có sẵn (fallback) |

**Khuyến nghị:**

1. **Giữ Cursor Agent Harness làm default** — đã đúng trong code (`DEFAULT_HARNESS_MODE = 'cursor'`) và runtime đã được trả về `cursor` sau benchmark. So với CCursor, nó nhanh hơn 2,3×, rẻ hơn 3,6×, ít token hơn 4,5×, ít vòng lặp hơn 3,2×, vẫn PASS 3/3.
2. **Ưu tiên thêm Claude Code nếu muốn tối ưu chi phí/tốc độ.** Đây là harness hiệu quả nhất (rẻ nhất, nhanh nhất, ít token nhất). Cần làm adapter cho vòng lặp Claude Code (tool Cursor qua MCP, permission, stream về UI) — lưu ý Cursor++ hiện đã dùng Claude Agent SDK ở phía **provider** (`claude-agent`), nên khi thêm Claude Code làm **harness** phải tránh bọc hai lớp SDK.
3. **Thêm opencode nếu ưu tiên mã nguồn mở / tiết kiệm token hơn là tốc độ.** Token và chi phí thấp hơn Cursor Agent Harness, nhưng wall time chậm hơn rõ rệt trong lượt này (nhất là sympy do 1 bước dài + retry mạng), và nó tự kéo skill ngoài config.
4. **CCursor nên giữ làm fallback, nhưng cần tối ưu vòng lặp** trước khi cân nhắc dùng lại làm mặc định: 85 vòng ở task requests, 164K output token cho 3 task, 10,8M token tổng — quá đắt so với chất lượng nhận được trong benchmark này.

**Để kết luận về độ chính xác:** cần chạy lại trên bộ khó hơn (Terminal-Bench 4.1, SWE-bench Pro, hoặc CodeBench-style), nhiều lượt/task (≥3–5) và chặn mạng; 3 task này chỉ đủ để kết luận về **chi phí/thời gian vận hành**.

## 7. Phụ lục: file và cách chạy lại

- Task và metadata: `/Users/koding88/dev/project/harness-bench/tasks/<task>/{problem.md,test.patch,gold.patch,task.json}`.
- Kết quả từng lượt: `/Users/koding88/dev/project/harness-bench/results/<task>-<harness>.json`; tổng hợp: `results/summary.json`.
- Script chính:
  - `scripts/verify-tasks.sh` — kiểm chứng base fail / gold pass.
  - `scripts/run-headless.sh <task> claude-code|opencode` — chạy 2 harness headless.
  - `scripts/run-cursor-gui.mjs <task> ccursor|cursor-agent` — chạy 1 lượt Cursor qua UI automation.
  - `scripts/run-cursor-rest.sh` — chạy hàng đợi các lượt Cursor còn lại.
  - `scripts/recompute-cursor-usage.mjs` — tính lại token/chi phí Cursor từ `stream_event`.
  - `scripts/final-summary.mjs` — sinh `results/summary.json`.
- Log provider Cursor/Claude SDK: `/Users/koding88/dev/project/harness-bench/logs/claude-provider/`; diff từng lượt: `logs/<task>-<harness>.diff`; log eval: `logs/<task>-<harness>.eval.log`.
- Setting runtime sau benchmark: `~/.ccursor/routes.json` có `harnessMode: "cursor"`; code default `'cursor'` ở `defaults.ts` / `installer/src/defaults.js`.
- Nghiên cứu công khai chi tiết (URL, ngày truy cập 01/01/2027): `research_notes/Benchmark harness Claude Opus 5.6/opus56-public-benchmarks.md` và `.../harness-comparisons.md`.
