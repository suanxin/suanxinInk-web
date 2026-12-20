# Suanxin Ink Web SDK 接入文档（v0.1.0）

> **致 AI 编程代理（Claude Code / Cursor / Gemini / Codex 等）与接入开发者**：  
> 本文档包含将 **Suanxin Ink Web（算心墨迹 Web）** 集成到宿主网站（如 `suanxin.xyz` 或任意开源 Web 应用）所需的全部引入与升级同步方案、API 契约、框架模板、DOM/CSS 避坑规则与自检清单。**阅读本文档即可直接完成代码对接，无需猜测未文档化的配置项，也无需手动零散拷贝文件。**

---

## 1. 核心架构速览（AI Agent 必读）

- **零运行时依赖、纯原生 ES Module**：所有核心模块均位于 `src/`，无需 Webpack/Babel 特殊插件，可直接被 Vite、Next.js、Nuxt、React、Vue 或原生 `<script type="module">` 引入。
- **挂载机制（DOM 无损包裹）**：调用 `mountSuanxinInk({ contentRoot })` 时，SDK 会创建一个全屏分屏外壳 `.sx-ink-shell`（`position: fixed; inset: 0; z-index: 1000`），将 `contentRoot` **原节点移入**左侧网页滚动窗格（保留原 DOM 引用及已绑定的事件监听器），右侧挂载独立无限白板；调用 `ink.destroy()` 时，SDK 会将 `contentRoot` **精确归还**到原来的父节点与兄弟节点位置，并彻底清理所有样式、监听器与画布。
- **零业务耦合持久化**：无需向 SDK 传入题目 ID 或业务 ID。SDK 默认通过规范化 URL（保留 `origin + pathname + search` 及 `#/` 哈希路由，忽略 `#anchor` 页内锚点）将数据持久化到本地 IndexedDB，并自动监听 SPA 路由切换。
- **样式完全隔离**：悬浮工具栏、课堂倒计时、性能 HUD 均封装在 Shadow DOM 内，不污染宿主 CSS，也不会被 Tailwind/AntD/ElementUI 全局样式破坏。

---

## 2. 引入方式与后续升级同步方案（AI Agent 选型指南）

> **重要决策原则**：不要默认把 18 个源码文件直接复制进宿主仓库，除非宿主项目完全没有 `npm/pnpm/yarn` 构建链。请按以下优先级选择接入方式，确保上游修复 Bug 或发布新版本后可以低成本同步。

| 方案 | 适用场景 | 后续同步上游修复的方式 | 推荐度 |
| :--- | :--- | :--- | :--- |
| **方案 A：GitHub 依赖直装** | 使用 Vite / Next.js / Nuxt / Webpack 等现代前端构建工具（如 `suanxin.xyz`） | 一条命令升级 Tag 或 `npm update` | ⭐⭐⭐⭐⭐（首选） |
| **方案 B：Git Submodule** | 多仓库联动、需离线构建或需锁定精确 Git Commit 指针 | `git submodule update --remote --merge` | ⭐⭐⭐⭐ |
| **方案 C：只读 Vendor 拷贝 + 同步脚本** | 纯静态 HTML、无打包器，或无法访问外部 GitHub 依赖的环境 | 运行同步脚本整目录覆盖（禁止手改 vendor） | ⭐⭐⭐ |

### 方案 A（首选 · 零拷贝）：通过 GitHub 依赖直接安装

本仓库已在 `package.json` 中配置了标准 ESM 导出入口（`"main"` 与 `"exports"` 指向 `./src/sdk/index.js`），无需发布到公开 npm 仓库即可直接安装：

```bash
# 生产环境推荐：锁定特定版本 Tag（稳定可复现）
npm install github:suanxin/suanxinInk-web#v0.1.0

# 开发联调阶段：跟踪开发分支最新提交
npm install github:suanxin/suanxinInk-web#dev/sdk-v1
```

> 使用 `pnpm` / `yarn` 同理：`pnpm add github:suanxin/suanxinInk-web#dev/sdk-v1`。

**代码中直接按包名动态导入**：

```js
const { mountSuanxinInk } = await import("suanxin-ink-web");
// 也可显式导入子路径：
// import { mountSuanxinInk } from "suanxin-ink-web/sdk";
// import { createSdkIndexedDbStorage } from "suanxin-ink-web/storage";
```

**TypeScript 宿主补充（可选）**：若宿主项目开启严格 TypeScript 检查，可在宿主 `src/types/suanxin-ink-web.d.ts` 中添加声明（避免改写 SDK 源码）：

```ts
declare module "suanxin-ink-web" {
  export function mountSuanxinInk(options: {
    contentRoot: HTMLElement;
    initialMode?: "web" | "split" | "whiteboard";
    defaultMode?: "web" | "split" | "whiteboard";
    defaultSplitRatio?: number;
    initialTool?: string;
    lockedReadingWidth?: number;
    bandHeight?: number;
    dbName?: string;
    storage?: Record<string, (...args: any[]) => Promise<any>>;
    highlighterBlendMode?: string;
    normalizeUrlOptions?: { preserveHashRoute?: boolean };
  }): any;
}
```

**上游修复 Bug / 发新版后如何同步**：

```bash
# 1) 若绑定了版本 Tag（例如上游新发布了 v0.1.1）：
npm install github:suanxin/suanxinInk-web#v0.1.1

# 2) 若跟踪的是分支（例如 dev/sdk-v1）：
npm update suanxin-ink-web
# 若锁文件未刷新，可显式重装拉取最新 commit：
npm install github:suanxin/suanxinInk-web#dev/sdk-v1
```

---

### 方案 B：Git Submodule 引入

适合希望在宿主仓库里直接看到 SDK 源码、且通过 Git 指针管理版本的团队：

```bash
# 1) 首次接入：挂载为只读子模块
git submodule add -b dev/sdk-v1 https://github.com/suanxin/suanxinInk-web.git src/vendor/suanxin-ink
git commit -m "chore: add suanxinInk-web submodule"
```

在代码中按相对路径或路径别名导入：`await import("@/vendor/suanxin-ink/src/sdk/index.js")`。

**上游修复 Bug 后如何同步**：

```bash
git submodule update --remote --merge src/vendor/suanxin-ink
git add src/vendor/suanxin-ink
git commit -m "chore: sync suanxinInk-web upstream fixes"
```

> **CI/CD 注意**：克隆或构建宿主仓库时需开启子模块拉取（`git clone --recursive` 或 GitHub Actions `submodules: recursive`）。

---

### 方案 C：只读 Vendor 拷贝（18 个核心文件清单 + 同步守则）

仅在**无打包器（纯静态 HTML）**或构建环境无法访问 GitHub 时使用。需将以下 **18 个纯 ESM 文件**（保持相对目录结构）复制到宿主项目（例如 `src/vendor/suanxin-ink/`）：

```text
src/
├── config.js
├── core/
│   └── geometry.js
├── p3/
│   ├── band-model.js
│   ├── band-layer.js
│   └── url-router.js
└── sdk/
    ├── index.js            # 唯一推荐入口：export { mountSuanxinInk }
    ├── input-guard.js      # GAOMON M6 / Windows Ink 指针防冲突守卫
    ├── storage.js          # IndexedDB / Memory 存储与双撤销栈
    ├── whiteboard.js       # 无限白板双层渲染与交互引擎
    ├── shapes.js           # G02-G12 几何/算法图元渲染与精确命中
    ├── connectors.js       # 箭头吸附、跟随重算与克隆拓扑重映射
    ├── selection.js        # 统一多选、框选、8手柄缩放与分层锁定
    ├── inline-editor.js    # 原位文本/单元格编辑器（含中文 IME 护栏）
    ├── ink-recognizer.js   # 300ms 停顿智能图形规整与临时笔 TTL
    ├── web-card.js         # G12 44px 胶囊顶栏互动网页卡片
    ├── toolbar.js          # Shadow DOM 悬浮工具栏
    ├── backup.js           # 高清 PNG 导出与 JSON 全量备份恢复
    ├── perf-hud.js         # OBS 轻量性能监控 HUD
    └── timer.js            # Shadow DOM 悬浮课堂倒计时
```

**采用方案 C 时 AI Agent 必须遵守的同步守则**：

1. **严禁直接修改 vendor 目录内的 18 个文件**：将 `src/vendor/suanxin-ink/` 视为只读上游目录。所有宿主定制（开启按钮、权限判断、云端 `options.storage`、z-index 协调）必须写在宿主自己的包装组件中。
2. **记录上游版本**：在 vendor 目录根目录维护 `UPSTREAM_VERSION.txt`（记录同步来源分支、Tag 与 commit hash）。
3. **脚本化整目录覆盖同步**：在宿主项目 `scripts/sync-suanxin-ink.mjs`（或 shell 脚本）中从本地/远程 `suanxinInk-web` 仓按上述 18 文件清单全量覆盖，避免人工漏拷或产生半新半旧文件。

---

## 3. 快速接入（按需开启模式 — 推荐用于算心网等生产站点）

对于课程站/题库站（如 `suanxin.xyz`），**最佳实践是默认不挂载分屏，由页面右上角提供一个「开启批注 / 白板授课」按钮**，点击时动态 `import()` 挂载，退出时调用 `destroy()` 还原页面，对普通访客零开销。

### 3.1 原生 HTML / 静态站（10 行接入）

```html
<button id="toggle-ink-btn">开启批注授课</button>
<main id="app-content">
  <!-- 宿主网站正文内容 -->
</main>

<script type="module">
  let ink = null;
  document.getElementById("toggle-ink-btn").addEventListener("click", async () => {
    if (ink) {
      ink.destroy();
      ink = null;
      return;
    }
    const { mountSuanxinInk } = await import("./src/vendor/suanxin-ink/src/sdk/index.js");
    ink = mountSuanxinInk({
      contentRoot: document.getElementById("app-content"),
      initialMode: "split",     // "web" | "split" | "whiteboard"
      initialTool: "pen",
      lockedReadingWidth: 800,  // 锁定左侧阅读宽度，防拖拽分屏时文字重排错位
      dbName: "suanxin_xyz_ink_v1"
    });
    await ink.readyPromise;
  });
</script>
```

### 3.2 React / Next.js（含 StrictMode & SSR 安全处理）

> **关键约束**：不要把 React 的根节点 `#root` 或正在条件渲染增删子节点的顶层元素直接交给 `contentRoot`。请用一个**稳定的包裹 `<div>`** 作为 `contentRoot`，并在组件卸载前务必调用 `ink.destroy()` 归还 DOM 节点，避免 React VDOM `removeChild` 异常。

```tsx
"use client";
import { useEffect, useRef, useState } from "react";

export function CoursePageWithInk({ children }: { children: React.ReactNode }) {
  const contentRef = useRef<HTMLDivElement | null>(null);
  const inkRef = useRef<any>(null);
  const [inkOpen, setInkOpen] = useState(false);

  useEffect(() => {
    if (!inkOpen || !contentRef.current || typeof window === "undefined") return;
    let cancelled = false;

    (async () => {
      // 方案 A（推荐）：按包名导入；若采用方案 B/C 则替换为 "@/vendor/suanxin-ink/src/sdk/index.js"
      const { mountSuanxinInk } = await import("suanxin-ink-web");
      if (cancelled || !contentRef.current) return;
      const instance = mountSuanxinInk({
        contentRoot: contentRef.current,
        initialMode: "split",
        initialTool: "pen",
        lockedReadingWidth: 840,
        dbName: "suanxin_xyz_ink_v1"
      });
      inkRef.current = instance;
      await instance.readyPromise;
    })();

    return () => {
      cancelled = true;
      if (inkRef.current) {
        inkRef.current.destroy();
        inkRef.current = null;
      }
    };
  }, [inkOpen]);

  return (
    <div>
      <button onClick={() => setInkOpen((v) => !v)}>
        {inkOpen ? "退出批注授课" : "开启批注授课"}
      </button>
      {/* 外层占位容器保持稳定，内部 contentRef 节点由 SDK 无损接管与归还 */}
      <div className="ink-host-wrapper">
        <div ref={contentRef}>{children}</div>
      </div>
    </div>
  );
}
```

### 3.3 Vue 3 / Nuxt 3

```vue
<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from "vue";

const contentRef = ref<HTMLElement | null>(null);
const inkOpen = ref(false);
let inkInstance: any = null;

function unmountInk() {
  if (inkInstance) {
    inkInstance.destroy();
    inkInstance = null;
  }
}

watch(inkOpen, async (open) => {
  if (!open) {
    unmountInk();
    return;
  }
  if (!contentRef.value || typeof window === "undefined") return;
  // 方案 A（推荐）：按包名导入；若采用方案 B/C 则替换为 "@/vendor/suanxin-ink/src/sdk/index.js"
  const { mountSuanxinInk } = await import("suanxin-ink-web");
  inkInstance = mountSuanxinInk({
    contentRoot: contentRef.value,
    initialMode: "split",
    initialTool: "pen",
    lockedReadingWidth: 840,
    dbName: "suanxin_xyz_ink_v1"
  });
  await inkInstance.readyPromise;
});

onBeforeUnmount(() => unmountInk());
</script>

<template>
  <div>
    <button @click="inkOpen = !inkOpen">
      {{ inkOpen ? "退出批注授课" : "开启批注授课" }}
    </button>
    <div class="ink-host-wrapper">
      <div ref="contentRef">
        <slot />
      </div>
    </div>
  </div>
</template>
```

### 3.4 独立纯白板模式（无网页内容，直接当课件白板）

直接部署项目根目录的 `board.html`（通过 `?deck=<课件名>` 隔离不同课程的独立板书），或在任意页面传入一个空 `<div id="empty-root"></div>` 并设置 `initialMode: "whiteboard"`：

```js
const ink = mountSuanxinInk({
  contentRoot: document.getElementById("empty-root"),
  initialMode: "whiteboard",
  initialTool: "pen"
});
```

---

## 4. 完整 API 契约

### 4.1 `mountSuanxinInk(options)` 配置项

| 参数 | 类型 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `contentRoot` | `HTMLElement`（**必填**） | — | 宿主网页正文容器；SDK 将其移入左侧分屏，并在 `destroy()` 时原位归还。 |
| `initialMode` | `"web" \| "split" \| "whiteboard"` | `"split"` | 初始布局模式：仅网页批注 / 左右分屏 / 全屏纯白板。（兼容旧别名 `defaultMode`） |
| `defaultSplitRatio` | `number` (`0.25`–`0.85`) | `0.52` | 分屏模式下左侧网页占比。 |
| `initialTool` | `string` | `"pen"` | 初始工具：`pen`、`highlighter`、`eraser`、`laser`、`browse`、`line`、`arrow`、`rect`、`diamond`、`ellipse`、`text`、`array`、`matrix`、`graph-node`、`step-badge`。 |
| `lockedReadingWidth` | `number` | `800` | 锁定左侧网页阅读区像素宽度，防止拖拽分屏条时正文换行导致批注错位；传 `0` 表示不锁宽。 |
| `bandHeight` | `number` | `1024` | 网页透明批注层纵向分段 Canvas 高度（像素）。 |
| `dbName` | `string` | `"suanxin_ink_sdk_v1"` | IndexedDB 数据库名称，可用于区分不同站点或环境。 |
| `storage` | `StorageAdapter` | 自动 IndexedDB | 自定义持久化适配器（详见第 5 节，可用于接入算心网云端同步）。 |
| `highlighterBlendMode` | `string` | `"multiply"` | 网页荧光笔图层混合模式（`multiply` 保证文字清晰不遮挡）。 |
| `normalizeUrlOptions` | `{ preserveHashRoute?: boolean }` | `{ preserveHashRoute: true }` | URL 归一化策略；设为 `false` 时忽略 `#/` 哈希路由。 |

### 4.2 返回实例 `ink` 的属性与方法

| 成员 | 签名 / 类型 | 说明 |
| :--- | :--- | :--- |
| `readyPromise` | `Promise<Snapshot>` | 首次从存储加载当前 URL 的网页批注与白板数据完成时 resolve。 |
| `setMode(mode)` | `("web" \| "split" \| "whiteboard") => Promise<void>` | 切换布局模式。 |
| `setTool(tool)` | `(tool: string) => Promise<void>` | 切换当前绘图/图元/选择工具（会自动收起未关闭的文本编辑器）。 |
| `swapSides()` | `() => Promise<void>` | 左右互换网页与白板位置。 |
| `setWhiteboardLocked(locked)` | `(locked: boolean) => void` | 开启/关闭「锁板」：开启后切换网页 URL 时白板保持当前页面不切换。 |
| `addBoardPage()` | `() => Promise<void>` | 为当前白板新增一页并切换过去。 |
| `pasteImageBlob(blob)` | `(blob: Blob) => Promise<ImageRecord>` | 以编程方式将图片 `Blob` 贴入白板中央（自动适配视口 80% 宽高，不放大小图）。 |
| `exportWhiteboardPng(download?)` | `(download?: boolean) => Promise<Blob>` | 导出当前白板页高清 PNG；`download=false` 时仅返回 `Blob` 供上传服务器。 |
| `exportBackupJson(download?)` | `(download?: boolean) => Promise<object>` | 导出全部页面与截图资源的完整 JSON 备份。 |
| `importBackupJson(payload)` | `(payload: object) => Promise<{ importedPages, importedBlobs }>` | 从 JSON 备份恢复全部板书并立即刷新画布。 |
| `togglePerfHud()` | `() => Promise<void>` | 开关 OBS 轻量性能监控面板。 |
| `getState()` | `() => object` | 获取当前工具、模式、颜色、缩放及 `store` 快照。 |
| `destroy()` | `() => void` | 彻底卸载 SDK、清理事件与画布，并将 `contentRoot` 归还原 DOM 位置。 |
| `store` / `webLayer` / `whiteboard` / `timer` / `perfHud` | 内部子模块实例 | 高级场景下可直接访问底层状态或调用 `whiteboard.insertWebCard(url, title)` 等方法。 |

---

## 5. 自定义云端存储适配器（`options.storage`）

若宿主网站（如 `suanxin.xyz`）希望将教师板书同步到自有后端数据库 + 对象存储（OSS/S3），只需实现以下 **7 个异步方法**并传入 `options.storage`：

```ts
export interface SuanxinStorageAdapter {
  getPage(urlKey: string): Promise<PageRecord | null>;
  savePage(urlKey: string, payload: PageRecord): Promise<void>;
  saveBlob(blobId: string, blob: Blob): Promise<void>;
  getBlob(blobId: string): Promise<Blob | null>;
  deleteBlob(blobId: string): Promise<void>;
  listPages(): Promise<PageRecord[]>;
  clearAll(): Promise<void>;
}
```

其中 `PageRecord` 结构为：

```ts
interface PageRecord {
  urlKey: string;
  updatedAt?: number;
  webStrokes: Stroke[];       // 网页批注笔迹
  webShapes?: Shape[];        // 网页跨分带几何图形 (line/arrow/rect/diamond/ellipse)
  boardPages: BoardPage[];    // 白板多页数组（每页含 strokes / shapes / images / paperTemplate / viewport）
  activeBoardIndex: number;
}
```

---

## 6. AI Agent 接入必读避坑清单

1. **禁止直接传入框架根节点**：不要传 `#root` / `#app` / `document.body`。务必传正文区域的独立子节点，并在路由离开或组件卸载时先调用 `ink.destroy()`。
2. **宿主 `z-index` 层级**：SDK 外壳 `.sx-ink-shell` 的 `z-index` 为 `1000`，悬浮工具栏为 `2147483000`。若宿主站点有 `z-index > 1000` 的全局弹窗或顶栏，开启授课模式时建议隐藏宿主顶栏，或将其放在 `contentRoot` 内。
3. **左侧内容宽度适配**：默认 `lockedReadingWidth: 800` 是为了保证拖拽分屏比例时网页不发生文字换行重排（避免已画批注偏移）。如果你的页面有宽表格或双栏代码区，可将 `lockedReadingWidth` 调为 `960` 或 `1080`；若页面本身已固定宽度，可设为 `0`。
4. **SPA 路由与 URL 绑定**：SDK 通过拦截 `history.pushState` / `replaceState` 及监听 `popstate` / `hashchange` 自动切换页面批注，**不需要宿主手动通知 URL 变更**。如果宿主路由切换时通过相同 URL 渲染不同内容（无 URL 变化），请先更新 URL 查询参数（如 `?lesson=3`）。
5. **键盘快捷键冲突**：当焦点位于任何 `<input>`、`<textarea>`、`contentEditable` 或 SDK 原位文本编辑器中时，SDK 会自动让出所有键盘事件（含中文 IME 组合键），不会拦截宿主表单输入。
6. **WebCard（G12）外站嵌入限制**：白板内插入的网页卡片支持同源互动课件及允许 `iframe` 的站点；若目标网站返回 `X-Frame-Options: DENY/SAMEORIGIN` 或严格 CSP `frame-ancestors`，浏览器会阻止内嵌，卡片会自动保留静态视图并提供「新标签页打开」按钮。
7. **禁止在宿主侧魔改 SDK 源码**：无论使用方案 A、B 还是 C，所有业务适配都应通过 `options`、`options.storage` 或外层包装组件完成，确保上游修复可直接平滑同步。

---

## 7. 内置快捷键速查（SDK 与插件通用）

| 快捷键 | 功能 |
| :--- | :--- |
| `P` / `H` / `E` / `L` / `V` | 画笔 / 荧光笔 / 整笔橡皮 / 激光笔 / 选择与浏览穿透 |
| `I` / `A` / `R` / `D` / `O` / `T` | 直线 / 箭头 / 矩形 / 菱形 / 椭圆 / 原位文字 |
| `S` / `G` / `N` / `F` | 拖拽数组 / 拖拽矩阵 / 图论节点 / 切换 45° 排线填充 |
| `1`–`5` | 切换颜色（画笔：红/蓝/黑/绿/橙；荧光笔 `1`–`3`：黄/绿/粉；选中图元时实时改色） |
| `[` / `]` | 笔宽变细 / 变粗 |
| `Ctrl+Z` / `Ctrl+Y` | 撤销 / 重做（网页层与白板层独立栈） |
| `Ctrl+D` / `Ctrl+L` | 克隆选中对象（保留连接线拓扑） / 锁定或解锁选中对象 |
| `Ctrl+V` / `Delete` | 粘贴系统截图到白板 / 删除未锁定选中项 |
| `Shift+N` / `Tab` | 重置节点与步骤编号为 1 / 收起或展开工具栏 |
| `Space` + 拖拽 / 右键拖拽 | 平移白板 / 拖拽滚动网页 |
| `PageUp` / `PageDown` | 上一页 / 下一页白板 |

---

## 8. AI Agent 集成后自检清单

对接完成后，请按以下 6 项在浏览器中验证：

1. **开启与退出无损**：点击开启分屏 -> 绘制笔迹 -> 点击退出 `destroy()` -> 宿主页面 DOM 位置、滚轮滚动与按钮事件完全恢复正常，控制台 0 报错。
2. **网页批注跟随滚动**：在左侧网页画线与矩形 -> 滚轮上下滚动 -> 批注 1:1 紧贴文字无漂移。
3. **白板与原位编辑**：按 `T` 单击白板可直接打字；按 `S`/`G` 拖出数组/矩阵并双击录格；按 `V` 随时可切回选择模式。
4. **URL 隔离与持久化**：切换宿主 SPA 路由到另一题 -> 左侧批注与右侧白板自动切换 -> 刷新页面后原题板书完整恢复。
5. **锁板跨页推导**：点工具栏「锁板」后切换页面 -> 左侧网页批注切换，右侧白板保持锁定页不动。
6. **备份与导出**：点击「存 PNG」与「备份」均可正常下载文件。
