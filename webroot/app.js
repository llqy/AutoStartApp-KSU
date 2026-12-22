/* AutoStart App - WebUI logic */
(function () {
  'use strict';

  var CTL = '/data/adb/modules/autostart_app/bin/ctl.sh';
  var LB = '\u0001';
  var SYS_PREF_KEY = 'autostart.showSystemApps';

  var state = {
    enable: true,
    delay: 15,
    selected: [],            // 保持选择顺序（也是开机启动顺序）
    selectedSet: new Set(),
    apps: [],
    byKey: Object.create(null),   // key = 组件名（隐藏入口）或包名
    filter: 'all',
    query: '',
    showSys: false,          // 是否显示系统应用（开关状态记忆在 localStorage）
    headless: true,          // 静默启动：App 在隐藏虚拟屏幕中运行，手机屏幕不显示界面（保存在 config.conf 的 headless=）
    tab: 'apps',
    busy: false,
    appsLoaded: false,
    bridgeOk: false
  };

  function $(id) { return document.getElementById(id); }

  function readSysPref() {
    try { return localStorage.getItem(SYS_PREF_KEY) === '1'; } catch (e) { return false; }
  }

  function writeSysPref(v) {
    try { localStorage.setItem(SYS_PREF_KEY, v ? '1' : '0'); } catch (e) {}
  }

  /* ============================ 基础工具 ============================ */

  function hasKsu() {
    return typeof ksu !== 'undefined' && ksu && typeof ksu.exec === 'function';
  }

  function cssEsc(s) {
    if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(s);
    return String(s).replace(/["\\\]]/g, '\\$&');
  }

  function rxEsc(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function utf8ToB64(str) {
    var bytes = new TextEncoder().encode(str);
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function b64ToUtf8(b64) {
    var bin = atob(String(b64).replace(/\s+/g, ''));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function nextPaint() {
    return new Promise(function (resolve) {
      requestAnimationFrame(function () {
        requestAnimationFrame(function () { setTimeout(resolve, 30); });
      });
    });
  }

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  var toastTimer = null;
  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2600);
  }

  function showOverlay(text) {
    $('overlayText').textContent = text || '处理中…';
    $('overlay').classList.remove('hidden');
  }

  function hideOverlay() {
    $('overlay').classList.add('hidden');
  }

  /* ============================ KernelSU 桥接 ============================ */

  var cbSeq = 0;

  /**
   * 执行 shell 命令，返回 Promise<{ok, out, err}>。
   * 优先使用同步 ksu.exec(cmd)（本机 SukiSU/KernelSU 3.x 实测同步返回字符串，且只返回最后一行，
   * 因此 ctl.sh 的所有输出都设计为单行）；同步不可用时回退到回调式 exec。
   */
  function execCmd(cmd, timeoutMs) {
    timeoutMs = timeoutMs || 20000;
    return new Promise(function (resolve) {
      if (!hasKsu()) {
        resolve({ ok: false, out: '', err: 'no-bridge' });
        return;
      }
      var settled = false;
      function done(out, err) {
        if (settled) return;
        settled = true;
        resolve({ ok: !err, out: out == null ? '' : String(out), err: err || '' });
      }

      var syncTried = false;
      try {
        syncTried = true;
        var r = ksu.exec(cmd);
        if (typeof r === 'string') { done(r); return; }
        if (r === null) { done(''); return; }
        // r === undefined 或对象：继续尝试回调式
        if (r && typeof r === 'object' && typeof r.stdout === 'string') {
          done(r.stdout);
          return;
        }
      } catch (e) {
        // 继续尝试回调式
      }

      var cb = '__ascb_' + (++cbSeq);
      var timer = setTimeout(function () {
        if (settled) return;
        try { delete window[cb]; } catch (_) {}
        done('', 'timeout');
      }, timeoutMs);

      window[cb] = function (errno, stdout, stderr) {
        clearTimeout(timer);
        try { delete window[cb]; } catch (_) {}
        var err = '';
        if (typeof errno === 'object' && errno !== null) {
          var o = errno;
          done(o.stdout || '', (o.errno || o.code) ? (o.stderr || 'error') : '');
          return;
        }
        if (errno && String(errno) !== '0') err = stderr || ('errno ' + errno);
        done(stdout || '', err);
      };

      try {
        ksu.exec(cmd, JSON.stringify({ cwd: '/' }), cb);
      } catch (e) {
        clearTimeout(timer);
        done('', String(e));
      }
    });
  }

  /* ============================ 配置读写 ============================ */

  function clampDelay(v) {
    v = parseInt(v, 10);
    if (isNaN(v)) v = 15;
    if (v < 0) v = 0;
    if (v > 180) v = 180;
    return v;
  }

  function applyConfigText(text) {
    var selected = [];
    var set = new Set();
    var enable = true;
    var delay = 15;
    var headless = true;
    String(text).split(/\r?\n/).forEach(function (line) {
      line = line.trim();
      if (!line || line.charAt(0) === '#') return;
      if (line.indexOf('enable=') === 0) {
        enable = line.slice(7).trim() === '1';
      } else if (line.indexOf('delay=') === 0) {
        delay = clampDelay(line.slice(6));
      } else if (line.indexOf('headless=') === 0) {
        headless = line.slice(9).trim() !== '0';
      } else if (line.indexOf('pkg=') === 0) {
        var p = line.slice(4).trim();
        if (p && !set.has(p)) { set.add(p); selected.push(p); }
      }
    });
    state.enable = enable;
    state.delay = delay;
    state.headless = headless;
    state.selected = selected;
    state.selectedSet = set;
  }

  async function loadConfig() {
    var r = await execCmd('sh ' + CTL + ' get', 10000);
    if (!r.ok) return false;
    var b64 = (r.out || '').trim();
    if (!b64) {
      state.enable = true;
      state.delay = 15;
      state.headless = true;
      state.selected = [];
      state.selectedSet = new Set();
      return true;
    }
    try {
      applyConfigText(b64ToUtf8(b64));
      return true;
    } catch (e) {
      return false;
    }
  }

  function buildConfigText() {
    var lines = ['# AutoStart App 配置', 'enable=' + (state.enable ? '1' : '0'), 'delay=' + clampDelay(state.delay), 'headless=' + (state.headless ? '1' : '0')];
    state.selected.forEach(function (p) { lines.push('pkg=' + p); });
    return lines.join('\n') + '\n';
  }

  async function saveConfig(showToast) {
    if (!hasKsu()) {
      if (showToast) toast('当前环境无法保存配置');
      return false;
    }
    var b64 = utf8ToB64(buildConfigText());
    var r = await execCmd("sh " + CTL + " save '" + b64 + "'", 15000);
    var out = (r.out || '').trim();
    if (r.ok && out === 'OK') {
      if (showToast) toast('已保存，下次开机生效');
      return true;
    }
    if (showToast) toast('保存失败：' + (out || r.err || '未知错误'));
    return false;
  }

  /* ============================ 应用列表 ============================ */

  async function loadApps() {
    var res = await fetch('apps.json?ts=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    var data = await res.json();
    var list = (data && data.apps) ? data.apps : [];
    var apps = [];
    var byKey = Object.create(null);
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      if (!a || !a.p) continue;
      var comp = a.c ? String(a.c) : '';   // 隐藏系统入口（无桌面图标）的完整组件名
      var item = {
        key: comp || a.p,                  // 勾选/保存用的唯一标识
        pkg: a.p,
        comp: comp,
        label: (a.n && String(a.n).trim()) ? String(a.n) : a.p,
        sys: a.s === 1,
        icon: a.i || ''
      };
      apps.push(item);
      byKey[item.key] = item;
    }
    apps.sort(function (x, y) {
      var c = x.label.localeCompare(y.label, 'zh-Hans-CN');
      return c !== 0 ? c : x.key.localeCompare(y.key);
    });
    state.apps = apps;
    state.byKey = byKey;
    state.appsLoaded = true;
  }

  function hueOf(str) {
    var h = 0;
    for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360;
    return h;
  }

  function firstChar(s) {
    var arr = Array.from(String(s || '?').trim());
    return arr.length ? arr[0].toUpperCase() : '?';
  }

  function getVisibleApps() {
    var q = state.query.trim().toLowerCase();
    var out = [];
    for (var i = 0; i < state.apps.length; i++) {
      var a = state.apps[i];
      // 「显示系统应用」关闭时，「全部」里不显示系统应用；「已选」始终显示已选的全部应用（含系统应用）
      if (a.sys && !state.showSys && state.filter !== 'selected') continue;
      if (state.filter === 'selected' && !state.selectedSet.has(a.key)) continue;
      if (q) {
        var hit = a.label.toLowerCase().indexOf(q) !== -1 || a.pkg.toLowerCase().indexOf(q) !== -1 || a.comp.toLowerCase().indexOf(q) !== -1;
        if (!hit) continue;
      }
      out.push(a);
    }
    if (state.filter === 'selected') {
      // 配置里存在但当前未找到（已卸载）的包，也显示出来，方便取消
      for (var j = 0; j < state.selected.length; j++) {
        var p = state.selected[j];
        if (state.byKey[p]) continue;
        if (q && p.toLowerCase().indexOf(q) === -1) continue;
        out.push({ key: p, pkg: p, comp: '', label: '未安装 / 未知应用', sys: false, icon: '', missing: true });
      }
    }
    return out;
  }

  function countSysApps() {
    var n = 0;
    for (var i = 0; i < state.apps.length; i++) if (state.apps[i].sys) n++;
    return n;
  }

  /** 无桌面图标的隐藏系统组件数量（如 音质音效） */
  function countCompApps() {
    var n = 0;
    for (var i = 0; i < state.apps.length; i++) if (state.apps[i].comp) n++;
    return n;
  }

  /** 当前搜索词在「被隐藏的系统应用」里是否有匹配（用于空列表提示） */
  function hasHiddenSysMatch() {
    if (state.showSys) return false;
    var q = state.query.trim().toLowerCase();
    for (var i = 0; i < state.apps.length; i++) {
      var a = state.apps[i];
      if (!a.sys) continue;
      if (!q) return true;
      if (a.label.toLowerCase().indexOf(q) !== -1 || a.pkg.toLowerCase().indexOf(q) !== -1 || a.comp.toLowerCase().indexOf(q) !== -1) return true;
    }
    return false;
  }

  function makeRow(app) {
    var row = document.createElement('div');
    row.className = 'app-row' + (state.selectedSet.has(app.key) ? ' selected' : '');
    row.dataset.pkg = app.key;

    var ico = document.createElement('div');
    ico.className = 'app-ico';
    ico.style.setProperty('--h', String(hueOf(app.key)));
    var letter = document.createElement('span');
    letter.className = 'letter';
    letter.textContent = firstChar(app.label);
    ico.appendChild(letter);
    if (app.icon) {
      var img = document.createElement('img');
      img.loading = 'lazy';
      img.decoding = 'async';
      img.alt = '';
      img.src = 'icons/' + app.icon;
      img.addEventListener('error', function () { if (img.parentNode) img.parentNode.removeChild(img); });
      ico.appendChild(img);
    }

    var txt = document.createElement('div');
    txt.className = 'app-txt';
    var name = document.createElement('div');
    name.className = 'app-name';
    var nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = app.label;
    name.appendChild(nm);
    if (app.sys) {
      var badge = document.createElement('span');
      badge.className = 'badge-sys' + (app.comp ? ' badge-comp' : '');
      badge.textContent = app.comp ? '系统组件' : '系统';
      if (app.comp) badge.title = '无桌面图标的系统隐藏入口，按组件名直接启动';
      name.appendChild(badge);
    }
    var pkg = document.createElement('div');
    pkg.className = 'app-pkg';
    pkg.textContent = app.comp || app.pkg;
    txt.appendChild(name);
    txt.appendChild(pkg);

    var chk = document.createElement('div');
    chk.className = 'app-check';
    chk.innerHTML = '<svg viewBox="0 0 24 24" fill="none"><path d="M4.5 12.5l5 5L19.5 6.8" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    row.appendChild(ico);
    row.appendChild(txt);
    row.appendChild(chk);
    return row;
  }

  function updateListMeta(count) {
    var meta = $('listMeta');
    if (!state.appsLoaded) return;
    var txt;
    if (state.filter === 'selected') {
      txt = '已选 ' + state.selected.length + ' 个应用';
      if (state.query.trim()) txt += ' · 匹配 ' + count + ' 个';
    } else {
      var sysTotal = countSysApps();
      var compTotal = countCompApps();
      var userTotal = state.apps.length - sysTotal;
      if (state.showSys) {
        txt = '共 ' + state.apps.length + ' 个可启动条目（含 ' + sysTotal + ' 个系统应用，其中 ' + compTotal + ' 个隐藏组件）';
      } else {
        txt = '共 ' + userTotal + ' 个用户应用';
      }
      if (state.query.trim()) txt += ' · 匹配 ' + count + ' 个';
    }
    meta.textContent = txt;
  }

  function renderList() {
    var listEl = $('appList');
    var frag = document.createDocumentFragment();
    var visible = getVisibleApps();
    for (var i = 0; i < visible.length; i++) frag.appendChild(makeRow(visible[i]));
    listEl.innerHTML = '';
    listEl.appendChild(frag);
    updateListMeta(visible.length);
    var empty = $('listEmpty');
    if (visible.length === 0) {
      if (state.filter === 'selected' && !state.query.trim()) {
        empty.textContent = '还没有选择任何应用，去「全部」里勾选吧';
      } else if (state.filter !== 'selected' && hasHiddenSysMatch()) {
        empty.textContent = '匹配的是系统应用，打开上方「显示系统应用」开关后可查看';
      } else {
        empty.textContent = '没有匹配的应用';
      }
      empty.classList.remove('hidden');
    } else {
      empty.classList.add('hidden');
    }
  }

  function findRow(key) {
    var rows = document.querySelectorAll('#appList .app-row');
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].dataset.pkg === key) return rows[i];
    }
    return null;
  }

  function toggleKey(key) {
    var row = findRow(key);
    if (state.selectedSet.has(key)) {
      state.selectedSet.delete(key);
      state.selected = state.selected.filter(function (p) { return p !== key; });
      if (row) {
        if (state.filter === 'selected') row.parentNode.removeChild(row);
        else row.classList.remove('selected');
      }
    } else {
      state.selectedSet.add(key);
      state.selected.push(key);
      if (row) row.classList.add('selected');
    }
    updateCounts();
    if (state.filter === 'selected') {
      var visible = document.querySelectorAll('#appList .app-row').length;
      updateListMeta(visible);
      var empty = $('listEmpty');
      if (visible === 0) {
        empty.textContent = '还没有选择任何应用，去「全部」里勾选吧';
        empty.classList.remove('hidden');
      } else {
        empty.classList.add('hidden');
      }
    }
  }

  /* ============================ 界面刷新 ============================ */

  function updateCounts() {
    var n = state.selected.length;
    $('selCount').textContent = '已选 ' + n + ' 个';
    $('segCount').textContent = String(n);
    $('chkEnable').checked = !!state.enable;

    // 系统应用开关
    $('chkSys').checked = !!state.showSys;
    $('sysBar').classList.toggle('on', !!state.showSys);
    var sysSub = $('sysSub');
    if (!state.appsLoaded) {
      sysSub.textContent = '打开后可在列表中勾选系统预装应用';
    } else {
      var sysN = countSysApps();
      var compN = countCompApps();
      var compNote = compN > 0 ? '（含 ' + compN + ' 个隐藏组件）' : '';
      sysSub.textContent = state.showSys
        ? '已显示 ' + sysN + ' 个系统应用/组件'
        : '已识别 ' + sysN + ' 个系统应用/组件' + compNote;
    }

    // 静默启动（虚拟屏幕）开关
    $('chkHeadless').checked = !!state.headless;
    $('silentBar').classList.toggle('on', !!state.headless);
    $('silentSub').textContent = state.headless
      ? '后台虚拟屏幕运行，手机屏幕不显示界面'
      : '正常启动：会在屏幕上打开 App 界面';

    var delayInput = $('inpDelay');
    if (document.activeElement !== delayInput) delayInput.value = String(state.delay);

    var chips = document.querySelectorAll('#delayChips .chip');
    for (var i = 0; i < chips.length; i++) {
      chips[i].classList.toggle('active', parseInt(chips[i].dataset.sec, 10) === state.delay);
    }

    var sum = $('summaryLine');
    if (!state.enable) {
      sum.innerHTML = '总开关已关闭，开机时不会自动启动任何应用';
    } else if (n === 0) {
      sum.innerHTML = '尚未选择应用：在下方列表勾选需要自启的 App，然后点「保存配置」';
    } else {
      sum.innerHTML = '开机完成后延迟 <b>' + state.delay + '</b> 秒，依次' + (state.headless ? '<b>静默</b>' : '') + '启动 <b>' + n + '</b> 个应用（间隔约 2 秒）' + (state.headless ? '，屏幕不显示界面' : '');
    }
  }

  /* ============================ 操作：立即启动 / 刷新列表 / 日志 ============================ */

  function parseRunResult(out) {
    var parts = out.split('|');
    var res = { ok: 0, fail: 0, items: [] };
    for (var i = 1; i < parts.length; i++) {
      var seg = parts[i];
      var idx = seg.indexOf('=');
      if (idx <= 0) continue;
      var k = seg.slice(0, idx);
      var v = seg.slice(idx + 1);
      if (k === 'ok') res.ok = parseInt(v, 10) || 0;
      else if (k === 'fail') res.fail = parseInt(v, 10) || 0;
      else res.items.push({ pkg: k, ok: v === '1' });
    }
    return res;
  }

  function showRunResult(out) {
    var res = parseRunResult(out);
    $('resultTitle').textContent = res.fail > 0
      ? '已启动 ' + res.ok + ' 个，失败 ' + res.fail + ' 个'
      : '已启动 ' + res.ok + ' 个应用';

    var body = $('resultBody');
    body.innerHTML = '';
    if (res.items.length === 0) {
      var d = document.createElement('div');
      d.className = 'result-item';
      d.textContent = out;
      body.appendChild(d);
    }
    res.items.forEach(function (it) {
      var app = state.byKey[it.pkg];
      var div = document.createElement('div');
      div.className = 'result-item ' + (it.ok ? 'ok' : 'fail');
      var st = document.createElement('div');
      st.className = 'st';
      st.textContent = it.ok ? '✓' : '✕';
      var nm = document.createElement('div');
      nm.className = 'nm';
      nm.textContent = app ? app.label : it.pkg;
      var rs = document.createElement('div');
      rs.className = 'rs';
      rs.textContent = it.ok ? '启动成功' : '启动失败';
      div.appendChild(st);
      div.appendChild(nm);
      div.appendChild(rs);
      body.appendChild(div);
    });
    $('resultModal').classList.remove('hidden');
  }

  async function runNow() {
    if (state.busy) return;
    if (state.selected.length === 0) { toast('请先勾选要启动的应用'); return; }
    state.busy = true;
    var saved = await saveConfig(false);
    if (!saved) { state.busy = false; return; }

    showOverlay('正在启动已选应用…');
    await nextPaint();
    var r = await execCmd('sh ' + CTL + ' run manual', 120000);
    hideOverlay();
    state.busy = false;

    if (!r.ok) { toast('执行失败：' + (r.err || '未知错误')); return; }
    var out = (r.out || '').trim();
    if (out === 'NONE') { toast('没有配置任何自启应用'); return; }
    if (out.indexOf('DONE|') === 0) {
      showRunResult(out);
      if (state.tab === 'log') loadLog();
    } else {
      toast(out || '无返回内容');
    }
  }

  async function refreshApps() {
    if (state.busy) return;
    if (!hasKsu()) { toast('当前环境无法扫描应用'); return; }
    state.busy = true;
    var btn = $('btnRefreshApps');
    btn.classList.add('spinning');
    showOverlay('正在扫描已安装应用…\n大约需要 20 秒');
    await nextPaint();

    var r = await execCmd('sh ' + CTL + ' refresh', 90000);

    btn.classList.remove('spinning');
    hideOverlay();
    state.busy = false;

    if (r.ok && (r.out || '').trim() === 'OK') {
      try {
        await loadApps();
        renderList();
        updateCounts();
        toast('应用列表已更新：' + state.apps.length + ' 个条目（含 ' + countSysApps() + ' 个系统应用，其中 ' + countCompApps() + ' 个隐藏组件）');
      } catch (e) {
        toast('读取新列表失败：' + e.message);
      }
    } else {
      toast('扫描失败：' + ((r.out || '').trim() || r.err || '未知错误'));
    }
  }

  async function loadLog() {
    var box = $('logBox');
    if (!hasKsu()) { box.textContent = '当前环境无法读取日志'; return; }
    box.textContent = '正在读取…';
    var r = await execCmd('sh ' + CTL + ' log', 10000);
    if (!r.ok) { box.textContent = '读取失败：' + (r.err || '未知错误'); return; }
    var text = (r.out || '').split(LB).join('\n').trim();
    box.textContent = text || '暂无日志';
    box.scrollTop = box.scrollHeight;
  }

  async function clearLog() {
    if (!hasKsu()) return;
    var r = await execCmd('sh ' + CTL + ' clearlog', 10000);
    if (r.ok) { $('logBox').textContent = '暂无日志'; toast('日志已清空'); }
    else toast('清空失败');
  }

  function copyLog() {
    var text = $('logBox').textContent || '';
    if (!text || text === '暂无日志') { toast('没有可复制的日志'); return; }
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(ta);
      toast(ok ? '日志已复制' : '复制失败');
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast('日志已复制'); }, fallback);
    } else {
      fallback();
    }
  }

  /* ============================ 事件绑定 ============================ */

  function switchTab(name) {
    state.tab = name;
    var tabs = document.querySelectorAll('#tabs .tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('active', tabs[i].dataset.tab === name);
    }
    document.querySelectorAll('.tab-pane').forEach(function (p) {
      p.classList.toggle('active', p.id === 'tab-' + name);
    });
    document.body.classList.toggle('on-log', name === 'log');
    if (name === 'log') loadLog();
  }

  function bind() {
    $('tabs').addEventListener('click', function (e) {
      var t = e.target.closest('.tab');
      if (t) switchTab(t.dataset.tab);
    });

    $('chkEnable').addEventListener('change', function (e) {
      state.enable = !!e.target.checked;
      updateCounts();
    });

    $('chkSys').addEventListener('change', function (e) {
      state.showSys = !!e.target.checked;
      writeSysPref(state.showSys);
      updateCounts();
      renderList();
      if (state.showSys && state.appsLoaded) toast('已显示 ' + countSysApps() + ' 个系统应用/组件');
    });

    $('chkHeadless').addEventListener('change', function (e) {
      state.headless = !!e.target.checked;
      updateCounts();
      toast(state.headless ? '已开启静默启动，保存后生效' : '已关闭静默启动，保存后生效');
    });

    var delayInput = $('inpDelay');
    delayInput.addEventListener('input', function () {
      var v = parseInt(delayInput.value, 10);
      if (!isNaN(v) && v >= 0 && v <= 180) {
        state.delay = v;
        var chips = document.querySelectorAll('#delayChips .chip');
        for (var i = 0; i < chips.length; i++) {
          chips[i].classList.toggle('active', parseInt(chips[i].dataset.sec, 10) === v);
        }
      }
    });
    delayInput.addEventListener('change', function () {
      state.delay = clampDelay(delayInput.value);
      delayInput.value = String(state.delay);
      updateCounts();
    });

    $('delayChips').addEventListener('click', function (e) {
      var chip = e.target.closest('.chip');
      if (!chip) return;
      state.delay = clampDelay(chip.dataset.sec);
      delayInput.value = String(state.delay);
      updateCounts();
    });

    var searchInput = $('inpSearch');
    var searchTimer = null;
    searchInput.addEventListener('input', function () {
      $('btnClearSearch').classList.toggle('hidden', searchInput.value === '');
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () {
        state.query = searchInput.value;
        renderList();
      }, 60);
    });
    $('btnClearSearch').addEventListener('click', function () {
      searchInput.value = '';
      state.query = '';
      $('btnClearSearch').classList.add('hidden');
      renderList();
      searchInput.focus();
    });

    $('segFilter').addEventListener('click', function (e) {
      var btn = e.target.closest('.seg-btn');
      if (!btn) return;
      state.filter = btn.dataset.filter;
      var all = document.querySelectorAll('#segFilter .seg-btn');
      for (var i = 0; i < all.length; i++) {
        all[i].classList.toggle('active', all[i] === btn);
      }
      renderList();
    });

    $('appList').addEventListener('click', function (e) {
      var row = e.target.closest('.app-row');
      if (!row) return;
      toggleKey(row.dataset.pkg);
    });

    $('btnSave').addEventListener('click', function () { saveConfig(true); });
    $('btnRun').addEventListener('click', runNow);
    $('btnRefreshApps').addEventListener('click', refreshApps);

    $('btnLogRefresh').addEventListener('click', loadLog);
    $('btnLogCopy').addEventListener('click', copyLog);
    $('btnLogClear').addEventListener('click', clearLog);

    $('btnResultOk').addEventListener('click', function () {
      $('resultModal').classList.add('hidden');
    });
    $('resultModal').addEventListener('click', function (e) {
      if (e.target === $('resultModal')) $('resultModal').classList.add('hidden');
    });
  }

  /* ============================ 启动 ============================ */

  async function init() {
    state.showSys = readSysPref();
    bind();
    state.bridgeOk = hasKsu();
    if (!state.bridgeOk) $('bridgeWarn').classList.remove('hidden');

    if (state.bridgeOk) {
      try { await loadConfig(); } catch (e) { console.error(e); }
    }
    updateCounts();

    try {
      await loadApps();
      renderList();
    } catch (e) {
      state.appsLoaded = false;
      $('listMeta').textContent = '应用列表尚未生成';
      $('listEmpty').textContent = '应用列表尚未生成，点击右上角刷新按钮扫描已安装应用';
      $('listEmpty').classList.remove('hidden');
    }
    updateCounts();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();