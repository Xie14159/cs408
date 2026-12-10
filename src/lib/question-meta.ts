import type { Question } from '@/data/types'

/**
 * 408 真题里真正要求“写代码”的数据结构综合应用题。
 *
 * 不能用 `code` / `codeBlocks` 字段判断：很多只给代码段的单选题、组成原理题、
 * 操作系统 PV 题也有代码块；这里只认题干明确要求用 C/C++/Java 描述/实现算法的题。
 * 显式列出真题 qid，题干正则只作为模拟卷/精选题库的兜底，避免把“给定代码求结果”
 * 一类题误判成代码题。
 */
const REAL_CODE_QUESTION_IDS = new Set([
  'q-2009-42',
  'q-2010-42',
  'q-2011-42',
  'q-2012-42',
  'q-2013-41',
  'q-2014-41',
  'q-2015-41',
  'q-2016-43',
  'q-2017-41',
  'q-2018-41',
  'q-2019-41',
  'q-2020-41',
  'q-2021-41',
  'q-2022-41',
  'q-2023-41',
  'q-2024-41',
  'q-2025-41',
  'q-2026-41',
])

/** 代码题在每日错题里的优先级乘子：只降低排序，不删除。 */
export const CODE_WEIGHT = 0.3

/** 代码题在每天的大题批次里最多出现几道（跨批次累计）。 */
export const CODE_DAILY_CAP = 1

const CODE_LANG_RE = /C\s*\/\s*C\+\+|C\s*或\s*C\+\+|C、C\+\+|C\s*语言|Java\s*语言|程序设计语言/i
const CODE_IMPL_RE = /(?:描述|实现|编写|写出|编程)/
const NOT_CODE_RE = /不需要程序实现|不需要写代码|不用写代码/

/** 题干带代码、但只要求分析/改一行、不要求完整写算法的题。 */
const NON_CODE_QUESTION_IDS = new Set(['q-2019-42', 'q-2021-42'])

/**
 * 是否为“代码题”。
 *
 * 只认数据结构综合应用题；2021-42（给定排序算法，问结果/比较次数/稳定性并改一行）
 * 归为“带代码的算法分析题”，不算代码题。2019-42（队列设计）也不要求写代码。
 */
export function isCodeQuestion(q: Question | undefined | null): boolean {
  if (!q || q.subject !== 'ds' || q.type !== 'application') return false
  // 先排除“带代码但不要求写”的题，再查显式真题集合，避免集合优先吞掉排除规则。
  if (NON_CODE_QUESTION_IDS.has(q.id)) return false
  if (NOT_CODE_RE.test(q.question)) return false
  if (REAL_CODE_QUESTION_IDS.has(q.id)) return true
  return CODE_LANG_RE.test(q.question) && CODE_IMPL_RE.test(q.question)
}
