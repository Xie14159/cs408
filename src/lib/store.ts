'use client'

import { create } from 'zustand'
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware'
import type { SubjectCode } from '@/data/types'
import { EXTERNAL_WRONG } from '@/data/external-wrong'
import { ALL_MAP } from '@/data'
import {
  ARCHIVE_STAGE,
  addDays,
  applyPostpone,
  applyReview,
  applySkip,
  createSched,
  dueDay,
  gradeForScore,
  importSched,
  toDay,
  type ReviewGrade,
  type WrongSched,
} from '@/lib/ebbinghaus'
import { mergeDailyInto, pickNewerDate } from '@/lib/backup-merge'


/* ---------------- 去抖的 persist 存储 ---------------- */
/**
 * zustand persist 每次 set 都会同步 JSON.stringify + localStorage.setItem，
 * 答题时每题一次，数据越大主线程抖动越明显。这里把写入合并到 300ms 一次，
 * 并在页面隐藏/卸载前同步 flush，保证不丢最后一次操作。
 */
function createDebouncedStorage(): StateStorage {
  let pending: { name: string; value: string } | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  const flush = () => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (!pending) return
    try {
      localStorage.setItem(pending.name, pending.value)
    } catch {
      /* 配额满或隐私模式：放弃这次写入，不影响内存状态 */
    }
    pending = null
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flush)
    window.addEventListener('beforeunload', flush)
  }
  return {
    getItem: (name) => {
      if (typeof window === 'undefined') return null
      if (pending && pending.name === name) return pending.value
      try {
        return localStorage.getItem(name)
      } catch {
        return null
      }
    },
    setItem: (name, value) => {
      if (typeof window === 'undefined') return
      pending = { name, value }
      if (timer) clearTimeout(timer)
      timer = setTimeout(flush, 300)
    },
    removeItem: (name) => {
      if (typeof window === 'undefined') return
      if (pending && pending.name === name) pending = null
      try {
        localStorage.removeItem(name)
      } catch {
        /* ignore */
      }
    },
  }
}

/* ---------------- 进度存储（localStorage 持久化） ---------------- */

export interface QRecord {
  attempts: number
  correct: number
  wrong: number
  /** 最近一次结果：单选对错 / 综合题自评 */
  lastResult: 'correct' | 'wrong' | 'mastered' | 'unmastered'
  lastAt: number
}

export interface ExamRecord {
  id: string
  ts: number
  label: string
  total: number
  correct: number
  /** 预估得分：单选按 2 分/题；整卷含综合题自评分 */
  score?: number
  /** 满分：80（纯单选卷）或 150（整卷） */
  scoreMax?: number
  durationSec: number
  perSubject: Partial<Record<SubjectCode, { c: number; t: number }>>
}

/** 收藏条目：条目不物理删除（fav=false 即取消），便于多端同步合并 */
export interface FavEntry {
  fav: boolean
  /** 收藏状态最近一次变更时间（同步时决定 fav 以谁为准） */
  ts: number
  note: string
  /** 备注最近一次编辑时间（同步时决定 note 以谁为准） */
  noteAt: number
}

/** 大题复盘的评分记录：只服务复盘页与统计，不参与每日批次判定 */
export interface AppScoreEntry {
  /** 本题得分；null 表示「没做，直接看答案」 */
  score: number | null
  /** 满分（题库 score） */
  max: number
  grade: ReviewGrade
  /** 提交时间（毫秒），30 秒撤销窗口以此为起点 */
  ts: number
  /** 撤销快照：只存 applyReview 会改的字段，避免整条曲线长期驻留 */
  prev?: Pick<WrongSched, 'stage' | 'nextReviewAt' | 'lastReviewedAt' | 'wrongCount' | 'gotStreak' | 'active'>
  /** 写入后的曲线指纹；撤销时比对，防止覆盖窗口内其他路径的更新 */
  token?: string
  /** 写入后的做题记录指纹（attempts|lastAt）；窗口内又被刷题/拼卷改过则拒绝撤销 */
  recordToken?: string
  /** 撤销时一并回滚做题记录与当日计数 */
  prevRecord?: QRecord
  dailyDelta?: number
  /** 评分前这道题是否已在 processedDaily；是则撤销时不能把批次进度一起抹掉 */
  prevProcessed?: boolean
}

interface ProgressState {
  records: Record<string, QRecord>
  /** 'YYYY-MM-DD' -> 当日答题次数 */
  daily: Record<string, number>
  exams: ExamRecord[]
  /** 题目收藏 + 备注（qid -> 条目） */
  favorites: Record<string, FavEntry>
  /** 艾宾浩斯调度：qid -> 记忆曲线记录（错题一进池就有记录，与错题本共用同一批题） */
  sched: Record<string, WrongSched>
  /** 'YYYY-MM-DD' -> 当天已推送的 qid 顺序（持久化：刷新后还是同一份，不会换一批） */
  assignedDaily: Record<string, string[]>
  /** 'YYYY-MM-DD' -> 当天已处理（做对 / 又错 / 没做）的 qid */
  processedDaily: Record<string, string[]>
  /** 'YYYY-MM-DD' -> 每日错题的判定档位（got / wrong / peek），用于答完后卡片状态与刷新后回显 */
  dailyDone: Record<string, Record<string, ReviewGrade>>
  /**
   * 'YYYY-MM-DD' -> 大题复盘的评分（qid -> 条目）。
   * 与 dailyDone 分表存：复盘评分不写 dailyDone，避免污染「当日批次」的进度与档位回显。
   */
  appScores: Record<string, Record<string, AppScoreEntry>>
  /**
   * 'YYYY-MM-DD' -> 一日题包的作答结果（qid -> correct/wrong）。
   * 只服务「今日题包」，按日期隔离，次日自然失效，不参与正常抽题。
   */
  packDone: Record<string, Record<string, 'correct' | 'wrong'>>
  /** 'YYYY-MM-DD' -> 题包作答时选中的选项字母（仅单选；刷新后仍能看到自己选了什么） */
  packPick: Record<string, Record<string, string>>
  /** 'YYYY-MM-DD' -> 题包作答前的快照（records/sched 原值与 daily 实际增量），供撤销回滚 */
  packPrev: Record<
    string,
    Record<string, { record?: QRecord; sched?: WrongSched; dailyBefore?: number; dailyDelta?: number }>
  >
  /** 外部错题本补登完成日期；非空表示已跑过，不再重复导入 */
  externalImportedAt: string
  submitAnswer: (qid: string, result: 'correct' | 'wrong') => void
  /** 一日题包作答：记录对错，做错照常进池（不动 assignedDaily / processedDaily） */
  recordPackAnswer: (date: string, qid: string, correct: boolean, letter?: string) => void
  /** 撤销题包的一次作答：records / sched / 当日计数回滚到作答前 */
  undoPackAnswer: (date: string, qid: string) => void
  /** 把某天题包里做过的题全部登记进记忆曲线（已在池中的跳过，做对的也登记）；返回新增条数 */
  enrollPackAnswers: (date: string) => number
  /** 把某题从错题池归档：不再安排复习（教材口径不一致、不想再练的题用这个） */
  retireQuestion: (qid: string) => void
  /** 已掌握：记录为 mastered 并直接归档，之后不再进入任何复习队列 */
  masterQuestion: (qid: string) => void
  markApplication: (qid: string, mastered: boolean) => void
  resolveWrongFromBook: (qid: string, correct: boolean) => void
  /** 拼卷/错题即练会话作答：回写 records + 记忆曲线（同日幂等），不写 processedDaily / dailyDone / daily，不污染每日批次统计 */
  applyPracticeResult: (qid: string, correct: boolean) => void
  addExam: (rec: Omit<ExamRecord, 'id' | 'ts'> & { id?: string }) => void
  updateExam: (id: string, patch: Partial<ExamRecord>) => void
  toggleFavorite: (qid: string) => void
  setNote: (qid: string, note: string) => void
  /** 每日错题回写：四档判定（一眼就会 / 想了一会儿 / 看解析才懂 / 又错），同一天幂等 */
  recordReview: (qid: string, grade: ReviewGrade) => void
  /** 每日错题答题即判分：正确→got、错误→wrong；未答先看答案走 peek。同一天同题只记一次 */
  recordDailyAnswer: (qid: string, correct: boolean, grade?: ReviewGrade) => void
  /**
   * 大题复盘子模式：按得分写曲线。
   * 只写 processedDaily + appScores，**不写 dailyDone**——批次档位与复盘评分是两套语义。
   */
  recordApplicationScore: (qid: string, score: number) => { ok: boolean; reason?: string; grade?: ReviewGrade }
  /** 大题复盘「没做，直接看答案」：按 peek 处理，锁定当日评分 */
  recordApplicationPeek: (qid: string) => { ok: boolean; reason?: string }
  /** 撤销 30 秒内的大题复盘评分：校验曲线指纹，被其他操作改过则拒绝 */
  undoApplicationScore: (qid: string) => { ok: boolean; reason?: string }
  /** 清理超过 60 秒的撤销快照（只留评分供统计），页面挂载时也调用一次 */
  pruneAppScoreSnapshots: () => void
  /**
   * 题库分值修正后，把历史评分的 max / score 夹到当前官方满分；
   * 只改 appScores 的展示口径，不碰 sched，避免打乱到期曲线。
   */
  reconcileAppScoreMax: () => void
  /**
   * 修复「评分了但曲线没推进」的历史条目（2026-12-13 评分分支 bug 的善后）。
   * apply=false 只预览，不写任何数据；apply=true 先备份 sched 再写回。
   */
  repairUnappliedApplicationScores: (apply: boolean) => {
    count: number
    details: Array<{ qid: string; date: string; grade: ReviewGrade; before: string; after: string }>
  }
  /** 每日错题「没做」：不动阶段，只把到期日拉回今天 */
  skipReview: (qid: string) => void
  /** 把选题结果记入「今日已安排」（再开 10 道=并集追加） */
  assignDaily: (qids: string[]) => void
  /** 精确替换今日安排；仅当当前非空题单仍与 expected 相同才写入，避免覆盖并发作答/清空 */
  replaceDaily: (expected: string[], qids: string[]) => boolean
  /** 顺延指定错题的到期日（默认 +1 天） */
  postponeDaily: (qids: string[], days?: number) => void
  /** 清空今日：只清当前模式；该模式今天到期的题顺延到明天，今日安排里不再显示 */
  clearToday: (mode: 'single' | 'application') => void
  /** 批量登记历史错题（单选 + 综合）；传入白名单时只导入其中的题（空集合表示不导入） */
  importExistingWrong: (onlyQids?: ReadonlySet<string>) => number
  /** 并入外部错题本（不会 38 + 不熟 13），只在首次进入时跑一次，返回并入条数 */
  importExternalWrong: () => number
  resetAll: () => void
  /** 导出全部进度为JSON字符串 */
  exportJSON: () => string
  /** 从JSON字符串导入进度，合并策略：保留较新的lastAt */
  importJSON: (json: string) => { ok: number; skipped: number }
}

function todayKey(): string {
  const d = new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

/** 同一题今天是否已推进过记忆曲线（lastReviewedAt 同日）。每日批次与拼卷两条路径共用，避免双推 stage。 */
function reviewedToday(rec: WrongSched | undefined, today: string): boolean {
  return !!rec?.lastReviewedAt && rec.lastReviewedAt.slice(0, 10) === today
}

/** 错题进池 / 又错一次：首次进池把到期日摊到 14 天窗口，之后一律「明天再练」 */
function bumpSched(
  all: Record<string, WrongSched>,
  qid: string,
  today: string,
): Record<string, WrongSched> {
  const prev = all[qid]
  if (!prev) return { ...all, [qid]: createSched(qid, today) }
  return {
    ...all,
    [qid]: {
      ...prev,
      wrongCount: prev.wrongCount + 1,
      active: true,
      // 已归档的题又做错：重新激活并从第 1 轮开始
      stage: prev.active ? prev.stage : 0,
      nextReviewAt: addDays(today, 1),
    },
  }
}

/** 标记今日已处理；只保留当天 key，防无限增长 */
function withProcessed(
  processed: Record<string, string[]>,
  qid: string,
  today: string,
): Record<string, string[]> {
  const cur = new Set(processed[today] ?? [])
  cur.add(qid)
  return { [today]: Array.from(cur).sort() }
}

/** 大题复盘撤销窗口：30 秒 */
export const APP_SCORE_UNDO_MS = 30_000
/** 撤销快照保留 60 秒，之后只留分数供统计 */
const APP_SCORE_SNAPSHOT_MS = 60_000

/** 曲线指纹：撤销时比对，防止覆盖窗口内其他路径对同一题的更新 */
function schedToken(rec: WrongSched): string {
  return [rec.lastReviewedAt, rec.nextReviewAt, rec.stage, rec.wrongCount, rec.gotStreak, rec.active ? 1 : 0].join('|')
}

/** 做题记录指纹：撤销窗口内若被刷题/拼卷改过，lastAt 或 attempts 会变 */
function recordToken(rec: QRecord | undefined): string {
  return rec ? `${rec.attempts}|${rec.lastAt}` : 'none'
}

/**
 * 清理撤销快照：超过 60 秒的条目只保留 score/grade/ts/max。
 * 不删评分本身（统计要用），日期只保留最近 180 天，避免 localStorage 无限增长。
 */
function pruneAppScoreSnapshots(
  all: Record<string, Record<string, AppScoreEntry>>,
  today: string,
): Record<string, Record<string, AppScoreEntry>> {
  const now = Date.now()
  const cutoffDay = addDays(today, -180)
  const out: Record<string, Record<string, AppScoreEntry>> = {}
  for (const [date, entries] of Object.entries(all)) {
    if (date < cutoffDay) continue
    const next: Record<string, AppScoreEntry> = {}
    for (const [qid, entry] of Object.entries(entries)) {
      if (!entry || typeof entry.ts !== 'number') continue
      if (entry.prev && now - entry.ts > APP_SCORE_SNAPSHOT_MS) {
        const { prev, token, prevRecord, dailyDelta, prevProcessed, recordToken, ...keep } = entry
        next[qid] = keep
      } else {
        next[qid] = entry
      }
    }
    if (Object.keys(next).length) out[date] = next
  }
  return out
}

/**
 * 题库分值修正后的历史评分对齐：只改 appScores 的 max / score / grade，
 * 不碰 sched。返回原对象表示无变化，便于调用处跳过写盘。
 */
function reconcileAppScores(
  all: Record<string, Record<string, AppScoreEntry>>,
): Record<string, Record<string, AppScoreEntry>> {
  if (!all || typeof all !== 'object') return all
  let changed = false
  const out: Record<string, Record<string, AppScoreEntry>> = {}
  for (const [date, entries] of Object.entries(all)) {
    if (!entries || typeof entries !== 'object') {
      out[date] = entries
      continue
    }
    const nextEntries = { ...entries }
    for (const [qid, entry] of Object.entries(entries)) {
      if (!entry || typeof entry !== 'object' || typeof entry.ts !== 'number') continue
      const q = ALL_MAP.get(qid)
      if (!q || q.type !== 'application' || typeof q.score !== 'number' || q.score <= 0) continue
      if (entry.max === q.score) continue
      // 旧满分可能比官方分值大（如 2025-46 按 9 分录入，官方为 8 分）：
      // 得分向下夹到满分；null（直接看答案）只更新满分，不改档位。
      const score = entry.score == null ? null : Math.min(q.score, Math.max(0, entry.score))
      const grade = score == null ? entry.grade : gradeForScore(score, q.score)
      nextEntries[qid] = { ...entry, max: q.score, score, grade }
      changed = true
    }
    out[date] = nextEntries
  }
  return changed ? out : all
}

export const useProgress = create<ProgressState>()(
  persist(
    (set, get) => ({
      records: {},
      daily: {},
      exams: [],
      favorites: {},
      sched: {},
      assignedDaily: {},
      processedDaily: {},
      dailyDone: {},
      appScores: {},
      packDone: {},
      packPick: {},
      packPrev: {},
      externalImportedAt: '',
      submitAnswer: (qid, result) =>
        set((s) => {
          const prev = s.records[qid]
          const rec: QRecord = {
            attempts: (prev?.attempts ?? 0) + 1,
            correct: (prev?.correct ?? 0) + (result === 'correct' ? 1 : 0),
            wrong: (prev?.wrong ?? 0) + (result === 'wrong' ? 1 : 0),
            lastResult: result,
            lastAt: Date.now(),
          }
          const key = todayKey()
          return {
            records: { ...s.records, [qid]: rec },
            // 答错即自动进艾宾浩斯池（与错题本同一批题，不需要用户手动登记）
            sched: result === 'wrong' ? bumpSched(s.sched, qid, key) : s.sched,
            daily: { ...s.daily, [key]: (s.daily[key] ?? 0) + 1 },
          }
        }),
      /**
       * 一日题包作答：用 applyPracticeResult 回写 records + 记忆曲线（做对也推进 stage，
       * 做错照常进池），再单独累计当天答题数；不影响 assignedDaily / processedDaily。
       * 必须保持同步：幂等判断依赖「本次调用返回时 packDone 已写入」。
       */
      recordPackAnswer: (date, qid, correct, letter) => {
        const s0 = get()
        // 幂等：同一天同题只记一次；若上次写入中断留下半状态，也不覆盖原始快照
        if (s0.packDone[date]?.[qid]) return
        if (s0.packPrev[date]?.[qid]) return
        // 快照旧对象即可：applyPracticeResult / bumpSched 都是不可变更新，不会原地改
        const snap = {
          record: s0.records[qid],
          sched: s0.sched[qid],
          dailyBefore: s0.daily[date] ?? 0,
        }
        get().applyPracticeResult(qid, correct)
        // applyPracticeResult 刻意不写 daily（避免污染拼卷会话），题包是今日主批次，单独 +1
        const dailyNext = (get().daily[date] ?? 0) + 1
        const dailyDelta = dailyNext - snap.dailyBefore
        set((s) => ({
          daily: { ...s.daily, [date]: dailyNext },
          packPrev: {
            ...s.packPrev,
            [date]: { ...(s.packPrev[date] ?? {}), [qid]: { ...snap, dailyDelta } },
          },
          packDone: {
            ...s.packDone,
            [date]: { ...(s.packDone[date] ?? {}), [qid]: correct ? 'correct' : 'wrong' },
          },
          packPick: letter
            ? { ...s.packPick, [date]: { ...(s.packPick[date] ?? {}), [qid]: letter } }
            : s.packPick,
        }))
      },
      /** 撤销题包作答：records / sched / 当日计数回到作答前，packDone / packPick 移除该题 */
      undoPackAnswer: (date, qid) => {
        const snap = get().packPrev[date]?.[qid]
        if (!snap) return
        set((s) => {
          const records = { ...s.records }
          if (snap.record) records[qid] = snap.record
          else delete records[qid]
          const sched = { ...s.sched }
          if (snap.sched) sched[qid] = snap.sched
          else delete sched[qid]
          const done = { ...(s.packDone[date] ?? {}) }
          delete done[qid]
          const picks = { ...(s.packPick[date] ?? {}) }
          delete picks[qid]
          const prevs = { ...(s.packPrev[date] ?? {}) }
          delete prevs[qid]
          const daily = { ...s.daily }
          if (snap.dailyDelta) daily[date] = Math.max(0, (daily[date] ?? 0) - snap.dailyDelta)
          return {
            records,
            sched,
            packDone: { ...s.packDone, [date]: done },
            packPick: { ...s.packPick, [date]: picks },
            packPrev: { ...s.packPrev, [date]: prevs },
            daily,
          }
        })
      },
      /** 把题包当天做过的题登记进记忆曲线：已在池中的跳过；做对的也登记，到期日摊到 14 天窗口 */
      enrollPackAnswers: (date) => {
        const s = get()
        const done = s.packDone[date] ?? {}
        const missing = Object.keys(done).filter((qid) => !s.sched[qid])
        if (missing.length === 0) return 0
        const sched = { ...s.sched }
        for (const qid of missing) {
          // 「其他」标签不给额外优先级；imported=true 让它们按到期日渐进出现，不占用新题池
          sched[qid] = importSched(qid, date, 1, '其他', 14)
        }
        set({ sched })
        return missing.length
      },
      /** 归档某题：移出复习池，不再安排到期；以后若又答错会自动重新进池 */
      retireQuestion: (qid) =>
        set((s) => {
          const rec = s.sched[qid]
          if (!rec) return {}
          return {
            sched: {
              ...s.sched,
              [qid]: {
                ...rec,
                active: false,
                stage: ARCHIVE_STAGE,
                nextReviewAt: '',
              },
            },
          }
        }),
      /** 已掌握：手动判定，不当作一次答题（attempts 不变），直接归档出复习池 */
      masterQuestion: (qid) =>
        set((s) => {
          const prev = s.records[qid]
          const today = todayKey()
          const rec: QRecord = {
            attempts: prev?.attempts ?? 0,
            correct: prev?.correct ?? 0,
            wrong: prev?.wrong ?? 0,
            lastResult: 'mastered',
            lastAt: Date.now(),
          }
          const existing = s.sched[qid]
          const retired: WrongSched = existing
            ? { ...existing, active: false, stage: ARCHIVE_STAGE, nextReviewAt: '' }
            : {
                qid,
                addedAt: today,
                lastReviewedAt: '',
                nextReviewAt: '',
                stage: ARCHIVE_STAGE,
                wrongCount: 0,
                errorTag: '其他',
                active: false,
              }
          return {
            records: { ...s.records, [qid]: rec },
            sched: { ...s.sched, [qid]: retired },
          }
        }),
      markApplication: (qid, mastered) =>
        set((s) => {
          const prev = s.records[qid]
          const rec: QRecord = {
            attempts: (prev?.attempts ?? 0) + 1,
            correct: (prev?.correct ?? 0) + (mastered ? 1 : 0),
            wrong: (prev?.wrong ?? 0) + (mastered ? 0 : 1),
            lastResult: mastered ? 'mastered' : 'unmastered',
            lastAt: Date.now(),
          }
          const key = todayKey()
          return {
            records: { ...s.records, [qid]: rec },
            sched: mastered ? s.sched : bumpSched(s.sched, qid, key),
            daily: { ...s.daily, [key]: (s.daily[key] ?? 0) + 1 },
          }
        }),
      /**
       * 错题本里做题后的统一回写：更新 records + 推进/回退艾宾浩斯记忆曲线 + 标记今日已处理。
       * 与拼好卷 finish_daily_review 对齐：无论对错都算处理了这道错题。
       * - correct=true：records.lastResult=correct（题目从错题本消失），sched stage+1
       * - correct=false：records.lastResult=wrong，sched stage 回退/顽固归零，明天再来
       * - 幂等：同一天同一题只推进一次 sched（records 仍计一次 attempt）
       */
      resolveWrongFromBook: (qid, correct) =>
        set((s) => {
          const prev = s.records[qid]
          // 做对时不改lastResult（保持wrong/unmastered），题目留在错题本里看解析
          // 只有做错了才更新lastResult='wrong'
          const rec: QRecord = {
            attempts: (prev?.attempts ?? 0) + 1,
            correct: (prev?.correct ?? 0) + (correct ? 1 : 0),
            wrong: (prev?.wrong ?? 0) + (correct ? 0 : 1),
            lastResult: correct ? (prev?.lastResult ?? 'wrong') : 'wrong',
            lastAt: Date.now(),
          }
          const today = todayKey()
          let sched = s.sched
          const existing = sched[qid]
          if (existing) {
            // 幂等：同一天不重复推进记忆曲线
            if (!existing.lastReviewedAt || existing.lastReviewedAt.slice(0, 10) !== today) {
              sched = { ...sched, [qid]: applyReview(existing, correct ? 'got' : 'wrong', today) }
            }
          } else if (!correct) {
            // sched 里没有且做错了，兜底进池
            sched = bumpSched(sched, qid, today)
          }
          // daily去重：同一天同一题只计一次
          const alreadyProcessed = (s.processedDaily[today] ?? []).includes(qid)
          return {
            records: { ...s.records, [qid]: rec },
            sched,
            processedDaily: withProcessed(s.processedDaily, qid, today),
            daily: { ...s.daily, [today]: (s.daily[today] ?? 0) + (alreadyProcessed ? 0 : 1) },
          }
        }),
      /**
       * 拼卷 / 错题即练会话作答：只回写 records 与记忆曲线，不碰每日批次。
       * - 同日幂等：今日每日批次已推进过的题，拼卷再练不二次推 stage（DS D4 硬约束）。
       * - 不写 processedDaily / dailyDone / daily：拼卷是独立练习会话，完成度与每日批次分开统计。
       * - sched 无记录且做错：兜底进池；做对不新建调度。
       */
      applyPracticeResult: (qid, correct) =>
        set((s) => {
          const prev = s.records[qid]
          const rec: QRecord = {
            attempts: (prev?.attempts ?? 0) + 1,
            correct: (prev?.correct ?? 0) + (correct ? 1 : 0),
            wrong: (prev?.wrong ?? 0) + (correct ? 0 : 1),
            // 与错题本同口径：做对不改 lastResult，题仍留在错题本里看解析
            lastResult: correct ? (prev?.lastResult ?? 'wrong') : 'wrong',
            lastAt: Date.now(),
          }
          const today = todayKey()
          let sched = s.sched
          const existing = sched[qid]
          // 同日幂等：今日每日批次已处理、或曲线已推进过，拼卷再练都不二次推 stage
          const already =
            (s.processedDaily[today] ?? []).includes(qid) || reviewedToday(existing, today)
          if (existing) {
            if (!already) {
              sched = { ...sched, [qid]: applyReview(existing, correct ? 'got' : 'wrong', today) }
            }
          } else if (!correct) {
            sched = bumpSched(sched, qid, today)
          }
          return { records: { ...s.records, [qid]: rec }, sched }
        }),
      addExam: (rec) =>
        set((s) => ({
          exams: [
            ...s.exams,
            { ...rec, id: rec.id ?? `exam-${Date.now()}`, ts: Date.now() },
          ].slice(-200),
        })),
      updateExam: (id, patch) =>
        set((s) => ({
          exams: s.exams.map((e) => (e.id === id ? { ...e, ...patch } : e)),
        })),
      toggleFavorite: (qid) =>
        set((s) => {
          const prev = s.favorites[qid]
          return {
            favorites: {
              ...s.favorites,
              [qid]: { fav: !(prev?.fav ?? false), ts: Date.now(), note: prev?.note ?? '', noteAt: prev?.noteAt ?? 0 },
            },
          }
        }),
      setNote: (qid, note) =>
        set((s) => {
          const prev = s.favorites[qid]
          return {
            favorites: {
              ...s.favorites,
              [qid]: { fav: prev?.fav ?? false, ts: prev?.ts ?? 0, note, noteAt: Date.now() },
            },
          }
        }),

      /* -------------------- 每日错题（艾宾浩斯） -------------------- */

      recordReview: (qid, grade) =>
        set((s) => {
          const rec = s.sched[qid]
          if (!rec) return s
          const today = todayKey()
          // 幂等：同一题同一天只回写一次（双击 / 刷新重试不重复推进）
          if (rec.lastReviewedAt && rec.lastReviewedAt.slice(0, 10) === today) return s
          return {
            sched: { ...s.sched, [qid]: applyReview(rec, grade, today) },
            processedDaily: withProcessed(s.processedDaily, qid, today),
          }
        }),
      /**
       * 每日错题：点选项即判分，不再让用户事后自评。
       * - 答对 → applyReview('got')，推进一级
       * - 答错 → applyReview('wrong')，回退/顽固归零，明天再来
       * - 未答先「看答案」→ applyReview('peek')，不推进、不算作答
       * 幂等：同一天同题只写一次（答完重练不会重复推进或重复累计正确率）。
       */
      recordDailyAnswer: (qid, correct, grade) =>
        set((s) => {
          const rec = s.sched[qid]
          if (!rec) return s
          const today = todayKey()
          // 双保险：processedDaily / dailyDone 已记，或今日已推进过曲线（拼卷先做的场景），都不再二次推 stage
          if (
            (s.processedDaily[today] ?? []).includes(qid) ||
            s.dailyDone[today]?.[qid] !== undefined ||
            reviewedToday(rec, today)
          )
            return s
          const g: ReviewGrade = grade ?? (correct ? 'got' : 'wrong')
          const dailyDone = {
            ...s.dailyDone,
            [today]: { ...(s.dailyDone[today] ?? {}), [qid]: g },
          }
          // 「看答案」不是一次作答：不动 records（否则正确率分母被灌水），只把题拉回明天
          if (g === 'peek') {
            return {
              sched: { ...s.sched, [qid]: applyReview(rec, 'peek', today) },
              processedDaily: withProcessed(s.processedDaily, qid, today),
              dailyDone,
            }
          }
          const prev = s.records[qid]
          const qrec: QRecord = {
            attempts: (prev?.attempts ?? 0) + 1,
            correct: (prev?.correct ?? 0) + (correct ? 1 : 0),
            wrong: (prev?.wrong ?? 0) + (correct ? 0 : 1),
            // 与错题本同口径：做对不改 lastResult，题仍留在错题本里看解析
            lastResult: correct ? (prev?.lastResult ?? 'wrong') : 'wrong',
            lastAt: Date.now(),
          }
          return {
            records: { ...s.records, [qid]: qrec },
            sched: { ...s.sched, [qid]: applyReview(rec, g, today) },
            processedDaily: withProcessed(s.processedDaily, qid, today),
            dailyDone,
            daily: { ...s.daily, [today]: (s.daily[today] ?? 0) + 1 },
          }
        }),

      recordApplicationScore: (qid, score) => {
        const s0 = get()
        const rec = s0.sched[qid]
        const q = ALL_MAP.get(qid)
        const today = todayKey()
        if (!rec || !q || q.type !== 'application') return { ok: false, reason: 'missing' }
        const max = typeof q.score === 'number' && q.score > 0 ? q.score : 0
        if (!max) return { ok: false, reason: 'missing-score' }
        const existing = s0.appScores[today]?.[qid]
        // 已评过分：一天只评一次；只有「看解析未填分」才允许补分，其余状态一律拒绝
        if (existing && (existing.score !== null || existing.grade !== 'peek'))
          return { ok: false, reason: 'exists' }
        // 只有「已看解析未填分」才允许补分：它今天已经推过一次曲线，不能再走 processed 守卫
        if (!existing && ((s0.processedDaily[today] ?? []).includes(qid) || reviewedToday(rec, today)))
          return { ok: false, reason: 'processed' }
        // 补分前确认中途没有别的入口动过这题，否则宁可拒绝也不覆盖别人的推进
        if (existing?.recordToken && recordToken(s0.records[qid]) !== existing.recordToken)
          return { ok: false, reason: 'changed-record' }
        const clamped = Math.min(max, Math.max(0, Math.round(score * 2) / 2))
        const grade = gradeForScore(clamped, max)
        // 直接填分（没有 existing 快照）也必须按分数推一次曲线——这是复盘评分的主路径；
        // 60 秒内补分则退回看解析之前重算；
        // 只有「已看解析、但快照已被 prune 或曲线已被别的入口改过」才保持原调度，只补分数，不重复推进
        const canRollback = !!existing?.prev && !!existing.token && schedToken(rec) === existing.token
        const canApply = !existing || canRollback
        const base: WrongSched = canRollback ? { ...rec, ...existing?.prev } : rec
        const prev = canApply
          ? {
              stage: base.stage,
              nextReviewAt: base.nextReviewAt,
              lastReviewedAt: base.lastReviewedAt,
              wrongCount: base.wrongCount,
              gotStreak: base.gotStreak,
              active: base.active,
            }
          : undefined
        const next = canApply ? applyReview(base, grade, today, max > 0 ? clamped / max : undefined) : rec
        const token = schedToken(next)
        // 先算写入后的 records / daily，entry 里存的都是「写入前快照 + 写入后指纹」
        const beforeRecord = existing ? existing.prevRecord ?? s0.records[qid] : s0.records[qid]
        let records = s0.records
        let daily = s0.daily
        let writtenRecord: QRecord | undefined
        if (grade !== 'peek') {
          const correct = grade === 'got' || grade === 'slow'
          writtenRecord = {
            attempts: (beforeRecord?.attempts ?? 0) + 1,
            correct: (beforeRecord?.correct ?? 0) + (correct ? 1 : 0),
            wrong: (beforeRecord?.wrong ?? 0) + (correct ? 0 : 1),
            lastResult: correct ? (beforeRecord?.lastResult ?? 'wrong') : 'wrong',
            lastAt: Date.now(),
          }
          records = { ...records, [qid]: writtenRecord }
          daily = { ...daily, [today]: (daily[today] ?? 0) + 1 }
        }
        const entry: AppScoreEntry = {
          score: clamped,
          max,
          grade,
          ts: Date.now(),
          prev,
          token,
          // peek 不改 records，指纹沿用原记录；got/slow/wrong 用刚写入的记录
          recordToken: recordToken(writtenRecord ?? beforeRecord),
          prevRecord: beforeRecord,
          dailyDelta: grade === 'peek' ? 0 : 1,
          prevProcessed: (s0.processedDaily[today] ?? []).includes(qid),
        }
        // 复盘评分不写 dailyDone：批次档位只认「当日批次」里的自评/判分。
        // peek 档不累计做题次数与错次（与 recordDailyAnswer 的 peek 完全同口径）。
        set({
          sched: { ...s0.sched, [qid]: next },
          processedDaily: withProcessed(s0.processedDaily, qid, today),
          appScores: pruneAppScoreSnapshots(
            {
              ...s0.appScores,
              [today]: { ...(s0.appScores[today] ?? {}), [qid]: entry },
            },
            today,
          ),
          records,
          daily,
        })
        return { ok: true, grade }
      },

      recordApplicationPeek: (qid) => {
        const s0 = get()
        const rec = s0.sched[qid]
        const q = ALL_MAP.get(qid)
        const today = todayKey()
        if (!rec || !q || q.type !== 'application') return { ok: false, reason: 'missing' }
        const max = typeof q.score === 'number' && q.score > 0 ? q.score : 0
        if (s0.appScores[today]?.[qid]) return { ok: false, reason: 'exists' }
        if ((s0.processedDaily[today] ?? []).includes(qid) || reviewedToday(rec, today))
          return { ok: false, reason: 'processed' }
        const prev = {
          stage: rec.stage,
          nextReviewAt: rec.nextReviewAt,
          lastReviewedAt: rec.lastReviewedAt,
          wrongCount: rec.wrongCount,
          gotStreak: rec.gotStreak,
          active: rec.active,
        }
        const next = applyReview(rec, 'peek', today)
        const entry: AppScoreEntry = {
          score: null,
          max,
          grade: 'peek',
          ts: Date.now(),
          prev,
          token: schedToken(next),
          prevRecord: s0.records[qid],
          recordToken: recordToken(s0.records[qid]),
          dailyDelta: 0,
          prevProcessed: (s0.processedDaily[today] ?? []).includes(qid),
        }
        set({
          sched: { ...s0.sched, [qid]: next },
          processedDaily: withProcessed(s0.processedDaily, qid, today),
          appScores: pruneAppScoreSnapshots(
            { ...s0.appScores, [today]: { ...(s0.appScores[today] ?? {}), [qid]: entry } },
            today,
          ),
        })
        return { ok: true }
      },

      undoApplicationScore: (qid) => {
        const s0 = get()
        const today = todayKey()
        const entry = s0.appScores[today]?.[qid]
        const rec = s0.sched[qid]
        if (!entry || !rec) return { ok: false, reason: 'none' }
        if (Date.now() - entry.ts > APP_SCORE_UNDO_MS) return { ok: false, reason: 'expired' }
        // 窗口内若题目被批次/拼卷/其他入口推过曲线，指纹会变：宁可拒绝也不覆盖
        if (entry.token && schedToken(rec) !== entry.token) return { ok: false, reason: 'changed' }
        // 做题记录同理：窗口内又被刷题/拼卷改过，撤销会抹掉那次作答
        if (entry.recordToken && recordToken(s0.records[qid]) !== entry.recordToken)
          return { ok: false, reason: 'changed-record' }
        // 补分时可能已经没有曲线快照（看解析超过 60 秒被 prune）：此时曲线本就没动，只撤分数
        const restored: WrongSched = entry.prev ? { ...rec, ...entry.prev } : rec
        const processedDaily = { ...s0.processedDaily }
        // 评分时若已有批次进度（理论上会被守卫拦下），撤销不能顺手把批次也抹掉
        if (!entry.prevProcessed) {
          const procToday = (processedDaily[today] ?? []).filter((x) => x !== qid)
          if (procToday.length) processedDaily[today] = procToday
          else delete processedDaily[today]
        }
        const records = { ...s0.records }
        if (entry.prevRecord) records[qid] = entry.prevRecord
        else delete records[qid]
        const dailyDelta = entry.dailyDelta ?? 0
        const daily = { ...s0.daily }
        if (dailyDelta) daily[today] = Math.max(0, (daily[today] ?? 0) - dailyDelta)
        const appScores = { ...s0.appScores }
        const todayScores = { ...(appScores[today] ?? {}) }
        delete todayScores[qid]
        if (Object.keys(todayScores).length) appScores[today] = todayScores
        else delete appScores[today]
        set({
          sched: { ...s0.sched, [qid]: restored },
          processedDaily,
          records,
          daily,
          appScores,
        })
        return { ok: true }
      },

      reconcileAppScoreMax: () => {
        const s0 = get()
        const appScores = reconcileAppScores(s0.appScores)
        if (appScores !== s0.appScores) set({ appScores })
      },

      pruneAppScoreSnapshots: () => {
        const s0 = get()
        set({ appScores: pruneAppScoreSnapshots(s0.appScores, todayKey()) })
      },

      repairUnappliedApplicationScores: (apply) => {
        const s0 = get()
        const details: Array<{ qid: string; date: string; grade: ReviewGrade; before: string; after: string }> = []
        const changes: Record<string, WrongSched> = {}
        for (const date of Object.keys(s0.appScores).sort()) {
          for (const [qid, entry] of Object.entries(s0.appScores[date] ?? {})) {
            if (entry.score == null) continue
            const q = ALL_MAP.get(qid)
            if (!q || q.type !== 'application') continue
            // 同一题跨天有多条未推进评分时，按日期升序依次补推
            const rec = changes[qid] ?? s0.sched[qid]
            if (!rec || !rec.active) continue
            // 评分当天已经推进过（lastReviewedAt=评分日）或之后又复习过 → 不碰
            const reviewed = rec.lastReviewedAt ? rec.lastReviewedAt.slice(0, 10) : ''
            if (reviewed && reviewed >= date) continue
            const next = applyReview(
              { ...rec },
              entry.grade,
              date,
              entry.max > 0 ? entry.score / entry.max : undefined,
            )
            changes[qid] = next
            details.push({
              qid,
              date,
              grade: entry.grade,
              before: rec.nextReviewAt || '空',
              after: next.nextReviewAt || '空',
            })
          }
        }
        if (apply && details.length) {
          try {
            localStorage.setItem(
              `408lab-progress-v1.sched-bak-${Date.now()}`,
              JSON.stringify(s0.sched),
            )
          } catch {
            /* 备份失败也继续，但至少要保住原状态可导出 */
          }
          set({ sched: { ...s0.sched, ...changes } })
        }
        return { count: details.length, details }
      },

      skipReview: (qid) =>
        set((s) => {
          const rec = s.sched[qid]
          if (!rec || !rec.active) return s
          const today = todayKey()
          if ((s.processedDaily[today] ?? []).includes(qid)) return s
          return {
            sched: { ...s.sched, [qid]: applySkip(rec, today) },
            processedDaily: withProcessed(s.processedDaily, qid, today),
          }
        }),
      assignDaily: (qids) =>
        set((s) => {
          const today = todayKey()
          // 写入端只拦题库缺失和非法题型；单选/综合都允许进入每日安排。
          const merged = new Set([
            ...(s.assignedDaily[today] ?? []),
            ...qids.filter((qid) => {
              const type = ALL_MAP.get(qid)?.type
              return type === 'single' || type === 'application'
            }),
          ])
          return { assignedDaily: { ...s.assignedDaily, [today]: Array.from(merged) } }
        }),
      replaceDaily: (expected, qids) => {
        let replaced = false
        set((s) => {
          const today = todayKey()
          const current = s.assignedDaily[today]
          // 空数组代表用户主动清空；快照不一致代表已有新写入。两种情况都绝不覆盖。
          if (
            !current?.length ||
            current.length !== expected.length ||
            current.some((qid, index) => qid !== expected[index])
          ) {
            return {}
          }
          replaced = true
          return {
            assignedDaily: {
              ...s.assignedDaily,
              [today]: Array.from(
                new Set(
                  qids.filter((qid) => {
                    const type = ALL_MAP.get(qid)?.type
                    return type === 'single' || type === 'application'
                  }),
                ),
              ),
            },
          }
        })
        return replaced
      },
      postponeDaily: (qids, days = 1) =>
        set((s) => {
          const today = todayKey()
          const next = { ...s.sched }
          for (const qid of qids) {
            const rec = next[qid]
            if (rec?.active) next[qid] = applyPostpone(rec, today, days)
          }
          return { sched: next }
        }),
      clearToday: (mode) =>
        set((s) => {
          const today = todayKey()
          const todayNum = toDay(today) ?? 0
          const list = s.assignedDaily[today] ?? []
          /** 只认当前题型；题库缺失的脏 qid 也归当前模式清掉，避免点了清空还有残留。 */
          const inMode = (qid: string) => {
            const type = ALL_MAP.get(qid)?.type
            return mode === 'single' ? type !== 'application' : type !== 'single'
          }
          const cleared = list.filter(inMode)
          const next = { ...s.sched }
          for (const qid of cleared) {
            const rec = next[qid]
            if (!rec?.active) continue
            // 只顺延“今天仍到期”的题；已经排到未来的题保留原复习曲线
            if (dueDay(rec, todayNum) > todayNum) continue
            next[qid] = applyPostpone(rec, today, 1)
          }
          return {
            sched: next,
            // 只把当前模式的题从今日安排里摘掉，另一个模式原样保留
            assignedDaily: { ...s.assignedDaily, [today]: list.filter((qid) => !inMode(qid)) },
            // 摘掉的题记为今天已处理，避免「再开一组」当天又把它们抽回来
            processedDaily: {
              ...s.processedDaily,
              [today]: Array.from(new Set([...(s.processedDaily[today] ?? []), ...cleared])),
            },
            // 当天判定标签只属于页面显示，跟清掉的题一起收起；复习记录本身不动
            dailyDone: {
              ...s.dailyDone,
              [today]: Object.fromEntries(
                Object.entries(s.dailyDone[today] ?? {}).filter(([qid]) => !inMode(qid)),
              ),
            },
          }
        }),

      importExistingWrong: (onlyQids) => {
        const today = todayKey()
        let added = 0
        set((s) => {
          const next = { ...s.sched }
          for (const [qid, rec] of Object.entries(s.records)) {
            if (onlyQids && !onlyQids.has(qid)) continue
            // 每日错题同时服务单选和综合应用题；只拦题库缺失/非法题型。
            const type = ALL_MAP.get(qid)?.type
            if (type !== 'single' && type !== 'application') continue
            if (next[qid]) continue
            if (!rec || rec.wrong <= 0) continue
            next[qid] = importSched(qid, today, rec.wrong)
            added++
          }
          return added > 0 ? { sched: next } : {}
        })
        return added
      },

      importExternalWrong: () => {
        const today = todayKey()
        // 题库还没加载完就导入，会把 51 条全当成「本库没有」并错误地打上已导入标记
        if (ALL_MAP.size === 0) return 0
        let added = 0
        set((s) => {
          if (s.externalImportedAt) return {}
          const records = { ...s.records }
          const sched = { ...s.sched }
          for (const { qid, tag } of EXTERNAL_WRONG) {
            // 拼错的题号、或本库未收录的那一套（2026 卷）直接跳过，不写脏记录
            if (!ALL_MAP.has(qid)) continue
            // 「不会」按错两次计、7 天窗口；「不熟」按错一次、14 天窗口
            const heavy = tag === '不会'
            if (!records[qid]) {
              records[qid] = {
                attempts: 1,
                correct: 0,
                wrong: heavy ? 2 : 1,
                lastResult: 'wrong',
                lastAt: Date.now(),
              }
            }
            if (!sched[qid]) {
              sched[qid] = importSched(
                qid,
                today,
                heavy ? 2 : 1,
                heavy ? '方法不会' : '概念模糊',
                heavy ? 7 : 14,
              )
              added++
            }
          }
          return { records, sched, externalImportedAt: today }
        })
        return added
      },

      resetAll: () =>
        set({
          records: {},
          daily: {},
          exams: [],
          favorites: {},
          sched: {},
          assignedDaily: {},
          processedDaily: {},
          dailyDone: {},
          appScores: {},
          externalImportedAt: '',
        }),
      exportJSON: () => {
        const s = get()
        return JSON.stringify({
          schema: '408lab-backup@1',
          exportedAt: new Date().toISOString(),
          records: s.records,
          sched: s.sched,
          favorites: s.favorites,
          exams: s.exams,
          processedDaily: s.processedDaily,
          assignedDaily: s.assignedDaily,
          appScores: s.appScores,
          externalImportedAt: s.externalImportedAt,
        })
      },
      importJSON: (json: string) => {
        try {
          const data = JSON.parse(json)
          if (data.schema !== '408lab-backup@1') throw new Error('格式不对')
          const cur = get()
          let ok = 0, skipped = 0
          const records = { ...cur.records }
          const sched = { ...cur.sched }
          const favorites = { ...cur.favorites }
          const assignedDaily = { ...cur.assignedDaily }
          const processedDaily = { ...cur.processedDaily }
          const appScores = { ...cur.appScores }
          if (data.records && typeof data.records === 'object' && !Array.isArray(data.records)) {
            for (const [qid, rec] of Object.entries(data.records)) {
              if (!rec || typeof rec !== 'object' || typeof (rec as any).lastAt !== 'number') continue
              const existing = records[qid]
              if (!existing || (rec as any).lastAt > (existing as any).lastAt) {
                records[qid] = rec as any
                ok++
              } else skipped++
            }
          }
          if (data.sched && typeof data.sched === 'object' && !Array.isArray(data.sched)) {
            for (const [qid, sch] of Object.entries(data.sched)) {
              if (!sched[qid]) sched[qid] = sch as any
            }
          }
          if (data.favorites && typeof data.favorites === 'object' && !Array.isArray(data.favorites)) {
            for (const [qid, fav] of Object.entries(data.favorites)) {
              if (!favorites[qid]) favorites[qid] = fav as any
            }
          }
          const exams = Array.isArray(data.exams) ? [...cur.exams, ...data.exams.filter((e: any) => e && e.id)] : cur.exams
          // 每日安排 / 已处理按日期取并集：恢复备份不能把当天已经做过的题重新变回“未处理”，
          // 也不能用旧备份覆盖掉当天新安排的题。
          mergeDailyInto(assignedDaily, data.assignedDaily)
          mergeDailyInto(processedDaily, data.processedDaily)
          // 复盘评分：同日同题取较新的一次，不覆盖本地更晚的记录
          if (data.appScores && typeof data.appScores === 'object' && !Array.isArray(data.appScores)) {
            for (const [date, entries] of Object.entries(data.appScores as Record<string, unknown>)) {
              if (!entries || typeof entries !== 'object' || Array.isArray(entries)) continue
              const merged = { ...(appScores[date] ?? {}) }
              for (const [qid, entry] of Object.entries(entries as Record<string, unknown>)) {
                const e = entry as AppScoreEntry
                if (!e || typeof e.ts !== 'number') continue
                const old = merged[qid]
                if (!old || e.ts > old.ts) {
                  // 跨设备恢复的撤销快照 token 对不上本地曲线，导入时只留分数与档位
                  const { prev, token, prevRecord, dailyDelta, prevProcessed, recordToken, ...safe } = e
                  merged[qid] = safe
                }
              }
              appScores[date] = merged
            }
          }
          const externalImportedAt = pickNewerDate(cur.externalImportedAt, data.externalImportedAt)
          set({ records, sched, favorites, exams, assignedDaily, processedDaily, appScores, externalImportedAt })
          return { ok, skipped }
        } catch (e) {
          return { ok: 0, skipped: -1 }
        }
      },
    }),
    {
      // 写 localStorage 去抖：连点「做对/又错」时只落盘一次，
      // 但 pagehide 前强制 flush，避免丢最后一次进度。
      storage: createJSONStorage(() => createDebouncedStorage()),
      name: '408lab-progress-v1',
      // 进度是本地唯一副本，加版本号 + 兜底迁移，避免将来字段改名时静默丢数据。
      // 升级规则：结构不兼容时才 bump version，并在 migrate 里显式转换。
      version: 2,
      // v1 -> v2：标记 appScores 满分口径已变更（题库 7 道综合题分值修正）。
      // 注意：题库是 lazy 加载的，hydration 时 ALL_MAP 还是空 Map，不能在这里做对齐；
      // 实际夹值在 AppShell 的 loadBank() 完成后调用 reconcileAppScoreMax()。
      migrate: (persisted) => persisted as ProgressState,
      // 只持久化用户数据，不存 action 与临时态（否则每次改函数签名都会污染旧存档）
      partialize: (s) => ({
        records: s.records,
        exams: s.exams,
        favorites: s.favorites,
        sched: s.sched,
        assignedDaily: s.assignedDaily,
        processedDaily: s.processedDaily,
        dailyDone: s.dailyDone,
        appScores: s.appScores,
        packDone: s.packDone,
        packPick: s.packPick,
        packPrev: s.packPrev,
        externalImportedAt: s.externalImportedAt,
      }),
    },
  ),
)

/* ---------------- UI 视图路由（单页多视图 + hash 同步） ---------------- */

export type ViewId =
  | 'home'
  | 'questions'
  | 'practice'
  | 'exam'
  | 'wrong'
  | 'daily'
  | 'favorites'
  | 'notes'
  | 'stats'
  | 'about'

interface PracticeConfig {
  qids: string[]
  title: string
  /** 成套配额说明（科目/题型达成与不足标注），仅会话级展示，不持久化进 plan */
  note?: string
}

interface UIState {
  view: ViewId
  /** 错题本的「按年份」子页：非 null 时错题本显示该年真题的独立页面 */
  wrongYear: number | null
  /** 从首页/错题本点开的题目详情 */
  focusQid: string | null
  /** 预置的刷题会话（错题重练等） */
  practicePreset: PracticeConfig | null
  /** 题库视图的科目预置筛选 */
  questionsSubject: SubjectCode | 'all' | null
  /** 题库视图的搜索预置（经验笔记考点跳转） */
  questionsKeyword: string | null
  setView: (v: ViewId) => void
  openWrongYear: (year: number | null) => void
  openQuestion: (qid: string) => void
  setFocus: (qid: string | null) => void
  startPractice: (cfg: PracticeConfig) => void
  consumePracticePreset: () => PracticeConfig | null
  openQuestionsWith: (subject: SubjectCode | 'all') => void
  openQuestionsSearch: (keyword: string) => void
  consumeQuestionsSubject: () => SubjectCode | 'all' | null
  consumeQuestionsKeyword: () => string | null
}

export const useUI = create<UIState>((set, get) => ({
  view: 'home',
  wrongYear: null,
  focusQid: null,
  practicePreset: null,
  questionsSubject: null,
  questionsKeyword: null,
  setView: (v) => set({ view: v, focusQid: null }),
  openWrongYear: (year) =>
    set(year === null ? { wrongYear: null } : { view: 'wrong', wrongYear: year, focusQid: null }),
  openQuestion: (qid) => set({ view: 'questions', focusQid: qid }),
  setFocus: (qid) => set({ focusQid: qid }),
  startPractice: (cfg) => set({ view: 'practice', practicePreset: cfg, focusQid: null }),
  consumePracticePreset: () => {
    const p = get().practicePreset
    if (p) set({ practicePreset: null })
    return p
  },
  openQuestionsWith: (subject) => set({ view: 'questions', questionsSubject: subject, focusQid: null }),
  openQuestionsSearch: (keyword) =>
    set({ view: 'questions', questionsSubject: 'all', questionsKeyword: keyword, focusQid: null }),
  consumeQuestionsSubject: () => {
    const v = get().questionsSubject
    if (v) set({ questionsSubject: null })
    return v
  },
  consumeQuestionsKeyword: () => {
    const v = get().questionsKeyword
    if (v) set({ questionsKeyword: null })
    return v
  },
}))

/* ---------------- 派生统计（供各视图复用） ---------------- */

export function accuracyOf(rec: QRecord | undefined): number | null {
  if (!rec || rec.correct + rec.wrong === 0) return null
  return rec.correct / (rec.correct + rec.wrong)
}

export function isWrongEntry(rec: QRecord | undefined): boolean {
  if (!rec) return false
  return (
    (rec.lastResult === 'wrong' || rec.lastResult === 'unmastered') &&
    rec.wrong > 0
  )
}

/** 是否已收藏（多视图复用） */
export function isFavorited(fav: FavEntry | undefined): boolean {
  return fav?.fav === true
}

/** 收藏的题号列表（按收藏时间倒序） */
export function favoritedQids(favorites: Record<string, FavEntry>): string[] {
  return Object.entries(favorites)
    .filter(([, f]) => f.fav)
    .sort((a, b) => b[1].ts - a[1].ts)
    .map(([qid]) => qid)
}
