import { defineCustomEventMessaging } from '@webext-core/messaging/page'
import type { TranslatePriority } from './translator'

export interface TranslateRpcProtocol {
  translate(data: {
    texts: string[]
    to: string
    priority?: TranslatePriority
  }): string[]
  translateBatch(data: {
    texts: string[]
    to: string
    priority?: TranslatePriority
  }): string[]
}

export const rpc = defineCustomEventMessaging<TranslateRpcProtocol>({
  namespace: 'imp-translate-rpc',
})
