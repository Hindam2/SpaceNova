import { Sparkles } from 'lucide-react';
import { Badge } from '../ui/primitives.jsx';
import { Tooltip } from '../ui/overlay.jsx';

/**
 * "Chance you will see it: 72% · AI estimate". Always labelled as an estimate (the SRS rule that
 * an estimate is never shown as a measurement), with the model version and how many real logs it
 * learned from. Renders nothing when there is no estimate.
 */
export function ChanceOfSeeing({ probability, info, size = 'sm', long = false }) {
  if (probability === null || probability === undefined || !info) return null;
  const percent = Math.round(probability * 100);
  const learned =
    info.realLogCount > 0
      ? `It has learned from ${info.realLogCount} logged observations.`
      : 'It has not learned from any real observation yet.';
  return (
    <Tooltip
      label={`AI estimate from the model ${info.modelVersion}. ${learned}${
        info.experimental ? ' Experimental until at least 300 real logs exist.' : ''
      } It is not a measurement.`}
    >
      <Badge tone="primary" size={size}>
        <Sparkles className="h-3 w-3" aria-hidden />
        <span className="tnum font-mono">{percent}%</span>
        <span className="opacity-80">{long ? 'chance you will see it · AI estimate' : 'AI estimate'}</span>
        {info.experimental && <span className="opacity-70">· experimental</span>}
      </Badge>
    </Tooltip>
  );
}
