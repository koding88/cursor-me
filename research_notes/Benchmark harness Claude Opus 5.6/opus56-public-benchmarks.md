# Public benchmark results for Claude Opus 5.6 (as of January 1, 2027)

All URLs retrieved 2027-01-01 unless stated. Primary sources: Anthropic launch post (`https://www.anthropic.com/news/claude-opus-5-6`), the Claude Opus 5.6 + Sonnet 5.6 System Card PDF (`https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card`, 23.6 MB, text extracted with PDFKit), Claude Platform docs (`https://docs.claude.com/docs/en/models/opus-5-6/overview`), and Artificial Analysis.

## Official Anthropic numbers for Claude Opus 5.6

### Takeaway
Anthropic released Claude Opus 5.6 on December 21, 2026 and reports it at **65 on the AA Intelligence Index v5.1**, **57.6% on FrontierCode 2.0 Main (Xhigh effort)**, **73.0% on Terminal-Bench 4.1**, **79.3% on Terminal-Bench-Science 0.1**, **89.9% partial / 57.6% strict on OSWorld 2.1 (offline set)**, and **2219 Elo on Harvey LAB 2.0**. Anthropic explicitly **retired SWE-bench and DeepSWE for contamination/memorization** and published **no SWE-bench Verified, SWE-bench Pro, tau-bench/tau2-bench, BrowseComp, ARC-AGI-2, LiveCodeBench or AIME score** for Opus 5.6.

### Cited Findings

Official launch table (Anthropic, Dec 21 2026, "scores are at each model's highest effort setting where reported"; Opus 5.6 column):
- AA Intelligence Index v5.1: **65** — [Anthropic launch post](https://www.anthropic.com/news/claude-opus-5-6); [System Card](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card) Table 8.1.A.
- FrontierCode 2.0 Main: **57.6% at Xhigh effort** (Opus 5.5 47.3%, Fable 5.2 50.2% Xhigh, GPT-6.3 Astra 44.1%, Gemini 4 Neon 46.2% High, Sonnet 5.6 52.1% Xhigh) — [Anthropic launch post](https://www.anthropic.com/news/claude-opus-5-6). System card: 132 tasks, mean@5, run by Cognition; "Claude models were run in Claude Code, and Gemini 4 Neon was run in Antigravity CLI"; Opus 5.6 scored 55.7%–57.6% across the five effort levels; at Xhigh it cost **$3.12/task vs $14.19** for Fable 5.2 (Xhigh) — [System Card §8.4](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card).
- Terminal-Bench 4.1: **73.0%** (Opus 5.5 69.2%, Sonnet 5.6 67.9%, Fable 5.2 68.0%, GPT-6.3 Astra 67.3%, Gemini 4 Neon 65.2%, Helium 60.0%) — [Anthropic launch post](https://www.anthropic.com/news/claude-opus-5-6). System card: 66 tasks, 10 trials/task (660 trials), Max effort, **Claude Code simple harness (`--bare` mode)**, offline web tools, context compaction at ~1M tokens, SE ±1.7 pts; safeguards flagged 15.2% of requests (13.5% of trials), which were passed to a fallback model; 12/66 tasks had full solutions in training data, estimated effect ≤~1 pt — [System Card §8.5](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card).
- Terminal-Bench-Science 0.1: **79.3%** (Opus 5.5 58.7%, Fable 5.2 74.6%, GPT-6.3 Astra 78.9%, Gemini 4 Neon 70.5%) — [Anthropic launch post](https://www.anthropic.com/news/claude-opus-5-6). System card: 70 tasks, 10 trials/task, Max effort, Claude Code `--bare`, no internet, SE ±4.0 pts; safeguards fallback on 6.1% of requests (6.6% of trials) — [System Card §8.6](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card).
- Harvey LAB 2.0 (Elo): **2219** (Opus 5.5 2031, Fable 5.2 2132, GPT-6.3 Astra 1996, Gemini 4 Neon 1719, Sonnet 5.6 2109) — [Anthropic launch post](https://www.anthropic.com/news/claude-opus-5-6).
- AutomationBench 1.5: **63.0%** (Opus 5.5 27.0%, Fable 5.2 45.0%, GPT-6.3 Astra 45.0%, Gemini 4 Neon 71.0% — Gemini leads this row) — [Anthropic launch post](https://www.anthropic.com/news/claude-opus-5-6). System card: Zapier-run, 100 private tasks, pass^5, Max effort, no fallbacks — [System Card §8.14.5](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card).
- HealthBench Professional (AA, raw): **76.7%** (length-adjusted 73.9; Opus 5.5 71.4%, Gemini 4 Neon 75.1%) — [System Card Table 8.1.A](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card).
- BenchCAD 2.1 (with tools): **91.4%** (Opus 5.5 65.3%, Fable 5.2 83.5%, Sonnet 5.6 82.0%) — [Anthropic launch post](https://www.anthropic.com/news/claude-opus-5-6).
- RoboDojo Sim (Anthropic's own runs): **82.2%** (Opus 5.5 39.4%, Fable 5.2 64.9%, GPT-6.3 Astra 75.5%) — [Anthropic launch post](https://www.anthropic.com/news/claude-opus-5-6).
- CVE Rediscovery (safeguards off): **91.2%** (Opus 5.5 81.2%, Mythos 5.2 91.0%) — [Anthropic launch post](https://www.anthropic.com/news/claude-opus-5-6); [System Card §8.19](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card).
- Computational materials science (internal benchmark): **56.6** (Opus 5.5 46.3%, Fable 5.2 54.1%) — [Anthropic launch post](https://www.anthropic.com/news/claude-opus-5-6).

Additional official evals in the system card (not in the launch table):
- **OSWorld 2.1 (offline set, 82 of 108 tasks, Pass@1 over 5 attempts, Max effort): partial score 89.9%, strict pass rate 57.6%.** Opus 5.5: 87.2% / 54.1%; Fable 5.2: 89.6% / 56.3%; Sonnet 5.6: 89.1% / 56.1%. Grading leaks found in ≥22/82 tasks; excluding them drops partial by ~2 pts, strict <1 pt — [System Card §8.13.3](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card). (No OSWorld 2.0 score is published.)
- **ARC-AGI-3** (ARC Prize Foundation): **81.4% Standard harness / 100.0% Provider Adapter harness at Max; 86.6% / 100.0% at Xhigh**; no fallbacks. GPT-6.3 Astra: 83.0% Standard, 100% Provider Adapter at Max — [System Card §8.16](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card).
- **GDPval-AA v2.1 (Elo, Max): 1766** — *behind* Opus 5.5 (1866), Sonnet 5.5 (1838), Fable 5.2 (1833), Sonnet 5.6 (1801); at Xhigh 1717 — [System Card §8.14.3](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card).
- **AA-Briefcase v1.1 (Elo, Max): 1758** — behind Sonnet 5.5 (1804), Opus 5.5 (1789), Fable 5.2 (1776); Xhigh 1702 — [System Card §8.14.4](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card).
- **Humanity's Last Exam Diamond: 78.5% no tools / 90.2% with tools** at Max (Opus 5.5 66.5% / 83.4%; Fable 5.2 79.3% / 88.3% — Fable leads the no-tools row) — [System Card §8.11.1, Table 8.1.A](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card).
- **ArXivMath (Nov 2026, 49 problems, Max, safeguards off): 92.9% no tools / 96.4% with tools** (Opus 5.5 74.0% / 81.6%; Fable 5.2 81.1% / 84.2%; GPT-6.3 Astra 95.9% on MathArena's own leaderboard, different setup) — [System Card §8.8](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card).
- **STEM Professor Bench (internal, 97 problems, Max): 76.6%**, falling to 65.2% with the launch cryptanalysis classifier enabled (Opus 5.5 38.9%, Fable 5.2 44.4%) — [System Card §8.9](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card).
- **ProgramBench (long-context agentic coding, 166 tasks, mini-swe-agent harness): 78.6%** — *below* Opus 5.5 (91.2%) and Fable 5.2 (85.6%); Opus 5.6 ran out of context before submitting on 52% of tasks; when the harness displayed remaining context tokens it scored **95.4%** (Opus 5.5 91.1%) — [System Card §8.10.1](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card).
- **CursorBench 4.1 (Cursor-run, production harness, Max effort): 63.9%** (Fable 5.2 61.3%, Opus 5.5 58.1%); 58.6%–61.0% at other effort levels; in ~5% of Max runs another model stepped in (not counted) — [System Card §8.7](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card).
- WANDR (Perplexity wide-search), Remote Labor Index, Legal Agent Benchmark, Chartography, ERQA are in the system card (§8.11.2, §8.14.1–8.14.2, §8.13.1, §8.13.5) but numbers are only in figures and were not extracted as text.

Explicit retirements / absences:
- "We have retired SWE-bench and DeepSWE due to benchmark contamination and memorization issues." — [System Card Table 8.1.A note](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card).
- No Opus 5.6 scores found for SWE-bench Verified, SWE-bench Pro, Terminal-Bench 2.0/2.1/3.5, tau-bench/tau2-bench, BrowseComp, ARC-AGI-2, LiveCodeBench, AIME, or GPQA/MMMU in the launch post, system card, or docs — [Anthropic launch post](https://www.anthropic.com/news/claude-opus-5-6); [System Card](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card).

### Inferences
- Anthropic's published suite has shifted from SWE-bench/terminal-bench-2-era evals to FrontierCode 2.0, Terminal-Bench 4.1/4.x, Terminal-Bench-Science 0.1, CursorBench 4.1, OSWorld 2.1, ARC-AGI-3 and AA-run knowledge-work evals; legacy benchmark numbers for Opus 5.6 should be treated as unpublished rather than estimated.
- Opus 5.6 is a broad capability gain over Opus 5.5 on coding/science/vision/robotics/legal evals, but Anthropic's own table shows regressions on GDPval-AA, AA-Briefcase and ProgramBench (without context indicator), and a tie/loss to Gemini 4 Neon on AutomationBench 1.5.
- Several official scores include server-side fallback to Opus 5.5 for classifier-flagged requests (TB 4.1: 15.2% of requests) and run with safeguards on; scores with safeguards off (CVE Rediscovery, ArXivMath) can be higher than production behavior.

### Gaps
- Official SWE-bench Verified, SWE-bench Pro, tau-bench/tau2-bench, BrowseComp, ARC-AGI-2, GDPval (original), LiveCodeBench and AIME numbers: not published by Anthropic (retired or absent).
- No official Terminal-Bench 2.x/3.5 number; only 4.1 and Science 0.1.
- WANDR, Remote Labor Index, Legal Agent Benchmark and Chartography numeric values are figure-only in the system card and not captured here.

## Independent benchmark results, leaderboards, and harness/model comparisons for Claude Opus 5.6

### Takeaway
Artificial Analysis independently confirms Opus 5.6 at **65 on Intelligence Index v5.1 (max)**, #1 of 77 models, and reports it #1 on its Terminal-Bench 4.1 run (**73%**, reported elsewhere as 73.7%), FrontierCode-AA 2.0 (**51%**), and AutomationBench-AA (**92%**); on the official Terminal-Bench 4.1 board (tbench.ai, Claude Code harness) Opus 5.6 (max) is **#2 at 70.3%**, behind Copilot Fusion (71.2%), and on AA's Coding Agent Index Claude Code + Opus 5.6 (max) ties for the lead at **60**.

### Cited Findings

Artificial Analysis (independent) — article dated Dec 21, 2026, retrieved 2027-01-01:
- **Intelligence Index v5.1: 65 (max, #1/77), 62 (xhigh), 61 (high), 59 (medium), 59 (low)**; Opus 5.6 (max) +3 vs Fable 5.2 (62) and +10 vs Opus 5.5 (55); Opus 5.6 (low) beats Opus 5.5 (max) 59 vs 55 — [AA article](https://artificialanalysis.ai/articles/claude-opus-5-6-and-sonnet-5-6); [AA model page](https://artificialanalysis.ai/models/claude-opus-5-6); [AA comparison page](https://artificialanalysis.ai/models/comparisons/claude-opus-5-6-vs-reflection-beam).
- AA-run coding/agent evals at max: **Terminal-Bench 4.1 73%** ("beating Kimi K3.1 Pro at 68%"; another AA-derived snapshot lists 73.7% — [BenchGecko](https://benchgecko.ai/benchmark/terminal-bench-4-1), [QAI](https://qai.io/bench/rankings/terminal-bench-4-1)), **FrontierCode-AA 2.0 51%** (Fable 5.2 49%), **AutomationBench-AA 92%** (Gemini 4 Neon 89%), **Terminal-Bench-Science 78%** (+19 vs Opus 5.5, behind GPT-6.3 Astra 83%), **FrontierPhysics 34%** (+10 vs Opus 5.5) — [AA article](https://artificialanalysis.ai/articles/claude-opus-5-6-and-sonnet-5-6).
- AA knowledge work: **AA-Briefcase Elo 1758** (behind Opus 5.5 1789; outside CI), **GDP.pdf 42% all-pass** (Opus 5.5 39%), **AA-Omniscience accuracy 76%, hallucination rate 31%** (down from 50% for Opus 5.5) — [AA article](https://artificialanalysis.ai/articles/claude-opus-5-6-and-sonnet-5-6).
- AA cost/speed on Intelligence Index: **$11.54 per task at max** ($3.48 xhigh, $2.20 high, $1.62 medium, $1.44 low); 200k output tokens/task at max; 27.2 min/task; 122 tok/s output; TTFT 141s; 1M context; default effort **medium** — [AA model page](https://artificialanalysis.ai/models/claude-opus-5-6). Opus 5.6 xhigh is level with Fable 5.2 max at ~10% of cost per task ($3.35 vs $32.63) — [AA article](https://artificialanalysis.ai/articles/claude-opus-5-6-and-sonnet-5-6).

Official Terminal-Bench 4.1 leaderboard (tbench.ai, hosted by Stanford / Harbor / Laude Institute; accessed via mirrors since page is JS-rendered):
- Rank 1 **GitHub Copilot Fusion (max), GitHub Copilot: 71.2% ±2.9, $1,987.33**; rank 2 **Claude Opus 5.6 (max), Claude Code: 70.3% ±2.3, $3,719.35, 4.3B tokens**; rank 3 **Sonnet 5.6 (max), Claude Code: 69.4% ±2.7, $1,671.00**; rank 4 GPT-6.3 Astra (max), Codex: 68.2% ±2.1, $1,653.02; rank 5 Opus 5.5 (max), Claude Code: 65.8%, $4,718.65 — [Snorkel AI leaderboard mirror](https://www.snorkel.ai/leaderboard/terminal-bench); [quidproquo snapshot 2026-12-24](https://www.quidproquo.cc/posts/daily/2026-12-24-benchmark-terminal-bench-claude-5-6-en); [benchlm.ai snapshot 2026-12-29](https://benchlm.ai/benchmarks/terminal-bench-4). Official host: [tbench.ai](https://www.tbench.ai/leaderboard/terminal-bench/4.1) (JS-rendered, numbers taken from mirrors).
- Vals AI's own Terminal-Bench 4.1 harness reportedly has **GPT-6.3 Astra (max) 71.7%, Opus 5.6 (high) 67.2%, Fable 5.2 (high) 66.2%** (Vals AI, dated 22 Dec 2026) — [benchleader.com](https://www.benchleader.com/benchmarks/vals_terminal_bench_41) (secondary; llmbenchmark.ai listed Vals TB4 as "not yet published" on Dec 31, so treat as unconfirmed).
- llm-stats lists Opus 5.6 #1 at 73.0% on Terminal-Bench 4.1 across 15 models — [llm-stats.com](https://llm-stats.com/benchmarks/terminal-bench-4.1).

Coding Agent Index / harness comparisons (Artificial Analysis):
- **Claude Code + Opus 5.6 (max): 60 on AA Coding Agent Index**, $10.92/task, 1.1 h/task; **Claude Code + Opus 5.6 (high): 59, $2.06/task, 18.2 min**; Claude Code + Sonnet 5.6 (high) 54, $1.00; median coding agent 52 — [AA Claude Code page](https://artificialanalysis.ai/agents/coding-agents/claude-code); [TrustTheBench, 26 Dec 2026](https://www.trustthebench.com/news/mistral-vibe-harness-mistral-5-nano-coding-index).
- AA: Opus 5.6 (max) in Claude Code scores 60, ahead of Gemini 4 Neon (xhigh) in Antigravity CLI at 59, and 2 points above Opus 5.5 (max); three-way tie for #1 with GitHub Copilot Fusion and Perplexity CLI on AA Coding Agent Index — [AA article](https://artificialanalysis.ai/articles/claude-opus-5-6-and-sonnet-5-6); [quidproquo 2026-12-24](https://www.quidproquo.cc/posts/daily/2026-12-24-benchmark-terminal-bench-claude-5-6-en).
- Harness/protocol dispersion on the same benchmark (Terminal-Bench 4.1): Anthropic Claude Code `--bare` **73.0%**; official tbench board Claude Code **70.3%**; AA standardized harness **73% (73.7%)**; Vals AI **67.2%** (high, unconfirmed). The different boards are not interchangeable — [System Card §8.5](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card); [Snorkel mirror](https://www.snorkel.ai/leaderboard/terminal-bench); [AA article](https://artificialanalysis.ai/articles/claude-opus-5-6-and-sonnet-5-6); [benchleader.com](https://www.benchleader.com/benchmarks/vals_terminal_bench_41).
- FrontierCode 2.0 harnesses differed by model (Claude in Claude Code, Gemini in Antigravity CLI) and was run by Cognition — [System Card §8.4](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card).
- ProgramBench result flipped from 78.6% to 95.4% purely by adding remaining-context display to the harness — [System Card §8.10.1](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card).

Independent secondary aggregators (llmbenchmark.ai, Dec 31 2026 snapshot; not primary evals):
- LLMBenchmark Index **88.9 ±4.0, #2 of 125**; Coding Index 87.5 (#2 of 106); Agentic 87.0 (#1 of 36); Reasoning 93.8 (#5 of 129); Knowledge 97.2 (#2 of 80); **LiveBench coding 88.5%**; **LMArena WebDev 1914 Elo**; LMArena Text 1468 Elo; Design Arena websites 1370; **SWE-bench Verified (Vals AI): not measured**; LiveCodeBench (Vals AI): not measured; Terminal-Bench 4 (Vals AI): "not yet published" — [llmbenchmark.ai](https://llmbenchmark.ai/models/claude-opus-5-6).
- Also cited there: Vibe Code Bench (Vals AI) 80.5% (OpenHands), SWE-bench Multimodal (Vals AI) 61.7%, SkillsBench (Vals AI) 61.1%, ALE-Bench 2911.1, LMArena WebDev React 1966 / HTML 1946 — [llmbenchmark.ai comparisons](https://llmbenchmark.ai/compare/claude-opus-5-6-vs-glm-5-3).
- LiveBench 2.0 Coding reported as Opus 5.6 88.5% (#2) and Sonnet 5.6 88.1% (#3) — [quidproquo 2026-12-24](https://www.quidproquo.cc/posts/daily/2026-12-24-benchmark-terminal-bench-claude-5-6-en) (secondary).

Direct model comparisons (official Anthropic table, [launch post](https://www.anthropic.com/news/claude-opus-5-6) / [System Card Table 8.1.A](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card)):
| Benchmark | Opus 5.6 | Opus 5.5 | Fable 5.2 | GPT-6.3 Astra | Gemini 4 Neon |
|---|---|---|---|---|---|
| AA Intelligence Index v5.1 | 65 | 55 | 62 | 61 | 59 |
| FrontierCode 2.0 | 57.6% (Xhigh) | 47.3% | 50.2% (Xhigh) | 44.1% | 46.2% (High) |
| Terminal-Bench 4.1 | 73.0% | 69.2% | 68.0% | 67.3% | 65.2% |
| Terminal-Bench-Science 0.1 | 79.3% | 58.7% | 74.6% | 78.9% | 70.5% |
| OSWorld 2.1 partial | 89.9% | 87.2% | 89.6% | 87.4%* | 87.8%* |
| Harvey LAB 2.0 (Elo) | 2219 | 2031 | 2132 | 1996 | 1719 |
| GDPval-AA v2.1 (Elo) | 1766 | 1866 | 1833 | – | – |
| AA-Briefcase v1.1 (Elo) | 1758 | 1789 | 1776 | 1751 | 1692 |
| AutomationBench 1.5 | 63.0% | 27.0% | 45.0% | 45.0% | 71.0% |
| HealthBench Pro (raw) | 76.7% | 71.4% | 71.1% | 72.0% | 75.1% |
| HLE-Diamond (no tools / tools) | 78.5% / 90.2% | 66.5% / 83.4% | 79.3% / 88.3% | 73.9%† (no tools) | 71.3%† (no tools) |
*Anthropic's own runs of competitor models. †AA runs.

Other third-party/industry comparisons:
- CursorBench 4.1 (Cursor's own run): Opus 5.6 63.9% max vs Fable 5.2 61.3% vs Opus 5.5 58.1% — [System Card §8.7](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card).
- DataCamp comparison vs GPT-6.3 Astra: Terminal-Bench 4.1 73.0% vs 67.3%, FrontierCode 2.0 57.6% vs 44.1%, AA Index 65 vs 61, price $4/$20 vs $8/$40, cost per AA task $11.56 vs $8.06 — [DataCamp](https://www.datacamp.com/ro/blog/claude-opus-5-6-vs-gpt-6-3-astra).
- Early tester quotes in the launch post: Tenable found Opus 5.6 found 75.4% of known vulnerabilities vs 46% for Opus 5.5; JetBrains internal Q&A benchmark 217/220 vs 192 — [Anthropic launch post](https://www.anthropic.com/news/claude-opus-5-6) (vendor-published, unaudited).

### Inferences
- Independent runs corroborate Anthropic's coding lead on Terminal-Bench 4.1 and AA's coding index, but the exact numbers vary by board and harness (67%–74% for Opus 5.6 on Terminal-Bench 4.1), so comparisons must cite the board/harness.
- The official tbench.ai board (Claude Code, 70.3%) puts Opus 5.6 behind GitHub Copilot Fusion (71.2%) within overlapping confidence intervals (±2.9 / ±2.3), while AA's standardized harness and Anthropic's own run both show ~73%.
- Opus 5.6 does not lead everywhere: Gemini 4 Neon leads AutomationBench 1.5 (71% vs 63%) and GPT-6.3 Astra leads AA-run Terminal-Bench-Science (83% vs 78%) and FrontierPhysics; Opus 5.5 scores higher on GDPval-AA, AA-Briefcase and ProgramBench.

### Gaps
- No independent SWE-bench Verified, SWE-bench Pro (Scale AI), SWE-bench Multimodal primary-leaderboard entry, ARC-AGI-2, tau2-bench, BrowseComp, AIME or LiveCodeBench score for Opus 5.6 found on primary evaluation sites. Scale's SWE-Bench Pro V2 leaderboard snapshot (Nov 2026) does not list Opus 5.6 — [labs.scale.com PDF](https://labs.scale.com/api/pdf/leaderboard/swe_bench_pro_public_v2); [benchleader](https://www.benchleader.com/benchmarks/scale_swe_bench_pro_v2).
- SWE-Bench-ProMax V2.0.1: an unverified YouTube/Threads claim says Opus 5.6 (xhigh, mini-swe-agent) ranks #1 at **37.92%** ($4.82/task; DeepSeek V4.1 Flash high 35.83%) — [YouTube](https://www.youtube.com/watch?v=30UWUJ8jsZ4); a Threads post gives 35.0% in Claude Code; an AI Wiki V2 table omits Opus 5.6 entirely (top: DeepSeek-V4.1-Flash-1214 31.3%) — [AI Wiki](https://aiwiki.ai/wiki/swe_bench_promax). Treat as **UNKNOWN/unverified**; no primary leaderboard page captured.
- Terminal-Bench 2.0/2.1/3.5 and legacy OSWorld 2.0 numbers for Opus 5.6 not found (Vals AI TB 2.1: "not measured" per [llmbenchmark.ai](https://llmbenchmark.ai/compare/claude-opus-5-6-vs-nvidia-nemotron-3-5-lightning)).
- Vals AI Terminal-Bench 4.1 figure (67.2%) conflicts with llmbenchmark.ai saying Vals TB4 is "not yet published"; only a secondary aggregator carried it.
- Artificial Analysis Coding Agent Index scores for Opus 5.6 in non-Claude-Code harnesses (Codex CLI, Cursor CLI, OpenHands, etc.) were not found.

## Pricing, context window, release date, and reasoning/effort modes for Claude Opus 5.6

### Takeaway
Claude Opus 5.6 launched **December 21, 2026** at **$4/$20 per million input/output tokens** (unchanged from Opus 5.5), with a **1M-token context window, 128K max output, knowledge cutoff Oct 2026, adaptive thinking always on, five effort levels (low/medium/high/xhigh/max), default effort medium**.

### Cited Findings
- Release date **December 21, 2026**; model ID `claude-opus-5-6`; available on Claude Platform, AWS Bedrock, Google Cloud, Microsoft Foundry — [Anthropic launch post](https://www.anthropic.com/news/claude-opus-5-6); [docs model page](https://docs.claude.com/docs/en/models/opus-5-6/overview).
- Pricing: **$4/MTok input, $20/MTok output**; 5-minute cache write **$5/MTok**, 1-hour cache write **$8/MTok**, cache read **$0.20/MTok**; Batch API 50% discount — [docs model page](https://docs.claude.com/docs/en/models/opus-5-6/overview); [Anthropic launch post](https://www.anthropic.com/news/claude-opus-5-6). AA lists cache read/write $0.20/$5 for the 5-minute TTL — [AA article](https://artificialanalysis.ai/articles/claude-opus-5-6-and-sonnet-5-6).
- **Fast mode**: available on Google Cloud for Opus 5.6 (coming soon to native Claude Platform), up to 2.5x speed, **$8/MTok input / $40/MTok output** — [Anthropic launch post](https://www.anthropic.com/news/claude-opus-5-6); [Anthropic Opus page](https://www.anthropic.com/claude/opus).
- US-only inference priced at 1.1x input and output — [Anthropic Opus page](https://www.anthropic.com/claude/opus).
- Context window **1M tokens**, max output **128K tokens**, input text+images → text, reliable knowledge cutoff and training data cutoff **Oct 2026**, comparative latency "Moderate" — [docs model page](https://docs.claude.com/docs/en/models/opus-5-6/overview). AA confirms 1M context with image+text input — [AA article](https://artificialanalysis.ai/articles/claude-opus-5-6-and-sonnet-5-6).
- Thinking: **adaptive, always on**; "requests that turn it off will return an error"; uses **preserved thinking** and supports **summarized thinking** — [docs model page](https://docs.claude.com/docs/en/models/opus-5-6/overview); [Anthropic launch post](https://www.anthropic.com/news/claude-opus-5-6).
- Effort: **default effort medium**; five effort levels **low, medium, high, xhigh, max**; AA ran Intelligence Index at all five with Anthropic's default fallback enabled — [docs model page](https://docs.claude.com/docs/en/models/opus-5-6/overview); [AA article](https://artificialanalysis.ai/articles/claude-opus-5-6-and-sonnet-5-6). AA Intelligence Index by effort: 65 max / 62 xhigh / 61 high / 59 medium / 59 low — [AA model page](https://artificialanalysis.ai/models/claude-opus-5-6).
- Data retention: **30-day data retention required** unless eligible for zero data retention; API request without it returns 400 — [docs model page](https://docs.claude.com/docs/en/models/opus-5-6/overview); [Anthropic launch post](https://www.anthropic.com/news/claude-opus-5-6).
- Launch-day details: Opus 5.6 on Pro, Max, Ultra, Team plans (Enterprise after admin enables); Sonnet 5.6 becomes Free-plan default; up to 2x usage limits Dec 21–Jan 3 PT; one banked usage reset by Dec 24 — [Anthropic launch post](https://www.anthropic.com/news/claude-opus-5-6).
- Safeguards at launch redirect requests to Opus 5.5 for biology, cybersecurity, cryptography/number theory, and LLM-pretraining research (Opus 5.6 only, <0.1% of sessions estimated); launch was delayed to strengthen safeguards; cyber/biology classifiers existed on earlier models — [Anthropic launch post](https://www.anthropic.com/news/claude-opus-5-6).
- Anthropic product page describes Opus 5.6 as "Hybrid reasoning model built for serious coding and AI agents, featuring a 1M context window" — [Anthropic Opus page](https://www.anthropic.com/claude/opus).

### Inferences
- Five effort levels are exposed via the API `effort` parameter; the benchmark table's per-model "highest effort setting" means Max for Opus 5.6 except FrontierCode 2.0, which used Xhigh (best-scoring setting for Opus 5.6).
- Because thinking is always on, "non-thinking" comparisons with older Claude models or other vendors need effort=low instead.

### Gaps
- Exact thinking/effort behavior inside Claude Code vs API default in the launch-day Claude Code release was not verified from primary docs (Claude Code defaults not fetched).
- Whether the five effort levels map identically on Bedrock/Google Cloud/Foundry was not checked.
