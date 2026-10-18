import { useState } from 'react'
import { useI18n } from '../../i18n'
import { useAuthStore } from '../../store/useAuthStore'
import { GlassButton } from '../common/Glass'
import { Icon } from '../common/Icon'

export function RememberMe({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  hint?: string
}) {
  return (
    <label className="row gap-6" style={{ cursor: 'pointer', alignItems: 'flex-start' }}>
      <input
        type="checkbox"
        checked={checked}
        onChange={e => onChange(e.target.checked)}
        style={{ width: 16, height: 16, marginTop: 2, cursor: 'pointer' }}
      />
      <div className="col" style={{ flex: 1 }}>
        <span className="text-sm" style={{ fontWeight: 500 }}>{label}</span>
        {hint && <span className="text-faint" style={{ fontSize: '0.7rem' }}>{hint}</span>}
      </div>
    </label>
  )
}
