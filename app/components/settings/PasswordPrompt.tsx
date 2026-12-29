'use client'

import { useEffect, useRef, useState } from 'react'
import { createClient } from '@/utils/supabase/client'
import { theme } from '@/app/components/ui/theme'
import { toast } from '@/lib/errors/error-handler'
import { clearPasswordPrompt, isPasswordPromptQueued, needsPasswordPrompt } from '@/lib/account/login-link'
import { AccountPasswordPanel } from './AccountPasswordPanel'

/** Asks for a password right after an email sign-in by a user who has none. */
export function PasswordPrompt() {
  const ref = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!isPasswordPromptQueued()) return
    let cancelled = false
    void createClient()
      .auth.getSession()
      .then(({ data }) => {
        if (cancelled) return
        if (needsPasswordPrompt(data.session?.user.user_metadata)) setOpen(true)
        else clearPasswordPrompt()
      })
      .catch(() => clearPasswordPrompt())
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const dialog = ref.current
    if (open && dialog && !dialog.open) dialog.showModal()
    return () => dialog?.close()
  }, [open])

  if (!open) return null

  const done = (saved: boolean) => {
    ref.current?.close()
    setOpen(false)
    clearPasswordPrompt()
    toast.success(saved ? 'הסיסמה נשמרה' : 'אפשר לקבוע סיסמה בכל זמן בהגדרות ← החשבון שלי')
  }

  return (
    <dialog
      ref={ref}
      data-password-prompt
      dir="rtl"
      aria-label="בחירת סיסמה לחשבון"
      onCancel={(e) => {
        e.preventDefault()
        done(false)
      }}
      style={{
        position: 'fixed',
        inset: 0,
        margin: 'auto',
        width: 'min(420px, calc(100vw - 24px))',
        padding: 0,
        border: 0,
        borderRadius: 20,
        background: theme.colors.surface,
        color: theme.colors.textPrimary,
        boxShadow: '0 24px 64px rgba(15, 23, 42, 0.28)',
      }}
    >
      <style>{'dialog[data-password-prompt]::backdrop{background:rgba(15,23,42,.55)}'}</style>
      <AccountPasswordPanel onDone={done} />
    </dialog>
  )
}
