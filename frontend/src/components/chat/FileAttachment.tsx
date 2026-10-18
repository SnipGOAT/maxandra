import { Icon } from '../common/Icon'
import { useI18n } from '../../i18n'
import { fileExt, formatFileSize } from '../../lib/media'
import type { FileMedia } from '../../lib/types'

interface Props {
  files: FileMedia[]
}

/** Документы и прочие файлы: карточка с именем, размером и кнопкой скачивания. */
export function FileAttachment({ files }: Props) {
  const { t } = useI18n()
  if (!files.length) return null
  return (
    <div className="files">
      {files.map(f => (
        <a key={f.url} className="file-card" href={f.url} download={f.name} target="_blank" rel="noreferrer" title={t('download')}>
          <span className="file-icon"><Icon name="file" size={20} /></span>
          <span className="file-info">
            <span className="file-name">{f.name}</span>
            <span className="file-size">{f.mime?.split('/')[1]?.toUpperCase() || fileExt(f.name).toUpperCase() || t('file')} · {formatFileSize(f.size)}</span>
          </span>
          <span className="file-download"><Icon name="download" size={17} /></span>
        </a>
      ))}
    </div>
  )
}
