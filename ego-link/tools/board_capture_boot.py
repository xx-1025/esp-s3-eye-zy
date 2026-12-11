#!/usr/bin/env python
"""保持串口打开 -> RTS 脉冲复位 -> 抓取完整启动日志。
DTR 全程 False (GPIO0 高 = 正常 flash 启动)，只短暂拉 RTS (EN) 触发复位。
"""
import sys
import time
import serial

port = sys.argv[1] if len(sys.argv) > 1 else "COM4"
secs = float(sys.argv[2]) if len(sys.argv) > 2 else 15

s = serial.Serial()
s.port = port
s.baudrate = 115200
s.timeout = 0.2
s.dtr = False
s.rts = False
s.open()
s.dtr = False
s.rts = False
time.sleep(0.3)

# RTS 拉低 EN 100ms 再释放 -> 复位，DTR 保持 False
s.rts = True
time.sleep(0.12)
s.rts = False

end = time.time() + secs
out = []
while time.time() < end:
    try:
        n = s.in_waiting
        if n:
            out.append(s.read(n).decode("utf-8", errors="replace"))
    except Exception as e:
        out.append("[read error: %s]\n" % e)
        time.sleep(0.5)
        continue
    time.sleep(0.05)
s.close()
sys.stdout.write("".join(out))
