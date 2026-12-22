#!/system/bin/sh
# AutoStart App - control script (used by service.sh and the WebUI)
# Usage: ctl.sh status | get | save <base64> | run [boot|manual] | log | clearlog | refresh

export PATH=/system/bin:/system/xbin:/vendor/bin:/data/adb/ksu/bin:$PATH

MODDIR=${0%/*}
MODDIR=${MODDIR%/*}
DATA=/data/adb/autostart_app
CONF=$DATA/config.conf
LOG=$DATA/autostart.log
WEB=$MODDIR/webroot
DEX=$MODDIR/bin/applist.dex
APPS_JSON=$WEB/apps.json
ICONS=$WEB/icons

mkdir -p "$DATA"

log_line() {
  echo "[$(date '+%m-%d %H:%M:%S')] $*" >> "$LOG"
  cnt=$(wc -l < "$LOG" 2>/dev/null)
  case "$cnt" in ''|*[!0-9]*) cnt=0 ;; esac
  if [ "$cnt" -gt 400 ]; then
    tail -n 300 "$LOG" > "$LOG.tmp" 2>/dev/null
    [ -s "$LOG.tmp" ] && mv "$LOG.tmp" "$LOG"
  fi
}

read_conf() {
  C_ENABLE=1
  C_DELAY=15
  C_PKGS=""
  if [ -f "$CONF" ]; then
    while IFS= read -r line || [ -n "$line" ]; do
      case "$line" in
        enable=*) C_ENABLE=${line#enable=} ;;
        delay=*) C_DELAY=${line#delay=} ;;
        pkg=*) C_PKGS="$C_PKGS ${line#pkg=}" ;;
      esac
    done < "$CONF"
  fi
  case "$C_ENABLE" in 0|1) ;; *) C_ENABLE=1 ;; esac
  case "$C_DELAY" in ''|*[!0-9]*) C_DELAY=15 ;; esac
  [ "$C_DELAY" -gt 180 ] && C_DELAY=180
}

cmd_status() {
  read_conf
  cnt=0
  for p in $C_PKGS; do cnt=$((cnt + 1)); done
  last=""
  [ -f "$LOG" ] && last=$(tail -n 1 "$LOG" 2>/dev/null | sed 's/|/｜/g')
  echo "enable=$C_ENABLE|delay=$C_DELAY|count=$cnt|last=$last"
}

cmd_get() {
  if [ -f "$CONF" ]; then
    base64 "$CONF" 2>/dev/null | tr -d '\n'
  fi
  echo
}

cmd_save() {
  b64="$1"
  if [ -z "$b64" ]; then
    echo "ERR:empty"
    return 1
  fi
  printf '%s' "$b64" > "$DATA/.cfg.b64"
  if ! base64 -d "$DATA/.cfg.b64" > "$DATA/.cfg.tmp" 2>/dev/null; then
    rm -f "$DATA/.cfg.b64" "$DATA/.cfg.tmp"
    echo "ERR:decode"
    return 1
  fi
  rm -f "$DATA/.cfg.b64"

  ok=1
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      ''|'#'*) continue ;;
      enable=0|enable=1) ;;
      delay=*)
        d=${line#delay=}
        case "$d" in ''|*[!0-9]*) ok=0 ;; esac
        ;;
      pkg=*)
        p=${line#pkg=}
        # 普通应用写包名；隐藏系统入口写组件名（如 com.miui.misound/.HeadsetSettingsActivity）
        case "$p" in ''|*[!A-Za-z0-9._/$]*) ok=0 ;; esac
        ;;
      *) ok=0 ;;
    esac
  done < "$DATA/.cfg.tmp"

  if [ "$ok" != "1" ] || [ ! -s "$DATA/.cfg.tmp" ]; then
    rm -f "$DATA/.cfg.tmp"
    echo "ERR:invalid"
    return 1
  fi

  mv "$DATA/.cfg.tmp" "$CONF"
  echo "OK"
}

launch_pkg() {
  pkg="$1"
  tag="$2"
  case "$tag" in
    boot) tname="开机" ;;
    *) tname="手动" ;;
  esac

  case "$pkg" in
    */*) comp="$pkg" ;;   # 隐藏系统入口：配置里直接存的是组件名 pkg/.Activity
    *) comp=$(cmd package resolve-activity --brief "$pkg" 2>/dev/null | tail -n 1) ;;
  esac
  case "$comp" in
    *" "*) comp="" ;;
    */*) ;;
    *) comp="" ;;
  esac

  ok=0
  out=""
  if [ -n "$comp" ]; then
    out=$(am start --user 0 -n "$comp" 2>&1)
    case "$out" in
      *Starting:*|*Warning:*) ok=1 ;;
    esac
  fi

  out2=""
  if [ "$ok" != "1" ]; then
    case "$pkg" in
      */*) out2="skip:component" ;;
      *) out2=$(monkey -p "$pkg" -c android.intent.category.LAUNCHER 1 2>&1) ;;
    esac
    case "$out2" in
      *"Events injected: 1"*) ok=1 ;;
    esac
  fi

  if [ "$ok" = "1" ]; then
    log_line "[$tname] 启动成功 $pkg ${comp:+($comp)}"
    RESULT="$RESULT|$pkg=1"
    OKC=$((OKC + 1))
  else
    reason=$(printf '%s' "$out" | tr '\n' ' ' | cut -c1-160)
    log_line "[$tname] 启动失败 $pkg : $reason"
    RESULT="$RESULT|$pkg=0"
    FAILC=$((FAILC + 1))
  fi
}

cmd_run() {
  tag="${1:-manual}"
  read_conf

  if [ "$tag" = "boot" ] && [ "$C_ENABLE" != "1" ]; then
    log_line "[开机] 总开关已关闭，跳过"
    echo "SKIP:disabled"
    return 0
  fi

  OKC=0
  FAILC=0
  RESULT=""
  any=0
  pkgs_n=0
  for p in $C_PKGS; do pkgs_n=$((pkgs_n + 1)); done
  if [ "$tag" = "boot" ]; then rl="开机"; else rl="手动"; fi

  if [ "$tag" = "manual" ]; then
    log_line "[手动] 立即启动已选应用（$pkgs_n 个）"
  else
    log_line "[开机] 开机自启开始（延迟后执行）"
  fi

  gap=1
  [ "$tag" = "boot" ] && gap=2

  for p in $C_PKGS; do
    any=1
    launch_pkg "$p" "$tag"
    sleep "$gap"
  done

  if [ "$any" = "0" ]; then
    log_line "[$rl] 没有配置任何自启应用"
    echo "NONE"
    return 0
  fi

  log_line "[$rl] 执行完成：成功 $OKC 个，失败 $FAILC 个"
  echo "DONE|ok=$OKC|fail=$FAILC$RESULT"
}

cmd_log() {
  if [ -f "$LOG" ]; then
    tail -n 150 "$LOG" 2>/dev/null | tr '\n' '\001'
  fi
  echo
}

cmd_refresh() {
  if [ ! -f "$DEX" ]; then
    echo "ERR:no-dex"
    return 1
  fi
  mkdir -p "$ICONS"
  CLASSPATH="$DEX" /system/bin/app_process /system/bin com.autostart.AppList "$APPS_JSON" "$ICONS" 96 >/dev/null 2>"$DATA/refresh.log"
  rc=$?
  if [ "$rc" -ne 0 ] || [ ! -s "$APPS_JSON" ]; then
    msg=$(tail -n 1 "$DATA/refresh.log" 2>/dev/null | tr '\n' ' ')
    echo "ERR:refresh($rc) $msg"
    return 1
  fi
  echo "OK"
}

case "$1" in
  status) cmd_status ;;
  get) cmd_get ;;
  save) cmd_save "$2" ;;
  run) cmd_run "${2:-manual}" ;;
  log) cmd_log ;;
  clearlog) : > "$LOG"; echo "OK" ;;
  refresh) cmd_refresh ;;
  *) echo "USAGE: ctl.sh status|get|save <b64>|run [boot|manual]|log|clearlog|refresh" ;;
esac