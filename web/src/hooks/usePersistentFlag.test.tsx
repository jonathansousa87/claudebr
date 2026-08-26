import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { usePersistentFlag } from './usePersistentFlag'

function Harness({ storageKey }: { storageKey: string }) {
  const [collapsed, setCollapsed] = usePersistentFlag(storageKey)
  return (
    <button onClick={() => setCollapsed(value => !value)} aria-pressed={collapsed}>
      alternar
    </button>
  )
}

function InitialValueHarness() {
  const [enabled] = usePersistentFlag('flag-nova', true)
  return <output data-testid="initial-value">{String(enabled)}</output>
}

describe('o colapso das laterais persiste entre recargas', () => {
  it('lembrar o estado no localStorage sob a chave dada', async () => {
    localStorage.removeItem('test:flag')
    const user = userEvent.setup()
    const first = render(<Harness storageKey="test:flag" />)
    expect(first.getByRole('button').getAttribute('aria-pressed')).toBe('false')
    await user.click(screen.getByRole('button'))
    expect(localStorage.getItem('test:flag')).toBe('1')

    // "Recarga": nova montagem lê o que ficou gravado.
    first.unmount()
    const second = render(<Harness storageKey="test:flag" />)
    expect(second.getByRole('button').getAttribute('aria-pressed')).toBe('true')
    await act(async () => {})
    localStorage.removeItem('test:flag')
  })

  it('usa o valor inicial quando a preferência ainda não existe', () => {
    localStorage.removeItem('flag-nova')
    const { getByTestId } = render(<InitialValueHarness />)

    expect(getByTestId('initial-value')).toHaveTextContent('true')
    localStorage.removeItem('flag-nova')
  })
})
