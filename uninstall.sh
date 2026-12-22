#!/system/bin/sh
# AutoStart App - uninstall.sh
# 结束静默启动守护进程（虚拟屏幕随进程退出而释放）
if [ -f /data/adb/autostart_app/headless.pid ]; then
  p=$(cat /data/adb/autostart_app/headless.pid 2>/dev/null | tr -d ' \r\n')
  case "$p" in
    ''|*[!0-9]*) ;;
    *) kill "$p" 2>/dev/null ;;
  esac
fi
rm -rf /data/adb/autostart_app