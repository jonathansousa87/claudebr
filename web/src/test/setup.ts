import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

afterEach(cleanup)

// O jsdom não implementa scrollTo nem layout real; o hook de rolagem depende de
// alturas. Preenchemos valores estáveis que os testes podem sobrescrever.
Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
  configurable: true,
  get() {
    return this.__scrollHeight ?? 0
  },
})
Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
  configurable: true,
  get() {
    return this.__clientHeight ?? 0
  },
})
