import { useLogo } from '../hooks/useLogo'
import { useState } from 'react'
import fallbackLogo from '../assets/logo-fallback-light.png?inline'
import { LOGO_SRC_2, STORE_NAME } from '../config'

// The store logo as an image. Put your file in /public and point LOGO_SRC (see config.ts) at it.
// If the file can't load (e.g. a poor connection), a small copy built into the app is shown instead.
// Change the size with the className, e.g. <Logo className="h-10" />.
export default function Logo({ size = 100, className = 'h-8 sm:h-9' }: { size?: number, className?: string }) {
  const src = useLogo('logo_footer_url', LOGO_SRC_2)
  const [failed, setFailed] = useState('') // remembered per address, so a new logo gets its own try
  const missing = failed === src

  return (
    <img
      src={missing ? fallbackLogo : src}
      alt={STORE_NAME}
      style={{width: size, height: size/2 }}
      onError={() => setFailed(src)}
      className={`block w-auto max-w-[160px] object-contain ${className}`}
    />
  )
}
