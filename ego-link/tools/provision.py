#!/usr/bin/env python
"""通过串口给 ESP32-S3 配网（这台电脑没有无线网卡，无法用 AP 网页配网）。
用法:
  python tools/provision.py "WiFi名称" "WiFi密码" [http://10.1.41.195:8080]
"""
import sys
import time
import serial

if len(sys.argv) < 3:
    print("用法: python tools/provision.py \"WiFi名称\" \"WiFi密码\" [服务器URL]")
    sys.exit(2)

ssid, password = sys.argv[1], sys.argv[2]
server = sys.argv[3] if len(sys.argv) > 3 else "http://10.1.41.195:8080"

s = serial.Serial()
s.port = "COM4"
s.baudrate = 115200
s.timeout = 0.2
s.dtr = False
s.rts = False
s.open()
s.dtr = False
s.rts = False

def drain(seconds):
    end = time.time() + seconds
    out = []
    while time.time() < end:
        n = s.in_waiting
        if n:
            out.append(s.read(n).decode("utf-8", errors="replace"))
        time.sleep(0.05)
    return "".join(out)

# 先清掉启动残留
drain(1.0)

# 发 cfg 进入串口配网
s.write(b"cfg\n")
s.flush()
resp = drain(2.0)
print("[提示]", resp.strip() or "(无响应)")

# 写 ssid|pass|server
line = "%s|%s|%s\n" % (ssid, password, server)
s.write(line.encode())
s.flush()
print("[已发送凭证]", ssid, "->", server)

result = drain(8.0)
print("[板子响应]", result.strip() or "(无响应)")

s.close()
print("\n板子应已保存并重启。稍等 10 秒后检查服务端:")
print("  curl -s http://127.0.0.1:8080/api/observations/latest")
