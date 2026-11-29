import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type { ConversationController } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { cancelCompaction, setCancel, setJump, setLabel } from './action.ts'
import { installWindowFilter } from './filter.ts'
import { OpenTreeButton, TreeView } from './panel.tsx'
import type { Messages, TreeInjected } from './panel.tsx'
import { TYPERT_REMOTE, unwrapRemote } from './remote.ts'
import type { RemoteEnvelope } from './remote.ts'

declare module '@deepseek-ai/dsh-api-gateway/client' {
  interface ClientRemote {
    ompSessionTree: {
      move: (sessionId: SessionId, node: number, summarize: boolean) => Promise<RemoteEnvelope<{ draft: string | null, images: readonly unknown[] }>>
      label: (sessionId: SessionId, node: number, label: string) => Promise<RemoteEnvelope<null>>
      cancelCompaction: (sessionId: SessionId, node: number) => Promise<RemoteEnvelope<null>>
    }
  }
}

const NS = 'ompTree'
const KIND = 'omp-session-tree'
const TAB_ID = '@dsh-omp/session-tree'

const en: Messages = {
  view: 'Tree',
  viewTree: 'Tree',
  viewColumns: 'Columns',
  title: 'Session tree',
  search: 'Search entries',
  empty: 'No entries yet.',
  emptyFilter: 'No entries under this filter.',
  emptySearch: 'No entries match this search.',
  hint: '↑↓ move · Alt+↑↓ by turn · PgUp/PgDn page · Enter jump · Ctrl+O filter · Shift+L label · type to search',
  contextSeen: 'Next request sees',
  leaf: 'leaf',
  filterAll: 'All',
  filterUser: 'User',
  filterNoTools: 'No tools',
  filterOnPath: 'Branch',
  filterLabeled: 'Labeled',
  kindUser: 'user',
  kindAssistant: 'assistant',
  kindTool: 'tool',
  kindCompaction: 'compaction',
  labelPlaceholder: 'Label this entry',
  activeFirst: 'Active first',
  currentBranch: 'current',
  jumpTitle: 'Jump to this entry?',
  jumpNote: 'Enter jumps as-is · Shift+Enter summarizes the abandoned branch first',
  jumpCancel: 'Cancel',
  jumpCancelCompaction: 'Cancel compaction',
  jumpDirect: 'Jump',
  jumpSummarize: 'Summarize & jump',
  jumpFork: 'Fork session',
  preview: 'Preview',
  guide: 'Session tree in the right sidebar',
  hintColumns: '←/→ branches (user turns when none) · ↑/↓ in column · Enter jump · f search',
  rewindHere: 'Rewind to here',
  continueHere: 'Continue from here',
  drops: 'drops',
}

const zh: Messages = {
  view: '树',
  viewTree: '树',
  viewColumns: '列',
  title: '会话树',
  search: '搜索条目',
  empty: '还没有条目。',
  emptyFilter: '当前过滤下没有条目。',
  emptySearch: '没有匹配的条目。',
  hint: '↑↓ 移动 · Alt+↑↓ 按轮 · PgUp/PgDn 翻页 · Enter 跳转 · Ctrl+O 过滤 · Shift+L 标签 · 输入即搜索',
  contextSeen: '下一轮请求看到',
  leaf: '叶子',
  filterAll: '全部',
  filterUser: '用户',
  filterNoTools: '无工具',
  filterOnPath: '本分支',
  filterLabeled: '有标签',
  kindUser: '用户',
  kindAssistant: '助手',
  kindTool: '工具',
  kindCompaction: '压缩',
  labelPlaceholder: '给这一条起个标签',
  activeFirst: '活跃优先',
  currentBranch: '当前',
  jumpTitle: '跳转到这一条？',
  jumpNote: 'Enter 直接跳转 · Shift+Enter 先摘要被放弃的分支',
  jumpCancel: '取消',
  jumpCancelCompaction: '取消压缩',
  jumpDirect: '直接跳转',
  jumpSummarize: '摘要后跳转',
  jumpFork: '分叉会话',
  preview: '预览',
  guide: '在右栏查看会话树',
  hintColumns: '←/→ 切平行分支（无列时按用户轮） · ↑/↓ 列内移动 · Enter 跳转 · f 搜索',
  rewindHere: '回到这里',
  continueHere: '从这里继续',
  drops: '丢弃',
}

export const inject = ['slots', 'locale', 'remote', 'sessions', 'sidebarRight', 'sidebarRightTabs', 'uiWorkspace']

/** Register the right-Sidebar tree, the branch window filter, and the leaf-move remote. */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'omp-session-tree: copy')
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: TAB_ID,
    kind: KIND,
    title: () => t('title'),
    guide: [{ id: 'tree', order: 20, title: () => t('title'), description: () => t('guide') }],
  }), 'omp-session-tree: tab type')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab',
    key: TAB_ID,
    locale: NS,
    inject: (): TreeInjected => ({
      actions: {
        fork: async (sessionId, seq) => {
          ctx.uiWorkspace.openSession(await ctx.uiWorkspace.forkSession(sessionId, undefined, { atSeq: seq }))
        },
        cancelCompaction: (sessionId, node) => cancelCompaction(sessionId, node),
        restoreImages: (sessionId, images) => {
          void (async () => {
            const binding = ctx.sessions.binding(sessionId)
            const conversation = ctx.get('conversation') as ConversationController | undefined
            if (binding === undefined || conversation === undefined) return
            const files: File[] = []
            for (const image of images) {
              const attachment = (image as { attachment?: ImageAttachmentRef }).attachment
              if (attachment === undefined) continue
              const read = await binding.session.readAttachment(attachment)
              if (!read.ok) continue
              files.push(new File([read.value.data.slice()], attachment.name ?? 'image', { type: attachment.mediaType }))
            }
            if (files.length === 0) return
            const drafts = conversation.createDrafts(sessionId, files, true)
            if (!conversation.input.for(binding.ctx).addAttachments(drafts.map(draft => draft.id))) {
              conversation.releaseDraftAttachments(drafts)
            }
          })()
        },
      },
    }),
  }, TreeView)), 'omp-session-tree: tab body')
  ctx.effect(() => ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
    name: 'conversation.session.header.actions',
    id: 'omp-tree-open',
    locale: NS,
    inject: () => ({ open: () => ctx.sidebarRight.openTab(KIND) }),
  }, OpenTreeButton)), 'omp-session-tree: header open')
  ctx.effect(() => {
    let last = 0
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const target = event.target
      if (!(target instanceof HTMLElement)) return
      const composer = target.closest<HTMLElement>('[contenteditable]')
      if (composer === null || !composer.isContentEditable || (composer.textContent ?? '').trim() !== '') return
      const now = Date.now()
      if (now - last < 500) {
        last = 0
        ctx.sidebarRight.openTab(KIND)
        return
      }
      last = now
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, 'omp-session-tree: double escape')
  ctx.effect(() => installWindowFilter(ctx.sessions), 'omp-session-tree: branch window')
  void ctx.remote.$mount(TYPERT_REMOTE).catch((cause: unknown) => {
    console.error('omp-session-tree: remote mount failed', cause)
  })
  ctx.effect(() => {
    const scope = ctx.inject(['remote.ompSessionTree'], (remoteCtx) => {
      setJump(async (sessionId, node, summarize) => {
        const moved = unwrapRemote<{ draft: string | null, images: readonly unknown[] }>(await remoteCtx.remote.ompSessionTree.move(sessionId, node, summarize))
        return { draft: typeof moved.draft === 'string' ? moved.draft : null, images: moved.images ?? [] }
      })
      setLabel(async (sessionId, node, text) => {
        unwrapRemote<null>(await remoteCtx.remote.ompSessionTree.label(sessionId, node, text))
      })
      setCancel(async (sessionId, node) => {
        unwrapRemote<null>(await remoteCtx.remote.ompSessionTree.cancelCompaction(sessionId, node))
      })
    })
    return () => { setJump(undefined); setLabel(undefined); setCancel(undefined); scope.dispose() }
  }, 'omp-session-tree: remote actions')
}
