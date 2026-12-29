import type { ReactNode } from 'react'

const NAVY = '#0F172A'
const BLUE = '#2563EB'
const MUTED = '#64748B'
const LINE = '#E2E8F0'
const GREEN = '#128C7E'

/** RTL text whose right edge sits at x. */
function T({ x, y, size = 12, weight = 500, fill = NAVY, center, children }: {
  x: number; y: number; size?: number; weight?: number; fill?: string; center?: boolean; children: ReactNode
}) {
  return (
    <text x={x} y={y} fontSize={size} fontWeight={weight} fill={fill} direction="rtl" textAnchor={center ? 'middle' : 'start'}>
      {children}
    </text>
  )
}

function Scene({ label, tint, children }: { label: string; tint: string; children: ReactNode }) {
  return (
    <svg viewBox="0 0 440 240" role="img" aria-label={label} style={{ display: 'block', width: '100%', height: '100%' }}>
      <circle cx="220" cy="130" r="112" fill={tint} />
      <circle cx="62" cy="58" r="7" fill={tint} />
      <circle cx="388" cy="190" r="10" fill={tint} />
      <circle cx="372" cy="52" r="4" fill={tint} />
      {children}
    </svg>
  )
}

function Phone({ x = 140, children, bg = '#fff' }: { x?: number; children: ReactNode; bg?: string }) {
  return (
    <g transform={`translate(${x} 14)`}>
      <rect width="160" height="250" rx="22" fill={NAVY} />
      <rect x="7" y="7" width="146" height="240" rx="16" fill={bg} />
      <rect x="60" y="13" width="40" height="9" rx="4.5" fill={NAVY} />
      {children}
    </g>
  )
}

function Cursor({ x, y }: { x: number; y: number }) {
  return <path transform={`translate(${x} ${y})`} d="M0 0v22l6-5 4 9 4-2-4-8h8z" fill={NAVY} stroke="#fff" strokeWidth="1.8" strokeLinejoin="round" />
}

function CopyScene() {
  return (
    <Scene label="הדמיה: כרטיס בניין עם כפתור העתקת קישור" tint="#DBEAFE">
      <rect x="80" y="44" width="280" height="160" rx="16" fill="#fff" stroke={LINE} />
      <rect x="296" y="64" width="44" height="44" rx="10" fill="#EFF6FF" />
      <path d="M308 100V74h14v26m0-18h8v18m-24 0h28" fill="none" stroke={BLUE} strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M313 80h4m-4 6h4m-4 6h4" stroke={BLUE} strokeWidth="2" />
      <T x={284} y={82} size={15} weight={700}>הבניין שלכם</T>
      <T x={284} y={101} fill={MUTED}>קישור דיווח לדיירים</T>
      <rect x="100" y="126" width="240" height="44" rx="10" fill="#F1F5F9" />
      <text x="232" y="152" fontSize="11" fill={MUTED} textAnchor="middle" direction="ltr">bino.casa/report</text>
      <rect x="106" y="132" width="70" height="32" rx="8" fill={BLUE} />
      <T x={141} y={152} weight={700} fill="#fff" center>העתקה</T>
      <Cursor x={150} y={156} />
      <rect x="160" y="18" width="120" height="32" rx="16" fill="#047857" />
      <T x={220} y={39} weight={700} fill="#fff" center>✓ הקישור הועתק</T>
    </Scene>
  )
}

function GroupScene() {
  return (
    <Scene label="הדמיה: הודעה מוצמדת עם קישור בקבוצת הוואטסאפ של הדיירים" tint="#CCFBF1">
      <Phone bg="#EFE7DD">
        <path d="M7 23a16 16 0 0 1 16-16h114a16 16 0 0 1 16 16v43H7z" fill={GREEN} />
        <rect x="60" y="13" width="40" height="9" rx="4.5" fill={NAVY} />
        <circle cx="134" cy="45" r="11" fill="#A7F3D0" />
        <T x={117} y={43} size={11} weight={700} fill="#fff">דיירי הבניין</T>
        <T x={117} y={57} size={9} fill="#D1FAE5">24 משתתפים</T>
        <rect x="7" y="66" width="146" height="24" fill="#fff" />
        <path d="M140 72v10m-4-10h8l-1 6h-6z" stroke={GREEN} strokeWidth="1.6" fill="none" />
        <T x={130} y={82} size={10} fill={MUTED}>הודעה מוצמדת</T>
        <rect x="22" y="102" width="122" height="70" rx="9" fill="#D9FDD3" />
        <T x={136} y={121} size={11} weight={600}>לדיווח על תקלה:</T>
        <text x="136" y="140" fontSize="10" fill="#0369A1" textAnchor="end" direction="ltr" textDecoration="underline">bino.casa/report</text>
        <T x={136} y={160} size={10} fill={MUTED}>נשמח לטפל בהקדם</T>
        <rect x="16" y="182" width="96" height="26" rx="9" fill="#fff" />
        <T x={104} y={199} size={11}>תודה, מעולה!</T>
      </Phone>
      <circle cx="312" cy="92" r="24" fill="#fff" stroke={LINE} />
      <path d="M312 104v-8m-7 0h14l-3-5v-8h-8v8z" fill={GREEN} stroke={GREEN} strokeWidth="2.5" strokeLinejoin="round" />
    </Scene>
  )
}

const QR_BITS = '1011010110110100101110110100101101011101001011010110101100110101'

function Qr({ x, y, size }: { x: number; y: number; size: number }) {
  const u = size / 15
  const finder = (fx: number, fy: number) => (
    <g key={`${fx}-${fy}`} transform={`translate(${fx * u} ${fy * u})`}>
      <rect x={u / 2} y={u / 2} width={u * 4} height={u * 4} fill="none" stroke={NAVY} strokeWidth={u} />
      <rect x={u * 1.75} y={u * 1.75} width={u * 1.5} height={u * 1.5} fill={NAVY} />
    </g>
  )
  const cells: ReactNode[] = []
  let i = 0
  for (let r = 0; r < 15; r++) for (let c = 0; c < 15; c++) {
    if ((r < 6 && c < 6) || (r < 6 && c > 8) || (r > 8 && c < 6)) continue
    if (QR_BITS[i++ % QR_BITS.length] === '1') cells.push(<rect key={`${r}.${c}`} x={c * u} y={r * u} width={u + 0.2} height={u + 0.2} fill={NAVY} />)
  }
  return <g transform={`translate(${x} ${y})`}>{finder(0, 0)}{finder(10, 0)}{finder(0, 10)}{cells}</g>
}

function QrScene() {
  return (
    <Scene label="הדמיה: שלט QR בלובי וטלפון עם טופס דיווח" tint="#E0E7FF">
      <rect x="236" y="36" width="140" height="180" rx="12" fill="#fff" stroke={LINE} />
      <path d="M236 48a12 12 0 0 1 12-12h116a12 12 0 0 1 12 12v26H236z" fill={BLUE} />
      <T x={306} y={60} size={13} weight={700} fill="#fff" center>יש תקלה בבניין?</T>
      <Qr x={262} y={88} size={88} />
      <T x={306} y={200} weight={600} fill={MUTED} center>סרקו ודווחו</T>
      <path d="M228 128h-22m8-8-8 8 8 8" fill="none" stroke={BLUE} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <g transform="translate(58 22) scale(0.86)">
        <Phone x={0}>
          <T x={140} y={52} size={14} weight={700}>דיווח על תקלה</T>
          <T x={140} y={76} size={11} fill={MUTED}>מה קרה?</T>
          <rect x="20" y="84" width="120" height="66" rx="8" fill="#F8FAFC" stroke="#CBD5E1" />
          <T x={130} y={106} size={12}>התאורה בלובי</T>
          <T x={130} y={124} size={12}>לא עובדת</T>
          <rect x="20" y="164" width="120" height="34" rx="9" fill={BLUE} />
          <T x={80} y={186} size={13} weight={700} fill="#fff" center>שליחה</T>
        </Phone>
      </g>
    </Scene>
  )
}

function ChatScene() {
  return (
    <Scene label="הדמיה: דייר מדווח על תקלה בצ'אט וואטסאפ ומקבל אישור" tint="#CCFBF1">
      <Phone bg="#EFE7DD">
        <path d="M7 23a16 16 0 0 1 16-16h114a16 16 0 0 1 16 16v43H7z" fill={GREEN} />
        <rect x="60" y="13" width="40" height="9" rx="4.5" fill={NAVY} />
        <circle cx="134" cy="45" r="11" fill="#A7F3D0" />
        <T x={117} y={49} size={11} weight={700} fill="#fff">אחזקת הבניין</T>
        <rect x="30" y="80" width="114" height="44" rx="9" fill="#D9FDD3" />
        <T x={136} y={98} size={11}>יש נזילה בחניון</T>
        <T x={136} y={114} size={11}>ליד הכניסה</T>
        <rect x="16" y="136" width="118" height="48" rx="9" fill="#fff" />
        <T x={126} y={156} size={11} weight={700} fill="#047857">✓ התקלה נפתחה</T>
        <T x={126} y={173} size={10} fill={MUTED}>נעדכן כשתטופל</T>
      </Phone>
      <g transform="translate(78 120)">
        <rect width="84" height="40" rx="14" fill="#fff" stroke={LINE} />
        <circle cx="24" cy="20" r="5" fill={GREEN} />
        <circle cx="42" cy="20" r="5" fill={GREEN} opacity=".65" />
        <circle cx="60" cy="20" r="5" fill={GREEN} opacity=".35" />
      </g>
    </Scene>
  )
}

export const GUIDE_SCENES = [CopyScene, GroupScene, QrScene, ChatScene]
