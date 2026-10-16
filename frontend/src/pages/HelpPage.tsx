import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useI18n } from '../i18n'
import { GlassButton, Modal } from '../components/common/Glass'
import { Icon } from '../components/common/Icon'

export default function HelpPage() {
  const { t } = useI18n()
  const nav = useNavigate()
  const [mailtoOpen, setMailtoOpen] = useState(false)

  return (
    <div className="page">
      <div className="mac-glass-panel page-head" style={{ '--glass-fluidity': 1 } as any}>
        <button className="glass-btn icon-btn" onClick={() => nav(-1)} aria-label={t('back')}><Icon name="arrowLeft" /></button>
        <h1 className="page-title">{t('helpTitle')}</h1>
        <span className="spacer" />
      </div>

      <div className="scroll" style={{ padding: 14 }}>
        <GlassButton variant="primary" style={{ width: '100%', marginBottom: 12 }} onClick={() => setMailtoOpen(true)}>
          <Icon name="mail" size={16} /> {t('helpWriteUs')}
        </GlassButton>

        <div style={{ marginTop: 10 }}>
          <span className="text-faint text-sm" style={{ display: 'block', marginBottom: 8 }}>{t('helpFaqTitle')}</span>
          {[
            { q: t('faqHowDeleteAccount'), a: t('faqHowDeleteAccountA') },
            { q: t('faqHowExport'), a: t('faqHowExportA') },
            { q: t('faqCalls'), a: t('faqCallsA') },
          ].map((item, i) => (
            <div key={i} className="faq-item" style={{ marginBottom: 10 }}>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>{item.q}</div>
              <div className="text-faint" style={{ fontSize: 14 }}>{item.a}</div>
            </div>
          ))}
        </div>

        <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
          <span className="text-faint text-sm">{t('helpApp')} MAXandra</span>
        </div>
      </div>

      {mailtoOpen && (
        <Modal title={t('helpWriteUs')} onClose={() => setMailtoOpen(false)}>
          <p className="text-sm">{t('helpMailIntro')}</p>
          <div className="row gap-6" style={{ marginTop: 14 }}>
            <GlassButton variant="primary" style={{ flex: 1 }} onClick={() => { window.location.href = 'mailto:support@maxandra.local'; setMailtoOpen(false) }}>
              {t('helpOpenMail')}
            </GlassButton>
            <GlassButton style={{ flex: 1 }} onClick={() => setMailtoOpen(false)}>{t('cancel')}</GlassButton>
          </div>
        </Modal>
      )}
    </div>
  )
}
