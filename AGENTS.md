# 408LAB（D:\考研备考\408\zhenti）— Codex 项目指引

## 项目概览
- 考研 408 刷题站：Next.js（App Router，单路由 SPA + hash 视图）+ React + TypeScript + Tailwind + Zustand + Prisma/SQLite，具体版本以 package.json 为准。
- 数据在 src/data/：questions（2009–2026 真题）、mocks（10 套模拟卷）、curated（四科精选题）、notes（经验笔记）；均为 TS 强类型内联数据，改动后跑 npm run check:questions 验证题干文本未被破坏。
- 用户用它刷 408 真题、记错题和进度（http://localhost:3000）。
- 本项目用 Node / npm，不需要 Python 或 .venv。

## 构建与启动（必须遵守）
- 构建：npm run build（= next build + node scripts/postbuild.mjs，postbuild 把 .next/static、public 复制进 .next/standalone；不要绕过、不要手写复制）。
- 生产启动必须走 node scripts/serve.mjs（npm start / npm run restart 同），不能直接 node server.js（没走 serve.mjs 会缺静态资源：/_next/static 404、页面裸 HTML）。
- 改完代码的固定顺序（= 本项目的完整验证步骤）：先跑「校验」节的必跑项（npm run lint；改 questions 时加 npm run check:questions；改分数逻辑时加 npm run check:scores）→ 构建 → npm run restart 重启 3000 → 访问 http://localhost:3000 确认正常 → 再按全局规则 commit / push；构建或启动失败就停下汇报，不要带病提交。
- 页面正常判定：Invoke-WebRequest http://localhost:3000 返回 200；从首页 HTML 用正则提取首个 /_next/static/... 路径，再 Invoke-WebRequest 该路径确认返回 200。
- 环境变量 NODE_ENV=production、PORT=3000、HTTPS=false、DATABASE_URL=file:D:/考研备考/408/zhenti/db/custom.db 由 start.ps1 / scripts/serve.mjs 注入，无需手动设置。若需单独执行 prisma 命令，先在 PowerShell 分行设置（仅当前会话有效，DATABASE_URL 是本地路径、非敏感信息）：
    $env:NODE_ENV="production"
    $env:PORT="3000"
    $env:HTTPS="false"
    $env:DATABASE_URL="file:D:/考研备考/408/zhenti/db/custom.db"

## 校验
- 每次改动必跑 npm run lint；改 src/data/questions 时另必跑 npm run check:questions；改分数相关逻辑时另必跑 npm run check:scores。
- 改 mocks / curated / notes → 可选校验：bun scripts/verify-mocks.ts mockNN、bun scripts/verify-curated.ts ds|co|os|cn、bun scripts/verify-notes.ts（参数见各脚本头部注释）；需要 bun，若未安装就在汇报中说明，不阻塞提交。
- 改 src/data/questions 也可跑可选校验 bun scripts/verify-bank.ts --year 2010。

## 已知坑
- 用户错题 / 进度数据在浏览器 localStorage：不要硬读 Chrome LevelDB；需要数据就让用户从网页导出 JSON（放项目外临时目录，只读不提交）。
- Windows 下 Node 22 的 fs.cpSync 递归复制会崩（STATUS_STACK_BUFFER_OVERRUN）：新增复制逻辑时复用 scripts/postbuild.mjs 里的逐文件 copyDir，不要新写 fs.cpSync。
- 静态资源复制错位会多套一层 static/static 导致 404（与上面“没走 serve.mjs 的 404”是两回事）：以 scripts/serve.mjs 和 postbuild.mjs 为准，不要手写复制。
- 题目数据含 adapted 标注（文本化改编题），不要随意改动标注和题干原文。
