#!/system/bin/sh
# AutoStart App - customize.sh
SKIPUNZIP=0

ui_print "- 安装 开机自启 App 模块"

DATA=/data/adb/autostart_app
mkdir -p "$DATA"

if [ ! -f "$DATA/config.conf" ]; then
  cat > "$DATA/config.conf" <<'EOF'
# AutoStart App 配置
enable=1
delay=15
EOF
  ui_print "- 已创建默认配置（总开关开启，开机延迟 15 秒）"
else
  ui_print "- 检测到已有配置，保留不变"
fi

# 设置脚本权限
chmod 0755 "$MODPATH/service.sh" 2>/dev/null
chmod 0755 "$MODPATH/bin/ctl.sh" 2>/dev/null
chmod 0644 "$MODPATH/module.prop" "$MODPATH/bin/applist.dex" 2>/dev/null
chmod 0755 "$MODPATH/webroot" 2>/dev/null
chmod 0644 "$MODPATH/webroot/"*.* 2>/dev/null
chmod 0755 "$MODPATH/webroot/icons" 2>/dev/null
chmod 0644 "$MODPATH/webroot/icons/"*.png 2>/dev/null

# 如果安装包里没有预置应用列表，则安装阶段生成一次
if [ ! -s "$MODPATH/webroot/apps.json" ]; then
  ui_print "- 首次生成应用列表与图标（约 20 秒）..."
  sh "$MODPATH/bin/ctl.sh" refresh >/dev/null 2>&1
fi

ui_print "- 安装完成！重启后打开本模块 WebUI 勾选要自启的应用"