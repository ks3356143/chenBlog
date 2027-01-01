<script>
	// 顶部「命令面板」：Ctrl+K（或 /、点击顶栏搜索按钮）唤起。
	// 2026-12-31 候选 #8：在原有 Pagefind 全文搜索上升级为命令面板，**与旧的内联搜索框二选一**
	// （旧的 w-40→w-60 内联输入框与下挂结果层已替换为本面板；全站只有这一个搜索入口）。
	//
	// 能力：
	// · 空查询：列快捷操作（切换亮暗主题、打开显示设置、回顶部、文章布局列表/网格）+ 全部页面跳转；
	// · 有查询：按名称过滤命令 + 复用 Pagefind 搜索文章（仍走 /pagefind/pagefind.js，零新依赖）；
	// · 键盘：↑↓ 选择、Enter 执行、Esc 关闭、Ctrl+K/⌘K 随时唤起；点击遮罩/外部关闭；
	// · 保留旧能力的收口事件：`blog:focus-search`（/ 键）与 `blog:search-with`（划词工具条/404 页），
	//   它们都调用同一个 openPalette → 全站仍然只有一处搜索实现。
	import { onMount, tick } from "svelte";

	let query = $state("");
	let results = $state([]);
	let loading = $state(false);
	let devNotice = $state(false);
	let pending = $state(false);
	let paletteOpen = $state(false);
	let activeIndex = $state(0);
	let recent = $state([]);
	let modKey = $state("Ctrl");
	let paletteInput = $state(null);
	let listEl = $state(null);
	let reduce = null;

	const RECENT_KEY = "searchHistory";
	const RECENT_MAX = 6;
	const RESULT_LIMIT = 12;
	let timer = null;
	let reqId = 0;
	let pf = null;

	// ── 最近搜索（沿用 B3：只在按 Enter/点开结果时才落盘，最多 6 条）──
	function readRecent() {
		try {
			const raw = localStorage.getItem(RECENT_KEY);
			if (!raw) return [];
			const list = JSON.parse(raw);
			if (!Array.isArray(list)) return [];
			return list.filter(x => typeof x === "string" && x.trim()).slice(0, RECENT_MAX);
		} catch { return []; }
	}
	function writeRecent(list) {
		recent = list.slice(0, RECENT_MAX);
		try { localStorage.setItem(RECENT_KEY, JSON.stringify(recent)); } catch { /* 隐私模式忽略 */ }
	}
	function pushRecent(q) {
		const word = String(q || "").trim();
		if (!word) return;
		const rest = recent.filter(x => x !== word);
		writeRecent([word, ...rest]);
	}
	function removeRecent(word) { writeRecent(recent.filter(x => x !== word)); }
	function clearRecent() {
		recent = [];
		try { localStorage.removeItem(RECENT_KEY); } catch { /* ignore */ }
	}

	// ── Pagefind 索引（与旧实现相同；URL 必须是变量，字面量会被 Vite 当模块解析）──
	async function ensureIndex() {
		if (pf || devNotice) return pf;
		if (!import.meta.env.PROD) { devNotice = true; return null; }
		try {
			const indexUrl = "/pagefind/pagefind.js";
			const mod = await import(indexUrl);
			await mod.options({ excerptLength: 26 });
			pf = mod;
			return mod;
		} catch { devNotice = true; return null; }
	}

	async function runSearch(q) {
		if (!q) { results = []; loading = false; pending = false; return; }
		const mod = await ensureIndex();
		if (!mod) { pending = false; return; }
		const id = ++reqId;
		loading = true;
		try {
			const res = await mod.search(q);
			const data = await Promise.all(res.results.slice(0, RESULT_LIMIT).map(r => r.data()));
			if (id !== reqId) return;
			results = data;
		} catch {
			if (id === reqId) results = [];
		} finally {
			if (id === reqId) { loading = false; pending = false; }
		}
	}

	$effect(() => {
		const q = query.trim();
		clearTimeout(timer);
		pending = q.length > 0;
		if (!q) { results = []; loading = false; pending = false; return; }
		timer = setTimeout(() => runSearch(q), 240);
		return () => clearTimeout(timer);
	});

	// ── 高亮（沿用旧实现）──
	function highlightTitle(title, q) {
		const text = String(title || "");
		const needle = String(q || "").trim();
		if (!needle) return escapeHtml(text);
		const lower = text.toLowerCase();
		const lowNeedle = needle.toLowerCase();
		let out = "";
		let i = 0;
		while (i < text.length) {
			const at = lower.indexOf(lowNeedle, i);
			if (at === -1) { out += escapeHtml(text.slice(i)); break; }
			out += escapeHtml(text.slice(i, at));
			out += "<mark>" + escapeHtml(text.slice(at, at + needle.length)) + "</mark>";
			i = at + needle.length;
		}
		return out;
	}
	function escapeHtml(s) {
		return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
	}

	// ── 摘要提取（2027-01-01 修老 bug）──
	// 原实现有两处老缺陷：① 字段写成 `sub_result`（Pagefind 1.6 实际叫 `sub_results`），永远走不到子标题摘要；
	// ② 直接 `{@html it.r.excerpt}` —— Pagefind 的 excerpt 把普通文本转义成 `&lt;/div&gt;`、只保留 `<mark>` 标签，
	//   插进 HTML 后浏览器把 `&lt;/div&gt;` 当真标签解析掉，摘要就只剩 `> 13.  14. ` 乱码。
	// 这里统一产出纯文本片段，交给 highlightTitle 重新 escape + 高亮，绝不把外部字符串直接当 HTML 插入。
	function decodeEntities(s) {
		return String(s || "")
			.replace(/&lt;/g, "<").replace(/&gt;/g, ">")
			.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
	}
	// 给一个候选片段打分：中文字符越多越好，HTML/代码符号（<>{};=/_）越多越像代码残渣、扣分越重
	function proseScore(s) {
		const cjk = (s.match(/[一-鿿]/g) || []).length;
		const codeChars = (s.match(/[<>{};=/\\_]/g) || []).length;
		return cjk * 3 - codeChars * 4;
	}
	function buildExcerpt(r, q) {
		const rawNeedle = String(q || "").trim();
		const needle = rawNeedle.toLowerCase();
		const content = String(r.content || "").replace(/\s+/g, " ").trim();
		// 候选 A：从干净正文 content 里挑上下文最像中文讲解的一处命中（避开代码标签/图片文件名里的词）
		let bestContent = "", bestContentScore = -Infinity;
		if (needle && content) {
			const low = content.toLowerCase();
			let pos = 0;
			for (let k = 0; k < 80; k++) {
				const at = low.indexOf(needle, pos);
				if (at === -1) break;
				const start = Math.max(0, at - 28);
				const end = Math.min(content.length, at + rawNeedle.length + 46);
				const win = content.slice(start, end);
				const score = proseScore(win);
				if (score > bestContentScore) {
					bestContentScore = score;
					bestContent = (start > 0 ? "…" : "") + win + (end < content.length ? "…" : "");
				}
				pos = at + needle.length;
			}
		}
		// 候选 B：子标题命中片段（Pagefind sub_results），去掉「标题：标题.」式重复
		const subs = Array.isArray(r.sub_results) ? r.sub_results : [];
		let bestSub = "", bestSubScore = -Infinity;
		for (const s of subs) {
			const t = String(s.title || "").trim();
			const clean = decodeEntities(String(s.excerpt || "").replace(/<\/?mark>/g, "")).replace(/\s+/g, " ").trim();
			const dedup = t && clean.toLowerCase().startsWith(t.toLowerCase()) ? clean.slice(t.length).replace(/^[.\s:：]+/, "") : clean;
			const text = (t ? t + "：" : "") + dedup;
			const score = proseScore(text);
			if (score > bestSubScore) { bestSubScore = score; bestSub = text; }
		}
		if (bestContent && bestContentScore >= bestSubScore) return bestContent;
		if (bestSub) return bestSub;
		return decodeEntities(String(r.excerpt || "").replace(/<\/?mark>/g, "")).replace(/\s+/g, " ").trim();
	}

	// ── 命令（动作 + 页面跳转）。run 里只调用已有的 DOM 控件 / Swup，不重复实现逻辑 ──
	function clickEl(sel) { const el = document.querySelector(sel); if (el) el.click(); }
	function go(url) {
		closePalette();
		if (typeof window !== "undefined" && window.swup && typeof window.swup.navigate === "function") window.swup.navigate(url);
		else if (typeof window !== "undefined") window.location.href = url;
	}
	function scrollTop() {
		const behavior = reduce && reduce.matches ? "instant" : "smooth";
		window.scrollTo({ top: 0, behavior });
	}
	// SVG path 片段（stroke=currentColor，统一 24×24 视口，1.7px 线宽，内联无新依赖）
	const ICONS = {
		home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/><path d="M9.5 20v-6h5v6"/>',
		archive: '<rect x="3" y="4" width="18" height="4" rx="0.5"/><path d="M5 8v11h14V8"/><path d="M10 12h4"/>',
		folder: '<path d="M3 6.5h6l2 2h10V19H3z"/>',
		tag: '<path d="M3.5 12.5 12.5 3.5H20v7.5l-9 9z"/><circle cx="16" cy="7.5" r="1.3"/>',
		layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 12.5 9 5 9-5"/><path d="m3 16.5 9 5 9-5"/>',
		pulse: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
		code: '<path d="m8 7-5 5 5 5"/><path d="m16 7 5 5-5 5"/><path d="m14 4-4 16"/>',
		message: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
		image: '<rect x="3" y="4" width="18" height="16" rx="0.5"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m4 18 5-5 4 4 3-3 4 4"/>',
		rss: '<circle cx="6" cy="18" r="1.6"/><path d="M4 11.5A8.5 8.5 0 0 1 12.5 20M4 4a16 16 0 0 1 16 16"/>',
		user: '<circle cx="12" cy="8" r="3.5"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>',
		moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z"/>',
		sliders: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
		up: '<path d="M12 20V4"/><path d="m5 11 7-7 7 7"/>',
		list: '<path d="M8 6h12M8 12h12M8 18h12"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>',
		grid: '<rect x="3.5" y="3.5" width="7" height="7"/><rect x="13.5" y="3.5" width="7" height="7"/><rect x="3.5" y="13.5" width="7" height="7"/><rect x="13.5" y="13.5" width="7" height="7"/>',
		file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h4"/>',
		arrow: '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
	};
	// 最常用的快捷操作放在前面：空查询打开第一屏就能看到可交互命令，而不是一屏相似的「页面 xxx」
	// 页面导航在前（沿用肌肉记忆：打开第一眼就是首页/归档/分类…），快捷操作紧随其后。
	const commands = [
		{ id: "nav-home", group: "页面", label: "首页", hint: "/", icon: "home", keywords: "home index 主页 首页", run: () => go("/") },
		{ id: "nav-archive", group: "页面", label: "归档", hint: "/archive/", icon: "archive", keywords: "archive timeline 归档 时间线", run: () => go("/archive/") },
		{ id: "nav-categories", group: "页面", label: "分类", hint: "/categories/", icon: "folder", keywords: "category categories 分类 目录", run: () => go("/categories/") },
		{ id: "nav-tags", group: "页面", label: "标签", hint: "/tags/", icon: "tag", keywords: "tags 标签", run: () => go("/tags/") },
		{ id: "nav-series", group: "页面", label: "系列", hint: "/series/", icon: "layers", keywords: "series 系列 合集", run: () => go("/series/") },
		{ id: "nav-dynamic", group: "页面", label: "动态", hint: "/dynamic/", icon: "pulse", keywords: "dynamic feed 动态 说说 碎碎念", run: () => go("/dynamic/") },
		{ id: "nav-projects", group: "页面", label: "项目", hint: "/projects/", icon: "code", keywords: "projects 项目 作品 代码", run: () => go("/projects/") },
		{ id: "nav-guestbook", group: "页面", label: "留言板", hint: "/guestbook/", icon: "message", keywords: "guestbook comment 留言 评论", run: () => go("/guestbook/") },
		{ id: "nav-gallery", group: "页面", label: "相册", hint: "/gallery/", icon: "image", keywords: "gallery photos 相册 照片 图库", run: () => go("/gallery/") },
		{ id: "nav-rss", group: "页面", label: "订阅说明", hint: "/rss/", icon: "rss", keywords: "rss feed 订阅", run: () => go("/rss/") },
		{ id: "nav-about", group: "页面", label: "关于", hint: "/about/", icon: "user", keywords: "about me 关于 作者 我", run: () => go("/about/") },
		{ id: "act-theme", group: "操作", label: "切换亮 / 暗主题", hint: "主题", icon: "moon", keywords: "theme dark light 切换 主题 暗色 夜间", run: () => clickEl("#themeToggle") },
		{ id: "act-settings", group: "操作", label: "打开显示设置", hint: "外观", icon: "sliders", keywords: "settings display 显示设置 外观 壁纸 特效 字号 主题色", run: () => clickEl("#display-settings-switch") },
		{ id: "act-layout-list", group: "操作", label: "文章布局切换为列表", hint: "列表", icon: "list", keywords: "layout list 列表 布局", run: () => clickEl('[data-dp-layout="list"]') },
		{ id: "act-layout-grid", group: "操作", label: "文章布局切换为网格", hint: "网格", icon: "grid", keywords: "layout grid 网格 布局", run: () => clickEl('[data-dp-layout="grid"]') },
		{ id: "act-top", group: "操作", label: "回到顶部", hint: "顶部", icon: "up", keywords: "top back 顶部 回顶", run: () => scrollTop() },
	];
	const norm = s => String(s || "").toLowerCase();

	const filteredCommands = $derived.by(() => {
		const q = norm(query.trim());
		if (!q) return commands;
		return commands.filter(c => norm(c.label + " " + (c.hint || "") + " " + (c.keywords || "")).includes(q));
	});

	// 统一的可选条目：命令在前、文章结果在后；键盘 ↑↓ 在这一个列表里移动（顺序与渲染顺序严格一致）。
	const items = $derived.by(() => {
		const q = query.trim();
		const cmdItems = filteredCommands.map(c => ({ kind: "command", key: c.id, cmd: c }));
		if (!q) return cmdItems;
		const resItems = results.map((r, i) => ({ kind: "result", key: "r-" + i, r }));
		return [...cmdItems, ...resItems];
	});

	// 渲染用的「分组头 + 条目（带 flat 下标 idx）」序列：视觉分组清晰，键盘上下移动与视觉顺序完全一致。
	const renderRows = $derived.by(() => {
		const rows = [];
		let lastGroup = "";
		items.forEach((it, idx) => {
			const g = it.kind === "command" ? it.cmd.group : "文章结果";
			if (g !== lastGroup) {
				const count = g === "操作" || g === "页面"
					? items.filter(x => x.kind === "command" && x.cmd.group === g).length
					: items.filter(x => x.kind === "result").length;
				const label = g === "操作" ? "快捷操作" : g === "页面" ? "页面导航" : "文章结果";
				rows.push({ type: "header", key: "h-" + g, label, count });
				lastGroup = g;
			}
			rows.push({ type: "item", key: it.key, it, idx });
		});
		return rows;
	});
	$effect(() => {
		// 条目数量变少时把选中收回到合法范围
		const n = items.length;
		if (activeIndex >= n) activeIndex = Math.max(0, n - 1);
	});

	$effect(() => {
		// 选中项滚动到可视区
		activeIndex;
		if (!listEl) return;
		tick().then(() => {
			const el = listEl?.querySelector('[data-active="true"]');
			el?.scrollIntoView({ block: "nearest" });
		});
	});

	function runItem(it) {
		if (!it) return;
		if (it.kind === "command") {
			closePalette();
			// 延后一拍执行：先让面板收起，再点主题/设置按钮（避免焦点状态打架）
			setTimeout(() => it.cmd.run(), 0);
			return;
		}
		const word = query.trim();
		if (word) pushRecent(word);
		go(it.r.url);
	}

	/**
	 * 面板滚动锁（跨组件共享锁表 + 幂等）。
	 * 🔴 2027-01-01 修实测复现的死锁 bug：原实现每次 lockScroll() 都用当前 html.style.overflow 覆盖
	 *    savedHtmlOverflow。面板已打开时又触发一次 openPalette（如焦点在面板内按钮上按 '/' → blog:focus-search）
	 *    会把 savedHtmlOverflow 覆盖成 "hidden" → 关闭面板后还原出 "hidden"，整页永久滚不动！
	 * 现在用 window.__pageScrollLocks（持有者集合）管理：每个持有者 key 只记一次，集合归零才还原原始内联值。
	 */
	function acquireBodyScroll(key) {
		const w = window;
		if (!w.__pageScrollLocks) w.__pageScrollLocks = new Set();
		const locks = w.__pageScrollLocks;
		if (locks.has(key)) return;
		if (locks.size === 0) {
			locks._prevHtmlOverflow = document.documentElement.style.overflow;
			locks._prevBodyOverflow = document.body.style.overflow;
		}
		locks.add(key);
		const html = document.documentElement;
		const body = document.body;
		const sw = window.innerWidth - html.clientWidth;
		html.style.overflow = "hidden";
		body.style.overflow = "hidden";
		if (sw > 0) body.style.paddingRight = `${sw}px`;
	}
	function releaseBodyScroll(key) {
		const locks = window.__pageScrollLocks;
		if (!locks || !locks.has(key)) return;
		locks.delete(key);
		if (locks.size === 0) {
			document.documentElement.style.overflow = locks._prevHtmlOverflow || "";
			document.body.style.overflow = locks._prevBodyOverflow || "";
			document.body.style.paddingRight = "";
		}
	}

	let lastFocusedBeforeOpen = null;

	/** 关掉其它浮层/模态，避免两个 aria-modal 弹窗或模态+帮助层叠着抢焦点、Esc 和滚动锁。 */
	function closeCompetingOverlays() {
		const dp = document.getElementById("display-setting");
		if (dp && !dp.classList.contains("float-panel-closed")) {
			document.getElementById("display-settings-switch")?.click();
		}
		const sh = document.getElementById("shortcut-help");
		if (sh && sh.hasAttribute("data-visible")) {
			sh.querySelector(".sh-close")?.click();
		}
		const poster = document.querySelector(".poster-modal:not(.hidden)");
		if (poster) poster.querySelector(".poster-close")?.click();
	}

	async function openPalette(initialQuery = "") {
		// 已开着时幂等：只更新查询词并聚焦输入框，绝不重复加锁
		if (paletteOpen) {
			if (typeof initialQuery === "string" && initialQuery) query = initialQuery;
			activeIndex = 0;
			await tick();
			paletteInput?.focus();
			paletteInput?.select?.();
			return;
		}
		lastFocusedBeforeOpen = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		closeCompetingOverlays();
		paletteOpen = true;
		acquireBodyScroll("cmdk");
		activeIndex = 0;
		ensureIndex();
		if (initialQuery) query = initialQuery;
		await tick();
		paletteInput?.focus();
		paletteInput?.select?.();
	}

	function closePalette() {
		if (!paletteOpen) return;
		releaseBodyScroll("cmdk");
		paletteOpen = false;
		query = "";
		results = [];
		loading = false;
		pending = false;
		activeIndex = 0;
		paletteInput?.blur();
		// 归还焦点给唤起前的元素（仍在文档中且可见时）
		if (lastFocusedBeforeOpen && lastFocusedBeforeOpen.isConnected) {
			try { lastFocusedBeforeOpen.focus({ preventScroll: true }); } catch {}
		}
		lastFocusedBeforeOpen = null;
	}

	/** Tab 焦点陷阱（命令面板是 aria-modal="true"）：焦点只在对话框内循环，不逃逸到背后顶栏按钮。 */
	function trapTabKey(e) {
		if (e.key !== "Tab" || !paletteOpen) return;
		const dialog = document.querySelector(".cmdk-dialog");
		if (!dialog) return;
		const focusables = [...dialog.querySelectorAll("input, button:not([disabled]), a[href]")]
			.filter(el => el.getClientRects().length > 0 && !el.closest("[inert]"));
		if (!focusables.length) { e.preventDefault(); return; }
		const first = focusables[0];
		const last = focusables[focusables.length - 1];
		const active = document.activeElement;
		if (e.shiftKey) {
			if (active === first || !dialog.contains(active)) { e.preventDefault(); last.focus(); }
		} else if (active === last || !dialog.contains(active)) {
			e.preventDefault(); first.focus();
		}
	}

	/** @param {KeyboardEvent} e */
	function onInputKeydown(e) {
		if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePalette(); return; }
		if (e.key === "ArrowDown" || e.key === "ArrowUp") {
			const n = items.length;
			if (!n) return;
			e.preventDefault();
			activeIndex = e.key === "ArrowDown" ? (activeIndex + 1) % n : (activeIndex - 1 + n) % n;
			return;
		}
		if (e.key === "Enter") {
			e.preventDefault();
			runItem(items[activeIndex]);
		}
	}

	function onOverlayClick(e) {
		if (e.target === e.currentTarget) closePalette();
	}

	onMount(() => {
		if (/Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)) modKey = "⌘";
		reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
		recent = readRecent();

		// Ctrl+K / ⌘K：全站唤起命令面板（Header 在 Swup 容器外，本监听天然只挂一次）
		const onShortcut = e => {
			const k = (e.key || "").toLowerCase();
			if (k !== "k" || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
			e.preventDefault();
			if (paletteOpen) paletteInput?.focus();
			else openPalette();
		};
		// 「/」快捷键与划词/404 的搜索事件都收口到这里：全站只有一处搜索实现
		const onFocusSearchEvent = () => openPalette();
		const onSearchWith = e => {
			const word = String(e?.detail?.query || "").trim();
			if (!word) return;
			openPalette(word);
			pushRecent(word);
		};
		// 面板打开时：Esc 关闭、Tab 在框内循环、非输入框上的 / ? j k g 不穿透到背后页面（捕获阶段先于冒泡监听处理）
		const onGlobalKeydown = e => {
			if (!paletteOpen) return;
			if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePalette(); return; }
			trapTabKey(e);
			if (!e.ctrlKey && !e.metaKey && !e.altKey) {
				const tag = document.activeElement?.tagName;
				const inInput = tag === "INPUT" || tag === "TEXTAREA";
				if (!inInput && (e.key === "/" || e.key === "?" || /^[jkg]$/i.test(e.key))) {
					e.stopPropagation();
					if (e.key === "/") { e.preventDefault(); paletteInput?.focus(); }
				}
			}
		};
		document.addEventListener("keydown", onShortcut);
		document.addEventListener("keydown", onGlobalKeydown, true);
		document.addEventListener("blog:focus-search", onFocusSearchEvent);
		document.addEventListener("blog:search-with", onSearchWith);
		// 软导航换页后收起（Header 在容器外，不会自动清状态）
		document.addEventListener("swup:contentReplaced", closePalette);
		// 兜底：面板开着时离开页面（前进后退/外链跳转/刷新）也要解锁滚动，
		// 否则 bfcache 返回或某些浏览器下 html.style.overflow=hidden 会残留。
		const unlockOnLeave = () => { releaseBodyScroll("cmdk"); if (paletteOpen) { paletteOpen = false; } };
		window.addEventListener("pagehide", unlockOnLeave);
		window.addEventListener("beforeunload", unlockOnLeave);
		return () => {
			releaseBodyScroll("cmdk");
			window.removeEventListener("pagehide", unlockOnLeave);
			window.removeEventListener("beforeunload", unlockOnLeave);
			document.removeEventListener("keydown", onShortcut);
			document.removeEventListener("keydown", onGlobalKeydown, true);
			document.removeEventListener("blog:focus-search", onFocusSearchEvent);
			document.removeEventListener("blog:search-with", onSearchWith);
			document.removeEventListener("swup:contentReplaced", closePalette);
		};
	});
</script>

<div class="relative flex items-center" data-search-root>
	<!-- 桌面触发器：形态沿用原来的搜索壳（直角、放大镜 + 快捷键胶囊），点击/Ctrl+K 打开命令面板。
	     🔴 旧的内联输入框已移除：命令面板是**唯一**搜索入口（候选 #8 要求二选一）。 -->
	<button
		type="button"
		class="search-trigger hidden lg:flex"
		aria-label="打开命令面板"
		aria-haspopup="dialog"
		aria-keyshortcuts="Control+K Meta+K"
		aria-expanded={paletteOpen}
		onclick={() => openPalette()}
	>
		<svg width="16" height="16" viewBox="1.4 1.1 13.8 13.8" fill="none" aria-hidden="true" class="shrink-0">
			<path d="M7.667 12.667A5.333 5.333 0 1 0 7.667 2a5.333 5.333 0 0 0 0 10.667ZM14.334 14l-2.9-2.9" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"></path>
		</svg>
		<span class="text-sm">搜索</span>
		<kbd class="search-kbd-hint" aria-hidden="true"><span>{modKey}</span><span>K</span></kbd>
	</button>

	<!-- 移动端触发器：沿用旧按钮，点了也打开同一个命令面板 -->
	<div class="flex items-center lg:hidden">
		<button
			type="button"
			class="btn-plain h-10 w-10 items-center justify-center"
			aria-label="打开站内搜索"
			aria-haspopup="dialog"
			aria-expanded={paletteOpen}
			onclick={() => openPalette()}
		>
			<svg width="22" height="22" viewBox="1.4 1.1 13.8 13.8" fill="none" aria-hidden="true" class="shrink-0">
				<path d="M7.667 12.667A5.333 5.333 0 1 0 7.667 2a5.333 5.333 0 0 0 0 10.667ZM14.334 14l-2.9-2.9" stroke="currentColor" stroke-width="1.0" stroke-linecap="round" stroke-linejoin="round"></path>
			</svg>
		</button>
	</div>
</div>

{#if paletteOpen}
	<!-- 极光指挥舱命令面板：100% 不透明底 + 顶部主题色极光晕染（不透出后方壁纸/大字造成脏块），
	     直角外壳（守五-16）+ 顶部流光条 + 四角发光准星 + 专属图标徽章 + 分组标题。 -->
	<div class="cmdk-overlay" role="presentation" onclick={onOverlayClick}>
		<div class="cmdk-dialog search-panel" role="dialog" aria-modal="true" aria-label="命令面板">
			<div class="cmdk-beam" aria-hidden="true"></div>
			<span class="cmdk-corner cmdk-corner-tl" aria-hidden="true"></span>
			<span class="cmdk-corner cmdk-corner-tr" aria-hidden="true"></span>
			<span class="cmdk-corner cmdk-corner-bl" aria-hidden="true"></span>
			<span class="cmdk-corner cmdk-corner-br" aria-hidden="true"></span>
			<div class="cmdk-aurora" aria-hidden="true"></div>

			<div class="cmdk-input-row">
				<span class="cmdk-icon-badge" aria-hidden="true">
					<svg width="20" height="20" viewBox="1.4 1.1 13.8 13.8" fill="none">
						<path d="M7.667 12.667A5.333 5.333 0 1 0 7.667 2a5.333 5.333 0 0 0 0 10.667ZM14.334 14l-2.9-2.9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"></path>
					</svg>
				</span>
				<input
					bind:this={paletteInput}
					type="text"
					inputmode="search"
					placeholder="搜索文章、跳转页面或执行操作…"
					aria-label="命令面板搜索"
					autocomplete="off"
					spellcheck="false"
					class="cmdk-input"
					bind:value={query}
					oninput={() => (activeIndex = 0)}
					onkeydown={onInputKeydown}
				/>
				{#if loading || pending}
					<span class="cmdk-spinner" aria-hidden="true"></span>
				{/if}
				<button type="button" class="cmdk-esc" onclick={closePalette} aria-label="关闭命令面板"><kbd>Esc</kbd></button>
			</div>

			<div class="cmdk-list" bind:this={listEl} role="listbox" aria-label="命令与搜索结果">
				{#if !query.trim() && recent.length}
					<div class="cmdk-recent-block">
						<div class="cmdk-section-head">
							<span class="cmdk-section-title"><span class="cmdk-dot"></span>最近搜索</span>
							<button type="button" class="cmdk-clear" onclick={clearRecent}>清空</button>
						</div>
						<ul class="cmdk-recent">
							{#each recent as word (word)}
								<li class="cmdk-recent-chip">
									<button type="button" class="recent-chip" onclick={() => { query = word; pushRecent(word); }}>
										<svg width="12" height="12" viewBox="1.4 1.1 13.8 13.8" fill="none" aria-hidden="true"><path d="M7.667 12.667A5.333 5.333 0 1 0 7.667 2a5.333 5.333 0 0 0 0 10.667ZM14.334 14l-2.9-2.9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"></path></svg>
										<span>{word}</span>
									</button>
									<button type="button" class="recent-chip-x" aria-label={`移除 ${word}`} onclick={() => removeRecent(word)}>×</button>
								</li>
							{/each}
						</ul>
					</div>
				{/if}

				{#if devNotice && query.trim()}
					<p class="cmdk-empty">
						{import.meta.env.DEV ? "开发模式下没有搜索索引，跑 npm run build && npm run preview 或看线上" : "搜索索引未就绪"}
					</p>
				{/if}

				{#if items.length === 0}
					{#if query.trim() && !loading && !pending && !devNotice}
						<div class="cmdk-empty-state">
							<span class="cmdk-empty-glyph" aria-hidden="true">∅</span>
							<p class="cmdk-empty">没有找到「{query.trim()}」相关内容</p>
							<p class="cmdk-empty-sub">换个关键词试试，比如「CSS」「手册」「项目」</p>
						</div>
					{:else if query.trim() && (loading || pending)}
						<p class="cmdk-empty">正在检索全站索引…</p>
					{/if}
				{:else}
					<ul class="cmdk-items">
						{#each renderRows as row (row.key)}
							{#if row.type === "header"}
								<li class="cmdk-group-head" role="presentation">
									<span>{row.label}</span>
									<span class="cmdk-count">{row.count}</span>
								</li>
							{:else}
								{@const it = row.it}
								<li>
									{#if it.kind === "command"}
										<button
											type="button"
											class="cmdk-item"
											class:is-active={row.idx === activeIndex}
											data-active={row.idx === activeIndex ? "true" : undefined}
											role="option"
											aria-selected={row.idx === activeIndex}
											onpointermove={(e) => { if (e.pointerType === "mouse") activeIndex = row.idx; }}
											onclick={() => runItem(it)}
										>
											<span class="cmdk-badge" aria-hidden="true">
												<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">{@html ICONS[it.cmd.icon] || ICONS.arrow}</svg>
											</span>
											<span class="cmdk-label">{it.cmd.label}</span>
											{#if it.cmd.hint}<span class="cmdk-hint">{it.cmd.hint}</span>{/if}
											<span class="cmdk-enter" aria-hidden="true">↵</span>
										</button>
									{:else}
										<a
											href={it.r.url}
											data-search-result
											class="cmdk-item cmdk-result"
											class:is-active={row.idx === activeIndex}
											data-active={row.idx === activeIndex ? "true" : undefined}
											role="option"
											aria-selected={row.idx === activeIndex}
											onpointermove={(e) => { if (e.pointerType === "mouse") activeIndex = row.idx; }}
											onclick={() => { pushRecent(query); closePalette(); }}
										>
											<span class="cmdk-badge" aria-hidden="true">
												<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">{@html ICONS.file}</svg>
											</span>
											<span class="cmdk-result-body">
												<span class="cmdk-label"><strong>{@html highlightTitle(it.r.meta?.title || it.r.url, query)}</strong></span>
												<span class="cmdk-excerpt">{@html highlightTitle(buildExcerpt(it.r, query), query)}</span>
											</span>
											<span class="cmdk-enter" aria-hidden="true">↵</span>
										</a>
									{/if}
								</li>
							{/if}
						{/each}
					</ul>
				{/if}
			</div>

			<div class="cmdk-foot">
				<span class="cmdk-foot-hint"><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
				<span class="cmdk-foot-hint"><kbd>Enter</kbd> 执行</span>
				<span class="cmdk-foot-hint"><kbd>Esc</kbd> 关闭</span>
				<span class="cmdk-foot-brand"><span class="cmdk-status-dot" aria-hidden="true"></span>{modKey}+K 随时唤起</span>
			</div>
		</div>
	</div>
{/if}
<style>
	/* 桌面触发器：沿用旧搜索壳观感（直角、hover 亮一档、聚焦光晕） */
	.search-trigger {
		align-items: center;
		gap: 0.5rem;
		height: 2.5rem;
		margin-right: 0.5rem;
		padding: 0 0.75rem;
		border: 1px solid transparent;
		background: rgb(0 0 0 / 0.04);
		color: var(--content-meta);
		font-weight: 600;
		cursor: pointer;
		transition: background-color 0.2s cubic-bezier(0.4, 0, 0.2, 1), border-color 0.2s cubic-bezier(0.4, 0, 0.2, 1), color 0.2s ease;
	}
	.search-trigger:hover {
		background: rgb(0 0 0 / 0.07);
		color: var(--primary);
	}
	.search-trigger:focus-visible {
		outline: 2px solid var(--primary);
		outline-offset: 2px;
	}
	.search-kbd-hint {
		display: inline-flex;
		gap: 0.15rem;
		margin-left: 0.35rem;
		font-size: 0.7rem;
		line-height: 1;
		font-weight: 500;
		color: var(--content-meta);
	}
	.search-kbd-hint span {
		border: 1px solid var(--line-divider);
		background: color-mix(in srgb, var(--card-bg) 60%, transparent);
		padding: 0.12rem 0.3rem;
	}
:global(html[data-theme="dark"]) .search-trigger {
		background: rgb(255 255 255 / 0.05);
	}
:global(html[data-theme="dark"]) .search-trigger:hover {
		background: rgb(255 255 255 / 0.1);
	}

	/* 遮罩 + 极光指挥舱面板（100% 不透明底，彻底消除后方壁纸/大字透出形成的脏色块） */
	.cmdk-overlay {
		position: fixed;
		inset: 0;
		z-index: 1400;
		display: flex;
		justify-content: center;
		align-items: flex-start;
		padding: min(8vh, 4.25rem) 1rem 1rem;
		background: rgb(5 14 12 / 0.52);
		backdrop-filter: blur(6px) saturate(0.85);
		-webkit-backdrop-filter: blur(6px) saturate(0.85);
		animation: cmdk-fade 0.2s ease-out both;
	}
	@keyframes cmdk-fade { from { opacity: 0; } to { opacity: 1; } }
	.cmdk-dialog {
		position: relative;
		width: min(38.5rem, 100%);
		max-height: min(81vh, 38.5rem);
		display: flex;
		flex-direction: column;
		overflow: hidden;
		color: var(--text-color);
		background-color: var(--card-bg);
		animation: cmdk-in 0.24s cubic-bezier(0.2, 0.9, 0.3, 1.08) both;
	}
	@keyframes cmdk-in {
		from { opacity: 0; translate: 0 -12px; scale: 0.975; }
		to { opacity: 1; translate: 0 0; scale: 1; }
	}

	/* 顶部流动能量光带 + 四角发光准星（直角骨架上的科技点缀） */
	.cmdk-beam {
		position: absolute;
		top: 0; left: 0; right: 0;
		height: 2px;
		background: linear-gradient(90deg, transparent 0%, color-mix(in oklch, var(--primary) 25%, transparent) 20%, var(--primary) 50%, color-mix(in oklch, var(--primary) 25%, transparent) 80%, transparent 100%);
		background-size: 220% 100%;
		animation: cmdk-beam-flow 3.6s linear infinite;
		z-index: 3;
		pointer-events: none;
	}
	@keyframes cmdk-beam-flow { from { background-position: 200% 0; } to { background-position: -20% 0; } }
	.cmdk-corner {
		position: absolute;
		width: 12px; height: 12px;
		border-color: var(--primary);
		border-style: solid;
		border-width: 0;
		opacity: 0.75;
		z-index: 3;
		pointer-events: none;
	}
	.cmdk-corner-tl { top: -1px; left: -1px; border-top-width: 2px; border-left-width: 2px; }
	.cmdk-corner-tr { top: -1px; right: -1px; border-top-width: 2px; border-right-width: 2px; }
	.cmdk-corner-bl { bottom: -1px; left: -1px; border-bottom-width: 2px; border-left-width: 2px; }
	.cmdk-corner-br { bottom: -1px; right: -1px; border-bottom-width: 2px; border-right-width: 2px; }

	/* 顶部内部极光：画在面板自己的不透明底色之上，不会跟后面的草坪/大字混在一起 */
	.cmdk-aurora {
		position: absolute;
		top: 0; left: 0; right: 0;
		height: 180px;
		background:
			radial-gradient(420px 115px at 14% 0%, color-mix(in oklch, var(--primary) 15%, transparent), transparent 75%),
			radial-gradient(380px 115px at 88% 6%, color-mix(in oklch, var(--primary) 11%, transparent), transparent 75%);
		pointer-events: none;
		z-index: 0;
	}
	.cmdk-input-row, .cmdk-list, .cmdk-foot { position: relative; z-index: 1; }

	.cmdk-input-row {
		display: flex;
		align-items: center;
		gap: 0.85rem;
		padding: 0 1.15rem;
		min-height: 4.5rem;
		border-bottom: 1px solid var(--line-divider);
	}
	.cmdk-icon-badge {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 2.25rem;
		height: 2.25rem;
		flex-shrink: 0;
		color: var(--primary);
		background: color-mix(in oklch, var(--primary) 12%, transparent);
		border: 1px solid color-mix(in oklch, var(--primary) 34%, transparent);
		box-shadow: 0 0 18px -4px color-mix(in oklch, var(--primary) 55%, transparent);
	}
	.cmdk-input {
		flex: 1;
		min-width: 0;
		height: 4.5rem;
		border: 0;
		background: transparent;
		color: var(--text-color);
		font-size: 1.08rem;
		font-weight: 500;
		letter-spacing: 0.01em;
		outline: none;
	}
	.cmdk-input::placeholder { color: var(--content-meta); opacity: 0.72; }
	.cmdk-spinner {
		width: 1rem;
		height: 1rem;
		border: 2px solid color-mix(in oklch, var(--primary) 25%, transparent);
		border-top-color: var(--primary);
		border-radius: 9999px;
		animation: cmdk-spin 0.65s linear infinite;
		flex-shrink: 0;
	}
	@keyframes cmdk-spin { to { rotate: 360deg; } }
	.cmdk-esc {
		border: 0;
		background: none;
		padding: 0;
		cursor: pointer;
		flex-shrink: 0;
	}
	.cmdk-esc kbd {
		display: inline-block;
		padding: 0.22rem 0.48rem;
		font-size: 0.7rem;
		font-family: inherit;
		color: var(--content-meta);
		background: color-mix(in srgb, var(--text-color) 4%, transparent);
		border: 1px solid var(--line-divider);
		box-shadow: 0 2px 0 var(--line-divider);
		transition: color 0.15s ease, border-color 0.15s ease, transform 0.15s ease;
	}
	.cmdk-esc:hover kbd { color: var(--primary); border-color: var(--primary); }
	.cmdk-esc:active kbd { transform: translateY(1px); box-shadow: none; }

	.cmdk-list {
		overflow-y: auto;
		padding: 0.45rem 0.6rem 0.65rem;
		min-height: 8rem;
		scrollbar-width: thin;
		scrollbar-color: color-mix(in oklch, var(--primary) 28%, transparent) transparent;
	}
	.cmdk-list::-webkit-scrollbar { width: 6px; }
	.cmdk-list::-webkit-scrollbar-thumb { background: color-mix(in oklch, var(--primary) 28%, transparent); }
	.cmdk-recent-block { padding: 0.05rem 0.45rem 0.35rem; }
	.cmdk-section-head, .cmdk-group-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.cmdk-section-head { font-size: 0.72rem; color: var(--content-meta); margin-bottom: 0.35rem; }
	.cmdk-section-title { display: inline-flex; align-items: center; gap: 0.42rem; font-weight: 600; letter-spacing: 0.04em; }
	.cmdk-dot { width: 6px; height: 6px; background: var(--primary); box-shadow: 0 0 8px color-mix(in oklch, var(--primary) 70%, transparent); }
	.cmdk-clear { border: 0; background: none; color: var(--content-meta); font-size: 0.7rem; cursor: pointer; padding: 0.1rem 0.3rem; }
	.cmdk-clear:hover { color: var(--primary); }
	.cmdk-recent { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 0.45rem; }

	.cmdk-group-head {
		list-style: none;
		padding: 0.5rem 0.5rem 0.25rem;
		font-size: 0.7rem;
		font-weight: 700;
		letter-spacing: 0.08em;
		color: var(--content-meta);
		user-select: none;
	}
	.cmdk-group-head:first-child { padding-top: 0.2rem; }
	.cmdk-count {
		font-size: 0.65rem;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		padding: 0 0.4rem;
		color: color-mix(in oklch, var(--primary) 80%, var(--content-meta));
		background: color-mix(in oklch, var(--primary) 9%, transparent);
	}

	.cmdk-items { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
	.cmdk-item {
		position: relative;
		display: flex;
		align-items: center;
		gap: 0.7rem;
		width: 100%;
		padding: 0.42rem 0.6rem;
		border: 1px solid transparent;
		background: transparent;
		color: var(--text-color);
		font-size: 0.9rem;
		text-align: left;
		text-decoration: none;
		cursor: pointer;
		transition: background-color 0.16s ease, color 0.16s ease, border-color 0.16s ease, transform 0.16s ease;
	}
	.cmdk-item::before {
		content: "";
		position: absolute;
		left: -1px; top: 50%; bottom: 50%;
		width: 3px;
		background: var(--primary);
		box-shadow: 0 0 10px var(--primary);
		transition: top 0.18s ease, bottom 0.18s ease;
	}
	.cmdk-badge {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 1.85rem;
		height: 1.85rem;
		flex-shrink: 0;
		color: var(--content-meta);
		background: color-mix(in srgb, var(--text-color) 4%, transparent);
		border: 1px solid color-mix(in srgb, var(--text-color) 8%, transparent);
		transition: background-color 0.16s ease, color 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease, transform 0.16s ease;
	}
	.cmdk-item.is-active {
		background: linear-gradient(90deg, color-mix(in oklch, var(--primary) 16%, transparent) 0%, color-mix(in oklch, var(--primary) 7%, transparent) 70%, transparent 100%);
		border-color: color-mix(in oklch, var(--primary) 22%, transparent);
		color: var(--primary);
		transform: translateX(2px);
	}
	.cmdk-item.is-active::before { top: 6px; bottom: 6px; }
	.cmdk-item.is-active .cmdk-badge {
		color: #fff;
		background: var(--primary);
		border-color: var(--primary);
		box-shadow: 0 4px 14px -3px color-mix(in oklch, var(--primary) 65%, transparent);
		transform: scale(1.05);
	}
:global(html[data-theme="dark"]) .cmdk-item.is-active .cmdk-badge { color: oklch(0.18 0.03 calc(var(--hue) + 0.12)); }
	.cmdk-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
	.cmdk-item.is-active .cmdk-label { font-weight: 600; }
	.cmdk-hint {
		flex-shrink: 0;
		font-size: 0.7rem;
		font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
		color: var(--content-meta);
		opacity: 0.78;
		padding: 0.05rem 0.2rem;
	}
	.cmdk-enter {
		flex-shrink: 0;
		width: 1.3rem;
		font-size: 0.9rem;
		text-align: center;
		color: var(--primary);
		opacity: 0;
		transform: translateX(-4px);
		transition: opacity 0.16s ease, transform 0.16s ease;
	}
	.cmdk-item.is-active .cmdk-enter { opacity: 1; transform: translateX(0); }
	.cmdk-item.is-active .cmdk-hint { color: var(--primary); opacity: 0.85; }

	.cmdk-result { align-items: flex-start; }
	.cmdk-result-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 0.2rem; }
	.cmdk-result .cmdk-label { flex: none; width: 100%; }
	.cmdk-result .cmdk-enter { align-self: center; }
	.cmdk-excerpt { font-size: 0.76rem; color: var(--content-meta); line-height: 1.5; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
	.cmdk-empty-state { padding: 1.5rem 1rem 1.75rem; display: flex; flex-direction: column; align-items: center; gap: 0.25rem; }
	.cmdk-empty-glyph { font-size: 1.8rem; line-height: 1.4; color: var(--primary); opacity: 0.6; font-weight: 300; }
	.cmdk-empty { padding: 1.5rem 1rem; text-align: center; font-size: 0.875rem; color: var(--content-meta); margin: 0; }
	.cmdk-empty-state .cmdk-empty { padding: 0.1rem 0; color: var(--text-color); }
	.cmdk-empty-sub { margin: 0; font-size: 0.75rem; color: var(--content-meta); }

	.cmdk-foot {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 1rem;
		padding: 0.65rem 1.15rem;
		border-top: 1px solid var(--line-divider);
		background: color-mix(in srgb, var(--text-color) 2.5%, transparent);
		font-size: 0.7rem;
		color: var(--content-meta);
	}
	.cmdk-foot-hint { display: inline-flex; align-items: center; gap: 0.3rem; }
	.cmdk-foot kbd {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 1.3rem;
		height: 1.25rem;
		padding: 0 0.28rem;
		margin-right: 0.05rem;
		font-size: 0.65rem;
		font-family: inherit;
		border: 1px solid var(--line-divider);
		background: var(--card-bg);
		box-shadow: 0 2px 0 var(--line-divider);
	}
	.cmdk-foot-brand { margin-left: auto; display: inline-flex; align-items: center; gap: 0.42rem; font-weight: 500; }
	.cmdk-status-dot { width: 6px; height: 6px; border-radius: 9999px; background: var(--primary); box-shadow: 0 0 8px var(--primary); animation: cmdk-pulse 2.4s ease-in-out infinite; }
	@keyframes cmdk-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }

	/* 面板底：100% 不透明卡片色 + 主题色外发光（保留 .search-panel 供 reduced-transparency / forced-colors 全局覆盖） */
	.search-panel {
		background-color: var(--card-bg);
		border: 1px solid color-mix(in oklch, var(--primary) 28%, var(--line-divider));
		box-shadow:
			0 0 0 1px color-mix(in oklch, var(--primary) 10%, transparent),
			0 28px 70px -18px rgb(0 0 0 / 0.38),
			0 0 56px -12px color-mix(in oklch, var(--primary) 26%, transparent);
	}
:global(html[data-theme="dark"]) .search-panel {
		background-color: var(--card-bg);
		border-color: color-mix(in oklch, var(--primary) 32%, rgba(255, 255, 255, 0.08));
		box-shadow:
			0 32px 80px -16px rgb(0 0 0 / 0.72),
			0 0 64px -12px color-mix(in oklch, var(--primary) 24%, transparent),
			inset 0 1px 0 rgb(255 255 255 / 0.06);
	}
	:global(.search-panel mark) {
		background-color: color-mix(in oklch, var(--primary) 18%, transparent);
		color: var(--primary);
		font-weight: 700;
		border-radius: 2px;
		padding: 0 2px;
	}

	/* 最近搜索词条：药丸形（控件允许圆角，面板本体仍直角）+ × 收进 chip 内部不再飞出 */
	.cmdk-recent-chip {
		display: inline-flex;
		align-items: center;
		border: 1px solid color-mix(in oklch, var(--primary) 22%, var(--line-divider));
		background: color-mix(in oklch, var(--primary) 6%, transparent);
		border-radius: 9999px;
		padding-right: 0.35rem;
		transition: background-color 0.15s ease, border-color 0.15s ease;
	}
	.cmdk-recent-chip:hover { background: color-mix(in oklch, var(--primary) 13%, transparent); border-color: var(--primary); }
	.recent-chip {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.26rem 0.2rem 0.26rem 0.65rem;
		border: 0;
		background: transparent;
		color: var(--text-color);
		font-size: 0.76rem;
		line-height: 1.4;
		cursor: pointer;
	}
	.recent-chip svg { color: var(--primary); opacity: 0.8; }
	.recent-chip:hover, .recent-chip:focus-visible { color: var(--primary); outline: none; }
	.recent-chip-x {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 1.15rem;
		height: 1.15rem;
		margin-left: 0.15rem;
		border: 0;
		border-radius: 9999px;
		background: transparent;
		color: var(--content-meta);
		font-size: 0.85rem;
		line-height: 1;
		cursor: pointer;
		transition: color 0.15s ease, background-color 0.15s ease;
	}
	.recent-chip-x:hover { color: var(--primary); background: color-mix(in oklch, var(--primary) 15%, transparent); }

	@media (max-width: 520px) {
		.cmdk-overlay { padding: 7vh 0.65rem 0.65rem; }
		.cmdk-input-row { min-height: 4rem; padding: 0 0.85rem; gap: 0.65rem; }
		.cmdk-input { height: 4rem; font-size: 1rem; }
		.cmdk-icon-badge { width: 2rem; height: 2rem; }
		.cmdk-foot { gap: 0.55rem; padding: 0.55rem 0.85rem; }
		.cmdk-foot-brand { display: none; }
		.cmdk-hint { display: none; }
	}

	@media (prefers-reduced-motion: reduce) {
		.cmdk-overlay, .cmdk-dialog, .cmdk-spinner, .cmdk-beam, .cmdk-status-dot { animation: none !important; }
		.cmdk-item, .cmdk-badge, .cmdk-enter, .cmdk-item::before, .search-trigger, .recent-chip-x { transition: none !important; }
		.cmdk-item.is-active { transform: none; }
	}
</style>
