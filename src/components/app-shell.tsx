'use client'

import * as React from 'react'
import { Github, Menu, Terminal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { ReadingProgress } from '@/components/reading-progress'
import { WrongbookAutoSync } from '@/components/wrongbook-auto-sync'
import { ThemeToggle } from '@/components/theme-toggle'
import { AuthMenu } from '@/components/auth-menu'
import { ShutdownButton } from '@/components/shutdown-button'
import { useSyncBridge } from '@/lib/use-auth'
import dynamic from 'next/dynamic'
import type { ViewId } from '@/lib/store'
import { useUI, useProgress } from '@/lib/store'
import { ALL_QUESTIONS, isBankReady, loadBank } from '@/data'
import { cn } from '@/lib/utils'
const viewLoading = () => (
  <div className="flex items-center justify-center py-24 font-mono text-xs text-muted-foreground">
    $ loading view ...
  </div>
)
const HomeView = dynamic(() => import('@/components/views/home-view').then((m) => m.HomeView), {
  loading: viewLoading,
})
const QuestionsView = dynamic(
  () => import('@/components/views/questions-view').then((m) => m.QuestionsView),
  { loading: viewLoading },
)
const PracticeView = dynamic(
  () => import('@/components/views/practice-view').then((m) => m.PracticeView),
  { loading: viewLoading },
)
const ExamView = dynamic(() => import('@/components/views/exam-view').then((m) => m.ExamView), {
  loading: viewLoading,
})
const WrongBookView = dynamic(
  () => import('@/components/views/wrong-book-view').then((m) => m.WrongBookView),
  { loading: viewLoading },
)
const FavoritesView = dynamic(
  () => import('@/components/views/favorites-view').then((m) => m.FavoritesView),
  { loading: viewLoading },
)
const NotesView = dynamic(() => import('@/components/views/notes-view').then((m) => m.NotesView), {
  loading: viewLoading,
})
const StatsView = dynamic(() => import('@/components/views/stats-view').then((m) => m.StatsView), {
  loading: viewLoading,
})
const AboutView = dynamic(() => import('@/components/views/about-view').then((m) => m.AboutView), {
  loading: viewLoading,
})
const DailyView = dynamic(() => import('@/components/views/daily-view').then((m) => m.DailyView), {
  loading: viewLoading,
})

const NAV: Array<{ id: ViewId; label: string }> = [
  { id: 'home', label: '首页' },
  { id: 'questions', label: '题库' },
  { id: 'practice', label: '刷题训练' },
  { id: 'exam', label: '模拟考试' },
  { id: 'wrong', label: '错题本' },
  { id: 'daily', label: '每日错题' },
  { id: 'favorites', label: '收藏夹' },
  { id: 'notes', label: '经验笔记' },
  { id: 'stats', label: '数据统计' },
  { id: 'about', label: '关于' },
]

const VIEW_TITLES: Record<ViewId, string> = {
  home: '首页',
  questions: '题库 · 真题 + 精选 + 模拟卷',
  practice: '刷题训练',
  exam: '模拟考试',
  wrong: '错题本',
  daily: '每日错题 · 艾宾浩斯抗遗忘',
  favorites: '收藏夹',
  notes: '经验笔记',
  stats: '数据统计',
  about: '关于',
}

/** 单页应用外壳：hash 路由 + 页头页脚 + 顶部阅读进度条 */
export function AppShell() {
  const view = useUI((s) => s.view)
  const wrongYear = useUI((s) => s.wrongYear)
  const setView = useUI((s) => s.setView)
  const openWrongYear = useUI((s) => s.openWrongYear)
  const [menuOpen, setMenuOpen] = React.useState(false)

  // 账号初始化 + 云同步桥（登录状态下进度变化防抖推送）
  useSyncBridge()

  // 题库是 ~2.6 MB 的静态数据，不阻塞首屏：先画出外壳，空闲时再灌进来。
  // 三态：loading（骨架）→ ready（渲染全部视图）/ error（可重试）。
  const [bankStatus, setBankStatus] = React.useState<'loading' | 'ready' | 'error'>(
    isBankReady() ? 'ready' : 'loading',
  )
  const [reloadKey, setReloadKey] = React.useState(0)
  React.useEffect(() => {
    if (isBankReady()) {
      // 题库已就绪（例如热更新后模块仍在）：顺手对齐历史评分满分
      useProgress.getState().reconcileAppScoreMax()
      // 已经在初始化时就绪（例如热更新后模块仍在），无需任何 setState
      if (bankStatus !== 'ready') setBankStatus('ready')
      return
    }
    let alive = true
    const run = () => {
      loadBank()
        .then(() => {
          // 题库是 lazy 加载的，ALL_MAP 在首屏时为空；
          // 必须等它灌入后再对齐 history appScores 的 max/score（只改展示口径，不碰 sched）。
          useProgress.getState().reconcileAppScoreMax()
          if (alive) setBankStatus('ready')
        })
        .catch((err) => {
          // 动态 chunk 拉取失败（弱网 / 缓存损坏 / 部署换了 hash）：给出可重试的兜底，不要停在骨架屏
          console.error('[bank] 题库加载失败', err)
          if (alive) setBankStatus('error')
        })
    }
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
    const hasIdle = typeof w.requestIdleCallback === 'function'
    const id = hasIdle ? w.requestIdleCallback!(run, { timeout: 3000 }) : window.setTimeout(run, 0)
    return () => {
      alive = false
      if (hasIdle) w.cancelIdleCallback?.(id)
      else window.clearTimeout(id)
    }
  }, [reloadKey, bankStatus])

  // 高频视图空闲预取：只预取首页/题库/刷题训练，低频视图保持按需，
  // 避免把 dynamic 拆包的收益又还回去（首次切换不必再等 chunk）。
  React.useEffect(() => {
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
    const prefetch = () => {
      void import('@/components/views/home-view')
      void import('@/components/views/questions-view')
      void import('@/components/views/practice-view')
    }
    const hasIdle = typeof w.requestIdleCallback === 'function'
    const id = hasIdle
      ? w.requestIdleCallback!(prefetch, { timeout: 2000 })
      : window.setTimeout(prefetch, 800)
    return () => {
      if (hasIdle) w.cancelIdleCallback?.(id)
      else window.clearTimeout(id)
    }
  }, [])

  // 一次性把外部错题本（不会 / 不熟）并入错题本与记忆曲线；标记写在 localStorage，只跑一次
  const externalImportedAt = useProgress((s) => s.externalImportedAt)
  const importExternalWrong = useProgress((s) => s.importExternalWrong)
  React.useEffect(() => {
    if (externalImportedAt || bankStatus !== 'ready') return
    importExternalWrong()
  }, [externalImportedAt, importExternalWrong, bankStatus])

  // hash <-> view 双向同步（错题本支持 #wrong/<年份> 子页）
  React.useEffect(() => {
    const fromHash = () => {
      const h = window.location.hash.replace('#', '')
      const m = /^wrong\/(\d{4})$/.exec(h)
      if (m) {
        openWrongYear(Number(m[1]))
        return
      }
      if (NAV.some((n) => n.id === h)) {
        openWrongYear(null)
        setView(h as ViewId)
        return
      }
      // 非空但认不出来的片段（手改地址、旧链接）：回首页，别让地址栏和视图长期不一致
      if (h) {
        openWrongYear(null)
        setView('home')
      }
    }
    fromHash()
    window.addEventListener('hashchange', fromHash)
    // 后退/前进时片段变化走的是 popstate，不监听就回不到列表
    window.addEventListener('popstate', fromHash)
    return () => {
      window.removeEventListener('hashchange', fromHash)
      window.removeEventListener('popstate', fromHash)
    }
  }, [setView, openWrongYear])

  const prevView = React.useRef(view)
  React.useEffect(() => {
    const wantHash = view === 'wrong' && wrongYear !== null ? `#wrong/${wrongYear}` : `#${view}`
    if (prevView.current !== view) {
      window.scrollTo({ top: 0 })
      document.title = `408Lab · ${VIEW_TITLES[view]}`
      prevView.current = view
    }
    if (window.location.hash !== wantHash) {
      window.history.replaceState(null, '', wantHash)
    }
  }, [view, wrongYear])

  // 切视图可能是一次几百项的重渲染（题库/错题本）。用 startTransition 把它降级为
  // 「可中断的后台更新」：点击当帧就能响应，滚动/输入不会被这次渲染卡住。
  const go = (v: ViewId) => {
    setMenuOpen(false)
    React.startTransition(() => {
      openWrongYear(null)
      setView(v)
    })
  }

  return (
    <div className="flex min-h-screen flex-col">
      <ReadingProgress />

      {/* ================= 页头 ================= */}
      <header className="sticky top-0 z-50 border-b bg-background/95">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-3 px-4">
          <button
            type="button"
            onClick={() => go('home')}
            className="flex items-center gap-2 font-mono text-sm font-bold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="回到首页"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Terminal className="h-4 w-4" />
            </span>
            <span>
              ~/408<span className="text-primary">Lab</span>
            </span>
          </button>

          {/* 桌面导航 */}
          <nav className="ml-4 hidden items-center gap-1 md:flex" aria-label="主导航">
            {NAV.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => go(n.id)}
                aria-current={view === n.id ? 'page' : undefined}
                className={cn(
                  'rounded-md px-2.5 py-1.5 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                  view === n.id
                    ? 'font-medium text-foreground after:absolute'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {view === n.id && (
                  <span className="mr-1 font-mono text-[10px] text-primary">▸</span>
                )}
                {n.label}
              </button>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            <AuthMenu />
            <a
              href="https://github.com/Xie14159/cs408"
              target="_blank"
              rel="noreferrer"
              aria-label="GitHub 仓库"
              className="hidden h-9 w-9 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring sm:flex"
            >
              <Github className="h-4 w-4" />
            </a>
            <ShutdownButton />
            <ThemeToggle />

            {/* 移动端菜单 */}
            <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
              <SheetTrigger asChild>
                <Button variant="outline" size="icon" className="md:hidden" aria-label="打开菜单">
                  <Menu className="h-4 w-4" />
                </Button>
              </SheetTrigger>
              <SheetContent side="right" className="w-64">
                <SheetHeader>
                  <SheetTitle className="flex items-center gap-2 font-mono">
                    <Terminal className="h-4 w-4 text-primary" /> ~/408Lab
                  </SheetTitle>
                </SheetHeader>
                <nav className="mt-2 flex flex-col gap-1 px-4" aria-label="移动端导航">
                  {NAV.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => go(n.id)}
                      aria-current={view === n.id ? 'page' : undefined}
                      className={cn(
                        'rounded-lg px-3 py-2.5 text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                        view === n.id
                          ? 'bg-accent font-medium text-accent-foreground'
                          : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                      )}
                    >
                      {n.label}
                    </button>
                  ))}
                </nav>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </header>

      {/* ================= 主体 ================= */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 md:py-14">
        {/* 任何页面判分都会把错题同步到 exports/，不依赖错题本是否打开 */}
        <WrongbookAutoSync />
        {bankStatus === 'ready' ? (
          <>
            {view === 'home' && <HomeView />}
            {view === 'questions' && <QuestionsView />}
            {view === 'practice' && <PracticeView />}
            {view === 'exam' && <ExamView />}
            {view === 'wrong' && <WrongBookView />}
            {view === 'daily' && <DailyView />}
            {view === 'favorites' && <FavoritesView />}
            {view === 'notes' && <NotesView />}
            {view === 'stats' && <StatsView />}
            {view === 'about' && <AboutView />}
          </>
        ) : bankStatus === 'error' ? (
          <div className="flex flex-col items-center gap-4 py-28 text-center">
            <p className="font-mono text-xs text-muted-foreground">
              $ load question bank ... <span className="text-destructive">failed</span>
            </p>
            <p className="text-sm text-muted-foreground">
              题库没能加载出来，通常是网络中断或缓存过期。点下面重试。
            </p>
            <button
              type="button"
              onClick={() => {
                setBankStatus('loading')
                setReloadKey((k) => k + 1)
              }}
              className="rounded-lg border border-primary/30 bg-primary/10 px-4 py-2 text-sm font-medium text-primary transition hover:bg-primary/20"
            >
              重新加载题库
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-4 py-28 text-center">
            <div className="h-9 w-9 animate-spin rounded-full border-2 border-primary/20 border-t-primary" />
            <p className="font-mono text-xs text-muted-foreground">
              $ loading question bank ...
            </p>
          </div>
        )}
      </main>

      {/* ================= 页脚（粘底） ================= */}
      <footer className="mt-auto border-t bg-card/40">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="font-mono text-xs text-muted-foreground">
              <span className="text-primary">$</span> echo "考研加油" && ./ship --offer
            </p>
            <p className="font-mono text-[11px] text-muted-foreground/70">
              {ALL_QUESTIONS.length || 1589} 道题 · 真题 2009–2025 · 登录后记录云端同步
            </p>
          </div>
          <p className="text-[11px] leading-relaxed text-muted-foreground/60">
            408Lab · 题库依据 2009–2026 年全国硕士研究生招生考试计算机学科专业基础综合（408）真题整理，
            含图题目已文本化改编，仅供个人备考学习。
          </p>
        </div>
      </footer>
    </div>
  )
}
