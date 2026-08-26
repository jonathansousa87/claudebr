import { toast } from 'sonner'

export function notifyError(message: string) {
  toast.error(message)
}

export function notifyWarning(message: string) {
  toast.warning(message)
}

export function notifyInfo(message: string) {
  toast.info(message)
}
