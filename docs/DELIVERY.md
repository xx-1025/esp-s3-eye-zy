# 合并成果包（课程考核归档）

按《AI交互原型与用户体验设计》V2.1 课程标准第八节与授课计划 `#plan-h16`/`#plan-h17` 组织：**一套成果包，个人证据可定位**。本文件是顶层索引，不替代 [`ACCEPTANCE.md`](ACCEPTANCE.md) 的独立验收与 [`WEEKLY.md`](WEEKLY.md) 的逐周对照。

---

## 一、成果包清单

| 类别 | 路径 | 说明 |
|---|---|---|
| 持续演进工程 | [`week1-imu/`](../week1-imu/)、[`ego-link/`](../ego-link/) | 板端 + 服务端 + Web；两者独立运行，端口均 8080，不要同时启动 |
| 版本与部署说明 | [`README.md`](../README.md)、[`week1-imu/docs/FLASH.md`](../week1-imu/docs/FLASH.md)、[`ego-link/README.md`](../ego-link/README.md) | 烧录、配网、启动与冒烟命令 |
| 接口与状态说明 | [`ego-link/server/server.js`](../ego-link/server/server.js)、[`ego-link/server/logic.js`](../ego-link/server/logic.js) | 21 个 HTTP 接口、状态机、数据契约（live/replay/synthetic） |
| 合并测试报告 | [`ACCEPTANCE.md`](ACCEPTANCE.md) + 本文件 | 自评 98/100，含证据、扣分点与边界 |
| 逐周对照 | [`WEEKLY.md`](WEEKLY.md) | 18 周要求 ↔ 代码路径 ↔ 验证状态 |
| 原始测试记录 | [`ego-link/server/data/test_records.json`](../ego-link/server/data/test_records.json)（56 条）、`test_runs.json`（4 轮） | 保留失败样本，不补造；每次复测追加，实时值以 `metrics.mjs` 为准 |
| 指标计算脚本 | [`ego-link/tools/metrics.mjs`](../ego-link/tools/metrics.mjs) | 从原始记录计算，未测项标 `not_measured` |

---

## 二、考核项证据映射（P1–P4 / O1–O2 / C1）

| 评价项 | 权重 | 对应证据 |
|---|---|---|
| **P1** 基础闭环与语言/语音实现（1–6周） | 20% | [`week1-imu/`](../week1-imu/) 真实 IMU 28/28；`ego-link` T01a–T06 测试记录；服务端任务状态机、规则受限工具、语音会话与 409 迟到隔离 |
| **P2** 视觉与多源交互实现（7–12周） | 20% | T03–T08 测试记录；`/api/images`、`/api/inferences`、`/api/prompts`、`/api/context`、`/api/states`、`/api/preferences`；T08 偏好 bug 修复前后对照 |
| **P3** 协同联调与异常恢复（13–15周） | 15% | `/api/capabilities`、`/api/network/events`、`/api/robustness/check`；固件 Preferences 离线缓存与 `expires_at` 二次拦截；T09–T11 |
| **P4** 测试、迭代与工程记录（全学期） | 15% | 56 条 `test_records.json` + 4 轮 `test_runs.json` + `metrics.mjs`；Git 提交历史；遗留失败样本 1 条（T08 修复前） |
| **O1** 最终可运行原型（18周） | 15% | 两个项目均可独立启动并通过冒烟；板端联网上报由用户本人实测确认通过 |
| **O2** 验证报告与个人迁移（16–18周） | 5% | 本报告 + `ACCEPTANCE.md` + `WEEKLY.md`；个人迁移填在下节，**当前待填** |
| **C1** 个人解释、修改与复盘（17–18周） | 10% | 现场解释与小修改题目见第四节，**当前待现场填写** |

---

## 三、指标计算（课程标准第九节口径）

运行 `cd ego-link && node tools/metrics.mjs` 可复算，以下为当前原始记录结果：

| 指标 | 结果 | 计算口径 |
|---|---|---|
| 任务完成率（自动化用例） | **55/56 = 98.21%** | 通过次数 / 实际尝试次数，保留 1 条失败（T08 修复前）；随复测轮次增长，实时值以 `node tools/metrics.mjs` 为准 |
| 用例覆盖 | T01a–T12 共 14 项 | 每用例 4 轮独立运行，最近一轮 14/14 全过 |
| 响应时间 | `not_measured` | 原始记录无「输入结束→首次反馈 / 完成 / 取消→停止」时间戳；**不填示范值**，需同一时钟实测补录 |
| 误触发与重复提醒次数 | `not_measured` | 需在固定事件序列上统计误触发/漏触发/重复提醒，注明序列与运行时长 |
| 两轮同伴测试对照 | `not_measured`（真人样本 0） | `test_runs.json` 4 轮均为 `AUTOMATED-SELFTEST`，明确不计入同伴测试 |
| 前后比较 | 仅 T08 修复前后 | 修复前失败 1 条、修复后通过；第9/16周同类任务对照待补 |

> 按课程口径 `not_measured` / `not_verified` 不折算为通过。本项目不把自动化脚本自检冒充真人任务测试，也不把示范数值冒充响应时间预算。

---

## 四、个人模块迁移与现场验收（第17–18周，待填）

**迁移要求**：从 `ego-link` 选取一个可运行交互模块迁移到个人项目，替换一个输入、模型结果或反馈场景，运行核心用例并留修改前后对照。

候选模块（按已有代码可直接迁移）：
1. 受限工具意图解析与澄清（`server/logic.js`）
2. 语音会话取消与迟到结果 409 隔离（`server/server.js`）
3. 显式偏好与可回退主动提醒（`shouldPrompt` + `/api/preferences`）
4. 命令有效期与重复/乱序/过期拦截（`/api/robustness/check` + 固件 `expires_at`）

**个人迁移记录表**（提交时填写）：

| 字段 | 内容 |
|---|---|
| 迁移模块 | 待填 |
| 目标项目与替换场景 | 待填 |
| 修改前后对照（原始记录路径） | 待填 |
| 回归用例结果 | 待填 |
| 个人贡献说明 | 待填 |

**C1 现场解释与小修改题目**（建议）：
- 解释输入—状态—输出链路：从 `POST /api/tasks` 到板端回执，说明「服务器受理」为何不等于「设备完成」；
- 定位一项失败：以 T08 原始失败记录为例，说明根因（偏好取首条 default）与修复方式；
- 现场小修改：给 `/api/prompts` 增加一条冷却规则，或在固件中修改 `expires_at` 的有效期判定并复测。

---

## 五、安全、诚信与 AI 辅助使用说明

- **数据最小化**：仅采集温度、触摸/IMU 等教学测试数据；无真实行踪、面孔、健康判断；仓库不含密钥、服务器口令与真实敏感数据。
- **来源诚实**：`source_type=live/replay/synthetic` 分离，脚本自检写 `synthetic`，自动化用户测试写 `AUTOMATED-SELFTEST`，不冒充真人样本；模型分数不写成正确率。
- **实体反馈边界**：教学白名单设备，LED/蜂鸣限幅，提供人工中断；无需拨打真实紧急电话。
- **AI 辅助开发**：本项目借助开发智能体完成代码编写、编译排错与文档整理；关键生成部分经人工审阅、小步验证与实测复现（见 `ACCEPTANCE.md` 与 Git 提交历史）。复用既有 Week1 项目的部分如实保留原目录与提交历史。
- **证据来源标注**：Ego Link 板端配网与 `live` 上报由用户本人在有 WiFi 环境实测确认；归档评审机器无无线网卡未当场复现，已在 `ACCEPTANCE.md` 中标明，不伪造成评审人复现。

---

## 六、未完成与补验清单

| 项 | 状态 | 补验方式 |
|---|---|---|
| 真实 ASR/TTS、真实视觉模型推理 | 未验证 | 接入授权服务/教师基线，留输入—输出与运行位置记录 |
| 真人同伴测试（第9/16周，每轮 3–5 人） | 未验证 | 用 `POST /api/test-runs` 记录匿名编号、版本、任务、成功/失败、用时、帮助次数与原话摘要 |
| 响应时间与误触发统计 | 未测量 | 同一时钟打时间戳，按 `metrics.mjs` 口径补录 |
| 目标端本地推理接入 | 未验证 | 由端侧课提供保底参考运行包，留至少一条目标端真实推理记录 |
| 个人项目迁移增量与 C1 现场记录 | 待填 | 按第四节表格现场填写 |
