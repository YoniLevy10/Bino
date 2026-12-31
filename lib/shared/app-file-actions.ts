import { tx, uiDir } from '@/lib/i18n/runtime'
import { isBinoIosShell, postFileToNativeShell, postPrintToNativeShell, supportsNativeFileShare } from '@/lib/native-shell'

/**
 * Downloads and printing that also work inside the iOS app. WKWebView ignores
 * `<a download>` and `window.print()`, so files go to the share sheet there.
 */

function dataUrlToBlob(dataUrl: string): Blob {
  const [head, body = ''] = dataUrl.split(',')
  const type = head.slice(5).split(';')[0] || 'application/octet-stream'
  const bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0))
  return new Blob([bytes], { type })
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

function button(label: string, primary: boolean, onClick: () => void): HTMLButtonElement {
  const el = document.createElement('button')
  el.type = 'button'
  el.textContent = tx(label)
  el.style.cssText = `min-height:44px;padding:0 18px;border-radius:12px;font:inherit;font-weight:700;cursor:pointer;border:1px solid ${
    primary ? '#2563eb' : '#cbd5e1'
  };background:${primary ? '#2563eb' : '#fff'};color:${primary ? '#fff' : '#0f172a'}`
  el.addEventListener('click', onClick)
  return el
}

function sheet(content: HTMLElement[], actions: HTMLButtonElement[], full = false): HTMLDialogElement {
  const dialog = document.createElement('dialog')
  dialog.dir = uiDir()
  dialog.setAttribute('data-app-file-sheet', '')
  dialog.style.cssText = `position:fixed;inset:0;margin:auto;padding:${full ? '0' : '20px'};border:0;border-radius:${
    full ? '0' : '20px'
  };background:#fff;color:#0f172a;font-family:inherit;width:${full ? '100vw' : 'min(380px,calc(100vw - 32px))'};height:${
    full ? '100dvh' : 'fit-content'
  };max-width:100vw;max-height:100dvh;box-sizing:border-box;box-shadow:0 0 0 100vmax rgba(15,23,42,.55)`
  const inner = document.createElement('div')
  inner.style.cssText = `display:flex;flex-direction:column;gap:14px;align-items:center;text-align:center;height:${full ? '100%' : 'auto'}`
  const row = document.createElement('div')
  row.style.cssText = `display:flex;flex-wrap:wrap;gap:10px;justify-content:center;padding:${full ? '12px 12px 28px' : '0'}`
  row.append(...actions, button('סגירה', false, () => dialog.close()))
  inner.append(...content, row)
  dialog.append(inner)
  dialog.addEventListener('close', () => dialog.remove())
  document.body.append(dialog)
  dialog.showModal()
  return dialog
}

function text(value: string, raw = false): HTMLParagraphElement {
  const p = document.createElement('p')
  p.textContent = raw ? value : tx(value)
  p.style.cssText = 'margin:0;font-size:15px;line-height:1.5;overflow-wrap:anywhere'
  return p
}

function canShareFile(file: File): boolean {
  try {
    return typeof navigator.share === 'function' && Boolean(navigator.canShare?.({ files: [file] }))
  } catch {
    return false
  }
}

/** Builds without native sharing: Web Share when available, otherwise a preview. */
function showFileSheet(file: File) {
  const content: HTMLElement[] = []
  const actions: HTMLButtonElement[] = []
  let previewUrl = ''
  if (file.type.startsWith('image/')) {
    previewUrl = URL.createObjectURL(file)
    const img = document.createElement('img')
    img.src = previewUrl
    img.alt = file.name
    img.style.cssText = 'width:240px;max-width:100%;-webkit-touch-callout:default'
    content.push(img, text('אפשר ללחוץ לחיצה ארוכה על התמונה כדי לשמור או לשתף אותה.'))
  } else {
    content.push(text(file.name, true))
  }
  if (canShareFile(file)) {
    actions.push(button('שיתוף או שמירה', true, () => void navigator.share({ files: [file] }).catch(() => {})))
  } else if (!previewUrl) {
    if (file.type.startsWith('text/')) {
      actions.push(
        button('העתקת התוכן', true, () => {
          void file.text().then((body) => navigator.clipboard.writeText(body)).catch(() => {})
        })
      )
    } else {
      content.push(text('בגרסה הזו של האפליקציה אי אפשר לשמור את הקובץ. עדכנו את האפליקציה או הורידו אותו מהאתר.'))
    }
  }
  const dialog = sheet(content, actions)
  if (previewUrl) dialog.addEventListener('close', () => URL.revokeObjectURL(previewUrl))
}

async function shareInApp(file: File) {
  if (supportsNativeFileShare()) {
    if (postFileToNativeShell(file.name, file.type, await blobToBase64(file))) return
  }
  if (canShareFile(file)) {
    try {
      await navigator.share({ files: [file] })
      return
    } catch (e) {
      if ((e as { name?: string })?.name === 'AbortError') return
      // The tap expired while the file was generated; the sheet offers a fresh one.
    }
  }
  showFileSheet(file)
}

/** Save a generated file (Blob or base64 data URL). */
export function saveGeneratedFile(source: Blob | string, filename: string): void {
  if (isBinoIosShell()) {
    const blob = typeof source === 'string' ? dataUrlToBlob(source) : source
    void shareInApp(new File([blob], filename, { type: blob.type.split(';')[0] }))
    return
  }
  const url = typeof source === 'string' ? source : URL.createObjectURL(source)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  if (typeof source !== 'string') window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * Print a standalone HTML document inside the iOS app.
 * Returns false in a browser so the caller keeps its own print window.
 */
export function printHtmlInApp(html: string): boolean {
  if (!isBinoIosShell()) return false
  const base = `<base href="${window.location.origin}/">`
  const doc = html.replace(/<script\b[\s\S]*?<\/script>/gi, '').replace(/<head([^>]*)>/i, `<head$1>${base}`)
  if (postPrintToNativeShell(doc)) return true
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-same-origin')
  frame.title = tx('תצוגה מקדימה')
  frame.srcdoc = doc
  frame.style.cssText = 'flex:1;width:100%;border:0;background:#fff'
  const actions: HTMLButtonElement[] = []
  if (typeof navigator.share === 'function') {
    actions.push(
      button('שיתוף', true, () => {
        const body = frame.contentDocument?.body?.innerText ?? ''
        void navigator.share({ title: frame.contentDocument?.title || 'BINO', text: body }).catch(() => {})
      })
    )
  }
  sheet([frame], actions, true)
  return true
}
