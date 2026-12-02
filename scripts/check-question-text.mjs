#!/usr/bin/env node
/**
 * 题库文本体检：拦截 PDF 抽取残留的 \r / \n 字面量、裸 CR，以及代码块里的换行异常。
 * 只读，不改数据。npm run check:questions
 */
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'

const dir = path.resolve('src/data/questions')
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ts'))
const questions = []

for (const file of files) {
  const source = fs.readFileSync(path.join(dir, file), 'utf8')
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 },
  }).outputText
  const sandboxModule = { exports: {} }
  vm.runInNewContext(js, {
    module: sandboxModule,
    exports: sandboxModule.exports,
    require: () => ({}),
  })
  for (const value of Object.values(sandboxModule.exports)) {
    if (Array.isArray(value)) questions.push(...value)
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
