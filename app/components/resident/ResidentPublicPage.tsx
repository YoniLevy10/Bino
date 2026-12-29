'use client'

import type { ReactNode } from 'react'

/** Shared branded chrome for public resident links: report, intake, join. */
export function ResidentPublicPage({
  brandName,
  logoUrl,
  kicker,
  children,
}: {
  brandName: string
  logoUrl?: string | null
  kicker: string
  children: ReactNode
}) {
  const name = brandName.trim() || 'Bino'

  return (
    <main className="resident-public-page" dir="rtl">
      <div className="resident-public-wrap">
        <header className="resident-public-brand">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={logoUrl?.trim() || '/bino-mark.png'}
            alt={name}
            className="resident-public-logo"
            width={104}
            height={104}
          />
          <div className="resident-public-brand-copy">
            <p className="resident-public-brand-name">{name}</p>
            <p className="resident-public-kicker">{kicker}</p>
          </div>
        </header>
        {children}
      </div>
    </main>
  )
}
