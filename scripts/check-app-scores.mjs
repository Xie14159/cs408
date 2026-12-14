#!/usr/bin/env node
/**
 * 校验 408Lab 题库综合应用题的分值是否与官方试卷一致。
 *
 * 背景：`score` 同时是卡片“满分”、评分输入上限、按比例判档的分母。
 * 只校验“每年之和=70”挡不住同年内互换（2012、2025 就是这样漏掉的），
 * 所以这里用 scripts/official-app-scores.json 逐题比对。
 */
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const dataDir = path.join(root, 'src', 'data', 'questions')
const official = JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'official-app-scores.json'), 'utf8'))

const files = fs.readdirSync(dataDir).filter((f) => /^y\d{4}-a\.ts$/.test(f)).sort()
const errors = []
let checked = 0

for (const file of files) {
  const year = Number(file.match(/^y(\d{4})/)?.[1])
  const text = fs.readFileSync(path.join(dataDir, file), 'utf8')
  const idRe = /id['"]?\s*:\s*['"](q-(\d{4})-(\d+))['"]/g
  const starts = [...text.matchAll(idRe)]
  for (let i = 0; i < starts.length; i += 1) {
    const m = starts[i]
    const qid = m[1]
    const no = Number(m[3])
    const block = text.slice(m.index, i + 1 < starts.length ? starts[i + 1].index : text.length)
    if (!/type['"]?\s*:\s*['"]application['"]/.test(block)) continue
    const sm = block.match(/score['"]?\s*:\s*(\d+(?:\.\d+)?)/)
    if (!sm) {
      errors.push(`${qid}: 缺少 score`)
      continue
    }
    const actual = Number(sm[1])
    const expected = official[String(year)]?.[String(no)]
    checked += 1
    if (expected === undefined) {
      errors.push(`${qid}: official-app-scores.json 没有 ${year} 年第 ${no} 题`)
      continue
    }
    if (actual !== expected) {
      errors.push(`${qid}: 题库 ${actual} 分，官方 ${expected} 分`)
    }
  }
}

for (const [year, rows] of Object.entries(official)) {
  const sum = Object.values(rows).reduce((a, b) => a + b, 0)
  if (sum !== 70) errors.push(`${year} 年官方分值之和 ${sum}，应为 70`)
}

if (errors.length) {
  console.error(`[check:scores] 发现 ${errors.length} 个错误：`)
  for (const e of errors) console.error(`  - ${e}`)
  process.exit(1)
}
console.log(`[check:scores] 通过：${checked} 道综合应用题逐题与官方一致，18 年每年 70 分。`)
