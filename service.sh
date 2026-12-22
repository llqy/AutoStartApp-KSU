#!/system/bin/sh
# AutoStart App - service.sh
# 开机后在后台等待「系统启动完成 + 用户首次解锁」，再按配置延迟拉起已选应用
export PATH=/system/bin:/system/xbin:/vendor/bin:/data/adb/ksu/bin:$PATH

MODDIR=${0%/*}
DATA=/data/adb/autostart_app
CONF=$DATA/config.conf
LOG=$DATA/autostart.log
CTL=$MODDIR/bin/ctl.sh

mkdir -p "$DATA"

# 用户存储是否已解锁可用：sys.user.0.ce_available 在首次解锁后为 true；
# 旧系统没有该属性时回退查 dumpsys user 的 State
is_unlocked() {
  [ "$(getprop sys.user.0.ce_available)" = "true" ] && return 0
  dumpsys user 2>/dev/null | grep -q "State: RUNNING_UNLOCKED"
}

# 放进后台子进程，避免阻塞 KernelSU 依次执行其它模块的 service.sh
(
  # 1) 等待系统开机完成（最长约 10 分钟）
  i=0
  while [ "$(getprop sys.boot_completed)" != "1" ]; do
    sleep 2
    i=$((i + 1))
    [ "$i" -ge 300 ] && break
  done

  if [ "$(getprop sys.boot_completed)" != "1" ]; then
    echo "[$(date '+%m-%d %H:%M:%S')] [开机] 等待系统启动完成超时，跳过" >> "$LOG"
    exit 0
  fi

  # 读取配置
  enable=1
  delay=15
  if [ -f "$CONF" ]; then
    while IFS= read -r line || [ -n "$line" ]; do
      case "$line" in
        enable=*) enable=${line#enable=} ;;
        delay=*) delay=${line#delay=} ;;
      esac
    done < "$CONF"
  fi

  if [ "$enable" != "1" ]; then
    echo "[$(date '+%m-%d %H:%M:%S')] [开机] 总开关已关闭，跳过" >> "$LOG"
    exit 0
  fi

  case "$delay" in ''|*[!0-9]*) delay=15 ;; esac
  [ "$delay" -gt 180 ] && delay=180

  # 2) 有锁屏密码的机器，开机完成时用户数据还处于锁定状态（am start 会失败），
  #    需要等用户首次解锁；最多等 30 分钟
  j=0
  while ! is_unlocked; do
    sleep 2
    j=$((j + 1))
    if [ "$j" -ge 900 ]; then
      echo "[$(date '+%m-%d %H:%M:%S')] [开机] 等待屏幕解锁超时（30 分钟），跳过" >> "$LOG"
      exit 0
    fi
  done

  # 刚解锁的话稍等片刻，让桌面和系统就绪
  [ "$j" -gt 0 ] && sleep 3

  # 3) 等待配置的延迟，让系统稳定后再拉起应用
  [ "$delay" -gt 0 ] && sleep "$delay"

  sh "$CTL" run boot >/dev/null 2>>"$LOG"
) </dev/null >/dev/null 2>&1 &

exit 0