import { useApp } from "../state/store";

/** Живой переливающийся фон Liquid Glass: дрейфующие цветовые волны, вращающийся блик и шум. */
export default function LiquidBackground() {
  const { settings, booted } = useApp();
  const reduced = booted && !settings.glass;
  return (
    <div className="liquid-bg" aria-hidden>
      <div className="wave wave-a" style={reduced ? { animationPlayState: "paused" } : undefined} />
      <div className="wave wave-b" style={reduced ? { animationPlayState: "paused" } : undefined} />
      <div className="wave wave-c" style={reduced ? { animationPlayState: "paused" } : undefined} />
      {!reduced && <div className="sheen" />}
      <div className="noise" />
    </div>
  );
}
