#pragma once

// 板端配置：首次烧录后可在此改默认值，也可运行时通过串口/AP 配网覆盖（Preferences）。
// 服务器地址：本机联调时填电脑在局域网的 IP；部署到 VPS 后改成 VPS 地址。
#define DEFAULT_SERVER_URL "http://10.1.41.195:8080"

// 串口配网：上传完成后 60 秒内，在串口监视器输入 "cfg" 进入配置模式。
#define PROVISION_WINDOW_MS 60000

// 采集与上传参数
#define SAMPLE_INTERVAL_MS 3000
#define TASK_POLL_INTERVAL_MS 1500
#define WIFI_CONNECT_TIMEOUT_MS 15000
#define AP_SSID "EgoLink-Setup"
#define AP_PASS "egolink123"

// 历史记录上限（片内 Preferences，掉电不丢）
#define MAX_PENDING_RECORDS 40

// 触摸传感器引脚：用板上可触及的 GPIO（T5 对应 GPIO 3 附近按实际接线改）
// 若没有外接触摸电极，可改为读取任意悬空/可触碰引脚，读数仍为真实 ADC/touch 值。
#define TOUCH_PIN 4

// 第3周：按键/触摸事件与本地物理反馈
#define BUTTON_PIN 0          // BOOT 键通常接 GPIO0，按下为低电平
#define FEEDBACK_LED_PIN 48   // 板载 LED（DevKitC-1 N8 常见为 GPIO48；按实际板子改）
#define FEEDBACK_BUZZER_PIN -1 // 有蜂鸣器时改成实际引脚，-1 表示不用
#define LOCAL_FEEDBACK_MS 220
#define EVENT_DEBOUNCE_MS 800

// 第15周：控制命令有效期（与服务端 TASK_TTL_MS 对应）
#define COMMAND_MAX_AGE_MS 10000

// 第13周：运行位置标记——本板为目标端；仅在电脑推理时才标 near_edge
#define RUN_LOCATION "device"
