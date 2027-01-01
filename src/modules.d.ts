// astro.config.mjs 的 vite alias：值由 siteConfig.rehypeCallouts.theme 拼出，
// tsc / Volar 不解析 vite alias，所以给一条环境声明。改这里不会让构建失败，
// 但删了它 astro check 会报 ts(2882)。
declare module "@rehype-callouts-theme";

// 跨浮层共享的页面滚动锁持有者集合（命令面板 Search.svelte 与海报弹窗 CopyShare.astro 共用，
// 避免两个模态各自保存/覆盖 html.style.overflow 造成锁死或提前解锁）。
interface PageScrollLockSet extends Set<string> {
	_prevHtmlOverflow?: string;
	_prevBodyOverflow?: string;
}
interface Window {
	__pageScrollLocks?: PageScrollLockSet;
}
