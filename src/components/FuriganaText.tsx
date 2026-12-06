import type { FuriganaMode, RubySegment } from '../types/curriculum';

export interface FuriganaTextProps {
  segments: RubySegment[];
  mode: FuriganaMode;
  isError?: boolean;
  className?: string;
}

export function FuriganaText({
  segments,
  mode,
  isError = false,
  className = '',
}: FuriganaTextProps) {
  const showReading = mode === 'always' || (mode === 'on-error' && isError);

  return (
    <span className={className}>
      {segments.map((segment, index) => {
        if (showReading && segment.reading) {
          return (
            <ruby key={`${segment.text}-${index}`}>
              {segment.text}
              <rp>(</rp>
              <rt>{segment.reading}</rt>
              <rp>)</rp>
            </ruby>
          );
        }
        return <span key={`${segment.text}-${index}`}>{segment.text}</span>;
      })}
    </span>
  );
}
