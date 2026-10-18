/** Lightweight CSS ambience. No WebGL context and no pointer-intercepting canvas. */
export function Aurora() {
  return (
    <div className="aurora" aria-hidden="true">
      <span className="aurora-blob aurora-blob-a" />
      <span className="aurora-blob aurora-blob-b" />
      <span className="aurora-grain" />
    </div>
  )
}
