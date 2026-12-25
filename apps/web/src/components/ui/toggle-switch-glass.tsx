import { useEffect, useRef, useState } from 'react';
import { motion, useMotionValue, useReducedMotion, useSpring } from 'framer-motion';
import { cn } from '../../lib/cn';
import { useCorbelPalette } from '../../styles/corbel-shell-theme';

export type ToggleSize = 'xs' | 'sm' | 'md' | 'lg';
export type ToggleColorTheme = 'default' | 'success' | 'warning' | 'danger' | 'purple' | 'cyan';

const sizeConfig: Record<
  ToggleSize,
  {
    trackWidth: number;
    trackHeight: number;
    knobWidth: number;
    knobHeight: number;
    knobMargin: number;
    indicatorWidth: number;
    indicatorHeight: number;
    indicatorOffset: number;
    circleSize: number;
  }
> = {
  xs: {
    trackWidth: 38,
    trackHeight: 22,
    knobWidth: 20,
    knobHeight: 18,
    knobMargin: 2,
    indicatorWidth: 1.5,
    indicatorHeight: 7,
    indicatorOffset: 7.5,
    circleSize: 5.5,
  },
  sm: {
    trackWidth: 48,
    trackHeight: 28,
    knobWidth: 26,
    knobHeight: 24,
    knobMargin: 2,
    indicatorWidth: 2,
    indicatorHeight: 8.5,
    indicatorOffset: 10,
    circleSize: 6.5,
  },
  md: {
    trackWidth: 60,
    trackHeight: 33,
    knobWidth: 35,
    knobHeight: 24,
    knobMargin: 2.5,
    indicatorWidth: 2,
    indicatorHeight: 10,
    indicatorOffset: 12,
    circleSize: 8,
  },
  lg: {
    trackWidth: 80,
    trackHeight: 36,
    knobWidth: 47,
    knobHeight: 30,
    knobMargin: 3,
    indicatorWidth: 2,
    indicatorHeight: 13,
    indicatorOffset: 15.5,
    circleSize: 10.5,
  },
};

const colorThemes: Record<
  ToggleColorTheme,
  {
    light: { active: string; inactive: string };
    dark: { active: string; inactive: string };
  }
> = {
  default: {
    light: { active: '#26BF4D', inactive: 'hsl(0, 0%, 88%)' },
    dark: { active: '#26BF4D', inactive: 'hsl(0, 0%, 25%)' },
  },
  success: {
    light: { active: 'hsl(142, 76%, 36%)', inactive: 'hsl(0, 0%, 88%)' },
    dark: { active: 'hsl(142, 76%, 30%)', inactive: 'hsl(0, 0%, 25%)' },
  },
  warning: {
    light: { active: 'hsl(38, 92%, 50%)', inactive: 'hsl(0, 0%, 88%)' },
    dark: { active: 'hsl(38, 92%, 45%)', inactive: 'hsl(0, 0%, 25%)' },
  },
  danger: {
    light: { active: 'hsl(0, 84%, 60%)', inactive: 'hsl(0, 0%, 88%)' },
    dark: { active: 'hsl(0, 84%, 50%)', inactive: 'hsl(0, 0%, 25%)' },
  },
  purple: {
    light: { active: 'hsl(271, 91%, 65%)', inactive: 'hsl(0, 0%, 88%)' },
    dark: { active: 'hsl(271, 91%, 55%)', inactive: 'hsl(0, 0%, 25%)' },
  },
  cyan: {
    light: { active: 'hsl(187, 85%, 53%)', inactive: 'hsl(0, 0%, 88%)' },
    dark: { active: 'hsl(187, 85%, 43%)', inactive: 'hsl(0, 0%, 25%)' },
  },
};

const VELOCITY_THRESHOLD = 200;

export interface ToggleSwitchProps {
  className?: string;
  isActive?: boolean;
  onChange?: (isActive: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
  /** When embedded inside an outer button, render as non-interactive visual track/knob. */
  decorative?: boolean;
  glassEffect?: boolean;
  size?: ToggleSize;
  colorTheme?: ToggleColorTheme;
}

export function ToggleSwitchGlass({
  className = '',
  isActive: controlledActive = false,
  onChange = () => {},
  disabled = false,
  ariaLabel,
  decorative = false,
  glassEffect = true,
  size = 'sm',
  colorTheme = 'default',
}: ToggleSwitchProps) {
  const darkMode = useCorbelPalette()[0] === 'night';
  const [isActive, setIsActive] = useState(controlledActive);
  const [isDragging, setIsDragging] = useState(false);
  const [isPressed, setIsPressed] = useState(false);
  const [showSweep, setShowSweep] = useState(false);
  const [sweepDirection, setSweepDirection] = useState<'left' | 'right'>('right');
  const trackRef = useRef<HTMLDivElement | null>(null);
  const velocityRef = useRef(0);

  const shouldReduceMotion = useReducedMotion();

  const {
    trackWidth,
    trackHeight,
    knobWidth,
    knobMargin,
    indicatorWidth,
    indicatorHeight,
    indicatorOffset,
    circleSize,
  } = sizeConfig[size];

  const maxTravel = trackWidth - knobWidth - knobMargin * 2;
  const motionX = useMotionValue(controlledActive ? maxTravel : 0);

  const springConfig = shouldReduceMotion
    ? { duration: 0 }
    : { type: 'spring' as const, stiffness: 750, damping: 38, mass: 0.6 };

  const springX = useSpring(motionX, springConfig);

  useEffect(() => {
    setIsActive(controlledActive);
    motionX.set(controlledActive ? maxTravel : 0);
  }, [controlledActive, maxTravel, motionX]);

  const theme = colorThemes[colorTheme];
  const mode = darkMode ? theme.dark : theme.light;
  const backgroundColor = isActive ? mode.active : mode.inactive;

  function triggerSweep(direction: 'left' | 'right') {
    if (shouldReduceMotion) return;
    setSweepDirection(direction);
    setShowSweep(true);
    window.setTimeout(() => setShowSweep(false), 150);
  }

  function toggleNext(nextState: boolean) {
    if (disabled || decorative) return;
    setIsActive(nextState);
    motionX.set(nextState ? maxTravel : 0);
    triggerSweep(nextState ? 'right' : 'left');
    onChange(nextState);
  }

  function handlePointerDown(e: React.PointerEvent) {
    if (disabled || decorative) return;
    setIsPressed(true);
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // ignore pointer capture failures in synthetic test environments
    }
  }

  function handlePointerUp() {
    setIsPressed(false);
  }

  function handleComponentClick() {
    if (disabled || decorative || isDragging) return;
    toggleNext(!isActive);
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (disabled || decorative) return;
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      toggleNext(!isActive);
    }
  }

  function handleDragStart() {
    if (disabled || decorative) return;
    setIsDragging(true);
    velocityRef.current = 0;
  }

  function handleDrag(_event: MouseEvent | TouchEvent | PointerEvent, info: { delta: { x: number }; velocity: { x: number } }) {
    if (disabled || decorative) return;
    const currentX = motionX.get() + info.delta.x;
    const clampedX = Math.max(0, Math.min(currentX, maxTravel));
    motionX.set(clampedX);
    velocityRef.current = info.velocity.x;
  }

  function handleDragEnd() {
    if (disabled || decorative) return;
    const currentX = motionX.get();
    const velocity = velocityRef.current;

    const newState =
      Math.abs(velocity) > VELOCITY_THRESHOLD ? velocity > 0 : currentX > maxTravel / 2;

    if (newState !== isActive) {
      triggerSweep(newState ? 'right' : 'left');
    }

    setIsActive(newState);
    motionX.set(newState ? maxTravel : 0);
    onChange(newState);

    window.setTimeout(() => setIsDragging(false), 10);
  }

  const pressTransition = shouldReduceMotion
    ? { duration: 0 }
    : { duration: 0.1, ease: [0.25, 0.1, 0.25, 1] as const };

  return (
    <div
      role={decorative ? undefined : 'switch'}
      aria-checked={decorative ? undefined : isActive}
      aria-label={decorative ? undefined : ariaLabel}
      aria-disabled={decorative ? undefined : disabled || undefined}
      tabIndex={decorative || disabled ? -1 : 0}
      onClick={handleComponentClick}
      onKeyDown={handleKeyDown}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={handlePointerUp}
      data-name={isActive ? 'Toggle-On' : 'Toggle-Off'}
      className={cn(
        'relative inline-block shrink-0 select-none touch-none overflow-visible rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[#26BF4D]/45 focus-visible:ring-offset-1',
        decorative ? 'pointer-events-none' : disabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer',
        className
      )}
      style={{ width: `${trackWidth}px`, height: `${trackHeight}px` }}
    >
      {/* Track */}
      <motion.div
        ref={trackRef}
        className="relative z-0 h-full w-full rounded-full"
        animate={{
          backgroundColor,
          boxShadow: isPressed ? '0 0 0 2px rgba(0,0,0,0.08)' : '0 0 0 0px rgba(0,0,0,0)',
        }}
        transition={shouldReduceMotion ? { duration: 0 } : { duration: 0.2, ease: 'easeOut' }}
        data-name="Track"
      >
        {/* Track inner highlight for glass effect */}
        {glassEffect && (
          <div
            className="absolute inset-0 rounded-full pointer-events-none"
            style={{
              boxShadow: 'inset 0 1px 2px rgba(255,255,255,0.2)',
            }}
          />
        )}

        {/* ON indicator: vertical line | on left */}
        <motion.div
          className="absolute pointer-events-none flex items-center justify-center"
          style={{
            left: `${indicatorOffset}px`,
            top: '50%',
            transform: 'translateY(-50%)',
            width: `${indicatorWidth}px`,
            height: `${indicatorHeight}px`,
          }}
          animate={{ opacity: isActive ? 1 : 0 }}
          transition={{ duration: 0.15 }}
        >
          <div
            className="w-full h-full"
            style={{ backgroundColor: '#FFFFFF', borderRadius: '100px' }}
          />
        </motion.div>

        {/* OFF indicator: circle ○ on right */}
        <motion.div
          className="absolute pointer-events-none flex items-center justify-center"
          style={{
            right: `${indicatorOffset}px`,
            top: '50%',
            transform: 'translateY(-50%)',
            width: `${circleSize}px`,
            height: `${circleSize}px`,
          }}
          animate={{ opacity: isActive ? 0 : 0.55 }}
          transition={{ duration: 0.15 }}
        >
          <div
            className="rounded-full"
            style={{
              width: `${circleSize}px`,
              height: `${circleSize}px`,
              border: `${Math.max(1.25, circleSize * 0.16)}px solid`,
              borderColor: darkMode ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.32)',
            }}
          />
        </motion.div>

        {/* Micro-highlight sweep */}
        {showSweep && !shouldReduceMotion && (
          <motion.div
            className="absolute rounded-full pointer-events-none"
            style={{
              height: '2px',
              top: '50%',
              marginTop: '-1px',
              background: 'rgba(255,255,255,0.55)',
            }}
            initial={{
              width: '0%',
              left: sweepDirection === 'right' ? '10%' : '90%',
              opacity: 0,
            }}
            animate={{
              width: '80%',
              left: '10%',
              opacity: [0, 0.7, 0],
            }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
          />
        )}
      </motion.div>

      {/* 3D Liquid Glass Knob */}
      <motion.div
        className={cn(
          'absolute rounded-full z-20',
          !decorative && !disabled && 'cursor-grab active:cursor-grabbing'
        )}
        drag={!decorative && !disabled ? 'x' : false}
        dragConstraints={{ left: 0, right: maxTravel }}
        dragElastic={0}
        dragMomentum={false}
        onDragStart={handleDragStart}
        onDrag={handleDrag}
        onDragEnd={handleDragEnd}
        style={{
          x: springX,
          width: `${knobWidth}px`,
          height: `${trackHeight - knobMargin * 2}px`,
          top: `${knobMargin}px`,
          left: `${knobMargin}px`,
          overflow: 'visible',
        }}
        animate={{
          scale: isDragging ? 1.2 : 1,
          boxShadow: isDragging
            ? '0 12px 40px -8px rgba(0, 0, 0, 0.35), 0 6px 16px -4px rgba(0, 0, 0, 0.2)'
            : '0 2px 8px rgba(0, 0, 0, 0.12)',
        }}
        transition={pressTransition}
        data-name="Knob"
      >
        <motion.div
          className="w-full h-full rounded-full relative overflow-hidden"
          animate={{
            backgroundColor: isDragging ? 'rgba(255, 255, 255, 0.1)' : '#FAFAFA',
          }}
          transition={{ duration: 0.15, ease: 'easeOut' }}
          style={{
            backdropFilter: isDragging ? 'blur(24px) brightness(1.1)' : 'blur(0px)',
            WebkitBackdropFilter: isDragging ? 'blur(24px) brightness(1.1)' : 'blur(0px)',
            boxShadow: isDragging
              ? '0 8px 32px rgba(0, 0, 0, 0.2), 0 0 0 0.5px rgba(255, 255, 255, 0.25), inset 0 0 20px rgba(255, 255, 255, 0.12), inset 0 -2px 8px rgba(0, 0, 0, 0.1), inset 0 2px 8px rgba(255, 255, 255, 0.3)'
              : '0 4px 12px rgba(0, 0, 0, 0.15), 0 1px 3px rgba(0, 0, 0, 0.1), inset 0 -4px 8px rgba(0, 0, 0, 0.06)',
          }}
        >
          {/* Top highlight */}
          <div
            className="absolute top-0 left-[10%] w-[80%] h-[45%] rounded-t-full pointer-events-none"
            style={{
              background: isDragging
                ? 'linear-gradient(180deg, rgba(255,255,255,0.25) 0%, transparent 100%)'
                : 'linear-gradient(180deg, rgba(255,255,255,1) 0%, rgba(255,255,255,0.6) 40%, transparent 100%)',
            }}
          />
          {/* Secondary edge glow */}
          <div
            className="absolute top-[5%] left-[15%] w-[70%] h-[25%] rounded-full pointer-events-none"
            style={{
              background: 'linear-gradient(180deg, rgba(255,255,255,0.9) 0%, transparent 100%)',
              filter: 'blur(2px)',
            }}
          />
          {/* Bottom 3D depth shadow */}
          <div
            className="absolute bottom-0 left-0 w-full h-[40%] rounded-b-full pointer-events-none"
            style={{
              background: isDragging
                ? 'linear-gradient(to top, rgba(0,0,0,0.15) 0%, transparent 100%)'
                : 'linear-gradient(to top, rgba(0,0,0,0.12) 0%, rgba(0,0,0,0.04) 50%, transparent 100%)',
            }}
          />
        </motion.div>

        {/* Outer glass rim highlight while dragging */}
        <motion.div
          className="absolute inset-0 rounded-full pointer-events-none"
          animate={{ opacity: isDragging ? 1 : 0 }}
          transition={{ duration: 0.1 }}
          style={{
            border: '1px solid rgba(255, 255, 255, 0.35)',
            boxShadow:
              'inset 0 0 12px -2px rgba(255, 255, 255, 0.5), inset 0 1px 2px rgba(255, 255, 255, 0.4)',
          }}
        />
      </motion.div>
    </div>
  );
}

export default ToggleSwitchGlass;
