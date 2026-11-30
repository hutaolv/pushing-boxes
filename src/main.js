/**
 * uni-app + Vue3 的应用入口
 *
 * uni-app 要求导出 createApp()，由编译器接管挂载（小程序端没有 DOM，
 * 所以这里用 createSSRApp 而不是 createApp），不要改成普通 Vue 的 main.js 写法。
 */
import { createSSRApp } from 'vue';
import App from './App.vue';

export function createApp() {
    // 全局样式写在 App.vue 的 <style> 里，这里不做任何全局注入，保持入口干净
    const app = createSSRApp(App);
    return {
        app,
    };
}
