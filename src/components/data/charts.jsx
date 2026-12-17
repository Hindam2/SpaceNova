import {
  Area, AreaChart, CartesianGrid, Line, LineChart,
  ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { cn } from '../../lib/cn.js';
import { num, timeShort, dateShort } from '../../lib/format.js';
import { Panel, PanelBody, PanelHeader } from '../ui/panel.jsx';
import { SourceTag } from './source.jsx';

/**
 * Chart theme.
 *
 * One palette, one axis treatment and one tooltip for every chart on the site.
 * The series colours are ordered so the first three stay distinguishable in
 * greyscale as well as in colour.
 */
export const SERIES = {
  primary: '#ffffff',
  good: '#3fd49b',
  warn: '#e8ac4a',
  bad: '#f0706f',
  info: '#d2d2e6',
  muted: '#86868f',
};

export const SERIES_ORDER = [SERIES.primary, SERIES.good, SERIES.warn, SERIES.info, SERIES.bad, SERIES.muted];

// Chart text is the brand face, with tabular figures so tick labels stay put.
const FONT = 'Barlow, "D-DIN", Arial, sans-serif';

const AXIS = {
  stroke: '#3a3a3f',
  tick: { fill: '#86868f', fontSize: 10, fontFamily: FONT },
  tickLine: false,
};

const GRID = { stroke: '#232326', strokeDasharray: '2 4', vertical: false };

/** Shared tooltip. Values are formatted by the caller so units stay correct. */
export function ChartTooltip({ active, payload, label, formatLabel, formatValue, unit }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-card border border-line-strong bg-raised px-2.5 py-2">
      {label !== undefined && (
        <p className="tnum mb-1 font-mono text-2xs text-ink-faint">
          {formatLabel ? formatLabel(label) : label}
        </p>
      )}
      <div className="space-y-0.5">
        {payload
          .filter((entry) => entry.value !== null && entry.value !== undefined)
          .map((entry) => (
            <p key={entry.dataKey} className="flex items-center gap-2 text-2xs">
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ background: entry.color ?? entry.stroke ?? SERIES.primary }}
                aria-hidden
              />
              <span className="text-ink-faint">{entry.name}</span>
              <span className="tnum ml-auto font-mono text-ink">
                {formatValue ? formatValue(entry.value, entry) : num(entry.value, 2)}
                {unit ? ` ${unit}` : ''}
              </span>
            </p>
          ))}
      </div>
    </div>
  );
}

/** Panel wrapper so every chart gets a title, a source tag and a fixed height. */
export function ChartCard({
  title,
  subtitle,
  meta,
  actions,
  height = 220,
  footer,
  className,
  children,
  bodyClassName,
}) {
  return (
    <Panel className={className}>
      <PanelHeader
        title={title}
        subtitle={subtitle}
        actions={
          <div className="flex items-center gap-2">
            {actions}
            {meta && <SourceTag meta={meta} compact />}
          </div>
        }
      />
      <PanelBody className={cn('pt-4', bodyClassName)}>
        <div style={{ height }} className="w-full min-w-0">
          {children}
        </div>
        {footer && <div className="mt-3 border-t border-line pt-2.5">{footer}</div>}
      </PanelBody>
    </Panel>
  );
}

const timeTick = (value) => timeShort(value);
const dayTick = (value) => dateShort(value).slice(0, 6);

/**
 * Time-series line or area chart.
 *
 * @param {object} props
 * @param {Array<object>} props.data
 * @param {Array<{key: string, name: string, colour?: string, area?: boolean, dashed?: boolean, axis?: 'left'|'right'}>} props.series
 */
export function TimeSeries({
  data,
  series,
  xKey = 't',
  height = 220,
  formatValue,
  unit,
  domain,
  referenceLines = [],
  referenceAreas = [],
  tickFormat = 'time',
  rightDomain,
  stacked = false,
  showGrid = true,
}) {
  const hasArea = series.some((s) => s.area);
  const Chart = hasArea ? AreaChart : LineChart;
  const hasRight = series.some((s) => s.axis === 'right');

  return (
    <ResponsiveContainer width="100%" height={height}>
      <Chart data={data} margin={{ top: 6, right: hasRight ? 6 : 10, bottom: 0, left: -12 }}>
        {showGrid && <CartesianGrid {...GRID} />}
        <XAxis
          dataKey={xKey}
          axisLine={{ stroke: AXIS.stroke }}
          tickLine={AXIS.tickLine}
          tick={AXIS.tick}
          tickFormatter={tickFormat === 'time' ? timeTick : tickFormat === 'day' ? dayTick : undefined}
          minTickGap={28}
        />
        <YAxis
          yAxisId="left"
          axisLine={false}
          tickLine={AXIS.tickLine}
          tick={AXIS.tick}
          domain={domain}
          width={48}
        />
        {hasRight && (
          <YAxis
            yAxisId="right"
            orientation="right"
            axisLine={false}
            tickLine={AXIS.tickLine}
            tick={AXIS.tick}
            domain={rightDomain}
            width={44}
          />
        )}
        <Tooltip
          content={
            <ChartTooltip
              formatLabel={(v) => (tickFormat === 'day' ? dateShort(v) : `${dateShort(v)} ${timeShort(v, true)}`)}
              formatValue={formatValue}
              unit={unit}
            />
          }
          cursor={{ stroke: '#3a3a3f', strokeWidth: 1 }}
        />
        {referenceAreas.map((area) => (
          <ReferenceArea
            key={`${area.y1}-${area.y2}-${area.x1 ?? ''}`}
            yAxisId={area.axis ?? 'left'}
            x1={area.x1}
            x2={area.x2}
            y1={area.y1}
            y2={area.y2}
            fill={area.colour ?? SERIES.warn}
            fillOpacity={area.opacity ?? 0.07}
            stroke="none"
          />
        ))}
        {referenceLines.map((line) => (
          <ReferenceLine
            key={`${line.y ?? line.x}-${line.label ?? ''}`}
            yAxisId={line.axis ?? 'left'}
            y={line.y}
            x={line.x}
            stroke={line.colour ?? SERIES.muted}
            strokeDasharray={line.dashed === false ? undefined : '4 4'}
            strokeWidth={1}
            label={
              line.label
                ? {
                    value: line.label,
                    position: line.position ?? 'insideTopRight',
                    fill: line.colour ?? SERIES.muted,
                    fontSize: 9,
                    fontFamily: FONT,
                  }
                : undefined
            }
          />
        ))}
        {series.map((s, i) =>
          s.area ? (
            <Area
              key={s.key}
              yAxisId={s.axis ?? 'left'}
              type="monotone"
              dataKey={s.key}
              name={s.name}
              stroke={s.colour ?? SERIES_ORDER[i % SERIES_ORDER.length]}
              strokeWidth={1.6}
              fill={s.colour ?? SERIES_ORDER[i % SERIES_ORDER.length]}
              fillOpacity={0.1}
              dot={false}
              activeDot={{ r: 2.5, strokeWidth: 0 }}
              connectNulls={false}
              stackId={stacked ? 'a' : undefined}
              strokeDasharray={s.dashed ? '4 3' : undefined}
            />
          ) : (
            <Line
              key={s.key}
              yAxisId={s.axis ?? 'left'}
              type="monotone"
              dataKey={s.key}
              name={s.name}
              stroke={s.colour ?? SERIES_ORDER[i % SERIES_ORDER.length]}
              strokeWidth={1.6}
              dot={false}
              activeDot={{ r: 2.5, strokeWidth: 0 }}
              connectNulls={false}
              strokeDasharray={s.dashed ? '4 3' : undefined}
            />
          ),
        )}
      </Chart>
    </ResponsiveContainer>
  );
}
