# dsh-omp-bundle

给 DeepSeek Harness（`dsh`）提供分支会话树、遮蔽式上下文压缩和斜杠命令 `Tab` 补全的插件包，行为参考 Oh My Pi。

## 功能

- **会话树**（`@dsh-omp/session-tree`）：右侧栏新增“树”标签页，按分支游标折叠同一份日志。支持树形 / 分列、过滤（用户 / 无工具 / 本分支 / 标签等）、搜索、节点标签与分叉会话。
- **跳转**：选中节点打开弹窗，可直接跳转，或先摘要被放弃的分支再跳转。跳到普通用户消息时回退到其父节点并回填文本与图片，其余节点停在目标。
- **分叉会话**：按回退点开新会话；user 节点退到父节点并回填文本与图片，assistant 节点吸收其工具链。源会话运行中先中止；fork 后显示丢弃轮数，8 秒内可 Undo。
- **分支压缩**（`@dsh-omp/tree-compaction`）：仅在新增的 **Standard (omp)** 与 **PTC (omp)** 预设中启用。达到 OMP 阈值（窗口减 max(15%, 16384)，封顶 690k）、溢出或执行 `/compact` 时写入摘要与遮蔽记录，不改写原日志；连续压缩复用上一份摘要，跳回压缩点之前可恢复原历史。
- **斜杠命令补全**（`@dsh-omp/tab-complete`）：输入框弹出斜杠菜单时，按 `Tab` 将当前 `/token` 替换为高亮项命令名，不直接执行。

## 安装

插件依赖 Web 界面，需安装到 `web` 或基于 `web` 模板创建的 profile 中（请使用 `file:`，`link:` 不会解析子依赖）：

```bash
dsh plugin --profile web add file:/path/to/dsh-omp-bundle
dsh web
```

发布到 npm 后也可用包名安装：

```bash
dsh plugin --profile web add dsh-omp-bundle
```

如需单独隔离测试，可先基于 `web` 模板创建自定义 profile 再安装：

```bash
dsh ompbundle --from-default-profile web --dump-config
dsh plugin --profile ompbundle add file:/path/to/dsh-omp-bundle
dsh ompbundle
```

## 使用

- 新建会话时在预设列表中选择 **Standard (omp)** 或 **PTC (omp)** 即可启用分支压缩；会话树与 `Tab` 补全对所有预设生效。
- 点击会话右上角“树”按钮，或在输入框为空时连按两次 `Esc` 打开右侧栏树面板。
- 树视图快捷键：`↑`/`↓` 移动，`Alt+↑`/`Alt+↓` 按轮次移动，`Ctrl+←`/`Ctrl+→` 切分叉，`Ctrl+O` 轮换过滤，`f` 或直接输入搜索，`Shift+L` 打标签；列视图用 `←`/`→` 切换同级分支。
- 按 `Enter` 或点击节点打开跳转弹窗：弹窗内 `Enter` 直接跳转，`Shift+Enter` 先摘要被放弃分支再跳转。
- 手动压缩命令为 `/compact [focus]`：立即对当前分支做 soft 摘要，`focus` 作为附加摘要指令；`/shake [elide]` 就地省略重型工具输出，不调用模型。
- checkpoint/rewind 工具默认关闭；在插件配置里打开 `checkpointEnabled` 后，模型会先标记探索起点、再用报告替换探索段。

## 注意事项

- 原有内置预设（标准、PTC 等）未作改动，仍使用 `dsh` 自身的压缩与剪枝后端。
- 跳转到其他节点与触发压缩均需模型处于空闲（`idle`）状态，生成过程中无法插队。
- 卸载插件后用原生 `dsh` 打开曾跳转或压缩过的会话，由于不再解析 `plugin:omp-tree/*` 记录，界面与模型上下文都会重新看到被弃用或遮蔽的历史记录（原日志文件不会损坏）。
- `presets.patch.yml` 由当前版本的 `dsh` 预设模板生成。升级 `dsh` 后需重新生成；因 `file:` 安装为拷贝快照，本地修改或重新构建后需重跑一次 `dsh plugin ... add`。

## 开发

仓库内已包含 `lib/` 构建产物，直接安装无需编译。本地修改时常用命令：

- `pnpm install`：安装 `esbuild`、`typescript` 与宿主 `@deepseek-ai/*` 类型
- `pnpm build`：重新打包宿主与客户端产物到 `lib/`
- `pnpm run check`：运行宿主与客户端 `tsc` 检查
- `pnpm test`：构建后运行 `tests/` 的 node:test 套件（树折叠、压缩阈值、tool-history 契约）
- `pnpm pack:all`：构建后打包三个实现包与根载体包
- `pnpm publish:all`：构建后按顺序发布三个实现包与根载体包
- `pnpm run gen:presets`：从本机已安装的 `dsh` 重新生成 `presets.patch.yml`

发布形态：`@dsh-omp/session-tree`、`@dsh-omp/tab-complete`、`@dsh-omp/tree-compaction` 是独立包；根包 `dsh-omp-bundle` 只带两个 patch 与 README，通过 `workspace:^` 依赖它们。发布后可用 `dsh plugin --profile web add dsh-omp-bundle` 安装。

## 许可

MIT，见 `LICENSE`。参考实现 Oh My Pi 的许可见 `third_party/oh-my-pi/LICENSE`。
