// 把最新构建产物 dist/sitemap-0.xml 里的 URL 主动推送给 IndexNow（Bing / Yandex 等共享）。
//
// 用法：先跑 npm run build（确保 dist/ 已构建），再执行 npm run indexnow
// 注意：IndexNow 密钥文件是「公开的域名归属证明」，放在 public/<key>.txt 随站点一起发布，
// 不属于密码或私密 token（官方设计即通过 https://域名/<key>.txt 公开读取核验）。
import fs from "node:fs"
import path from "node:path"

const ROOT = path.resolve(import.meta.dirname, "..")
const DIST = path.join(ROOT, "dist")
const PUBLIC = path.join(ROOT, "public")
const SITE = "https://devchentop.cn"
const HOST = "devchentop.cn"

const keyFile = fs.readdirSync(PUBLIC).find(f => /^[a-f0-9]{32}\.txt$/.test(f))
if (!keyFile) {
    console.error("找不到 public/ 下的 32 位十六进制 IndexNow 密钥文件（如 <hex>.txt）")
    process.exit(1)
}
const key = fs.readFileSync(path.join(PUBLIC, keyFile), "utf8").trim()
const keyLocation = `${SITE}/${keyFile}`

const sitemapPath = path.join(DIST, "sitemap-0.xml")
if (!fs.existsSync(sitemapPath)) {
    console.error("dist/sitemap-0.xml 不存在，请先运行 npm run build")
    process.exit(1)
}
const xml = fs.readFileSync(sitemapPath, "utf8")
const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim()).filter(u => u.startsWith(SITE))

if (!urls.length) {
    console.error("sitemap-0.xml 里没读到本站 URL")
    process.exit(1)
}

const payload = {
    host: HOST,
    key,
    keyLocation,
    urlList: urls,
}

const res = await fetch("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(payload),
})
const text = await res.text()
console.log(`IndexNow 提交完成：共 ${urls.length} 条 URL，密钥文件 ${keyLocation}`)
console.log(`响应状态：HTTP ${res.status} ${res.statusText}${text ? " · " + text.slice(0, 200) : ""}`)
// IndexNow 成功受理返回 200 或 202
if (res.status !== 200 && res.status !== 202) {
    process.exit(1)
}
