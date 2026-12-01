import { z } from 'zod'
import { createTypertRemoteInfo } from '@deepseek-ai/dsh-typert-protocol/remote-info'
import type { TypertRemoteCodecSpec, TypertRemoteSpec } from '@deepseek-ai/dsh-typert-protocol/types'

const sessionId: TypertRemoteCodecSpec = {
  mode: 'strict',
  typeSymbol: '@deepseek-ai/dsh-session/types#SessionId',
  create: () => z.string(),
  jsonSchema: { type: 'string' },
}

const seq: TypertRemoteCodecSpec = {
  mode: 'strict',
  typeSymbol: 'number',
  create: () => z.number(),
  jsonSchema: { type: 'number' },
}

const text: TypertRemoteCodecSpec = {
  mode: 'strict',
  typeSymbol: 'string',
  create: () => z.string(),
  jsonSchema: { type: 'string' },
}

const textOrNull: TypertRemoteCodecSpec = {
  mode: 'strict',
  typeSymbol: 'string | null',
  create: () => z.string().nullable(),
  jsonSchema: { type: ['string', 'null'] },
}

const settled: TypertRemoteCodecSpec = {
  mode: 'strict',
  typeSymbol: 'null',
  create: () => z.null(),
  jsonSchema: { type: 'null' },
}

const flag: TypertRemoteCodecSpec = {
  mode: 'strict',
  typeSymbol: 'boolean',
  create: () => z.boolean(),
  jsonSchema: { type: 'boolean' },
}

const moved: TypertRemoteCodecSpec = {
  mode: 'strict',
  typeSymbol: 'omp-session-tree#Moved',
  create: () => z.object({
    draft: z.string().nullable(),
    images: z.array(z.unknown()),
  }),
  jsonSchema: {
    type: 'object',
    properties: {
      draft: { type: ['string', 'null'] },
      images: { type: 'array' },
    },
    required: ['draft', 'images'],
  },
}

const images: TypertRemoteCodecSpec = {
  mode: 'strict',
  typeSymbol: 'omp-session-tree#Images',
  create: () => z.array(z.unknown()),
  jsonSchema: { type: 'array' },
}

const previewed: TypertRemoteCodecSpec = {
  mode: 'strict',
  typeSymbol: 'omp-session-tree#Preview',
  create: () => z.object({
    text: z.string(),
    kind: z.string(),
  }),
  jsonSchema: {
    type: 'object',
    properties: {
      text: { type: 'string' },
      kind: { type: 'string' },
    },
    required: ['text', 'kind'],
  },
}

const features: TypertRemoteCodecSpec = {
  mode: 'strict',
  typeSymbol: 'omp-session-tree#Features',
  create: () => z.object({ branchSummary: z.boolean() }),
  jsonSchema: {
    type: 'object',
    properties: { branchSummary: { type: 'boolean' } },
    required: ['branchSummary'],
  },
}

const spec: TypertRemoteSpec = {
  package: '@dsh-omp/session-tree',
  methods: {
    'ompSessionTree/move': {
      service: 'ompSessionTree',
      description: 'Move the session-tree leaf to one node.',
      invocation: { kind: 'direct' },
      scope: { context: 'agent', wire: 'agentId' },
      parameters: [
        {
          name: 'agent',
          wire: 'agentId',
          description: 'receiving Agent resolved from the Remote Agent scope.',
          source: 'lookup',
          lookup: 'agent',
          codec: sessionId,
          strictCodec: sessionId,
        },
        {
          name: 'node',
          description: 'tree node the branch continues from.',
          source: 'json',
          codec: seq,
          strictCodec: seq,
        },
        {
          name: 'branchSummary',
          description: 'summarize the abandoned branch before moving.',
          source: 'json',
          codec: flag,
          strictCodec: flag,
        },
        {
          name: 'customInstructions',
          description: 'custom instructions for the abandoned-branch summary.',
          source: 'json',
          codec: text,
          strictCodec: text,
          acceptsUndefined: true,
        },
      ],
      result: moved,
      sourceLocation: { file: 'packages/session-tree/src/index.ts', line: 212, column: 3 },
    },
    'ompSessionTree/label': {
      service: 'ompSessionTree',
      description: 'Set or clear the tree label of one node.',
      invocation: { kind: 'direct' },
      scope: { context: 'agent', wire: 'agentId' },
      parameters: [
        {
          name: 'agent',
          wire: 'agentId',
          description: 'receiving Agent resolved from the Remote Agent scope.',
          source: 'lookup',
          lookup: 'agent',
          codec: sessionId,
          strictCodec: sessionId,
        },
        {
          name: 'node',
          description: 'tree node that receives the label.',
          source: 'json',
          codec: seq,
          strictCodec: seq,
        },
        {
          name: 'label',
          description: 'label text; an empty string clears it.',
          source: 'json',
          codec: text,
          strictCodec: text,
        },
      ],
      result: settled,
      sourceLocation: { file: 'packages/session-tree/src/index.ts', line: 181, column: 3 },
    },
    'ompSessionTree/cancelCompaction': {
      service: 'ompSessionTree',
      description: 'Cancel one compaction without moving the branch leaf.',
      invocation: { kind: 'direct' },
      scope: { context: 'agent', wire: 'agentId' },
      parameters: [
        {
          name: 'agent',
          wire: 'agentId',
          description: 'receiving Agent resolved from the Remote Agent scope.',
          source: 'lookup',
          lookup: 'agent',
          codec: sessionId,
          strictCodec: sessionId,
        },
        {
          name: 'node',
          description: 'compaction tree node whose shadow is cancelled.',
          source: 'json',
          codec: seq,
          strictCodec: seq,
        },
      ],
      result: settled,
      sourceLocation: { file: 'packages/session-tree/src/index.ts', line: 190, column: 3 },
    },
    'ompSessionTree/cancelMove': {
      service: 'ompSessionTree',
      description: 'Abort the branch summary a live move is running.',
      invocation: { kind: 'direct' },
      scope: { context: 'agent', wire: 'agentId' },
      parameters: [
        {
          name: 'agent',
          wire: 'agentId',
          description: 'receiving Agent resolved from the Remote Agent scope.',
          source: 'lookup',
          lookup: 'agent',
          codec: sessionId,
          strictCodec: sessionId,
        },
      ],
      result: settled,
      sourceLocation: { file: 'packages/session-tree/src/index.ts', line: 265, column: 3 },
    },
    'ompSessionTree/images': {
      service: 'ompSessionTree',
      description: 'Images a rewound user message carried.',
      invocation: { kind: 'direct' },
      scope: { context: 'agent', wire: 'agentId' },
      parameters: [
        {
          name: 'agent',
          wire: 'agentId',
          description: 'receiving Agent resolved from the Remote Agent scope.',
          source: 'lookup',
          lookup: 'agent',
          codec: sessionId,
          strictCodec: sessionId,
        },
        {
          name: 'node',
          description: 'user-message tree node whose images are read.',
          source: 'json',
          codec: seq,
          strictCodec: seq,
        },
      ],
      result: images,
      sourceLocation: { file: 'packages/session-tree/src/index.ts', line: 272, column: 3 },
    },
    'ompSessionTree/features': {
      service: 'ompSessionTree',
      description: 'Whether a jump may summarize the abandoned branch.',
      invocation: { kind: 'direct' },
      scope: { context: 'agent', wire: 'agentId' },
      parameters: [
        {
          name: 'agent',
          wire: 'agentId',
          description: 'receiving Agent resolved from the Remote Agent scope.',
          source: 'lookup',
          lookup: 'agent',
          codec: sessionId,
          strictCodec: sessionId,
        },
      ],
      result: features,
      sourceLocation: { file: 'packages/session-tree/src/index.ts', line: 317, column: 3 },
    },
    'ompSessionTree/draft': {
      service: 'ompSessionTree',
      description: 'Full user text a rewound request restores into the editor.',
      invocation: { kind: 'direct' },
      scope: { context: 'agent', wire: 'agentId' },
      parameters: [
        {
          name: 'agent',
          wire: 'agentId',
          description: 'receiving Agent resolved from the Remote Agent scope.',
          source: 'lookup',
          lookup: 'agent',
          codec: sessionId,
          strictCodec: sessionId,
        },
        {
          name: 'node',
          description: 'user-message tree node whose full text is read.',
          source: 'json',
          codec: seq,
          strictCodec: seq,
        },
      ],
      result: textOrNull,
      sourceLocation: { file: 'packages/session-tree/src/index.ts', line: 281, column: 3 },
    },
    'ompSessionTree/preview': {
      service: 'ompSessionTree',
      description: 'Full text behind one tree row, for the panel preview.',
      invocation: { kind: 'direct' },
      scope: { context: 'agent', wire: 'agentId' },
      parameters: [
        {
          name: 'agent',
          wire: 'agentId',
          description: 'receiving Agent resolved from the Remote Agent scope.',
          source: 'lookup',
          lookup: 'agent',
          codec: sessionId,
          strictCodec: sessionId,
        },
        {
          name: 'node',
          description: 'tree node whose full text is read.',
          source: 'json',
          codec: seq,
          strictCodec: seq,
        },
      ],
      result: previewed,
      sourceLocation: { file: 'packages/session-tree/src/index.ts', line: 290, column: 3 },
    },
  },
}

export const TYPERT_REMOTE = createTypertRemoteInfo(spec, z)

/** A hand-written spec's method resolves the raw result envelope; generated clients unwrap it. */
export type RemoteEnvelope<T> =
  | { readonly ok: true, readonly value: T }
  | { readonly ok: false, readonly error: { readonly message?: string } }

export function unwrapRemote<T>(result: unknown): T {
  if (typeof result === 'object' && result !== null && 'ok' in result) {
    const envelope = result as RemoteEnvelope<T>
    if (envelope.ok) return envelope.value
    throw new Error(envelope.error?.message ?? 'remote call failed')
  }
  return result as T
}
