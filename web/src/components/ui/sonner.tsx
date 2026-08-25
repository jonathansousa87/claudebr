import { Toaster as Sonner, type ToasterProps } from 'sonner'

/** Toaster (Sonner) vestido com os tokens do produto. */
function Toaster(props: ToasterProps) {
  return (
    <Sonner
      theme="dark"
      className="toaster"
      toastOptions={{
        style: {
          background: 'var(--bg-elevated)',
          border: '1px solid var(--line-strong)',
          color: 'var(--text-primary)',
          borderRadius: 'var(--radius-md)',
          fontFamily: 'inherit',
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
