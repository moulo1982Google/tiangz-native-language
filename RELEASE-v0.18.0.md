# v0.18.0（套件 TiangZ 0.8.0）

TiangZ 套件 0.8.0 中的 Native Language（GitHub Release，不上架 npm / VS Code Marketplace）。之前的标签与附件保持不变。

- Core **0.18.0**（`@tiangz/native-language-core`）、VSIX **0.17.0**（`tiangz-native-language`，正式包）。
- 异步 Worker 语法与校验：新增 `.native` 顶层声明 `worker <name> { @opId(N) op Name(...): Ret; }`，支持跨文件同名 `worker` 分块合并校验、`@opId(1..4294967295)` 工作区全局唯一约束、`workerName` 命名对齐宿主清单 `native.workers[].name`，以及 Rust 2024 关键字（含 `gen`）、投影命名（`snake_case` / `camelCase` / 跨 Worker PascalCase）、双下划线与宿主保留方法（`call`、`drain`、`stats`）碰撞检查。
- TS / Rust 二进制 v2 编解码生成：`@tiangz/native-language-core/codegen` 新增 `generateNativeWorkerFiles` 并集成到 `generateNativeFiles`，生成小端 12 字节帧头（`version=2`、`flags`、`opId`、`payloadBytes`）的 TypeScript 与 Rust 编解码器、Facade、协作取消上下文及 22 字节黄金向量校验；不含 `worker` 声明的既有 `.native` schema 保持向后兼容。
- 编辑器与 LSP 支持：VSIX 升到 `0.17.0`，同步新增 `worker` / `i64` TextMate 语法高亮、代码片段、工作区跨文件索引以及 Language Server 诊断、补全、Hover、跳转定义、查找引用与文档大纲。
- 依赖审计：`npm audit --audit-level=high` 通过（0 high / 0 critical），生产依赖 `npm audit --omit=dev` 为 0 项。开发与打包链路保留 3 项 `minimatch` 中危（经 `@vscode/vsce` 与 `vscode-languageclient`，与 `v0.17.3` 一致），照实记录、不加例外。

验证：本机 `npm run check` 全部通过（Core 26/26，含 `rustc 1.97.1 --edition=2024` + `#![deny(warnings)]` 全类型 TS→Rust→TS 与 22 字节黄金向量闭环；Language Server 10/10；`vsce ls --no-dependencies` 12 个打包文件清单通过）；`npm audit --audit-level=high` 通过；`git diff --check` 通过。
