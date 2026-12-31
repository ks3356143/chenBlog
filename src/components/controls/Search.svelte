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
	const commands = [
		{ id: "nav-home", group: "页面", label: "首页", hint: "/", keywords: "home index", run: () => go("/") },
		{ id: "nav-archive", group: "页面", label: "归档", hint: "/archive/", keywords: "archive timeline", run: () => go("/archive/") },
		{ id: "nav-categories", group: "页面", label: "分类", hint: "/categories/", keywords: "category categories", run: () => go("/categories/") },
		{ id: "nav-tags", group: "页面", label: "标签", hint: "/tags/", keywords: "tags", run: () => go("/tags/") },
		{ id: "nav-series", group: "页面", label: "系列", hint: "/series/", keywords: "series", run: () => go("/series/") },
		{ id: "nav-dynamic", group: "页面", label: "动态", hint: "/dynamic/", keywords: "dynamic feed", run: () => go("/dynamic/") },
		{ id: "nav-projects", group: "页面", label: "项目", hint: "/projects/", keywords: "projects", run: () => go("/projects/") },
		{ id: "nav-guestbook", group: "页面", label: "留言板", hint: "/guestbook/", keywords: "guestbook comment", run: () => go("/guestbook/") },
		{ id: "nav-gallery", group: "页面", label: "相册", hint: "/gallery/", keywords: "gallery photos", run: () => go("/gallery/") },
		{ id: "nav-rss", group: "页面", label: "订阅说明", hint: "/rss/", keywords: "rss feed", run: () => go("/rss/") },
		{ id: "nav-about", group: "页面", label: "关于", hint: "/about/", keywords: "about me", run: () => go("/about/") },
		{ id: "act-theme", group: "操作", label: "切换亮 / 暗主题", hint: "主题", keywords: "theme dark light 切换 主题", run: () => clickEl("#themeToggle") },
		{ id: "act-settings", group: "操作", label: "打开显示设置", hint: "设置", keywords: "settings display 显示设置 外观 壁纸 特效", run: () => clickEl("#display-settings-switch") },
		{ id: "act-top", group: "操作", label: "回到顶部", hint: "顶部", keywords: "top back 顶部 回顶", run: () => scrollTop() },
		{ id: "act-layout-list", group: "操作", label: "文章布局切换为列表", hint: "列表", keywords: "layout list 列表 布局", run: () => clickEl('[data-dp-layout="list"]') },
		{ id: "act-layout-grid", group: "操作", label: "文章布局切换为网格", hint: "网格", keywords: "layout grid 网格 布局", run: () => clickEl('[data-dp-layout="grid"]') },
	];

	const norm = s => String(s || "").toLowerCase();

	const filteredCommands = $derived.by(() => {
		const q = norm(query.trim());
		if (!q) return commands;
		return commands.filter(c => norm(c.label + " " + (c.hint || "") + " " + (c.keywords || "")).includes(q));
	});

	// 统一的可选条目：命令在前、文章结果在后；键盘 ↑↓ 在这一个列表里移动。
	const items = $derived.by(() => {
		const q = query.trim();
		const cmdItems = filteredCommands.map(c => ({ kind: "command", key: c.id, cmd: c }));
		if (!q) return cmdItems;
		const resItems = results.map((r, i) => ({ kind: "result", key: "r-" + i, r }));
		return [...cmdItems, ...resItems];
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

	/** 面板打开期间锁住页面滚动（模态面板惯例）：body overflow hidden + 补滚动条宽度防跳动。 */
	let savedHtmlOverflow = "";
	let savedBodyOverflow = "";
	function lockScroll() {
		const html = document.documentElement;
		const body = document.body;
		// 本站根滚动容器是 <html>（html/body 都 visible 时滚动的是视口），只锁 body 无效；两个都锁住。
		savedHtmlOverflow = html.style.overflow;
		savedBodyOverflow = body.style.overflow;
		const sw = window.innerWidth - html.clientWidth;
		html.style.overflow = "hidden";
		body.style.overflow = "hidden";
		if (sw > 0) body.style.paddingRight = `${sw}px`;
	}
	function unlockScroll() {
		const html = document.documentElement;
		const body = document.body;
		html.style.overflow = savedHtmlOverflow;
		body.style.overflow = savedBodyOverflow;
		body.style.paddingRight = "";
		savedHtmlOverflow = "";
		savedBodyOverflow = "";
	}

	async function openPalette(initialQuery = "") {
		paletteOpen = true;
		lockScroll();
		activeIndex = 0;
		ensureIndex();
		if (initialQuery) query = initialQuery;
		await tick();
		paletteInput?.focus();
		paletteInput?.select?.();
	}

	function closePalette() {
		if (paletteOpen) unlockScroll();
		paletteOpen = false;
		query = "";
		results = [];
		loading = false;
		pending = false;
		activeIndex = 0;
		paletteInput?.blur();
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
			paletteOpen = true;
			query = word;
			pushRecent(word);
			tick().then(() => { paletteInput?.focus(); });
		};
		// 面板打开时，若焦点不在输入框（如点了遮罩外的元素），Esc 仍能关闭
		const onGlobalKeydown = e => {
			if (paletteOpen && e.key === "Escape") { e.preventDefault(); closePalette(); }
		};
		document.addEventListener("keydown", onShortcut);
		document.addEventListener("keydown", onGlobalKeydown);
		document.addEventListener("blog:focus-search", onFocusSearchEvent);
		document.addEventListener("blog:search-with", onSearchWith);
		// 软导航换页后收起（Header 在容器外，不会自动清状态）
		document.addEventListener("swup:contentReplaced", closePalette);
		// 兜底：面板开着时离开页面（前进后退/外链跳转/刷新）也要解锁滚动，
		// 否则 bfcache 返回或某些浏览器下 html.style.overflow=hidden 会残留。
		const unlockOnLeave = () => { if (paletteOpen) { paletteOpen = false; unlockScroll(); } };
		window.addEventListener("pagehide", unlockOnLeave);
		window.addEventListener("beforeunload", unlockOnLeave);
		return () => {
			unlockScroll();
			window.removeEventListener("pagehide", unlockOnLeave);
			window.removeEventListener("beforeunload", unlockOnLeave);
			document.removeEventListener("keydown", onShortcut);
			document.removeEventListener("keydown", onGlobalKeydown);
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
	<!-- 命令面板：全屏遮罩 + 居中玻璃面板（z-index 1400 > 导航 30 / 浮钮 1000 / 帮助 1300） -->
	<div class="cmdk-overlay" role="presentation" onclick={onOverlayClick}>
		<div class="cmdk-dialog search-panel" role="dialog" aria-modal="true" aria-label="命令面板">
			<div class="cmdk-input-row">
				<svg width="16" height="16" viewBox="1.4 1.1 13.8 13.8" fill="none" aria-hidden="true" class="cmdk-icon">
					<path d="M7.667 12.667A5.333 5.333 0 1 0 7.667 2a5.333 5.333 0 0 0 0 10.667ZM14.334 14l-2.9-2.9" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"></path>
				</svg>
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
				<button type="button" class="cmdk-esc" onclick={closePalette} aria-label="关闭命令面板">Esc</button>
			</div>

			<div class="cmdk-list" bind:this={listEl} role="listbox" aria-label="命令与搜索结果">
				{#if !query.trim()}
					{#if recent.length}
						<div class="cmdk-section">
							<div class="cmdk-section-head">
								<span>最近搜索</span>
								<button type="button" class="cmdk-clear" onclick={clearRecent}>清空</button>
							</div>
							<ul class="cmdk-recent">
								{#each recent as word (word)}
									<li class="group/recent relative flex items-center">
										<button type="button" class="recent-chip" onclick={() => { query = word; pushRecent(word); }}>{word}</button>
										<button type="button" class="recent-chip-x" aria-label={`移除 ${word}`} onclick={() => removeRecent(word)}>×</button>
									</li>
								{/each}
							</ul>
						</div>
					{/if}
				{/if}

				{#if devNotice && query.trim()}
					<p class="cmdk-empty">
						{import.meta.env.DEV ? "开发模式下没有搜索索引，跑 npm run build && npm run preview 或看线上" : "搜索索引未就绪"}
					</p>
				{/if}

				{#if items.length === 0}
					{#if query.trim() && !loading && !pending && !devNotice}
						<p class="cmdk-empty">没有找到「{query.trim()}」相关内容</p>
					{:else if query.trim() && (loading || pending)}
						<p class="cmdk-empty">搜索中…</p>
					{/if}
				{:else}
					<ul class="cmdk-items">
						{#each items as it, idx (it.key)}
							<li>
								{#if it.kind === "command"}
									<button
										type="button"
										class="cmdk-item"
										class:is-active={idx === activeIndex}
										data-active={idx === activeIndex ? "true" : undefined}
										role="option"
										aria-selected={idx === activeIndex}
										onpointermove={(e) => { if (e.pointerType === "mouse") activeIndex = idx; }}
										onclick={() => runItem(it)}
									>
										<span class="cmdk-tag">{it.cmd.group}</span>
										<span class="cmdk-label">{it.cmd.label}</span>
										{#if it.cmd.hint}<span class="cmdk-hint">{it.cmd.hint}</span>{/if}
									</button>
								{:else}
									<a
										href={it.r.url}
										data-search-result
										class="cmdk-item cmdk-result"
										class:is-active={idx === activeIndex}
										data-active={idx === activeIndex ? "true" : undefined}
										role="option"
										aria-selected={idx === activeIndex}
										onpointermove={(e) => { if (e.pointerType === "mouse") activeIndex = idx; }}
										onclick={() => { pushRecent(query); closePalette(); }}
									>
										<span class="cmdk-label"><strong>{@html highlightTitle(it.r.meta?.title || it.r.url, query)}</strong></span>
										{#if it.r.sub_result?.length}
											<span class="cmdk-excerpt">{#each it.r.sub_result as sub}{@html sub.excerpt || ""}{" "}{/each}</span>
										{:else if it.r.excerpt}
											<span class="cmdk-excerpt">{@html it.r.excerpt}</span>
										{/if}
									</a>
								{/if}
							</li>
						{/each}
					</ul>
				{/if}
			</div>

			<div class="cmdk-foot">
				<span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
				<span><kbd>Enter</kbd> 执行</span>
				<span><kbd>Esc</kbd> 关闭</span>
				<span class="cmdk-foot-brand">{modKey}+K 随时唤起</span>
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

	/* 遮罩 + 面板 */
	.cmdk-overlay {
		position: fixed;
		inset: 0;
		z-index: 1400;
		display: flex;
		justify-content: center;
		align-items: flex-start;
		padding: min(14vh, 7rem) 1rem 1rem;
		background: rgb(8 15 12 / 0.42);
		backdrop-filter: blur(2px);
	}
	.cmdk-dialog {
		width: min(36rem, 100%);
		max-height: min(70vh, 32rem);
		display: flex;
		flex-direction: column;
		overflow: hidden;
		color: var(--text-color);
		animation: cmdk-in 0.16s cubic-bezier(0.4, 0, 0.2, 1) both;
	}
	@keyframes cmdk-in {
		from { opacity: 0; translate: 0 -8px; }
		to { opacity: 1; translate: 0 0; }
	}
	.cmdk-input-row {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		padding: 0 1rem;
		border-bottom: 1px solid var(--line-divider);
	}
	.cmdk-icon { color: var(--primary); flex-shrink: 0; }
	.cmdk-input {
		flex: 1;
		min-width: 0;
		height: 3.25rem;
		border: 0;
		background: transparent;
		color: var(--text-color);
		font-size: 1rem;
		outline: none;
	}
	.cmdk-input::placeholder { color: var(--content-meta); }
	.cmdk-spinner {
		width: 0.9rem;
		height: 0.9rem;
		border: 2px solid color-mix(in oklch, var(--primary) 30%, transparent);
		border-top-color: var(--primary);
		border-radius: 9999px;
		animation: cmdk-spin 0.7s linear infinite;
		flex-shrink: 0;
	}
	@keyframes cmdk-spin { to { rotate: 360deg; } }
	.cmdk-esc {
		border: 1px solid var(--line-divider);
		background: transparent;
		color: var(--content-meta);
		font-size: 0.7rem;
		padding: 0.15rem 0.4rem;
		cursor: pointer;
		flex-shrink: 0;
	}
	.cmdk-esc:hover { color: var(--primary); border-color: var(--primary); }
	.cmdk-list {
		overflow-y: auto;
		padding: 0.5rem;
		min-height: 4rem;
	}
	.cmdk-section { padding: 0.25rem 0.5rem 0.5rem; }
	.cmdk-section-head {
		display: flex;
		justify-content: space-between;
		align-items: center;
		font-size: 0.7rem; color: var(--content-meta); margin-bottom: 0.35rem;
	}
	.cmdk-clear { border: 0; background: none; color: var(--content-meta); font-size: 0.7rem; cursor: pointer; padding: 0; }
	.cmdk-clear:hover { color: var(--primary); }
	.cmdk-recent { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 0.4rem; }
	.cmdk-items { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
	.cmdk-item {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		width: 100%;
		padding: 0.55rem 0.65rem;
		border: 0;
		background: transparent;
		color: var(--text-color);
		font-size: 0.875rem;
		text-align: left;
		text-decoration: none;
		cursor: pointer;
		border-left: 2px solid transparent;
		transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
	}
	.cmdk-item.is-active {
		background: var(--btn-plain-bg-hover);
		border-left-color: var(--primary);
		color: var(--primary);
	}
	.cmdk-tag {
		flex-shrink: 0;
		font-size: 0.68rem;
		padding: 0.1rem 0.35rem;
		border: 1px solid var(--line-divider);
		color: var(--content-meta);
	}
	.cmdk-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.cmdk-hint {
		flex-shrink: 0;
		font-size: 0.7rem;
		color: var(--content-meta);
		border: 1px solid var(--line-divider);
		padding: 0.05rem 0.3rem;
	}
	.cmdk-result { flex-direction: column; align-items: flex-start; gap: 0.1rem; }
	.cmdk-result .cmdk-label { width: 100%; }
	.cmdk-excerpt { font-size: 0.75rem; color: var(--content-meta); line-height: 1.5; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
	.cmdk-empty { padding: 1.5rem 1rem; text-align: center; font-size: 0.875rem; color: var(--content-meta); margin: 0; }
	.cmdk-foot {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.75rem;
		padding: 0.55rem 1rem;
		border-top: 1px solid var(--line-divider);
		font-size: 0.7rem;
		color: var(--content-meta);
	}
	.cmdk-foot kbd {
		display: inline-block;
		border: 1px solid var(--line-divider);
		padding: 0 0.25rem;
		margin-right: 0.15rem;
		font-size: 0.65rem;
		font-family: inherit;
	}
	.cmdk-foot-brand { margin-left: auto; }

	/* 毛玻璃面板（沿用旧 .search-panel 观感；亮暗两套） */
	.search-panel {
		background-color: #ffffffd9;
		border: 1px solid #00000014;
		-webkit-backdrop-filter: blur(20px) saturate(1.5);
		backdrop-filter: blur(20px) saturate(1.5);
		box-shadow: 0 20px 25px -5px rgb(0 0 0 / 0.14), 0 8px 10px -6px rgb(0 0 0 / 0.12), inset 0 1px 0 #ffffff2e;
	}
	:global(html[data-theme="dark"]) .search-panel {
		background-color: #171717e6;
		border-color: #ffffff1a;
		box-shadow: 0 20px 25px -5px rgb(0 0 0 / 0.45), inset 0 1px 0 #ffffff0f;
	}
	:global(.search-panel mark) {
		background-color: color-mix(in oklch, var(--primary) 14%, transparent);
		color: var(--primary);
		font-weight: 700;
		border-radius: 2px;
		padding: 0 1px;
	}

	/* 最近搜索词条（沿用 B3：直角、1px 描边、hover 主色） */
	.recent-chip {
		padding: 0.25rem 0.5rem;
		border: 1px solid var(--line-divider);
		background: transparent;
		color: var(--text-color);
		font-size: 0.75rem;
		line-height: 1.4;
		cursor: pointer;
		transition: color 0.15s, border-color 0.15s, background-color 0.15s;
	}
	.recent-chip:hover, .recent-chip:focus-visible {
		color: var(--primary);
		border-color: color-mix(in oklch, var(--primary) 45%, var(--line-divider));
		background: var(--btn-plain-bg-hover);
		outline: none;
	}
	.recent-chip-x {
		position: absolute;
		top: -0.35rem;
		right: -0.35rem;
		width: 1rem;
		height: 1rem;
		display: flex;
		align-items: center;
		justify-content: center;
		border: 1px solid var(--line-divider);
		background: var(--card-bg);
		color: var(--text-color-secondary);
		font-size: 0.75rem;
		line-height: 1;
		cursor: pointer;
		opacity: 0;
		transition: opacity 0.15s ease, color 0.15s ease;
	}
	li:hover > .recent-chip-x, .recent-chip-x:focus-visible { opacity: 1; }
	.recent-chip-x:hover { color: var(--primary); }
	@media (hover: none) { .recent-chip-x { opacity: 1; } }

	@media (prefers-reduced-motion: reduce) {
		.cmdk-dialog, .cmdk-spinner { animation: none; }
		.cmdk-item, .search-trigger { transition: none; }
	}
</style>
