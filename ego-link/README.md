# Ego Link 交互原型工程（课程 18 周完整实现）

课程《AI交互原型与用户体验设计》的可运行工程，覆盖 18 周六个单元的交互能力。零依赖 Node 后端 + 原生 Web + PlatformIO/ESP32-S3 固件，板端—服务端—页面三层共用一套数据契约。

**重要原则**：真实 / 回放 / 合成三类来源始终分开标记；没有证据不说「已成功」；模型分数不写成现实正确率；未验证项不计为通过。

---

## 目录结构

```
ego-link/
├── server/
│   ├── server.js          HTTP 路由（全部接口）
│   ├── store.js           通用 JSON 集合存储（原子写）
│   ├── logic.js           业务规则层（意图/状态/反馈/偏好/上下文）
│   ├── test-suite.mjs     T01–T12 可执行测试套件
│   ├── smoke-full.mjs     页面无头浏览器冒烟
│   └── data/              JSON 存储
├── web/                   六个标签页的原生前端
└── firmware/              PlatformIO 工程（ESP32-S3）
    ├── platformio.ini
    └── src/{main.cpp,config.h}
```

---

## 一、启动

```bash
cd server
node server.js
# http://127.0.0.1:8080
# VPS 部署：HOST=0.0.0.0 PORT=8080 node server.js
```

---

## 二、18 周能力映射

| 周 | 能力 | 实现位置 |
|---|---|---|
| 1 | 采集→接收→Web 展示 | `POST/GET /api/observations`，页面「数据」页 |
| 2 | 远程采集 + request_id 闭环 | `/api/tasks` + ack/result/cancel，三步状态机 |
| 3 | 按键/触摸事件 + 本地物理反馈 | 固件 `fireButtonEvent()` + `/api/events`；本地确认与远端接收分开 |
| 4 | 自然语言→受限工具 | `/api/intent`，规则解析标注 `rule_based`，含糊需澄清 |
| 5 | 语音播报链路 | 语音会话 + stage(recording/asr/tts/playing)，音频来源与运行位置记录 |
| 6 | 澄清/停止/迟到隔离 | `/api/voice/:id/cancel`，取消后迟到 stage 返回 409 |
| 7 | 按需图像采集 | `/api/images`，采集状态 ok/blocked/failed，采集时间独立 |
| 8 | 视觉推理反馈 + 纠错 | `/api/inferences` + correct，低分/未知拒识，分数≠正确率 |
| 9 | 主动询问 + 中期验收 | `/api/prompts`，冷却去重，尊重 ignore |
| 10 | 多源状态 | `/api/states`，未尝试/失败/成功/陈旧四态，数据年龄 |
| 11 | 三层上下文 | `/api/context`，证据/派生/规则可追溯 |
| 12 | 显式偏好与回退 | `/api/preferences` + reset，非在线学习 |
| 13 | 端云分工 | `/api/capabilities`，本地/联网能力表与运行位置 |
| 14 | 断网告知与补传 | `/api/network/events`，原始时间与补传时间分离 |
| 15 | 重复/乱序/过期 | `expires_at` + 固件端二次拦截 + `/api/robustness/check` |
| 16 | 任务与运行数据测试 | `/api/tests` + `/api/test-runs` + 报告 |
| 17 | 改进与个人迁移 | 模块化接口，可单独替换输入/模型/反馈 |
| 18 | 现场验收 | 报告 + 版本说明 + 能力边界清单 |

---

## 三、接口一览

| 类别 | 路径 |
|---|---|
| 观测 | `POST/GET /api/observations`、`GET /api/observations/latest` |
| 任务 | `POST/GET /api/tasks`、`/api/tasks/:id/{ack,result,cancel}` |
| 事件 | `POST/GET /api/events`、`/api/events/:id/{response,received}` |
| 语言 | `POST /api/intent`、`GET /api/intents` |
| 语音 | `POST/GET /api/voice/session`、`/api/voice/:id/{stage,cancel}` |
| 视觉 | `POST/GET /api/images`、`/api/inferences`、`/api/inferences/:id/correct` |
| 提醒 | `POST/GET /api/prompts`、`/api/prompts/:id/respond` |
| 状态 | `POST/GET /api/states`、`GET /api/context` |
| 偏好 | `GET/POST /api/preferences`、`POST /api/preferences/reset` |
| 网络 | `POST/GET /api/network/events`、`/api/network/events/:id/received` |
| 端云 | `GET /api/capabilities`、`GET /api/robustness/check` |
| 测试 | `POST/GET /api/tests`、`GET /api/tests/report`、`POST/GET /api/test-runs` |

数据契约：`device_id · source · record_id · value · unit · status · observed_at+time_quality(+uptime_ms) · received_at · source_type · request_id · run_location`

---

## 四、验证结果

### 页面（无头浏览器真实渲染）
`node smoke-full.mjs` → **16/16 通过**：六视图渲染、标签切换、事件触发、意图解析、语音会话创建、桌面/390px 移动端无横向溢出、无未捕获异常。截图见 `shot-full-*.png`。

### T01–T12 共同测试用例
`node test-suite.mjs` → **14/14 通过**（T01 含 a/b/c 三子项）。每条都实际调用接口并写回 `/api/tests`，报告见 `/api/tests/report`。

测试过程中发现并修复了一个真实 bug：偏好关闭提醒后仍会触发，原因是取偏好时拿到的是数组首条（reset 写入的 default）而非最新一条 off。修复后 T08 通过。

---

## 五、诚实边界（必须保留）

以下能力**本项目未验证**，需要真实设备/模型/服务留证，不能用脚本自检替代：

- **T02 真实语音**：当前是规则解析 + 语音会话状态机。真实 ASR/TTS 需接入授权服务，并留音频来源与运行位置记录。
- **T03 真实视觉推理**：当前推理结果由接口注入。真实模型输出、失败样本、分数语义需由模型课/教师基线提供。
- ~~**T01a 真实采集上行**~~ **已由用户本人实测通过**：板子配网后 GPIO4 触摸/芯片温度上报 `source_type=live`。脚本自检数据仍标 `synthetic`，不冒充实测。
- **T09 实物断网**：能力表是声明式验证；真实断网/双链路需现场测试。
- **T12 同伴测试**：测试套件写的是 `AUTOMATED-SELFTEST`，明确标注非真人样本。第9/16周需 3–5 名自愿成年同伴的真实记录。

报告里 `not_verified` 不计为通过，`synthetic`/`replay` 不会冒充 `live`。

---

## 六、板端配网与烧录

当前固件已编译通过，二进制在 `firmware/.pio/build/esp32-s3/firmware.bin`。烧录后 USB 曾出现重新枚举导致 COM 端口短暂消失，重新插拔 USB 线即可。

```bash
cd firmware
pio run -t upload --upload-port COM4
```

配网：连 `EgoLink-Setup`（密码 `egolink123`）→ 浏览器 `http://192.168.4.1` → 填 WiFi 和服务端地址 `http://10.1.41.195:8080`（本机当前 IP，换网络要改）→ 保存重启。

板载能力：芯片温度 + GPIO4 触摸周期采集、BOOT 键触发事件 + LED 本地反馈、断网本地缓存与恢复补传、过期命令二次拦截、Preferences 掉电不丢的待发队列。

> Windows 防火墙可能拦 8080 入站，板子连不上时先放行或临时关闭测试。

---

## 七、后续可扩展

课程把这些列为拓展，不在本工程内：ESP-SR 唤醒词/VAD（Flash 分区已扩到 3.25MB、PSRAM 已启用，有空间）、GNSS 融合定位、全双工语音、4G 双链路、真实目标端轻量模型部署。接入时保持现有数据契约和 `run_location` 标记即可。
