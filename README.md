# dsh-omp-bundle

给 DeepSeek Harness（`dsh`）提供分支会话树、遮蔽式上下文压缩和斜杠命令 `Tab` 补全的插件包，行为参考 Oh My Pi。

## 功能

- **会话树**（`@dsh-omp/session-tree`）：在右侧栏新增“树”标签页，按分支游标折叠同一份会话日志，接管模型上下文与界面显示。支持树形 / 分列双视图、过滤（全部 / 用户 / 无工具 / 本分支 / 有标签）、模糊搜索、活跃分支优先、节点标签与分叉会话。
- **节点跳转与回填**：选中节点打开跳转弹窗，可选择直接跳转或先为被放弃分支生成摘要再跳转，也可分叉为新会话。跳转到普通用户消息时游标回退到其父节点，原文本与图片附件填回输入框；跳转到其余节点时停在目标节点。
- **分支压缩**（`@dsh-omp/tree-compaction`）：仅在新增的 **Standard (omp)** 与 **PTC (omp)** 预设中启用。上下文达到窗口 80%、上下文溢出或执行 `/compact` 时，写入 `compaction/summary`、checkpoint 消息与遮蔽记录，不写破坏性的 `replace`；常规保留最近约 20,000 token（溢出触发时从 0 起算），切点避开未闭合的工具调用。跳回压缩点之前的节点时，原历史可恢复。
- **斜杠命令补全**（`@dsh-omp/tab-complete`）：输入框弹出斜杠菜单时，按 `Tab` 将当前 `/token` 替换为高亮项命令名，不直接执行。

## 安装

插件依赖 Web 界面，需安装到 `web` 或基于 `web` 模板创建的 profile 中（请使用 `file:`，`link:` 不会解析子依赖）：

```bash
dsh plugin --profile web add file:/path/to/dsh-omp-bundle
dsh web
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
- 手动压缩命令为 `/compact`。

## 注意事项

- 原有内置预设（标准、PTC 等）未作改动，仍使用 `dsh` 自身的压缩与剪枝后端。
- 跳转到其他节点与触发压缩均需模型处于空闲（`idle`）状态，生成过程中无法插队。
- 卸载插件后用原生 `dsh` 打开曾跳转或压缩过的会话，由于不再解析 `plugin:omp-tree/*` 记录，界面与模型上下文都会重新看到被弃用或遮蔽的历史记录（原日志文件不会损坏）。
- `presets.patch.yml` 由当前版本的 `dsh` 预设模板生成。升级 `dsh` 后需重新生成；因 `file:` 安装为拷贝快照，本地修改或重新构建后需重跑一次 `dsh plugin ... add`。

## 开发

仓库内已包含 `lib/` 构建产物，直接安装无需编译。本地修改时常用命令：

- `pnpm build`：重新打包宿主与客户端产物到 `lib/`（借用同级目录 `../deepseek-harness` 下的 `esbuild`）
- `pnpm run link:harness`、`pnpm run check`：链接 `@deepseek-ai/*` 类型并运行宿主与客户端 `tsc` 检查
- `pnpm run gen:presets`：从本机已安装的 `dsh` 重新生成 `presets.patch.yml`

## 许可

MIT，见 `LICENSE`。参考实现 Oh My Pi 的许可见 `third_party/oh-my-pi/LICENSE`。
