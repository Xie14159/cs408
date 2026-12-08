#!/usr/bin/env node
/**
 * 题库文本体检：拦截 PDF 抽取残留的 \r / \n 字面量、裸 CR，以及代码块里的换行异常。
 * 只读，不改数据。npm run check:questions
 *
 * 说明：题库文件之间有本地 import（如 y2026-c.ts 汇总 y2026-c1/c2），
 * 所以这里带一个最小的 TS 模块加载器，按相对路径递归转译，避免聚合文件
 * 因 require 返回空对象而报 “not iterable”。同一对象只检查一次。
 */
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'

const dir = path.resolve('src/data/questions')
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ts'))

const moduleCache = new Map()

function loadModule(filePath) {
  const abs = path.resolve(filePath)
  const cached = moduleCache.get(abs)
  if (cached) return cached.exports

  const source = fs.readFileSync(abs, 'utf8')
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 },
  }).outputText

  const sandboxModule = { exports: {} }
  moduleCache.set(abs, sandboxModule)

  const localRequire = (specifier) => {
    if (!specifier.startsWith('.')) return {}
    let target = path.resolve(path.dirname(abs), specifier)
    if (!target.endsWith('.ts')) target += '.ts'
    if (!fs.existsSync(target)) return {}
    return loadModule(target)
  }

  vm.runInNewContext(js, {
    module: sandboxModule,
    exports: sandboxModule.exports,
    require: localRequire,
  })
  return sandboxModule.exports
}

const questions = []
const seen = new Set()
for (const file of files) {
  const exportsObj = loadModule(path.join(dir, file))
  for (const value of Object.values(exportsObj)) {
    if (!Array.isArray(value)) continue
    for (const q of value) {
      // 聚合文件会展开子文件的同一批对象，按引用去重即可
      if (seen.has(q)) continue
      seen.add(q)
      questions.push(q)
    }
  }
}

/** 去掉字符串字面量，避免把 printf("%d\n") 里的合法 \n 误判 */
function stripQuoted(text) {
  return text.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""')
}

function checkText(label, text, issues, id) {
  if (typeof text !== 'string') return
  if (text.includes('\\r')) issues.push(`${id} ${label}: 含字面量 \\r`)
  if (text.includes('\r')) issues.push(`${id} ${label}: 含裸 CR`)
  if (stripQuoted(text).includes('\\n')) issues.push(`${id} ${label}: 含字面量 \\n`)
}

const issues = []
for (const q of questions) {
  checkText('question', q.question, issues, q.id)
  checkText('explanation', q.explanation, issues, q.id)
  checkText('answerText', q.answerText, issues, q.id)
  for (const opt of q.options ?? []) checkText('option', opt, issues, q.id)
  if (q.code) {
    checkText('code.text', q.code.text, issues, q.id)
    if (q.code.text.includes('\r')) issues.push(`${q.id} code.text: 含裸 CR`)
    if (/^\s*\.{5,}\s*$/m.test(q.code.text)) issues.push(`${q.id} code.text: 含 PDF 残留省略行 .....`)
  }
  for (const block of q.codeBlocks ?? []) {
    checkText('codeBlocks.text', block.text, issues, q.id)
    if (block.text.includes('\r')) issues.push(`${q.id} codeBlocks.text: 含裸 CR`)
    if (/^\s*\.{5,}\s*$/m.test(block.text)) issues.push(`${q.id} codeBlocks.text: 含 PDF 残留省略行 .....`)
  }
}

if (issues.length) {
  console.error(`[check-question-text] ${questions.length} 道题，发现 ${issues.length} 处问题：`)
  for (const issue of issues) console.error(' - ' + issue)
  process.exit(1)
}

console.log(`[check-question-text] OK：${questions.length} 道题，未发现转义残留`)
