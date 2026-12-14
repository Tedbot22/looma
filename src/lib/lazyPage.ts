import { lazy, type ComponentType } from 'react'
import { importWithRetry } from './network'

// React.lazy for pages: a page that fails to download on a weak connection is retried before the customer
// ever sees an error (and waits for the connection if the phone is offline).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const lazyPage = <T extends ComponentType<any>>(load: () => Promise<{ default: T }>) =>
  lazy(() => importWithRetry(load))
