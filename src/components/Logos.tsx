import { useState } from 'react'
import fallbackLogo from '../assets/logo-fallback.png?inline'
import { STORE_NAME, LOGO_SRC } from "../config"

export default function Logos({ size = 100, className = 'h-8 sm:h-9' }: {size?: number, className?: string }) {
  const [missing, setMissing] = useState(false)

  return (
    <img
      src={missing ? fallbackLogo : LOGO_SRC}
      alt={STORE_NAME}
      style={{width: size, height: size/2, }}
      onError={() => setMissing(true)}
      className={`block w-auto max-w-[160px] object-contain ${className}`}
    />
  )
}