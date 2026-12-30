/**
 * 旧版 CCNewTools 手册下架后的 URL 兜底清单（第六十八批）。
 *
 * 背景：手册系列「一版一篇、只留最新版」→ 现在只留 `/posts/ccnewtools-manual-v1117/`（第八十三批）。
 * 6 篇旧版（V1.4.1 / V1.5.0 / V1.8.1 / V1.8.2 / V1.9.2 / V1.11.0）的源文件已**物理删除**，
 * 但这些 URL 早前分享出去过 → 直接 404 对访客不友好，留一条跳转。
 *
 * 🔴 为什么单独抽一个模块、而不是写在 `[...slug].astro` 的 frontmatter 里：
 * Astro 把 `getStaticPaths` 打进独立的 prerender chunk 执行，**看不到** frontmatter
 * 里定义的 `const` —— 实测会报 `LEGACY_MANUAL_SLUGS is not defined`、构建 exit 1。
 * 凡是要被 `getStaticPaths` 用到的常量，只有两条路：写在函数体内部，或从模块 import。
 *
 * ⚠️ 这里用**写死的清单**、不用正则：以后出现 `-v200` 之类新版本时不会被误吞。
 * ✅ `astro.config.mjs` 的 sitemap `filter` 直接 import 本文件的 `isLegacyManualSlug()`，
 * **不再另抄一份清单**（跳转页是 meta refresh 空壳，不该进 sitemap）。
 * ⚠️ 别把那边改回正则：前缀正则会在将来出现 `-v200` 之类新版本时误吞。
 */
export const LEGACY_MANUAL_TARGET = "/posts/ccnewtools-manual-v1117/"

export const LEGACY_MANUAL_SLUGS = [
	"ccnewtools-manual",
	"ccnewtools-manual-v150",
	"ccnewtools-manual-v181",
	"ccnewtools-manual-v182",
	"ccnewtools-manual-v192",
	"ccnewtools-manual-v1110",
] as const

/** 是否是需要跳转的旧手册 URL */
export function isLegacyManualSlug(slug: string | undefined): boolean {
	return !!slug && (LEGACY_MANUAL_SLUGS as readonly string[]).includes(slug)
}
