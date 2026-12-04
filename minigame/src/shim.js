/**
 * uni API → wx API 适配层
 * ------------------------------------------------------------------
 * src/utils 里的玩法模块（引擎、存档、宗师、称号）全部通过 uni.getStorageSync 之类
 * 访问小程序 API。小游戏只有 wx.*，没有 uni。
 *
 * 与其把这七八个文件里的 uni 逐个改成 wx（等于分叉两套代码），不如在启动时
 * 往全局挂一个最小的 uni 对象，只实现真正被用到的那几个方法。
 * 这样 src/utils 一个字都不用动，小程序与小游戏共用同一份逻辑，
 * 以后改规则、调数值只需要改一处。
 *
 * 只实现被用到的：
 *   getStorageSync / setStorageSync  —— progress-store、pouch-store、sfx
 *   createInnerAudioContext          —— sfx
 *   vibrateShort                     —— 撞墙震动（音效之外的第二层反馈）
 */
function installUniShim() {
    if (typeof globalThis.uni !== 'undefined') {
        return globalThis.uni;
    }
    if (typeof wx === 'undefined') {
        // 浏览器测试壳会自己准备 uni/wx 桩，这里直接跳过
        return null;
    }

    const uni = {
        getStorageSync(key) {
            try {
                return wx.getStorageSync(key);
            } catch (error) {
                return '';
            }
        },
        setStorageSync(key, value) {
            try {
                wx.setStorageSync(key, value);
            } catch (error) {
                // 存储写失败（空间满 / 权限）不应该中断对局
            }
        },
        createInnerAudioContext() {
            // 小游戏里音频只能是「相对游戏根目录」的路径，而 sfx.js 里写的是小程序的
            // '/static/sfx/step.wav'。两边共用同一份 sfx.js，所以在这里做一次路径改写，
            // 而不是去改 src/utils/sfx.js（改了会反过来影响小程序包）。
            //
            // 为什么包一层普通对象而不是直接返回原生上下文：
            //   原生对象上的 src 是只写属性，想拦截赋值只能重定义 getter/setter，
            //   在 defineProperty 里再给同名的 src 赋值会无限递归；Proxy 又依赖
            //   基础库的 JS 引擎支持。用一层带访问器的空壳最稳，体积也最小。
            const raw = wx.createInnerAudioContext();
            return {
                get src() {
                    return raw.src;
                },
                set src(value) {
                    const v = String(value || '');
                    // '/static/sfx/step.wav' → 'audio/step.wav'
                    // 注意要整段替换目录，只切掉 '/static/' 会得到 'sfx/step.wav'，
                    // 而小游戏根目录下没有 sfx/，真机会静默不出声
                    const prefix = '/static/sfx/';
                    raw.src = v.indexOf(prefix) === 0 ? 'audio/' + v.slice(prefix.length) : v;
                },
                get volume() {
                    return raw.volume;
                },
                set volume(value) {
                    raw.volume = value;
                },
                play() {
                    return raw.play();
                },
                stop() {
                    return raw.stop();
                },
                destroy() {
                    return raw.destroy();
                },
                seek(position) {
                    return raw.seek(position);
                },
            };
        },
        vibrateShort(options) {
            try {
                wx.vibrateShort(options || { type: 'light' });
            } catch (error) {
                // 部分机型不支持震动，忽略
            }
        },
        // 震动/提示统一走画布内的 toast，这里保留空实现，防止旧代码调用报错
        showToast() {},
    };

    globalThis.uni = uni;
    return uni;
}

export { installUniShim };
