import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Line } from 'react-chartjs-2';
import {
  CategoryScale, Chart as ChartJS, LinearScale, LineElement, PointElement, Tooltip,
} from 'chart.js';
import { buildCostHistory, FREQUENCIES, fromAnnual } from '../utils/bills';
import { formatMoney } from '../utils/money';

ChartJS.register(CategoryScale, LinearScale, LineElement, PointElement, Tooltip);

const LABEL_WIDTH = 150;
const LABEL_HEIGHT = 15;
const FONT = { family: "'Inter', sans-serif", size: 12 };

/** Colors from theme.css, of the light or dark theme. */
const useChartColors = (ref) => {
  const [colors, setColors] = useState(null);

  useEffect(() => {
    const readColors = () => {
      const style = getComputedStyle(ref.current);
      const read = (name) => style.getPropertyValue(name).trim();
      setColors({
        surface: read('--color-backgroundSecondary'),
        text: read('--color-text'),
        textSecondary: read('--color-chartText'),
        grid: read('--color-chartGrid'),
      });
    };
    readColors();
    const observer = new MutationObserver(readColors);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, [ref]);

  return colors;
};

/** Split a note into lines that fit the tooltip. */
const wrapText = (text, width = 44) => text.split(/\s+/).reduce((lines, word) => {
  const last = lines[lines.length - 1];
  if (last !== undefined && `${last} ${word}`.length <= width) lines[lines.length - 1] = `${last} ${word}`;
  else lines.push(word);
  return lines;
}, []);

const describePoint = (point, frequency) => {
  const lines = point.fullAmount ? [`Your share of ${formatMoney(fromAnnual(point.fullAmount, frequency))}`] : [];
  if (point.change) {
    const amount = formatMoney(fromAnnual(Math.abs(point.change), frequency));
    lines.push(`${amount} ${point.change > 0 ? 'more' : 'less'} than ${point.previousYear}`);
  }
  if (point.isCarriedOver) lines.push(`Not updated, same as ${point.carriedOverFrom}`);
  if (point.note) lines.push(...wrapText(point.note));
  return lines;
};

/** Writes the bill names at the line ends, leaving out those that would overlap. */
const endLabels = {
  id: 'endLabels',
  afterDatasetsDraw(chart, _args, { color, highlightedId }) {
    if (chart.width < 600) return;
    const { ctx, data } = chart;
    const ends = data.datasets
      .map((dataset, i) => ({ dataset, point: chart.getDatasetMeta(i).data[data.labels.length - 1] }))
      .filter(({ dataset, point }) => point && dataset.data[data.labels.length - 1] !== null)
      .sort((a, b) => (b.dataset.seriesId === highlightedId) - (a.dataset.seriesId === highlightedId) || a.point.y - b.point.y);

    ctx.save();
    ctx.font = `${FONT.size}px ${FONT.family}`;
    ctx.fillStyle = color;
    ctx.textBaseline = 'middle';
    const drawnAt = [];
    ends.forEach(({ dataset, point }) => {
      if (drawnAt.some(y => Math.abs(y - point.y) < LABEL_HEIGHT)) return;
      let label = dataset.label;
      while (label.length > 1 && ctx.measureText(label).width > LABEL_WIDTH - 16) label = `${label.replace(/…$/, '').slice(0, -1)}…`;
      ctx.fillText(label, point.x + 12, point.y);
      drawnAt.push(point.y);
    });
    ctx.restore();
  },
};

/**
 * How every bill changed over the years, in the color of the bill. Shows all bills until some
 * bills or groups are chosen; those are shown on their own scale. Pointing at one fades the others.
 */
export const BillsChart = ({ bills, groups, frequency }) => {
  const containerRef = useRef(null);
  const colors = useChartColors(containerRef);
  const [chosenIds, setChosenIds] = useState([]);
  const [hoveredId, setHoveredId] = useState(null);

  const { years, series } = useMemo(() => buildCostHistory(bills, groups), [bills, groups]);
  // Bills can be removed while they are chosen
  const isChosen = (id) => chosenIds.includes(id);
  const chosen = series.filter(s => isChosen(s.id));
  const visible = chosen.length ? chosen : series.filter(s => !s.isSum);
  const hasHighlight = visible.some(s => s.id === hoveredId);

  const data = colors && {
    labels: years.map(String),
    datasets: visible.map(({ id, name, color: ownColor, isSum, points }) => {
      const isHovered = id === hoveredId;
      const solidColor = ownColor || colors.text;
      const color = hasHighlight && !isHovered ? `${solidColor}40` : solidColor;
      return {
        seriesId: id,
        label: name,
        points,
        data: points.map(point => (point.amount === null ? null : fromAnnual(point.amount, frequency))),
        borderColor: color,
        borderWidth: isHovered ? 3 : 2,
        borderDash: isSum ? [6, 4] : [],
        pointRadius: 4,
        pointHoverRadius: 6,
        pointBorderWidth: 2,
        pointBorderColor: color,
        // Hollow where the cost was carried over instead of updated
        pointBackgroundColor: points.map(point => (point.isCarriedOver ? colors.surface : color)),
        pointHoverBackgroundColor: points.map(point => (point.isCarriedOver ? colors.surface : color)),
        order: isHovered ? 0 : 1,
      };
    }),
  };

  const options = colors && {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    layout: { padding: { top: 8, right: (context) => (context.chart.width < 600 ? 12 : LABEL_WIDTH) } },
    interaction: { mode: 'nearest', intersect: false },
    onHover: (_event, elements, chart) => setHoveredId(elements.length ? chart.data.datasets[elements[0].datasetIndex].seriesId : null),
    scales: {
      x: {
        offset: years.length === 1, // center a single year; otherwise use the full width
        grid: { display: false },
        border: { color: colors.grid },
        ticks: { color: colors.textSecondary, font: FONT },
      },
      y: {
        beginAtZero: chosen.length === 0,
        grace: chosen.length ? '15%' : 0,
        border: { display: false },
        grid: { color: colors.grid },
        ticks: { color: colors.textSecondary, font: FONT, maxTicksLimit: 6, callback: (value) => `$${value.toLocaleString('en-US')}` },
      },
    },
    plugins: {
      legend: { display: false }, // the buttons above the chart name the bills
      endLabels: { color: colors.textSecondary, highlightedId: hoveredId },
      tooltip: {
        backgroundColor: colors.surface,
        borderColor: colors.grid,
        borderWidth: 1,
        padding: 10,
        titleColor: colors.textSecondary,
        bodyColor: colors.text,
        titleFont: FONT,
        bodyFont: { ...FONT, size: 13 },
        boxWidth: 14,
        boxHeight: 2,
        boxPadding: 6,
        callbacks: {
          label: ({ dataset, parsed }) => `${dataset.label}: ${formatMoney(parsed.y)} ${FREQUENCIES[frequency].per}`,
          labelColor: ({ dataset }) => ({ borderColor: dataset.borderColor, backgroundColor: dataset.borderColor }),
          afterLabel: ({ dataset, dataIndex }) => describePoint(dataset.points[dataIndex], frequency),
        },
      },
    },
  };

  return (
    <section className="bills-chart" ref={containerRef} aria-label="Bills over the years">
      <div className="app-row spread">
        <h3>Bills over the years</h3>
        {chosen.length > 0 && (
          <button type="button" className="app-button" onClick={() => setChosenIds([])}>Show all</button>
        )}
      </div>

      <div className="bill-chips" role="group" aria-label="Bills to show" onMouseLeave={() => setHoveredId(null)}>
        {series.map(({ id, name, color, isSum }) => (
          <button
            key={id}
            type="button"
            className="bill-chip"
            aria-pressed={isChosen(id)}
            onMouseEnter={() => setHoveredId(id)}
            onClick={() => setChosenIds(isChosen(id) ? chosenIds.filter(chosenId => chosenId !== id) : [...chosenIds, id])}
          >
            <span className={`bill-chip-key ${isSum ? 'sum' : ''}`} style={{ color: color || 'var(--color-text)' }} />
            {name}
          </button>
        ))}
      </div>

      <div className="bills-chart-canvas" onMouseLeave={() => setHoveredId(null)}>
        {data && (
          <Line
            data={data}
            options={options}
            plugins={[endLabels]}
            datasetIdKey="seriesId"
            role="img"
            aria-label={`Line chart of ${visible.length} bill${visible.length === 1 ? '' : 's'} from ${years[0]} to ${years[years.length - 1]}. The table above lists the same costs; open a bill for its history.`}
          />
        )}
      </div>
    </section>
  );
};

export default BillsChart;
