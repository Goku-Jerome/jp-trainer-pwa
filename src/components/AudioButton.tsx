import { Square, Turtle, Volume2 } from 'lucide-react';

export interface AudioButtonProps {
  label?: string;
  isPlaying: boolean;
  disabled?: boolean;
  variant?: 'normal' | 'slow' | 'icon';
  size?: 'sm' | 'md';
  onClick: () => void;
  ariaLabel: string;
  className?: string;
}

export function AudioButton({
  label,
  isPlaying,
  disabled = false,
  variant = 'normal',
  size = 'md',
  onClick,
  ariaLabel,
  className = '',
}: AudioButtonProps) {
  const isIconOnly = variant === 'icon';
  const sizeClasses = isIconOnly
    ? size === 'sm'
      ? 'h-8 w-8 justify-center rounded-lg'
      : 'h-9 w-9 justify-center rounded-lg'
    : size === 'sm'
      ? 'h-7 gap-1 rounded-full px-2.5 text-xs'
      : 'h-8 gap-1.5 rounded-full px-3 text-xs';

  const iconSize = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4';

  const stateClasses = isPlaying
    ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
    : 'border-slate-200 bg-white text-slate-600 hover:border-indigo-300 hover:bg-indigo-50/60 hover:text-indigo-700';

  const text =
    variant === 'slow' ? (label ?? 'Slow') : (label ?? 'Listen');

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-pressed={isPlaying}
      className={`inline-flex items-center border font-medium transition active:scale-[0.98] disabled:opacity-40 ${sizeClasses} ${stateClasses} ${className}`.trim()}
    >
      {isPlaying ? (
        <>
          <Square className="h-3 w-3 fill-current" />
          {!isIconOnly && <span>Stop</span>}
        </>
      ) : variant === 'slow' ? (
        <>
          <Turtle className={iconSize} />
          <span>{text}</span>
        </>
      ) : (
        <>
          <Volume2 className={iconSize} />
          {!isIconOnly && <span>{text}</span>}
        </>
      )}
    </button>
  );
}
