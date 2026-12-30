// 统一格式为 YYYY-MM-DD HH:mm，支持站点时区
export function formatDateTimeToYYYYMMDDHHmm(
    dateInput: Date | string,
    type: "date" | "time" = "time",
    // 不传则按访客机区渲染；需要"作者写几点就显示几点"时传站点时区
    timeZone?: string,
): string {
    const date = typeof dateInput === "string" ? new Date(dateInput) : dateInput

    const options: Intl.DateTimeFormatOptions = {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
    }
    if (timeZone) options.timeZone = timeZone

    const parts = new Intl.DateTimeFormat("en-CA", options).formatToParts(date)
    const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value || ""
    if (type === "time") {
        return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`
    }
    return `${get("year")}-${get("month")}-${get("day")}`
}

// 时区安全的「年月日时分」：按指定时区取各字段（month 为 0-11，与 Date#getMonth 同口径）。
// 为什么需要：文章/动态的日期对访客和服务器都是本地时区观感，但 2027-01-01 00:30（+08:00）在 UTC 里仍是 2026-12-31；
// 动态年份筛选、归档分组、日历格子若用 getUTCFullYear() 或访客本机 getFullYear()，跨年凌晨与海外访客都会分错年/错一天。
export type DateParts = { year: number; month: number; day: number; hour: number; minute: number }

export function getDatePartsInTimeZone(dateInput: Date | string, timeZone?: string): DateParts {
    const date = typeof dateInput === "string" ? new Date(dateInput) : dateInput
    const options: Intl.DateTimeFormatOptions = {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
    }
    if (timeZone) options.timeZone = timeZone
    const parts = new Intl.DateTimeFormat("en-CA", options).formatToParts(date)
    const get = (type: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === type)?.value || ""
    return {
        year: Number(get("year")),
        month: Number(get("month")) - 1,
        day: Number(get("day")),
        hour: Number(get("hour")),
        minute: Number(get("minute")),
    }
}

/** 指定时区下的年份（跨年分组 / 版权年份用） */
export function getYearInTimeZone(dateInput: Date | string, timeZone?: string): number {
    return getDatePartsInTimeZone(dateInput, timeZone).year
}
