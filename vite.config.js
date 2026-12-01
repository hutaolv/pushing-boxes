import { defineConfig } from 'vite'
import { fileURLToPath, URL } from 'node:url'
import uni from '@dcloudio/vite-plugin-uni'

/**
 * 构建 profile：决定打进包里的是哪一套关卡数据。
 *   prod —— 生产版，只含能算出步数的 190 关（约 99KB）
 *   test —— 测试版，全量 665 关（约 456KB）
 *
 * 由 npm script 经 tools/uni-profile.js 注入环境变量 APP_PROFILE。
 * 默认值取 prod：万一忘了设置，宁可少几关，也不要把含未验证关卡的数据发到线上。
 */
const PROFILE = process.env.APP_PROFILE === 'test' ? 'test' : 'prod'

/**
 * 解锁策略：和「数据 profile」是两个独立维度，可以自由组合。
 *   strict —— 必须按顺序通关（正式玩法）
 *   open   —— 全部关卡直接可玩（验收 / 试玩用，选关页会顶出 TEST MODE 角标）
 *
 * 默认跟随 profile：prod → strict，test → open。
 * 需要「生产 190 关数据 + 全部开放」时显式传 APP_UNLOCK=open
 * （对应 npm run dev:mp-weixin:open / build:mp-weixin:open），
 * 这样验收生产版关卡不用从头一关一关推。
 */
const UNLOCK =
  process.env.APP_UNLOCK === 'open' || process.env.APP_UNLOCK === 'strict'
    ? process.env.APP_UNLOCK
    : PROFILE === 'test'
      ? 'open'
      : 'strict'

export default defineConfig({
  plugins: [uni()],
  // 把解锁策略编成字符串常量塞进代码：小程序运行时读不到环境变量，
  // 只能是构建期确定。app-config.js 用 typeof 兜底，拿不到就按 strict 处理。
  define: {
    __APP_UNLOCK_MODE__: JSON.stringify(UNLOCK),
  },
  resolve: {
    alias: {
      // 页面统一 import '@level-data'，构建时指向对应那份数据文件。
      // 没被指向的那份不会被任何模块引用，rollup 不会把它打进包，
      // 所以生产包比测试包少约 357KB。
      '@level-data': fileURLToPath(
        new URL(`./src/utils/level-data.${PROFILE}.js`, import.meta.url)
      ),
    },
  },
})
