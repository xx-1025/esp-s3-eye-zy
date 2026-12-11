#!/usr/bin/env python
"""安全读写 ESP32-S3 原生 USB-Serial-JTAG 串口。
关键点：先设 DTR/RTS 为 False 再 open，避免打开瞬间把芯片拉进复位/下载模式。
用法：
  python board_serial.py read [秒数]
  python board_serial.py send <文本> [等待秒数]
  python board_serial.py cfg 'ssid|pass|http://host:8080'
"""
import sys
import time
import serial


def open_safe(port="COM4", baud=115200, timeout=0.2):
    s = serial.Serial()
    s.port = port
    s.baudrate = baud
    s.timeout = timeout
    s.dtr = False          # GPIO0 保持高 -> 复位也走正常启动
    s.rts = False          # EN 保持高
    s.open()
    # 打开后再确认一次（部分驱动 open() 会覆盖）
    s.dtr = False
    s.rts = False
    return s


def drain(s, seconds):
    end = time.time() + seconds
    out = []
    while time.time() < end:
        try:
            n = s.in_waiting
            if n:
                out.append(s.read(n).decode("utf-8", errors="replace"))
        except Exception as e:
            out.append("[read error: %s]" % e)
            time.sleep(0.8)
            continue
        time.sleep(0.05)
    return "".join(out)


def main():
    args = sys.argv[1:]
    port = "COM4"
    cmd = args[0] if args else "read"

    s = open_safe(port)
    try:
        if cmd == "read":
            secs = float(args[1]) if len(args) > 1 else 8
            sys.stdout.write(drain(s, secs))
        elif cmd == "send":
            text = args[1]
            before = drain(s, 1.5)
            sys.stdout.write("[BEFORE]\n" + before)
            s.write((text + "\n").encode())
            s.flush()
            after = drain(s, float(args[2]) if len(args) > 2 else 4)
            sys.stdout.write("[AFTER]\n" + after)
        elif cmd == "cfg":
            before = drain(s, 2)
            sys.stdout.write("[BEFORE]\n" + before)
            s.write(b"cfg\n")
            s.flush()
            prompt = drain(s, 2)
            sys.stdout.write("[PROMPT]\n" + prompt)
            if len(args) > 1:
                s.write((args[1] + "\n").encode())
                s.flush()
                after = drain(s, 6)
                sys.stdout.write("[AFTER]\n" + after)
        else:
            print("unknown command: " + cmd)
    finally:
        # 不主动拉 DTR/RTS，直接关
        s.close()


if __name__ == "__main__":
    main()
