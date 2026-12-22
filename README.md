# 成都市中小学教师继续教育网 · 油猴脚本

## 免责声明

- 本仓库脚本**仅供学习与技术交流使用**，请在下载后 24 小时内删除。
- 脚本**完全免费**，严禁倒卖、收费分发；若你是通过购买所得，请找卖家退款。
- 脚本通过模拟页面操作完成学习流程，使用产生的一切后果（包括但不限于账号、学分、考核等）由使用者自行承担，作者不承担任何责任。
- `play.user.js` 基于原作者（Zed）的脚本修改，请尊重原作者权益，未经允许请勿擅自修改并发布到其他平台
- `replay.user.js` 为本仓库作者原创。
- 如本仓库内容侵犯了你的权益，请联系删除。

## 脚本简介

仓库包含两个 Tampermonkey 脚本，分别对应网站的「在线学习」与「线下培训」两块业务。

### play.user.js —— 在线挂机学习 / 自动学习记录

- 原作者：Zed（本仓库在其 2.1.1 基础上做了修复与整理）
- 匹配站点：`*://www.cdsjxjy.cn/cdcte/*`
- 功能：
  - 自动在「我的课程」里挑选还没学满学时的课程并进入播放页；
  - 学习过程中自动处理弹出的「其他课程正在学习」确认框；
  - 心跳响应里出现验证码时，自动把验证码填入弹窗并提交；
  - 学时刷满后自动添加学习记录，然后切到下一门未完成课程，循环直到全部学完；
  - 页面右上角显示提示通知（`#/user/center` 显示使用步骤引导）。
- 依赖/授权：`unsafeWindow`、`GM_xmlhttpRequest`、`@connect api.cdsjxjy.cn`

### replay.user.js —— 线下培训回放助手 / 一键完成问卷

- 匹配站点：`https://www.cdsjxjy.cn/*`、`https://view.csslcloud.net/*`
- 功能：
  - 「课程回放」页右上角显示控制面板（用站点 Element UI 的 `Notification` 做外壳，与「一键完成问卷」面板同一套做法），可设置**刷课门数**与**同时窗口数**，点击「开始」后自动逐门刷课；
    面板说明：默认并发推荐 3；如果网络环境较差，请调小并发数。**每次进入回放页**都会先弹「刷课权限设置说明」弹窗（Element `MessageBox.alert`，样式同 `play.user.js` 的使用步骤提示），只说明需要添加的地址（`view.csslcloud.net` / `www.cdsjxjy.cn`，点击域名可复制）并在弹窗内提供「打开声音设置页」「打开弹窗设置页」「复制设置页地址」入口（不再写 Chrome/Edge 菜单路径）；**点「知道了」后才显示主面板**，主面板只保留一个「查看说明」入口；
  - 自动跳过服务端已完成/本地已刷满的课程；
  - 播放窗口自动点击播放，按视频真实进度（`video.currentTime` 增量，单次最多 90s）累计已观看时长，达到目标时长自动关窗、开下一门；
  - 起播引导：不再通过静音绕过浏览器的有声自动播放限制；检测到浏览器未放行有声自动播放（`navigator.getAutoplayPolicy` 不是 `allowed`）或连续 6 秒仍未起播时，
    在播放窗口顶部显示引导条、在「刷课权限设置说明」弹窗中提供设置页入口，提示用户到浏览器站点设置给 `view.csslcloud.net` 授予「声音/媒体自动播放」权限（「打开声音设置页」通过 `GM_openInTab` 走扩展 API 打开 `chrome://settings/content/sound` / `edge://settings/content/mediaAutoplay`，并带「复制设置页地址」备用），授权后自动继续播放；
    开窗 75 秒（`START_TIMEOUT_MS`）仍未起播则关窗重开（每门最多 3 次，之后记为错误并继续下一门，不再卡死队列）；
  - 弹窗权限引导：在说明弹窗/播放窗口引导中提供「打开弹窗设置页」「复制设置页地址」入口，引导把 `www.cdsjxjy.cn` 的「弹出式窗口和重定向」设为允许（Chrome：`chrome://settings/content/popups`，Edge：`edge://settings/content/popups`）；
  - 播放窗口持有 Screen Wake Lock，运行期间阻止自动息屏（页面需保持可见，切后台/最小化会释放）；
  - 内置卡死检测（未起播 75 秒 / 已起播 180 秒未推进自动关窗重开）、token 保活（每 10 分钟发一次请求）和本地进度持久化；
  - 主面板调度：开始刷课后持有 Web Lock 缓解 Chrome 后台标签页的 intensive throttling；窗口监控改为由 worker 写进度触发 `GM_addValueChangeListener` 事件驱动，另保留 30 秒低频兜底定时器；
  - 「观看记录」页提供「一键完成问卷」面板，自动查询并批量提交固定答案。
- 依赖/授权：`GM_xmlhttpRequest`、`GM_setValue`、`GM_getValue`、`GM_addValueChangeListener`、`GM_openInTab`、`GM_info`、`unsafeWindow`、`@connect www.cdsjxjy.cn`
- 注意：问卷答案目前仅适配 `ad1a2087-a431-422f-a6cc-e28a8cb0dde8` 这一份问卷；新增问卷需按 `QUESTIONNAIRE_ANSWERS` 的结构补充。

## 实现原理

### play.user.js

1. **拦截 XHR 响应**
   - 重写 `XMLHttpRequest.prototype.open`，对目标接口的请求对象在 `responseText` 上挂一个 getter。
   - 页面读取 `responseText` 时（axios 读取响应文本），顺手把响应交给 `trigger()` 解析并缓存进 `dataMap`。
   - 目标接口按**路径后缀**匹配（兼容相对路径与 `https://api.cdsjxjy.cn/prod/...` 绝对地址）：
     - `/prod/stu/student/course/page/selected`（我的课程）
     - `/prod/stu/student/course/study/start`（开始学习）
     - `/prod/stu/student/course/study/heartbeat`（学习心跳）

2. **心跳驱动流程**
   - `handleStart()`：从 start 响应判断课程是否已学满；若响应 `hasOther` 则点击确认框的「确定」按钮。
   - `handleCourseHeartbeat()`：每次心跳用 `data.duration` 与 start 响应里的 `requiredTime` 比较；
     - 学满 → `handleCourseFinished()`：调用学习记录接口、重新拉课程列表、`handleRunCoursePage()` 自动选下一门课并跳转；
     - `verifyCode` 非 null → `fillVerifyCode()`：轮询等待 `.el-dialog__wrapper` 渲染出输入框与 `.submit` 按钮，
       填入验证码 → 派发 `input` 事件（让 Vue 的 v-model 更新）→ 点击提交；
     - 等待弹窗渲染最多重试 15 次（300ms/次），失败时 `console.warn`。

3. **主动请求**
   - 用 `GM_xmlhttpRequest` 调 `https://api.cdsjxjy.cn`（页面 axios 的 baseURL 是 `https://api.cdsjxjy.cn/prod`）：
     - `GET /prod/stu/learning/record/get`、`POST /prod/stu/learning/record`（学习记录）
     - `POST /prod/stu/student/course/page/selected`（课程列表）
   - token 取自 `localStorage.cdctetorage.user.token`，请求头带 `Token`、`X-Client-Type: student`。

4. **路由与提示**
   - 劫持 `history.pushState / replaceState`，并监听 `hashchange / popstate`，统一派发 `urlchange` → `begin()`，
     根据 `location.hash` 切换「使用步骤」弹窗 / 「自动学习中」通知。

### replay.user.js

1. **双角色（跨域协作）**
   - `www.cdsjxjy.cn` 主页面：控制面板 + 调度；
   - `view.csslcloud.net` 播放窗口：worker。
   - 两者通过 `GM_setValue / GM_getValue` 共享进度（`cdsjxjy_progress`），按 `recordid` 反查 `classId`。

2. **主流程**
   - 面板「开始」→ `POST /prod/offlinecourse/class/page/playback` 拉课程列表（按刷课门数）；
   - 逐门 `checkPlaybackStatus`：
     - `isnormal === 1` 或 `watchtime > liveTimeLimit` → 视为已完成，跳过；
     - 否则计算目标秒数：`(liveTimeLimit - watchtime) * 60 + padSec`，`padSec` 是按 `classId` 做 hash 映射的 5~20 分钟随机余量（300~1200 秒，纯函数不落盘，跨重启稳定）；
     - `studentlist` 取 `recordid` → `GetRecordUrl` 取回放地址 → 入队；
   - `pump()` 按「同时窗口数」用 `window.open(url)` 开播放窗，开窗前先把该课进度写入 GM；
     重开窗口时会重新调 `GetRecordUrl`（长时间挂机后旧地址可能已过期）并 `focus()` 到前台；
   - `monitorTick()`：由 worker 写入进度通过 `GM_addValueChangeListener` 事件驱动（另有 30 秒兜底定时器 `MONITOR_FALLBACK_INTERVAL`），不再每 2 秒轮询；`watchedSec` 增长即确认起播；开窗 75 秒（`START_TIMEOUT_MS`）未起播、或已起播 180 秒不推进则关窗重开
     （每门最多重开 3 次，超过记为错误并继续后面的课程）；达到目标时长关窗并标记完成；
   - 全部完成/出错后 `finishRun()` 清理定时器与窗口。

3. **面板（Element Notification 外壳）**
   - 主控制面板与「一键完成问卷」面板都用站点的 `unsafeWindow.ELEMENT.Notification` 做外壳（`waitElement()` 每 500ms 轮询直到 `ELEMENT` 就绪）：
     `Notification({ title, message: 面板 HTML, dangerouslyUseHTMLString: true, duration: 0, showClose: false, customClass: 'cdsjxjy-notif' })`，
     用返回的 `$el` 当容器（主面板宽 520px；问卷面板加 `cdsjxjy-notif--survey`，宽 460px，刚好放下一排输入框和按钮）。
   - 面板只建一次，显隐靠切换 `cdsjxjy-hidden` 类（CSS `display:none!important`），不改 Notification 的 `visible`；
     关闭按钮是面板内容里的 `#ph_close` / `#ph_q_close`（`el-icon-close`，绝对定位在面板右上角）；拖拽用 Notification 的标题 `.el-notification__title`；
     创建后把实例的 `verticalOffset` 重置为 16，两块面板各自从顶部开始（它们在不同路由显示）。
   - 输入框/按钮用站点的 `el-input el-input--mini`、`el-button el-button--primary/--danger/--success/--small/--text` 等 class；
     注入的 `#cdsjxjy-panel-style` 把 Notification 宽度覆为 520px（问卷面板 460px）、去内边距/图标、z-index 提到 999999、禁用过渡动画。
   - 主面板静态提示 `#ph_hint` 只保留一句并发说明与一个「查看说明」入口。每次进入回放页（页面加载或路由切换到 `#/offlineTraining/courseReplay`）都会重置状态并调用 Element `MessageBox.alert` 弹「刷课权限设置说明」一次（离开回放路由后再次进入会重新弹；弹窗只写需添加的 `view.csslcloud.net` / `www.cdsjxjy.cn`（点击域名可复制）与「打开声音设置页」「打开弹窗设置页」「复制设置页地址」动作，`GM_openInTab(url, { active: true })`，复制作兜底）；点「知道了」/关闭弹窗后（Promise settle）才设 `permGuideAcknowledged = true` 并显示主面板，之前主面板保持隐藏；`查看说明` 可手动再次打开。

4. **播放窗口 worker**
   - 每 2 秒检查播放状态：能拿到 `<video>`（顶层或同源 iframe）时以 `video.paused` 为准，拿不到再退回看
     `.iconfont.iconbofang` 播放按钮的显隐：
     - 正在播放 → 按 `video.currentTime` 的真实增量（`min(ΔcurrentTime, Δ墙钟)`，单次上限 90s）累加 `watchedSec` 并写回 GM（`watchedAt` 记录最后推进时间）；这样后台 tab 的定时器被节流到 1 分钟一次也不会少算；
     - 未播放 → 点击播放按钮（不再静音）；若 `navigator.getAutoplayPolicy('mediaelement')` 不是 `allowed` 或连续 6 秒仍未起播，
       在播放窗口顶部显示引导条：请到浏览器站点设置给本站授予「声音」权限（Chrome：设置 → 隐私和安全 → 网站设置 → 更多内容设置 → 声音；Edge：设置 → Cookie 和网站权限 → 媒体自动播放），
       引导条带「复制设置页地址」按钮；授权后下一个 tick 点击即可起播，引导条自动隐藏；
       - 按钮不可见但 video 暂停 → 直接调 `video.play()`；若被拒（`NotAllowedError`）同样显示授权引导；
     - 3 秒宽限期仍找不到按钮/视频 → 刷新页面重试。
   - 防息屏：申请 `navigator.wakeLock.request('screen')`，每 2 秒 tick 幂等补申请，
     监听 `visibilitychange` 回前台重申请，刷满/停止时释放；浏览器不支持或申请失败只打日志，不影响刷课。

5. **其他**
   - token 保活：每 10 分钟请求一次列表接口，避免长时间挂机 token 失效；
   - 后台保活：主窗口点击「开始」后通过 `navigator.locks.request('cdsjxjy-keepalive', ...)` 持有一个 Web Lock（结束/停止时释放），利用 Chrome intensive throttling 的「页面持有 Web Lock」豁免条件，避免兜底定时器被降到 1 分钟一次；不支持 Web Locks 的浏览器只打日志；
   - 本地进度：服务端未确认但本地已刷满时跳过；超过 2 天服务端仍未确认则判为失败，重新刷；
   - 问卷：`POST /prod/offlineLiveUserAction/mypage` 查 `lookdb === 1` 且有答案的条目，
     `POST /prod/questionnaireRecord/BatchRecord` 提交 `QUESTIONNAIRE_ANSWERS` 里的固定答案；
   - 防息屏局限：Screen Wake Lock 只能阻止自动息屏（且页面可见时有效），系统自动睡眠需自行用系统设置或 Awake 工具兜底。
