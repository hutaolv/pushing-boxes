/**
 * 分享配置集中管理。
 *
 * 微信小程序对分享有三条硬限制，所有页面的 onShareAppMessage / onShareTimeline 都受它约束：
 *   1. 代码无法主动弹出转发面板，只能由用户点 <button open-type="share">，
 *      或点右上角胶囊菜单触发——这是微信的安全设计，任何小程序都绕不过。
 *   2. 「发送给朋友」面板里好友与群聊是同一个列表，所以一个按钮就能覆盖两者。
 *   3. 朋友圈不能由代码触发，只能走胶囊菜单，且页面必须定义 onShareTimeline
 *      才会出现「分享到朋友圈」这一项。
 *
 * 因此本模块只负责「文案 + 落地页」，不负责触发时机。
 */

// 分享落地页统一指向首页。
// 进度存在各自手机的本地缓存里，别人点进来本来就没有你的存档；
// 若直接落到对局页，还会被解锁校验弹回选关页，体验是「一进来就被赶走」。
// 首页是唯一无论对方玩到什么进度都能正常打开的入口。
const LANDING_PATH = '/pages/index/index';

// 文案控制在 20 字以内：转发卡片标题最多显示两行，超长会被截断成省略号
// 产品名用「一步一箱」而不是「推箱子」：微信名称审核把「推箱子」当知名游戏名做了保护词校验，
// 名字里出现这三个字会被要求提供版号或商标，换成原创名才不会卡在注册第一步
const APP_TITLE = '一步一箱 · 经典解谜，只能推不能拉';

/**
 * 生成「发送给朋友 / 群聊」需要的分享内容。
 * @param {string} [title] 不传则用默认标题
 * @returns {{title: string, path: string}}
 */
function shareMessage(title) {
    return {
        title: title || APP_TITLE,
        path: LANDING_PATH,
    };
}

/**
 * 生成「分享到朋友圈」需要的分享内容。
 * 朋友圈没有 path 概念，只能拼 query，本项目不需要透传参数，给空串即可。
 * @param {string} [title]
 * @returns {{title: string, query: string}}
 */
function shareTimeline(title) {
    return {
        title: title || APP_TITLE,
        query: '',
    };
}

export { LANDING_PATH, APP_TITLE, shareMessage, shareTimeline };
