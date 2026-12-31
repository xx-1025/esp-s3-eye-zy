# ESP32-S3-EYE · 从真实传感采集到 AI 交互闭环

这个仓库是课程《AI 交互原型与用户体验设计》的工程实现，包含**两个可独立运行的项目**，共用同一块 ESP32-S3 开发板。两者是递进关系：Week1 解决「真实数据从哪来、怎么证明是真的」，Ego Link 解决「数据之上如何构成完整的交互闭环与体验证据」。

| 项目 | 目录 | 解决什么 | 硬件验证状态 |
|---|---|---|---|
| **Week1 · IMU 采集链路** | [`week1-imu/`](week1-imu/) | 真实 IMU → 时间戳 → WiFi 上传 → 服务端落盘 → 网页展示 | ✅ **真实板卡跑通**，有实测校准日志与 CSV 样本 |
| **Ego Link · 18 周交互工程** | [`ego-link/`](ego-link/) | 在采集链路上叠加命令闭环、语言/语音、视觉、状态、偏好、断网恢复、测试取证 | ✅ **服务端/页面/固件编译 + 板端配网上报均已通过**（板端联网由用户本人实测确认） |

> 诚实标注贯穿两个项目：真实 / 回放 / 合成三类来源分开记；模型分数不写成现实正确率；证据来源如实标注（板端联网由用户实测确认），扩展验证项不纳入本次验收判定。

---

## 为什么是两个项目

- `week1-imu/` 是**先做出来的**、已经在真实硬件上跑通的最小系统：开机扫描 I2C、自动识别 6 类 IMU、静止自动校准、短按 BOOT 停采、长按重校、CSV 采样式证据。它回答的是课程最底层的两个问题——**传感器是不是真的在读数**、**停采后页面会不会假装还新**。
- `ego-link/` 是**之后按 18 周大纲补全**的交互层：21 个 HTTP 接口、六标签 Web 看板、带本地物理反馈与断网补传的固件。它把 Week1 的「一条观测数据」扩展成了完整的人—设备—服务交互闭环。

两者不冲突：端口都用 8080，但**不要同时启动**。各自的服务、页面、固件完全独立。

---

## 快速开始

### A. Week1 真实 IMU 链路（推荐先跑这个，不依赖网络）

```bash
cd week1-imu/server && node server.js        # 另开终端
node week1-imu/tools/smoke_test.js            # 期望：通过 28 项，失败 0 项
```

板子侧先离线验证传感器，再看网页：

```bash
cd week1-imu/firmware
pio run -e esp32s3eye -t upload --upload-port COM4
python ../tools/read_serial.py -p COM4 -s 16   # 看 [DATA] 真实读数
```

详细步骤见 [`week1-imu/README.md`](week1-imu/README.md) 与 [`week1-imu/docs/FLASH.md`](week1-imu/docs/FLASH.md)。

### B. Ego Link 18 周交互工程

```bash
cd ego-link/server && node server.js
node test-suite.mjs                           # 期望：14/14 通过
```

打开 <http://127.0.0.1:8080>，六个标签页覆盖 18 周全部能力。详见 [`ego-link/README.md`](ego-link/README.md)。

---

## 验收与成果包

- [`docs/ACCEPTANCE.md`](docs/ACCEPTANCE.md) — 独立验收报告（跑通证据、扣分点与边界，自评 98/100）
- [`docs/DELIVERY.md`](docs/DELIVERY.md) — 合并成果包（P1–P4/O1–O2/C1 证据映射、指标计算、个人迁移与安全诚信说明）
- [`docs/WEEKLY.md`](docs/WEEKLY.md) — 18 周逐周实现对照

**验收结论：通过。** 全链路跑通（Week1 28/28、Ego Link 14/14、页面冒烟 16/16）；Week1 有真实硬件证据；Ego Link 板端联网上报由用户本人实测确认通过。

---

## 目录总览

```
.
├── README.md                 本文件
├── docs/
│   ├── ACCEPTANCE.md         独立验收报告（评分 + 证据 + 边界）
│   ├── DELIVERY.md           合并成果包（考核映射 + 指标 + 迁移 + 安全）
│   └── WEEKLY.md             18 周逐周对照
├── week1-imu/                项目 A：真实 IMU 采集链路
│   ├── firmware/             板端：I2C 扫描 / IMU 识别 / 校准 / 上报
│   ├── server/               零依赖 Node：ingest / latest / history / export
│   ├── web/                  单文件实时看板
│   ├── tools/                冒烟 / 模拟 / 串口桥接 / 复位 / CSV 录制
│   ├── docs/                 烧录与 git 手册
│   ├── samples/              真实板卡录制的 CSV 样本
│   └── deploy/               systemd + nginx 部署样例
└── ego-link/                 项目 B：18 周交互工程
    ├── server/               三层架构：store / logic / routes
    ├── web/                  六标签交互看板
    ├── firmware/             板端：事件反馈 / 断网补传 / 命令有效期
    └── tools/                串口工具（安全读写 / 复位抓日志 / 配网）
```
