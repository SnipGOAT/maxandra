import { useEffect, useRef, useState } from "react";
import type { EnergySavingKey } from "../lib/energySaving";
import { useEnergyEnabled } from "../lib/energySaving";

/* Lottie-стикер: грузится и инициализируется только при попадании в зону видимости,
   чтобы панель с десятками анимаций не тормозила; энергосбережение ставит на паузу. */
export function LottieSticker({ src, size, className = "", energyKey = "stickersChat", label = "Стикер" }: {
  src: string;
  size: number;
  className?: string;
  energyKey?: EnergySavingKey;
  label?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const animRef = useRef<{ play: () => void; pause: () => void; goToAndStop: (v: number, isFrame?: boolean) => void; destroy: () => void } | null>(null);
  const [visible, setVisible] = useState(false);
  const animate = useEnergyEnabled(energyKey);
  const animateRef = useRef(animate);
  animateRef.current = animate;

  useEffect(() => {
    if (visible) return;
    const el = hostRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) { setVisible(true); io.disconnect(); }
    }, { rootMargin: "180px" });
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    void (async () => {
      try {
        const [lottieModule, response] = await Promise.all([import("lottie-web"), fetch(src)]);
        if (!response.ok) return;
        const animationData = await response.json();
        if (cancelled) return;
        type Anim = { play: () => void; pause: () => void; goToAndStop: (v: number, isFrame?: boolean) => void; destroy: () => void };
        type Player = { loadAnimation: (cfg: Record<string, unknown>) => Anim };
        const mod = lottieModule as unknown as Player & { default?: Player };
        const lottie = mod.default ?? mod;
        const anim = lottie.loadAnimation({
          container: host,
          renderer: "svg",
          loop: true,
          autoplay: false,
          animationData,
          rendererSettings: { preserveAspectRatio: "xMidYMid meet", progressiveLoad: true, hideOnTransparent: true },
        });
        animRef.current = anim;
        if (animateRef.current) anim.play();
        else anim.goToAndStop(0, true);
      } catch {
        /* повреждённый/недоступный Lottie не должен ронять чат — остаётся пустой контейнер */
      }
    })();
    return () => {
      cancelled = true;
      try { animRef.current?.destroy(); } catch { /* noop */ }
      animRef.current = null;
      host.replaceChildren();
    };
  }, [visible, src]);

  useEffect(() => {
    const anim = animRef.current;
    if (!anim) return;
    if (animate) anim.play();
    else { anim.pause(); anim.goToAndStop(0, true); }
  }, [animate]);

  return <div ref={hostRef} role="img" aria-label={label} data-lottie={src} className={`shrink-0 ${className}`} style={{ width: size, height: size }} />;
}
