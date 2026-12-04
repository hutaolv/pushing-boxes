/**
 * 主题：颜色、字号、尺寸
 * ------------------------------------------------------------------
 * 小游戏没有 rpx，也没有 CSS 变量，所有尺寸都必须自己算。
 * 这里统一采用「设计稿 750 宽」的坐标系：写 32 就是设计稿上的 32，
 * 真机由 ctx 的缩放矩阵一次性换算成物理像素（见 main.js）。
 * 好处是所有页面布局可以照抄小程序里的 rpx 数值，不用逐个换算。
 */

/** 颜色：与小程序的 App.vue 保持一致，改这里两边同步改 */
const C = {
    bg: '#1b1d20',
    panel: '#25282c',
    panelHi: '#2e3237',
    line: '#34383d',
    text: '#e9e7e2',
    textDim: '#b9bcc0',
    muted: '#8c939b',
    faint: '#5d646b',
    gold: '#d8a24a',
    goldHi: '#f0c46f',
    goldDim: '#8a6a2f',
    wall: '#b8452c',
    wallLine: '#8d3320',
    floor: '#6d777f',
    floorHi: '#818c94',
    floorLo: '#656f77',
    wood: '#dfb977',
    woodHi: '#f0dc9e',
    woodLo: '#b8813c',
    frame: '#c9711f',
    green: '#6f9f78',
    danger: '#e06b52',
    shadow: 'rgba(0, 0, 0, 0.45)',
};

/** 字重：canvas 的 font 只认数值，这里给几个语义名，避免到处写 '600' */
const W = {
    regular: 400,
    medium: 500,
    bold: 700,
    heavy: 800,
};

/** 画布宽度（设计稿单位）。所有 x 坐标都在 0..750 之间 */
const DESIGN_W = 750;

export { C, W, DESIGN_W };
