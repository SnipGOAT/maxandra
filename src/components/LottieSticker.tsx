import { useEffect, useRef, useState } from "react";
import type { EnergySavingKey } from "../lib/energySaving";
import { useEnergyEnabled } from "../lib/energySaving";

import { translate as __t } from "../lib/i18n";

/* Lottie-стикер: грузится и инициализируется только при попадании в зону видимости,
   чтобы панель с десятками анимаций не тормозила; энергосбережение ставит на паузу. */
export function LottieSticker({ src, size, className = "", energyKey = "stickersChat", label = __t("Стикер") }: {
  src: string;
  size: number;
  className?: string;
  energyKey?: EnergySavingKey;
  label?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const animRef = useRef<{ play: () => void; pause: () => void; goToAndStop: (v: number, isFrame?: boolean) => void; destroy: () => void } | null>(null);
  const [visible, setVisible] = useState(false);
  const [inView, setInView] = useState(true);
  const animate = useEnergyEnabled(energyKey);
  const animateRef = useRef(animate);
  animateRef.current = animate;
  const inViewRef = useRef(true);
  inViewRef.current = inView;

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    /* Первый показ — грузим Lottie; дальше следим за видимостью, чтобы анимации
       за пределами экрана (длинный чат/пикер) не жгли CPU и не тормозили свайпы. */
    const io = new IntersectionObserver((entries) => {
      const hit = entries.some((entry) => entry.isIntersecting);
      if (hit) setVisible(true);
      setInView(hit);
    }, { rootMargin: "120px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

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
        if (animateRef.current && inViewRef.current) anim.play();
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
    if (animate && inView) anim.play();
    else { anim.pause(); if (!animate) anim.goToAndStop(0, true); }
  }, [animate, inView, visible]);

  return <div ref={hostRef} role="img" aria-label={label} data-lottie={src} className={`shrink-0 ${className}`} style={{ width: size, height: size }} />;
}
