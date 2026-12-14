'use client'

import * as React from 'react'
import {
  ArrowRight,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Eraser,
  Moon,
  Plus,
  RefreshCw,
  SkipForward,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { Input } from '@/components/ui/input'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { useToast } from '@/hooks/use-toast'
import { QuestionBody } from '@/components/question-body'
import { DifficultyBadge, SourceBadge, SubjectBadge, TopicBadge, TypeBadge, YearBadge } from '@/components/badges'
import { getQuestion } from '@/data'
import { getPackFor } from '@/data/today-pack'
import { PackView } from '@/components/views/pack-view'
import { useProgress, useUI, APP_SCORE_UNDO_MS } from '@/lib/store'
import {
  ARCHIVE_GOT_STREAK,
  ARCHIVE_STAGE,
  EBBINGHAUS_INTERVALS,
  REST_DUE_WINDOW,
  REST_MAX_FILL,
  STUBBORN_DAILY_LIMIT,
  STUBBORN_THRESHOLD,
  addDays,
  dateKey,
  dueDateOf,
  dueDay,
  gradeForScore,
  gradeLabel,
  nextGap,
  overdueDaysOf,
  priorityOrder,
  selectDailyWrong,
  stageLabel,
  toDay,
  type ReviewGrade,
  type WrongSched,
} from '@/lib/ebbinghaus'
import { cn } from '@/lib/utils'
import { CODE_DAILY_CAP, CODE_WEIGHT, isCodeQuestion } from '@/lib/question-meta'
import {
  APP_REVIEW_PAGE_SIZE,
  collectAppReviewPool,
  orderAppReviewByCode,
  orderAppReviewByYear,
} from '@/lib/app-review-order'

/** 每日两池：单选 15 道约 10 分钟；综合应用题单题 15–25 分钟，单独配额 2 道，不挤占单选。 */
const DAILY_SINGLE_TARGET = 15
const DAILY_APP_TARGET = 2

type DailyMode = 'single' | 'application'
const DAILY_MODE_KEY = '408lab.daily-mode'

/** 大题模式内的两个子页：当日批次 / 复盘 */
type AppTab = 'batch' | 'review'
/** 复盘页的三种顺序：错题本顺序 / 年份 2026→2009 / 代码专项 */
type AppOrder = 'book' | 'year' | 'code'
const APP_TAB_KEY = '408lab.daily-app-tab'
const APP_ORDER_KEY = '408lab.app-review-order'
const APP_PAGE_KEY = '408lab.app-review-page'
const APP_YEAR_PAGE_KEY = '408lab.app-review-year-page'
const APP_CODE_PAGE_KEY = '408lab.app-review-code-page'

/**
 * 每日错题不设年份上限：所有年份的错题都可以进入每日池。
 * 只对“刚录入、还没复习过”的新错题给一个保底名额，避免它们被逾期几十天的老题
 * 一直挤在后面；这不是年份限制，任何年份的新错题都适用。
 */
const FRESH_SINGLE_QUOTA = 3
const FRESH_APP_QUOTA = 1

export function DailyView() {
  const sched = useProgress((s) => s.sched)
  const assignedMap = useProgress((s) => s.assignedDaily)
  const processedMap = useProgress((s) => s.processedDaily)
  const dailyDone = useProgress((s) => s.dailyDone)
  const appScores = useProgress((s) => s.appScores)
  const recordApplicationScore = useProgress((s) => s.recordApplicationScore)
  const undoApplicationScore = useProgress((s) => s.undoApplicationScore)
  const pruneAppScoreSnapshots = useProgress((s) => s.pruneAppScoreSnapshots)
  const assignDaily = useProgress((s) => s.assignDaily)
  const replaceDaily = useProgress((s) => s.replaceDaily)
  const clearToday = useProgress((s) => s.clearToday)
  const records = useProgress((s) => s.records)
  const importExistingWrong = useProgress((s) => s.importExistingWrong)
  const setView = useUI((s) => s.setView)
  const startPractice = useUI((s) => s.startPractice)
  const { toast } = useToast()

  const today = dateKey()
  /** 两个模式只影响“看哪一池”，不改变 assignedDaily 的日期结构；刷新后保留上次模式。 */
  const [mode, setMode] = React.useState<DailyMode>('single')
  const [modeReady, setModeReady] = React.useState(false)
  React.useEffect(() => {
    try {
      const saved = window.localStorage.getItem(DAILY_MODE_KEY)
      if (saved === 'single' || saved === 'application') setMode(saved)
    } catch {
      /* 隐私模式读不到 localStorage，保持默认单选 */
    } finally {
      setModeReady(true)
    }
  }, [])
  const switchMode = React.useCallback((next: DailyMode) => {
    setMode(next)
    try {
      window.localStorage.setItem(DAILY_MODE_KEY, next)
    } catch {
      /* 写不进去也不影响本次会话 */
    }
  }, [])

  /** 大题子页：当日批次 / 复盘。复盘页不读 assignedDaily，只按错题本的顺序遍历当前大题池。 */
  const [appTab, setAppTab] = React.useState<AppTab>('batch')
  React.useEffect(() => {
    try {
      const saved = window.localStorage.getItem(APP_TAB_KEY)
      if (saved === 'batch' || saved === 'review') setAppTab(saved)
    } catch {
      /* 隐私模式读不到就保持当日批次 */
    }
  }, [])
  const switchAppTab = React.useCallback((next: AppTab) => {
    setAppTab(next)
    try {
      window.localStorage.setItem(APP_TAB_KEY, next)
    } catch {
      /* 同上 */
    }
  }, [])

  /** 复盘顺序：默认按年份 26→09；用户切到「错题本」或「代码专项」后记住，刷新不丢。 */
  const [appOrder, setAppOrder] = React.useState<AppOrder>('year')
  const [orderReady, setOrderReady] = React.useState(false)
  const switchAppOrder = React.useCallback((next: AppOrder) => {
    setAppOrder(next)
    try {
      window.localStorage.setItem(APP_ORDER_KEY, next)
    } catch {
      /* 忽略 */
    }
  }, [])

  /** 复盘页码：三种顺序各自记住自己的页码，初始化就读本地存储，越界在下面按池子大小 clamp。 */
  const [reviewPage, setReviewPage] = React.useState(1)
  const [yearPage, setYearPage] = React.useState(1)
  const [codePage, setCodePage] = React.useState(1)
  const [reviewPageReady, setReviewPageReady] = React.useState(false)
  React.useEffect(() => {
    try {
      const savedOrder = window.localStorage.getItem(APP_ORDER_KEY)
      if (savedOrder === 'book' || savedOrder === 'year' || savedOrder === 'code') setAppOrder(savedOrder)
      const n = Number(window.localStorage.getItem(APP_PAGE_KEY))
      if (Number.isInteger(n) && n > 0) setReviewPage(n)
      const y = Number(window.localStorage.getItem(APP_YEAR_PAGE_KEY))
      if (Number.isInteger(y) && y > 0) setYearPage(y)
      const c = Number(window.localStorage.getItem(APP_CODE_PAGE_KEY))
      if (Number.isInteger(c) && c > 0) setCodePage(c)
    } catch {
      /* 隐私模式保持默认年份顺序 */
    } finally {
      setOrderReady(true)
      setReviewPageReady(true)
    }
  }, [])
  React.useEffect(() => {
    if (!reviewPageReady) return
    try {
      window.localStorage.setItem(APP_PAGE_KEY, String(reviewPage))
    } catch {
      /* 忽略 */
    }
  }, [reviewPage, reviewPageReady])
  React.useEffect(() => {
    if (!reviewPageReady) return
    try {
      window.localStorage.setItem(APP_YEAR_PAGE_KEY, String(yearPage))
    } catch {
      /* 忽略 */
    }
  }, [yearPage, reviewPageReady])
  React.useEffect(() => {
    if (!reviewPageReady) return
    try {
      window.localStorage.setItem(APP_CODE_PAGE_KEY, String(codePage))
    } catch {
      /* 忽略 */
    }
  }, [codePage, reviewPageReady])

  /** 复盘快照的 60 秒清理：刷新/挂载时扫一次，避免 prev 长期占空间 */
  React.useEffect(() => {
    pruneAppScoreSnapshots()
  }, [pruneAppScoreSnapshots])
  /** 每日错题的题型口径：单选和综合应用题都收；缺题、非法题型一律排除。 */
  const isDailyEligible = React.useCallback((qid: string) => {
    const q = getQuestion(qid)
    return !!q && (q.type === 'single' || q.type === 'application')
  }, [])
  const isSingle = React.useCallback((qid: string) => getQuestion(qid)?.type === 'single', [])
  const isApplication = React.useCallback((qid: string) => getQuestion(qid)?.type === 'application', [])
  /**
   * 新错题保底：stage=0 且从未复习过、今天已到期的题，按录入日期从新到旧取前 N 道。
   * 不按年份筛选；2026 只是恰好最新，换成任何年份的新错题同样会被优先安排。
   */
  const freshBoost = React.useCallback(
    (
      type: 'single' | 'application',
      limit: number,
      schedMap: Record<string, WrongSched>,
      exclude: Set<string>,
    ): string[] => {
      const picked: { qid: string; addedAt: string; number: number }[] = []
      const t = toDay(today) ?? 0
      for (const [qid, rec] of Object.entries(schedMap)) {
        if (exclude.has(qid)) continue
        if (!rec.active || rec.wrongCount <= 0 || rec.stage !== 0 || rec.lastReviewedAt) continue
        // 只提前拿“今天已经到期”的新错题；还没到复习日的不动，避免把间隔压成 0 天。
        if (dueDay(rec, t) > t) continue
        const q = getQuestion(qid)
        if (!q || q.type !== type) continue
        if (!isDailyEligible(qid)) continue
        picked.push({ qid, addedAt: rec.addedAt || '', number: q.number })
      }
      return picked
        .sort(
          (a, b) =>
            b.addedAt.localeCompare(a.addedAt) ||
            a.number - b.number ||
            (a.qid < b.qid ? -1 : a.qid > b.qid ? 1 : 0),
        )
        .slice(0, limit)
        .map((x) => x.qid)
    },
    [isDailyEligible, today],
  )
  /** 当前模式的题型、配额与文字，页面所有“本批”统计都只看这一池。 */
  const isMode = React.useCallback(
    (qid: string) => (mode === 'single' ? isSingle(qid) : isApplication(qid)),
    [mode, isSingle, isApplication],
  )
  const modeTarget = mode === 'single' ? DAILY_SINGLE_TARGET : DAILY_APP_TARGET
  const modeLabel = mode === 'single' ? '单选' : '大题'
  const modeQuestionLabel = mode === 'single' ? '单选题' : '大题'
  /** 当前是否处于「大题 · 复盘」子页：批次按钮/进度卡/其他错题都要让位 */
  const reviewingApps = mode === 'application' && appTab === 'review'

  /** 本页所有抽题、展示与统计共用的排除集：缺题、非法题型及受限年份都在此拦截。 */
  const dailyExcluded = React.useMemo(() => {
    const blocked = new Set<string>()
    for (const qid of Object.keys(sched)) {
      if (!isDailyEligible(qid)) blocked.add(qid)
    }
    return blocked
  }, [sched, isDailyEligible])

  /**
   * 大题复盘的题池：当前所有 active、错次>0 的综合应用题。
   * 三池互斥：错题本/年份只放非代码题，代码专项只放代码题；三池并集 = 全部大题错题池。
   */
  const allAppReviewPool = React.useMemo(() => collectAppReviewPool(sched, getQuestion), [sched])
  const codeReviewPool = React.useMemo(
    () =>
      orderAppReviewByCode(
        allAppReviewPool.filter((qid) => isCodeQuestion(getQuestion(qid))),
        getQuestion,
      ),
    [allAppReviewPool],
  )
  const bookReviewPool = React.useMemo(
    () => allAppReviewPool.filter((qid) => !isCodeQuestion(getQuestion(qid))),
    [allAppReviewPool],
  )
  const yearReviewPool = React.useMemo(
    () => orderAppReviewByYear(bookReviewPool, getQuestion),
    [bookReviewPool],
  )
  const activeOrder: AppOrder = orderReady ? appOrder : 'year'
  const todayScores = appScores[today] ?? {}
  /**
   * 三套顺序都按同一天到期口径分区：主列表只放今天到期/逾期，未到期进默认折叠区。
   * 今天刚评过的到期题仍留在主列表，保留 30 秒撤销入口；只有题目原本未到期时才进折叠区。
   */
  const reviewPoolPartitions = React.useMemo(() => {
    const t = toDay(today) ?? 0
    const split = (qids: readonly string[]) => {
      const due: string[] = []
      const future: string[] = []
      for (const qid of qids) {
        const rec = sched[qid]
        if (!rec) continue
        const prevNext = todayScores[qid]?.prev?.nextReviewAt
        const baseRec = prevNext !== undefined ? { ...rec, nextReviewAt: prevNext } : rec
        if (dueDay(baseRec, t) <= t) due.push(qid)
        else future.push(qid)
      }
      return { due, future }
    }
    return {
      book: split(bookReviewPool),
      year: split(yearReviewPool),
      code: split(codeReviewPool),
    }
  }, [bookReviewPool, yearReviewPool, codeReviewPool, sched, today, todayScores])
  const activePartition =
    activeOrder === 'code'
      ? reviewPoolPartitions.code
      : activeOrder === 'year'
        ? reviewPoolPartitions.year
        : reviewPoolPartitions.book
  const reviewPool = activePartition.due
  const futurePool = activePartition.future
  const bookPageCount = Math.max(1, Math.ceil(reviewPoolPartitions.book.due.length / APP_REVIEW_PAGE_SIZE))
  const yearPageCount = Math.max(1, Math.ceil(reviewPoolPartitions.year.due.length / APP_REVIEW_PAGE_SIZE))
  const codePageCount = Math.max(1, Math.ceil(reviewPoolPartitions.code.due.length / APP_REVIEW_PAGE_SIZE))
  const reviewPageCount =
    activeOrder === 'code' ? codePageCount : activeOrder === 'year' ? yearPageCount : bookPageCount
  // 先 clamp 再渲染：三套页码都存在 localStorage，池子缩小后不能停在空白页
  const activePage = activeOrder === 'code' ? codePage : activeOrder === 'year' ? yearPage : reviewPage
  const safeReviewPage = Math.min(Math.max(1, activePage), reviewPageCount)
  const reviewPageQids = reviewPool.slice(
    (safeReviewPage - 1) * APP_REVIEW_PAGE_SIZE,
    safeReviewPage * APP_REVIEW_PAGE_SIZE,
  )
  const setActivePage = (updater: (p: number) => number) => {
    if (activeOrder === 'code') setCodePage(updater)
    else if (activeOrder === 'year') setYearPage(updater)
    else setReviewPage(updater)
  }
  /** 未到期折叠区默认收起；展开后独立分页，不并入主列表。 */
  const [showFuture, setShowFuture] = React.useState(false)
  const [futurePage, setFuturePage] = React.useState(1)
  const futurePageCount = Math.max(1, Math.ceil(futurePool.length / APP_REVIEW_PAGE_SIZE))
  const safeFuturePage = Math.min(Math.max(1, futurePage), futurePageCount)
  const futurePageQids = futurePool.slice(
    (safeFuturePage - 1) * APP_REVIEW_PAGE_SIZE,
    safeFuturePage * APP_REVIEW_PAGE_SIZE,
  )
  const reviewDoneToday = Object.keys(todayScores).length
  const reviewDoneInPool = reviewPool.filter((qid) => todayScores[qid]).length
  const reviewPageDone = reviewPageQids.filter((qid) => todayScores[qid]).length
  React.useEffect(() => {
    if (!reviewPageReady) return
    const bp = Math.min(Math.max(1, reviewPage), bookPageCount)
    const yp = Math.min(Math.max(1, yearPage), yearPageCount)
    const cp = Math.min(Math.max(1, codePage), codePageCount)
    const fp = Math.min(Math.max(1, futurePage), futurePageCount)
    if (reviewPage !== bp) setReviewPage(bp)
    if (yearPage !== yp) setYearPage(yp)
    if (codePage !== cp) setCodePage(cp)
    if (futurePage !== fp) setFuturePage(fp)
  }, [
    reviewPage,
    yearPage,
    codePage,
    futurePage,
    bookPageCount,
    yearPageCount,
    codePageCount,
    futurePageCount,
    reviewPageReady,
  ])
  // 切换顺序时回到默认收起态，避免把上一套顺序的展开状态带过去。
  React.useEffect(() => {
    setShowFuture(false)
    setFuturePage(1)
  }, [activeOrder])

  /** 两个选池互斥：单选池排除所有大题，大题池排除所有单选，杜绝跨题型挤占配额。 */
  const singleExcluded = React.useMemo(() => {
    const blocked = new Set(dailyExcluded)
    for (const qid of Object.keys(sched)) {
      if (isApplication(qid)) blocked.add(qid)
    }
    return blocked
  }, [sched, dailyExcluded, isApplication])
  const appExcluded = React.useMemo(() => {
    const blocked = new Set(dailyExcluded)
    for (const qid of Object.keys(sched)) {
      if (isSingle(qid)) blocked.add(qid)
    }
    return blocked
  }, [sched, dailyExcluded, isSingle])
  /** 当前模式选池：只排除另一题型，保证“再开一组”不会跨模式拿题。 */
  const modeExclude = React.useMemo(
    () => (mode === 'single' ? singleExcluded : appExcluded),
    [mode, singleExcluded, appExcluded],
  )
  /** 今天已经作答/看答案的题：首次安排若遇到残缺 localStorage，也不能被重新塞回。 */
  const answeredToday = React.useMemo(
    () =>
      new Set<string>([
        ...(processedMap[today] ?? []),
        ...Object.keys(dailyDone[today] ?? {}),
      ]),
    [processedMap, dailyDone, today],
  )

  // 历史错题补登也按同一口径登记单选和大题；计数与点击时的白名单使用同一 predicate。
  const importableQids = React.useMemo(() => {
    const qids: string[] = []
    for (const [qid, rec] of Object.entries(records)) {
      if (sched[qid] || !rec || rec.wrong <= 0 || !isDailyEligible(qid)) continue
      qids.push(qid)
    }
    return qids
  }, [records, sched, isDailyEligible])
  const importable = importableQids.length

  const [importMsg, setImportMsg] = React.useState('')
  /** 临时退出今日题包：本次会话内看常规错题，刷新后仍会回到题包（当天有效） */
  const [packOff, setPackOff] = React.useState(false)
  const doImport = () => {
    // 点击时重读最新状态，避免沿用渲染期间已经过期的 records/sched 快照。
    const state = useProgress.getState()
    const allowed = new Set<string>()
    for (const [qid, rec] of Object.entries(state.records)) {
      if (state.sched[qid] || !rec || rec.wrong <= 0 || !isDailyEligible(qid)) continue
      allowed.add(qid)
    }
    const n = importExistingWrong(allowed)
    setImportMsg(n > 0 ? `已导入 ${n} 道错题，按 14 天摊平排进曲线` : '没有可导入的错题')
  }

  /** 当天题包同样只显示合格单选；过滤后为空则回退常规每日错题（assigned 持久化，不会反复抽题）。 */
  const pack = React.useMemo(() => {
    const raw = packOff ? null : getPackFor(today)
    if (!raw) return null
    const blocks = raw.blocks
      .map((block) => ({ ...block, qids: block.qids.filter((qid) => isDailyEligible(qid)) }))
      .filter((block) => block.qids.length > 0)
    const before = raw.blocks.reduce((sum, block) => sum + block.qids.length, 0)
    const after = blocks.reduce((sum, block) => sum + block.qids.length, 0)
    if (before === after) return raw
    if (blocks.length === 0) return null
    return {
      ...raw,
      note: '已按每日错题规则排除受限题目。' + raw.note,
      blocks,
    }
  }, [packOff, today, isDailyEligible])
  const assigned = assignedMap[today]
  const processed = React.useMemo(
    () => new Set(processedMap[today] ?? []),
    [processedMap, today],
  )
  /** 当前模式在今日安排里的题；另一个模式仍留在同一个数组里，切过去就能看到。 */
  const assignedMode = React.useMemo(
    () => (assigned ?? []).filter(isMode),
    [assigned, isMode],
  )

  const topicOf = React.useCallback((qid: string) => getQuestion(qid)?.topic ?? '', [])
  /**
   * 代码题只在大题模式降权：优先乘 0.3，且当天最多 1 道。
   * 显式真题 qid + 题干正则兜底，不能用 code 字段判断（很多计算题也带代码段）。
   */
  const codeMeta = React.useMemo(() => {
    const isCode = (qid: string) => isCodeQuestion(getQuestion(qid))
    return {
      isCode,
      weightOf: (qid: string) => (isCode(qid) ? CODE_WEIGHT : 1),
    }
  }, [])

  // 首次进入：单选 15 + 大题 2 两个池分别抽，拼成一批；单选在前、大题在后。
  // 之后两个模式只做视图过滤：切模式不会自动加新题，当前模式没题只给“再开一组”按钮；
  // 切模式最多清理当前模式已失效的旧题，不会替另一个模式抽题。
  // 已有旧题单只做“当前题型 1:1 补位”：掉了几道单选补几道单选，不会跨模式拿题。
  // 只改 assignedDaily，不删除或顺延任何 records/sched，也不清 processedDaily/dailyDone。
  React.useEffect(() => {
    if (pack || !modeReady) return
    if (assigned === undefined) {
      const initialSingleExclude = new Set([...singleExcluded, ...answeredToday])
      const initialAppExclude = new Set([...appExcluded, ...answeredToday])
      const boostSingles = freshBoost('single', FRESH_SINGLE_QUOTA, sched, initialSingleExclude)
      const pickedSingles = selectDailyWrong({
        sched,
        today,
        target: DAILY_SINGLE_TARGET,
        topicOf,
        exclude: initialSingleExclude,
        boost: boostSingles,
      })
      const boostApps = freshBoost('application', FRESH_APP_QUOTA, sched, initialAppExclude)
      const pickedApps = selectDailyWrong({
        sched,
        today,
        target: DAILY_APP_TARGET,
        topicOf,
        exclude: initialAppExclude,
        boost: boostApps,
        weightOf: codeMeta.weightOf,
        weightedCap: {
          isCapped: codeMeta.isCode,
          limit: CODE_DAILY_CAP,
          used: 0,
        },
      })
      const picked = [...pickedSingles, ...pickedApps]
      if (picked.length > 0) assignDaily(picked)
      return
    }
    // 空数组是用户点过「清空今日」的明确标记，不能重新补题。
    if (assigned.length === 0) return

    // 读取最新快照，排除刚刚已作答/看答案的题；CAS 失败则不写，等新状态自然触发重估。
    const state = useProgress.getState()
    const current = state.assignedDaily[today]
    if (!current?.length) return
    const currentMode = current.filter(isMode)
    // 当前模式还没有题：留给页面上的「再开一组」显式动作，不在 effect 里自动写。
    if (currentMode.length === 0) return
    const kept = currentMode.filter((qid) => isDailyEligible(qid))
    if (kept.length === currentMode.length) return
    const removed = currentMode.length - kept.length
    const latestProcessed = new Set([
      ...(state.processedDaily[today] ?? []),
      ...Object.keys(state.dailyDone[today] ?? {}),
    ])
    // 同题型补位：当前模式掉了几道补几道，绝不跨模式凑数。
    const replacementExclude = new Set([...current, ...modeExclude, ...latestProcessed])
    const replacementBoost = freshBoost(
      mode,
      Math.min(removed, mode === 'single' ? FRESH_SINGLE_QUOTA : FRESH_APP_QUOTA),
      state.sched,
      replacementExclude,
    )
    const replacement = selectDailyWrong({
      sched: state.sched,
      today,
      target: removed,
      exclude: replacementExclude,
      topicOf,
      boost: replacementBoost,
      // 补位只统计“补位后仍在场”的当前模式题：被 removed 的代码题要释放当天配额。
      ...(mode === 'application'
        ? {
            weightOf: codeMeta.weightOf,
            weightedCap: {
              isCapped: codeMeta.isCode,
              limit: CODE_DAILY_CAP,
              used: kept.filter(codeMeta.isCode).length,
            },
          }
        : {}),
    })
    const next = [...current.filter((qid) => !isMode(qid)), ...kept, ...replacement].sort(
      (a, b) => Number(isApplication(a)) - Number(isApplication(b)),
    )
    replaceDaily(current, next)
  }, [
    pack,
    modeReady,
    assigned,
    sched,
    today,
    topicOf,
    codeMeta,
    singleExcluded,
    appExcluded,
    modeExclude,
    answeredToday,
    isDailyEligible,
    freshBoost,
    isMode,
    isApplication,
    assignDaily,
    replaceDaily,
  ])

  // 已归档/已掌握但还留在今日 assigned 里的题不再展示：否则点「标记已掌握」后刷新，
  // 这张卡会因为 processedDaily 没记而重新出现，还被算进未完成。
  // 例外：今天已经处理过的题保留（可能是刚答对触发了归档，得让用户看到判定和解析）。
  // 展示顺序固定：单选全部在前，综合应用题在后（同类型内保持原顺序）。
  const list = React.useMemo(
    () =>
      assignedMode
        .filter(
          (qid) =>
            sched[qid] &&
            !dailyExcluded.has(qid) &&
            (sched[qid].active !== false || processed.has(qid)),
        )
        .sort((a, b) => Number(isApplication(a)) - Number(isApplication(b))),
    [assignedMode, sched, processed, dailyExcluded, isApplication],
  )
  const pending = list.filter((qid) => !processed.has(qid))

  /**
   * 本批之外的待练错题：不占今日安排，按逾期优先排（逾期越久越靠前）。
   * 默认收起，展开后只渲染轻量行，点「练这道」进成套会话；作答回写曲线，不污染今日批次完成度。
   */
  const [showOther, setShowOther] = React.useState(false)
  const [otherLimit, setOtherLimit] = React.useState(20)
  const otherPool = React.useMemo(() => {
    const t = toDay(today) ?? 0
    const inBatch = new Set(list)
    const others: string[] = []
    for (const [qid, rec] of Object.entries(sched)) {
      if (!rec.active || rec.wrongCount <= 0) continue
      if (!isMode(qid)) continue
      if (inBatch.has(qid)) continue
      if (dailyExcluded.has(qid)) continue
      // 折叠区只放到期/逾期题；还在间隔期内的题不提前拉出（DS D2）
      if (dueDay(rec, t) > t) continue
      if (!getQuestion(qid)) continue
      others.push(qid)
    }
    return priorityOrder(sched, others, t).sort(
      (a, b) => Number(isApplication(a)) - Number(isApplication(b)),
    )
  }, [sched, list, today, dailyExcluded, isMode, isApplication])
  const otherVisible = showOther ? otherPool.slice(0, otherLimit) : []

  /** 今天已处理（含「看答案」）；进度条把看答案单独标出来，避免显得全做完了 */
  const doneCount = React.useMemo(
    () => list.filter((qid) => processed.has(qid)).length,
    [list, processed],
  )
  const singleList = React.useMemo(() => list.filter((qid) => !isApplication(qid)), [list, isApplication])
  const appList = React.useMemo(() => list.filter((qid) => isApplication(qid)), [list, isApplication])
  const singleDone = singleList.filter((qid) => processed.has(qid)).length
  const appDone = appList.filter((qid) => processed.has(qid)).length
  const peekCount = React.useMemo(() => {
    let n = 0
    for (const qid of list) {
      if (processed.has(qid) && dailyDone[today]?.[qid] === 'peek') n += 1
    }
    return n
  }, [list, processed, dailyDone, today])
  const total = list.length
  const pct = total > 0 ? Math.min(100, Math.round((doneCount / total) * 100)) : 0
  const firstAppIndex = React.useMemo(() => list.findIndex((qid) => isApplication(qid)), [list, isApplication])

  /** 滚到某道题：卡片用 scroll-mt 给顶部留出吸顶空间 */
  const scrollToQid = React.useCallback((qid: string) => {
    requestAnimationFrame(() => {
      document.getElementById(`daily-q-${qid}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }, [])

  /** 从第 idx 张往后找第一道还没处理的题；后面没有就回到前面找，全部做完返回 null */
  const goNextFrom = React.useCallback(
    (idx: number) => {
      const st = useProgress.getState()
      const proc = new Set(st.processedDaily[dateKey()] ?? [])
      const ok = (q: string) => !proc.has(q) && !!st.sched[q]
      const next = list.slice(idx + 1).find(ok) ?? list.find((q, i) => i !== idx && ok(q))
      if (next) scrollToQid(next)
      return next ?? null
    },
    [list, scrollToQid],
  )

  // 本批是怎么凑出来的：到期 / 顽固 / 新题 / 补位。15+2 是上限不是硬配额。
  const breakdown = React.useMemo(() => {
    const t = toDay(today) ?? 0
    let due = 0
    let stubborn = 0
    let fresh = 0
    let fill = 0
    let single = 0
    let application = 0
    for (const qid of list) {
      const rec = sched[qid]
      if (!rec) continue
      if (isApplication(qid)) application += 1
      else single += 1
      if (dueDay(rec, t) <= t) due += 1
      else if (rec.wrongCount >= STUBBORN_THRESHOLD) stubborn += 1
      else if (rec.stage === 0 && !rec.lastReviewedAt && !rec.imported) fresh += 1
      else fill += 1
    }
    return { due, stubborn, fresh, fill, single, application }
  }, [list, sched, today, isApplication])

  const stats = React.useMemo(() => {
    const t = toDay(today) ?? 0
    const tn = toDay(addDays(today, 1)) ?? 0
    let pool = 0
    let poolSingle = 0
    let poolApp = 0
    let dueToday = 0
    let dueSingle = 0
    let dueApp = 0
    let overdue = 0
    let dueTomorrow = 0
    let archived = 0
    let stubborn = 0
    for (const [qid, rec] of Object.entries(sched)) {
      if (dailyExcluded.has(qid)) continue
      if (!rec.active || rec.wrongCount <= 0) {
        if (!rec.active && rec.stage >= ARCHIVE_STAGE) archived += 1
        continue
      }
      const app = isApplication(qid)
      pool += 1
      if (app) poolApp += 1
      else poolSingle += 1
      if (rec.wrongCount >= STUBBORN_THRESHOLD) stubborn += 1
      const d = dueDateOf(rec, today)
      const dn = toDay(d) ?? 0
      if (dn <= t) {
        dueToday += 1
        if (app) dueApp += 1
        else dueSingle += 1
        // 严格早于今天才算逾期；当天到期的留在「今日到期」里，避免重复计数
        if (dn < t) overdue += 1
      } else if (dn <= tn) dueTomorrow += 1
    }
    return {
      pool,
      poolSingle,
      poolApp,
      dueToday,
      dueSingle,
      dueApp,
      overdue,
      dueTomorrow,
      archived,
      stubborn,
    }
  }, [sched, today, dailyExcluded, isApplication])

  // “开始”只表示当前模式在今日安排里一道都没有；如果安排里还有已掌握/失效题、
  // 只是当前没有可展示卡片，按钮应走“再开一组”，不能把两种空态混为一谈。
  const modeEmpty = assigned !== undefined && assignedMode.length === 0
  const [startingMore, setStartingMore] = React.useState(false)
  const startingMoreRef = React.useRef(false)
  /** 防双击：开始/追加成功后 600ms 内忽略第二次点击，避免一次双击多开一组。 */
  const lastStartAtRef = React.useRef(0)
  const startMore = () => {
    if (!modeReady || startingMoreRef.current) return
    const now = Date.now()
    if (now - lastStartAtRef.current < 600) return
    lastStartAtRef.current = now
    startingMoreRef.current = true
    setStartingMore(true)
    try {
      // 只追加当前模式的配额：单选模式 15 道，大题模式 2 道，不跨模式凑数。
      const state = useProgress.getState()
      const current = state.assignedDaily[today] ?? []
      // 排除集按点击瞬间的 sched 重算，避免多标签页/刚作答后沿用旧闭包。
      const latestExclude = new Set<string>([
        ...current,
        ...(state.processedDaily[today] ?? []),
        ...Object.keys(state.dailyDone[today] ?? {}),
      ])
      for (const qid of Object.keys(state.sched)) {
        if (!isDailyEligible(qid)) latestExclude.add(qid)
        if (mode === 'single' ? isApplication(qid) : isSingle(qid)) latestExclude.add(qid)
      }
      const boost = freshBoost(
        mode,
        mode === 'single' ? FRESH_SINGLE_QUOTA : FRESH_APP_QUOTA,
        state.sched,
        latestExclude,
      )
      const picked = selectDailyWrong({
        sched: state.sched,
        today,
        target: modeTarget,
        exclude: latestExclude,
        topicOf,
        boost,
        // 追加批次沿用当天已安排的代码题配额，避免“再开一组”绕过每日 1 道上限。
        ...(mode === 'application'
          ? {
              weightOf: codeMeta.weightOf,
              weightedCap: {
                isCapped: codeMeta.isCode,
                limit: CODE_DAILY_CAP,
                used: current.filter(codeMeta.isCode).length,
              },
            }
          : {}),
      })
      if (picked.length === 0) {
        toast({
          title: modeEmpty ? `没有可开的${modeQuestionLabel}` : `没有可追加的${modeQuestionLabel}`,
          description: `${modeLabel}池里暂时没有到期题`,
        })
        return
      }
      assignDaily(picked)
      toast({
        title: modeEmpty ? `已开始 ${picked.length} 道${modeLabel}` : `已追加 ${picked.length} 道${modeLabel}`,
        description: modeEmpty ? '只安排当前模式，另一个模式不受影响' : '只追加当前模式，不改变已有安排',
      })
    } finally {
      startingMoreRef.current = false
      setStartingMore(false)
    }
  }

  /* --------------------------- 今日题包（仅当天） --------------------------- */
  // 放在所有 hook 之后、正常列表分支之前：pack 命中就整页替换，明天 getPackFor 返回 null 自动恢复
  if (pack) {
    return <PackView pack={pack} today={today} onExit={() => setPackOff(true)} />
  }

  /* ------------------------------ 空状态 ------------------------------ */
  if (stats.pool === 0 && stats.archived === 0) {
    return (
      <div className="flex flex-col items-center gap-5 py-16 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-full border border-dashed text-muted-foreground/50">
          <Moon className="h-8 w-8" />
        </div>
        <div>
          <h1 className="text-2xl font-bold">错题池是空的</h1>
          <p className="mt-2 font-mono text-xs text-muted-foreground">
            $ python review.py --today → (empty pool)
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            答错的单选和大题都会自动进池，第二天开始按记忆曲线回来找你。先去刷一组？
          </p>
        </div>
        <Button className="gap-2" onClick={() => setView('practice')}>
          去刷题
        </Button>
        {importable > 0 && (
          <Button
            variant="outline"
            className="gap-2 font-mono text-xs"
            onClick={doImport}
          >
            <Download className="h-4 w-4" />
            导入已有错题（{importable} 道）
          </Button>
        )}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      {/* ------------------------------ 页头 ------------------------------ */}
      <header className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="font-mono text-xs text-primary">$ python review.py --today</p>
            <h1 className="text-2xl font-bold">每日错题</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              <b className="text-foreground">
                当前是
                {mode === 'single'
                  ? `单选模式：每天 ${DAILY_SINGLE_TARGET} 道单选`
                  : appTab === 'review'
                    ? `大题模式 · 复盘子模式：${
                        activeOrder === 'code'
                          ? '代码专项 · 按12段清单'
                          : activeOrder === 'year'
                            ? '按年份 2026→2009'
                            : '按错题本顺序'
                      }，每页 5 道`
                    : `大题模式：每天 ${DAILY_APP_TARGET} 道综合应用题`}
                。
              </b>
              {mode === 'single'
                ? '到期优先、逾期越久越靠前；做完自动回写曲线。'
                : appTab === 'review'
                  ? activeOrder === 'code'
                    ? '代码题单独拎出；顺序按《408 数据结构 12 段暴力解》清单，清单外代码题置末；题下填分，按得分率折算曲线。'
                    : activeOrder === 'year'
                      ? '题目按年份从 2026 到 2009 倒序，同年按题号 41→47 升序；代码题已移入代码专项；题下填分，按得分率折算曲线。'
                      : '题目顺序与《408 大题错题本》一致（科目→章节→考点）；代码题已移入代码专项；题下填分，按得分率折算曲线。'
                  : '每道 15–25 分钟；先自评「做对/做错」；点「查看参考答案」按看答案处理，不推进。'}
            </p>
            <div className="mt-3 inline-flex rounded-lg border bg-muted/40 p-1" aria-label="每日错题模式">
              <button
                type="button"
                aria-pressed={mode === 'single'}
                onClick={() => switchMode('single')}
                className={cn(
                  'rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                  mode === 'single'
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                单选模式
                <span className="ml-1.5 font-mono text-[10px] opacity-60">{DAILY_SINGLE_TARGET} 道</span>
              </button>
              <button
                type="button"
                aria-pressed={mode === 'application'}
                onClick={() => switchMode('application')}
                className={cn(
                  'rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                  mode === 'application'
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                大题模式
                <span className="ml-1.5 font-mono text-[10px] opacity-60">{DAILY_APP_TARGET} 道</span>
              </button>
            </div>
            {mode === 'application' && (
              <div
                className="mt-2 flex w-fit items-center gap-1 rounded-lg border border-dashed bg-background/60 p-1"
                aria-label="大题子模式"
              >
                <button
                  type="button"
                  aria-pressed={appTab === 'batch'}
                  onClick={() => switchAppTab('batch')}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors',
                    appTab === 'batch'
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  当日批次
                  <span className="ml-1 font-mono text-[10px] opacity-70">{DAILY_APP_TARGET} 道</span>
                </button>
                <button
                  type="button"
                  aria-pressed={appTab === 'review'}
                  onClick={() => switchAppTab('review')}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors',
                    appTab === 'review'
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  复盘 · 错题本/年份/代码
                  <span className="ml-1 font-mono text-[10px] opacity-70">每页 {APP_REVIEW_PAGE_SIZE} 道</span>
                </button>
              </div>
            )}
            <p className="mt-1 font-mono text-[10px] text-muted-foreground/70">
              {reviewingApps
                ? `复盘默认只过今天到期/逾期的题（${
                    activeOrder === 'code'
                      ? '代码专项 · 12段清单'
                      : activeOrder === 'year'
                        ? '年份 2026→2009'
                        : '错题本顺序'
                  }）；未到期的折叠在顶部，展开可提前复盘。评分计入今日大题进度，当天不设上限。`
                : '两个模式独立进度；切模式不会自动加题，缺题时点「再开一组」。'}
            </p>
            {importMsg && <p className="mt-2 font-mono text-xs text-primary">{importMsg}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {importable > 0 && (
              <Button
                variant="outline"
                className="gap-2 font-mono text-xs"
                onClick={doImport}
                title="把错题本里已有的错题按 14 天摊平登记进记忆曲线"
              >
                <Download className="h-4 w-4" />
                导入已有错题（{importable} 道）
              </Button>
            )}
            {!reviewingApps && (
              <Button
                variant="outline"
                className="gap-2 font-mono text-xs"
                onClick={startMore}
                disabled={startingMore || !modeReady}
                title={modeEmpty ? `开始当前模式的 ${modeTarget} 道${modeLabel}` : `追加 ${modeTarget} 道${modeLabel}`}
              >
                <Plus className="h-4 w-4" />
                {startingMore
                  ? '抽取中…'
                  : modeEmpty
                    ? `开始 ${modeTarget} 道${modeLabel}`
                    : `再开一组（${modeTarget} ${modeLabel}）`}
              </Button>
            )}
            {!reviewingApps && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  variant="ghost"
                  className="gap-2 font-mono text-xs text-muted-foreground"
                  title="只清空当前模式的今日安排，剩余题顺延到明天"
                >
                  <Trash2 className="h-4 w-4" />
                  清空今日
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>清空今日（{modeLabel}模式）？</AlertDialogTitle>
                  <AlertDialogDescription>
                    当前模式还剩 {pending.length} 道没处理；清空后只有{modeLabel}模式今天不再显示，
                    {mode === 'single' ? '大题' : '单选'}模式不受影响。今天到期的题顺延到明天，答题记录不会删除。
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>取消</AlertDialogCancel>
                  <AlertDialogAction onClick={() => clearToday(mode)}>确认清空</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
            )}
          </div>
        </div>

        {/* 本批进度：做题时一眼看到还剩几道 */}
        {!reviewingApps && list.length > 0 && (
          <div className="rounded-lg border bg-card/90 p-3">
            <div className="flex items-center justify-between gap-3 font-mono text-xs">
              <span className="text-muted-foreground">
                本批进度 <b className="tabular-nums text-foreground">{doneCount}/{total}</b>
                <span className="ml-2 opacity-80">
                  {mode === 'single' ? `单选 ${singleDone}/${singleList.length}` : `大题 ${appDone}/${appList.length}`}
                </span>
                {mode === 'application' && reviewDoneToday > 0 && (
                  <span className="ml-2 opacity-80">＋复盘 {reviewDoneToday} 道</span>
                )}
                {peekCount > 0 && <span className="ml-1 opacity-70">（含看答案 {peekCount}）</span>}
              </span>
              <span className="text-muted-foreground">
                {pending.length > 0 ? `还剩 ${pending.length} 道` : '本批已处理完'}
              </span>
            </div>
            <Progress value={pct} className="mt-2 h-1.5" />
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground">
              <span>到期 {breakdown.due}</span>
              <span>顽固 {breakdown.stubborn}</span>
              {breakdown.fresh > 0 && <span>新题 {breakdown.fresh}</span>}
              {breakdown.fill > 0 && <span>补位 {breakdown.fill}</span>}
              <span className="text-muted-foreground/60">
                {modeLabel}模式上限 {modeTarget} 道；补位只补 {REST_DUE_WINDOW} 天内到期、每天最多 {REST_MAX_FILL} 道
              </span>
              <details className="ml-auto">
                <summary className="cursor-pointer select-none text-muted-foreground/70 hover:text-foreground">
                  规则
                </summary>
                <p className="mt-1 max-w-md text-[11px] leading-relaxed">
                  走到第 {ARCHIVE_STAGE} 档、且连续 {ARCHIVE_GOT_STREAK} 次答对才归档。答错阶段回退一级（顽固题归零）、连对清零，到期日拉回明天。未作答先点「看答案」按「看了解析」处理：不推进、明天原样再来。
                </p>
              </details>
            </div>
          </div>
        )}

        {/* 复盘进度：整池分母 + 本页进度，和当日批次分开口径 */}
        {reviewingApps && (
          <div className="rounded-lg border bg-card/90 p-3">
            <div className="flex flex-wrap items-center justify-between gap-3 font-mono text-xs">
              <span className="flex flex-wrap items-center gap-x-3 text-muted-foreground">
                <span>
                  今日复盘 <b className="tabular-nums text-foreground">{reviewDoneToday}</b> 道
                </span>
                <span className="opacity-80">
                  到期池已评 {reviewDoneInPool}
                  {reviewPool.length > 0 ? `/${reviewPool.length}` : ' 道'}
                </span>
                <span className="opacity-80">
                  本页 {reviewPageDone}
                  {reviewPageQids.length > 0 ? `/${reviewPageQids.length}` : ' 道'}
                </span>
                <span className="opacity-80">未到期 {futurePool.length} 道</span>
              </span>
              <span className="text-muted-foreground">
                第 {safeReviewPage}/{reviewPageCount} 页 · 每页 {APP_REVIEW_PAGE_SIZE} 道
              </span>
            </div>
            <Progress
              value={reviewPool.length ? (reviewDoneInPool / reviewPool.length) * 100 : 0}
              className="mt-2 h-1.5"
            />
            <div className="mt-2 flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
              <span className="text-muted-foreground/70">顺序</span>
              <Button
                size="sm"
                variant={activeOrder === 'book' ? 'default' : 'outline'}
                className="h-6 px-2 text-[11px]"
                onClick={() => switchAppOrder('book')}
              >
                错题本
              </Button>
              <Button
                size="sm"
                variant={activeOrder === 'year' ? 'default' : 'outline'}
                className="h-6 px-2 text-[11px]"
                onClick={() => switchAppOrder('year')}
              >
                年份 2026→2009
              </Button>
              <Button
                size="sm"
                variant={activeOrder === 'code' ? 'default' : 'outline'}
                className="h-6 px-2 text-[11px]"
                onClick={() => switchAppOrder('code')}
              >
                代码专项
              </Button>
              <span className="ml-1 text-muted-foreground/60">
                {activeOrder === 'code'
                  ? '12段清单优先'
                  : activeOrder === 'year'
                    ? '同年题号 41→47'
                    : '科目→章节→考点'}
              </span>
            </div>
            <p className="mt-2 font-mono text-[11px] leading-relaxed text-muted-foreground">
              得分率四档：≥90% 一眼就会 · 60–89% 想了一会儿 · 40–59% 看解析才懂 · &lt;40% 又错。复盘评分计入今日大题进度，
              <b className="text-foreground">当天不设上限</b>；提交后 30 秒内可撤销。
              「想了一会儿」按得分率折算间隔：60% 推 0.6 倍、89% 推 0.9 倍（最少 2 天）。
            </p>
          </div>
        )}

        {/* 概览：压成一行，把版面让给题目 */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-muted-foreground">
          <span>
            待练 <b className="tabular-nums text-foreground">{stats.pool}</b>
            <span className="ml-1 text-muted-foreground/70">
              （单选 {stats.poolSingle} · 大题 {stats.poolApp}）
            </span>
          </span>
          <span>
            今日到期 <b className="tabular-nums text-rose-600 dark:text-rose-400">{stats.dueToday}</b>
            <span className="ml-1 text-muted-foreground/70">
              （单选 {stats.dueSingle} · 大题 {stats.dueApp}）
            </span>
          </span>
          <span>
            逾期 <b className="tabular-nums text-rose-600 dark:text-rose-400">{stats.overdue}</b>
          </span>
          <span>
            明日 <b className="tabular-nums text-foreground">{stats.dueTomorrow}</b>
          </span>
          <span>
            归档 <b className="tabular-nums text-foreground">{stats.archived}</b>
          </span>
          <span className="text-muted-foreground/60">顽固 {stats.stubborn} 道</span>
          <span className="text-muted-foreground/60">不设年份上限 · 所有年份错题均可入池</span>
        </div>

        {/* 记忆曲线：折叠成一行，想看原理再展开 */}
        <details className="group rounded-lg border bg-card/90 px-3 py-2">
          <summary className="flex cursor-pointer select-none list-none items-center gap-2 text-xs">
            <Sparkles className="h-4 w-4 text-primary" />
            <span className="font-semibold">推题曲线</span>
            <span className="font-mono text-[11px] text-muted-foreground">
              {EBBINGHAUS_INTERVALS.slice(1, ARCHIVE_STAGE).join('d → ')}d → 归档
            </span>
            <ChevronDown className="ml-auto h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" />
          </summary>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="font-mono text-[11px] text-muted-foreground">
              答对 → 推进一级 · 答错 → 明天重来 · 未答先看答案 → 不推进
            </p>
            <span className="font-mono text-[11px] text-muted-foreground">
              stage {ARCHIVE_STAGE} = 归档
            </span>
          </div>
          <div className="mt-3 flex items-end gap-2 sm:gap-3">
            {EBBINGHAUS_INTERVALS.slice(1, ARCHIVE_STAGE).map((days, i) => {
              const stage = i + 1
              return (
                <div key={stage} className="flex flex-1 flex-col items-center gap-1.5">
                  <div
                    className="w-full rounded-t-md bg-primary/70"
                    style={{ height: `${12 + Math.log2(days + 1) * 9}px` }}
                    aria-hidden
                  />
                  <span className="font-mono text-[11px] font-semibold tabular-nums">{days}d</span>
                  <span className="font-mono text-[10px] text-muted-foreground">S{stage}</span>
                </div>
              )
            })}
            <div className="flex flex-1 flex-col items-center gap-1.5">
              <div className="w-full rounded-t-md bg-emerald-500/70" style={{ height: '58px' }} aria-hidden />
              <span className="font-mono text-[11px] font-semibold">归档</span>
              <span className="font-mono text-[10px] text-muted-foreground">S{ARCHIVE_STAGE}</span>
            </div>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            首次答对 → 2 天后；连对累计 2→4→7 天走完 {ARCHIVE_STAGE} 档，且最后要连续 {ARCHIVE_GOT_STREAK} 次答对才归档。任何一次答错，阶段回退一级（顽固题直接归零）、连对清零，到期日一律拉回明天。
          </p>
        </details>
      </header>

      {/* ------------------------------ 列表 ------------------------------ */}
      {reviewingApps ? (
        <section className="flex flex-col gap-3">
          {futurePool.length > 0 && (
            <div className="overflow-hidden rounded-lg border border-dashed bg-background/60">
              <button
                type="button"
                aria-expanded={showFuture}
                aria-controls="app-review-future"
                onClick={() => setShowFuture((v) => !v)}
                className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2.5 text-left font-mono text-xs transition-colors hover:bg-muted/40"
              >
                <CalendarClock className="h-4 w-4 text-muted-foreground" />
                <span className="font-semibold text-foreground">未到期 {futurePool.length} 道</span>
                <span className="text-muted-foreground/70">
                  {showFuture ? '已展开；收起回到今日到期' : '默认收起；展开可提前复盘'}
                </span>
                <span className="ml-auto inline-flex items-center gap-1 text-muted-foreground">
                  {showFuture ? '收起' : '展开'}
                  {showFuture ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </span>
              </button>
              <div id="app-review-future" hidden={!showFuture} className="border-t border-dashed p-3">
                {showFuture && (
                  <>
                    <div className="mb-2 flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground">
                      <span>
                        未到期第 {safeFuturePage}/{futurePageCount} 页 · 第{' '}
                        {(safeFuturePage - 1) * APP_REVIEW_PAGE_SIZE + 1}–
                        {Math.min(safeFuturePage * APP_REVIEW_PAGE_SIZE, futurePool.length)} 道
                      </span>
                      <span className="text-muted-foreground/60">顺序与主列表一致，不并入主分页</span>
                      <div className="ml-auto flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 font-mono text-xs"
                          disabled={safeFuturePage <= 1}
                          onClick={() => setFuturePage((p) => Math.max(1, p - 1))}
                        >
                          上一页
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 font-mono text-xs"
                          disabled={safeFuturePage >= futurePageCount}
                          onClick={() => setFuturePage((p) => Math.min(futurePageCount, p + 1))}
                        >
                          下一页
                        </Button>
                      </div>
                    </div>
                    <div className="flex flex-col gap-3">
                      {futurePageQids.map((qid, i) => (
                        <AppReviewCard
                          key={qid}
                          qid={qid}
                          index={(safeFuturePage - 1) * APP_REVIEW_PAGE_SIZE + i + 1}
                          today={today}
                          onScore={recordApplicationScore}
                          onUndo={undoApplicationScore}
                        />
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
          {reviewPool.length === 0 ? (
            <Card className="flex flex-col items-center gap-3 py-12 text-center">
              <Check className="h-8 w-8 text-emerald-500" />
              <p className="text-lg font-semibold">
                {activeOrder === 'code'
                  ? futurePool.length > 0
                    ? '代码专项今天没有到期题'
                    : '当前错题池暂无代码题'
                  : futurePool.length > 0
                    ? '今天没有到期的大题'
                    : '大题错题池已经空了'}
              </p>
              <p className="max-w-md text-sm text-muted-foreground">
                {activeOrder === 'code'
                  ? futurePool.length > 0
                    ? `今天没有到期的代码题；未到期 ${futurePool.length} 道已折叠在顶部，展开可提前复盘。`
                    : '代码题都来自当前 active、错次大于 0 的大题错题；等新代码错题进池后再来。'
                  : futurePool.length > 0
                    ? `今天没有到期的综合应用题；未到期 ${futurePool.length} 道已折叠在顶部，展开可提前复盘。`
                    : '没有 active、错次大于 0 的综合应用题可复盘。等到期题或新错题进池后再来。'}
              </p>
            </Card>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground">
                <span>
                  第 {safeReviewPage}/{reviewPageCount} 页 · 第 {(safeReviewPage - 1) * APP_REVIEW_PAGE_SIZE + 1}–
                  {Math.min(safeReviewPage * APP_REVIEW_PAGE_SIZE, reviewPool.length)} 道
                </span>
                <span className="text-muted-foreground/60">
                  {activeOrder === 'code'
                    ? '顺序 = 12段暴力解清单，清单外代码题置末'
                    : activeOrder === 'year'
                      ? '顺序 = 年份 2026→2009，同年题号 41→47'
                      : '顺序 = 科目→章节→考点（代码题已移入代码专项）'}
                </span>
                <div className="ml-auto flex items-center gap-1">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 font-mono text-xs"
                    disabled={safeReviewPage <= 1}
                    onClick={() => setActivePage((p) => Math.max(1, p - 1))}
                  >
                    上一页
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 font-mono text-xs"
                    disabled={safeReviewPage >= reviewPageCount}
                    onClick={() => setActivePage((p) => Math.min(reviewPageCount, p + 1))}
                  >
                    下一页
                  </Button>
                </div>
              </div>
              <div className="flex flex-col gap-3">
                {reviewPageQids.map((qid, i) => (
                  <AppReviewCard
                    key={qid}
                    qid={qid}
                    index={(safeReviewPage - 1) * APP_REVIEW_PAGE_SIZE + i + 1}
                    today={today}
                    onScore={recordApplicationScore}
                    onUndo={undoApplicationScore}
                  />
                ))}
              </div>
              {reviewPageCount > 1 && (
                <div className="flex flex-wrap items-center justify-center gap-1">
                  {Array.from({ length: reviewPageCount }, (_, i) => i + 1).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setActivePage(() => n)}
                      className={cn(
                        'h-7 min-w-7 rounded-md border px-1.5 font-mono text-[11px] transition-colors',
                        n === safeReviewPage
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'bg-background text-muted-foreground hover:border-primary/60 hover:text-foreground',
                      )}
                      aria-current={n === safeReviewPage ? 'page' : undefined}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </section>
      ) : list.length === 0 ? (
        <Card className="flex flex-col items-center gap-3 py-12 text-center">
          <Check className="h-8 w-8 text-emerald-500" />
          <p className="text-lg font-semibold">
            {modeEmpty ? '当前模式今天还没有安排' : '当前模式这批没有可展示的题'}
          </p>
          <p className="max-w-md text-sm text-muted-foreground">
            {mode === 'single'
              ? stats.dueSingle > 0
                ? `单选池有 ${stats.dueSingle} 道到期，点下面按钮开始。`
                : stats.dueApp > 0
                  ? '单选池今天没有到期题；大题池还有到期题，可以切到大题模式。'
                  : '单选池今天没有到期题，休息也是复习的一部分。'
              : stats.dueApp > 0
                ? `大题池有 ${stats.dueApp} 道到期，点下面按钮开始。`
                : stats.dueSingle > 0
                  ? '大题池今天没有到期题；单选池还有到期题，可以切到单选模式。'
                  : '大题池今天没有到期题，休息也是复习的一部分。'}
          </p>
          <Button className="gap-2 font-mono text-xs" onClick={startMore} disabled={startingMore || !modeReady}>
            <Plus className="h-4 w-4" />
            {startingMore ? '抽取中…' : `开始 ${modeTarget} 道${modeLabel}`}
          </Button>
        </Card>
      ) : (
        <div className="flex flex-col gap-3">
          {pending.length === 0 && (
            <Card className="flex flex-col items-center gap-2 py-6 text-center">
              <Check className="h-7 w-7 text-emerald-500" />
              <p className="text-base font-semibold">本模式这批做完了</p>
              <p className="text-sm text-muted-foreground">
                回写了 {doneCount} 道。答过的题留在下面，可以看答案和解析；想加练就点右上角「再开一组」。
              </p>
            </Card>
          )}
          {list.map((qid, idx) => {
            const nextQid =
              list.slice(idx + 1).find((q) => !processed.has(q) && sched[q]) ??
              list.find((q, i) => i !== idx && !processed.has(q) && sched[q])
            return (
              <React.Fragment key={qid}>
                {idx === firstAppIndex && (
                  <div className="mt-2 flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-300">
                      大题模式 · 综合应用题
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {appList.length} 道 · 先自评，再看参考答案
                    </span>
                    <span className="h-px flex-1 bg-border" />
                  </div>
                )}
                <DailyItem
                  qid={qid}
                  index={idx + 1}
                  rec={sched[qid]}
                  today={today}
                  processed={processed.has(qid)}
                  hasNext={!!nextQid}
                  onNext={() => goNextFrom(idx)}
                />
              </React.Fragment>
            )
          })}
        </div>
      )}

      {!reviewingApps && otherPool.length > 0 && (
        <section className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => setShowOther((v) => !v)}
            className="flex w-full items-center gap-2 rounded-lg border bg-card/40 px-4 py-2.5 text-left transition-colors hover:border-primary/50 hover:bg-card"
          >
            {showOther ? (
              <ChevronUp className="h-4 w-4 text-muted-foreground" />
            ) : (
              <ChevronDown className="h-4 w-4 text-muted-foreground" />
            )}
            <span className="text-sm font-medium">其他待练错题（逾期优先）</span>
            <span className="font-mono text-xs text-muted-foreground">
              {otherPool.length} 道（{modeLabel}）
            </span>
            <span className="ml-auto font-mono text-[11px] text-muted-foreground/70">
              本批之外 · 不占今日安排
            </span>
          </button>
          {showOther && (
            <div className="flex flex-col gap-2">
              {otherVisible.map((qid) => (
                <OtherRow
                  key={qid}
                  qid={qid}
                  today={today}
                  onPractice={() => startPractice({ qids: [qid], title: '错题即练' })}
                />
              ))}
              {otherPool.length > otherLimit && (
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full font-mono text-xs"
                  onClick={() => setOtherLimit(otherPool.length)}
                >
                  显示剩余 {otherPool.length - otherLimit} 道
                </Button>
              )}
            </div>
          )}
        </section>
      )}

      {stats.archived > 0 && (
        <p className="text-center font-mono text-[11px] text-muted-foreground">
          已归档 {stats.archived} 道 · 归档题再答错会自动重新进池
        </p>
      )}
    </div>
  )
}

/* ------------------------------ 其他待练轻量行 ------------------------------ */

function OtherRow({
  qid,
  today,
  onPractice,
}: {
  qid: string
  today: string
  onPractice: () => void
}) {
  const rec = useProgress((s) => s.sched[qid])
  const q = getQuestion(qid)
  if (!q || !rec) return null
  const t = toDay(today) ?? 0
  const od = overdueDaysOf(rec, t)
  const due = dueDateOf(rec, today)
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card/90 px-4 py-2.5">
      <span className="font-mono text-xs text-muted-foreground/70">{q.id}</span>
      <SubjectBadge subject={q.subject} />
      {q.type === 'application' && <TypeBadge type="application" />}
      <TopicBadge topic={q.topic} />
      <span className="min-w-0 flex-1 truncate text-xs text-foreground/70">
        {q.question.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').slice(0, 48)}
      </span>
      <span
        className={cn(
          'shrink-0 font-mono text-[11px]',
          od > 0 ? 'font-semibold text-rose-600 dark:text-rose-400' : 'text-muted-foreground',
        )}
      >
        {od > 0 ? `逾期 ${od} 天` : `到期 ${due.slice(5)}`}
      </span>
      <span className="shrink-0 font-mono text-[11px] text-muted-foreground">错 {rec.wrongCount} 次</span>
      <Button size="sm" variant="outline" className="h-7 shrink-0 gap-1 font-mono text-xs" onClick={onPractice}>
        <RefreshCw className="h-3 w-3" />
        练这道
      </Button>
    </div>
  )
}

/* ------------------------------ 单题卡 ------------------------------ */

function DailyItem({
  qid,
  index,
  rec,
  today,
  processed,
  hasNext,
  onNext,
}: {
  qid: string
  index: number
  rec: WrongSched | undefined
  today: string
  /** 今天已经处理过（答对 / 答错 / 看答案 / 没做）：刷新后仍要知道这张卡不该再答 */
  processed: boolean
  /** 本批后面还有没处理的题：决定要不要显示「下一题」 */
  hasNext: boolean
  /** 折叠当前卡并滚到下一道未处理 */
  onNext: () => void
}) {
  const q = getQuestion(qid)
  const recordDailyAnswer = useProgress((s) => s.recordDailyAnswer)
  const skipReview = useProgress((s) => s.skipReview)
  const masterQuestion = useProgress((s) => s.masterQuestion)
  const dailyGrade = useProgress((s) => s.dailyDone[today]?.[qid])
  /** 今天在复盘子模式里给这道题打的分：批次卡上要回显，否则只显示「今日已处理」 */
  const appScore = useProgress((s) => s.appScores[today]?.[qid])

  const [open, setOpen] = React.useState(false)
  const [attempt, setAttempt] = React.useState(0)
  const [retry, setRetry] = React.useState(false)
  const [localResult, setLocalResult] = React.useState<'correct' | 'wrong' | null>(null)
  const [peeked, setPeeked] = React.useState(false)
  const [removed, setRemoved] = React.useState(false)
  /** 已处理的卡默认收成一行，把版面留给还没做的题；本会话刚答完仍展开，方便看解析 */
  const [collapsed, setCollapsed] = React.useState(processed)
  React.useEffect(() => {
    setOpen(false)
    setAttempt(0)
    setRetry(false)
    setLocalResult(null)
    setPeeked(false)
    setRemoved(false)
    // 按「今天是否已处理」决定初始折叠；不随 processed 变化重跑，否则刚答完就会立刻收起、看不到解析
    setCollapsed(processed)
  }, [qid])
  if (!q || !rec || removed) return null

  const due = dueDateOf(rec, today)
  const overdue = (toDay(today) ?? 0) - (toDay(due) ?? 0)
  const gapGot = nextGap(rec, 'got')
  const stubborn = rec.wrongCount >= STUBBORN_THRESHOLD

  /**
   * 卡片头部的判定以 store 的 dailyDone 为准；本会话刚答时 store 已同步写入。
   * 重练只做验证、不改变今天的判定，所以 localResult 不能覆盖已存在的 official grade，
   * 否则「peek 后重练答对」会在刷新后从 correct 变回 peek。
   */
  const officialGrade = retry ? undefined : dailyGrade
  const grade =
    officialGrade ??
    (retry ? undefined : localResult === 'correct' ? 'got' : localResult === 'wrong' ? 'wrong' : undefined)
  const answeredToday = processed || dailyGrade !== undefined || localResult !== null || peeked
  /** 答过就锁选项；「重练」先把本卡解锁、清掉上次选择再答一次 */
  const locked = answeredToday && !retry
  // 本会话刚答完仍留在 practice：选项锁死但解析立刻可见；刷新后才退回 browse（要解析就点「看答案」）。
  // peeked 是本地标记：点内层「查看参考答案」后 store 虽然已 processed，但不能立刻切 browse 把答案藏掉。
  const mode: 'practice' | 'browse' | 'review' =
    open ? 'review' : processed && localResult === null && !retry && !peeked ? 'browse' : 'practice'

  // 已处理：默认收成一行，把版面留给还没做的题；点「展开解析」再回到完整卡
  if (collapsed && answeredToday) {
    return (
      <Card id={`daily-q-${qid}`} className="scroll-mt-24 bg-card/90 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-mono text-[11px] text-muted-foreground/60">
            {String(index).padStart(2, '0')}
          </span>
          <span className="font-mono text-xs text-muted-foreground/70">{q.id}</span>
          <SubjectBadge subject={q.subject} />
          {q.type === 'application' && <TypeBadge type="application" />}
          <TopicBadge topic={q.topic} />
          <span className="flex items-center gap-2 font-mono text-[11px]">
            <DailyGradeBadge grade={grade} processed={processed} />
            {appScore && (
              <span className="inline-flex items-center gap-0.5 rounded bg-primary/10 px-1.5 py-0.5 font-semibold text-primary">
                复盘 {appScore.score === null ? '未答' : `${appScore.score}/${appScore.max}`}
              </span>
            )}
          </span>
          <span className="font-mono text-[11px] text-muted-foreground/70">{stageLabel(rec.stage)}</span>
          <span className="font-mono text-[11px] text-rose-600 dark:text-rose-400">
            错 {rec.wrongCount} 次
          </span>
          <span className="font-mono text-[11px] text-muted-foreground/60">
            {due === today ? '今天到期' : `下次 ${due.slice(5)}`}
          </span>
          {hasNext && (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 gap-1 px-2 text-[11px]"
              onClick={() => onNext()}
            >
              下一题
              <ArrowRight className="h-3 w-3" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto h-6 gap-1 px-2 text-[11px]"
            onClick={() => setCollapsed(false)}
          >
            展开解析
            <ChevronDown className="h-3 w-3" />
          </Button>
        </div>
      </Card>
    )
  }

  return (
    <Card
      id={`daily-q-${qid}`}
      className={cn('cv-auto scroll-mt-24 bg-card/90 p-4 transition-opacity', locked && 'opacity-80')}
    >
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        <span className="font-mono text-[11px] text-muted-foreground/60">
          {String(index).padStart(2, '0')}
        </span>
        <span className="font-mono text-xs text-muted-foreground/70">{q.id}</span>
        <YearBadge year={q.year} origin={q.origin} />
        <SubjectBadge subject={q.subject} />
        {q.type === 'application' && <TypeBadge type="application" />}
        <TopicBadge topic={q.topic} />
        <DifficultyBadge difficulty={q.difficulty} />
        <SourceBadge source={q.source} />
        <span className="ml-auto flex items-center gap-2 font-mono text-[11px]">
          {grade === 'got' && (
            <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/10 px-1.5 py-0.5 font-semibold text-emerald-700 dark:text-emerald-400">
              <Check className="h-3 w-3" />答对
            </span>
          )}
          {grade === 'wrong' && (
            <span className="inline-flex items-center gap-0.5 rounded bg-rose-500/10 px-1.5 py-0.5 font-semibold text-rose-700 dark:text-rose-400">
              <X className="h-3 w-3" />答错
            </span>
          )}
          {grade === 'peek' && <span className="text-muted-foreground">已看答案</span>}
          {processed && !grade && <span className="text-muted-foreground">今日已处理</span>}
          <span className={cn('text-rose-600 dark:text-rose-400', stubborn && 'font-bold')}>
            错 {rec.wrongCount} 次
          </span>
          <span className="text-muted-foreground">
            {overdue > 0 ? `逾期 ${overdue} 天` : due === today ? '今天到期' : `到期 ${due.slice(5)}`}
          </span>
        </span>
      </div>

      <div className="mt-1">
        <QuestionBody
          key={`${qid}-${attempt}`}
          q={q}
          mode={mode}
          onSubmit={(id, correct) => {
            setLocalResult(correct ? 'correct' : 'wrong')
            setRetry(false)
            // 同一天同题只回写一次：答完再「重练」只验证，不重复推进曲线
            if (!processed && !dailyGrade) {
              recordDailyAnswer(id, correct, correct ? 'got' : 'wrong')
            }
          }}
          onReveal={() => {
            // 综合题内层「查看参考答案」必须和外侧「看答案」同口径：未作答先看记 peek，不推进曲线。
            // 直接读 store，避免快速连点时闭包里的 answeredToday/peeked 还没刷新。
            const st = useProgress.getState()
            if (
              (st.processedDaily[today] ?? []).includes(qid) ||
              st.dailyDone[today]?.[qid] !== undefined ||
              st.sched[qid]?.lastReviewedAt?.slice(0, 10) === today
            )
              return
            setPeeked(true)
            recordDailyAnswer(qid, false, 'peek')
          }}
          selfEvalLocked={q.type === 'application' && (peeked || dailyGrade === 'peek')}
          onMastered={(id) => {
            // 综合题卡片内的「已掌握」也要立刻从今日列表移除；否则 store 归档后卡片仍留在页面上。
            masterQuestion(id)
            setRemoved(true)
          }}
        />
      </div>

      {localResult &&
        officialGrade &&
        officialGrade !== (localResult === 'correct' ? 'got' : 'wrong') && (
          <p className="mt-2 font-mono text-xs text-muted-foreground">
            重练结果：{localResult === 'correct' ? '✓ 这次答对' : '✗ 这次答错'}
            <span className="ml-1 opacity-70">· 只验证，不改变今天的判定</span>
          </p>
        )}

      {appScore && !dailyGrade && (
        <p className="mt-2 font-mono text-xs text-muted-foreground">
          今日已在复盘里评分：
          <b className="text-foreground">
            {appScore.score === null ? '未作答' : `${appScore.score}/${appScore.max}`}
          </b>
          （{gradeLabel(appScore.grade)}）· 批次进度按「已处理」计，不再重复判定
        </p>
      )}

      {/* 阶段点 + 阶段文案 */}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1" aria-label={stageLabel(rec.stage)}>
          {Array.from({ length: ARCHIVE_STAGE }).map((_, i) => (
            <span
              key={i}
              className={cn(
                'h-2 w-2 rounded-full',
                i < rec.stage ? 'bg-primary' : 'bg-muted-foreground/25',
              )}
            />
          ))}
        </div>
        <span className="font-mono text-[11px] text-muted-foreground">
          {stageLabel(rec.stage)}
          {gapGot === null
            ? ' · 再答对一次即归档'
            : ` · 答对 +${gapGot} 天 / 答错明天再来`}
        </span>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {(q.type !== 'application' || answeredToday) && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1 font-mono text-xs"
            onClick={() => {
              // 没作答就先看答案：记 peek，不推进曲线，明天原样再来。
              // 综合题未作答时不显示这个外侧按钮，统一走题内的「查看参考答案」，避免两条路径口径分叉。
              if (q.type === 'single' && !answeredToday && !open) {
                recordDailyAnswer(qid, false, 'peek')
              }
              setOpen((v) => !v)
            }}
          >
            {open ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            {open ? '收起' : '看答案'}
          </Button>
        )}
        {answeredToday && (
          <Button
            size="sm"
            className="h-7 gap-1 text-xs"
            onClick={() => {
              setAttempt((n) => n + 1)
              setRetry(true)
              setOpen(false)
              setLocalResult(null)
            }}
            title="原地重做一次，只验证不重复推进曲线"
          >
            <RefreshCw className="h-3 w-3" />
            重练
          </Button>
        )}
        {answeredToday && hasNext && (
          <Button
            size="sm"
            className="h-7 gap-1 text-xs"
            onClick={() => {
              setCollapsed(true)
              onNext()
            }}
          >
            下一题
            <ArrowRight className="h-3 w-3" />
          </Button>
        )}
        {answeredToday && (
          <Button
            size="sm"
            variant="ghost"
            className="h-7 gap-1 font-mono text-xs text-muted-foreground"
            onClick={() => setCollapsed(true)}
          >
            收起
            <ChevronUp className="h-3 w-3" />
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="h-7 gap-1 font-mono text-xs text-muted-foreground"
          onClick={() => {
            masterQuestion(qid)
            setRemoved(true)
          }}
          title="不再安排复习，直接归档"
        >
          <Eraser className="h-3 w-3" />
          标记已掌握
        </Button>
        {!answeredToday && (
          <Button
            size="sm"
            variant="ghost"
            className="h-7 gap-1 font-mono text-xs text-muted-foreground"
            onClick={() => skipReview(qid)}
            title="不动阶段，明天继续推"
          >
            <SkipForward className="h-3 w-3" />
            没做
          </Button>
        )}
        <span className="ml-auto flex items-center gap-1 font-mono text-[10px] text-muted-foreground/60">
          <CalendarClock className="h-3 w-3" />
          入池 {rec.addedAt.slice(5)}
        </span>
      </div>
    </Card>
  )
}

/* ------------------------------ 判定标签 ------------------------------ */

/** 折叠摘要行与完整卡共用的一套判定标签 */
function DailyGradeBadge({ grade, processed }: { grade?: string; processed: boolean }) {
  if (grade === 'got') {
    return (
      <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/10 px-1.5 py-0.5 font-semibold text-emerald-700 dark:text-emerald-400">
        <Check className="h-3 w-3" />答对
      </span>
    )
  }
  if (grade === 'wrong') {
    return (
      <span className="inline-flex items-center gap-0.5 rounded bg-rose-500/10 px-1.5 py-0.5 font-semibold text-rose-700 dark:text-rose-400">
        <X className="h-3 w-3" />答错
      </span>
    )
  }
  if (grade === 'peek') return <span className="text-muted-foreground">已看答案</span>
  if (processed) return <span className="text-muted-foreground">今日已处理</span>
  return null
}

/* ------------------------------ 大题复盘卡 ------------------------------ */

/** 得分率阈值（按 0.5 分步长向上取整），UI 直接写「≥X 分」而不是百分比，避免边界感 */
function scoreThreshold(max: number, ratio: number): number {
  return Math.ceil(max * ratio * 2) / 2
}

/** store 拒绝原因 → 页面文案；任何拒绝都要说清楚，不能静默 */
function appScoreReason(reason?: string): string {
  if (reason === 'exists') return '本题今天已经评过分了，刷新后仍会保留。'
  if (reason === 'processed') return '这道题今天已通过当日批次或拼卷推进过曲线，不能重复评分。'
  if (reason === 'missing') return '题库里找不到这道题，或它已经不在错题池。'
  if (reason === 'missing-score') return '题库没有这道题的满分，无法按得分率折算。'
  if (reason === 'expired') return '已超过 30 秒撤销窗口，不能再撤回。'
  if (reason === 'changed') return '本题曲线刚被其他操作更新，撤销会覆盖更新，已拒绝。'
  if (reason === 'changed-record') return '这道题刚在别处又作答了一次，撤销会抹掉那次记录，已拒绝。'
  if (reason === 'none') return '没有可撤销的评分。'
  return '操作未完成，请刷新后重试。'
}

function AppReviewCard({
  qid,
  index,
  today,
  onScore,
  onUndo,
}: {
  qid: string
  index: number
  today: string
  onScore: (qid: string, score: number) => { ok: boolean; reason?: string; grade?: ReviewGrade }
  onUndo: (qid: string) => { ok: boolean; reason?: string }
}) {
  const q = getQuestion(qid)
  const rec = useProgress((s) => s.sched[qid])
  const entry = useProgress((s) => s.appScores[today]?.[qid])
  /** 今天已被别的入口处理（批次自评/拼卷/没做）：复盘不再重复推曲线，直接锁定 */
  const handledToday = useProgress(
    (s) => (s.processedDaily[today] ?? []).includes(qid) || s.dailyDone[today]?.[qid] !== undefined,
  )
  const [raw, setRaw] = React.useState('')
  const [msg, setMsg] = React.useState('')
  const [left, setLeft] = React.useState(0)
  /**
   * 已评分卡片的折叠态：刷新/重新进入页面时直接收成一行，和「每日错题」的选择题卡同一套逻辑。
   * 本会话刚提交的那张仍保持展开（方便当场核对解析）；故意不随 entry 变化重跑，否则一提交就收起。
   */
  const [collapsed, setCollapsed] = React.useState(entry?.score != null)

  React.useEffect(() => {
    setRaw('')
    setMsg('')
    // 换题时按持久化状态重算折叠：刷新后已评分的题保持一行，未评分的照常展开
    setCollapsed(useProgress.getState().appScores[today]?.[qid]?.score != null)
  }, [qid, today])

  /**
   * 评分条目消失（撤销成功、或跨天回到「未评分」）时立刻回到展开态。
   * 否则 collapsed 会残留 true，下一次提交评分就立刻折叠，违反「本会话刚提交仍展开」。
   */
  React.useEffect(() => {
    if (entry?.score == null) setCollapsed(false)
  }, [entry])

  // 30 秒撤销倒计时：entry.prev 被 prune 清掉后自然归零
  React.useEffect(() => {
    if (!entry?.prev) {
      setLeft(0)
      return
    }
    const tick = () =>
      setLeft(Math.max(0, Math.ceil((entry.ts + APP_SCORE_UNDO_MS - Date.now()) / 1000)))
    tick()
    const id = window.setInterval(tick, 1000)
    return () => window.clearInterval(id)
  }, [entry?.ts, entry?.prev])

  if (!q || !rec) return null
  const max = typeof q.score === 'number' && q.score > 0 ? q.score : 0
  const parsed = raw.trim() === '' ? NaN : Number(raw)
  const valid = Number.isFinite(parsed) && parsed >= 0 && parsed <= max
  // 与 store 的写入口径一致：先按 0.5 分取整，再判档与折算间隔，避免边界分预览不一致
  const normalized = valid ? Math.min(max, Math.max(0, Math.round(parsed * 2) / 2)) : NaN
  const previewGrade = valid && max > 0 ? gradeForScore(normalized, max) : undefined
  const previewGap = previewGrade ? nextGap(rec, previewGrade, max > 0 ? normalized / max : undefined) : null
  const due = dueDateOf(rec, today)
  const overdue = (toDay(today) ?? 0) - (toDay(due) ?? 0)
  const gotMin = scoreThreshold(max, 0.9)
  const slowMin = scoreThreshold(max, 0.6)
  const peekMin = scoreThreshold(max, 0.4)

  const submit = () => {
    if (!valid) {
      setMsg(`请输入 0–${max} 之间的分数（0.5 分一档）`)
      return
    }
    const r = onScore(qid, parsed)
    if (!r.ok) {
      setMsg(appScoreReason(r.reason))
      return
    }
    // 提交成功就清空输入：撤销后回到空白分数框，避免旧分数被当成预填值
    setRaw('')
    setMsg('')
  }

  // 打分面板：未评分时是「本题得分」，看完解析后是「补填本次得分」，两处共用同一套输入与预览
  const scoreBox = (
    <div className="mt-3 rounded-lg border bg-muted/30 px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{entry ? '补填本次得分' : '本题得分'}</span>
        <Input
          type="number"
          min={0}
          max={max}
          step={0.5}
          value={raw}
          onChange={(e) => {
            setRaw(e.target.value)
            setMsg('')
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit()
          }}
          placeholder="0"
          className="h-8 w-20 font-mono text-sm"
        />
        <span className="font-mono text-xs text-muted-foreground">/ {max} 分</span>
        <Button size="sm" className="h-8 font-mono text-xs" onClick={submit} disabled={!valid}>
          {entry ? '补填评分' : '提交评分'}
        </Button>
        {previewGrade && (
          <span className="font-mono text-[11px] text-muted-foreground">
            → {gradeLabel(previewGrade)} · {previewGap === null ? '答对即归档' : `下次 +${previewGap} 天`}
          </span>
        )}
      </div>
      <p className="mt-1.5 font-mono text-[11px] leading-relaxed text-muted-foreground">
        ≥{gotMin} 分 一眼就会 · {slowMin}–{gotMin - 0.5} 分 想了一会儿 · {peekMin}–{slowMin - 0.5} 分
        看解析才懂 · &lt;{peekMin} 分 又错。
        <span className="ml-1 opacity-70">看解析档不累计错次，只把题拉回明天。</span>
      </p>
      {msg && <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">{msg}</p>}
    </div>
  )

  // 已评分的题：刷新后默认折成一行摘要（和每日错题的选择题卡同款），点「展开解析」回到完整卡
  if (collapsed && entry && entry.score != null) {
    return (
      <Card id={`app-review-${qid}`} className="scroll-mt-24 bg-card/90 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-mono text-[11px] text-muted-foreground/60">
            {String(index).padStart(2, '0')}
          </span>
          <span className="font-mono text-xs text-muted-foreground/70">{q.id}</span>
          <SubjectBadge subject={q.subject} />
          <TypeBadge type="application" />
          <TopicBadge topic={q.topic} />
          <span className="inline-flex items-center gap-0.5 rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-primary">
            复盘 {entry.score}/{entry.max}
          </span>
          <span className="font-mono text-[11px] text-muted-foreground/70">{gradeLabel(entry.grade)}</span>
          <span className="font-mono text-[11px] text-muted-foreground/70">{stageLabel(rec.stage)}</span>
          <span className="font-mono text-[11px] text-rose-600 dark:text-rose-400">
            错 {rec.wrongCount} 次
          </span>
          <span className="font-mono text-[11px] text-muted-foreground/60">
            {due === today ? '今天到期' : `下次 ${due.slice(5)}`}
          </span>
          {entry.prev && left > 0 && (
            <Button
              size="sm"
              variant="outline"
              className="h-6 gap-1 px-2 font-mono text-[11px]"
              onClick={() => {
                const r = onUndo(qid)
                if (r.ok) {
                  setCollapsed(false)
                  setMsg('')
                } else {
                  setMsg(appScoreReason(r.reason))
                }
              }}
            >
              撤销（{left}s）
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto h-6 gap-1 px-2 text-[11px]"
            onClick={() => setCollapsed(false)}
          >
            展开解析
            <ChevronDown className="h-3 w-3" />
          </Button>
        </div>
        {msg && <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">{msg}</p>}
      </Card>
    )
  }

  return (
    <Card id={`app-review-${qid}`} className="scroll-mt-24 bg-card/90 px-4 py-3">
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-mono text-[11px] text-muted-foreground/60">
          {String(index).padStart(2, '0')}
        </span>
        <span className="font-mono text-xs text-muted-foreground/70">{q.id}</span>
        <SubjectBadge subject={q.subject} />
        <TypeBadge type="application" />
        <TopicBadge topic={q.topic} />
        <span className="font-mono text-[11px] text-muted-foreground">满分 {max}</span>
        <span className="font-mono text-[11px] text-rose-600 dark:text-rose-400">
          错 {rec.wrongCount} 次
        </span>
        <span className="ml-auto font-mono text-[11px] text-muted-foreground/70">
          {overdue > 0 ? `逾期 ${overdue} 天` : due === today ? '今天到期' : `下次 ${due.slice(5)}`}
        </span>
      </header>

      <div className="mt-3">
        <QuestionBody
          key={`${qid}-${entry ? 'scored' : 'todo'}`}
          q={q}
          // 没评分前藏答案；评分后切 review 直接展开参考答案，方便当场核对
          mode={entry ? 'review' : 'practice'}
          hideSelfEval
          // 大题不再走「看解析＝当场放弃并推曲线」：解析只在本地展开，曲线等真的填了分再走
        />
      </div>

      {entry && entry.score !== null ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2.5 font-mono text-xs">
          <span className="font-semibold text-foreground">
            已评 {entry.score}/{entry.max}
            <span className="ml-1 font-normal text-muted-foreground">（{gradeLabel(entry.grade)}）</span>
          </span>
          <span className="text-muted-foreground">
            曲线 {stageLabel(rec.stage)} · 下次 {due === today ? '今天' : due.slice(5)}
          </span>
          {entry.prev && left > 0 ? (
            <Button
              size="sm"
              variant="outline"
              className="ml-auto h-7 gap-1 font-mono text-xs"
              onClick={() => {
                const r = onUndo(qid)
                setRaw('')
                setMsg(r.ok ? '' : appScoreReason(r.reason))
              }}
            >
              撤销（{left}s）
            </Button>
          ) : (
            <span className="ml-auto text-[11px] text-muted-foreground/60">
              {entry.prev ? '撤销窗口已过' : '已锁定'}
            </span>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="h-7 gap-1 px-2 font-mono text-[11px] text-muted-foreground"
            onClick={() => {
              setMsg('')
              setCollapsed(true)
            }}
          >
            收起
            <ChevronUp className="h-3 w-3" />
          </Button>
          {msg && <p className="w-full text-[11px] text-rose-600 dark:text-rose-400">{msg}</p>}
        </div>
      ) : entry ? (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-amber-500/35 bg-amber-500/5 px-3 py-2.5 font-mono text-xs">
            <span className="font-semibold text-foreground">已看解析（未填分）</span>
            <span className="text-muted-foreground">
              曲线 {stageLabel(rec.stage)} · 下次 {due === today ? '今天' : due.slice(5)}
            </span>
            <span className="ml-auto text-[11px] text-muted-foreground/60">
              {entry.prev && left > 0 ? '补分会按实际得分重算曲线' : '补分只记分数，曲线保持看解析档'}
            </span>
          </div>
          {scoreBox}
        </>
      ) : handledToday ? (
        <div className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 font-mono text-[11px] text-amber-700 dark:text-amber-300">
          今天已在当日批次 / 拼卷 / 「没做」里处理过这道题（{stageLabel(rec.stage)} · 下次 {due.slice(5)}）。
          同一题一天只推一次曲线，明天到期后再复盘。
        </div>
      ) : (
        scoreBox
      )}
    </Card>
  )
}

