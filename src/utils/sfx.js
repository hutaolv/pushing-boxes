/**
 * 音效播放器
 * ------------------------------------------------------------------
 * 音效文件由 tools/gen-sfx.cjs 合成到 src/static/sfx/*.wav，这里只负责播放。
 *
 * 为什么用 uni.createInnerAudioContext 而不是 H5 的 Audio：
 *   小程序里没有 Audio 构造函数，只有 wx.createInnerAudioContext；
 *   uni 把它抹平成同一个 API，两端一份代码就够。
 *
 * 为什么每种音效要建一个"池"而不是共用一个上下文：
 *   InnerAudioContext 没有"从头发声"的原子操作，必须 seek(0) 再 play，
 *   连续触发时（比如一秒推三下）上一次的 seek 会把还没播完的声音掐断，
 *   听起来像"咔"一下。轮转 2 个上下文之后，短时间内重复触发也能各自完整播完。
 *
 * 为什么开关存本地缓存、且不带 :prod / :test 后缀：
 *   这是"这台设备要不要出声"的偏好，不是游戏进度。换 profile 不该让玩家重新静音一次，
 *   所以键名和存档分开，也不跟关卡数据一起迁移。
 */

/** 本地缓存键。改结构才需要升版本号，当前只存 '1' / '0' */
const STORAGE_KEY = 'sokoban:sfx:v1';

/**
 * 音效清单与播放约束。
 * minGap：同一个音效两次播放的最小间隔（毫秒）。
 *   走路音在长路径下每 105ms 响一次，间隔设太小会糊成一片"嘶嘶"声；
 *   撞墙音最容易连点，间隔要拉大，否则一次误触会变成机关枪。
 * pool：并发上下文数量。第 2 个是给"上一条还没播完就又触发"留的余量；
 *   只有走路 / 推箱 / 到位 / 撤销这四种会高频连发，其余给 1 个就够。
 *   全部加起来 11 个原生实例，且只在真正用到时才创建 —— 小程序里每个
 *   InnerAudioContext 都是原生资源，不能按"每种给 3 个"随手放大。
 */
const SFX = {
    step: { src: '/static/sfx/step.wav', minGap: 55, pool: 2, volume: 0.55 },
    push: { src: '/static/sfx/push.wav', minGap: 60, pool: 2, volume: 0.8 },
    place: { src: '/static/sfx/place.wav', minGap: 60, pool: 2, volume: 0.75 },
    undo: { src: '/static/sfx/undo.wav', minGap: 80, pool: 2, volume: 0.6 },
    block: { src: '/static/sfx/block.wav', minGap: 220, pool: 1, volume: 0.55 },
    win: { src: '/static/sfx/win.wav', minGap: 600, pool: 1, volume: 0.85 },
    pouch: { src: '/static/sfx/pouch.wav', minGap: 300, pool: 1, volume: 0.7 },
};

/** name → { ctx: [], next: 0, lastAt: 0 } */
const pools = {};
/** 是否已从缓存读过开关。懒加载：任何一个播放入口都会先把开关读出来 */
let loaded = false;
/** 当前是否开启。默认开——玩家第一次进游戏就该有反馈，静音要自己关 */
let enabled = true;

/** 从本地缓存读开关。读失败（缓存被清 / 小程序限制）就保持默认的"开" */
function loadPref() {
    if (loaded) {
        return;
    }
    loaded = true;
    try {
        const raw = uni.getStorageSync(STORAGE_KEY);
        if (raw === '0' || raw === 0 || raw === false) {
            enabled = false;
        }
    } catch (error) {
        // 读不到就按默认值走，不因为一个开关崩掉对局
    }
}

/** 把开关写回本地缓存。写失败也不影响本次会话的播放行为 */
function savePref() {
    try {
        uni.setStorageSync(STORAGE_KEY, enabled ? '1' : '0');
    } catch (error) {
        // 忽略：写不进去最多是下次启动回到默认值
    }
}

/**
 * 懒创建某个音效的上下文池。
 * 不在启动时一次性建 7 组：小程序里每个 InnerAudioContext 都是一个原生音频实例，
 * 没用到的音效不该占着资源。
 * @param {string} name
 * @returns {{ctx:Array, next:number, lastAt:number}|null}
 */
function getPool(name) {
    const conf = SFX[name];
    if (!conf) {
        return null;
    }
    if (pools[name]) {
        return pools[name];
    }
    const ctx = [];
    for (let i = 0; i < conf.pool; i += 1) {
        try {
            const audio = uni.createInnerAudioContext();
            audio.src = conf.src;
            // 短音效不需要等 canplay，按需播放即可
            audio.volume = conf.volume;
            // iOS 上默认跟随系统静音键：手机静音时游戏不出声，这是符合预期的行为，保持默认
            ctx.push(audio);
        } catch (error) {
            // 某个实例创建失败就少一个，剩下的还能用
        }
    }
    if (!ctx.length) {
        return null;
    }
    pools[name] = { ctx, next: 0, lastAt: 0 };
    return pools[name];
}

/**
 * 播放一个音效。任何异常都静默吞掉——音效不该影响玩法。
 * @param {'step'|'push'|'place'|'undo'|'block'|'win'|'pouch'} name
 */
function play(name) {
    loadPref();
    if (!enabled) {
        return;
    }
    const conf = SFX[name];
    if (!conf) {
        return;
    }
    const pool = getPool(name);
    if (!pool) {
        return;
    }
    const now = Date.now();
    if (now - pool.lastAt < conf.minGap) {
        return;
    }
    pool.lastAt = now;
    const audio = pool.ctx[pool.next % pool.ctx.length];
    pool.next += 1;
    try {
        // 不要先 stop() 再 play()：
        //   InnerAudioContext.stop() 内部是 pause + 回到 0，如果上一次 play() 的
        //   Promise 还没落定，这次 pause 会把它打断成 AbortError（真机表现为这个音
        //   根本不响）。池子轮转本身就保证了「同一条声音不会被自己掐断」，
        //   而已经播完的元素再调 play() 会自动从头开始，不需要额外 seek。
        audio.play();
    } catch (error) {
        // 播放失败（文件缺失 / 系统音频被占用）不影响任何逻辑
    }
}

/**
 * 当前是否开启音效。
 * @returns {boolean}
 */
function isEnabled() {
    loadPref();
    return enabled;
}

/**
 * 设置开关，并写回缓存。
 * @param {boolean} on
 * @returns {boolean} 设置后的状态
 */
function setEnabled(on) {
    loadPref();
    enabled = Boolean(on);
    savePref();
    // 关掉时把正在播的收掉，否则已经排队的声音还会响一下，像是没关成功
    if (!enabled) {
        stopAll();
    }
    return enabled;
}

/** 把已经在播的音效停掉（关闭开关、离开对局页时用） */
function stopAll() {
    Object.keys(pools).forEach((name) => {
        pools[name].ctx.forEach((audio) => {
            try {
                audio.stop();
            } catch (error) {
                // 忽略
            }
        });
    });
}

/**
 * 离开对局页时释放全部原生音频实例。
 * 不释放的话，每次进出对局页都会新建一批 InnerAudioContext，真机上会越积越多。
 */
function dispose() {
    Object.keys(pools).forEach((name) => {
        pools[name].ctx.forEach((audio) => {
            try {
                audio.destroy();
            } catch (error) {
                // 忽略：有些平台 destroy 会抛"已销毁"，没有副作用
            }
        });
        delete pools[name];
    });
}

export { play, isEnabled, setEnabled, stopAll, dispose, SFX };
