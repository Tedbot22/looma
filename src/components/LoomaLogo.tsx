import { useLogo } from '../hooks/useLogo'
// PLACEHOLDER for the official Looma logo, used as the assistant's avatar in the support chat.
// To use the real logo: put the image in /public (for example /public/logo.png), then replace the

import { useState } from "react";
import { LOGO_SRC_3, STORE_NAME } from "../config";

// <span> below with:  <img src="/logo.png" alt={STORE_NAME} className={...} />
export default function LoomaLogo({ size = 32, className = '' }: { size?: number; className?: string }) {
    const src = useLogo('logo_chat_url', LOGO_SRC_3)
  const [failed, setFailed] = useState('') // remembered per address, so a new logo gets its own try
  const missing = failed === src
    if (missing) {
    return (
       <span
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: size * 0.45 }}
      className={`flex shrink-0 items-center justify-center rounded-full bg-white font-bold leading-none text-brand ring-1 ring-gray-200 ${className}`}
    >
      L
    </span>
    )
  }

  return (
    <img
      src={src}
      alt={STORE_NAME}
      onError={() => setFailed(src)}
      className={`block w-auto rounded-full max-w-[33px] object-contain ${className}`}
    />
  )
}
