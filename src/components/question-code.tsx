'use client'

import { CodeBlock } from '@/components/code-block'
import type { CodeBlockData } from '@/data/types'
import { cn } from '@/lib/utils'

/**
 * 题目代码区：单段用 code，多段用 codeBlocks。
 * 两段并排（如 P1/P2），三段竖排：弹窗最大宽度只有 512px，三栏会把
 * 每栏压到 140px 左右导致代码换行/横向溢出。
 */
export function QuestionCode({
  code,
  blocks,
}: {
  code?: CodeBlockData
  blocks?: CodeBlockData[]
}) {
  const list = blocks?.length ? blocks : code ? [code] : []
  if (list.length === 0) return null
  if (list.length === 1) {
    return <CodeBlock code={list[0].text} lang={list[0].lang} title={list[0].title} />
  }
  return (
    <div
      className={cn(
        'grid grid-cols-1 gap-3',
        list.length === 2 && 'md:grid-cols-2',
      )}
    >
      {list.map((block, i) => (
        <CodeBlock
          key={`${block.title ?? block.lang}-${i}`}
          code={block.text}
          lang={block.lang}
          title={block.title}
        />
      ))}
    </div>
  )
}
