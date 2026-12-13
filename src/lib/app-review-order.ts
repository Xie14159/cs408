import type { Question } from '@/data/types'
import { isCodeQuestion } from './question-meta'

/**
 * 大题复盘排序：与《408 大题错题本 · 题目册》完全一致。
 *
 * 规则来自 D:\考研备考\408\.work_错题本\build_data.py：
 *   代码题置末 → 科目 ds→co→os→cn → 科目内 GROUP_ORDER → 同组按年份、题号升序。
 * 这里不生成静态清单：复盘范围是「当前大题错题池」，池子增减时顺序跟着规则走。
 *
 * 一致性：build_data.py 里还有 3 条人工纠错（题库 topic 标错），必须同步，
 * 否则 q-2013-42 / q-2012-45 / q-2025-47 会排到科目末尾。
 */

export const APP_REVIEW_PAGE_SIZE = 5

/** 科目顺序：与题目册的章节顺序一致 */
const SUBJECT_ORDER = ['ds', 'co', 'os', 'cn'] as const

/** 科目内部的分组顺序（对应题目册的「第 N 章」小节） */
const GROUP_ORDER: Record<string, string[]> = {
  ds: ['线性表', '栈与队列', '树与二叉树', '图', '查找与排序', '数据结构综合'],
  co: ['数据的表示和运算', '指令系统', '存储系统', '数据通路', '总线', '输入输出系统', '组成原理综合'],
  os: ['进程与线程', 'CPU 调度', '同步与互斥', '死锁', '内存管理', '文件管理', '输入输出系统', '操作系统综合'],
  cn: ['数据链路层', '网络层', '传输层', '网络综合'],
}

/** 题库 topic → 题目册分组；与 build_data.py 的 TOPIC_MAP 逐条对齐 */
const TOPIC_GROUP: Record<string, string> = {
  线性表: '线性表',
  栈与队列: '栈与队列',
  树与二叉树: '树与二叉树',
  二叉搜索树: '树与二叉树',
  图: '图',
  图与遍历: '图',
  排序: '查找与排序',
  时间复杂度: '查找与排序',
  数据结构综合: '数据结构综合',
  数据的表示和运算: '数据的表示和运算',
  指令系统: '指令系统',
  指令格式: '指令系统',
  存储系统: '存储系统',
  数据通路: '数据通路',
  总线: '总线',
  输入输出系统: '输入输出系统',
  组成原理综合: '组成原理综合',
  进程与线程: '进程与线程',
  'CPU 调度': 'CPU 调度',
  同步与互斥: '同步与互斥',
  死锁: '死锁',
  内存管理: '内存管理',
  文件管理: '文件管理',
  文件系统: '文件管理',
  操作系统综合: '操作系统综合',
  数据链路层: '数据链路层',
  网络层: '网络层',
  TCP: '传输层',
  网络综合: '网络综合',
}

/** 题库 topic 标错的个别题，按题干纠正（与 build_data.py 的 PATCH_TOPIC 一致） */
const PATCH_TOPIC: Record<string, string> = {
  'q-2013-42': '查找与排序', // 折半/顺序查找平均查找长度
  'q-2012-45': '内存管理', // 请求分页 + 页面置换
  'q-2025-47': '网络综合', // 子网划分与 DHCP
}

const SUBJECT_FALLBACK: Record<string, string> = {
  ds: '数据结构综合',
  co: '组成原理综合',
  os: '操作系统综合',
  cn: '网络综合',
}

function groupOf(q: Question): string {
  const patched = PATCH_TOPIC[q.id] ?? q.topic
  return TOPIC_GROUP[patched] ?? SUBJECT_FALLBACK[q.subject] ?? '综合'
}

function subjectIndex(q: Question): number {
  const i = SUBJECT_ORDER.indexOf(q.subject as (typeof SUBJECT_ORDER)[number])
  return i < 0 ? 99 : i
}

function groupIndex(q: Question): number {
  const list = GROUP_ORDER[q.subject] ?? []
  const i = list.indexOf(groupOf(q))
  return i < 0 ? 99 : i
}

/**
 * 按题目册顺序排列传入的 qid。
 * 传入的 qid 必须已经筛过（例如只保留当前大题错题池），这里不做业务筛选。
 */
export function orderAppReview(
  qids: readonly string[],
  get: (qid: string) => Question | undefined,
): string[] {
  return [...qids].sort((a, b) => {
    const qa = get(a)
    const qb = get(b)
    if (!qa || !qb) return qa ? -1 : qb ? 1 : a < b ? -1 : a > b ? 1 : 0
    // 1) 代码题置末
    const ca = isCodeQuestion(qa) ? 1 : 0
    const cb = isCodeQuestion(qb) ? 1 : 0
    if (ca !== cb) return ca - cb
    // 2) 科目：ds → co → os → cn
    const sa = subjectIndex(qa)
    const sb = subjectIndex(qb)
    if (sa !== sb) return sa - sb
    // 3) 科目内分组（题目册的章节小节）
    const ga = groupIndex(qa)
    const gb = groupIndex(qb)
    if (ga !== gb) return ga - gb
    // 4) 同年份按题号升序
    if (qa.year !== qb.year) return qa.year - qb.year
    if (qa.number !== qb.number) return qa.number - qb.number
    return a < b ? -1 : a > b ? 1 : 0
  })
}

/** 当前大题错题池（未显式停用 active !== false、错次>0 的综合应用题），先筛后排 */
export function collectAppReviewPool(
  sched: Record<string, { active?: boolean; wrongCount?: number }>,
  get: (qid: string) => Question | undefined,
): string[] {
  const qids: string[] = []
  for (const [qid, rec] of Object.entries(sched)) {
    if (!rec || rec.active === false || (rec.wrongCount ?? 0) <= 0) continue
    const q = get(qid)
    if (!q || q.type !== 'application') continue
    qids.push(qid)
  }
  return orderAppReview(qids, get)
}

/**
 * 按年份倒序排列：2026 → 2009；同一年内题号升序 41→47。
 * year 缺失或 <=0 的脏数据统一排到最后，避免混进 2026→2009 的序列。
 * 代码专项上线后，调用方会先把代码题剔除，再走这个排序。
 */
export function orderAppReviewByYear(
  qids: readonly string[],
  get: (qid: string) => Question | undefined,
): string[] {
  return [...qids].sort((a, b) => {
    const qa = get(a)
    const qb = get(b)
    if (!qa || !qb) return qa ? -1 : qb ? 1 : a < b ? -1 : a > b ? 1 : 0
    const ya = Number.isFinite(qa.year) && qa.year > 0 ? qa.year : -1
    const yb = Number.isFinite(qb.year) && qb.year > 0 ? qb.year : -1
    if (ya !== yb) return yb - ya
    if (qa.number !== qb.number) return qa.number - qb.number
    return a < b ? -1 : a > b ? 1 : 0
  })
}

/**
 * 《408 数据结构 · 12 段暴力解》清单顺序。
 * 同一段里有两道题的，按清单列出的先后保留（2012→2009、2022→2026、2021→2023）。
 * 清单题号：1.1 2019-41；1.2 2012-42/2009-42；1.3 2015-41；2.1 2010-42；
 * 2.2 2011-42；2.3 2018-41；2.4 2013-41；2.5 2016-43；3.1 2014-41；
 * 3.2 2022-41/2026-41；4.1 2021-41/2023-41；4.2 2024-41。
 */
const CODE_REVIEW_ORDER = [
  'q-2019-41',
  'q-2012-42',
  'q-2009-42',
  'q-2015-41',
  'q-2010-42',
  'q-2011-42',
  'q-2018-41',
  'q-2013-41',
  'q-2016-43',
  'q-2014-41',
  'q-2022-41',
  'q-2026-41',
  'q-2021-41',
  'q-2023-41',
  'q-2024-41',
]

/**
 * 代码专项排序：先走 12 段清单（只输出当前池里存在的），
 * 清单外的代码题按年份 2026→2009、同年题号 41→47 兜底，统一放在清单之后。
 * 传入 qid 必须已经筛成「当前大题错题池里的代码题」。
 */
export function orderAppReviewByCode(
  qids: readonly string[],
  get: (qid: string) => Question | undefined,
): string[] {
  const inPool = new Set(qids)
  // 双重校验：即使调用方误传非代码 qid，也不会把非代码题塞进代码清单
  const listed = CODE_REVIEW_ORDER.filter((qid) => {
    const q = get(qid)
    return inPool.has(qid) && !!q && isCodeQuestion(q)
  })
  const listedSet = new Set(listed)
  // 未进 listed 的一律走兜底，保证输出仍是传入 qids 的全集（不丢题）
  const rest = qids.filter((qid) => !listedSet.has(qid))
  rest.sort((a, b) => {
    const qa = get(a)
    const qb = get(b)
    if (!qa || !qb) return qa ? -1 : qb ? 1 : a < b ? -1 : a > b ? 1 : 0
    const ya = Number.isFinite(qa.year) && qa.year > 0 ? qa.year : -1
    const yb = Number.isFinite(qb.year) && qb.year > 0 ? qb.year : -1
    if (ya !== yb) return yb - ya
    if (qa.number !== qb.number) return qa.number - qb.number
    return a < b ? -1 : a > b ? 1 : 0
  })
  return [...listed, ...rest]
}
