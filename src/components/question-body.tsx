'use client'

import * as React from 'react'
import { createPortal } from 'react-dom'
import { Check, Eye, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { RichText } from '@/components/rich-text'
import { QuestionCode } from '@/components/question-code'
import { letterOf, TYPE_LABEL } from '@/data/types'
import { explanationFigureFor, figureFor } from '@/data/figures'
import type { Question } from '@/data/types'
import { VisualPlayer } from '@/components/visuals/visual-player'
import { SolutionTemplate } from '@/components/solution-template'
import { QuestionFavNote } from '@/components/fav-note'
import { useProgress } from '@/lib/store'
import { cn } from '@/lib/utils'

interface QuestionBodyProps {
  q: Question
  /** 练习模式：选择后立即判定并记录；复盘模式：直接展示答案；浏览模式：只显示题干与选项，不判分也不给答案；自测模式：可点选项当场判对错，但不写记录 */
  mode?: 'practice' | 'review' | 'browse' | 'quiz'
  /** 复盘模式：用户当时的选择 */
  reviewSelected?: string
  /** 练习模式下作答完成后的回调 */
  onAnswered?: (result: 'correct' | 'wrong') => void
  /** 外部受控选择（键盘操作时由父组件传入），单选题 */
  externalSelected?: string
  /** 自定义提交处理器：传入后替代默认 submitAnswer，用于错题本等需要自定义记忆曲线回写的场景 */
  onSubmit?: (qid: string, correct: boolean, letter?: string) => void
  /** 自定义「已掌握」处理器：传入后替代默认 masterQuestion（错题本需要同时把卡片移出当前列表） */
  onMastered?: (qid: string) => void
  /** 综合题首次点「查看参考答案」时回调；每日错题用它记 peek，避免绕过「看答案不推进」 */
  onReveal?: () => void
  /** 锁定综合题自评：已按 peek 处理时不再让用户补一个「做对」把本次洗成 got */
  selfEvalLocked?: boolean
  /**
   * 隐藏综合题的「做对/做错/已掌握」自评区。
   * 大题复盘子模式用分数框接管判分，自评按钮必须让位，否则同一题会被推两次曲线。
   */
  hideSelfEval?: boolean
}

const LETTER_CLASS = 'flex h-7 w-7 shrink-0 items-center justify-center rounded-md border font-mono text-sm font-semibold'

export function QuestionBody({
  q,
  mode = 'practice',
  reviewSelected,
  onAnswered,
  externalSelected,
  onSubmit,
  onMastered,
  onReveal,
  selfEvalLocked = false,
  hideSelfEval = false,
}: QuestionBodyProps) {
  const submitAnswer = useProgress((s) => s.submitAnswer)
  const masterQuestion = useProgress((s) => s.masterQuestion)
  const hasRecord = useProgress((s) => !!s.records[q.id])
  const [selected, setSelected] = React.useState<string | null>(null)
  const [revealed, setRevealed] = React.useState(false)
  const [selfMarked, setSelfMarked] = React.useState<'correct' | 'wrong' | 'mastered' | null>(null)

  // 切换题目时重置本地状态
  React.useEffect(() => {
    setSelected(null)
    setRevealed(false)
    setSelfMarked(null)
  }, [q.id])

  const practiceLike = mode === 'practice' || mode === 'quiz'
  const [zoomed, setZoomed] = React.useState(false)
  const [zoomSrc, setZoomSrc] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (!zoomed) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setZoomed(false)
        setZoomSrc(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
    }
  }, [zoomed])
  const answered = mode === 'review' ? true : mode === 'browse' ? false : selected !== null || externalSelected != null
  const current = mode === 'review' ? reviewSelected ?? null : externalSelected ?? selected

  const pick = (letter: string) => {
    if (mode === 'review' || mode === 'browse' || selected !== null) return
    setSelected(letter)
    if (mode === 'practice') {
      const result = letter === q.answer ? 'correct' : 'wrong'
      if (onSubmit) {
        onSubmit(q.id, result === 'correct', letter)
      } else {
        submitAnswer(q.id, result)
      }
      onAnswered?.(result)
    }
  }

  const correctLetter = q.type === 'single' ? q.answer : undefined
  const isCorrect = mode === 'review' ? reviewSelected === correctLetter : selected === correctLetter
  /** 题干引用原卷图形、但题库只保留了文字条件时的显式提示，避免学生对着“如图”找不到图 */
  const missingFigure = q.type === 'application' && /原题带图|缺少图形/.test(q.explanation ?? '')
  const questionFigure = figureFor(q.id)
  const explanationFigure = explanationFigureFor(q.id)

  const openZoom = (src: string) => {
    setZoomSrc(src)
    setZoomed(true)
  }

  return (
    <div className="flex flex-col gap-4">
      {/* 自测模式下把判定结果播报给读屏器（视觉上的对错标记对 SR 不可见） */}
      {mode === 'quiz' && selected !== null && (
        <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
          {selected === correctLetter ? '回答正确' : '回答错误，正确答案是 ' + correctLetter}
        </div>
      )}
      {/* 题干 */}
      <RichText text={q.question} className="text-[15px] font-medium" />
      <QuestionCode code={q.code} blocks={q.codeBlocks} />

      {/* 原卷配图：题库文字里只有"如图"，图从原卷裁下来放在 public/figures/ */}
      {questionFigure ? (
        <figure className="overflow-hidden rounded-lg border bg-white p-2">
          <button
            type="button"
            onClick={() => openZoom(questionFigure)}
            className="block w-full cursor-zoom-in"
            aria-label="放大查看原题配图"
          >
            <img
              src={questionFigure}
              alt="原题配图"
              loading="lazy"
              className="mx-auto block max-h-[70vh] w-auto max-w-full"
            />
          </button>
          <figcaption className="mt-1 text-center text-[11px] text-muted-foreground">
            原题配图（点击放大，Esc 或点右上角关闭）
          </figcaption>
        </figure>
      ) : missingFigure ? (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
          原卷配图未随题库收录，请对照纸质真题查看图形；本题文字条件完整，可直接作答。
        </div>
      ) : null}

      {/* 单选题选项 */}
      {q.type === 'single' && q.options && (
        <div className="flex flex-col gap-2" role="listbox" aria-label="选项">
          {q.options.map((opt, i) => {
            const letter = letterOf(i)
            const isPicked = current === letter
            const showCorrect = answered && letter === correctLetter
            const showWrong = answered && isPicked && letter !== correctLetter
            return (
              <button
                key={letter}
                type="button"
                role="option"
                data-option={`${q.id}-${letter}`}
                onClick={() => pick(letter)}
                disabled={answered || mode === 'review' || mode === 'browse'}
                aria-selected={isPicked}
                className={cn(
                  'flex items-start gap-3 rounded-lg border p-3 text-left text-sm outline-none transition-all',
                  'hover:border-primary/50 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring',
                  (answered || mode === 'review' || mode === 'browse') && 'cursor-default',
                  !answered && practiceLike && 'cursor-pointer',
                  showCorrect && 'border-emerald-500 bg-emerald-500/10',
                  showWrong && 'border-rose-500 bg-rose-500/10',
                  !showCorrect && !showWrong && 'border-border',
                  isPicked && !showCorrect && !showWrong && 'border-primary bg-accent/40',
                )}
              >
                <span
                  className={cn(
                    LETTER_CLASS,
                    'bg-card text-muted-foreground',
                    showCorrect && 'border-emerald-500 bg-emerald-500 text-white',
                    showWrong && 'border-rose-500 bg-rose-500 text-white',
                    isPicked && !showCorrect && !showWrong && 'border-primary text-primary',
                  )}
                >
                  {letter}
                </span>
                <span className="flex-1 leading-relaxed">{opt}</span>
                {showCorrect && (
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500 text-white">
                    <Check className="h-3 w-3" />
                  </span>
                )}
                {showWrong && (
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-rose-500 text-white">
                    <X className="h-3 w-3" />
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}

      {/* 综合题：查看参考答案（practice模式下自评按钮常驻，不需要先看答案） */}
      {q.type === 'application' && practiceLike && !revealed && (
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setRevealed(true)
            onReveal?.()
          }}
          className="gap-2 self-start"
        >
          <Eye className="h-4 w-4" />
          查看{TYPE_LABEL.application}参考答案
        </Button>
      )}

      {/* practice/review模式下：自评按钮常驻，不依赖revealed；做对/做错记这一次，已掌握直接归档 */}
      {q.type === 'application' && (mode === 'practice' || mode === 'review') && !hideSelfEval && !selfMarked && !selfEvalLocked && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">自评：</span>
          <Button
            type="button"
            size="sm"
            className="bg-emerald-600 hover:bg-emerald-700"
            onClick={() => {
              if (onSubmit) onSubmit(q.id, true)
              else submitAnswer(q.id, 'correct')
              setSelfMarked('correct')
              onAnswered?.('correct')
            }}
          >
            做对
          </Button>
          <Button
            type="button"
            size="sm"
            variant="destructive"
            onClick={() => {
              if (onSubmit) onSubmit(q.id, false)
              else submitAnswer(q.id, 'wrong')
              setSelfMarked('wrong')
              onAnswered?.('wrong')
            }}
          >
            做错
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="border-muted-foreground/30 text-muted-foreground hover:text-foreground"
            onClick={() => {
              if (onMastered) onMastered(q.id)
              else masterQuestion(q.id)
              setSelfMarked('mastered')
              onAnswered?.('correct')
            }}
            title="不再安排复习，直接从复习池归档"
          >
            已掌握
          </Button>
        </div>
      )}
      {q.type === 'application' && (mode === 'practice' || mode === 'review') && !hideSelfEval && selfEvalLocked && !selfMarked && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 font-mono text-xs text-amber-700 dark:text-amber-300">
          已看参考答案，本题按「看了解析」处理：不推进阶段，明天原样再来。本次不再自评。
        </p>
      )}
      {q.type === 'application' && (mode === 'practice' || mode === 'review') && !hideSelfEval && selfMarked && (
        <p className="font-mono text-xs text-muted-foreground">
          已记录：
          {selfMarked === 'correct' && '✓ 做对'}
          {selfMarked === 'wrong' && '✗ 做错，已加入错题本'}
          {selfMarked === 'mastered' && '✓ 已掌握，已移出复习池'}
        </p>
      )}

      {/* practice模式下revealed后展开答案区域；review模式直接展示答案 */}
      {(q.type === 'application' && ((mode === 'practice' && revealed) || mode === 'review')) && (
        <div className="flex flex-col gap-3">
          <div className="rounded-lg border border-primary/30 bg-primary/5 p-4">
            <p className="mb-2 font-mono text-xs font-semibold text-primary">✦ 参考答案</p>
            <RichText text={q.answerText ?? ''} className="text-sm" />
          </div>
          {q.explanation && q.explanation !== '参考解答见「参考答案」。' && !missingFigure && (
            <div className="rounded-lg border border-border bg-muted/30 p-4">
              <p className="mb-2 font-mono text-xs font-semibold text-muted-foreground">✦ 解析</p>
              <RichText text={q.explanation} className="text-sm" />
            </div>
          )}
        </div>
      )}

      {/* 逐选项讲解（模拟卷 / 精选题库） */}
      {q.type === 'single' && answered && q.optionExplanations && q.optionExplanations.length > 0 && (
        <div className="rounded-xl border border-primary/25 bg-card/70 p-4" data-option-explanations>
          <p className="mb-3 font-mono text-xs font-bold text-primary">◆ 逐项解析 · 每个选项为什么对 / 错</p>
          <div className="flex flex-col gap-2">
            {q.optionExplanations.map((exp, i) => {
              if (!exp) return null
              const letter = letterOf(i)
              const correct = letter === q.answer
              return (
                <div
                  key={letter}
                  className={cn(
                    'flex items-start gap-3 rounded-lg border p-3 text-sm leading-relaxed',
                    correct
                      ? 'border-emerald-500/50 bg-emerald-500/[0.08]'
                      : 'border-border bg-muted/30',
                  )}
                >
                  <span
                    className={cn(
                      LETTER_CLASS,
                      'shrink-0',
                      correct
                        ? 'border-emerald-500 bg-emerald-500 text-white'
                        : 'bg-card text-muted-foreground',
                    )}
                  >
                    {letter}
                  </span>
                  <span className="flex-1 text-foreground/85">{exp}</span>
                  {correct && (
                    <span className="shrink-0 font-mono text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                      ✓ 正确答案
                    </span>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* 通用解题模板：这一类题的固定解法（单选答完 / 综合题看答案后显示） */}
      {q.templateId && (answered || (q.type === 'application' && revealed)) && (
        <SolutionTemplate id={q.templateId} />
      )}

      {/* 动画 / 图示讲解 */}
      {q.visual && (answered || mode === 'review' || q.type === 'application') && (
        <VisualPlayer spec={q.visual} />
      )}

      {/* 判定与解析 */}
      {q.type === 'single' && answered && (
        <div
          className={cn(
            'rounded-lg border p-4',
            (mode === 'review' ? isCorrect : selected === correctLetter)
              ? 'border-emerald-500/40 bg-emerald-500/5'
              : 'border-rose-500/40 bg-rose-500/5',
          )}
        >
          <p className="mb-1 font-mono text-xs font-semibold">
            {mode === 'review' ? (
              <span className={isCorrect ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                你的答案：{reviewSelected ?? '未作'} {isCorrect ? '✓ 正确' : '✗ 错误'} · 正确答案：{correctLetter}
              </span>
            ) : selected === correctLetter ? (
              <span className="text-emerald-600 dark:text-emerald-400">✓ 回答正确</span>
            ) : (
              <span className="text-rose-600 dark:text-rose-400">
                ✗ 回答错误，正确答案是 {correctLetter}
              </span>
            )}
          </p>
          <RichText text={q.explanation} className="text-sm text-foreground/85" />
          {explanationFigure && (
            <figure className="mt-3 overflow-hidden rounded-lg border bg-white p-2">
              <button
                type="button"
                onClick={() => openZoom(explanationFigure)}
                className="block w-full cursor-zoom-in"
                aria-label="放大查看解析配图"
              >
                <img
                  src={explanationFigure}
                  alt="解析配图"
                  loading="lazy"
                  className="mx-auto block max-h-[70vh] w-auto max-w-full"
                />
              </button>
              <figcaption className="mt-1 text-center text-[11px] text-muted-foreground">
                解析配图（点击放大，Esc 或点右上角关闭）
              </figcaption>
            </figure>
          )}
        </div>
      )}

      {/* 复盘模式下综合题直接展示解析 */}
      {q.type === 'application' && mode === 'review' && (
        <div className="rounded-lg border bg-muted/40 p-4">
          <p className="mb-1 font-mono text-xs font-semibold text-primary">✦ 解析</p>
          <RichText text={q.explanation} className="text-sm text-foreground/85" />
        </div>
      )}

      {/* 练习模式下综合题自评后的解析 */}
      {q.type === 'application' && practiceLike && revealed && (
        <div className="rounded-lg border bg-muted/40 p-4">
          <p className="mb-1 font-mono text-xs font-semibold text-primary">✦ 解析</p>
          <RichText text={q.explanation} className="text-sm text-foreground/85" />
        </div>
      )}

      {/* 收藏 + 备注（作答后 / 复盘模式 / 综合题 / 曾做过均展示） */}
      {(answered || mode === 'review' || q.type === 'application' || hasRecord) && (
        <QuestionFavNote qid={q.id} />
      )}

      {/* 原题配图灯箱：portal 到 body，避免被卡片的 transform/contain 约束成小框 */}
      {zoomed &&
        zoomSrc &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="配图放大查看"
            className="fixed inset-0 z-[100] flex flex-col bg-black/85"
            onClick={() => { setZoomed(false); setZoomSrc(null) }}
          >
            {/* 顶部工具条：关闭按钮不压图片，也不随图片滚动 */}
            <div className="flex h-14 shrink-0 items-center justify-between px-4">
              <span className="font-mono text-xs text-white/70">{q.id} · 配图</span>
              <div className="flex items-center gap-3">
                <span className="hidden text-xs text-white/50 sm:inline">Esc 或点背景关闭</span>
                <button
                  type="button"
                  aria-label="关闭"
                  onClick={(e) => {
                    e.stopPropagation()
                    setZoomed(false)
                    setZoomSrc(null)
                  }}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-black shadow-lg transition hover:bg-white/90"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            {/* 图片区：可滚动，图按可视区域等比缩放 */}
            <div className="min-h-0 flex-1 overflow-auto p-4 pt-0">
              <div className="grid min-h-full place-items-center">
                <img
                  src={zoomSrc}
                  alt="配图"
                  onClick={(e) => e.stopPropagation()}
                  className="max-w-full rounded bg-white object-contain shadow-2xl"
                  style={{ maxHeight: 'calc(100vh - 7rem)' }}
                />
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
