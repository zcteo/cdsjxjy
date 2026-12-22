// ==UserScript==
// @name         成都市中小学教师继续教育网-线下培训助手
// @namespace    https://github.com/zcteo
// @version      1.4.2
// @description  课程自动回放，观看记录页面自动完成问卷；脚本仅供学习与技术交流使用，作者不承担任何责任。更新日期：2026-12-22
// @author       zcteo.cn@gmail.com
// @license      AGPL-3.0-only
// @match        https://www.cdsjxjy.cn/*
// @match        https://view.csslcloud.net/*
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addValueChangeListener
// @grant        GM_openInTab
// @grant        GM_info
// @grant        unsafeWindow
// @connect      www.cdsjxjy.cn
// @run-at       document-idle
// ==/UserScript==

// ***********************************特此声明***********************************************
// 仅供学习使用，作者不对该脚本产生的任何行为负责，严谨倒卖！！！
// 尊重作者权益，请勿在未经允许的情况下擅自修改代码和发布到其他平台！
// 仅支持 ad1a2087-a431-422f-a6cc-e28a8cb0dde8 问卷！
// ****************************************************************************************

; (function () {
    'use strict'
    const COURSE_LEVEL_ID = '7CE980E9-FDC1-45DC-9033-D9D12E7EA432' // 全学段
    const SCRIPT_VERSION = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '' // 油猴读取 @version
    const KEEPALIVE_INTERVAL = 600000 // 10min，定时请求列表接口防止 token 失效
    const WORKER_PROBE_INTERVAL = 2000 // 播放窗口探测播放按钮（兼计时步长）；主面板刷新 + 窗口监控同频
    const MONITOR_FALLBACK_INTERVAL = 30000 // monitorTick 兜底间隔：正常情况下由 GM_addValueChangeListener 事件驱动
    const START_TIMEOUT_MS = 75000 // 开窗后超过 75s 仍未起播（watchedSec 无增长），判定起播失败，关窗重开
    const STALL_MS = 180000 // 已起播窗口超过 180s 未推进 watchedSec，判定 worker 卡死，关窗重开（避开后台 tab 1 分钟一次的定时器节流）
    const MAX_START_RETRIES = 3 // 起播失败/卡死最多重开次数，超过则记为错误、继续后面的课程

    // 问卷答案库：key 为 queId，value 为固定的 recordList（提交时仅 projectId 改为对应 classId）
    // 新增其他问卷时，按同样结构追加一条即可
    const QUESTIONNAIRE_ANSWERS = {
        'ad1a2087-a431-422f-a6cc-e28a8cb0dde8': [
            { itemId: 'b13d23ca-54e9-4d55-813e-42c5580fd653', optionId: '7149e3d4-10ef-41ab-80d4-238dae63db95', selectOther: ' ' },
            { itemId: '3031e271-3f62-4d07-a422-4ac35023eb17', optionId: 'a34847f5-3ae9-46db-b856-386e83183d12' },
            { itemId: 'c4b6abb2-1660-4c56-8019-081bca0d3633', selectOther: ' ' },
            { itemId: '23f605d9-73c0-4fa5-a9ec-0deaf1d9ba4a', selectOther: ' ' },
            { itemId: 'fe26f29c-cfd8-4557-ba26-2ca3a48f80d4', optionId: '9843bce9-d05b-4e01-b1d1-8b111abb73c9' },
            { itemId: '548ab5b8-f735-476a-913b-b6c2d21434ca', optionId: 'bad58bf3-e658-4c64-bdb0-fdb9ae85dfe7' },
            { itemId: 'ccc38053-8440-4120-99cf-08274e8bfdd4', optionId: 'd437516d-df3c-4220-8a3f-651ae71be39b' },
            { itemId: 'fdddc2a7-b83c-49f6-b965-eff8edc11eb1', optionId: '259f3179-11c1-435e-916b-ba5e0fc8ebbc' },
            { itemId: '017a362d-d792-442c-9326-48594b92ab77', optionId: 'f027887a-e961-4fcc-b5cd-ba8d4982a993' },
            { itemId: '678c854e-ad96-4a3c-9a16-9afbe0c02b3e', optionId: '23c35de1-2f30-4a6e-b2f3-2ca8238bccaf' },
            { itemId: 'beda00b4-bd49-415c-98e9-1af0255a7902', optionId: '28cce181-3ea3-4465-9849-3c65bf1f55fa' },
            { itemId: 'fd77d202-c9a6-458c-ad12-f611c1975e95', selectOther: ' ' },
            { itemId: 'd040232d-b35e-4a77-a30d-d37dde1096e2', selectOther: ' ' },
        ],
    };

    // ---------- 通用 ----------

    // 日志前缀：人类可读时间到秒 + 标识，如「2026-07-12 13:01:02 [线下培训]」
    // 仅返回字符串、不调 console，故各调用点的 console.log 仍能在控制台定位到真实行号
    function logpre() {
        const d = new Date()
        const p2 = (n) => String(n).padStart(2, '0')
        const date = d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate())
        const time = p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds())
        return date + ' ' + time + ' [线下培训]'
    }

    function gmRequest(opts) {
        return new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                method: opts.method || 'GET',
                url: opts.url,
                headers: opts.headers || {},
                data: opts.data,
                responseType: opts.responseType,
                timeout: 20000,
                onload: (r) => resolve(r),
                onerror: (e) => reject(e),
                ontimeout: () => reject(new Error('timeout: ' + opts.url)),
            })
        })
    }

    // 本域接口鉴权：token 存于 localStorage.cdctetorage，header 名为 Token
    // 结构形如 {"user":{"session":{...,"token":"xxx"},"token":"xxx"}}
    function getToken() {
        try {
            const raw = localStorage.getItem('cdctetorage')
            if (!raw) return ''
            const obj = JSON.parse(raw)
            return (
                (obj && obj.token) ||
                (obj && obj.user && obj.user.token) ||
                (obj && obj.user && obj.user.session && obj.user.session.token) ||
                (obj && obj.session && obj.session.token) ||
                ''
            )
        } catch (e) {
            return ''
        }
    }

    function siteHeaders(json) {
        const h = {}
        if (json) h['Content-Type'] = 'application/json'
        const t = getToken()
        if (t) h['Token'] = t
        return h
    }

    // 兼容不同油猴管理器：body 可能在 responseText，也可能在 response(字符串或对象)
    function readJson(r) {
        if (r && r.response && typeof r.response === 'object') return r.response
        const txt = (r && r.responseText) || (r && typeof r.response === 'string' ? r.response : '')
        if (!txt) throw new Error('空响应 (status ' + (r && r.status) + ')')
        return JSON.parse(txt)
    }

    function escapeHtml(s) {
        return String(s).replace(/[&<>"]/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[m])
    }

    // 声音权限设置页地址（Chrome / Edge），用于引导用户给本站授予「声音/媒体自动播放」权限
    function getSoundPermissionUrl() {
        const ua = (navigator && navigator.userAgent) || ''
        return /Edg\//.test(ua) ? 'edge://settings/content/mediaAutoplay' : 'chrome://settings/content/sound'
    }

    // 弹窗权限设置页地址（Chrome / Edge），用于引导用户允许主站打开窗口（播放窗口、重新获取回放地址等）
    function getPopupPermissionUrl() {
        const ua = (navigator && navigator.userAgent) || ''
        return /Edg\//.test(ua) ? 'edge://settings/content/popups' : 'chrome://settings/content/popups'
    }

    // 复制文本到剪贴板（优先 Clipboard API，失败退回 execCommand）
    function copyTextFallback(text) {
        return new Promise((resolve, reject) => {
            try {
                const ta = document.createElement('textarea')
                ta.value = text
                ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0'
                document.body.appendChild(ta)
                ta.focus()
                ta.select()
                const ok = document.execCommand('copy')
                ta.remove()
                ok ? resolve() : reject(new Error('execCommand copy failed'))
            } catch (err) {
                reject(err)
            }
        })
    }
    function copyText(text) {
        const navs = [navigator]
        if (typeof unsafeWindow !== 'undefined' && unsafeWindow && unsafeWindow.navigator) navs.push(unsafeWindow.navigator)
        for (const n of navs) {
            if (n && n.clipboard && typeof n.clipboard.writeText === 'function') {
                try {
                    return n.clipboard.writeText(text).catch(() => copyTextFallback(text))
                } catch (err) { }
            }
        }
        return copyTextFallback(text)
    }

    // 用油猴 API 打开浏览器设置页：GM_openInTab 走扩展的 chrome.tabs.create，
    // 普通网页自己跳不了 chrome:// / edge:// 这类内部协议。返回 false 表示不可用，调用方退回复制地址。
    function openSettingsUrl(url) {
        if (typeof GM_openInTab !== 'function') return false
        try {
            GM_openInTab(url, { active: true })
            return true
        } catch (err) {
            console.warn(logpre(), 'GM_openInTab 打开设置页失败:', (err && err.message) || err)
            return false
        }
    }

    // ---------- 本地进度（GM 跨域共享）----------
    // progress[classId] = { className, recordid, watchedSec, targetSec, watchedAt }
    // watchedAt：最后一次推进 watchedSec 的时间戳（毫秒，worker 每次累加时写入），用于 2 天安全阀
    const PROGRESS_KEY = 'cdsjxjy_progress'
    const STALE_MS = 2 * 86400000 // 本地刷满但服务端仍未确认，超过 2 天判定刷课失败、重刷

    function getProgress() {
        return GM_getValue(PROGRESS_KEY, {}) || {}
    }
    function saveProgress(p) {
        GM_setValue(PROGRESS_KEY, p)
    }

    // ---------- 面板设置持久化（刷课门数、同时窗口数）----------
    const SETTINGS_KEY = 'cdsjxjy_settings'
    function getSettings() {
        return GM_getValue(SETTINGS_KEY, {}) || {}
    }
    function saveSettings(s) {
        GM_setValue(SETTINGS_KEY, Object.assign(getSettings(), s))
    }
    // 按 recordid 反查 classId（播放窗口只知 recordid）
    function findClassIdByRecordid(progress, recordid) {
        for (const k in progress) {
            if (progress[k] && progress[k].recordid === recordid) return k
        }
        return null
    }

    // ==================================================================
    // 播放窗口 worker：仅在 view.csslcloud.net 生效
    // 职责：每 WORKER_PROBE_INTERVAL 检查播放状态（有 video 看 video.paused，否则看播放按钮显隐）：
    //       在播则按 video.currentTime 增量累加 watchedSec；未播则点击播放，并在浏览器未放行有声自动播放时
    //       在页面顶部引导用户授予本站声音权限（不再用静音绕过）；
    //       持有 Screen Wake Lock 阻止自动息屏（仅页面可见时有效）
    // 规则：进度里找不到对应 recordid → 不接管；已刷满 → 停止接管
    // ==================================================================
    function runWorker() {
        function getUrlParam(name) {
            const r = new RegExp('(?:^|&)' + name + '=([^&]*)', 'i').exec(location.search.slice(1))
            return r ? decodeURIComponent(r[1]).split('?')[0] : ''
        }
        const recordid = getUrlParam('recordid')
        if (!recordid) return

        const RELOAD_GRACE = 3000 // 页面加载后给 SDK 自检时间，避免打断初始化
        const loadTs = Date.now()
        let probeTimer = null

        // ---------- 防息屏：Screen Wake Lock ----------
        // 播放窗口是顶层 HTTPS 页面，可直接申请 screen wake lock；仅在页面可见时有效，
        // 切后台/最小化会被浏览器自动释放，回到前台由 visibilitychange 重新申请。
        // 拿不到锁不影响刷课（只打日志）；系统自动睡眠仍需系统级兜底。
        let wakeLock = null
        let wakeLockPending = false
        let wakeLockWarned = false
        let workerStopped = false

        function getWakeLockApi() {
            const navs = [navigator]
            // 部分油猴管理器沙箱会包装 navigator，退回到页面原生对象再找一次
            if (typeof unsafeWindow !== 'undefined' && unsafeWindow && unsafeWindow.navigator) navs.push(unsafeWindow.navigator)
            for (const n of navs) {
                if (n && n.wakeLock && typeof n.wakeLock.request === 'function') return n.wakeLock
            }
            return null
        }

        function safeRelease(lock) {
            try {
                Promise.resolve(lock.release()).catch(() => { })
            } catch (err) { }
        }

        async function acquireWakeLock() {
            if (workerStopped || wakeLock || wakeLockPending) return
            if (document.visibilityState !== 'visible') return // 不可见时 request 会被拒，等 visibilitychange
            const api = getWakeLockApi()
            if (!api) {
                if (!wakeLockWarned) {
                    wakeLockWarned = true
                    console.warn(logpre(), '当前浏览器不支持 Wake Lock，无法阻止自动息屏，请自行保持系统常亮')
                }
                return
            }
            wakeLockPending = true
            try {
                const lock = await api.request('screen')
                if (workerStopped) {
                    safeRelease(lock)
                    return
                }
                wakeLock = lock
                wakeLockWarned = false
                console.log(logpre(), '已获取 Wake Lock：运行期间阻止自动息屏')
                lock.addEventListener('release', () => {
                    if (wakeLock !== lock) return // 主动释放，已由 releaseWakeLock 处理
                    wakeLock = null
                    console.log(logpre(), 'Wake Lock 已释放（页面切后台/最小化时浏览器会自动释放）')
                })
            } catch (err) {
                if (!wakeLockWarned) {
                    wakeLockWarned = true
                    console.warn(logpre(), '申请 Wake Lock 失败:', (err && err.message) || err)
                }
            } finally {
                wakeLockPending = false
            }
        }

        function releaseWakeLock() {
            if (!wakeLock) return
            const lock = wakeLock
            wakeLock = null
            safeRelease(lock)
        }

        function onVisibilityChange() {
            if (document.visibilityState === 'visible') acquireWakeLock()
        }
        document.addEventListener('visibilitychange', onVisibilityChange)

        function readEntry() {
            const p = getProgress()
            const cid = findClassIdByRecordid(p, recordid)
            if (!cid) return null
            return { classId: cid, data: p[cid] }
        }

        function stopAll() {
            workerStopped = true
            if (probeTimer) {
                clearInterval(probeTimer)
                probeTimer = null
            }
            releaseWakeLock()
            document.removeEventListener('visibilitychange', onVisibilityChange)
        }

        function playBtn() {
            return document.getElementsByClassName('iconfont iconbofang')[0] || null
        }
        function btnVisible(el) {
            return !!el && window.getComputedStyle(el).display !== 'none'
        }

        // 找页面中的 video（顶层 + 同源 iframe）。播放器在 iframe 里也能拿到；
        // 拿不到（跨域 iframe / 非 video 渲染）返回 null，退回按钮显隐判断。
        function findVideo() {
            const all = []
            const collect = (doc) => {
                if (!doc) return
                try {
                    const vs = doc.querySelectorAll('video')
                    for (let i = 0; i < vs.length; i++) all.push(vs[i])
                    const fs = doc.querySelectorAll('iframe')
                    for (let i = 0; i < fs.length; i++) {
                        let d = null
                        try {
                            d = fs[i].contentDocument
                        } catch (err) { }
                        if (d) collect(d)
                    }
                } catch (err) { }
            }
            collect(document)
            if (!all.length) return null
            for (const v of all) {
                if (!v.paused && !v.ended) return v // 优先取正在播放的
            }
            return all[0]
        }

        // ---------- 声音权限引导 ----------
        // 浏览器自动播放策略：没有用户手势时，有声播放会被拒（NotAllowedError）。
        // 不再用“静音”绕过，改为在播放窗口顶部引导用户到浏览器站点设置里给本站授予「声音」权限。
        const PERM_TIP_ID = 'cdsjxjy-perm-tip'

        // 查询当前文档的有声自动播放策略（Chrome/Edge 110+ 支持；不支持时返回 null）
        // 返回值：'allowed' 允许有声自动播放 / 'allowed-muted' 仅允许静音自动播放 / 'disallowed' 不允许自动播放
        function getAutoplayPolicy() {
            const navs = [navigator]
            if (typeof unsafeWindow !== 'undefined' && unsafeWindow && unsafeWindow.navigator) navs.push(unsafeWindow.navigator)
            for (const n of navs) {
                if (n && typeof n.getAutoplayPolicy === 'function') {
                    try {
                        return n.getAutoplayPolicy('mediaelement')
                    } catch (err) { }
                }
            }
            return null
        }

        function showPermTip() {
            if (document.getElementById(PERM_TIP_ID)) return
            if (!document.body) return
            const tip = document.createElement('div')
            tip.id = PERM_TIP_ID
            tip.style.cssText =
                'position:fixed;left:0;right:0;top:0;z-index:2147483647;padding:10px 14px;box-sizing:border-box;' +
                'background:#fffbe6;border-bottom:1px solid #ffe58f;color:#874d00;' +
                'font:13px/1.6 "Microsoft YaHei",Arial,sans-serif;text-align:left;'
            const text = document.createElement('span')
            text.textContent =
                '无法自动起播：请到浏览器站点设置里把本页「声音」权限设为允许' +
                '（Chrome：设置 → 隐私和安全 → 网站设置 → 更多内容设置 → 声音 → 允许播放声音；' +
                'Edge：设置 → Cookie 和网站权限 → 媒体自动播放 → 允许），授权后本窗口会自动继续播放。'
            const btnStyle =
                'margin-left:8px;padding:1px 8px;border:1px solid #d4b106;border-radius:3px;' +
                'background:#fff;color:#874d00;cursor:pointer;font-size:12px;'
            const openBtn = document.createElement('button')
            openBtn.textContent = '打开设置页'
            openBtn.style.cssText = btnStyle
            openBtn.onclick = () => {
                const url = getSoundPermissionUrl()
                if (!openSettingsUrl(url)) btn.textContent = '请复制地址：' + url
            }
            const btn = document.createElement('button')
            btn.textContent = '复制设置页地址'
            btn.style.cssText = btnStyle
            btn.onclick = () => {
                const url = getSoundPermissionUrl()
                copyText(url).then(
                    () => {
                        btn.textContent = '已复制'
                        setTimeout(() => (btn.textContent = '复制设置页地址'), 2000)
                    },
                    () => {
                        btn.textContent = '请手动打开：' + url
                    }
                )
            }
            tip.appendChild(text)
            tip.appendChild(openBtn)
            tip.appendChild(btn)
            document.body.appendChild(tip)
            console.warn(
                logpre(),
                '浏览器未放行有声自动播放：请在站点设置里允许本页播放声音（Chrome：设置 → 网站设置 → 声音；Edge：媒体自动播放 → 允许），recordid=' + recordid
            )
        }

        function hidePermTip() {
            const tip = document.getElementById(PERM_TIP_ID)
            if (tip) tip.remove()
        }

        // 刷新重试：给卡死的播放器一次重新初始化的机会；次数受限，避免无限刷新
        const RELOAD_KEY = 'cdsjxjy_worker_reload'
        function reloadForRetry(reason) {
            let n = 0
            try {
                n = Number(sessionStorage.getItem(RELOAD_KEY) || '0') || 0
            } catch (err) { }
            if (n >= 5) {
                console.warn(logpre(), '刷新重试已达上限，等待主窗口关窗重开:', reason)
                return
            }
            try {
                sessionStorage.setItem(RELOAD_KEY, String(n + 1))
            } catch (err) { }
            console.log(logpre(), '刷新页面重试:', reason)
            location.reload()
        }

        function addWatched(e, delta) {
            const p = getProgress()
            const d = p[e.classId]
            if (!d) return
            if (d.watchedSec < d.targetSec) {
                d.watchedSec = (d.watchedSec || 0) + delta
                d.watchedAt = Date.now()
                p[e.classId] = d
                saveProgress(p)
            }
            if (d.watchedSec >= d.targetSec) stopAll() // 已刷满
        }

        // 计时状态：按 video.currentTime 的真实增量累计，后台 tab 被节流（1 分钟一次 tick）也不会少算
        let lastCT = null // 上次 tick 时的 video.currentTime
        let lastCountAt = 0 // 上次计时时刻（毫秒）
        let notPlayingSince = 0 // 本次未起播起始时间（用于超时后显示声音权限引导）

        // 每 WORKER_PROBE_INTERVAL：能拿到 video 时以 video 的 paused 状态为准（按钮显隐只作兜底）；
        // 未播放 → 点击播放按钮；若浏览器未放行有声自动播放（没有用户手势），不静音、不做点击阶梯，
        // 而是在播放窗口顶部显示授予声音权限的引导，用户授权后下一个 tick 点击即可起播。
        probeTimer = setInterval(() => {
            const e = readEntry()
            if (!e) return // 不是本工具排进度的课，不打扰
            if (e.data.watchedSec >= e.data.targetSec) {
                stopAll()
                return
            } // 已刷满
            acquireWakeLock() // 确认接管后申请防息屏（幂等：仅在页面可见且未持有锁时发起）

            const el = playBtn()
            const v = findVideo()
            // 真正在播放：有 video 看 video.paused；没有 video 退回按钮显隐
            const playing = v ? !v.paused && !v.ended : !!el && !btnVisible(el)

            if (playing) {
                notPlayingSince = 0
                hidePermTip()
                const now = Date.now()
                let delta = 0
                if (v) {
                    const ct = Number(v.currentTime) || 0 // 防 NaN
                    if (lastCT != null && lastCountAt > 0) {
                        const ctDelta = ct - lastCT // 真实播放进度增量
                        const wallDelta = (now - lastCountAt) / 1000 // 实际经过时间
                        delta = Math.max(0, Math.min(ctDelta, wallDelta)) // 防拖进度条/倍速多计
                    }
                    lastCT = ct
                } else if (lastCountAt > 0) {
                    delta = (now - lastCountAt) / 1000 // 找不到 video 时退回墙钟
                }
                delta = Math.min(delta, 90) // 单次最多补 90s，防系统休眠唤醒后一次补爆
                lastCountAt = now
                if (delta > 0) addWatched(e, delta)
                return
            }

            // 未在播放：清空计时基线，暂停时间不计
            lastCT = null
            lastCountAt = 0
            if (!notPlayingSince) notPlayingSince = Date.now()

            if (!el && !v) {
                // 按钮与视频都还没渲染：宽限期内等 SDK 初始化，超过则刷新重试
                console.log(logpre(), '按钮未渲染, 等待SDK:', e.data.className)
                if (Date.now() - loadTs > RELOAD_GRACE) {
                    reloadForRetry('超宽限期仍未渲染: ' + e.data.className)
                }
                return
            }

            // 浏览器未放行有声自动播放（策略不是 allowed）或连续 6 秒仍未起播 → 显示授予声音权限的引导
            const policy = getAutoplayPolicy()
            if ((policy && policy !== 'allowed') || Date.now() - notPlayingSince > 6000) showPermTip()

            // 诊断信息：前台窗口也不等于有"用户手势"，Chrome 自动播放策略看的是 userActivation
            const ua = navigator.userActivation
            const diag =
                'vis=' +
                document.visibilityState +
                ' focus=' +
                document.hasFocus() +
                (ua ? ' active=' + ua.isActive + ' everActive=' + ua.hasBeenActive : '') +
                (v ? ' paused=' + v.paused + ' muted=' + v.muted + ' ready=' + v.readyState : ' no-video')

            if (el && btnVisible(el)) {
                el.click()
                console.log(logpre(), '点击播放(按钮可见):', e.data.className, diag)
            } else if (v) {
                // 按钮不可见但 video 确实暂停（播放器状态卡住）→ 直接尝试播放（不静音）
                console.log(logpre(), '播放器状态异常(按钮隐藏但 video 暂停)，尝试直接播放:', e.data.className, diag)
                try {
                    const pr = v.play()
                    if (pr && typeof pr.catch === 'function') {
                        pr.catch((err) => {
                            if (err && err.name === 'NotAllowedError') showPermTip()
                        })
                    }
                } catch (err) { }
            } else {
                console.log(logpre(), '未检测到可播放状态，等待下个周期:', e.data.className, diag)
            }
        }, WORKER_PROBE_INTERVAL)

        console.log(logpre(), 'worker 已加载' + (SCRIPT_VERSION ? ' v' + SCRIPT_VERSION : ''), ', recordid=' + recordid)
    }

    // ==================================================================
    // 主站控制台：仅在 www.cdsjxjy.cn 生效
    // ==================================================================

    // ---------- 接口 ----------
    async function fetchPlaybackList(pageNum, pageSize) {
        const body = {
            pageNum: Number(pageNum),
            pageSize: Number(pageSize),
            courseLevelId: COURSE_LEVEL_ID,
            courseSubjectId: '',
            isLive: '',
            className: '',
            date: '',
            courseType: '',
        }
        const r = await gmRequest({
            method: 'POST',
            url: 'https://www.cdsjxjy.cn/prod/offlinecourse/class/page/playback',
            headers: siteHeaders(true),
            data: JSON.stringify(body),
            responseType: 'json',
        })
        const json = readJson(r)
        if (json.code !== 200) throw new Error('列表接口返回: ' + json.msg)
        return (json.data && json.data.content) || []
    }

    async function fetchStudentFirst(classId) {
        const r = await gmRequest({
            url: 'https://www.cdsjxjy.cn/prod/offlineLiveRecord/studentlist?id=' + encodeURIComponent(classId),
            headers: siteHeaders(false),
            responseType: 'json',
        })
        const json = readJson(r)
        if (json.code !== 200) throw new Error('studentlist 返回: ' + json.msg)
        const arr = json.data || []
        return arr.length ? arr[0] : null
    }

    // 每门课在服务端要求时长之外额外加的随机余量（5~20 分钟，精确到秒，闭区间共 901 个取值）
    // 由 classId 做 hash 直接映射，纯函数无需存储：重启、清空进度后余量保持不变
    const PAD_MIN_SEC = 300 // 5 分钟
    const PAD_SPAN_SEC = 901 // 300~1200 秒（5~20 分钟）
    function padSecOf(classId) {
        let h = 2166136261 // FNV-1a 32 位
        const s = String(classId || '')
        for (let i = 0; i < s.length; i++) {
            h ^= s.charCodeAt(i)
            h = Math.imul(h, 16777619)
        }
        // 一次混淆，避免 GUID 类字符串低位规律导致余量扎堆
        h ^= h >>> 16
        h = Math.imul(h, 0x85ebca6b)
        h ^= h >>> 13
        return PAD_MIN_SEC + ((h >>> 0) % PAD_SPAN_SEC)
    }

    // 完成判定：isnormal===1；或 isnormal!==1 时 watchtime > liveTimeLimit（两者可能为 null）
    function isCompleted(status) {
        if (status.isnormal === 1) return true
        const wt = status.watchtime
        const lt = status.liveTimeLimit
        if (wt != null && lt != null && Number(wt) > Number(lt)) return true
        return false
    }

    async function checkStatus(classId) {
        const r = await gmRequest({
            url:
                'https://www.cdsjxjy.cn/prod/offlineLiveUserAction/checkPlaybackStatus?classId=' + encodeURIComponent(classId),
            headers: siteHeaders(false),
            responseType: 'json',
        })
        const json = readJson(r)
        if (json.code !== 200) throw new Error('checkPlaybackStatus 返回: ' + json.msg)
        return json.data || {}
    }

    // 取真实回放 URL（直接 window.open 它，等同手动打开播放窗口）
    async function fetchRecordUrl(recordid) {
        const r = await gmRequest({
            url: 'https://www.cdsjxjy.cn/prod/offlineLiveRecord/GetRecordUrl?recordid=' + encodeURIComponent(recordid),
            headers: siteHeaders(false),
            responseType: 'json',
        })
        const json = readJson(r)
        if (json.code !== 200 || !json.data) throw new Error('GetRecordUrl 返回: ' + json.msg)
        return json.data
    }

    // ---------- 问卷 ----------
    // 我的课程列表（含 lookdb / queId），用于筛选需要作答的问卷
    async function fetchMyPage(pageNum, pageSize) {
        const body = {
            className: '',
            pageNum: Number(pageNum),
            pageSize: Number(pageSize),
            isnormal: '0',
            isvote: '0',
        }
        const r = await gmRequest({
            method: 'POST',
            url: 'https://www.cdsjxjy.cn/prod/offlineLiveUserAction/mypage',
            headers: siteHeaders(true),
            data: JSON.stringify(body),
            responseType: 'json',
        })
        const json = readJson(r)
        if (json.code !== 200) throw new Error('mypage 返回: ' + json.msg)
        return (json.data && json.data.content) || []
    }

    // 提交一份问卷答案（projectId 用课程 classId）
    async function submitQuestionnaire(classId, queId) {
        const body = {
            projectId: classId,
            queId: queId,
            recordList: QUESTIONNAIRE_ANSWERS[queId],
        }
        const r = await gmRequest({
            method: 'POST',
            url: 'https://www.cdsjxjy.cn/prod/questionnaireRecord/BatchRecord',
            headers: siteHeaders(true),
            data: JSON.stringify(body),
            responseType: 'json',
        })
        const json = readJson(r)
        if (json.code !== 200) throw new Error('BatchRecord 返回: ' + json.msg)
        return json.data
    }

    // ---------- UI ----------
    let panel, tbody, statusEl
    const courses = [] // 显示用：{classId, className, status, watchedSec, targetSec, recordid, url, error, note, retries}
    const queue = [] // 待开窗课程
    const active = [] // {win, classId, startWatchedSec, lastWatchedSec, openedAt, lastProgressAt, started}

    // 面板内容：输入/按钮用站点 Element 的 class，外观跟原站一致
    function panelBodyHtml() {
        return (
            '<div>' +
            '<span id="ph_close" class="el-icon-close" title="关闭" style="position:absolute;top:12px;right:12px;cursor:pointer;font-size:16px;color:#909399"></span>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:8px">' +
            '刷课门数 <span class="el-input el-input--mini" style="width:50px"><input id="ph_count" class="el-input__inner" type="number" value="10" min="1" /></span>' +
            '同时窗口数 <span class="el-input el-input--mini" style="width:44px"><input id="ph_conc" class="el-input__inner" type="number" value="3" min="1" /></span>' +
            '<button id="ph_start" class="el-button el-button--primary el-button--mini">开始</button>' +
            '<button id="ph_stop" class="el-button el-button--danger el-button--mini" disabled>停止</button>' +
            '<button id="ph_clear" class="el-button el-button--danger el-button--mini">清除进度</button>' +
            '</div>' +
            '<div id="ph_hint" style="margin-bottom:6px;color:#909399;line-height:1.5">' +
            '<div>默认并发推荐 3；如果网络环境较差，请调小并发数。' +
            '<span id="ph_perm_guide" style="color:#409eff;cursor:pointer;margin-left:8px;user-select:none">查看说明</span></div>' +
            '</div>' +
            '<div id="ph_status" style="margin-bottom:6px;color:#909399">等待开始…</div>' +
            '<table style="width:100%;border-collapse:collapse">' +
            '<thead><tr>' +
            '<th style="text-align:left;border-bottom:1px solid #ebeef5;padding:4px">className</th>' +
            '<th style="text-align:right;border-bottom:1px solid #ebeef5;padding:4px;width:120px;white-space:nowrap">状态</th>' +
            '<th style="text-align:right;border-bottom:1px solid #ebeef5;padding:4px;width:120px;white-space:nowrap">已刷/目标(秒)</th>' +
            '</tr></thead><tbody id="ph_tbody"></tbody></table>' +
            '</div>'
        )
    }

    // Notification 外壳需要的样式（只注入一次）
    function injectPanelStyle() {
        if (document.getElementById('cdsjxjy-panel-style')) return
        const st = document.createElement('style')
        st.id = 'cdsjxjy-panel-style'
        st.textContent =
            '.cdsjxjy-notif{width:520px!important;max-width:92vw;max-height:80vh!important;overflow-y:auto!important;overflow-x:hidden!important;padding:12px 16px!important;z-index:999999!important;transition:none!important;}' +
            '.cdsjxjy-notif--survey{width:460px!important;}' +
            '.cdsjxjy-notif .el-notification__group{width:100%;margin-left:0!important;margin-right:0!important;}' +
            '.cdsjxjy-notif .el-notification__title{cursor:move;}' +
            '.cdsjxjy-notif .el-notification__content{margin-top:8px!important;}' +
            '.cdsjxjy-notif .el-notification__icon{display:none!important;}' +
            '.cdsjxjy-notif .el-notification__content p{margin:0;}' +
            '.cdsjxjy-notif.cdsjxjy-hidden{display:none!important;}' +
            '.cdsjxjy-notif .el-button[disabled]{opacity:.5;cursor:not-allowed;}' +
            '.cdsjxjy-notif .el-button + .el-button{margin-left:0!important;}' +
            '.cdsjxjy-notif input[type=number].el-input__inner{padding-left:6px!important;padding-right:2px!important;}'
        document.head.appendChild(st)
    }

    // 等站点的 Element UI 就绪（ELEMENT 是页面异步加载的全局对象）
    function waitElement(cb) {
        let warned = false
        const tryFind = () => {
            const EM = (typeof unsafeWindow !== 'undefined' && unsafeWindow && unsafeWindow.ELEMENT) || null
            if (EM && typeof EM.Notification === 'function') {
                cb(EM)
                return
            }
            if (!warned) {
                warned = true
                console.warn(logpre(), '未检测到站点的 ELEMENT，等待加载…')
            }
            setTimeout(tryFind, 500)
        }
        tryFind()
    }

    // 用 Notification 做外壳（只建一次，之后用 cdsjxjy-hidden 类切显隐）；返回 $el
    function createNotification(EM, opts) {
        injectPanelStyle()
        const base = EM.Notification(
            Object.assign(
                {
                    dangerouslyUseHTMLString: true,
                    duration: 0,
                    showClose: false,
                },
                opts
            )
        )
        // Element UI 2.x 返回 Vue 实例（$el 为 .el-notification），兼容返回 { $el } / { vm: { $el } }
        const node = (base && base.$el) || (base && base.vm && base.vm.$el) || null
        if (!node) {
            console.warn(logpre(), 'ELEMENT.Notification 返回异常')
            return null
        }
        // 两个面板分别在不同路由显示，各自从顶部 16px 开始（Element 默认会按已有实例累加 top 偏移）
        if (base && 'verticalOffset' in base) base.verticalOffset = 16
        return node
    }

    // 挂好引用、恢复设置、绑定事件
    function finishMount(node, dragHandle) {
        panel = node
        tbody = panel.querySelector('#ph_tbody')
        statusEl = panel.querySelector('#ph_status')

        // 恢复上次保存的刷课门数、同时窗口数
        const savedSettings = getSettings()
        if (savedSettings.count != null) panel.querySelector('#ph_count').value = savedSettings.count
        if (savedSettings.conc != null) panel.querySelector('#ph_conc').value = savedSettings.conc

        panel.querySelector('#ph_close').onclick = () => {
            panelClosedHash = location.hash
            panel.classList.add('cdsjxjy-hidden')
        }
        panel.querySelector('#ph_start').onclick = onStart
        panel.querySelector('#ph_stop').onclick = onStop
        panel.querySelector('#ph_clear').onclick = onClear
        panel.querySelector('#ph_perm_guide').onclick = showPermissionGuide

        if (dragHandle) makeDraggable(panel, dragHandle)
        applyRouteVisibility()
    }

    function buildUI() {
        if (panel) return
        waitElement((EM) => {
            const node = createNotification(EM, {
                title: '课程回放；刷课过程中请勿刷新页面，并允许本站打开窗口',
                message: panelBodyHtml(),
                customClass: 'cdsjxjy-notif',
            })
            if (node) finishMount(node, node.querySelector('.el-notification__title'))
        })
    }

    const TARGET_HASH = '#/offlineTraining/courseReplay'
    const SURVEY_HASH = '#/offlineTraining/viewingRecords'
    let panelClosedHash = null // 主面板手动关闭时的 hash；同一 hash 下不再自动出现
    let surveyClosedHash = null // 问卷面板手动关闭时的 hash；同一 hash 下不再自动出现
    let surveyPanel = null // 一键完成问卷面板
    let surveyTbody = null // 问卷表格 tbody
    let surveyStatusEl = null // 问卷状态栏
    let surveyBusy = false // 一键作答进行中，避免重复触发
    const surveys = [] // 待作答问卷列表 [{classId, className, queId, status, error}]

    // 问卷面板内容：同样用 Element 的 class
    function surveyBodyHtml() {
        return (
            '<div>' +
            '<span id="ph_q_close" class="el-icon-close" title="关闭" style="position:absolute;top:12px;right:12px;cursor:pointer;font-size:16px;color:#909399"></span>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:8px">' +
            'pageNum <span class="el-input el-input--mini" style="width:54px"><input id="ph_q_pn" class="el-input__inner" type="number" value="1" /></span>' +
            'pageSize <span class="el-input el-input--mini" style="width:60px"><input id="ph_q_ps" class="el-input__inner" type="number" value="1000" /></span>' +
            '<button id="ph_q_query" class="el-button el-button--primary el-button--mini" style="margin-left:10px">查询</button>' +
            '<button id="ph_q_all" class="el-button el-button--success el-button--mini" disabled>一键完成</button>' +
            '</div>' +
            '<div id="ph_q_status" style="margin-bottom:6px;color:#909399">请先点击查询…</div>' +
            '<table style="width:100%;border-collapse:collapse">' +
            '<thead><tr>' +
            '<th style="text-align:left;border-bottom:1px solid #ebeef5;padding:4px">课程名称</th>' +
            '<th style="text-align:right;border-bottom:1px solid #ebeef5;padding:4px;width:130px;white-space:nowrap">操作</th>' +
            '</tr></thead><tbody id="ph_q_tbody"></tbody></table>' +
            '</div>'
        )
    }

    // 一键完成问卷面板：仅在 viewingRecords 路由显示
    function buildSurveyPanel() {
        if (surveyPanel) return
        waitElement((EM) => {
            const node = createNotification(EM, {
                title: '自动完成问卷',
                message: surveyBodyHtml(),
                customClass: 'cdsjxjy-notif cdsjxjy-notif--survey',
            })
            if (!node) return
            surveyPanel = node
            surveyTbody = surveyPanel.querySelector('#ph_q_tbody')
            surveyStatusEl = surveyPanel.querySelector('#ph_q_status')

            surveyPanel.querySelector('#ph_q_close').onclick = () => {
                surveyClosedHash = location.hash
                surveyPanel.classList.add('cdsjxjy-hidden')
            }
            surveyPanel.querySelector('#ph_q_query').onclick = querySurveys
            surveyPanel.querySelector('#ph_q_all').onclick = onFillAll

            // 事件委托：点击某行「完成问卷」按钮
            surveyTbody.addEventListener('click', (e) => {
                const btn = e.target.closest('button[data-i]')
                if (!btn) return
                const i = Number(btn.getAttribute('data-i'))
                doOneSurvey(i)
            })

            makeDraggable(surveyPanel, surveyPanel.querySelector('.el-notification__title'))
            applySurveyVisibility()
        })
    }

    function setSurveyStatus(t) {
        if (surveyStatusEl) surveyStatusEl.textContent = t
    }

    // 查询待作答问卷：mypage 中 lookdb===1 且有已知答案的
    async function querySurveys() {
        if (surveyBusy) return
        const queryBtn = surveyPanel.querySelector('#ph_q_query')
        const allBtn = surveyPanel.querySelector('#ph_q_all')
        const pageNum = surveyPanel.querySelector('#ph_q_pn').value.trim() || '1'
        const pageSize = surveyPanel.querySelector('#ph_q_ps').value.trim() || '1000'
        queryBtn.disabled = true
        allBtn.disabled = true
        surveys.length = 0
        renderSurveys()
        try {
            setSurveyStatus('查询课程列表…')
            const list = await fetchMyPage(pageNum, pageSize)
            const todo = list.filter((item) => item.lookdb === 1 && QUESTIONNAIRE_ANSWERS[item.queId])
            for (const item of todo) {
                surveys.push({
                    classId: item.classId,
                    className: item.className,
                    queId: item.queId,
                    status: 'pending', // pending | doing | done | fail
                    error: null,
                })
            }
            renderSurveys()
            setSurveyStatus('共 ' + surveys.length + ' 个待作答问卷')
            allBtn.disabled = surveys.length === 0
        } catch (e) {
            setSurveyStatus('查询出错：' + ((e && e.message) || e))
        } finally {
            queryBtn.disabled = false
        }
    }

    function renderSurveys() {
        if (!surveyTbody) return
        surveyTbody.innerHTML = ''
        surveys.forEach((s, i) => {
            const tr = document.createElement('tr')
            let opHtml
            if (s.status === 'done') {
                opHtml = '<span style="color:#52c41a">已完成</span>'
            } else if (s.status === 'fail') {
                opHtml = '<button data-i="' + i + '" style="cursor:pointer;color:#ff4d4f">失败·重试</button>'
            } else if (s.status === 'doing') {
                opHtml = '<button disabled>作答中…</button>'
            } else {
                opHtml = '<button data-i="' + i + '" style="cursor:pointer">完成问卷</button>'
            }
            tr.innerHTML =
                '<td style="padding:4px;border-bottom:1px solid #f2f2f2">' +
                escapeHtml(s.className) +
                '</td>' +
                '<td style="padding:4px;border-bottom:1px solid #f2f2f2;text-align:right">' +
                opHtml +
                '</td>'
            surveyTbody.appendChild(tr)
        })
    }

    // 完成单个问卷；成功→done，失败→fail
    async function doOneSurvey(i) {
        const s = surveys[i]
        if (!s || s.status === 'doing' || s.status === 'done') return true
        s.status = 'doing'
        s.error = null
        renderSurveys()
        try {
            await submitQuestionnaire(s.classId, s.queId)
            s.status = 'done'
            console.log(logpre(), '作答成功：' + s.className)
            renderSurveys()
            return true
        } catch (e) {
            s.status = 'fail'
            s.error = (e && e.message) || '作答失败'
            console.log(logpre(), '作答失败：' + s.className, s.error)
            renderSurveys()
            return false
        }
    }

    // 一键完成：逐个完成所有未完成的问卷
    async function onFillAll() {
        if (surveyBusy) return
        if (surveys.length === 0) {
            setSurveyStatus('无待作答问卷，请先查询')
            return
        }
        surveyBusy = true
        const queryBtn = surveyPanel.querySelector('#ph_q_query')
        const allBtn = surveyPanel.querySelector('#ph_q_all')
        queryBtn.disabled = true
        allBtn.disabled = true
        let ok = 0,
            fail = 0
        try {
            for (let i = 0; i < surveys.length; i++) {
                if (surveys[i].status === 'done') {
                    ok++
                    continue
                }
                setSurveyStatus('正在作答 ' + (i + 1) + '/' + surveys.length + '：' + surveys[i].className)
                const success = await doOneSurvey(i)
                if (success) ok++
                else fail++
            }
            setSurveyStatus('全部完成：成功 ' + ok + '，失败 ' + fail + '（共 ' + surveys.length + '）')
        } finally {
            surveyBusy = false
            queryBtn.disabled = false
            allBtn.disabled = false
        }
    }

    function applySurveyVisibility() {
        if (!surveyPanel) return
        const match = location.hash.indexOf(SURVEY_HASH) === 0
        if (match) {
            if (location.hash === surveyClosedHash) return // 已在此路由手动关闭，保持隐藏
            if (!document.body.contains(surveyPanel)) document.body.appendChild(surveyPanel)
            surveyPanel.classList.remove('cdsjxjy-hidden')
        } else {
            surveyClosedHash = null // 离开该路由，重置关闭标记
            surveyPanel.classList.add('cdsjxjy-hidden')
        }
    }

    let wasOnReplayRoute = false
    function applyRouteVisibility() {
        applySurveyVisibility()
        if (!panel) return
        const match = location.hash.indexOf(TARGET_HASH) === 0
        if (match) {
            if (location.hash === panelClosedHash) return // 已在此路由手动关闭，保持隐藏
            if (!wasOnReplayRoute) {
                // 每次进入回放页都重新弹一次权限说明；点「知道了」之前不显示主面板
                wasOnReplayRoute = true
                permGuideShown = false
                permGuideAcknowledged = false
                maybeShowPermGuide()
            }
            if (!permGuideAcknowledged) {
                panel.classList.add('cdsjxjy-hidden')
                return
            }
            // SPA 切换路由可能把面板从 DOM 移除，这里确保重新挂载
            if (!document.body.contains(panel)) document.body.appendChild(panel)
            panel.classList.remove('cdsjxjy-hidden')
        } else {
            wasOnReplayRoute = false
            panelClosedHash = null // 离开该路由，重置关闭标记
            panel.classList.add('cdsjxjy-hidden')
        }
    }

    // ---------- 权限设置说明（一次性弹窗，样式同 play.user.js 的使用步骤提示） ----------
    let permGuideShown = false // 本次页面加载是否已自动弹过（只自动弹一次）
    let permGuideAcknowledged = false // 用户是否已点「知道了」；未确认前主面板保持隐藏
    const GUIDE_LINK_STYLE = 'color:#409eff;cursor:pointer;user-select:none'

    function flashGuideLabel(el, text, ms) {
        if (!el.dataset.label) el.dataset.label = el.textContent
        el.textContent = text
        clearTimeout(el._flashTimer)
        el._flashTimer = setTimeout(() => (el.textContent = el.dataset.label), ms)
    }

    // 给说明弹窗里的「打开设置页」「复制设置页地址」「点击域名复制」绑定动作（弹窗内容是 innerHTML，需手动绑定）
    function bindGuideActions() {
        const boxes = document.querySelectorAll('#cdsjxjy-guide-box')
        if (!boxes.length) return false
        boxes.forEach((box) => {
            box.querySelectorAll('[data-guide-act]').forEach((el) => {
                if (el.getAttribute('data-bound')) return
                el.setAttribute('data-bound', '1')
                el.onclick = () => {
                    const act = el.getAttribute('data-guide-act')
                    if (act === 'open-sound' || act === 'open-popup') {
                        const url = act === 'open-popup' ? getPopupPermissionUrl() : getSoundPermissionUrl()
                        if (!openSettingsUrl(url)) {
                            // 不支持 GM_openInTab 时退回复制
                            copyText(url).then(
                                () => flashGuideLabel(el, '已复制，请粘贴到地址栏', 3000),
                                () => flashGuideLabel(el, '请手动打开：' + url, 3000)
                            )
                        }
                    } else if (act === 'copy-host-sound' || act === 'copy-host-popup') {
                        const host = act === 'copy-host-popup' ? 'www.cdsjxjy.cn' : 'view.csslcloud.net'
                        copyText(host).then(
                            () => flashGuideLabel(el, '已复制', 1500),
                            () => flashGuideLabel(el, '请手动复制：' + host, 3000)
                        )
                    } else {
                        const url = act === 'copy-popup' ? getPopupPermissionUrl() : getSoundPermissionUrl()
                        copyText(url).then(
                            () => flashGuideLabel(el, '已复制', 2000),
                            () => flashGuideLabel(el, '请手动打开：' + url, 3000)
                        )
                    }
                }
            })
        })
        return true
    }
    function bindGuideActionsSoon(tries) {
        if (bindGuideActions()) return
        if ((tries || 0) < 30) setTimeout(() => bindGuideActionsSoon((tries || 0) + 1), 100)
    }

    function showPermissionGuide() {
        const EM = (typeof unsafeWindow !== 'undefined' && unsafeWindow && unsafeWindow.ELEMENT) || null
        if (!EM || !EM.MessageBox || typeof EM.MessageBox.alert !== 'function') return false
        try {
            const result = EM.MessageBox.alert(
                '<div id="cdsjxjy-guide-box">' +
                    '<p style="margin:0 0 6px">刷课会用到以下两个浏览器权限（点击域名可复制），遇到问题时点对应入口设置即可：</p>' +
                    '<div style="line-height:1.7">' +
                    '<div><b>1. 声音权限</b>（需添加 <b data-guide-act="copy-host-sound" title="点击复制" style="' + GUIDE_LINK_STYLE + '">view.csslcloud.net</b>）：播放窗口无法自动起播时，把该站的「声音」设为允许。' +
                    '<div style="margin-top:2px">' +
                    '<span data-guide-act="open-sound" style="' + GUIDE_LINK_STYLE + '">打开声音设置页</span>' +
                    '<span data-guide-act="copy-sound" style="' + GUIDE_LINK_STYLE + ';margin-left:12px">复制设置页地址</span>' +
                    '</div></div>' +
                    '<div style="margin-top:10px"><b>2. 弹窗权限</b>（需添加 <b data-guide-act="copy-host-popup" title="点击复制" style="' + GUIDE_LINK_STYLE + '">www.cdsjxjy.cn</b>）：提示「弹窗被拦截」时，把主站的「弹出式窗口和重定向」设为允许。' +
                    '<div style="margin-top:2px">' +
                    '<span data-guide-act="open-popup" style="' + GUIDE_LINK_STYLE + '">打开弹窗设置页</span>' +
                    '<span data-guide-act="copy-popup" style="' + GUIDE_LINK_STYLE + ';margin-left:12px">复制设置页地址</span>' +
                    '</div></div>' +
                    '</div>' +
                    '<p style="color:#909399;margin:6px 0 0">「打开…设置页」没反应时，请用「复制设置页地址」粘贴到地址栏打开。</p>' +
                    '</div>',
                '刷课权限设置说明',
                { confirmButtonText: '知道了', dangerouslyUseHTMLString: true }
            )
            bindGuideActionsSoon(0)
            return result
        } catch (err) {
            console.warn(logpre(), '显示权限设置说明失败:', (err && err.message) || err)
            return false
        }
    }
    function maybeShowPermGuide() {
        if (permGuideShown) return
        if (location.hash.indexOf(TARGET_HASH) !== 0) return
        permGuideShown = true
        const result = showPermissionGuide()
        if (result && typeof result.then === 'function') {
            // Element UI 的 MessageBox.alert 返回 Promise；点「知道了」/关闭/ESC 后都放行主面板
            const done = () => {
                permGuideAcknowledged = true
                applyRouteVisibility()
            }
            result.then(done, done)
        } else {
            // 无法弹窗（不支持 MessageBox / 老版本不返回 Promise）时不要挡住主面板
            permGuideAcknowledged = true
        }
    }

    function makeDraggable(el, handle) {
        let sx, sy, ox, oy, drag = false
        handle.addEventListener('mousedown', (e) => {
            drag = true
            sx = e.clientX
            sy = e.clientY
            const r = el.getBoundingClientRect()
            ox = r.left
            oy = r.top
            e.preventDefault()
        })
        document.addEventListener('mousemove', (e) => {
            if (!drag) return
            el.style.left = ox + (e.clientX - sx) + 'px'
            el.style.top = oy + (e.clientY - sy) + 'px'
            el.style.right = 'auto'
        })
        document.addEventListener('mouseup', () => (drag = false))
    }

    function setStatus(t) {
        if (statusEl) statusEl.textContent = t
    }

    // 秒数显示取整（watchedSec 是按 video.currentTime 增量累加的浮点数）
    function fmtSec(v) {
        return Math.floor(Number(v) || 0)
    }

    function render() {
        if (!tbody) return
        tbody.innerHTML = ''
        for (const c of courses) {
            const tr = document.createElement('tr')
            let statusText
            if (c.error) {
                statusText = '⚠' + c.error
            } else if (c.status === 'skipped') {
                statusText = c.note || '已跳过'
            } else if (c.status === 'done') {
                statusText = '已完成'
            } else if (c.status === 'running') {
                statusText = '刷课中'
            } else {
                statusText = '排队中'
            }
            const progress = fmtSec(c.watchedSec) + ' / ' + fmtSec(c.targetSec)
            tr.innerHTML =
                '<td style="padding:4px;border-bottom:1px solid #f2f2f2">' +
                escapeHtml(c.className) +
                '</td>' +
                '<td style="padding:4px;border-bottom:1px solid #f2f2f2;text-align:right">' +
                escapeHtml(statusText) +
                '</td>' +
                '<td style="padding:4px;border-bottom:1px solid #f2f2f2;text-align:right">' +
                escapeHtml(progress) +
                '</td>'
            tbody.appendChild(tr)
        }
    }

    // ---------- 主流程 ----------
    let started = false
    let stopped = false
    let concurrency = 3 // 同时打开的播放窗口数（pump/monitorTick 共用，需在模块作用域），默认 3
    let renderTimer = null
    let monitorTimer = null
    let keepaliveTimer = null // 每 10min 请求一次列表接口，防止 token 失效
    let monitorReady = false // 仅在列表/状态准备完成、monitor 开始工作后才响应进度变化事件

    // ---------- 后台保活：Web Lock ----------
    // Chrome 对隐藏标签页的 intensive throttling（5 分钟后定时器最多 1 分钟一次）有一条豁免：
    // 页面持有 Web Lock。开始刷课后持有一个永不释放的锁，让兜底定时器尽量不被降频（不支持的浏览器只打日志）。
    let keepAliveLockHeld = false
    let keepAliveLockRelease = null
    let keepAliveLockSeq = 0 // 防止“停止后立刻重新开始”时旧请求的回调覆盖新状态
    let keepAliveWarned = false

    function acquireKeepAliveLock() {
        if (keepAliveLockHeld) return
        const navs = [navigator]
        if (typeof unsafeWindow !== 'undefined' && unsafeWindow && unsafeWindow.navigator) navs.push(unsafeWindow.navigator)
        for (const n of navs) {
            if (n && n.locks && typeof n.locks.request === 'function') {
                keepAliveLockHeld = true
                const seq = ++keepAliveLockSeq
                try {
                    n.locks
                        .request('cdsjxjy-keepalive', () => new Promise((resolve) => {
                            if (seq === keepAliveLockSeq) keepAliveLockRelease = resolve
                        }))
                        .then(
                            () => {
                                if (seq !== keepAliveLockSeq) return
                                keepAliveLockHeld = false
                                keepAliveLockRelease = null
                            },
                            (err) => {
                                if (seq !== keepAliveLockSeq) return
                                keepAliveLockHeld = false
                                keepAliveLockRelease = null
                                console.warn(logpre(), '持有 Web Lock 失败:', (err && err.message) || err)
                            }
                        )
                } catch (err) {
                    keepAliveLockHeld = false
                    keepAliveLockRelease = null
                    console.warn(logpre(), '持有 Web Lock 异常:', (err && err.message) || err)
                }
                return
            }
        }
        if (!keepAliveWarned) {
            keepAliveWarned = true
            console.warn(logpre(), '当前浏览器不支持 Web Locks，无法缓解后台定时器节流')
        }
    }

    function releaseKeepAliveLock() {
        keepAliveLockSeq++
        const release = keepAliveLockRelease
        keepAliveLockRelease = null
        keepAliveLockHeld = false
        if (release) release()
    }

    // ---------- 进度变化事件驱动 ----------
    // 播放窗口 worker 每次写进度都会触发 GM_addValueChangeListener（扩展消息回调，不受后台 timer 节流影响），
    // 主窗口收到后立即跑一次 monitorTick()；另用 MONITOR_FALLBACK_INTERVAL 的低频定时器兜底。
    let progressListenerBound = false
    function bindProgressListener() {
        if (progressListenerBound) return true
        if (typeof GM_addValueChangeListener !== 'function') return false
        try {
            GM_addValueChangeListener(PROGRESS_KEY, function (name, oldVal, newVal, remote) {
                if (remote === false || !monitorReady || stopped) return
                monitorTick(true) // 只做调度判定；表格渲染交给 2s 的 renderTimer，避免每次进度变化都重绘
            })
            progressListenerBound = true
            return true
        } catch (err) {
            console.warn(logpre(), '注册进度变化监听失败:', (err && err.message) || err)
            return false
        }
    }

    async function onStart() {
        if (started) {
            setStatus('已在运行中')
            return
        }
        stopped = false
        const totalCount = parseInt(panel.querySelector('#ph_count').value.trim(), 10)
        concurrency = parseInt(panel.querySelector('#ph_conc').value.trim(), 10) || 3
        if (!totalCount) {
            alert('请填写刷课门数')
            return
        }
        saveSettings({ count: totalCount, conc: concurrency })
        acquireKeepAliveLock()

        started = true
        panel.querySelector('#ph_start').disabled = true
        panel.querySelector('#ph_stop').disabled = false
        panel.querySelector('#ph_clear').disabled = true

        renderTimer = setInterval(render, WORKER_PROBE_INTERVAL)
        keepaliveTimer = setInterval(() => {
            fetchPlaybackList(1, 1)
                .then(() => console.log(logpre(), 'token 保活请求成功'))
                .catch((err) => console.warn(logpre(), 'token 保活请求失败', err))
        }, KEEPALIVE_INTERVAL)

        try {
            setStatus('获取课程列表…')
            const list = await fetchPlaybackList(1, totalCount)
            courses.length = 0
            queue.length = 0
            active.length = 0
            for (const item of list) {
                courses.push({
                    classId: item.id,
                    className: item.className,
                    status: 'pending',
                    watchedSec: 0,
                    targetSec: 0,
                    recordid: null,
                    url: null,
                    error: null,
                    note: null,
                    retries: 0,
                })
            }
            render()

            setStatus('判定学习状态…')
            for (const c of courses) {
                if (stopped) break
                try {
                    const status = await checkStatus(c.classId)
                    const p = getProgress()
                    const ex = p[c.classId]

                    if (isCompleted(status)) {
                        c.status = 'skipped'
                        c.note = '服务端已完成'
                        if (ex) {
                            // 服务端已确认，本地记录已完成使命，清掉
                            delete p[c.classId]
                            saveProgress(p)
                        }
                        render()
                        continue
                    }

                    const padSec = padSecOf(c.classId)
                    c.targetSec = (Number(status.liveTimeLimit) - Number(status.watchtime)) * 60 + padSec
                    console.log(logpre(), '未完成，目标学习秒数:', c.className, c.targetSec, '（含随机余量 ' + padSec + ' 秒）')

                    // 服务端未确认，但本地已刷满：
                    //   距刷满 < 2 天 → 跳过（等服务端刷新，不重复刷）
                    //   距刷满 ≥ 2 天 → 服务端仍未认，判定刷课失败，重刷
                    if (ex && (ex.watchedSec || 0) >= c.targetSec) {
                        const age = Date.now() - (ex.watchedAt || 0)
                        if (age < STALE_MS) {
                            c.status = 'skipped'
                            c.note = '本地已刷满，待服务端刷新'
                            c.watchedSec = ex.watchedSec
                            render()
                            continue
                        }
                        console.log(logpre(), '本地已刷满超 2 天服务端仍未确认，重刷:', c.className)
                    } else if (ex) {
                        // 本地未刷满 → 沿用已刷 watchedSec 续刷
                        c.watchedSec = ex.watchedSec || 0
                    }

                    const stu = await fetchStudentFirst(c.classId)
                    if (!stu || !stu.recordid) {
                        c.status = 'error'
                        c.error = '无回放记录'
                        render()
                        continue
                    }
                    c.recordid = stu.recordid
                    c.url = await fetchRecordUrl(c.recordid)
                    queue.push(c)
                } catch (e) {
                    c.status = 'error'
                    c.error = (e && e.message) || '初始化失败'
                    console.error(logpre(), '初始化失败', c.className, e)
                }
                render()
            }

            if (stopped) {
                finishRun('已停止')
                return
            }
            setStatus('开始刷课…')
            pump()
            const eventDriven = bindProgressListener()
            monitorReady = true
            monitorTimer = setInterval(monitorTick, eventDriven ? MONITOR_FALLBACK_INTERVAL : WORKER_PROBE_INTERVAL)
            console.log(
                logpre(),
                eventDriven
                    ? 'monitor 由进度变化事件驱动，兜底间隔 ' + MONITOR_FALLBACK_INTERVAL / 1000 + 's'
                    : '未检测到 GM_addValueChangeListener，monitor 退回 ' + WORKER_PROBE_INTERVAL / 1000 + 's 轮询'
            )
        } catch (e) {
            setStatus('出错：' + ((e && e.message) || e))
            finishRun()
        }
    }

    // 按并发数从队列开窗；开窗前先把进度写入 GM，供 worker 接管
    // 串行起播：同一时间只允许一个"已开但未确认起播"的窗口，避免多窗口初始化竞争
    let pumpBusy = false // pump 里有异步取地址，防止重入/提前判定全部完成
    async function pump() {
        if (stopped || pumpBusy) return
        // 已有窗口尚未起播时，等它起播（或由 monitorTick 的起播超时关掉）
        const pendingStart = active.some((a) => !a.started)
        if (pendingStart) return
        if (!queue.length || active.length >= concurrency) return

        pumpBusy = true
        try {
            while (!stopped && active.length < concurrency && queue.length) {
                const c = queue.shift()
                // 重开的窗口：重新取一次回放地址（长时间挂机后旧地址可能已过期）
                if (c.retries > 0) {
                    try {
                        const fresh = await fetchRecordUrl(c.recordid)
                        if (fresh) c.url = fresh
                    } catch (err) {
                        console.warn(logpre(), '重开前刷新回放地址失败:', c.className, (err && err.message) || err)
                    }
                    if (stopped) return
                }
                const p = getProgress()
                p[c.classId] = {
                    className: c.className,
                    recordid: c.recordid,
                    watchedSec: c.watchedSec || 0,
                    targetSec: c.targetSec,
                }
                saveProgress(p)

                const win = window.open(c.url)
                if (!win) {
                    c.status = 'error'
                    c.error = '弹窗被拦截，请允许本站弹窗'
                    render()
                    continue // 继续尝试下一门
                }
                if (c.retries > 0) {
                    // 重开时把窗口带到前台，避免后台/被遮挡状态下自动播放被拦
                    try {
                        win.focus()
                    } catch (e) { }
                }
                active.push({
                    win,
                    classId: c.classId,
                    startWatchedSec: c.watchedSec || 0, // 起播判定基线
                    lastWatchedSec: c.watchedSec || 0, // 上次观察到的 watchedSec
                    openedAt: Date.now(), // 开窗时间
                    lastProgressAt: Date.now(), // 最后一次 watchedSec 增长时间
                    started: false, // watchedSec 增长后置 true
                })
                c.status = 'running'
                console.log(
                    logpre(),
                    '已打开播放窗口:',
                    c.className,
                    c.retries > 0 ? '(第 ' + c.retries + ' 次重开)' : ''
                )
                render()
                break // 开一个就停，等它起播（或它已在前台立即起播由 monitorTick 确认后继续）
            }
        } catch (err) {
            console.error(logpre(), '开窗流程出错:', err)
        } finally {
            pumpBusy = false
        }
    }

    // 关闭播放窗口（跨域允许主窗口关自己 open 的窗）
    function closeWin(w) {
        try {
            w.close()
        } catch (e) { }
    }

    // 关窗后重开：放回队首并返回 true；重开次数用尽则记为错误并返回 false
    function requeueCourse(c, errLabel, exhaustedLog) {
        c.retries = (c.retries || 0) + 1
        if (c.retries > MAX_START_RETRIES) {
            c.status = 'error'
            c.error = errLabel + '(已重开' + (c.retries - 1) + '次)'
            console.log(logpre(), exhaustedLog, c.className)
            render()
            return false
        }
        c.status = 'pending'
        queue.unshift(c)
        render()
        return true
    }

    // 读 watchedSec 判起播/到点关窗；窗口提前关闭则标记错误；空位则 pump
    // skipRender=true 表示由进度变化事件触发，只做判定（表格渲染交给 renderTimer）
    function monitorTick(skipRender) {
        if (stopped) return
        const p = getProgress()
        for (let i = active.length - 1; i >= 0; i--) {
            const a = active[i]
            const c = courses.find((x) => x.classId === a.classId)
            const entry = p[a.classId]
            if (entry && (entry.watchedSec || 0) > (c.watchedSec || 0)) c.watchedSec = entry.watchedSec || 0

            // 记录最后一次进度推进时间（用主窗口自己的时钟，不依赖 worker 写入的 watchedAt）
            if (c.watchedSec > (a.lastWatchedSec || 0)) {
                a.lastWatchedSec = c.watchedSec
                a.lastProgressAt = Date.now()
            }

            // watchedSec 相比开窗时增长 → 确认已起播，允许开下一个窗口
            if (!a.started && c.watchedSec > a.startWatchedSec) {
                a.started = true
                console.log(logpre(), '已确认起播:', c.className, 'watchedSec=', fmtSec(c.watchedSec))
            }

            let closed = false
            try {
                closed = a.win.closed
            } catch (e) {
                closed = true
            }

            // 起播超时：窗口仍开着，但开窗后 START_TIMEOUT_MS 内 watchedSec 一直没增长
            // （worker 反复"点击播放"却起不来，或进度里找不到记录）→ 关窗重开。
            // 没有这段的话 pendingStart 会一直为 true，pump 永远不开下一门，整个队列卡死。
            if (!closed && !a.started && Date.now() - a.openedAt > START_TIMEOUT_MS) {
                closeWin(a.win)
                active.splice(i, 1)
                if (requeueCourse(c, '起播超时', '起播超时且重开次数用尽，跳过该课程:')) {
                    console.log(
                        logpre(),
                        '起播超时',
                        START_TIMEOUT_MS / 1000,
                        's，关窗重开(' + c.retries + '/' + MAX_START_RETRIES + '):',
                        c.className
                    )
                }
                continue
            }

            // 卡死检测：窗口仍开着、已起播、但超过 STALL_MS 未推进 → worker 卡死
            // 关窗并放回队列头重开（用户手动关窗时 closed 已为 true，不会走到这里）
            if (!closed && a.started && c.watchedSec < c.targetSec) {
                if (Date.now() - (a.lastProgressAt || a.openedAt) > STALL_MS) {
                    closeWin(a.win)
                    active.splice(i, 1)
                    if (requeueCourse(c, '卡死', 'worker 卡死且重开次数用尽，跳过该课程:')) {
                        console.log(logpre(), 'worker 卡死超', STALL_MS / 1000, 's，关窗重开:', c.className)
                    }
                    continue
                }
            }

            // 到目标时长 → 主窗口关窗
            if (!closed && c.watchedSec >= c.targetSec) {
                closeWin(a.win)
                closed = true
                c.status = 'done'
                console.log(logpre(), '达到目标时长，已关闭窗口:', c.className, fmtSec(c.watchedSec), '>=', fmtSec(c.targetSec))
            }

            if (closed) {
                // 关闭但未达标 → 标记错误（不自动重开，避免循环）
                if (c.status !== 'done') {
                    c.status = 'error'
                    c.error = '窗口提前关闭'
                }
                active.splice(i, 1)
            }
        }

        pump()

        // 队列空、活动窗口空、无排队中课程 → 全部完成（pump 正在异步取地址时不算）
        const allDone = courses.every((c) => c.status === 'done' || c.status === 'skipped' || c.status === 'error')
        if (!stopped && !pumpBusy && queue.length === 0 && active.length === 0 && allDone) {
            finishRun('全部刷课完成')
        }
        if (!skipRender) render()
    }

    function finishRun(msg) {
        started = false
        monitorReady = false
        releaseKeepAliveLock()
        if (renderTimer) {
            clearInterval(renderTimer)
            renderTimer = null
        }
        if (monitorTimer) {
            clearInterval(monitorTimer)
            monitorTimer = null
        }
        if (keepaliveTimer) {
            clearInterval(keepaliveTimer)
            keepaliveTimer = null
        }
        for (const a of active) closeWin(a.win)
        active.length = 0
        queue.length = 0
        panel.querySelector('#ph_start').disabled = false
        panel.querySelector('#ph_stop').disabled = true
        panel.querySelector('#ph_clear').disabled = false
        if (msg) setStatus(msg)
        render()
    }

    function onStop() {
        stopped = true
        finishRun('已停止')
    }

    function onClear() {
        if (started) return // 运行中不允许清除
        saveProgress({})
        courses.length = 0
        render()
        setStatus('已清除本地进度')
    }

    // ---------- 启动 ----------
    // 播放窗口：仅运行 worker
    if (location.host.indexOf('view.csslcloud.net') === 0) {
        runWorker()
        return
    }

    let inited = false
    function init() {
        if (inited) return
        inited = true
        console.log(logpre(), '脚本已加载' + (SCRIPT_VERSION ? ' v' + SCRIPT_VERSION : ''), '@', location.href)
        buildUI()
        buildSurveyPanel()
        window.addEventListener('hashchange', applyRouteVisibility)
        window.addEventListener('popstate', applyRouteVisibility)
        // 兜底：SPA 用 history.pushState 切换路由不触发 hashchange，
        // 且可能把面板移出 DOM，这里每 500ms 校正一次显隐与挂载
        setInterval(applyRouteVisibility, 500)
    }

    if (document.body) init()
    else window.addEventListener('DOMContentLoaded', init)
})()
