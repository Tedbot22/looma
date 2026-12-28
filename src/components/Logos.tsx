import { useLogo } from '../hooks/useLogo'
import { useState } from 'react'
import fallbackLogo from '../assets/logo-fallback.png?inline'
import { STORE_NAME, LOGO_SRC } from "../config"

export default function Logos({ size = 100, className = 'h-8 sm:h-9' }: {size?: number, className?: string }) {
  const src = useLogo('logo_url', LOGO_SRC)
  const [failed, setFailed] = useState('') // remembered per address, so a new logo gets its own try
  const missing = failed === src

  return (
    <img
      src={missing ? fallbackLogo : src}
      alt={STORE_NAME}
      style={{width: size, height: size/2, }}
      onError={() => setFailed(src)}
      className={`block w-auto max-w-[160px] object-contain ${className}`}
    />
  )
}