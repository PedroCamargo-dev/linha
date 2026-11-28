type Props = {
  hex: string
  armed: boolean
  live: boolean
}

/**
 * The cable is the signature: a signal path chalked jack to jack. It sags a
 * little so it reads as a wire lying on the board, never as a second fader.
 */
export function Cable({ hex, armed, live }: Props) {
  return (
    <div className={`cable${armed ? ' armed' : ''}${live ? ' live' : ''}`} aria-hidden="true">
      <i style={{ borderColor: hex, background: armed ? hex : 'transparent' }} />
      <svg className="wire" viewBox="0 0 100 9" preserveAspectRatio="none" aria-hidden="true">
        <path
          d="M0 4.5 C 26 8.2, 74 8.2, 100 4.5"
          pathLength={102}
          style={{ stroke: hex }}
        />
      </svg>
      <i style={{ borderColor: hex, background: armed ? hex : 'transparent' }} />
    </div>
  )
}
