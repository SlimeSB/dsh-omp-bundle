import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-commands/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type { ConversationController } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { ReactElement } from 'react'
import {
  cancelCompaction, cancelMove, draftOf, featuresOf, imagesOf, previewNode, setCancel, setCancelMove, setDraft, setFeatures, setImages, setJump, setLabel, setPreview,
} from './action.ts'
import { installWindowFilter } from './filter.ts'
import { treePositionOf } from './model.ts'
import { OpenTreeButton, TreeView } from './panel.tsx'
import type { Messages, TreeInjected } from './panel.tsx'
import { RewindToast, showRewindToast } from './rewind-toast.tsx'
import type { RewindToastInjected } from './rewind-toast.tsx'
import { TYPERT_REMOTE, unwrapRemote } from './remote.ts'
import type { RemoteEnvelope } from './remote.ts'
import css from './panel.module.css'

declare module '@deepseek-ai/dsh-api-gateway/client' {
  interface ClientRemote {
    ompSessionTree: {
      move: (sessionId: SessionId, node: number, summarize: boolean, customInstructions?: string) => Promise<RemoteEnvelope<{ draft: string | null, images: readonly unknown[] }>>
      label: (sessionId: SessionId, node: number, label: string) => Promise<RemoteEnvelope<null>>
      cancelCompaction: (sessionId: SessionId, node: number) => Promise<RemoteEnvelope<null>>
      preview: (sessionId: SessionId, node: number) => Promise<RemoteEnvelope<{ text: string, kind: string }>>
      images: (sessionId: SessionId, node: number) => Promise<RemoteEnvelope<readonly unknown[]>>
      draft: (sessionId: SessionId, node: number) => Promise<RemoteEnvelope<string | null>>
      features: (sessionId: SessionId) => Promise<RemoteEnvelope<{ branchSummary: boolean }>>
      cancelMove: (sessionId: SessionId) => Promise<RemoteEnvelope<null>>
    }
  }
}

/** Validated read of the serialized image refs a remote move returns. */
function imageRefOf(image: unknown): ImageAttachmentRef | undefined {
  if (typeof image !== 'object' || image === null || !('attachment' in image)) return undefined
  const attachment = image.attachment
  if (typeof attachment !== 'object' || attachment === null) return undefined
  if (!('attachmentId' in attachment) || !('mediaType' in attachment)) return undefined
  const mediaType = attachment.mediaType
  if (mediaType !== 'image/png' && mediaType !== 'image/jpeg' && mediaType !== 'image/webp' && mediaType !== 'image/gif') return undefined
  return attachment as ImageAttachmentRef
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
  filterDefault: 'Default',
  filterAll: 'All',
  filterUser: 'User',
  filterNoTools: 'No tools',
  filterOnPath: 'Branch',
  filterLabeled: 'Labeled',
  kindUser: 'user',
  kindAssistant: 'assistant',
  kindTool: 'tool',
  kindCompaction: 'compaction',
  kindBranchSummary: 'branch summary',
  kindDeveloper: 'developer',
  kindSystem: 'system',
  kindModel: 'model',
  labelPlaceholder: 'Label this entry',
  currentBranch: 'current',
  jumpTitle: 'Jump to this entry?',
  jumpNote: 'Enter jumps as-is · Shift+Enter summarizes the abandoned branch first',
  jumpNotePlain: 'Enter jumps as-is',
  jumpCancel: 'Cancel',
  jumpCancelCompaction: 'Cancel compaction',
  jumpDirect: 'Jump',
  jumpSummarize: 'Summarize & jump',
  jumpFork: 'Fork session',
  cancelMove: 'Cancel move',
  customInstructions: 'Custom summarization instructions',
  preview: 'Preview',
  previewLoading: 'Loading…',
  guide: 'Session tree in the right sidebar',
  hintColumns: '←/→ branches (user turns when none) · ↑/↓ in column · Enter jump · f search',
  rewound: 'Rewound to a new session',
  rewoundTurn: 'Rewound 1 turn to a new session',
  rewoundTurns: 'Rewound {count} turns to a new session',
  undo: 'Undo',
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
  filterDefault: '默认',
  filterAll: '全部',
  filterUser: '用户',
  filterNoTools: '无工具',
  filterOnPath: '本分支',
  filterLabeled: '有标签',
  kindUser: '用户',
  kindAssistant: '助手',
  kindTool: '工具',
  kindCompaction: '压缩',
  kindBranchSummary: '分支摘要',
  kindDeveloper: '开发者',
  kindSystem: '系统',
  kindModel: '模型',
  labelPlaceholder: '给这一条起个标签',
  currentBranch: '当前',
  jumpTitle: '跳转到这一条？',
  jumpNote: 'Enter 直接跳转 · Shift+Enter 先摘要被放弃的分支',
  jumpNotePlain: 'Enter 直接跳转',
  jumpCancel: '取消',
  jumpCancelCompaction: '取消压缩',
  jumpDirect: '直接跳转',
  jumpSummarize: '摘要后跳转',
  jumpFork: '分叉会话',
  cancelMove: '取消移动',
  customInstructions: '自定义摘要指令',
  preview: '预览',
  previewLoading: '加载中…',
  guide: '在右栏查看会话树',
  hintColumns: '←/→ 切平行分支（无列时按用户轮） · ↑/↓ 列内移动 · Enter 跳转 · f 搜索',
  rewound: '已回退到新会话',
  rewoundTurn: '已回退 1 轮到新会话',
  rewoundTurns: '已回退 {count} 轮到新会话',
  undo: '撤销',
  rewindHere: '回到这里',
  continueHere: '从这里继续',
  drops: '丢弃',
}

export const inject = ['slots', 'locale', 'remote', 'sessions', 'sidebarRight', 'sidebarRightTabs', 'uiWorkspace', 'commandUi']

type PillInjected = { actions: { open: (sessionId: SessionId) => void } }

/** Composer pill: the branch position of the current Session, opening the full tree. */
function PositionPill(props: PropsRuntime<'conversation.composer.dock'> & PropsLocale<'ompTree'> & InjectFace<PillInjected>): ReactElement | null {
  const tree = props.useProjection('ompTree')
  if (tree === undefined) return null
  const position = treePositionOf(tree)
  return (
    <button type="button" className={css.positionPill} title={props.t('title')} onClick={() => props.actions.open(props.sessionId)}>
      {`${position.index}/${position.count} · ${position.ahead}`}
    </button>
  )
}

/** Register the right-Sidebar tree, the branch window filter, and the leaf-move remote. */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'omp-session-tree: copy')
  const t = ctx.locale.bind(NS)
  const treeInjected = (): TreeInjected => ({
    actions: {
      fork: async (sessionId, target) => {
        const source = ctx.sessions.binding(sessionId)
        if (source !== undefined && source.session.getSnapshot().running) {
          try {
            await (source.ctx.get('conversation') as ConversationController | undefined)?.cancel()
          } catch (error: unknown) {
            console.warn('omp-session-tree: cancel before fork failed:', error)
          }
        }
        const text = target.isUser ? await draftOf(sessionId, target.seq) : null
        const images = target.isUser ? await imagesOf(sessionId, target.seq) : []
        const child = await ctx.uiWorkspace.forkSession(sessionId, undefined, { atSeq: target.atSeq, allowMigration: true })
        ctx.uiWorkspace.openSession(child)
        showRewindToast(sessionId, target.dropped)
        // openSession publishes the child binding asynchronously; apply the draft once it exists.
        const fill = (): boolean => {
          const binding = ctx.sessions.binding(child)
          const conversation = ctx.get('conversation') as ConversationController | undefined
          if (binding === undefined || conversation === undefined) return false
          if (text !== null && text.trim() !== '') conversation.input.for(binding.ctx).setDraft(text)
          if (images.length > 0) treeInjected().actions.restoreImages(child, images)
          return true
        }
        if (!fill()) {
          let stop: (() => void) | undefined
          let timer: ReturnType<typeof setTimeout> | undefined
          const settle = (): void => {
            if (!fill()) return
            stop?.()
            if (timer !== undefined) clearTimeout(timer)
          }
          stop = ctx.sessions.list.subscribe(settle)
          timer = setTimeout(() => {
            stop?.()
            if (!fill()) console.warn(`omp-session-tree: session ${child} did not open; prompt draft was not restored`)
          }, 5000)
          settle()
        }
      },
      cancelCompaction: (sessionId, node) => cancelCompaction(sessionId, node),
      restoreImages: (sessionId, images) => {
        void (async () => {
          const binding = ctx.sessions.binding(sessionId)
          const conversation = ctx.get('conversation') as ConversationController | undefined
          if (binding === undefined || conversation === undefined) return
          const files: File[] = []
          for (const image of images) {
            const attachment = imageRefOf(image)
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
      preview: (sessionId, node) => previewNode(sessionId, node),
      features: (sessionId) => featuresOf(sessionId),
      cancelMove: (sessionId) => cancelMove(sessionId),
    },
  })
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
    inject: treeInjected,
  }, TreeView)), 'omp-session-tree: tab body')
  ctx.effect(() => ctx.commandUi.register({
    name: 'tree',
    label: () => t('title'),
    available: () => true,
    ui: { kind: 'action', run: () => ctx.sidebarRight.openTab(KIND) },
  }), 'omp-session-tree: command tree')
  ctx.effect(() => ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
    name: 'conversation.composer.dock',
    id: 'omp-tree-position',
    order: 50,
    locale: NS,
    inject: (): PillInjected => ({ actions: { open: () => ctx.sidebarRight.openTab(KIND) } }),
  }, PositionPill)), 'omp-session-tree: composer position')
  ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'omp-tree-rewind-toast',
    locale: NS,
    inject: (): RewindToastInjected => ({ open: sessionId => ctx.uiWorkspace.openSession(sessionId) }),
  }, RewindToast)), 'omp-session-tree: rewind toast')
  ctx.effect(() => ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
    name: 'conversation.session.header.actions',
    id: 'omp-tree-open',
    locale: NS,
    inject: (): { open: () => void } => ({ open: () => ctx.sidebarRight.openTab(KIND) }),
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
      setJump(async (sessionId, node, summarize, customInstructions) => {
        const moved = unwrapRemote<{ draft: string | null, images: readonly unknown[] }>(await remoteCtx.remote.ompSessionTree.move(sessionId, node, summarize, customInstructions ?? ''))
        return { draft: typeof moved.draft === 'string' ? moved.draft : null, images: moved.images ?? [] }
      })
      setLabel(async (sessionId, node, text) => {
        unwrapRemote<null>(await remoteCtx.remote.ompSessionTree.label(sessionId, node, text))
      })
      setCancel(async (sessionId, node) => {
        unwrapRemote<null>(await remoteCtx.remote.ompSessionTree.cancelCompaction(sessionId, node))
      })
      setPreview(async (sessionId, node) => {
        const value = unwrapRemote<{ text: string, kind: string }>(await remoteCtx.remote.ompSessionTree.preview(sessionId, node))
        return {
          text: typeof value?.text === 'string' ? value.text : '',
          kind: typeof value?.kind === 'string' ? value.kind : '',
        }
      })
      setImages(async (sessionId, node) => {
        return unwrapRemote<readonly unknown[]>(await remoteCtx.remote.ompSessionTree.images(sessionId, node))
      })
      setCancelMove(async (sessionId) => {
        unwrapRemote<null>(await remoteCtx.remote.ompSessionTree.cancelMove(sessionId))
      })
      setDraft(async (sessionId, node) => {
        const value = unwrapRemote<string | null>(await remoteCtx.remote.ompSessionTree.draft(sessionId, node))
        return typeof value === 'string' ? value : null
      })
      setFeatures(async (sessionId) => {
        const value = unwrapRemote<{ branchSummary: boolean }>(await remoteCtx.remote.ompSessionTree.features(sessionId))
        return { branchSummary: value.branchSummary === true }
      })
    })
    return () => {
      setJump(undefined)
      setLabel(undefined)
      setCancel(undefined)
      setPreview(undefined)
      setImages(undefined)
      setCancelMove(undefined)
      setDraft(undefined)
      setFeatures(undefined)
      scope.dispose()
    }
  }, 'omp-session-tree: remote actions')
}
