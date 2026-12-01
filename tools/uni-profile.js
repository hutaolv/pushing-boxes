/**
 * 按构建 profile 调起 uni CLI：把 APP_PROFILE 注入环境变量后转交给 npx uni。
 *
 * 为什么不直接在 npm script 里写 `APP_PROFILE=test uni build`：
 * Windows 的 cmd 不认这种前置赋值，而为了这一行去装 cross-env 又多一个依赖。
 * 这个脚本零依赖，两个平台行为一致。
 *
 * 用法：
 *   node tools/uni-profile.js prod build        → APP_PROFILE=prod npx uni build -p mp-weixin
 *   node tools/uni-profile.js test dev          → APP_PROFILE=test npx uni -p mp-weixin
 *   node tools/uni-profile.js prod build h5     → APP_PROFILE=prod npx uni build（h5 不需要 -p）
 *   node tools/uni-profile.js prod dev --open   → 生产数据 + 全部关卡开放（验收生产版用）
 *   node tools/uni-profile.js test dev --strict → 测试数据 + 强制按顺序通关
 *
 * --open / --strict 是可选的解锁策略开关：不传时由 vite.config.js 按 profile 决定
 * （prod → strict，test → open）。传了就以这里为准，两个维度互不干扰。
 */
const { spawnSync } = require('child_process');

const rawArgs = process.argv.slice(2);
// --open / --strict 不属于位置参数，先摘出来，避免打乱 profile / task / target 的顺序
const unlockFlag = rawArgs.find((arg) => arg === '--open' || arg === '--strict');
const [profile, task, targetArg] = rawArgs.filter((arg) => !arg.startsWith('--'));
// 空串表示「不显式指定」，交给 vite.config.js 按 profile 取默认值
const unlock = unlockFlag === '--open' ? 'open' : unlockFlag === '--strict' ? 'strict' : '';

if (profile !== 'prod' && profile !== 'test') {
    console.error('第一个参数必须是 prod 或 test，收到：' + profile);
    process.exit(1);
}
if (task !== 'dev' && task !== 'build') {
    console.error('第二个参数必须是 dev 或 build，收到：' + task);
    process.exit(1);
}

// h5 是 uni 的默认平台，不传 -p；小程序必须显式指定，否则会去编 h5
const target = targetArg || 'mp-weixin';
const uniArgs = task === 'build' ? ['uni', 'build'] : ['uni'];
if (target !== 'h5') uniArgs.push('-p', target);

const unlockText = unlock ? ` unlock=${unlock}` : ' unlock=按profile默认';
console.log(`[profile=${profile}${unlockText}] npx ${uniArgs.join(' ')}`);

// 只注入合法的 unlock 值，避免把空串当成配置传给 vite
const env = { ...process.env, APP_PROFILE: profile };
if (unlock) env.APP_UNLOCK = unlock;

// shell: true 是因为 Windows 下 npx 实际是 npx.cmd，不经过 shell 会 ENOENT
const result = spawnSync('npx', uniArgs, {
    stdio: 'inherit',
    env,
    shell: true,
});

// 子进程被信号杀掉时 status 是 null，这里统一按失败处理，避免 CI 误判成功
process.exit(result.status === null ? 1 : result.status);
