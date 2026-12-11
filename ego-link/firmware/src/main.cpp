/*
 * Ego Link 教学版板端固件 —— 第1周采集上传 + 第2周远程采集闭环
 * 目标板：ESP32-S3 (8MB PSRAM / 8MB Flash)
 *
 * 数据契约（与 server 一致）：
 *   device_id, source, record_id, value, unit, status,
 *   observed_at / time_quality (wallclock|relative), uptime_ms,
 *   received_at(服务端生成), source_type=live, request_id
 *
 * 配网：首次启动开 AP "EgoLink-Setup"，浏览器访问 192.168.4.1
 *       或上电 60 秒内在串口输入 cfg 进入配网。
 */

#include <Arduino.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <WebServer.h>
#include <Preferences.h>
#include <time.h>
#include "config.h"

Preferences prefs;
WebServer server(80);

// 前置声明（工具函数定义在本文件稍后位置）
String jsonEscape(const String &s);
String newRecordId();

String deviceId;
String serverUrl;
String wifiSsid;
String wifiPass;
unsigned long bootMs = 0;

bool timeSynced = false;
unsigned long lastSampleMs = 0;
unsigned long lastPollMs = 0;
unsigned long lastFlushMs = 0;
unsigned long lastButtonMs = 0;
bool lastButtonState = HIGH;
bool networkWasOnline = false;

// 第3周：本地物理反馈——断网也能确认按键已触发
void localFeedback(bool on) {
  if (FEEDBACK_LED_PIN >= 0) digitalWrite(FEEDBACK_LED_PIN, on ? HIGH : LOW);
  if (FEEDBACK_BUZZER_PIN >= 0) digitalWrite(FEEDBACK_BUZZER_PIN, on ? HIGH : LOW);
}

// 第14周：网络状态上报——本地保存与远端接收分开表达
void reportNetworkState(const String &state, const String &messageId, const String &note) {
  if (WiFi.status() != WL_CONNECTED) return;
  String payload = "{\"device_id\":\"" + deviceId + "\",\"state\":\"" + state + "\",\"message_id\":\"" + messageId +
                   "\",\"source_type\":\"live\",\"note\":\"" + jsonEscape(note) + "\"}";
  HTTPClient http;
  http.begin(serverUrl + "/api/network/events");
  http.addHeader("Content-Type", "application/json");
  http.setTimeout(4000);
  http.POST(payload);
  http.end();
}

// 第3周：按键事件——本地确认与远端送达分别记录
void fireButtonEvent() {
  unsigned long now = millis();
  if (now - lastButtonMs < EVENT_DEBOUNCE_MS) return;
  lastButtonMs = now;

  localFeedback(true);
  String eventId = newRecordId();
  Serial.println("[event] 按键触发 " + eventId + " · 本地已确认（不表示对方已收到）");
  delay(LOCAL_FEEDBACK_MS);
  localFeedback(false);

  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[event] 网络不可用：仅本地确认，远端未送达");
    prefs.begin("pending", false);
    int idx = prefs.getInt("ev_next", 0) % MAX_PENDING_RECORDS;
    char evKey[8];
    snprintf(evKey, sizeof(evKey), "ev%02d", idx);
    prefs.putString(evKey,
      "{\"event_id\":\"" + eventId + "\",\"device_id\":\"" + deviceId + "\",\"kind\":\"button\",\"local_ack\":true,\"source_type\":\"live\"}");
    prefs.putInt("ev_next", (idx + 1) % MAX_PENDING_RECORDS);
    prefs.end();
    return;
  }

  String payload = "{\"event_id\":\"" + eventId + "\",\"device_id\":\"" + deviceId +
                   "\",\"kind\":\"button\",\"local_ack\":true,\"source_type\":\"live\"}";
  HTTPClient http;
  http.begin(serverUrl + "/api/events");
  http.addHeader("Content-Type", "application/json");
  http.setTimeout(5000);
  int code = http.POST(payload);
  http.end();
  if (code == 201) {
    Serial.println("[event] 远端接收成功");
    reportNetworkState("received", eventId, "按键事件已送达");
  } else {
    Serial.printf("[event] 远端接收失败 HTTP %d，仅本地确认\n", code);
    reportNetworkState("local_saved", eventId, "按键事件本地已存，远端未收");
  }
}

// ---------------- 工具函数 ----------------

String macId() {
  uint8_t mac[6];
  esp_efuse_mac_get_default(mac);
  char buf[16];
  snprintf(buf, sizeof(buf), "%02X%02X%02X", mac[3], mac[4], mac[5]);
  return String("EgoLink-") + buf;
}

String jsonEscape(const String &s) {
  String out;
  out.reserve(s.length() + 8);
  for (unsigned int i = 0; i < s.length(); i++) {
    char c = s.charAt(i);
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default: out += c;
    }
  }
  return out;
}

String isoNow() {
  if (!timeSynced) return "";
  time_t now = time(nullptr);
  struct tm tm;
  gmtime_r(&now, &tm);
  char buf[32];
  snprintf(buf, sizeof(buf), "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ",
           tm.tm_year + 1900, tm.tm_mon + 1, tm.tm_mday,
           tm.tm_hour, tm.tm_min, tm.tm_sec,
           (int)(millis() % 1000));
  return String(buf);
}

String newRecordId() {
  char buf[48];
  snprintf(buf, sizeof(buf), "obs_%08lX_%04X", (unsigned long)millis(), (unsigned)random(0, 0xFFFF));
  return String(buf);
}

// ---------------- 配置存储 ----------------

void loadConfig() {
  prefs.begin("egolink", false);
  wifiSsid = prefs.getString("ssid", "");
  wifiPass = prefs.getString("pass", "");
  serverUrl = prefs.getString("server", DEFAULT_SERVER_URL);
  prefs.end();
  serverUrl.trim();
  while (serverUrl.endsWith("/")) serverUrl.remove(serverUrl.length() - 1);
}

void saveConfig(const String &ssid, const String &pass, const String &surl) {
  prefs.begin("egolink", false);
  prefs.putString("ssid", ssid);
  prefs.putString("pass", pass);
  prefs.putString("server", surl);
  prefs.end();
  wifiSsid = ssid;
  wifiPass = pass;
  serverUrl = surl;
  while (serverUrl.endsWith("/")) serverUrl.remove(serverUrl.length() - 1);
}

// ---------------- AP 配网 ----------------

const char *PROVISION_HTML = R"rawliteral(
<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ego Link 配网</title>
<style>
body{font-family:system-ui,sans-serif;background:#0f1419;color:#e6edf3;margin:0;padding:24px}
.box{max-width:420px;margin:0 auto;background:#182028;border:1px solid #2a3641;border-radius:12px;padding:24px}
h1{font-size:18px;margin:0 0 4px}p{color:#8b98a5;font-size:13px}
label{display:block;margin-top:16px;font-size:13px}input{width:100%;box-sizing:border-box;margin-top:6px;padding:10px;background:#0f1419;color:#e6edf3;border:1px solid #2a3641;border-radius:8px}
button{margin-top:22px;width:100%;padding:11px;background:#4ea8de;color:#06121a;border:0;border-radius:8px;font-weight:600;font-size:14px}
</style></head><body><div class="box">
<h1>Ego Link 配网</h1><p>填入 WiFi 与服务端地址，保存后设备自动重启。</p>
<form action="/save" method="GET">
<label>WiFi 名称<input name="ssid" required></label>
<label>WiFi 密码<input name="pass" type="password"></label>
<label>服务端地址<input name="server" value="http://10.1.41.195:8080"></label>
<button type="submit">保存并重启</button>
</form></div></body></html>
)rawliteral";

void handleRoot() { server.send(200, "text/html; charset=utf-8", PROVISION_HTML); }

void handleSave() {
  String ssid = server.arg("ssid");
  String pass = server.arg("pass");
  String surl = server.arg("server");
  saveConfig(ssid, pass, surl);
  server.send(200, "text/html; charset=utf-8",
              "<meta charset='utf-8'><h2>已保存，正在重启…</h2><p>关闭本页，重新连接你的 WiFi。</p>");
  delay(500);
  ESP.restart();
}

void startProvisioning(const String &reason) {
  Serial.println("\n=== 配网模式 ===");
  Serial.println("原因: " + reason);
  WiFi.mode(WIFI_AP);
  WiFi.softAP(AP_SSID, AP_PASS);
  Serial.print("AP: "); Serial.println(AP_SSID);
  Serial.print("打开浏览器访问: http://"); Serial.println(WiFi.softAPIP());

  server.on("/", handleRoot);
  server.on("/save", handleSave);
  server.begin();

  unsigned long start = millis();
  while (millis() - start < 300000) {  // 5 分钟配网窗口
    server.handleClient();
    if (Serial.available()) {
      String cmd = Serial.readStringUntil('\n');
      cmd.trim();
      if (cmd == "cfg") {
        // 串口配网：ssid|pass|server
        Serial.println("输入格式: ssid|pass|http://host:8080");
        unsigned long t = millis();
        while (!Serial.available() && millis() - t < 60000) delay(100);
        if (Serial.available()) {
          String line = Serial.readStringUntil('\n'); line.trim();
          int a = line.indexOf('|'), b = line.indexOf('|', a + 1);
          if (a > 0 && b > a) {
            saveConfig(line.substring(0, a), line.substring(a + 1, b), line.substring(b + 1));
            Serial.println("已保存，重启中…");
            delay(300);
            ESP.restart();
          }
        }
      }
    }
    delay(10);
  }
  server.stop();
  WiFi.mode(WIFI_OFF);
}

// ---------------- WiFi / 时间 ----------------

bool connectWiFi() {
  if (wifiSsid.length() == 0) return false;
  WiFi.mode(WIFI_STA);
  WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
  Serial.print("连接 WiFi: "); Serial.println(wifiSsid);
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED) {
    if (millis() - start > WIFI_CONNECT_TIMEOUT_MS) return false;
    delay(300);
    Serial.print(".");
  }
  Serial.println();
  Serial.print("已连接，IP: "); Serial.println(WiFi.localIP());
  return true;
}

void syncTime() {
  configTime(8 * 3600, 0, "pool.ntp.org", "time.nist.gov");
  Serial.print("同步 NTP 时间");
  for (int i = 0; i < 20 && !timeSynced; i++) {
    time_t now = time(nullptr);
    timeSynced = now > 1700000000;
    if (timeSynced) break;
    delay(500);
    Serial.print(".");
  }
  Serial.println(timeSynced ? " 完成" : " 失败，使用相对时间");
}

// ---------------- 离线缓存（Preferences 逐条存储） ----------------

void cacheRecord(const String &payload) {
  prefs.begin("pending", false);
  int idx = prefs.getInt("next", 0);
  if (idx >= MAX_PENDING_RECORDS) idx = 0;
  char key[8];
  snprintf(key, sizeof(key), "p%02d", idx);
  prefs.putString(key, payload);
  prefs.putInt("next", (idx + 1) % MAX_PENDING_RECORDS);
  int count = prefs.getInt("count", 0);
  if (count < MAX_PENDING_RECORDS) prefs.putInt("count", count + 1);
  prefs.end();
  Serial.println("[cache] 已缓存离线记录");
}

void flushCache() {
  if (WiFi.status() != WL_CONNECTED) return;
  prefs.begin("pending", false);
  int count = prefs.getInt("count", 0);
  if (count == 0) { prefs.end(); return; }
  int next = prefs.getInt("next", 0);
  for (int i = 0; i < MAX_PENDING_RECORDS; i++) {
    int idx = (next - count + i + MAX_PENDING_RECORDS) % MAX_PENDING_RECORDS;
    char key[8];
    snprintf(key, sizeof(key), "p%02d", idx);
    String payload = prefs.getString(key, "");
    if (payload.length() == 0) continue;
    HTTPClient http;
    http.begin(serverUrl + "/api/observations");
    http.addHeader("Content-Type", "application/json");
    http.setTimeout(5000);
    int code = http.POST(payload);
    http.end();
    if (code == 201 || code == 409) {
      prefs.remove(key);
      prefs.putInt("count", count - 1);
      count--;
      Serial.printf("[cache] 补传成功 %d (HTTP %d)\n", idx, code);
      i--;  // 重试同一索引
    } else {
      break;
    }
  }
  prefs.end();
}

// ---------------- HTTP 上传 ----------------

String buildObservation(const String &source, double value, const String &unit, const String &requestId = "") {
  String observedAt = isoNow();
  String rid = newRecordId();
  String payload = "{";
  payload += "\"record_id\":\"" + rid + "\",";
  payload += "\"device_id\":\"" + deviceId + "\",";
  payload += "\"source\":\"" + source + "\",";
  payload += "\"value\":" + String(value, 2) + ",";
  payload += "\"unit\":\"" + unit + "\",";
  payload += "\"status\":\"ok\",";
  payload += "\"time_quality\":\"" + String(timeSynced ? "wallclock" : "relative") + "\",";
  payload += "\"uptime_ms\":" + String(millis() - bootMs) + ",";
  if (timeSynced) payload += "\"observed_at\":\"" + observedAt + "\",";
  else payload += "\"observed_at\":null,";
  payload += "\"source_type\":\"live\"";
  if (requestId.length()) payload += ",\"request_id\":\"" + jsonEscape(requestId) + "\"";
  payload += "}";
  return payload;
}

bool postObservation(const String &payload) {
  if (WiFi.status() != WL_CONNECTED) return false;
  HTTPClient http;
  http.begin(serverUrl + "/api/observations");
  http.addHeader("Content-Type", "application/json");
  http.setTimeout(6000);
  int code = http.POST(payload);
  String resp = http.getString();
  http.end();
  if (code == 201) {
    Serial.println("[upload] 成功 " + resp);
    return true;
  }
  Serial.printf("[upload] 失败 HTTP %d: %s\n", code, resp.c_str());
  return false;
}

void sampleAndUpload() {
  // 两个真实传感源：芯片内部温度 + 触摸传感器读数
  float temp = temperatureRead();
  int touch = touchRead(TOUCH_PIN);

  String p1 = buildObservation("board_temp", temp, "C");
  String p2 = buildObservation("touch", touch, "raw");

  Serial.printf("[sample] temp=%.2fC touch=%d uptime=%lums\n",
                temp, touch, (unsigned long)(millis() - bootMs));

  for (const String &p : {p1, p2}) {
    if (!postObservation(p)) cacheRecord(p);
  }
}

// ---------------- 任务轮询（第2周） ----------------

String extractJsonString(const String &json, const String &key, int from) {
  String needle = "\"" + key + "\":\"";
  int pos = json.indexOf(needle, from);
  if (pos < 0) return "";
  int start = pos + needle.length();
  int end = json.indexOf('"', start);
  if (end < 0) return "";
  return json.substring(start, end);
}

// 第15周：解析命令有效期，过期/取消任务不得执行
bool taskExpired(const String &body, int from) {
  int pos = body.indexOf("\"expires_at\":", from);
  if (pos < 0) return false;
  int q1 = body.indexOf('"', pos);
  if (q1 < 0) return false;
  int q2 = body.indexOf('"', q1 + 1);
  if (q2 < 0) return false;
  String exp = body.substring(q1 + 1, q2);
  // 解析 ISO8601 的年月日时分秒为 Unix 秒（UTC），格式 YYYY-MM-DDTHH:MM:SS.sssZ
  if (exp.length() < 19) return false;
  int y = exp.substring(0, 4).toInt(), mo = exp.substring(5, 7).toInt(), d = exp.substring(8, 10).toInt();
  int h = exp.substring(11, 13).toInt(), mi = exp.substring(14, 16).toInt(), s = exp.substring(17, 19).toInt();
  long days = (y - 1970) * 365L + (mo - 1) * 30L + d;
  time_t expSec = days * 86400L + h * 3600L + mi * 60L + s;
  return time(nullptr) > expSec;
}

void pollTasks() {
  if (WiFi.status() != WL_CONNECTED) return;
  HTTPClient http;
  http.begin(serverUrl + "/api/tasks?device_id=" + deviceId);
  http.setTimeout(5000);
  int code = http.GET();
  String body = http.getString();
  http.end();
  if (code != 200) return;

  int itemsStart = body.indexOf("\"items\":");
  if (itemsStart < 0) return;
  String rid = extractJsonString(body, "request_id", itemsStart);
  if (rid.length() == 0) return;  // 没有待办

  // 第15周：过期命令不执行（服务端也会拒绝，端侧再挡一道）
  if (taskExpired(body, itemsStart)) {
    Serial.println("[task] 命令已过期，跳过执行 " + rid);
    return;
  }

  // 受理回执
  HTTPClient ack;
  ack.begin(serverUrl + "/api/tasks/" + rid + "/ack");
  ack.addHeader("Content-Type", "application/json");
  ack.POST("{}");
  ack.end();
  Serial.println("[task] 已受理 " + rid);

  // 立即做一次"新采集"，用同一 request_id 回传，证明不是数据库旧值
  float temp = temperatureRead();
  int touch = touchRead(TOUCH_PIN);
  String obs = buildObservation("touch", touch, "raw", rid);
  Serial.printf("[task] 新采集 touch=%d temp=%.2f\n", touch, temp);

  HTTPClient result;
  result.begin(serverUrl + "/api/tasks/" + rid + "/result");
  result.addHeader("Content-Type", "application/json");
  String resultBody = "{\"observation\":" + obs + "}";
  int rcode = result.POST(resultBody);
  String rresp = result.getString();
  result.end();
  if (rcode == 200) Serial.println("[task] 完成 " + rresp);
  else Serial.printf("[task] 回传失败 HTTP %d: %s\n", rcode, rresp.c_str());
}

// ---------------- 主流程 ----------------

void setup() {
  Serial.begin(115200);
  unsigned long waitStart = millis();
  while (!Serial && millis() - waitStart < 2000) delay(10);
  bootMs = millis();
  randomSeed(esp_random());

  deviceId = macId();
  Serial.println("\n=== Ego Link 板端启动 ===");
  Serial.println("设备标识: " + deviceId);

  loadConfig();

  if (!connectWiFi()) {
    startProvisioning("无法连接 WiFi (" + wifiSsid + ")");
    if (!connectWiFi()) ESP.restart();
  }

  syncTime();

  pinMode(TOUCH_PIN, INPUT);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  if (FEEDBACK_LED_PIN >= 0) pinMode(FEEDBACK_LED_PIN, OUTPUT);
  if (FEEDBACK_BUZZER_PIN >= 0) pinMode(FEEDBACK_BUZZER_PIN, OUTPUT);
  localFeedback(false);

  // 第13周：运行位置清单
  Serial.println("[capability] 本地: 按键确认/实体反馈/离线缓存/周期采集 @ " + String(RUN_LOCATION));
  Serial.println("[capability] 联网: 语言增强/视觉模型/历史查询 @ server");

  unsigned long t = millis();
  while (!Serial.available() && millis() - t < PROVISION_WINDOW_MS) delay(10);
  if (Serial.available()) {
    String cmd = Serial.readStringUntil('\n'); cmd.trim();
    if (cmd == "cfg") startProvisioning("串口指令 cfg");
  }

  Serial.println("服务器: " + serverUrl);
  Serial.println("采集间隔: " + String(SAMPLE_INTERVAL_MS) + " ms");
  Serial.println("启动完成。");
}

void loop() {
  unsigned long now = millis();

  // 第3周：按键边沿检测（本地反馈，断网也确认）
  bool btn = digitalRead(BUTTON_PIN);
  if (btn != lastButtonState) {
    if (btn == LOW) fireButtonEvent();
    lastButtonState = btn;
  }

  // 第14周：网络状态变化——断开明确告知，恢复后补传
  bool online = WiFi.status() == WL_CONNECTED;
  if (online != networkWasOnline) {
    if (!online) {
      Serial.println("[net] 外网断开：本地继续采集并缓存，远端未收");
      reportNetworkState("pending", "net_" + String(now), "网络断开，数据本地保存");
    } else {
      Serial.println("[net] 外网恢复：开始补传");
      reportNetworkState("received", "net_" + String(now), "网络恢复，缓存开始补传");
      flushCache();
    }
    networkWasOnline = online;
  }

  if (now - lastSampleMs >= SAMPLE_INTERVAL_MS) {
    lastSampleMs = now;
    sampleAndUpload();
  }
  if (now - lastPollMs >= TASK_POLL_INTERVAL_MS) {
    lastPollMs = now;
    pollTasks();
  }
  if (now - lastFlushMs >= 10000) {
    lastFlushMs = now;
    flushCache();
  }
  if (Serial.available()) {
    String cmd = Serial.readStringUntil('\n'); cmd.trim();
    if (cmd == "cfg") startProvisioning("串口指令 cfg");
    if (cmd == "status") {
      Serial.println("[status] device=" + deviceId + " wifi=" + String(WiFi.status() == WL_CONNECTED ? "ok" : "down") +
                     " server=" + serverUrl + " synced=" + String(timeSynced ? "yes" : "no"));
    }
  }
  delay(20);
}
