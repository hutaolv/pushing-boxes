/**
 * 音效生成器
 * ------------------------------------------------------------------
 * 生成 src/static/sfx/*.wav —— 游戏里所有音效都是这个脚本现算出来的，
 * 不依赖任何音频素材、不需要联网下载、也没有版权问题。
 *
 * 为什么用 WAV 而不是 MP3：
 *   本机没有 ffmpeg，为了几个几十毫秒的短音去装一个编码器不值当；
 *   而这几个文件加起来不到 100KB，WAV 在小程序主包 2MB 的限制里可以忽略。
 *   uni.createInnerAudioContext() 两端都支持 wav。
 *
 * 为什么采样率只有 16kHz：
 *   这些音效最高只用到 3kHz 附近的泛音，8kHz 的奈奎斯特上限完全够用，
 *   文件体积却只有 44.1kHz 的三分之一。短促的音效听不出差别。
 *
 * 用法：node tools/gen-sfx.cjs
 *   改完参数直接重跑即可，噪声用固定种子，所以每次生成的文件字节完全一致
 *   （不然 git 里每次都会显示成"全部重写"）。
 */

const fs = require('fs');
const path = require('path');

/** 采样率。改这个值会同时影响音高与文件体积，现有音效按 16000 调的音色，别乱改 */
const RATE = 16000;
const OUT_DIR = path.join(__dirname, '..', 'src', 'static', 'sfx');

/**
 * 固定种子的伪随机数（mulberry32）。
 * 用 Math.random 会让每次生成结果都不同，git diff 里就是一堆无意义的二进制变更。
 * @param {number} seed
 * @returns {() => number} 返回 [0,1) 的伪随机数
 */
function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** 按秒数分配一块浮点采样缓冲 */
function alloc(seconds) {
    return new Float64Array(Math.round(RATE * seconds));
}

/** 指数衰减包络：t=0 时为 1，tau 秒后衰减到 1/e */
function decay(t, tau) {
    return Math.exp(-t / tau);
}

/**
 * 起音斜坡：避免波形从 0 直接跳到满幅（会听到"啪"的爆音）。
 * @param {number} t 当前时间（秒）
 * @param {number} attack 起音时长（秒）
 */
function attack(t, attackSec) {
    return t >= attackSec ? 1 : t / attackSec;
}

/**
 * 归一化到指定峰值，并在首尾各做 3ms 淡入淡出。
 * 不做归一化的话，每个音效的响度会各不相同：同样音量下有的听不见、有的炸耳朵。
 * @param {Float64Array} buf
 * @param {number} peak 目标峰值（0~1）
 */
function normalize(buf, peak) {
    let max = 0;
    for (let i = 0; i < buf.length; i += 1) {
        const v = Math.abs(buf[i]);
        if (v > max) {
            max = v;
        }
    }
    const gain = max > 0 ? peak / max : 0;
    const fade = Math.round(RATE * 0.003);
    for (let i = 0; i < buf.length; i += 1) {
        let g = gain;
        if (i < fade) {
            g *= i / fade;
        }
        if (i > buf.length - 1 - fade) {
            g *= (buf.length - 1 - i) / fade;
        }
        buf[i] *= g;
    }
    return buf;
}

/**
 * 写标准 44 字节头的 16 位单声道 PCM WAV。
 * @param {string} file 绝对路径
 * @param {Float64Array} samples -1~1 的浮点采样
 */
function writeWav(file, samples) {
    const n = samples.length;
    const data = Buffer.alloc(n * 2);
    for (let i = 0; i < n; i += 1) {
        const v = Math.max(-1, Math.min(1, samples[i]));
        data.writeInt16LE(Math.round(v * 32767), i * 2);
    }
    const header = Buffer.alloc(44);
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + n * 2, 4);
    header.write('WAVE', 8);
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16); // fmt 块长度
    header.writeUInt16LE(1, 20); // 1 = PCM 未压缩
    header.writeUInt16LE(1, 22); // 单声道
    header.writeUInt32LE(RATE, 24); // 采样率
    header.writeUInt32LE(RATE * 2, 28); // 字节率 = 采样率 × 声道数 × 位深/8
    header.writeUInt16LE(2, 32); // 块对齐
    header.writeUInt16LE(16, 34); // 位深
    header.write('data', 36);
    header.writeUInt32LE(n * 2, 40);
    fs.writeFileSync(file, Buffer.concat([header, data]));
}

/* ------------------------------------------------------------------
 * 各音效的合成
 * ---------------------------------------------------------------- */

/**
 * 走路：一记很轻的"踏"。
 * 噪声过低通模拟鞋底摩擦，叠一个 96Hz 的正弦当脚落地的那点闷响。
 */
function makeStep() {
    const buf = alloc(0.08);
    const rnd = mulberry32(11);
    let lp = 0;
    for (let i = 0; i < buf.length; i += 1) {
        const t = i / RATE;
        // 一阶低通：系数越大截止频率越高，0.35 大约落在 1.4kHz，去掉了刺耳的"嘶"
        lp += (rnd() * 2 - 1 - lp) * 0.35;
        const rub = lp * decay(t, 0.01) * 0.5;
        const thump = Math.sin(2 * Math.PI * 96 * t) * decay(t, 0.028) * 0.55;
        buf[i] = rub + thump;
    }
    return normalize(buf, 0.42);
}

/**
 * 推箱子：比走路更低沉、更长的摩擦声，带一点木头共鸣。
 * 推箱是持续动作，音色要"重"，和走路的轻踏区分开。
 */
function makePush() {
    const buf = alloc(0.17);
    const rnd = mulberry32(23);
    let lp = 0;
    for (let i = 0; i < buf.length; i += 1) {
        const t = i / RATE;
        lp += (rnd() * 2 - 1 - lp) * 0.18;
        const rub = lp * attack(t, 0.012) * decay(t, 0.045) * 0.55;
        const body = Math.sin(2 * Math.PI * 68 * t) * decay(t, 0.05) * 0.5;
        // 180Hz 的那层是木箱的"腔音"，没有它只剩一团闷响，听不出是箱子
        const wood = Math.sin(2 * Math.PI * 180 * t) * decay(t, 0.025) * 0.16;
        buf[i] = rub + body + wood;
    }
    return normalize(buf, 0.6);
}

/**
 * 箱子到位：清脆的铃音（C6 加两组泛音）。
 * 这是全局最"亮"的一个音，玩家不用看屏幕也能听出这一步踩中了目标点。
 */
function makePlace() {
    const buf = alloc(0.4);
    // [频率, 音量, 衰减时间]：基音 + 两个泛音，泛音衰减更快，听感像金属轻敲
    const partials = [
        [1046.5, 0.5, 0.11],
        [1568.0, 0.26, 0.08],
        [2093.0, 0.12, 0.05],
    ];
    for (let i = 0; i < buf.length; i += 1) {
        const t = i / RATE;
        let v = 0;
        partials.forEach(([freq, amp, tau]) => {
            v += Math.sin(2 * Math.PI * freq * t) * decay(t, tau) * amp;
        });
        buf[i] = v * attack(t, 0.003);
    }
    return normalize(buf, 0.62);
}

/**
 * 撤销：两段下行音（640Hz → 430Hz），语气是"退回去"。
 * 两段音各自带起音斜坡，接缝处不会爆响。
 */
function makeUndo() {
    const buf = alloc(0.2);
    const split = 0.075;
    for (let i = 0; i < buf.length; i += 1) {
        const t = i / RATE;
        if (t < split) {
            buf[i] = Math.sin(2 * Math.PI * 640 * t) * attack(t, 0.006) * decay(t, 0.045) * 0.6;
        } else {
            const t2 = t - split;
            buf[i] =
                Math.sin(2 * Math.PI * 430 * t2) * attack(t2, 0.006) * decay(t2, 0.06) * 0.55;
        }
    }
    return normalize(buf, 0.5);
}

/**
 * 走不通：撞墙 / 点到箱子上时的一记闷响。
 * 刻意做得短而钝，不能像"错误提示音"那么刺耳——玩家撞墙是常事。
 */
function makeBlock() {
    const buf = alloc(0.11);
    const rnd = mulberry32(37);
    let lp = 0;
    for (let i = 0; i < buf.length; i += 1) {
        const t = i / RATE;
        lp += (rnd() * 2 - 1 - lp) * 0.12;
        const thud =
            Math.sin(2 * Math.PI * 120 * t) * decay(t, 0.03) * 0.6 +
            Math.sin(2 * Math.PI * 240 * t) * decay(t, 0.018) * 0.18;
        buf[i] = thud + lp * decay(t, 0.02) * 0.35;
    }
    return normalize(buf, 0.45);
}

/**
 * 通关：C 大调上行琶音（C5-E5-G5-C6-E6），最后一音拖长。
 * 用琶音而不是一个大和弦，是因为和弦在手机小喇叭上会糊成一团，
 * 音一个个出来才听得清"往上走"的情绪。
 */
function makeWin() {
    const buf = alloc(1.25);
    // [起始时间, 频率, 音量, 衰减] —— 每音错开 0.1s，最后一个音留长一点
    const notes = [
        [0.0, 523.25, 0.5, 0.26],
        [0.1, 659.25, 0.5, 0.26],
        [0.2, 783.99, 0.5, 0.26],
        [0.3, 1046.5, 0.55, 0.3],
        [0.44, 1318.5, 0.6, 0.5],
    ];
    for (let i = 0; i < buf.length; i += 1) {
        const t = i / RATE;
        let v = 0;
        notes.forEach(([start, freq, amp, tau]) => {
            if (t < start) {
                return;
            }
            const t2 = t - start;
            // 二次谐波让铃音更"实"，纯正弦听起来像测试音
            v +=
                Math.sin(2 * Math.PI * freq * t2) * decay(t2, tau) * amp +
                Math.sin(2 * Math.PI * freq * 2 * t2) * decay(t2, tau * 0.6) * amp * 0.18;
        });
        // 底下垫一层低音 C4，把整段托住
        v += Math.sin(2 * Math.PI * 261.63 * t) * decay(t, 0.6) * 0.14;
        buf[i] = v * attack(t, 0.005);
    }
    return normalize(buf, 0.78);
}

/**
 * 宗师出手：一段上行的神秘琶音（A 小调），配合推演开始的那一下。
 * 用连续四个半音上行 + 混响感的拖尾，和通关的"明快"区分开。
 */
function makePouch() {
    const buf = alloc(0.7);
    const notes = [
        [0.0, 440.0, 0.45, 0.18],
        [0.09, 523.25, 0.45, 0.18],
        [0.18, 659.25, 0.5, 0.2],
        [0.28, 880.0, 0.55, 0.34],
    ];
    for (let i = 0; i < buf.length; i += 1) {
        const t = i / RATE;
        let v = 0;
        notes.forEach(([start, freq, amp, tau]) => {
            if (t < start) {
                return;
            }
            const t2 = t - start;
            v += Math.sin(2 * Math.PI * freq * t2) * decay(t2, tau) * amp;
        });
        buf[i] = v * attack(t, 0.008);
    }
    return normalize(buf, 0.55);
}

/* ------------------------------------------------------------------
 * 主流程
 * ---------------------------------------------------------------- */
const SOUNDS = [
    ['step', makeStep, '走路（每挪一格）'],
    ['push', makePush, '推箱子'],
    ['place', makePlace, '箱子推上目标点'],
    ['undo', makeUndo, '撤销'],
    ['block', makeBlock, '撞墙 / 点到走不通的格子'],
    ['win', makeWin, '通关结算'],
    ['pouch', makePouch, '宗师开始推演'],
];

if (!fs.existsSync(OUT_DIR)) {
    fs.mkdirSync(OUT_DIR, { recursive: true });
}

let total = 0;
SOUNDS.forEach(([name, make, desc]) => {
    const samples = make();
    const file = path.join(OUT_DIR, name + '.wav');
    writeWav(file, samples);
    const size = fs.statSync(file).size;
    total += size;
    const ms = Math.round((samples.length / RATE) * 1000);
    console.log(
        (name + '.wav').padEnd(12) +
            String(size).padStart(7) +
            ' B  ' +
            String(ms).padStart(5) +
            ' ms  ' +
            desc
    );
});
console.log('合计 ' + (total / 1024).toFixed(1) + ' KB → ' + path.relative(process.cwd(), OUT_DIR));
