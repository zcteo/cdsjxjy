// ==UserScript==
// @name         成都市中小学继续教育网站全自动在线挂机学习&自动添加学习记录
// @namespace    https://github.com/zcteo
// @version      2.2.2
// @description  全自动在线挂机学习&自动添加学习记录；脚本仅供学习与技术交流使用，作者不承担任何责任。更新日期：2026-12-20
// @author       zcteo.cn@gmail.com
// @license      AGPL-3.0-only
// @match        *://www.cdsjxjy.cn/cdcte/*
// @grant        unsafeWindow
// @grant        GM_xmlhttpRequest
// @connect      api.cdsjxjy.cn
// ==/UserScript==

// ***********************************特此声明***********************************************
// 原作者: Zed，base 版本 2.1.1
// 该脚本完全免费，仅供学习使用，严谨倒卖！！！ 如果您是通过购买所得，请找卖家退款！！！
// 尊重作者权益，请勿在未经允许的情况下擅自修改代码和发布到其他平台!
// 脚本所有权为原作者，请尊重原作者权益！！！
// *****************************************************************************************

// 修复记录：
// 2026-12-20 2.2.2
//   * 修复从其他页面跳转到 #/user/center 时提示弹窗重复弹出的问题
//
// 2026-12-20 2.2.1
//   * 新增 @connect api.cdsjxjy.cn，避免 GM_xmlhttpRequest 触发跨站请求授权弹窗
//
// 2026-12-20 2.2.0
//   * 接口域名已迁至 https://api.cdsjxjy.cn(axios baseURL = https://api.cdsjxjy.cn/prod)
//   * 拦截 XHR 时按路径后缀匹配，兼容页面传入的绝对地址
//   * 验证码：等弹窗渲染后再填入（带重试），并兼容 verifyCode 为字符串
//   * 主动请求（GM_xmlhttpRequest）补 X-Client-Type: student 头

(function () {
    "use strict";

    /* ==================== 基础工具 ==================== */

    // 安全 JSON 解析
    const unsafeParse = (data) => {
        try {
            return JSON.parse(data);
        } catch (e) {
            return {};
        }
    };

    // 解析 URL 参数：同时支持 query (?a=1) 和 hash (#/x?b=2)
    function parseParams(url = window.location.href) {
        const [base, hash] = url.split("#");
        const query = base.includes("?") ? base.split("?")[1] : "";
        const hashQuery = hash && hash.includes("?") ? hash.split("?")[1] : "";
        return Object.fromEntries(new URLSearchParams(query + "&" + hashQuery));
    }

    // 生成随机字符串
    function randomString(min = 50, max = 100) {
        const letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
        const length = Math.floor(Math.random() * (max - min + 1)) + min;
        let result = "";
        for (let i = 0; i < length; i++) {
            result += letters.charAt(Math.floor(Math.random() * letters.length));
        }
        return result;
    }

    // 给 URL 追加查询参数（保留已有参数）
    function appendParams(url, params) {
        const [baseUrl, queryString] = url.split("?");
        const query = {};
        if (queryString) {
            queryString.split("&").forEach((part) => {
                const [key, value] = part.split("=");
                query[decodeURIComponent(key)] = decodeURIComponent(value || "");
            });
        }
        Object.assign(query, params);
        const newQuery = Object.keys(query)
            .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(query[key])}`)
            .join("&");
        return newQuery ? `${baseUrl}?${newQuery}` : baseUrl;
    }

    /* ==================== 接口定义 ==================== */

    // 接口域名：https://api.cdsjxjy.cn + /prod/...
    const API_BASE = "https://api.cdsjxjy.cn";
    const apiUrl = (url) => (/^https?:\/\//i.test(url) ? url : API_BASE + url);

    const coursePage = "/prod/stu/student/course/page/selected"; // 我的课程
    const courseStart = "/prod/stu/student/course/study/start"; // 开始学习
    const courseHeartbeat = "/prod/stu/student/course/study/heartbeat"; // 进度记录
    const getRecord = "/prod/stu/learning/record/get"; // 获取学习记录
    const record = "/prod/stu/learning/record"; // 学习记录添加

    // 需要拦截响应的接口
    const targetUrls = [coursePage, courseStart, courseHeartbeat];

    // 接口响应缓存
    const dataMap = {};

    /* ==================== 请求封装 ==================== */

    function request(method, url, data, success, failed) {
        const storage = unsafeParse(localStorage.getItem("cdctetorage"));
        if (typeof storage.user !== "object") return;

        const isGet = method === "GET";
        const fullUrl = apiUrl(url);
        const config = {
            url: isGet ? appendParams(fullUrl, data) : fullUrl,
            method,
            headers: {
                "content-type": "application/json",
                Token: storage.user.token,
                "X-Client-Type": "student",
            },
            onload: (response) => success && success(response.responseText),
            onerror: (error) => failed && failed(error),
        };
        if (!isGet) config.data = JSON.stringify(data);
        GM_xmlhttpRequest(config);
    }

    /* ==================== 业务处理 ==================== */

    // 添加学习记录
    const addRecord = () => {
        const { id } = parseParams();
        request("GET", getRecord, { id }, (result) => {
            const res = unsafeParse(result);
            if (res.code === 200 && !res.data) {
                console.log("当前课程还未添加学习记录，正在自动添加");
                const str = randomString();
                request(
                    "POST",
                    record,
                    { courseContent: str, feeling: str, selectId: id },
                    (r) => {
                        if (unsafeParse(r).code === 200) {
                            console.log("学习记录添加成功");
                        }
                    }
                );
            }
        });
    };

    // 课程学习时长已满：添加学习记录后重新拉取课程列表
    const handleCourseFinished = () => {
        console.log("已完成学习");
        unsafeWindow.ELEMENT.Message({
            message: "当前课程学习时间已完成，正在为您添加学习记录，并匹配新的学习课程，请稍等",
            duration: 6000,
        });
        addRecord();
        setTimeout(() => {
            request("POST", coursePage, { pageNum: 1, pageSize: 100 }, (result) => {
                trigger(coursePage, result);
                handleRunCoursePage();
            });
        }, 5000);
    };

    // 我的课程：自动选中未学完的课程
    const handleRunCoursePage = () => {
        const res = dataMap[coursePage];
        if (res.code !== 200) return;

        const target = res.data.content.find((v) => v.duration < v.requiredTime);
        if (target) {
            unsafeWindow.ELEMENT.Message({
                type: "success",
                message: "已自动选中课程，2S后开始学习",
            });
            setTimeout(() => {
                window.location.href = `/cdcte/#/coursePlay?id=${target.selectId}`;
                window.location.reload();
            }, 2000);
        } else {
            unsafeWindow.ELEMENT.Message({
                type: "waring",
                message: "未查询到需要学习的课程,请先在选课中心添加",
            });
            window.location.hash = "#/onlineLearn/myLearn";
        }
    };

    // 开始学习：处理"其他课程正在学习"弹窗，或已完成时切换课程
    const handleStart = () => {
        const res = dataMap[courseStart];
        if (res.code !== 200) return;

        const data = res.data;
        if (data.duration >= data.requiredTime) {
            handleCourseFinished();
        }
        if (data.hasOther) {
            setTimeout(() => {
                const btn = document.querySelector(
                    ".el-message-box__btns .el-button--primary"
                );
                if (btn) btn.click();
            }, 0);
        }
    };

    // 填写验证码弹窗并提交（等待弹窗渲染，找不到时重试）
    const fillVerifyCode = (code) => {
        let tries = 0;
        const attempt = () => {
            const input = document.querySelector(
                ".el-dialog__wrapper .el-dialog__body .el-input__inner, .el-dialog__wrapper .el-input__inner"
            );
            const btn = document.querySelector(
                ".el-dialog__wrapper .el-dialog__footer .submit"
            );
            if (!input || !btn) {
                if (++tries < 15) {
                    setTimeout(attempt, 300);
                } else {
                    console.warn("[play] 未找到验证码弹窗, 验证码:", code);
                }
                return;
            }
            input.value = code;
            input.dispatchEvent(new Event("input", { bubbles: true }));
            console.log("[play] 已填入验证码:", code);
            setTimeout(() => btn.click(), 100);
        };
        setTimeout(attempt, 600);
    };

    // 心跳：更新进度、处理完成与验证码
    const handleCourseHeartbeat = () => {
        const res = dataMap[courseHeartbeat];
        if (!res || res.code !== 200) return;

        const data = res.data;
        const requiredTime = dataMap[courseStart]?.data?.requiredTime;
        if (requiredTime != null) {
            if (data.duration >= requiredTime) {
                handleCourseFinished();
            }
        }
        if (
            data.verifyCode !== null &&
            data.verifyCode !== undefined &&
            data.verifyCode !== ""
        ) {
            fillVerifyCode(String(data.verifyCode));
        }
    };

    /* ==================== 响应拦截与分发 ==================== */

    // 将响应分发给对应处理函数
    const trigger = (url, result) => {
        dataMap[url] = unsafeParse(result);
        if (url === courseStart) {
            handleStart();
        } else if (url === courseHeartbeat) {
            handleCourseHeartbeat();
        }
    };

    // 按路径后缀匹配，兼容相对路径与绝对地址（https://api.cdsjxjy.cn/prod/...）
    const matchTarget = (url) => {
        if (typeof url !== "string") return null;
        const path = url.split("?")[0].split("#")[0];
        return targetUrls.find((v) => path.endsWith(v)) || null;
    };

    // 劫持 XHR：拦截目标接口的响应文本
    const originOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (_, url) {
        const target = matchTarget(url);
        if (target) {
            const xhr = this;
            const responseGetter = Object.getOwnPropertyDescriptor(
                XMLHttpRequest.prototype,
                "response"
            ).get;
            Object.defineProperty(xhr, "responseText", {
                get: () => {
                    const result = responseGetter.call(xhr);
                    trigger(target, result);
                    return result;
                },
            });
        }
        originOpen.apply(this, arguments);
    };

    /* ==================== 页面提示与路由监听 ==================== */

    const tipHashs = ["#/user/center"];
    const hashs = ["#/coursePlay"];
    const matchesHash = (prefixes) =>
        prefixes.some((v) => location.hash.startsWith(v));

    let notificationInstance = null;
    let beginTimer = null;
    // Element 的 MessageBox 关闭后节点仍留在 DOM（display:none），判断是否已有可见弹窗
    const hasVisibleMessageBox = () =>
        [...document.querySelectorAll(".el-message-box__wrapper")].some(
            (el) => el.style.display !== "none"
        );

    const begin = () => {
        // 一次路由切换会连续触发多次 urlchange（pushState / replaceState / hashchange / popstate），
        // 只保留一个定时器，避免提示弹窗重复弹出
        if (beginTimer) return;
        beginTimer = setInterval(() => {
            if (!unsafeWindow.ELEMENT) return;
            clearInterval(beginTimer);
            beginTimer = null;

            if (matchesHash(tipHashs)) {
                if (hasVisibleMessageBox()) return;
                unsafeWindow.ELEMENT.MessageBox.alert(
                    `
              <p>您已安装自动学习插件，以下是使用步骤</p>
              <ul>
                <li>1、进入 网上学习 ---> 选课中心 将要学习的课程“加入学习”</li>
                <li>2、进入 网上学习 ---> 我的学习 任意点击一个课程，开始学习/继续学习 </li>
                <li>3、进入学习课程的页面，插件会自动开始运行，当前课程学习完成后，插件会自动跳转下一个未完成的课程，直至“我的学习”中的课程学完</li>
              </ul>
            `,
                    "自动学习插件提示",
                    {
                        confirmButtonText: "知道了",
                        dangerouslyUseHTMLString: true,
                    }
                );
            } else if (matchesHash(hashs)) {
                if (notificationInstance) return;
                notificationInstance = unsafeWindow.ELEMENT.Notification({
                    title: "自动学习插件提示",
                    dangerouslyUseHTMLString: true,
                    duration: 0,
                    message: `
              <p>插件已开始自动学习，如您不想自动学习，可以在浏览器插件中手动关闭</p>
              <p style="color: red;margin-top: 10px;">插件自动运行期间，不要去干预，不要锁屏，不要切换到其他浏览器tab页，剩下的会全自动完成。如有验证码出现，插件会自己处理。即使视频没有播放也没事，进度会正常更新。此插件的方式是完全模拟人的操作，安全，省心！</p>
            `,
                });
            } else if (notificationInstance) {
                notificationInstance.close();
                notificationInstance = null;
            }
        }, 1000);
    };

    // 监听 SPA 路由变化
    ["pushState", "replaceState"].forEach((method) => {
        const original = history[method];
        history[method] = function () {
            const result = original.apply(this, arguments);
            window.dispatchEvent(new Event("urlchange"));
            return result;
        };
    });

    window.addEventListener("hashchange", () =>
        window.dispatchEvent(new Event("urlchange"))
    );
    window.addEventListener("popstate", () =>
        window.dispatchEvent(new Event("urlchange"))
    );
    window.addEventListener("urlchange", begin);
})();
