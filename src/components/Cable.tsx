type Props = {
  hex: string
  armed: boolean
  live: boolean
}

/** The cable is the signature: a signal path chalked jack to jack. */
export function Cable({ hex, armed, live }: Props) {
  return (
    <div className={`cable${armed ? ' armed' : ''}${live ? ' live' : ''}`} aria-hidden="true">
      <i style={{ borderColor: hex, background: armed ? hex : 'transparent' }} />
      <span style={{ background: hex }} />
      <i style={{ borderColor: hex, background: armed ? hex : 'transparent' }} />
    </div>
  )
}
