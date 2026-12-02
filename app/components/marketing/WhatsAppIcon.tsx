type WhatsAppIconProps = {
  className?: string
}

/** Local WhatsApp mark — no third-party CDN dependency on CTA buttons. */
export function WhatsAppIcon({ className }: WhatsAppIconProps) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/marketing/whatsapp.svg"
      alt=""
      aria-hidden="true"
      width={24}
      height={24}
      className={className}
      decoding="async"
    />
  )
}
