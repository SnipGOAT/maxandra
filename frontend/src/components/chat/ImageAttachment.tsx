import { useEffect, useState } from 'react'
import { Icon } from '../common/Icon'
import { useI18n } from '../../i18n'
import { isImageMedia } from '../../lib/media'
import type { FileMedia } from '../../lib/types'

interface Props {
  files: FileMedia[]
  onOpen: (index: number) => void
}

/** Изображения в сообщении: одно — крупно, несколько — сеткой. */
export function ImageAttachment({ files, onOpen }: Props) {
  const { t } = useI18n()
  const images = files.filter(isImageMedia)
  if (!images.length) return null
  return (
    <div className={`images count-${Math.min(images.length, 3)}`}>
      {images.slice(0, 3).map((f, i) => (
        <button key={f.url} className="image-thumb" onClick={() => onOpen(i)} aria-label={t('openPhoto')}>
          <img src={f.url} alt={f.name} loading="lazy" />
          {i === 2 && images.length > 3 && <span className="image-more">+{images.length - 3}</span>}
        </button>
      ))}
    </div>
  )
}

interface LightboxProps {
  images: FileMedia[]
  index: number
  onClose: () => void
  onIndex: (i: number) => void
}

/** Полноэкранный просмотр фото прямо в мессенджере: стрелки, Esc, скачивание. */
export function ImageLightbox({ images, index, onClose, onIndex }: LightboxProps) {
  const { t } = useI18n()
  const [loaded, setLoaded] = useState(false)

  useEffect(() => { setLoaded(false) }, [index])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowRight') onIndex((index + 1) % images.length)
      if (e.key === 'ArrowLeft') onIndex((index - 1 + images.length) % images.length)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, images.length, onClose, onIndex])

  const current = images[index]
  if (!current) return null

  return (
    <div className="lightbox" onClick={onClose} role="dialog" aria-modal="true" aria-label={t('openPhoto')}>
      <div className="lightbox-top" onClick={e => e.stopPropagation()}>
        <span className="page-title" style={{ fontSize: 15 }}>{current.name}</span>
        <span className="spacer" />
        <a className="glass-btn" style={{ padding: 10 }} href={current.url} download={current.name} aria-label={t('download')}><Icon name="download" /></a>
        <button className="glass-btn" style={{ padding: 10 }} onClick={onClose} aria-label={t('cancel')}><Icon name="close" /></button>
      </div>
      <div className="lightbox-stage" onClick={e => e.stopPropagation()}>
        {images.length > 1 && (
          <button className="lightbox-nav prev" onClick={() => onIndex((index - 1 + images.length) % images.length)} aria-label={t('prev')}><Icon name="chevronLeft" size={26} /></button>
        )}
        <img
          key={current.url}
          src={current.url}
          alt={current.name}
          className={loaded ? 'loaded' : ''}
          onLoad={() => setLoaded(true)}
        />
        {images.length > 1 && (
          <button className="lightbox-nav next" onClick={() => onIndex((index + 1) % images.length)} aria-label={t('next')}><Icon name="chevronRight" size={26} /></button>
        )}
      </div>
      <div className="lightbox-bottom" onClick={e => e.stopPropagation()}>
        {images.length > 1 ? `${index + 1} / ${images.length}` : ''}
      </div>
    </div>
  )
}
