import type { VjApi } from '../shared/types'

declare global {
  interface Window {
    vj: VjApi
  }
}

export {}
