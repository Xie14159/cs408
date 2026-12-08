/**
 * 真题配图登记表：qid → public/ 下的图片路径。
 *
 * 题干的文字层是完整的，但原卷里的图（网络拓扑、数据通路、页表结构、目录树……）
 * 没法用文字表达，所以按题号把原卷图裁出来放进 public/figures/。
 *
 * 只登记真正需要看图的题；没有登记的题按原逻辑显示「原卷配图未随题库收录」提示。
 * 图片来源：C:\Users\Xie\Downloads\408真题\{年份}年计算机408统考真题.pdf，按题裁切。
 */
export const FIGURES: Record<string, string> = {
  'q-2014-42': '/figures/q-2014-42.png',
  // 2014 第 43 题的“路由表”是空表（要考生填），它真正依赖的是题 42 图的网络拓扑
  'q-2014-43': '/figures/q-2014-42.png',
  'q-2014-44': '/figures/q-2014-44.png',
  'q-2015-42': '/figures/q-2015-42.png',
  'q-2015-43': '/figures/q-2015-43.png',
  'q-2015-44': '/figures/q-2015-44.png',
  'q-2015-47': '/figures/q-2015-47.png',
  // 2016 第 33~41 题共用一张网络拓扑（原卷「题 33~41 图」）
  'q-2016-33': '/figures/q-2016-33.png',
  'q-2016-34': '/figures/q-2016-33.png',
  'q-2016-35': '/figures/q-2016-33.png',
  'q-2016-36': '/figures/q-2016-33.png',
  'q-2016-37': '/figures/q-2016-33.png',
  'q-2016-38': '/figures/q-2016-33.png',
  'q-2016-39': '/figures/q-2016-33.png',
  'q-2016-40': '/figures/q-2016-33.png',
  'q-2016-41': '/figures/q-2016-33.png',
  'q-2016-44': '/figures/q-2016-44.png',
  'q-2016-45': '/figures/q-2016-45.png',
  'q-2016-47': '/figures/q-2016-47.png',
  // 2023 卷本地只有解析版（无原图），此图由用户提供截图后裁切
  'q-2023-41': '/figures/q-2023-41.png',
  'q-2023-45': '/figures/q-2023-45.png',
  'q-2023-47': '/figures/q-2023-47.png',
  // 2024 卷是带水印扫描版，图由用户截取
  'q-2024-44': '/figures/q-2024-44.png',
  'q-2024-47': '/figures/q-2024-47.png',
  // 2025 卷本地缺失，图由用户截取
  'q-2025-46': '/figures/q-2025-46.png',
  // 2009–2022 补图（逐页定位后裁切）
  'q-2009-44': '/figures/q-2009-44.png',
  'q-2009-46': '/figures/q-2009-46.png',
  'q-2009-47': '/figures/q-2009-47.png',
  'q-2010-45': '/figures/q-2010-45.png',
  'q-2010-46': '/figures/q-2010-46.png',
  'q-2011-44': '/figures/q-2011-44.png',
  'q-2011-47': '/figures/q-2011-47.png',
  'q-2012-42': '/figures/q-2012-42.png',
  'q-2012-44': '/figures/q-2012-44.png',
  // 2013-44 含两页内容（指令格式/机器码表 + 数据通路图），已拼成一张
  'q-2013-44': '/figures/q-2013-44.png',
  'q-2013-46': '/figures/q-2013-46.png',
  'q-2013-47': '/figures/q-2013-47.png',
  'q-2017-44': '/figures/q-2017-44.png',
  'q-2017-47': '/figures/q-2017-47.png',
  'q-2018-42': '/figures/q-2018-42.png',
  'q-2018-44': '/figures/q-2018-44.png',
  // 2018 第 45 题「请根据题 44 图…」，与 44 共用同一张图
  'q-2018-45': '/figures/q-2018-44.png',
  'q-2018-47': '/figures/q-2018-47.png',
  'q-2019-47': '/figures/q-2019-47.png',
  'q-2020-47': '/figures/q-2020-47.png',
  'q-2021-45': '/figures/q-2021-45.png',
  'q-2021-47': '/figures/q-2021-47.png',
  'q-2022-41': '/figures/q-2022-41.png',
  'q-2022-43': '/figures/q-2022-43.png',
  'q-2022-46': '/figures/q-2022-46.png',
  'q-2022-47': '/figures/q-2022-47.png',
  // ===== 选择题配图（2009–2016，按原卷裁切）=====
  'q-2009-03': '/figures/q-2009-03.png',
  'q-2010-04': '/figures/q-2010-04.png',
  'q-2010-08': '/figures/q-2010-08.png',
  'q-2010-34': '/figures/q-2010-34.png',
  'q-2011-27': '/figures/q-2011-27.png',
  'q-2011-32': '/figures/q-2011-32.png',
  'q-2011-37': '/figures/q-2011-37.png',
  'q-2012-09': '/figures/q-2012-09.png',
  'q-2012-27': '/figures/q-2012-27.png',
  'q-2012-40': '/figures/q-2012-40.png',
  'q-2013-27': '/figures/q-2013-27.png',
  'q-2013-34': '/figures/q-2013-34.png',
  'q-2016-01': '/figures/q-2016-01.png',
  'q-2016-03': '/figures/q-2016-03.png',
  'q-2016-06': '/figures/q-2016-06.png',
  'q-2016-08': '/figures/q-2016-08.png',
  'q-2014-34': '/figures/q-2014-34.png',
  'q-2015-34': '/figures/q-2015-34.png',
  'q-2017-35': '/figures/q-2017-35.png',
  'q-2018-06': '/figures/q-2018-06.png',
  'q-2018-37': '/figures/q-2018-37.png',
  'q-2019-05': '/figures/q-2019-05.png',
  'q-2019-38': '/figures/q-2019-38.png',
  'q-2021-06': '/figures/q-2021-06.png',
  'q-2021-07': '/figures/q-2021-07.png',
  'q-2021-08': '/figures/q-2021-08.png',
  'q-2017-05': '/figures/q-2017-05.png',
  'q-2020-33': '/figures/q-2020-33.png',
  'q-2020-35': '/figures/q-2020-35.png',
  'q-2020-37': '/figures/q-2020-37.png',
  'q-2020-40': '/figures/q-2020-40.png',
  'q-2021-28': '/figures/q-2021-28.png',
  'q-2021-34': '/figures/q-2021-34.png',
  'q-2021-37': '/figures/q-2021-37.png',
  'q-2021-40': '/figures/q-2021-40.png',
  'q-2022-07': '/figures/q-2022-07.png',
  'q-2022-08': '/figures/q-2022-08.png',
  'q-2022-15': '/figures/q-2022-15.png',
  'q-2022-26': '/figures/q-2022-26.png',
  'q-2022-36': '/figures/q-2022-36.png',
  'q-2023-05': '/figures/q-2023-05.png',
  'q-2023-33': '/figures/q-2023-33.png',
  'q-2023-38': '/figures/q-2023-38.png',
  'q-2024-07': '/figures/q-2024-07.png',
  'q-2024-33': '/figures/q-2024-33.png',
  'q-2024-37': '/figures/q-2024-37.png',
  // 2024/2025 本地源卷缺图或题号错位，以下 4 张由用户提供截图后裁切
  'q-2024-35': '/figures/q-2024-35.png',
  'q-2025-33': '/figures/q-2025-33.png',
  'q-2025-36': '/figures/q-2025-36.png',
  'q-2025-38': '/figures/q-2025-38.png',
  // 2026 卷由用户提供原卷截图（第 153–161 页）后裁切
  'q-2026-36': '/figures/q-2026-36.png',
  'q-2026-37': '/figures/q-2026-37.png',
  'q-2026-44': '/figures/q-2026-44.png',
  'q-2026-46': '/figures/q-2026-46.png',
  'q-2026-47': '/figures/q-2026-47.png',
  // ===== 2026-10 选择题原图、指令序列与文字表格截图补裁 =====
  'q-2009-04': '/figures/q-2009-04.png',
  'q-2010-03': '/figures/q-2010-03.png',
  'q-2010-29': '/figures/q-2010-29.png',
  'q-2012-07': '/figures/q-2012-07.png',
  'q-2013-07': '/figures/q-2013-07.png',
  'q-2013-08': '/figures/q-2013-08.png',
  'q-2013-09': '/figures/q-2013-09.png',
  'q-2013-12': '/figures/q-2013-12.png',
  'q-2013-16': '/figures/q-2013-16.png',
  'q-2013-31': '/figures/q-2013-31.png',
  'q-2014-04': '/figures/q-2014-04.png',
  'q-2014-07': '/figures/q-2014-07.png',
  'q-2015-06': '/figures/q-2015-06.png',
  'q-2015-38': '/figures/q-2015-38.png',
  'q-2016-17': '/figures/q-2016-17.png',
  'q-2016-19': '/figures/q-2016-19.png',
  'q-2016-29': '/figures/q-2016-29.png',
  'q-2017-08': '/figures/q-2017-08.png',
  'q-2017-23': '/figures/q-2017-23.png',
  'q-2017-25': '/figures/q-2017-25.png',
  'q-2018-07': '/figures/q-2018-07.png',
  'q-2018-24': '/figures/q-2018-24.png',
  'q-2019-18': '/figures/q-2019-18.png',
  'q-2019-31': '/figures/q-2019-31.png',
  'q-2020-05': '/figures/q-2020-05.png',
  'q-2020-07': '/figures/q-2020-07.png',
  'q-2020-27': '/figures/q-2020-27.png',
  'q-2022-25': '/figures/q-2022-25.png',
  'q-2023-19': '/figures/q-2023-19.png',
  'q-2023-29': '/figures/q-2023-29.png',
  'q-2024-04': '/figures/q-2024-04.png',
  'q-2026-28': '/figures/q-2026-28.png',
}

export function figureFor(qid: string): string | null {
  return FIGURES[qid] ?? null
}

/**
 * 解析配图登记表：qid → public/ 下的解析配图路径。
 * 仅用于解析文字中明确写了“如下图所示”、且本地解析 PDF 能裁出原图的题。
 */
export const EXPLANATION_FIGURES: Record<string, string> = {
  'q-2009-09': '/figures/q-2009-09-explanation.png',
  'q-2012-04': '/figures/q-2012-04-explanation.png',
  'q-2013-03': '/figures/q-2013-03-explanation.png',
  'q-2018-05': '/figures/q-2018-05-explanation.png',
  'q-2018-11': '/figures/q-2018-11-explanation.png',
  'q-2019-29': '/figures/q-2019-29-explanation.png',
  'q-2022-11': '/figures/q-2022-11-explanation.png',
  'q-2024-09': '/figures/q-2024-09-explanation.png',
}

export function explanationFigureFor(qid: string): string | null {
  return EXPLANATION_FIGURES[qid] ?? null
}
