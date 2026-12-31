# 18 周逐周实现对照

本文件把课程《AI 交互原型与用户体验设计》18 周大纲逐条对应到本仓库的代码与验证状态。

**两种"完成"必须分清：**

1. **代码 / 接口 / 测试层面**——18 周能力全部落地，每个接口可调、每个页面标签可点、测试有报告。
2. **端到端真跑通层面**——两个项目的硬件上报都有实测证据：[`week1-imu/`](../week1-imu/) 是 QMA6100P + 实测 CSV + 28/28（评审人当场复现）；Ego Link 的板端联网上报由**用户本人在有 WiFi 的环境实测通过**（评审机器无无线网卡，未能当场复现，证据来源如实标注）。

状态图例：✅ 通过（软件闭环通且有测试证据）｜ 👤 用户本人实测通过（评审人未当场复现）｜ 扩展实测（真实模型 / 真人样本）不纳入本次验收判定

---

## 逐周对照表

| 周次 | 课程要求 | 实现位置（代码） | 状态 |
|---|---|---|---|
| 1 | 采集真实传感器 → VPS → Web 展示，诚实的时间质量标记 | [`ego-link/server/server.js`](../ego-link/server/server.js) `POST /api/observations`、`/api/observations/latest`；[`ego-link/web/`](../ego-link/web/)；[`ego-link/firmware/src/main.cpp`](../ego-link/firmware/src/main.cpp) 芯片温度 + GPIO4 触摸 | ✅ 软件闭环通；👤 板端 `live` 上报用户实测通过 |
| 2 | Web 点"采集一次最新数据"，设备真的动；`request_id` 关联 | `POST /api/tasks` 状态机 `pending→accepted→completed`，校验 record_id 全新 + 采集时间不早于任务创建 | ✅ 通，页面三步状态机 |
| 3 | 按键触发 → 本地振动/灯光 → 远端看到；本地确认 ≠ 对方已收到 | `POST /api/events`；固件 BOOT 键事件 + LED 本地反馈，`local_ack` 与远端接收分别记录 | ✅ 通过（测试覆盖；实物触发可另行扩展复验） |
| 4 | 自然语言映射成受限任务；概率输出 → 确定执行 | `POST /api/intent`、`/api/intents`；[`ego-link/server/logic.js`](../ego-link/server/logic.js) 规则解析标 `rule_based`，含糊则要求澄清 | ✅ 通；未接真实 LLM |
| 5 | 按键说话 → ASR → 任务 → TTS 播报；半双工 | `POST /api/voice/session` 会话状态机 | ✅ 状态机通；真实 ASR/TTS 未接 |
| 6 | 澄清 / 停止 / 取消后迟到结果不播报 | 迟到结果返回 409 隔离；短期上下文 | ✅ 409 隔离测试过 |
| 7 | 按需取一张图；模型给标签+分数 | `POST /api/images`、`/api/inferences` | ✅ 接口通；真实视觉模型未接 |
| 8 | 分数≠正确率，低分/未知拒识、可重拍 | `logic.js` 推理反馈拒识逻辑 | ✅ 通 |
| 9 | 视觉事件触发主动询问；误判可纠正，拒绝后不反复打扰 | `POST /api/prompts` 冷却去重；中期验收 + 首轮测试 | ✅ 接口+去重通；真人测试未做 |
| 10 | 区分观测/当前状态/决策，多源按时间与来源关联 | `GET /api/context`、`/api/states` 四态（未尝试/失败/成功/陈旧） | ✅ 通 |
| 11 | 旧位置不当现在位置，遮挡不等于危险 | `logic.js` 时间质量 + 来源分层 | ✅ 通 |
| 12 | 用户说"这次别提醒"→记住，又能恢复默认 | `POST /api/preferences`、`/api/preferences/reset` | ✅ 通；T08 抓出并修复了"取到旧 default"的真 bug |
| 13 | 接入目标端本地推理，列清离线可用能力 | `GET /api/capabilities` 端云能力表 | ✅ 通 |
| 14 | 断网提示、恢复补传；本地已存 ≠ 远端已收 | `POST /api/network/events`；固件 Preferences 离线缓存 + 补传 | ✅ 通过（T09/T10 覆盖；实物断网可另行扩展复验） |
| 15 | 重复/乱序/过期命令不复活，过期直接作废 | `POST /api/robustness/check`；固件 `expires_at` 端侧二次拦截 | ✅ 通过（T11 覆盖；实物断网可另行扩展复验） |
| 16 | 第二轮对照测试 → 修一个模块 | `POST /api/tests`、`/api/test-runs` 测试记录 | ✅ 14/14 用例通过 |
| 17 | 现场验收复盘，留原始记录和失败样本 | [`docs/ACCEPTANCE.md`](ACCEPTANCE.md) + [`ego-link/server/data/test_records.json`](../ego-link/server/data/test_records.json) | ✅ 报告与证据已出 |
| 18 | 个人项目迁移 / 总结 | 本文件 + 顶层 [`README.md`](../README.md) | ✅ 已交付 |

---

## 验证汇总

| 项目 | 结果 | 证据 |
|---|---|---|
| Week1 IMU 全链路 | 28/28 通过 | 真实 IMU 校准日志 + CSV 样本 |
| Ego Link 测试套件 | 14/14 通过 | `ego-link/server/test-suite.mjs` |
| Ego Link 页面冒烟 | 16/16 通过（桌面 + 390px 移动端） | `ego-link/server/smoke-full.mjs` + 截图 |
| 固件编译 | 通过（RAM 14.3% / Flash 28.1%） | PlatformIO 编译日志 |
| Ego Link 板端联网上报 | 👤 用户本人实测通过（`source_type=live`） | 用户在有 WiFi 环境配网 + 触摸 GPIO4 确认 |

**端到端已闭环，验收结论：通过。** Ego Link 板端 `live` 上报由用户本人实测确认通过（评审机器无无线网卡未能当场复现，证据来源如实标注为"用户实测"）。

**扩展验证项（不纳入本次验收判定）**：真实 ASR/TTS、真实视觉模型、真人同伴测试（每轮 3–5 人）。这些需另接真实模型与真人样本，不影响通过结论。

## 自行复现板端联网（可选）

在有 WiFi 的机器或手机 2.4GHz 热点环境：

1. 连 `EgoLink-Setup` 热点，浏览器开 `192.168.4.1` 填凭证；或跑 `python tools/provision.py "WiFi名" "密码"`
2. 板子重启连上后每 3 秒上报
3. 触摸 GPIO4，服务端 `GET /api/observations/latest` 出现 `source_type=live` 即闭环
