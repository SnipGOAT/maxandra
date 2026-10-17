/**
 * Живой фон «aurora» — медленно дышащие цветные пятна в стиле macOS.
 * Ставится первым ребёнком внутрь `.app-shell`: стеклянные панели
 * (backdrop-filter blur+saturate) преломляют эти пятна, давая эффект
 * настоящего Liquid Glass. Позиционируется абсолютно, поэтому не
 * влияет на flex-раскладку экрана.
 */
export function Aurora() {
  return (
    <div className="aurora" aria-hidden="true">
      <i className="a1" />
      <i className="a2" />
      <i className="a3" />
    </div>
  )
}
