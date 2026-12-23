/* Темы обоев чата (общие для всех участников — хранятся в chats.wallpaper).
   Пресет = preset:<id> (CSS-градиент), свой фон = file_ref загруженного изображения. */
export interface WallpaperPreset {
  id: string;
  name: string;
  background: string;
}

export const WALLPAPER_PRESETS: WallpaperPreset[] = [
  { id: "aurora", name: "Аврора", background: "radial-gradient(120% 90% at 15% 0%, #1d5a63 0%, transparent 58%), radial-gradient(90% 80% at 100% 100%, #3b2a67 0%, transparent 62%), linear-gradient(155deg, #08131f, #0f2433)" },
  { id: "north", name: "Северное сияние", background: "radial-gradient(110% 80% at 80% 10%, #1f6f5c 0%, transparent 55%), radial-gradient(80% 70% at 10% 90%, #214a7a 0%, transparent 60%), linear-gradient(160deg, #07141a, #0c1d2a)" },
  { id: "sunset", name: "Закат", background: "radial-gradient(110% 90% at 90% 0%, #7a3f2c 0%, transparent 58%), radial-gradient(90% 80% at 0% 100%, #3d2a5c 0%, transparent 60%), linear-gradient(160deg, #150d0c, #251520)" },
  { id: "forest", name: "Хвойный лес", background: "radial-gradient(120% 90% at 20% 100%, #1d4a36 0%, transparent 62%), radial-gradient(80% 70% at 90% 0%, #18403c 0%, transparent 58%), linear-gradient(160deg, #08130f, #0d1f19)" },
  { id: "paper", name: "Тёмная бумага", background: "repeating-linear-gradient(45deg, rgba(255,255,255,0.025) 0 2px, transparent 2px 9px), radial-gradient(120% 100% at 30% 0%, #1b2638 0%, transparent 65%), linear-gradient(160deg, #0b111b, #121b29)" },
  { id: "light", name: "Светлый минимализм", background: "radial-gradient(110% 90% at 10% 0%, #d8ecff 0%, transparent 60%), radial-gradient(90% 80% at 100% 100%, #fff1e2 0%, transparent 62%), linear-gradient(160deg, #f7fafc, #e9eff4)" },
];

export function presetBackground(wallpaper: string | null | undefined): string | null {
  if (!wallpaper || !wallpaper.startsWith("preset:")) return null;
  const id = wallpaper.slice(7);
  return WALLPAPER_PRESETS.find((p) => p.id === id)?.background ?? null;
}

export function isCustomWallpaperRef(wallpaper: string | null | undefined): wallpaper is string {
  return !!wallpaper && !wallpaper.startsWith("preset:");
}
