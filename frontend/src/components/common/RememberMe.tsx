interface RememberMeProps {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  hint?: string
  id?: string
}

/** Галочка «Запомнить меня» — вход останется на устройстве между перезапусками */
export function RememberMe({ checked, onChange, label, hint, id = 'remember-me' }: RememberMeProps) {
  return (
    <label className="remember-row" htmlFor={id}>
      <input
        id={id}
        className="remember-box"
        type="checkbox"
        checked={checked}
        onChange={e => onChange(e.target.checked)}
      />
      <span className="remember-info">
        <span className="remember-label">{label}</span>
        {hint && <span className="remember-hint">{hint}</span>}
      </span>
    </label>
  )
}
