#!/usr/bin/env bash
# ESP32-S3 烧录 + 启动日志验证一键脚本
# 用法: bash flash-and-verify.sh [COM端口，默认 COM4]

PORT="${1:-COM4}"
ROOT="$(cd "$(dirname "$0")" && pwd)"
FW="$ROOT/firmware"

echo "=== 1/4 检查串口 $PORT 是否在线 ==="
PORTS=$(powershell.exe -NoProfile -Command "[System.IO.Ports.SerialPort]::GetPortNames() -join ','" 2>/dev/null | tr -d '\r\n')
case ",$PORTS," in
  *",$PORT,"*) echo "OK: $PORT 在线" ;;
  *)
    echo "FAIL: $PORT 不在可用串口列表（当前: $PORTS）"
    echo "请检查：数据线是否支持数据传输、USB 口是否松动、板子电源灯是否亮"
    exit 1
    ;;
esac

echo "=== 2/4 编译并烧录 ==="
(cd "$FW" && pio run -t upload --upload-port "$PORT") || { echo "烧录失败"; exit 1; }

echo "=== 3/4 读取启动日志（18 秒）==="
python -c "
import serial, time
s = serial.Serial('$PORT', 115200, timeout=1)
s.dtr = False; s.rts = False
t0 = time.time(); buf = b''
while time.time() - t0 < 18:
    if s.in_waiting:
        buf += s.read(s.in_waiting)
        try:
            print(buf.decode('utf-8', errors='replace'), end='')
        except Exception:
            pass
        buf = b''
    time.sleep(0.2)
s.close()
"

echo "=== 4/4 服务端数据检查 ==="
curl -s --max-time 3 http://127.0.0.1:8080/api/observations/latest
echo
echo "完成。若日志显示 AP 配网，连接 EgoLink-Setup 后打开 http://192.168.4.1"
