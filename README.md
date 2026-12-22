# 开机自启 App（AutoStart App）

一个带 WebUI 的 **KernelSU 模块**：开机并首次解锁后，按你勾选的顺序自动启动指定 App。
你可以随时在手机上的 KernelSU 管理器里打开 WebUI，可视化勾选要自启的应用、调整启动延迟、立即测试、查看日志。
支持**静默启动**：App 在后台的隐藏虚拟屏幕里运行，手机屏幕上不会弹出任何界面。

![应用页](docs/preview-apps.png)

![显示系统应用开关](docs/preview-sys.png)

![静默启动开关](docs/preview-headless.png)

![日志页](docs/preview-log.png)

## 功能特性

- **自定义选择 App**：自动扫描本机全部有桌面入口的应用（图标 + 名称 + 包名），支持搜索、「全部 / 已选」筛选，按勾选顺序依次启动
- **系统应用开关**：应用页有「显示系统应用」开关（状态本地记忆，默认关闭）。关闭时列表只显示用户应用；打开后列出系统应用并带「系统」徽标，可像普通应用一样勾选自启
  - 系统应用识别：`FLAG_SYSTEM` / `FLAG_UPDATED_SYSTEM_APP`、APK 位于 `/system` `/system_ext` `/product` `/vendor` 等系统分区，以及 HyperOS / MIUI 以数据应用形式装在 `/data/app` 下的预装应用（时钟、日历、相册、手机管家等）
  - **隐藏系统入口**：打开开关后，还会列出没有桌面图标、但有界面入口（`ACTION_MAIN` 活动）的系统组件，带青绿色「系统组件」徽标，例如「音质音效」`com.miui.misound/.HeadsetSettingsActivity`、小米账号、手机管家、小米云服务、通知管理等；勾选后按完整组件名直接启动
- **总开关 + 启动延迟**：可一键关闭开机自启；延迟 0–180 秒可调（0 / 5 / 10 / 15 / 30 / 60 秒快捷档）
- **静默启动（不显示界面）**：应用页的「静默启动（不显示界面）」开关，默认开启。开启后由 root 守护进程创建一个隐藏的虚拟屏幕，已选 App 被启动到这个虚拟屏幕上运行，手机物理屏幕上不会出现界面、也不会把当前正在用的 App 顶掉；关闭开关则恢复普通的前台启动
  - 原理：Android 10+ 只允许虚拟屏幕的创建者（uid）往该屏幕启动 Activity。守护进程与 `am start` 都以 root（uid 0）运行，满足 owner 约束
  - 虚拟屏幕由 `app_process` 守护进程常驻持有，画面通过 `ImageReader` 消费后直接丢弃；守护进程退出或模块卸载时虚拟屏幕随之销毁
- **立即启动测试**：先在 WebUI 里测试当前勾选的应用能否正常拉起，并显示每个 App 的启动结果
- **运行日志**：记录每次开机 / 手动启动的逐条成功与失败原因，支持刷新、复制、清空
- **重新扫描应用**：新装了 App 之后点右上角刷新按钮即可重新生成列表，无需重刷模块
- **兼容锁屏密码**：等待「系统启动完成 + 用户首次解锁」后才开始倒数延迟（有锁屏密码的手机开机完成时用户数据还处于锁定状态，直接 `am start` 会失败）
- **不拖慢开机**：等待与延迟都在后台子进程里进行，不会阻塞其它模块的 `service.sh`
- **零额外依赖**：WebUI 是原生 HTML/CSS/JS；应用名称与图标由内置的小 DEX 工具直接向 PackageManager 查询（不依赖 aapt / sqlite3）

## 安装

1. 前往 Releases 下载最新的 `AutoStartApp-KSU-vX.Y.Z.zip`
2. 打开 KernelSU 管理器 → 模块 → 从本地安装 → 选择 zip → 重启手机
3. 重启并解锁后，打开 KernelSU 管理器 → 模块 → **开机自启 App** → **WebUI**
   - 首次安装会自动生成应用列表与图标（约 20 秒）
4. 在「应用」页勾选要自启的 App → 设置延迟 → 点「保存配置」
5. 下次开机生效；也可以点「立即启动」马上测试

> 也可以直接在仓库页面点 `Code → Download ZIP` 下载源码包（根目录即模块本体），在 KernelSU 管理器中同样可以刷入；
> 应用列表与图标会在安装时自动生成。

## 使用说明（WebUI）

| 区域 | 说明 |
| --- | --- |
| 开机自启（总开关） | 关闭后开机不会启动任何应用 |
| 启动延迟 | 系统启动完成并解锁后，再等待的秒数；到时间后依次启动已选 App（间隔约 2 秒） |
| 静默启动（不显示界面） | 开关，默认开启。开启后已选 App 在隐藏的虚拟屏幕里运行，手机屏幕不显示界面；关闭则正常在前台打开。开关状态保存到配置 `headless=`，下次开机 / 立即启动生效 |
| 搜索 / 全部 / 已选 | 按名称、包名或组件名搜索；切到「已选」可核对当前选择及顺序（已选的系统应用与隐藏组件始终可见） |
| 显示系统应用 | 开关。关闭时「全部」只列用户应用；打开后列出系统应用（「系统」徽标）和无桌面图标的隐藏系统入口（「系统组件」徽标），可勾选加入自启。开关状态保存在 WebUI 本地 |
| 立即启动 | 先静默保存当前配置，然后立刻把已选 App 全部启动一遍并显示结果 |
| 保存配置 | 写入配置，下次开机生效 |
| 日志页 | 查看每次开机 / 手动启动的逐条结果；可刷新、复制、清空 |
| 右上角刷新按钮 | 重新扫描已安装应用并生成图标（约 20 秒） |

## 配置文件与数据

- 配置：`/data/adb/autostart_app/config.conf`
- 日志：`/data/adb/autostart_app/autostart.log`
- 静默启动守护进程：`/data/adb/autostart_app/headless.log`（运行日志）、`headless.pid`、`headless.display`（虚拟屏幕 id，自动维护）
- 应用列表与图标（WebUI 用）：`webroot/apps.json`、`webroot/icons/`（安装 / 刷新时自动生成，不随仓库提供）

```ini
# AutoStart App 配置
enable=1
delay=15
headless=1
pkg=com.ss.android.ugc.aweme
pkg=com.tencent.mm
```

- `enable`：`1` = 开机自启开启，`0` = 关闭
- `delay`：启动延迟（秒），0–180
- `headless`：`1` = 静默启动（在隐藏虚拟屏幕运行，不显示界面，默认），`0` = 普通前台启动；旧配置没有这一行时按 `1` 处理
- `pkg`：可写多行，按顺序依次启动。普通应用写包名（如 `com.tencent.mm`）；隐藏系统入口写完整组件名（包名/活动名，如 `com.miui.misound/.HeadsetSettingsActivity`），WebUI 勾选后会自动按此格式写入，无需手动编辑

## 工作原理

- `service.sh`
  1. 启动后立即把自己放进后台子进程；
  2. 等 `sys.boot_completed=1`（最长 10 分钟）；
  3. 读配置：总开关关闭则写日志退出；
  4. 等用户解锁（`sys.user.0.ce_available=true`，旧系统回退查 `dumpsys user` 的 `RUNNING_UNLOCKED`，最长 30 分钟）；
  5. `sleep delay` 秒后调用 `bin/ctl.sh run boot`。
- `bin/ctl.sh`
  - 子命令：`status` / `get` / `save <base64>` / `run [boot|manual]` / `log` / `clearlog` / `refresh`；所有输出都压成单行（WebUI 的同步 `ksu.exec` 只返回最后一行）。
  - 启动单个 App：配置值含 `/`（隐藏系统入口的组件名）时直接启动该组件；普通包名先用 `cmd package resolve-activity --brief <pkg>` 解析入口。启动方式由 `headless` 决定：
    - `headless=1`：先 `ensure_headless` 确保虚拟屏幕守护进程在运行（pid 存活校验 + 轮询 `headless.display`，最长约 20 秒），再执行 `am start --user 0 --display <虚拟屏幕id> -n <component>`，界面只出现在虚拟屏幕上；静默模式下失败不会回退到前台或 monkey，避免界面闪现，失败原因写入日志
    - `headless=0`：`am start --user 0 -n <component>` 正常前台启动，失败回退 `monkey -p <pkg> -c android.intent.category.LAUNCHER 1`（组件名不回退 monkey）
  - `save` 校验：`enable`/`headless` 仅允许 `0|1`，`pkg` 行允许 `[A-Za-z0-9._/$]`，兼容普通包名与 `包名/.活动名` 组件名。
  - `refresh`：调用 DEX 工具重新生成 `webroot/apps.json` 与图标。
- `bin/applist.dex`（源码 `tools/AppList.java` + `tools/Headless.java`）
  - **静默启动守护进程**（`com.autostart.Headless`）：`CLASSPATH=applist.dex /system/bin/app_process /system/bin com.autostart.Headless <display文件> <pid文件> [宽 高 dpi]`
    - 通过隐藏 API 反射拿到系统 Context 与 `DisplayManager`，用 `ImageReader`（540×1200 RGBA_8888，默认 dpi 240）的 Surface 作为虚拟屏幕画面缓冲，并常驻消费、丢弃每一帧；
    - `DisplayManager.createVirtualDisplay("autostart-headless", w, h, dpi, surface, VIRTUAL_DISPLAY_FLAG_OWN_CONTENT_ONLY)` 创建隐藏虚拟屏幕（不镜像物理屏幕、不出现在投屏列表），拿到 displayId 后先写 pid 文件再写 display 文件，随后主线程常驻保活；
    - 标准流全部重定向到 `headless.log`，不占用调用方输出管道；
    - `ctl.sh` 在每次启动前校验 `/proc/<pid>/cmdline` 确认守护进程存活，失效时自动清理并重新创建（清理旧 PID 前同样校验 cmdline，避免重启后 PID 被复用误杀无关进程）。
  - 用 `app_process` 运行：`CLASSPATH=applist.dex /system/bin/app_process /system/bin com.autostart.AppList <outJson> <iconDir> 96`
  - 通过隐藏 API 反射（`VMRuntime.setHiddenApiExemptions`、`ActivityThread.systemMain()`）拿到系统 Context / PackageManager；
  - 遍历 `PackageManager.getInstalledApplications` 里所有有桌面启动入口的应用，输出 `{"apps":[{"p":包名,"n":标签,"s":系统标记,"i":"图标文件名"}]}`，并把图标绘制成 96px PNG；
  - 隐藏系统入口：对没有桌面启动入口（`getLaunchIntentForPackage` 为 null）的系统应用，再用 `ACTION_MAIN` 查询其可导出活动作为候选入口，跳过默认桌面自身、非 `exported` 以及 Debug / Transparent / Trampoline / Router / ConfirmDialog 等无界面类，名称取活动标签或应用名；有合适入口时追加条目 `{"p":包名,"n":标签,"s":1,"i":"图标文件名","c":"包名/.活动名"}`，WebUI 以 `c`（组件名）作为该条目的唯一标识并直接按组件名启动；
  - 扫描完成后在 `refresh.log` 记录一行统计：`OK apps=N sys=S hidden=H icons=I ms=M`（`hidden` 为隐藏系统入口数）；
  - 系统标记 `s=1` 的判定：`FLAG_SYSTEM` / `FLAG_UPDATED_SYSTEM_APP`，或 APK 位于 `/system` `/system_ext` `/product` `/vendor` `/odm` `/mi_ext` `/cust` `/preload` `/oem` 分区，或包名在 HyperOS / MIUI 预装清单 `/data/app/preinstall_package_path` 中，或装在 `/data/app/<固定目录名>/`（非普通安装的 `/data/app/~~随机串==/`，如 `MIUIDeskClock`、`MIUICalendar`）；
  - 图标读取走多级回退：`res.getDrawable(id, null)` → `getDrawable(id, newTheme())` → `getDrawableForDensity(id, 480, null)` → `ai.loadIcon(pm)` → 默认图标（新版系统上第一种常抛 `NotFoundException`；部分自适应图标只能按密度取到），并跳过 MIUI `SymbolDrawable`（在 `app_process` 里绘制会触发 native 崩溃，WebUI 中这类应用显示首字母占位图标）。
- `webroot/`：WebUI（`index.html` / `style.css` / `app.js`），通过 KernelSU WebUI 注入的 `ksu.exec()` 调用 `ctl.sh`；「显示系统应用」开关只做前端过滤与 `localStorage` 记忆，不改 `config.conf`，已选中的系统应用照常自启。

## 目录结构

```
AutoStartApp-KSU/
├─ module.prop            # 模块信息（id=autostart_app）
├─ customize.sh           # 安装脚本：建默认配置、设权限、缺 apps.json 时现场生成
├─ service.sh             # 开机逻辑：等 boot_completed + 解锁 → 延迟 → ctl.sh run boot
├─ uninstall.sh           # 卸载时结束静默启动守护进程并清理 /data/adb/autostart_app
├─ bin/
│  ├─ ctl.sh              # 控制脚本（WebUI 与 service.sh 共用）
│  └─ applist.dex         # 应用列表 / 图标生成工具 + 静默启动守护进程（由 tools/*.java 编译）
├─ webroot/               # WebUI
│  ├─ index.html
│  ├─ style.css
│  └─ app.js
├─ tools/
│  ├─ AppList.java        # 应用扫描 DEX 工具源码
│  └─ Headless.java       # 静默启动虚拟屏幕守护进程源码
└─ docs/                  # README 截图
```

## 重新编译 applist.dex（可选）

需要 JDK 17、Android SDK（`android.jar`，API 26+ 即可）与 r8 / D8。

```bash
# 1) 编译（AppList 与 Headless 打同一个 dex）
javac -encoding UTF-8 -source 8 -target 8 -classpath android.jar -d classes \
  tools/AppList.java tools/Headless.java

# 2) D8 生成 dex（注意把内部类 AppList$AppEntry、AppList$HiddenEntry、Headless$1 一起传入）
java -cp r8.jar com.android.tools.r8.D8 --min-api 26 --lib android.jar --output dexout \
  classes/com/autostart/AppList.class classes/com/autostart/AppList\$AppEntry.class \
  classes/com/autostart/AppList\$HiddenEntry.class classes/com/autostart/Headless.class \
  classes/com/autostart/Headless\$1.class

# 3) 替换
cp dexout/classes.dex bin/applist.dex
```

## 打包

模块 zip 的根目录需要直接是 `module.prop` 等文件：

```bash
cd AutoStartApp-KSU
zip -r ../AutoStartApp-KSU-v1.3.0.zip . \
  -x "docs/*" "tools/*" "README.md" ".gitignore" "webroot/apps.json" "webroot/icons/*"
```

## 更新日志

- **v1.3.0**
  - 新增「静默启动（不显示界面）」开关（默认开启）：新增 `Headless` 虚拟屏幕守护进程（`tools/Headless.java`），以 root 身份创建隐藏虚拟屏幕并用 `ImageReader` 消费画面；已选 App 通过 `am start --display <id>` 启动到该虚拟屏幕上，手机物理屏幕不出现界面
  - `ctl.sh`：新增 `headless=0|1` 配置解析与校验；启动前自动检查 / 拉起守护进程（`headless.pid` / `headless.display` 存活校验）；静默模式启动失败不再回退 monkey / 前台，避免界面闪现
  - 重新打包 `bin/applist.dex`（同时包含 `AppList` 与 `Headless`）；`uninstall.sh` 卸载时结束守护进程
  - WebUI 应用页新增「静默启动（不显示界面）」开关条，保存到配置并更新摘要文案
- **v1.2.0**
  - 新增「隐藏系统入口」支持：打开「显示系统应用」开关后，额外列出没有桌面图标但有界面入口的系统组件（如「音质音效」`com.miui.misound/.HeadsetSettingsActivity`、小米账号、手机管家、小米云服务等），带青绿色「系统组件」徽标，可勾选自启
  - `ctl.sh` 支持按完整组件名（`包名/.活动名`）直接 `am start` 启动隐藏入口；配置仍为 `pkg=` 行，兼容已有配置
  - WebUI 以组件名作为隐藏条目的唯一标识：搜索（名称 / 包名 / 组件名）、勾选、保存、「已选」页签、立即启动结果均支持
  - `refresh.log` 统计增加 `hidden=` 字段（隐藏系统入口数量）
- **v1.1.0**
  - 新增「显示系统应用」开关：打开后列表显示系统应用（带「系统」徽标）并可勾选自启；默认关闭只显示用户应用
  - 系统应用识别增强：除 `FLAG_SYSTEM` 外，支持系统分区路径与 HyperOS / MIUI `/data/app` 预装应用（时钟、日历、相册、手机管家等）
- **v1.0.0**
  - 首个版本：WebUI 选择应用、总开关 + 延迟、立即启动测试、日志、等待解锁后自启

## 已验证环境

- 设备 1：Xiaomi 24031PN0DC（aurorapro），Android 17 / HyperOS 4.0
  - KernelSU 3.3.2（SukiSU，uapi 7），WebUI 通过 `ksu.exec` 桥接
  - 实测：重启后在首次解锁约 18 秒（解锁后等待 3 秒 + 延迟 15 秒）自动依次拉起「时钟」→「设置」，日志记录 `成功 2 个，失败 0 个`
  - v1.2.0 的 DEX 扫描实测：共 577 个可启动条目（550 个用户应用 + 27 个系统应用/组件，其中 19 个为无桌面图标的隐藏系统入口，如「音质音效」`com.miui.misound/.HeadsetSettingsActivity`）；生成 576 个图标，约 19 秒
  - v1.2.0 隐藏入口的开关过滤、勾选、保存（写入组件名）、「已选」页签、立即启动结果弹窗与配置回显通过无头浏览器 + mock `ksu` 验证
  - v1.3.0 的静默启动开关（默认开启、切换、保存 `headless=0/1`、摘要文案）通过无头浏览器 + mock `ksu` 验证
- 设备 2：Redmi K50（22041211AC / rubens），Android 17 / HyperOS 4.0（OS4.0.5.0）
  - v1.1.0 的 DEX 扫描实测：共 138 个可启动应用，其中系统应用 20 个（8 个系统分区应用 + 12 个 `/data/app` 预装应用）；刷新约 5 秒，生成 136 个图标（2 个使用 MIUI `SymbolDrawable` 的应用跳过，显示首字母占位）
  - WebUI 的开关交互（列表过滤、系统徽标、localStorage 记忆、搜索空状态提示、「已选」页签）通过无头浏览器 + mock `ksu` 验证
  - v1.3.0 真机实测（静默启动）：守护进程输出 `HEADLESS_READY display=2 w=540 h=1200 dpi=240 pid=... uid=0`，`dumpsys display` 可见虚拟屏幕 `autostart-headless`（`FLAG_PRIVATE`、`FLAG_OWN_CONTENT_ONLY`、`canHostTasks`）；「设置」「ShortX」经 `am start --user 0 --display 2` 启动后位于 Display #2 且为 topResumed，物理屏幕 Display #0 仍停留在桌面，锁屏 / 息屏状态下启动不会点亮屏幕；旧配置不含 `headless=` 时默认静默生效；`ctl.sh save` 可写入 `headless=0`；模拟重启残留 pid 指向被复用的 PID 1 时不会误杀并重建新虚拟屏幕（display=3）
  - v1.3.0 DEX 扫描实测：共 169 个可启动条目（含 51 个系统应用/组件、其中 31 个隐藏系统入口），生成 167 个图标，约 2.2 秒

## 已知限制 / 注意

- WebUI 依赖 KernelSU（SukiSU 等衍生版）提供的 WebUI 环境（`ksu.exec`）；Magisk / APatch 不在支持范围
- 有锁屏密码的设备：开机完成后必须至少解锁一次，模块才会开始倒数延迟
- 部分系统 / 厂商对后台弹出 Activity 有额外限制（HyperOS 4 实测正常）
- 静默启动依赖 Android 10+ 的虚拟屏幕所有权机制（创建者 uid 才能往虚拟屏幕启动 Activity），需要 root 权限运行 `app_process` 与 `am`；个别厂商 ROM 若限制虚拟屏幕或 `--display` 启动，可在 WebUI 关闭「静默启动」开关改用普通前台启动
- 静默启动的 App 运行在虚拟屏幕中（不属于当前物理屏幕焦点，通常无法直接交互）；虚拟屏幕尺寸固定为 540×1200 @240dpi，部分应用可能按该尺寸加载布局

## 免责声明

本项目按「现状」提供，仅供学习与个人使用。修改系统开机行为前请自行评估风险，因使用本模块造成的任何问题由使用者自行承担。