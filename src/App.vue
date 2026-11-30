/**
 * 应用根组件
 * 只负责两件事：应用级生命周期占位、全局主题样式（页面级 scoped 样式都依赖这里的变量与贴图）。
 */
<script>
export default {
    onLaunch() {
        // 纯前端游戏：不登录、不请求接口，进度只写本地缓存。
        // 这里刻意不做任何初始化——避免首屏多一次同步读缓存，各页面 onShow 时自己读即可。
    },
    onShow() {},
    onHide() {},
};
</script>

<style>
/* ---------- 页面基础底色 ---------- */
/* 深灰底 + 暖白字，整体是「仓库/地下石材」的复古基调，所有页面共用 */
page,
uni-page-body {
    background-color: #1b1d20;
    color: #e9e7e2;
    font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Helvetica Neue', Helvetica, sans-serif;
    -webkit-font-smoothing: antialiased;
}

/* 统一盒模型，避免各页面再单独处理 padding/border 撑宽问题 */
view,
text,
button {
    box-sizing: border-box;
}

/* 页面通用内边距：小程序端不需要自己处理导航栏占位，这里只管内容区留白 */
.page {
    min-height: 100vh;
    padding: 40rpx 32rpx 64rpx;
    box-sizing: border-box;
}

/* ---------- 通用文本 ---------- */

.mono {
    font-family: Menlo, Consolas, 'Courier New', monospace;
    letter-spacing: 1rpx;
}

.muted {
    color: #8c939b;
    font-size: 24rpx;
}

/* ---------- 按钮 ---------- */
/* 主按钮用暖金色 + 3D 底边，是「木箱/黄铜」的视觉延伸；按下时压缩底边模拟按压 */

.btn {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 92rpx;
    border-radius: 12rpx;
    font-size: 30rpx;
    font-weight: 600;
    letter-spacing: 1rpx;
}

.btn-primary {
    background-color: #e0b062;
    color: #201a10;
    box-shadow: 0 6rpx 0 #b3853c;
}

.btn-primary:active {
    background-color: #d3a253;
    box-shadow: 0 3rpx 0 #b3853c;
}

/* 次级按钮：深色描边款，用于「再玩一次 / 取消」这类不需要强调的动作 */
.btn-ghost {
    background-color: #2b2f33;
    color: #e9e7e2;
    border: 2rpx solid #3c4247;
}

.btn-ghost:active {
    background-color: #353a3f;
}

/* ---------- 经典推箱子贴图（纯 CSS 绘制） ---------- */

/* 红砖墙：两行错缝砖，每格平铺一次，相邻墙块自动接成整面墙 */
.tile-wall {
    background-color: #b8452c;
    background-image: url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAFQElEQVR42u3Zx25dVRiG4dwEEpDYPnX3fnpvrumQwi0wpKVxAZDiuPfee7fjFqfABJIQksAFfbCR/uUBY9ZkMThbOo+29G290//Ml+GPIPLvjP94dy2DDzdy+POLAt5fz+KPm3khjAV4fyOHt5+n8e56Fh9u5vH7tYwQxgK8aPPw04U4nre6eHk+hp8vJoQwFuDlhTietbp4cT6GkxYHz9s8IYwFOGn18Px8HE9bXDxri+G42RHCWIDDJhvHLS5O2mI4anbwtNUTwliAoxYX+40WDpsdHLd6OGiyhTAW4EmjjYNmF3s1C/tNDg5bPCGMBdhvdrFbs/CkycFO1cReoy2EsQA7NQt7TQ62qyZ2G21sVQwhjAXYKBvYqlrYaXSwWTGxXbOFMBZgs2phraRjo2Jiq2ZjvWwIYSzAasnAesXCSlHHWtnERtUWwliAtYqF5aKO1bKJpYKGlZIhhLEAS0UdK2UTiwUNyyUDC3lVCGMB5rIqFvI6loom5nMaFguGEMYCzOd1zGQUzOU0LBQMzGZVIYwFmM4omM1pmErLmMmqmMvrQhgLMJPTMZlWMJ3VMJGSMZVRhTAWYCKtYCqrYTwlYzKjYiwpCWEswEhCwlhKwURGw2hSxnhaFcJYgNGUgqF4FCNJGWNpFcMJSQhjAQbjUQwnZQzEIhhKSBhJKUIYCzCUVNAfi2IwIaPPi2AgLglhLEBfLIqBhIxeL4L+uIQeNyyEsQBdTgg9XgR9cQndbhi9sagQxgJ0e1F02CF0uRH0xCR0OmEhjAV4bIfQ6UbQbgXR4YTR5UWFMBbgey2AO3Id7qkNuC2dw12lXghjAe4odbinNeC2fA531Xrcks4KYSyA8Odx4QO8vpzEb1fTeHUpgTdXUnj7WYaL0Ufw3iVjAd5cTePXSwm8vpLCLxfjeHU5ycUoAO9dMhbguNHGSbOLo5qFp/75qGpyMQrAe5fs9DRWMXBYs3Dc5OCgauLIPx9xMArAe5eMBTio2dgrG9ivWjhsdPCkYnIxCsB7l4wF2C0beOKfj0o69iom9ms2F6MAvHfJWIC9qoXtko5d/3xU1LBTNrgYBeC9S8YCbJUM7FQsbBZ1bPvno4LGxSgA712y09NYXsVGUcdW2cR6QcOmfz7iYBSA9y4ZC7Dun4pyCtYKGjZKBlbzKhejALx3yViA5ZyK1YKOpayClbyGtaLBxSgA710yFmCloGMxq2A5r2EhI2Mpp3IxCsB7l4wFWMiqWMrrmM8oWMxpmEvLXIwC8N4lOz2NpSTMZRQs5DTMpmXMZ1UuRgF475KxALMZBVPJKGbS8j+n4+mUxMUoAO9dMhZgMiFh2j8fxaOYSsqYSatcjALw3iVjAaZSCsbjUUz656NYBBMJiYtRAN67ZCzAWDyKiaSM0VgE4/75yAtzMQrAe5fs9DTmhjESi2IsIWPYi2DUPx9xMArAe5eMBRj2T0VOCENeBCNxCYNumItRAN67ZCxAvxPGoBdFnx3CgBvBUEziYhSA9y4ZCzDgRdFrh9Dvn4+sIPqcMBejALx3yViAHjuEPjeCbiuIXv98ZAa4GAXgvUvGAnQYAXRZIfQ4EXSaQXTbYS5GAXjvkrEAnVYI7XoDOswguuwwHhsBLkYBeO+SsQCP9AY8NoN4qNWj3QigwwpxMQrAe5eMBWg3Q3igNeCREcR9tR4P9QAXowC8d8lYgPtaAx4aQfyo1uOBHsAPSh0XowC8d8lYgK+Dn+Db8Fncitbhm9Cn+C5yjotRAN67ZCyA/+erwMf/euG/NgrAe5fs//P43wH+AlG6s4r3XHlxAAAAAElFTkSuQmCC");
    background-repeat: no-repeat;
    background-size: 100% 100%;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), inset 0 -1px 0 rgba(0, 0, 0, 0.3);
}

/* 青灰石板地 */
.tile-floor {
    background-color: #6d777f;
    background-image:
        radial-gradient(circle at 24% 28%, rgba(255, 255, 255, 0.16) 1px, rgba(255, 255, 255, 0) 2px),
        radial-gradient(circle at 62% 68%, rgba(0, 0, 0, 0.2) 1.5px, rgba(0, 0, 0, 0) 3px),
        radial-gradient(circle at 82% 22%, rgba(255, 255, 255, 0.1) 1px, rgba(255, 255, 255, 0) 2px),
        radial-gradient(circle at 38% 82%, rgba(255, 255, 255, 0.08) 1px, rgba(255, 255, 255, 0) 2px),
        linear-gradient(158deg, #818c94, #656f77);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), inset 0 -2px 0 rgba(0, 0, 0, 0.3);
    border-radius: 5px;
}

/* 目标点：白圈 + 微光 */
.tile-goal {
    position: absolute;
    left: 9%;
    top: 9%;
    right: 9%;
    bottom: 9%;
    border-radius: 5px;
    box-shadow: inset 0 0 0 2px rgba(248, 250, 252, 0.9), 0 0 10px rgba(210, 240, 255, 0.3);
    background-color: rgba(236, 246, 252, 0.1);
}

/* 木箱 */
.tile-crate {
    position: absolute;
    left: 4%;
    top: 4%;
    right: 4%;
    bottom: 4%;
    border-radius: 5px;
    overflow: hidden;
    background-image: linear-gradient(152deg, #e6c894, #d3a761 52%, #bd8b48);
    box-shadow: inset 0 0 0 3px #d8802f, 0 0 0 1px rgba(42, 22, 10, 0.45), 0 3px 7px rgba(0, 0, 0, 0.42);
}

.tile-crate-band {
    position: absolute;
    left: -20%;
    right: -20%;
    top: 50%;
    height: 12.5%;
    margin-top: -6.25%;
    background-color: rgba(199, 113, 40, 0.95);
    transform: rotate(-38deg);
}

.tile-crate.done {
    background-image: linear-gradient(152deg, #f0dc9e, #dcb968 52%, #c69e42);
    box-shadow: inset 0 0 0 3px #f0c46f, 0 0 0 1px rgba(60, 40, 10, 0.35), 0 0 14px rgba(240, 196, 111, 0.55);
}

.tile-crate.done .tile-crate-band {
    background-color: rgba(238, 194, 108, 0.95);
}

/* 面板 */
.panel {
    background-color: #25282c;
    border: 2rpx solid #34383d;
    border-radius: 16rpx;
}
</style>
