import React, { useEffect, useRef, useState } from 'react';
import { animate, motion, useInView, useReducedMotion } from 'motion/react';

export const EASE_OUT = [0.23, 1, 0.32, 1] as const;

/** Blendet Inhalte beim Scrollen ein (CSS-Scroll-Timeline, siehe .reveal in index.css). delay staffelt in 50-ms-Schritten. */
export const Reveal: React.FC<{
  children: React.ReactNode;
  delay?: number;
  className?: string;
  y?: number;
  as?: 'div' | 'li' | 'article';
}> = ({ children, delay = 0, className, as = 'div' }) => {
  const Tag = as;
  return (
    <Tag className={`reveal ${className ?? ''}`} style={{ ['--stagger' as string]: String(Math.round(delay * 20)) } as React.CSSProperties}>
      {children}
    </Tag>
  );
};

/** Zählt eine Zahl hoch, sobald sie sichtbar wird. */
export const CountUp: React.FC<{ to: number; decimals?: number; className?: string }> = ({
  to,
  decimals = 1,
  className,
}) => {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true });
  const reduce = useReducedMotion();
  const [value, setValue] = useState(to);

  useEffect(() => {
    if (!inView || reduce) return;
    const controls = animate(0, to, { duration: 1.2, ease: EASE_OUT, onUpdate: setValue });
    return () => controls.stop();
  }, [inView, reduce, to]);

  return (
    <span ref={ref} className={className}>
      {value.toFixed(decimals).replace('.', ',')}
    </span>
  );
};
