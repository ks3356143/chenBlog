const isDev = import.meta.env.DEV

// 注意文章封面的相对路径：是以/src为基准的

export const siteConfig = {
    // 站点开始事件
    siteStartDate: "2026-01-01",
    // 图片优化和响应式配置，仅保留avif、webp，最新为avif体积小兼容性低
    imageOptimization: {
        // 图片输出和回退格式
        // -"avif" 最新格式，最小体积，兼容性较低
        // -"webp" 体积适中，兼容性好
        // -"both" 同时输出AVIF和WEBP，浏览器自动选项
        formats: "webp",
        // 图片压缩质量 (1-100)，值越低体积越小但质量越差，推荐 70-85
        // 2026-11-04：80 → 76。实测横幅壁纸（1920 宽）三张合计 589KB → 490KB（−99KB）。
        // 壁纸本身有 Ken Burns 缩放 + 蒙层，q76 与 q80 肉眼无差；正文配图也一并受益。
        quality: 76,
        // 为特定域名的图片添加 referrerpolicy="no-referrer" 属性
        // 支持通配符 *，例如：["i0.baidu.com", "*.astro.com"]
        // 可解决指定域名图片加载时的 403 问题（如防盗链图片）
        noReferrerDomains: [],
    },
    // 公告配置
    announcement: {
        text: "2027 已启航！愿新的一年，好奇不减、代码常新，我们一起进步；这里继续记录技术与生活，欢迎常来坐坐！",
    },
    // 中间部分分类导航
    categoryBar: true,
    // 配置分页每页文章数量
    perPagePosts: 10,
    // 文章列表布局配置
    postListLayout: {
        // 文章简介显示行数，设置0为不截断
        descriptionLines: 2,
    },
    // 文章封面图回退路径设置
    fallbackPath: "assets/postImages/loadingfalse.png",
    // 列表页自动封面素材池（相对 src/）。文章 frontmatter 手写了 image 时以手写为准，
    // 没写的按 seriesOrder 在这组里轮播；只作用于列表卡片，不影响详情页与 og:image。
    // 素材由 cover-N.svg 经 `npm run covers` 渲染而来，改图改 SVG 不要改 webp
    autoCoverPaths: [
        "assets/postImages/covers/cover-1.webp",
        "assets/postImages/covers/cover-2.webp",
        "assets/postImages/covers/cover-3.webp",
        "assets/postImages/covers/cover-4.webp",
    ],
    // 主题：'github' | 'obsidian' | 'vitepress'，每个主题风格和语法不同，可根据喜好选择
    rehypeCallouts: {
        theme: "github",
    },
    // siteUrl（2026-12-24 起正式切到备案域名 HTTPS；裸 IP 由 Nginx 301 跳到这里）
    site_url: isDev ? "http://localhost:4321" : "https://devchentop.cn",
    // 站点时区：需要"作者写几点就显示几点"的地方用它格式化（如动态的时间），
    // 否则访客机区不同会看到偏移过的时间
    timezone: "Asia/Shanghai",
    // 站点元信息（SEO / 社交分享卡片）。2026-09-30 从 src/data/site.json 并进来——
    // 那份是模板遗留脏数据：og:site_name 是「我的技术博客」，og:image 指向第三方图床
    // s41.ax1x.com（对方一开防盗链，全站分享图集体裂）。以后改文案只改这里。
    siteMeta: {
        name: "亦林 YILIn", // 与 site.webmanifest 里的组合同一
        description: "我的前端技术博客，不止有技术，还有生活相册等内容",
        // og:image 必须是本站绝对可解析 URL，且文件真实存在于 dist/（1200×630）
        ogImage: "/og-image.jpg",
        ogImageAlt: "亦林 YILIn",
    },
    // 页面配置
    pages: {
        guestbook: true, // 留言板页面开关
        gallery:true, // 展示内容开关
        dynamic: true, // 动态（说说）页面开关
        projects: true, // 项目展示页开关（关掉后 /projects/ 重定向到 404）
    },
}
