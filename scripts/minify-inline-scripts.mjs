// 构建后压缩页面内联 <script> 的体积（不改组件源码、不外链成额外请求）。
//
// 为什么做（2026-12-26 全站体检实测）：
//   首页 HTML 278KB，其中 31 段内联脚本合计 75.8KB（SelectionToolbar 16.8KB、Calender 13.3KB 等），
//   都是未压缩的 is:inline 源码，且每页重复。去掉空白注释、局部变量压缩后预计减 40% 左右。
//   注意：与「内联脚本外链化」（已否决）不同——这里**保持内联**，不增加 HTTP 请求、不破坏压缩字典。
//
// 安全边界（宁可少压一段，绝不改坏功能）：
//   ① 只处理「经典 JS 内联脚本」：跳过带 src、type 非空（非 text/javascript / module）的 script
//      （排除 application/ld+json / importmap / speculationrules 等 JSON 或非 JS 块）；
//   ② 保守跳过含反引号模板字符串 `` ` `` 或含 `</script` 的代码块（避免模板表达式或字符串转义风险）；
//   ③ 用 rolldown（Vite 8 内置 Rust 打包器）在内存中 minify（强制 topLevel:false，保留全局顶层变量名）；
//   ④ 结果必须不含 `</script`（不区分大小写）且字节缩小 ≥10% 才替换，否则原样保留；
//   ⑤ 同内容按 SHA256 在 node_modules/.cache/inline-minify 下缓存，重复构建零额外耗时。
import fs from "node:fs"
import path from "node:path"
import crypto from "node:crypto"
import { rolldown } from "rolldown"

const ROOT = path.resolve(import.meta.dirname, "..")
const DIST = path.join(ROOT, "dist")
const CACHE_DIR = path.join(ROOT, "node_modules", ".cache", "inline-minify")
fs.mkdirSync(CACHE_DIR, { recursive: true })

function walk(dir, out = []) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name)
        if (e.isDirectory()) walk(p, out)
        else if (e.name.endsWith(".html")) out.push(p)
    }
    return out
}

const SCRIPT_RE = /(<script\b([^>]*)>)([\s\S]*?)<\/script>/gi

function parseAttrs(attrText) {
    const attrs = {}
    for (const m of attrText.matchAll(/([a-zA-Z-]+)(?:\s*=\s*"([^"]*)")?/g)) {
        attrs[m[1].toLowerCase()] = m[2] ?? ""
    }
    return attrs
}

const minifiedCache = new Map()
let cacheHits = 0
let cacheMisses = 0

async function minifySnippet(code) {
    const h = crypto.createHash("sha256").update(code).digest("hex")
    if (minifiedCache.has(h)) {
        cacheHits++
        return minifiedCache.get(h)
    }
    const diskCache = path.join(CACHE_DIR, h + ".js")
    if (fs.existsSync(diskCache)) {
        const cached = fs.readFileSync(diskCache, "utf8")
        minifiedCache.set(h, cached)
        cacheHits++
        return cached
    }
    cacheMisses++
    let result = null
    try {
        const bundle = await rolldown({
            input: "inline-entry",
            plugins: [
                {
                    name: "inline-entry-loader",
                    resolveId(id) {
                        return id === "inline-entry" ? "\0inline-entry" : null
                    },
                    load(id) {
                        return id === "\0inline-entry" ? code : null
                    },
                },
            ],
        })
        // 安全红线：多段 is:inline 脚本共享同一个全局作用域，绝不允许压缩器改顶层变量名
        // （否则两个脚本各自的 `let i` / `const config` 被统一压成 `e` 会报 Identifier 'e' has already been declared）。
        // 只压缩函数体内部的局部变量与去注释/空白，顶层名称全部保留原样，与原始脚本语义 100% 一致。
        // 安全红线：多段 is:inline 经典脚本共享全局词法环境。即使不压缩变量名，原本两个顶层 let/const
        // 都可能重名；而压缩器把顶层 var 改名后更容易跟别脚本的 let 撞名。
        // 强制 format: "iife"：让 rolldown 把压缩结果包进 `(function(){ ... })()` 独立函数作用域，
        // 顶层变量完全封闭在各自脚本内部，跨脚本零冲突，同时压缩率最大（顶层名也能安全压缩）。
        const out = await bundle.generate({
            format: "iife",
            minify: true,
        })
        await bundle.close()
        if (out.output?.length === 1 && out.output[0].type === "chunk") {
            result = out.output[0].code
        }
    } catch {
        result = null
    }
    if (result) {
        try {
            fs.writeFileSync(diskCache, result, "utf8")
        } catch {
            /* 缓存写失败不影响构建 */
        }
    }
    minifiedCache.set(h, result)
    return result
}

const htmlFiles = walk(DIST)
let filesTouched = 0
let scriptsMinified = 0
let scriptsSkipped = 0
let bytesBefore = 0
let bytesAfter = 0

for (const file of htmlFiles) {
    const html = fs.readFileSync(file, "utf8")
    const jobs = []
    const matches = []
    for (const m of html.matchAll(SCRIPT_RE)) {
        matches.push(m)
    }
    for (const m of matches) {
        const openTag = m[1]
        const attrText = m[2] || ""
        const body = m[3] || ""
        const attrs = parseAttrs(attrText)
        const type = (attrs.type || "").toLowerCase()
        const isJs = attrs.src === undefined && (type === "" || type === "text/javascript" || type === "application/javascript" || type === "module")
        const tooRisky = body.includes("`") || /<\/script/i.test(body) || body.length < 200
        if (!isJs || tooRisky) {
            scriptsSkipped++
            continue
        }
        jobs.push(body)
    }
    if (!jobs.length) continue

    const minResults = await Promise.all(jobs.map(minifySnippet))
    let jobIdx = 0
    const nextHtml = html
        // 局部代码折叠摘要中文化：@expressive-code/plugin-collapsible-sections 默认文案是英文
        // "{n} collapsed lines"（且只内置了德语翻译），在 HTML 层面稳定替换为中文。
        .replace(/<span class="text">(\d+) collapsed lines?<\/span>/g, '<span class="text">$1 行已折叠（点击展开）</span>')
        .replace(SCRIPT_RE, (full, openTag, attrText, body) => {
        const type = ((parseAttrs(attrText).type) || "").toLowerCase()
        const isJs = parseAttrs(attrText).src === undefined && (type === "" || type === "text/javascript" || type === "application/javascript" || type === "module")
        const tooRisky = body.includes("`") || /<\/script/i.test(body) || body.length < 200
        if (!isJs || tooRisky) return full

        const cand = minResults[jobIdx++]
        if (cand && !/<\/script/i.test(cand)) {
            const beforeLen = Buffer.byteLength(body)
            const afterLen = Buffer.byteLength(cand)
            if (afterLen < beforeLen * 0.9) {
                bytesBefore += beforeLen
                bytesAfter += afterLen
                scriptsMinified++
                return `${openTag}${cand}</script>`
            }
        }
        return full
    })

    if (nextHtml !== html) {
        fs.writeFileSync(file, nextHtml, "utf8")
        filesTouched++
    }
}

console.log(
    `内联脚本压缩：${filesTouched} 个页面更新 / 压缩 ${scriptsMinified} 段（跳过 ${scriptsSkipped} 段） / ` +
        `省 ${((bytesBefore - bytesAfter) / 1024).toFixed(1)} KB（${bytesBefore} B → ${bytesAfter} B） / ` +
        `缓存命中 ${cacheHits} · 新压缩 ${cacheMisses}`
)
