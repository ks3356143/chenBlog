import postcss from "postcss"

/**
 * 给正文内嵌 CSS 演示的 <style> 加「作用域隔离」——防止演示样式污染整页。
 *
 * 🔴 起因（2027-01-01 真 Chrome 实测到的线上样式污染 bug）：
 * 24 篇 CSS100Day/CodePen 文章在正文里手写 `<div class="frame">…</div><style>…</style>`。
 * HTML 规范里 `<style>` 无论放在 `<body>` 还是 `<section>` 里，CSS 规则**永远全局生效**：
 *   · 第 9 天  `.moon { … animation:rise }` → 顶栏主题切换按钮里的 `path.moon` 被加 rise 动画、圆角与月亮色；
 *   · 第 23 天 `.hide { position:absolute; z-index:7; width:400px; animation:reveal… }` → 浮动目录/浮动按钮的 `.hide`
 *              （实测 `.floating-toc-panel.hide` 的 position 从 fixed 变 absolute、z-index 变 7、触发 reveal 动画）；
 *   · CodePen  `.border` → 命中 `.series-nav`、分享海报弹窗、浮动目录的 Tailwind `border` 类；
 *   · 第 20 天 `.icon` → 命中演示外的 `svg.icon`；
 *   · 第 25 天 `:root { --card-bg:#fff; … }` → 覆盖 `<html>` 上的 `--card-bg` 等变量；
 *   · 第 7 天  `:root { font-family:"微软雅黑" }` → `<html>` 字体变成微软雅黑；
 *              `ul li { color:#93b2cd; padding:18px 17px; font-size:14px }` → 正文普通列表项被染色、撑高；
 *   · 炫彩边框 `html, body { background: light-dark(#f5f5f5, black); height:100% }` → 整页 html/body 背景变灰/纯黑。
 *
 * 修法（不动 24 篇作者原稿，构建期一次改完）：
 * 1. 找到所有含 `<style>` 的祖先容器（本站 `remark-sectionize` 生成的 `<section>`），
 *    给它同时加公共类 `css-demo`（供 global.css 窄屏缩放规则匹配）与专属类 `css-demo-N`（本小节唯一前缀）；
 * 2. 把 `<style>` 里的顶层选择器统一加前缀 `.css-demo-N`，`:root` / `html` / `body` 映射为 `.css-demo-N` 本身；
 * 3. `@keyframes` 名加 `-dN` 后缀并同步替换 `animation` / `animation-name` 引用，避免跨文章同名动画覆盖。
 *
 * 🔴 关键坑（第一版实测 24 篇只命中 19 篇的原因）：
 * 第 4/13/14/15 天与炫彩边框在 Markdown 里 `</div>` 与 `<script>`/`<style>` 之间**没有空行**，
 * CommonMark 会把连续的 HTML 块合并成**同一个以 `<div>` 开头的 `raw` 节点**（`<style>` 埋在字符串中间）！
 * 只判断 `raw.value` 以 `<style` 开头会漏掉这 5 篇。因此这里对 `raw` 节点内部做全局 `<style…>…</style>` 匹配，
 * 同时兼容 `rehypeRaw` 已把 `<style>` 转成 `element` 的情况。
 * 并且**不移动任何 DOM 节点**（不拆 raw、不挪位置），演示自带的 `document.querySelector` 脚本行为完全不变。
 *
 * ⚠️ 在 `astro.config.mjs` 的 `rehypePlugins` 里放在**第一位**（早于 rehypeKatex / rehypeFigure 等）。
 * ⚠️ 改了 `src/plugins/**` 后构建前必须删 `node_modules/.astro/data-store.json`（五-21）。
 */

const STYLE_TAG_RE = /<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi

function isElementStyle(node) {
	return Boolean(node && node.type === "element" && node.tagName === "style")
}

function rawHasStyleTag(node) {
	return Boolean(node && node.type === "raw" && /<style\b/i.test(String(node.value || "")))
}

function ensureClass(node, name) {
	if (!node.tagName) return
	node.properties = node.properties || {}
	const cls = node.properties.className ?? node.properties.class ?? []
	const list = Array.isArray(cls) ? [...cls] : String(cls).split(/\s+/).filter(Boolean)
	if (!list.includes(name)) list.push(name)
	node.properties.className = list
}

/**
 * 改写一组顶层选择器：加 `${scope}` 前缀；:root / html / body 映射为 `${scope}` 自身。
 * 只处理最外层规则；原生 CSS 嵌套子规则（`&` / 后代选择器）相对父选择器求值，天然已被限定在作用域内。
 */
function scopeSelectors(selector, scope) {
	const parts = []
	let depth = 0
	let cur = ""
	let inStr = null
	for (let i = 0; i < selector.length; i++) {
		const ch = selector[i]
		if (inStr) {
			cur += ch
			if (ch === inStr && selector[i - 1] !== "\\") inStr = null
			continue
		}
		if (ch === "'" || ch === '"') { inStr = ch; cur += ch; continue }
		if (ch === "(" || ch === "[") depth++
		if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1)
		if (ch === "," && depth === 0) { parts.push(cur.trim()); cur = ""; continue }
		cur += ch
	}
	if (cur.trim()) parts.push(cur.trim())

	const out = []
	for (const p of parts) {
		if (!p) continue
		if (p === scope || p.startsWith(`${scope} `) || p.startsWith(`${scope}:`)) {
			out.push(p)
			continue
		}
		// :root / html / body（可带伪类/属性尾，如 html.dark）→ scope 自身（可接伪类）
		const rootSelf = p.match(/^(?::root|html|body)((?::[\w-]+(?:\([^)]*\))?|\[[^\]]*\])*)$/i)
		if (rootSelf) {
			out.push(`${scope}${rootSelf[1] || ""}`)
			continue
		}
		// html body .x / body .x / :root .x → scope .x
		const rootDesc = p.match(/^(?:(?:html\s+body|html|body|:root))\s+([\s\S]+)$/i)
		if (rootDesc) {
			out.push(`${scope} ${rootDesc[1]}`)
			continue
		}
		out.push(`${scope} ${p}`)
	}
	// 去重（如 `html, body` 两个都映射到同一个 scope 时只保留一个）
	return [...new Set(out)].join(", ")
}

function replaceAnimNames(value, renameMap) {
	if (!value || renameMap.size === 0) return value
	return value.replace(/-?[_a-zA-Z][_a-zA-Z0-9-]*/g, token => (renameMap.has(token) ? renameMap.get(token) : token))
}

function transformCss(css, scope, salt) {
	const root = postcss.parse(css, { from: undefined })
	const renameMap = new Map()

	root.walkAtRules("keyframes", rule => {
		const name = rule.params.trim()
		const quoted = name.startsWith('"') || name.startsWith("'")
		const bare = name.replace(/^["']|["']$/g, "")
		if (!bare || bare.endsWith(`-${salt}`)) return
		const next = `${bare}-${salt}`
		rule.params = quoted ? `"${next}"` : next
		renameMap.set(bare, next)
	})

	function visitRuleContainer(container, insideKeyframes, insideRule) {
		for (const child of container.nodes || []) {
			if (child.type === "atrule") {
				const nextInKf = insideKeyframes || child.name.toLowerCase() === "keyframes"
				if (child.nodes) visitRuleContainer(child, nextInKf, insideRule)
				continue
			}
			if (child.type !== "rule") continue
			if (!insideKeyframes) {
				// 父链上有 rule 说明这是 CSS 原生嵌套子规则，不另加前缀（由父选择器限定）
				if (!insideRule) {
					child.selector = scopeSelectors(child.selector, scope)
				}
				// 只处理当前 rule 直属的声明（嵌套子 rule 会在递归里处理，避免重复）
				for (const decl of child.nodes || []) {
					if (decl.type === "decl" && (decl.prop === "animation" || decl.prop === "animation-name")) {
						decl.value = replaceAnimNames(decl.value, renameMap)
					}
				}
			}
			if (child.nodes) visitRuleContainer(child, insideKeyframes, true)
		}
	}
	visitRuleContainer(root, false, false)
	return root.toString()
}

/** 改写一个 HAST 节点里的全部 <style>（element 或 raw 字符串内嵌） */
function rewriteStylesInNode(node, scope, salt, counter) {
	if (isElementStyle(node)) {
		const textChild = (node.children || []).find(c => c.type === "text")
		const css = textChild ? String(textChild.value) : ""
		if (css.trim()) {
			const next = transformCss(css, scope, salt)
			if (textChild) textChild.value = next
			else node.children = [{ type: "text", value: next }]
			counter.count++
		}
		return
	}
	if (rawHasStyleTag(node)) {
		node.value = String(node.value).replace(STYLE_TAG_RE, (full, css) => {
			if (!css.trim()) return full
			const next = transformCss(css, scope, salt)
			counter.count++
			return full.replace(css, next)
		})
	}
}

export default function rehypeScopeCssDemos() {
	return tree => {
		let demoIndex = 0

		function processContainer(node) {
			if (!node || typeof node !== "object" || !Array.isArray(node.children)) return

			// 收集当前节点**直接子级**里的所有 <style>（含合并在一个 raw 字符串里的情况）。
			// 若某个直接子元素自己内部才含 <style>（如 rehypeRaw 之后的结构），由子容器递归处理它自己，
			// 这样每个演示框跟随它最近的父容器作为作用域，父子嵌套容器不会互相重复改写同一段 CSS。
			const directHasStyle = node.children.some(c => isElementStyle(c) || rawHasStyleTag(c))
			if (directHasStyle && node.tagName) {
				demoIndex++
				const salt = `d${demoIndex}`
				const scope = `.css-demo-${demoIndex}`
				ensureClass(node, "css-demo")
				ensureClass(node, `css-demo-${demoIndex}`)
				const counter = { count: 0 }
				for (const child of node.children) {
					rewriteStylesInNode(child, scope, salt, counter)
				}
			}

			for (const child of node.children) processContainer(child)
		}

		processContainer(tree)
	}
}
