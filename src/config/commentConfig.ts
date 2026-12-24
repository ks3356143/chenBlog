export const commentConfig = {
    type: "twikoo",
    twikoo: {
        // 2026-12-24 上 HTTPS 后改同域反代（Nginx 把 /twikoo 转发到本机 127.0.0.1:8099），
        // 避免 HTTPS 页面请求 http://IP:8099 被浏览器按混合内容拦截。
        // 注意：twikoo 前端 isUrl 只认 /^http(s)?:\/\//，这里必须写完整 https URL，不能写相对路径 /twikoo。
        envId: "https://devchentop.cn/twikoo",
        // 设置 Twikoo 评论系统语言
        lang: "zh-CN",
        // 是否启用文章访问量统计功能
        visitorCount: false,
    },
}
