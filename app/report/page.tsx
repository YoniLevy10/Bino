'use client'

import Link from 'next/link'
import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { toast, asyncHandler, validateResponse } from '@/lib/errors/error-handler'
import { fetchWithTimeout, MUTATION_FETCH_TIMEOUT_MS } from '@/lib/shared/fetch-with-timeout'
import { TM } from '@/lib/toast-messages'
import { validateRequired, validateMinLength } from '@/lib/validators'
import {
  cleanReporterName,
  normalizeReporterPhone,
  REPORTER_NAME_ERROR,
  REPORTER_NAME_MAX,
  REPORTER_PHONE_ERROR,
} from '@/lib/residents/report-reporter-contact'
import { LoadingSpinner } from '../components/ui'

type ProjectRow = {
  id: string
  name: string
  project_code: string
  client_id?: string
}

type ClientBranding = {
  id: string
  name: string | null
  logo_url: string | null
}

function ReportPageContent() {
  const searchParams = useSearchParams()
  const paramProjectCode = (searchParams.get('project') || '').toUpperCase()
  const clientFromUrl = (searchParams.get('client') || '').trim()
  const effectiveClientId = useMemo(() => {
    if (clientFromUrl) return clientFromUrl
    if (process.env.NODE_ENV === 'development') {
      return (process.env.NEXT_PUBLIC_BAMAKOR_CLIENT_ID || '').trim()
    }
    return ''
  }, [clientFromUrl])

  const [description, setDescription] = useState('')
  const [reporterName, setReporterName] = useState('')
  const [reporterPhone, setReporterPhone] = useState('')
  const [contactError, setContactError] = useState<'name' | 'phone' | null>(null)
  const [loading, setLoading] = useState(false)
  const [successMessage, setSuccessMessage] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [projects, setProjects] = useState<ProjectRow[]>([])
  const [selectedProjectCode, setSelectedProjectCode] = useState(paramProjectCode)
  const [searchInput, setSearchInput] = useState('')
  const [showDropdown, setShowDropdown] = useState(false)
  const [selectedFiles, setSelectedFiles] = useState<File[]>([])
  const [imageUploadError, setImageUploadError] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [loadingProjects, setLoadingProjects] = useState(false)
  const [branding, setBranding] = useState<ClientBranding | null>(null)

  const SUPPORTED_MIME_TYPES = [
    'image/jpeg',
    'image/png',
    'image/webp',
    'video/mp4',
    'video/webm',
  ] as const
  const MAX_IMAGE_SIZE = 5 * 1024 * 1024
  const MAX_VIDEO_SIZE = 15 * 1024 * 1024
  const MAX_FILES = 3

  // Keep URL ?project= in sync — useState(initial) alone can miss late searchParams hydration.
  useEffect(() => {
    if (paramProjectCode) setSelectedProjectCode(paramProjectCode)
  }, [paramProjectCode])

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput.trim()), 350)
    return () => clearTimeout(t)
  }, [searchInput])

  useEffect(() => {
    let cancelled = false
    async function loadBranding() {
      if (!effectiveClientId) {
        setBranding(null)
        return
      }
      try {
        const brandingUrl = new URL('/api/public/client-branding', window.location.origin)
        brandingUrl.searchParams.set('client_id', effectiveClientId)
        const brandingRes = await fetchWithTimeout(brandingUrl.toString())
        if (!brandingRes.ok) return
        const brandingJson = (await brandingRes.json()) as { client?: ClientBranding }
        if (!cancelled) setBranding(brandingJson.client || null)
      } catch {
        /* keep platform default branding */
      }
    }
    void loadBranding()
    return () => {
      cancelled = true
    }
  }, [effectiveClientId])

  useEffect(() => {
    async function loadProjects() {
      setLoadingProjects(true)
      try {
        await asyncHandler(
          async () => {
            if (!effectiveClientId) {
              setProjects([])
              return
            }
            const url = new URL('/api/public/projects', window.location.origin)
            url.searchParams.set('client_id', effectiveClientId)
            if (debouncedSearch.length >= 2) {
              url.searchParams.set('q', debouncedSearch)
            } else if (paramProjectCode) {
              url.searchParams.set('project', paramProjectCode)
            }

            const res = await fetchWithTimeout(url.toString())
            if (!res.ok) {
              const j = await res.json().catch(() => ({}))
              throw new Error((j as { error?: string }).error || 'טעינת הבניינים נכשלה')
            }
            const j = (await res.json()) as { projects?: ProjectRow[] }
            setProjects(j.projects || [])
          },
          {
            context: 'טעינת הבניינים',
            showErrorToast: true,
          }
        )
      } finally {
        setLoadingProjects(false)
      }
    }

    loadProjects()
  }, [effectiveClientId, paramProjectCode, debouncedSearch])

  // Only search if input is 2+ characters
  const searchResults = useMemo(() => {
    if (searchInput.trim().length < 2) return []
    
    const lowerSearch = searchInput.toLowerCase()
    return projects.filter((project) =>
      project.name.toLowerCase().includes(lowerSearch) ||
      project.project_code.toLowerCase().includes(lowerSearch)
    )
  }, [searchInput, projects])

  const prevSearchResultsRef = useRef<ProjectRow[] | null>(null)

  // Auto-select if exactly 1 result
  useEffect(() => {
    if (
      searchResults.length === 1 &&
      prevSearchResultsRef.current?.length !== 1
    ) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSelectedProjectCode(searchResults[0].project_code)
      setShowDropdown(false)
    }
    prevSearchResultsRef.current = searchResults
  }, [searchResults])

  const effectiveProjectCode = selectedProjectCode || paramProjectCode

  const canSubmit = useMemo(() => {
    return Boolean(effectiveProjectCode && description.trim().length >= 3)
  }, [effectiveProjectCode, description])

  function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || [])
    setImageUploadError('')

    // Validate file count
    if (selectedFiles.length + files.length > MAX_FILES) {
      setImageUploadError(`אפשר להעלות עד ${MAX_FILES} קבצים`)
      return
    }

    // Validate each file
    for (const file of files) {
      if (!SUPPORTED_MIME_TYPES.includes(file.type as (typeof SUPPORTED_MIME_TYPES)[number])) {
        setImageUploadError('אפשר להעלות תמונות JPG, PNG או WebP, וסרטוני MP4 או WebM')
        return
      }
      const maxSize = file.type.startsWith('video/') ? MAX_VIDEO_SIZE : MAX_IMAGE_SIZE
      if (file.size > maxSize) {
        const maxMb = Math.round(maxSize / (1024 * 1024))
        setImageUploadError(`הקובץ "${file.name}" גדול מדי (עד ${maxMb}MB)`)
        return
      }
    }

    setSelectedFiles([...selectedFiles, ...files])
  }

  function removeFile(indexToRemove: number) {
    setSelectedFiles(selectedFiles.filter((_, i) => i !== indexToRemove))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    setSuccessMessage('')
    setErrorMessage('')
    setImageUploadError('')
    setContactError(null)

    // Validation
    const projectError = validateRequired(effectiveProjectCode || '', 'Building')
    if (projectError) {
      setErrorMessage(projectError.message)
      return
    }

    const contactName = cleanReporterName(reporterName)
    if (!contactName) {
      setContactError('name')
      document.getElementById('reporterName')?.focus()
      return
    }
    const contactPhone = normalizeReporterPhone(reporterPhone)
    if (!contactPhone) {
      setContactError('phone')
      document.getElementById('reporterPhone')?.focus()
      return
    }

    const descError = validateMinLength(description, 3, 'Description')
    if (descError) {
      setErrorMessage(descError.message)
      return
    }

    if (!effectiveClientId) {
      setErrorMessage('קישור הדיווח לא תקין — חסר מזהה לקוח (?client=). השתמשו בקישור מהבניין.')
      return
    }

    setLoading(true)

    const result = await asyncHandler(
      async () => {
        const formData = new FormData()
        formData.append('client_id', effectiveClientId)
        formData.append('project_code', effectiveProjectCode)
        formData.append('description', description.trim())
        formData.append('reporter_name', contactName)
        formData.append('reporter_phone', contactPhone)
        formData.append('source', 'web_form')

        // Add selected image files
        selectedFiles.forEach((file) => {
          formData.append('attachments', file)
        })

        const response = await fetchWithTimeout('/api/create-ticket', {
          method: 'POST',
          body: formData,
        }, MUTATION_FETCH_TIMEOUT_MS)

        await validateResponse(response, 'Failed to submit issue')
        return await response.json()
      },
      {
        context: 'Failed to submit issue',
        showErrorToast: false,
        onError: (error) => {
          setErrorMessage(error)
        },
      }
    )

    if (result) {
      // Show warning if some images failed but ticket was created
      if (result.imageUploadWarning) {
        toast.warning(result.imageUploadWarning)
      }

      setSuccessMessage(`תקלה #${result.ticketNumber} נשלחה בהצלחה`)
      toast.success(`טיקט #${result.ticketNumber} נוצר בהצלחה`)

      // Reset form
      setDescription('')
      setReporterName('')
      setReporterPhone('')
      setSelectedProjectCode('')
      setSearchInput('')
      setSelectedFiles([])
    }

    setLoading(false)
  }

  const selectedProject = effectiveProjectCode
    ? projects.find((p) => p.project_code === effectiveProjectCode)
    : null
  const brandName = branding?.name?.trim() || 'Bino'

  return (
    <main style={styles.page} dir="rtl">
      <div style={styles.wrapper}>
        <div style={styles.brandRow}>
          {/* Prefer clients.logo_url; otherwise platform Bino icon. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={branding?.logo_url || '/bino-mark.png'}
            alt={brandName}
            style={styles.logoImage}
          />
          <div>
            <div style={styles.brandTitle}>{brandName}</div>
            <div style={styles.brandSubtitle}>דיווח תקלה</div>
          </div>
        </div>

        <div style={styles.card}>
          <div style={styles.headerBlock}>
            <h1 style={styles.title}>דיווח תקלה</h1>
            <p style={styles.subtitle}>
              כתבו בקצרה מה קרה → לחצו «שליחה». אין צורך באפליקציה. אם משהו לא ברור — פנו להנהלת
              הבניין.
            </p>
          </div>

          {paramProjectCode && selectedProject ? (
            <div style={styles.projectInfo}>
              <span style={styles.projectLabel}>בניין</span>
              <span style={styles.projectValue}>{selectedProject.name}</span>
            </div>
          ) : (
            <div style={styles.field}>
              <label htmlFor="buildingSearch" style={styles.label}>
                חיפוש בניין
              </label>
              {loadingProjects && effectiveClientId ? (
                <div style={{ padding: '12px 0', color: '#6B7280', fontSize: '14px' }} aria-busy>
                  טוען בניינים…
                </div>
              ) : null}
              <div style={styles.searchContainer}>
                <input
                  id="buildingSearch"
                  type="text"
                  value={searchInput}
                  onChange={(e) => {
                    setSearchInput(e.target.value)
                    setShowDropdown(true)
                  }}
                  onFocus={() => setShowDropdown(true)}
                  placeholder="שם הבניין או הכתובת"
                  style={styles.input}
                />
                {showDropdown && searchInput.trim().length >= 2 && (
                  <div style={styles.dropdown}>
                    {searchResults.length === 0 ? (
                      <div style={styles.dropdownItem}>לא נמצאו בניינים</div>
                    ) : (
                      searchResults.slice(0, 5).map((project) => (
                        <button
                          key={project.id}
                          type="button"
                          onClick={() => {
                            setSelectedProjectCode(project.project_code)
                            setSearchInput(project.name)
                            setShowDropdown(false)
                          }}
                          style={styles.dropdownItem}
                        >
                          <div style={styles.dropdownItemName}>{project.name}</div>
                        </button>
                      ))
                    )}
                  </div>
                )}
                {searchInput.trim().length >= 2 && searchResults.length === 1 && (
                  <div style={styles.autoSelectNote}>נבחר: {searchResults[0].name}</div>
                )}
              </div>
              {selectedProjectCode && !paramProjectCode && (
                <div style={styles.selectedLabel}>
                  נבחר: <strong>{selectedProject?.name || 'בניין נבחר'}</strong>
                </div>
              )}
            </div>
          )}

          {!selectedProjectCode && !paramProjectCode && searchInput.trim().length === 0 && (
            <div style={styles.infoBox}>
              התחילו להקליד שם בניין או כתובת.
            </div>
          )}

          {successMessage && <div style={styles.successBox}>{successMessage}</div>}
          {errorMessage && <div style={styles.errorBox}>{errorMessage}</div>}
          {!effectiveClientId && (
            <div style={styles.errorBox} role="alert">
              פתחו את הדף מהקישור של הבניין. הקישור שקיבלתם מחברת הניהול כולל את פרטי הבניין.
            </div>
          )}

          <form onSubmit={handleSubmit} style={styles.form}>
            <div style={styles.field}>
              <div style={styles.contactRow}>
                <div style={styles.contactField}>
                  <label htmlFor="reporterName" style={styles.label}>
                    השם שלכם
                  </label>
                  <input
                    id="reporterName"
                    type="text"
                    name="name"
                    autoComplete="name"
                    aria-required="true"
                    aria-invalid={contactError === 'name'}
                    aria-describedby={contactError === 'name' ? 'reporterNameError' : 'contactHint'}
                    maxLength={REPORTER_NAME_MAX}
                    value={reporterName}
                    onChange={(e) => {
                      setReporterName(e.target.value)
                      if (contactError === 'name') setContactError(null)
                    }}
                    placeholder="השם המלא"
                    style={contactError === 'name' ? { ...styles.input, border: '1px solid #DC2626' } : styles.input}
                  />
                  {contactError === 'name' && (
                    <span id="reporterNameError" role="alert" style={styles.fieldError}>
                      {REPORTER_NAME_ERROR}
                    </span>
                  )}
                </div>

                <div style={styles.contactField}>
                  <label htmlFor="reporterPhone" style={styles.label}>
                    מספר טלפון
                  </label>
                  <input
                    id="reporterPhone"
                    type="tel"
                    name="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    dir="ltr"
                    aria-required="true"
                    aria-invalid={contactError === 'phone'}
                    aria-describedby={contactError === 'phone' ? 'reporterPhoneError' : 'contactHint'}
                    maxLength={25}
                    value={reporterPhone}
                    onChange={(e) => {
                      setReporterPhone(e.target.value)
                      if (contactError === 'phone') setContactError(null)
                    }}
                    placeholder="050-1234567"
                    style={{
                      ...styles.input,
                      ...(contactError === 'phone' ? { border: '1px solid #DC2626' } : null),
                      textAlign: 'right',
                    }}
                  />
                  {contactError === 'phone' && (
                    <span id="reporterPhoneError" role="alert" style={styles.fieldError}>
                      {REPORTER_PHONE_ERROR}
                    </span>
                  )}
                </div>
              </div>
              <p id="contactHint" style={{ ...styles.fieldHint, margin: 0 }}>
                הפרטים נשמרים אצל הנהלת הבניין לצורך טיפול בתקלה.
              </p>
            </div>

            <div style={styles.field}>
              <label htmlFor="description" style={styles.label}>
                תיאור התקלה
              </label>
              <textarea
                id="description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="למשל: נזילה ליד המעלית, תקלה בחשמל, דלת שבורה"
                style={styles.textarea}
                rows={6}
              />
            </div>

            <div style={styles.field}>
              <label htmlFor="images" style={styles.label}>
                תמונות או סרטונים (לא חובה)
              </label>
              <p style={styles.fieldHint}>
                עד {MAX_FILES} קבצים. תמונה עד 5MB, סרטון עד 15MB.
              </p>
              <input
                id="images"
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
                onChange={handleFileSelect}
                style={styles.fileInput}
              />
              {imageUploadError && <div style={styles.errorBox}>{imageUploadError}</div>}
              {selectedFiles.length > 0 && (
                <div style={styles.filePreviewContainer}>
                  {selectedFiles.map((file, idx) => (
                    <div key={idx} style={styles.filePreview}>
                      {file.type.startsWith('video/') ? (
                        <video
                          src={URL.createObjectURL(file)}
                          controls
                          style={styles.filePreviewImg}
                        />
                      ) : (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={URL.createObjectURL(file)}
                          alt={`Preview ${idx + 1}`}
                          style={styles.filePreviewImg}
                        />
                      )}
                      <div style={styles.filePreviewName}>{file.name}</div>
                      <button
                        type="button"
                        onClick={() => removeFile(idx)}
                        style={styles.fileRemoveButton}
                      >
                        x
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={!canSubmit || loading}
              style={{
                ...styles.submitButton,
                opacity: !canSubmit || loading ? 0.6 : 1,
                cursor: !canSubmit || loading ? 'not-allowed' : 'pointer',
              }}
            >
              {loading ? 'שולחים...' : 'שליחת הדיווח'}
            </button>
          </form>

          <div style={styles.footerNote}>
            אחרי השליחה, התקלה נרשמת במערכת של {brandName}.
          </div>

          <div style={styles.backRow}>
            <Link href="/dashboard" style={styles.backLink}>
              חזרה ללוח הבקרה
            </Link>
          </div>
        </div>
      </div>
    </main>
  )
}

export default function ReportPage() {
  return (
    <Suspense fallback={<div style={{ display: 'flex', justifyContent: 'center', padding: 48 }}><LoadingSpinner /></div>}>
      <ReportPageContent />
    </Suspense>
  )
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    height: '100dvh',
    overflow: 'auto',
    overscrollBehavior: 'contain',
    WebkitOverflowScrolling: 'touch',
    background: 'linear-gradient(180deg, #F5F6F8 0%, #EEF1F4 100%)',
    fontFamily: 'Inter, Arial, Helvetica, sans-serif',
    padding: '32px 16px',
    paddingTop: 'calc(32px + env(safe-area-inset-top))',
    color: '#111827',
  },
  wrapper: {
    maxWidth: '720px',
    margin: '0 auto',
  },
  brandRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    marginBottom: '20px',
  },
  logoImage: {
    width: '44px',
    height: '44px',
    borderRadius: '12px',
    objectFit: 'contain',
    background: '#FFFFFF',
    border: '1px solid #E5E7EB',
  },
  brandTitle: {
    fontSize: '20px',
    fontWeight: 800,
  },
  brandSubtitle: {
    fontSize: '13px',
    color: '#6B7280',
  },
  card: {
    background: '#FFFFFF',
    border: '1px solid #E5E7EB',
    borderRadius: '24px',
    padding: '24px',
    boxShadow: '0 12px 30px rgba(17, 24, 39, 0.06)',
  },
  headerBlock: {
    marginBottom: '20px',
  },
  title: {
    margin: 0,
    fontSize: '32px',
    fontWeight: 800,
    lineHeight: 1.1,
  },
  subtitle: {
    margin: '10px 0 0 0',
    color: '#6B7280',
    fontSize: '15px',
    lineHeight: 1.6,
  },
  projectInfo: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '12px',
    padding: '14px 16px',
    borderRadius: '14px',
    background: '#F9FAFB',
    border: '1px solid #E5E7EB',
    marginBottom: '18px',
    flexWrap: 'wrap',
  },
  projectLabel: {
    fontSize: '13px',
    color: '#6B7280',
    fontWeight: 700,
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
  },
  projectValue: {
    fontSize: '16px',
    fontWeight: 800,
    color: '#111827',
  },
  form: {
    display: 'grid',
    gap: '18px',
  },
  field: {
    display: 'grid',
    gap: '8px',
  },
  contactRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '14px',
  },
  contactField: {
    display: 'grid',
    gap: '8px',
    alignContent: 'start',
    flex: '1 1 220px',
    minWidth: 0,
  },
  fieldError: {
    fontSize: '13px',
    fontWeight: 600,
    color: '#B91C3C',
  },
  label: {
    fontSize: '14px',
    fontWeight: 700,
    color: '#374151',
  },
  searchContainer: {
    position: 'relative',
    width: '100%',
  },
  input: {
    width: '100%',
    padding: '14px 16px',
    borderRadius: '12px',
    border: '1px solid #D1D5DB',
    background: '#FFFFFF',
    fontSize: '15px',
    color: '#111827',
    outline: 'none',
    boxSizing: 'border-box',
    minHeight: '44px',
    display: 'flex',
    alignItems: 'center',
  },
  dropdown: {
    position: 'absolute',
    top: '100%',
    left: 0,
    right: 0,
    background: '#FFFFFF',
    border: '1px solid #D1D5DB',
    borderTop: 'none',
    borderRadius: '0 0 12px 12px',
    boxShadow: '0 8px 16px rgba(0,0,0,0.08)',
    maxHeight: '240px',
    overflowY: 'auto',
    zIndex: 10,
  },
  dropdownItem: {
    display: 'block',
    width: '100%',
    textAlign: 'left',
    padding: '12px 16px',
    background: 'none',
    border: 'none',
    borderBottom: '1px solid #F3F4F6',
    cursor: 'pointer',
    transition: 'background 0.15s ease',
  },
  dropdownItemName: {
    fontSize: '14px',
    fontWeight: 700,
    color: '#111827',
    marginBottom: '4px',
  },
  dropdownItemCode: {
    fontSize: '12px',
    color: '#6B7280',
  },
  autoSelectNote: {
    fontSize: '13px',
    color: '#059669',
    fontWeight: 600,
    marginTop: '8px',
  },
  selectedLabel: {
    fontSize: '13px',
    color: '#374151',
    marginTop: '8px',
    padding: '8px 12px',
    background: '#F9FAFB',
    borderRadius: '8px',
  },
  infoBox: {
    background: '#F0F9FF',
    color: '#0369A1',
    border: '1px solid #BAE6FD',
    borderRadius: '12px',
    padding: '14px 16px',
    marginBottom: '16px',
    fontSize: '14px',
  },
  textarea: {
    width: '100%',
    padding: '14px 16px',
    borderRadius: '12px',
    border: '1px solid #D1D5DB',
    background: '#FFFFFF',
    fontSize: '15px',
    color: '#111827',
    outline: 'none',
    resize: 'vertical',
    boxSizing: 'border-box',
    fontFamily: 'Inter, Arial, Helvetica, sans-serif',
    minHeight: '120px',
  },
  submitButton: {
    background: '#111827',
    color: '#FFFFFF',
    border: '1px solid #111827',
    borderRadius: '12px',
    padding: '14px 18px',
    fontSize: '15px',
    fontWeight: 800,
    minHeight: '44px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    transition: 'all 0.2s ease',
  },
  successBox: {
    background: '#ECFDF5',
    color: '#166534',
    border: '1px solid #BBF7D0',
    borderRadius: '12px',
    padding: '14px 16px',
    marginBottom: '16px',
    fontWeight: 600,
  },
  errorBox: {
    background: '#FEF2F2',
    color: '#B91C3C',
    border: '1px solid #FECACA',
    borderRadius: '12px',
    padding: '14px 16px',
    marginBottom: '16px',
    fontWeight: 600,
  },
  footerNote: {
    marginTop: '18px',
    fontSize: '13px',
    color: '#6B7280',
    lineHeight: 1.6,
  },
  backRow: {
    marginTop: '18px',
  },
  backLink: {
    color: '#111827',
    fontWeight: 700,
    textDecoration: 'none',
  },
  fieldHint: {
    fontSize: '13px',
    color: '#6B7280',
    margin: '8px 0 12px 0',
  },
  fileInput: {
    width: '100%',
    padding: '12px 14px',
    borderRadius: '12px',
    border: '2px dashed #D1D5DB',
    background: '#F9FAFB',
    fontSize: '14px',
    color: '#111827',
    cursor: 'pointer',
    boxSizing: 'border-box',
  },
  filePreviewContainer: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(100px, 1fr))',
    gap: '12px',
    marginTop: '12px',
  },
  filePreview: {
    position: 'relative',
    borderRadius: '12px',
    overflow: 'hidden',
    border: '1px solid #E5E7EB',
    backgroundColor: '#F9FAFB',
  },
  filePreviewImg: {
    width: '100%',
    height: '100px',
    objectFit: 'cover',
  },
  filePreviewName: {
    fontSize: '11px',
    padding: '4px 6px',
    color: '#6B7280',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  fileRemoveButton: {
    position: 'absolute',
    top: '4px',
    right: '4px',
    background: 'rgba(0,0,0,0.6)',
    color: '#FFFFFF',
    border: 'none',
    borderRadius: '4px',
    width: '24px',
    height: '24px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    fontSize: '16px',
  },
}

