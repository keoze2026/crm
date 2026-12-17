// The Keozx brand marks shared by the navbar and the sign-in pages: the tile mark (a
// four-point star with a K cut into it), its KEOZX wordmark, and the glowing blue orb with the
// AI sparkle. public/favicon.svg is the same artwork as KeozeMark: change both together.
import { useId } from 'react'
import { cx } from './ui'

/** The star: four circular arcs meeting in needle points, on a 64-unit box. */
const STAR = 'M32 6A28 28 0 0 0 58 32 28 28 0 0 0 32 58 28 28 0 0 0 6 32 28 28 0 0 0 32 6Z'

/**
 * The tile mark on its own: a navy tile with a soft light at its top right, the pale-blue star
 * and the K grooved into it. It is the same tile in both themes; `.brand-mark` in index.css
 * gives it a blue glow on dark and a soft shadow on light.
 */
export function KeozeMark({ size = 28, className }: { size?: number; className?: string }) {
  // Several marks can share a page: every gradient, filter and clip needs its own id.
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const id = (name: string) => `km${uid}-${name}`
  const url = (name: string) => `url(#${id(name)})`
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={cx('brand-mark shrink-0', className)} aria-hidden focusable="false">
      <defs>
        <linearGradient id={id('tile')} x1="10" y1="2" x2="44" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#2a3d80" />
          <stop offset=".5" stopColor="#121c4a" />
          <stop offset="1" stopColor="#070b1d" />
        </linearGradient>
        <radialGradient id={id('glow')} cx="48" cy="15" r="26" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#3f78d8" stopOpacity=".55" />
          <stop offset="1" stopColor="#3f78d8" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={id('rim')} x1="32" y1="2" x2="32" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#b9ccff" stopOpacity=".55" />
          <stop offset=".5" stopColor="#b9ccff" stopOpacity=".1" />
          <stop offset="1" stopColor="#b9ccff" stopOpacity=".22" />
        </linearGradient>
        <linearGradient id={id('star')} x1="16" y1="14" x2="44" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#f3f7ff" />
          <stop offset=".42" stopColor="#cfdeff" />
          <stop offset="1" stopColor="#7ea3f3" />
        </linearGradient>
        <filter id={id('shade')} x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.6" /></filter>
        <filter id={id('halo')} x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.1" /></filter>
        <clipPath id={id('clip')}><path d={STAR} /></clipPath>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="16" fill={url('tile')} />
      <rect x="2" y="2" width="60" height="60" rx="16" fill={url('glow')} />
      {/* A dark falloff round the star, then its light halo, then the star itself. */}
      <path d={STAR} fill="#03061a" opacity=".55" filter={url('shade')} />
      <path d={STAR} fill="#a9c6ff" opacity=".7" filter={url('halo')} />
      <path d={STAR} fill={url('star')} />
      {/* The K: a stem and a chevron, cut off wherever the star ends. */}
      <g clipPath={url('clip')} stroke="#6a82bd" strokeWidth="2.5">
        <path d="M27.3 14v36" />
        <path d="m43 18.4-14.6 14 14.6 14" />
      </g>
      <rect className="brand-rim" x="2.5" y="2.5" width="59" height="59" rx="15.5" stroke={url('rim')} />
    </svg>
  )
}

/**
 * Mark + KEOZX wordmark. `inline` (the navbar) sets them side by side; `stacked` (the sign-in
 * pages) puts the word under a larger mark with a hairline of light beneath it. The word's
 * colours come from `.brand-word` in index.css: white to pale blue with a glow on dark, navy
 * running to blue on light.
 */
export function KeozeLogo({ variant = 'inline', className }: { variant?: 'inline' | 'stacked'; className?: string }) {
  if (variant === 'stacked') {
    return (
      <span className={cx('inline-flex flex-col items-center', className)}>
        <KeozeMark size={52} />
        <span className="brand-word mt-3.5 text-[22px] font-bold leading-none tracking-[0.24em] [margin-right:-0.24em]">KEOZX</span>
        <span className="brand-underline mt-3 h-px w-36" aria-hidden />
      </span>
    )
  }
  return (
    <span className={cx('inline-flex items-center gap-2.5', className)}>
      <KeozeMark size={28} />
      <span className="brand-word text-[15px] font-bold leading-none tracking-[0.24em]">KEOZX</span>
    </span>
  )
}

/** The four-point AI sparkle with its small companion star. */
export function Sparkle({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden focusable="false">
      <path d="M11 3c.45 4.3 2.3 6.15 6.6 6.6-4.3.45-6.15 2.3-6.6 6.6-.45-4.3-2.3-6.15-6.6-6.6C8.7 9.15 10.55 7.3 11 3z" />
      <path d="M17.6 14.6c.2 1.75.95 2.5 2.7 2.7-1.75.2-2.5.95-2.7 2.7-.2-1.75-.95-2.5-2.7-2.7 1.75-.2 2.5-.95 2.7-2.7z" />
    </svg>
  )
}

/** The glowing blue orb at the top of the sign-in card. */
export function SparkleOrb({ size = 52 }: { size?: number }) {
  return (
    <span
      className="relative inline-flex items-center justify-center rounded-full text-white"
      style={{
        width: size,
        height: size,
        background: 'radial-gradient(circle at 34% 28%, #8db4ff 0%, #4a80f5 42%, #2a5bd6 78%, #2149b8 100%)',
        boxShadow: '0 0 0 1px rgba(147,187,255,0.35), 0 0 28px 4px rgba(59,130,246,0.45), 0 0 70px 10px rgba(37,99,235,0.22), inset 0 1px 2px rgba(255,255,255,0.45)',
      }}
      aria-hidden
    >
      <Sparkle size={Math.round(size * 0.42)} />
    </span>
  )
}
